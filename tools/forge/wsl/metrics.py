# 模型工坊：正面算繪 vs 主圖的指標（引擎比較台；test-results 的 bench/metrics.py 的整理版）
# 用法（conda 環境 mva）：python metrics.py <主圖 rgba> <輸出 json> <鍵>=<正面圖> [<鍵>=<正面圖> …]
#   對齊：兩者都裁到主體外框、縮放到同一個高度、置中
#   iou：輪廓的 IoU（形狀）；dE：兩者都是主體的像素上 Lab ΔE2000 的平均（顏色，越低越好）；
#   dino：整體的 DINO ViT-B/16 特徵 cosine（看起來像不像）；head_dino：頭部（最上面 15%）的 cosine（人物的臉）；lpips：整體的 LPIPS
import sys, json
import numpy as np, torch
from PIL import Image
from skimage.color import rgb2lab, deltaE_ciede2000

H = 512


def load(p):
    im = Image.open(p).convert('RGBA')
    a = np.asarray(im).astype(np.float32)
    al = a[..., 3] / 255
    rgb = a[..., :3] * al[..., None] + 255 * (1 - al[..., None])
    m = rgb.min(2) < 240 if al.min() > 0.99 else al > 0.5
    ys, xs = np.where(m)
    if not len(ys):
        raise RuntimeError('沒有主體：' + p)
    y0, y1, x0, x1 = ys.min(), ys.max() + 1, xs.min(), xs.max() + 1
    rgb = rgb[y0:y1, x0:x1]
    m = m[y0:y1, x0:x1]
    s = H / rgb.shape[0]
    W = max(1, round(rgb.shape[1] * s))
    rgb = np.asarray(Image.fromarray(rgb.astype(np.uint8)).resize((W, H), Image.LANCZOS)).astype(np.float32)
    m = np.asarray(Image.fromarray((m * 255).astype(np.uint8)).resize((W, H))) > 127
    return rgb, m


def canvas(rgb, m, W):
    c = np.full((H, W, 3), 255, np.float32)
    cm = np.zeros((H, W), bool)
    o = (W - rgb.shape[1]) // 2
    xs = slice(max(0, o), max(0, o) + min(W, rgb.shape[1]))
    ss = slice(max(0, -o), max(0, -o) + min(W, rgb.shape[1]))
    c[:, xs] = rgb[:, ss]
    cm[:, xs] = m[:, ss]
    return c, cm


ref_rgb, ref_m = load(sys.argv[1])
outf = sys.argv[2]
from transformers import AutoModel
import lpips
dev = 'cuda'
dino = AutoModel.from_pretrained('facebook/dino-vitb16').to(dev).eval()
lp = lpips.LPIPS(net='alex', verbose=False).to(dev)
MEAN = torch.tensor([0.485, 0.456, 0.406], device=dev)[:, None, None]
STD = torch.tensor([0.229, 0.224, 0.225], device=dev)[:, None, None]


def tens(p, size=224):
    t = torch.tensor(np.asarray(Image.fromarray(p.astype(np.uint8)).resize((size, size), Image.BICUBIC)), device=dev)
    return t.permute(2, 0, 1).float() / 255


def feat(p):
    with torch.no_grad():
        o = dino(pixel_values=((tens(p) - MEAN) / STD)[None]).last_hidden_state[0, 0]
    return torch.nn.functional.normalize(o, dim=0)


def square(c, W):
    """畫布補成正方形（DINO／LPIPS 的輸入）"""
    S = max(H, W)
    q = np.full((S, S, 3), 255, np.float32)
    q[(S - H) // 2:(S - H) // 2 + H, (S - W) // 2:(S - W) // 2 + W] = c
    return q


out = {}
for a in sys.argv[3:]:
    k, p = a.split('=', 1)
    try:
        rgb, m = load(p)
    except Exception as e:
        out[k] = {'error': str(e)}
        continue
    W = max(ref_rgb.shape[1], rgb.shape[1])
    A, Am = canvas(ref_rgb, ref_m, W)
    B, Bm = canvas(rgb, m, W)
    both = Am & Bm
    dE = float(deltaE_ciede2000(rgb2lab(A[both] / 255), rgb2lab(B[both] / 255)).mean()) if both.any() else 99
    hh = int(0.15 * H)
    head = lambda c: c[:hh]
    with torch.no_grad():
        lv = float(lp(tens(square(A, W), 256)[None] * 2 - 1, tens(square(B, W), 256)[None] * 2 - 1).item())
    out[k] = dict(
        iou=round(float(both.sum() / max(1, (Am | Bm).sum())), 3),
        dE=round(dE, 2),
        dino=round(float(feat(square(A, W)) @ feat(square(B, W))), 3),
        head_dino=round(float(feat(head(A)) @ feat(head(B))), 3),
        lpips=round(lv, 3),
    )
    print('MET', k, json.dumps(out[k]), flush=True)
json.dump(out, open(outf, 'w'))
