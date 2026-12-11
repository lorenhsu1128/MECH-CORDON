# 模型工坊：圖文生圖（docs/model-forge-design.md 的 M0）。WSL 的 ComfyUI 要已經在跑（伺服器先開 comfy.sh）。
# 用法：python img.py <資料夾>   讀 req.json：
#   { mode, prompt, neg, n, seed, w, h, inputs: ['in/i0.png', …], mask: 'in/mask.png', pose: 't'|'a'|'',
#     view: { az, el, dist }（換視角）, scale: 2|4（放大）, k（局部重畫的羽化像素） }
#   mode：t2i 一般文生圖（Qwen-Image 2512）／noob 動漫畫風（NoobAI＋OpenPose）／edit 圖＋文改圖（Qwen-Image-Edit 2511，最多 3 張）／
#         angle 換視角（＋換視角 LoRA）／inpaint 局部重畫（改圖後只把遮罩的地方貼回原圖）／rmbg 去背（RMBG-2.0）／
#         up 放大（RealESRGAN x4）／tile 無縫貼圖（文生圖 → 位移半格 → 十字形的接縫重畫 → 法線與粗糙度）
# 輸出 out/o<編號>.png＋同名的 .json（模式、種子、提示詞、秒數），每張做完印一行 @@ 進度。
import json, os, subprocess, sys, time
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, '..', '..', 'mechsheet', 'wsl'))
import numpy as np
from PIL import Image, ImageFilter
from comfy import run, put_input, wait_up, G, CUI
from flows import qwen_t2i, qwen_edit, noob_t2i, L_ANGLES
from pose import draw as draw_pose

D = os.path.abspath(sys.argv[1])
OUT = os.path.join(D, 'out')
os.makedirs(OUT, exist_ok=True)
R = json.load(open(os.path.join(D, 'req.json'), encoding='utf-8'))
MODE = R.get('mode', 't2i')
N = max(1, min(8, int(R.get('n') or 1)))
SEED = int(R.get('seed') or 1)
TAG = 'fg_' + os.path.basename(D)
NOOB_STYLE = '(zenless zone zero:0.6), thick outlines, vibrant colors, cel shading'
UPSCALER = 'RealESRGAN_x4plus.pth'


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


def inp(i):
    """第 i 張輸入圖的絕對路徑"""
    return os.path.join(D, R['inputs'][i])


def put(i):
    """輸入圖放進 ComfyUI/input（名稱帶資料夾 id，不和別的工作撞到）"""
    return put_input(inp(i), f'{TAG}_{i}.png')


def done(idx, path, t0, **extra):
    meta = dict(mode=MODE, seed=extra.pop('seed', SEED + idx), prompt=R.get('prompt', ''), sec=round(time.time() - t0, 1))
    meta.update(extra)
    im = Image.open(path)
    meta['w'], meta['h'] = im.size
    json.dump(meta, open(os.path.join(OUT, f'o{idx}.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    say(stage='img', msg=f'第 {idx + 1}／{N} 張（{meta["sec"]} 秒）', i=idx + 1, n=N)


def save(src, idx):
    dst = os.path.join(OUT, f'o{idx}.png')
    os.replace(src, dst)
    return dst


def gen(graph, idx):
    files, sec, peak = run(graph, OUT, f'tmp{idx}')
    if not files:
        raise RuntimeError('ComfyUI 沒有輸出圖')
    return save(files[0], idx)


def feather(mask, k):
    m = mask.convert('L')
    if k > 0:
        m = m.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(k))
    return np.asarray(m, np.float32)[..., None] / 255.0


def composite(base, top, m):
    """base 與 top 依遮罩 m（0～1，1＝用 top）混合；top 先縮放成 base 的大小"""
    b = np.asarray(base.convert('RGB'), np.float32)
    t = np.asarray(top.convert('RGB').resize(base.size, Image.LANCZOS), np.float32)
    return Image.fromarray(np.clip(b * (1 - m) + t * m, 0, 255).astype(np.uint8))


def angle_prompt(v):
    az = v.get('az', 'front view')
    el = v.get('el', 'eye-level shot')
    dist = v.get('dist', 'medium shot')
    return f'<sks> {az} {el} {dist}'


def upscale(src, dst, scale):
    g = G()
    um = g.add('UpscaleModelLoader', model_name=UPSCALER)
    im = g.add('LoadImage', image=put_input(src, f'{TAG}_up.png'))
    up = g.add('ImageUpscaleWithModel', upscale_model=um, image=im)
    g.add('SaveImage', images=up, filename_prefix=f'{TAG}_up')
    files, sec, peak = run(g.g, OUT, 'tmp_up')
    big = Image.open(files[0])
    os.remove(files[0])
    w, h = Image.open(src).size
    big = big.resize((w * scale, h * scale), Image.LANCZOS) if scale != 4 else big
    big.save(dst)


def rmbg(src, dst):
    py = os.path.join(os.environ['CONDA'], 'envs', 'trellis2', 'bin', 'python')
    env = dict(os.environ, HF_HUB_OFFLINE='1')
    r = subprocess.run([py, os.path.join(HERE, '..', '..', 'mechsheet', 'wsl', 'rmbg.py'), src, dst],
                       cwd=os.environ['TRELLIS_DIR'], env=env, capture_output=True, text=True)
    if r.returncode or not os.path.exists(dst):
        raise RuntimeError('去背失敗：' + (r.stderr or r.stdout)[-600:])


def tile_maps(path, idx):
    """無縫貼圖的法線（依亮度的梯度，平鋪時環繞）與粗糙度（亮度反相拉開對比），另存 2×2 的平鋪預覽"""
    im = Image.open(path).convert('RGB')
    a = np.asarray(im, np.float32) / 255.0
    lum = a @ np.array([0.299, 0.587, 0.114], np.float32)
    k = 2.5
    dx = (np.roll(lum, -1, 1) - np.roll(lum, 1, 1)) * k
    dy = (np.roll(lum, -1, 0) - np.roll(lum, 1, 0)) * k
    n = np.stack([-dx, dy, np.ones_like(lum)], -1)
    n /= np.linalg.norm(n, axis=-1, keepdims=True)
    Image.fromarray(((n * 0.5 + 0.5) * 255).astype(np.uint8)).save(os.path.join(OUT, f'o{idx}_n.png'))
    lo, hi = np.percentile(lum, 2), np.percentile(lum, 98)
    r = 1 - np.clip((lum - lo) / max(hi - lo, 1e-3), 0, 1)
    Image.fromarray(((0.35 + r * 0.6) * 255).astype(np.uint8)).save(os.path.join(OUT, f'o{idx}_r.png'))
    w, h = im.size
    big = Image.new('RGB', (w * 2, h * 2))
    for x in (0, w):
        for y in (0, h):
            big.paste(im, (x, y))
    big.resize((w, h), Image.LANCZOS).save(os.path.join(OUT, f'o{idx}_t.png'))


def seam_score(path):
    """平鋪接縫的明顯程度：位移半格後，中央十字（原本的邊）的梯度 ÷ 全圖平均梯度（1 左右＝看不出接縫）"""
    a = np.asarray(Image.open(path).convert('L'), np.float32)
    h, w = a.shape
    r = np.roll(np.roll(a, h // 2, 0), w // 2, 1)
    gx = np.abs(np.diff(r, axis=1))
    gy = np.abs(np.diff(r, axis=0))
    seam = (gx[:, w // 2 - 1].mean() + gy[h // 2 - 1, :].mean()) / 2
    return float(seam / max((gx.mean() + gy.mean()) / 2, 1e-3))


say(stage='img', msg='等 ComfyUI', i=0, n=N)
if MODE not in ('rmbg',):
    wait_up(240)
prompt = R.get('prompt', '').strip()
neg = R.get('neg', '').strip()
W, H = int(R.get('w') or 1328), int(R.get('h') or 1328)
W, H = max(256, min(2048, W // 16 * 16)), max(256, min(2048, H // 16 * 16))

for i in range(N):
    t0 = time.time()
    seed = SEED + i
    if MODE == 't2i':
        p = gen(qwen_t2i(prompt, neg, seed, W, H, prefix=f'{TAG}_t2i'), i)
        done(i, p, t0, seed=seed)
    elif MODE == 'noob':
        pose_name = None
        if R.get('pose') in ('t', 'a'):
            pose_name = f'{TAG}_pose.png'
            draw_pose(R['pose'], W, H, path=os.path.join(CUI, 'input', pose_name))
        pr = f'{NOOB_STYLE}, {prompt}' if R.get('style', True) else prompt
        p = gen(noob_t2i(pr, neg, seed, W, H, prefix=f'{TAG}_noob', pose=pose_name,
                         cn='noob_openpose.safetensors' if pose_name else None), i)
        done(i, p, t0, seed=seed, pose=R.get('pose') or '')
    elif MODE == 'edit':
        names = [put(k) for k in range(min(3, len(R.get('inputs', []))))]
        if not names:
            raise SystemExit('改圖要至少一張輸入圖')
        p = gen(qwen_edit(names, prompt, seed, prefix=f'{TAG}_edit', mp=1.0), i)
        done(i, p, t0, seed=seed)
    elif MODE == 'angle':
        v = (R.get('views') or [R.get('view') or {}])
        v = v[i % len(v)]
        pr = angle_prompt(v)
        p = gen(qwen_edit([put(0)], pr, seed, prefix=f'{TAG}_ang', mp=1.0, loras=((L_ANGLES, 0.9),)), i)
        done(i, p, t0, seed=seed, prompt=pr, view=v)
    elif MODE == 'inpaint':
        base = Image.open(inp(0)).convert('RGB')
        mask = Image.open(os.path.join(D, R['mask'])).convert('L').resize(base.size)
        p = gen(qwen_edit([put(0)], prompt, seed, prefix=f'{TAG}_inp', mp=1.0), i)
        composite(base, Image.open(p), feather(mask, float(R.get('k', 8)))).save(p)
        done(i, p, t0, seed=seed)
    elif MODE == 'rmbg':
        if i >= len(R.get('inputs', [])):
            break
        p = os.path.join(OUT, f'o{i}.png')
        rmbg(inp(i), p)
        done(i, p, t0, seed=0)
    elif MODE == 'up':
        if i >= len(R.get('inputs', [])):
            break
        p = os.path.join(OUT, f'o{i}.png')
        upscale(inp(i), p, int(R.get('scale') or 2))
        done(i, p, t0, seed=0, scale=int(R.get('scale') or 2))
    elif MODE == 'tile':
        tp = prompt + ', seamless tileable texture, flat top-down orthographic view, uniform even lighting, no shadows, no perspective, fills the whole frame, no border'
        p = gen(qwen_t2i(tp, neg, seed, W, H, prefix=f'{TAG}_tile'), i)
        before = seam_score(p)
        im = Image.open(p).convert('RGB')
        w, h = im.size
        rolled = Image.fromarray(np.roll(np.roll(np.asarray(im), h // 2, 0), w // 2, 1))
        rp = os.path.join(OUT, f'tmp_roll{i}.png')
        rolled.save(rp)
        m = np.zeros((h, w), np.uint8)
        bw = max(16, int(min(w, h) * 0.09))
        m[:, w // 2 - bw:w // 2 + bw] = 255
        m[h // 2 - bw:h // 2 + bw, :] = 255
        fix = gen(qwen_edit([put_input(rp, f'{TAG}_roll.png')],
                            'repaint the visible straight seam lines in the middle so the texture pattern continues smoothly and naturally, keep everything else identical, seamless tileable texture',
                            seed, prefix=f'{TAG}_seam', mp=1.0), i)
        composite(rolled, Image.open(fix), feather(Image.fromarray(m), bw * 0.45)).save(p)
        os.remove(rp)
        tile_maps(p, i)
        done(i, p, t0, seed=seed, seam_before=round(before, 2), seam=round(seam_score(p), 2))
    else:
        raise SystemExit('不認得的模式 ' + MODE)
say(stage='done', msg='完成')
