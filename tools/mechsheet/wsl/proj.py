# 機甲設計圖：投影貼圖（方案 A）——3D 模型只負責形狀，貼圖盡量用原本的 2D 圖
#   正面＝主圖、背面與左右＝2D 四面圖（views2d.py，有的話），其他（上、下、2D 圖蓋不到的地方）＝MV-Adapter 的六視角，
#   並把 MV-Adapter 的顏色對齊主圖（線性的色彩回歸）。2D 圖和模型的輪廓不會剛好一致：先以外框＋ECC 仿射對齊輪廓，
#   再以光流（MV-Adapter 的視角本來就和模型對齊、畫的又是同一個角色）把五官、花紋細部對到模型上。
# 用法（conda 環境 mva）：python proj.py <網格 GLB（trellis.glb）> <sheet 資料夾> <輸出 GLB>
#   結束碼 5＝略過（正面的輪廓和主圖對不上，例如主圖其實是斜角）：寫 proj.json 的 skipped／reason，不輸出 GLB
#   讀 sheet/main_rgba.png、sheet/mva_views6.png（必要）、sheet/views_2d/{right,back,left}.png（選用）
#   輸出 sheet/proj_views6.png（實際投影的六視角）、proj_debug.png（對齊的檢查圖）
#   環境變數：MS_PROJ_FLOW=0 不用光流、MS_PROJ_2D=0 不用 2D 四面圖、MS_PROJ_2DV＝投影哪幾面（back,left,right；預設 back）、
#   MS_PROJ_W＝六個視角的權重（逗號分隔）、MS_PROJ_RES／MS_PROJ_UV＝投影視角與貼圖的解析度、MS_PROJ_UP=0 來源不放大
import os, sys, time, json, shutil, tempfile
MS = os.environ.get('MS_HOME', os.path.expanduser('~/mechsheet'))
sys.path.insert(0, os.path.join(MS, 'MV-Adapter'))
os.chdir(os.path.join(MS, 'MV-Adapter'))
import numpy as np
import cv2
import torch
from PIL import Image


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


src, S, dst = os.path.abspath(sys.argv[1]), os.path.abspath(sys.argv[2]), os.path.abspath(sys.argv[3])
RES = int(os.environ.get('MS_PROJ_RES', '2048'))  # 投影視角的解析度
UV = int(os.environ.get('MS_PROJ_UV', '4096'))  # 貼圖的解析度
UPSRC = os.environ.get('MS_PROJ_UP', '1') != '0'  # 2D 圖先用 RealESRGAN 放大 2 倍（主圖的臉只有一百多像素寬）
USE_FLOW = os.environ.get('MS_PROJ_FLOW', '1') != '0'
USE_2D = os.environ.get('MS_PROJ_2D', '1') != '0'
# 六個視角：正、左（MV-Adapter 的第 2 張＝鏡頭在人物的左側）、背、右、上、下
W = [float(x) for x in os.environ.get('MS_PROJ_W', '8,1.5,3,1.5,0.4,0.4').split(',')]
AZ = [x - 90 for x in [0, 90, 180, 270, 180, 180]]  # 和 tex.py 的烘焙相同
# 2D 四面圖投影哪幾面：預設只有背面（側面的輪廓大多是頭髮，和 3D 形狀對不準，投影上去臉會重影；側面改用對齊顏色的 MV-Adapter）
V2D = {2: 'back', 1: 'left', 3: 'right'}
V2D = {i: k for i, k in V2D.items() if k in os.environ.get('MS_PROJ_2DV', 'back').split(',')}
t0 = time.time()
say(stage='proj', msg='投影貼圖：載入')
from mvadapter.pipelines.pipeline_texture import ModProcessConfig, TexturePipeline
from mvadapter.utils.mesh_utils import get_orthogonal_camera, load_mesh, render

tex = TexturePipeline(upscaler_ckpt_path='./checkpoints/RealESRGAN_x2plus.pth',
                      inpaint_ckpt_path='./checkpoints/big-lama.pt', device='cuda')
work = tempfile.mkdtemp(prefix='msproj_')
mesh_path = os.path.join(work, 'src.glb')
shutil.copy(src, mesh_path)
mesh = load_mesh(mesh_path, rescale=True, move_to_center=False, front_x_to_y=True, default_uv_size=UV, device='cuda')
cams = get_orthogonal_camera(elevation_deg=[0, 0, 0, 0, 89.99, -89.99], distance=[1.0] * 6, left=-0.55, right=0.55,
                             bottom=-0.55, top=0.55, azimuth_deg=[x - 90 for x in AZ], device='cuda')
ro = render(tex.ctx, mesh, cams, height=RES, width=RES, render_attr=False, render_depth=False, render_normal=False)
MASK = ro.mask.cpu().numpy()  # (6, RES, RES)

# MV-Adapter 的六視角（768），放大到 RES（RealESRGAN ×2）
mv = np.array_split(np.array(Image.open(os.path.join(S, 'mva_views6.png')).convert('RGB')), 6, axis=1)
with torch.no_grad():
    t = torch.from_numpy(np.stack(mv)).float().div(255).permute(0, 3, 1, 2).cuda()
    up = torch.cat([tex.upscaler(x[None].half()).float() for x in t]).clamp(0, 1)
MV = (up.permute(0, 2, 3, 1).cpu().numpy() * 255).astype(np.float32)
if MV.shape[1] != RES:
    MV = np.stack([cv2.resize(x, (RES, RES), interpolation=cv2.INTER_CUBIC) for x in MV])


def upscale(im):
    """RealESRGAN ×2（RGB；透明度另外用 Lanczos 放大）"""
    rgba = im.convert('RGBA')
    with torch.no_grad():
        t = torch.from_numpy(np.array(rgba.convert("RGB"))).float().div(255).permute(2, 0, 1)[None].cuda()
        u = tex.upscaler(t.half()).float().clamp(0, 1)[0].permute(1, 2, 0).cpu().numpy()
    a = rgba.getchannel('A').resize((u.shape[1], u.shape[0]), Image.LANCZOS)
    out = Image.fromarray((u * 255).astype(np.uint8)).convert('RGBA')
    out.putalpha(a)
    return out if im.mode == 'RGBA' else out.convert('RGB')


def load_src(path, rgba):
    im = Image.open(path)
    if UPSRC and max(im.size) < RES * 1.5:
        im = upscale(im)
    if rgba and im.mode == 'RGBA':
        a = np.asarray(im)
        rgb = a[:, :, :3].astype(np.float32)
        m = a[:, :, 3] > 127
    else:
        rgb = np.asarray(im.convert('RGB')).astype(np.float32)
        m = rgb.min(2) < 236
        # 主體內部的白色（衣服、眼白）也要算：填滿輪廓裡的洞
        m8 = m.astype(np.uint8)
        cnts, _ = cv2.findContours(m8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
        big = [c for c in cnts if cv2.contourArea(c) > m.size * 0.002]
        m = np.zeros_like(m8)
        cv2.drawContours(m, big, -1, 1, -1)
        m = m > 0
    return rgb, m


def bbox(m):
    ys, xs = np.where(m)
    return xs.min(), ys.min(), xs.max() + 1, ys.max() + 1


def align(rgb, m, T, mv, flow=True):
    """2D 圖（rgb, m）對齊到模型的輪廓 T（RES×RES）：外框 → ECC 仿射 → 光流；回傳對齊後的 (rgb, mask)"""
    sx0, sy0, sx1, sy1 = bbox(m)
    tx0, ty0, tx1, ty1 = bbox(T)
    s = (ty1 - ty0) / (sy1 - sy0)  # 依身高縮放，腳底與左右中心對齊
    A = np.array([[s, 0, (tx0 + tx1) / 2 - s * (sx0 + sx1) / 2], [0, s, ty1 - s * sy1]], np.float32)
    # ECC：在 1/4 解析度上對模糊過的輪廓求仿射
    q = 4
    small = lambda x: cv2.GaussianBlur(cv2.resize(x.astype(np.float32), (RES // q, RES // q), interpolation=cv2.INTER_AREA), (0, 0), 3)
    mw = cv2.warpAffine(m.astype(np.float32), A, (RES, RES))
    Wm = np.eye(2, 3, dtype=np.float32)
    try:
        _, Wm = cv2.findTransformECC(small(T), small(mw), Wm, cv2.MOTION_AFFINE,
                                     (cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 200, 1e-5), None, 5)
        Wm[:, 2] *= q
        # 只接受溫和的修正（縮放 0.8～1.25、剪切小），否則照外框的結果
        sv = np.linalg.svd(Wm[:, :2], compute_uv=False)
        if not (0.8 < sv.min() and sv.max() < 1.25):
            Wm = np.eye(2, 3, dtype=np.float32)
    except cv2.error:
        Wm = np.eye(2, 3, dtype=np.float32)
    A3 = np.vstack([A, [0, 0, 1]]); W3 = np.vstack([Wm, [0, 0, 1]])
    # findTransformECC 的 warp 是 template 座標 → input 座標：合成 S → T 的仿射＝inv(W3) @ A3
    M = (np.linalg.inv(W3) @ A3)[:2]
    rgb_a = cv2.warpAffine(rgb, M, (RES, RES), flags=cv2.INTER_CUBIC, borderValue=(255, 255, 255))
    m_a = cv2.warpAffine(m.astype(np.float32), M, (RES, RES)) > 0.5
    if not flow:
        return rgb_a, m_a
    # 光流：模型對齊的 MV-Adapter 視角（背景換成白色）→ 2D 圖，各自轉灰階
    g = lambda x, mm: cv2.cvtColor(np.where(mm[..., None], x, 255).clip(0, 255).astype(np.uint8), cv2.COLOR_RGB2GRAY)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    fl = dis.calc(g(mv, T), g(rgb_a, m_a), None)
    # 平滑、限制大小（大的錯誤位移會把臉扯開）
    fl = cv2.GaussianBlur(fl, (0, 0), 6)
    mag = np.linalg.norm(fl, axis=2, keepdims=True)
    lim = RES * 0.03
    fl = fl * np.minimum(1, lim / np.maximum(mag, 1e-6))
    gx, gy = np.meshgrid(np.arange(RES, dtype=np.float32), np.arange(RES, dtype=np.float32))
    mx, my = gx + fl[..., 0], gy + fl[..., 1]
    rgb_f = cv2.remap(rgb_a, mx, my, cv2.INTER_CUBIC, borderValue=(255, 255, 255))
    m_f = cv2.remap(m_a.astype(np.float32), mx, my, cv2.INTER_LINEAR) > 0.5
    return rgb_f, m_f


def color_fit(src_rgb, dst_rgb, mask):
    """MV-Adapter 的顏色 → 2D 圖的顏色：最小平方的 3×3＋偏移（取重疊的像素，略過邊緣）"""
    mm = cv2.erode(mask.astype(np.uint8), np.ones((9, 9), np.uint8)) > 0
    if mm.sum() < 2000:
        return None
    X = src_rgb[mm][::7]
    Y = dst_rgb[mm][::7]
    Xh = np.hstack([X, np.ones((len(X), 1), np.float32)])
    C, *_ = np.linalg.lstsq(Xh, Y, rcond=None)
    return C


def apply_c(x, C):
    if C is None:
        return x
    sh = x.shape
    y = np.hstack([x.reshape(-1, 3), np.ones((x.size // 3, 1), np.float32)]) @ C
    return y.reshape(sh).clip(0, 255)


say(stage='proj', msg='投影貼圖：對齊主圖與 2D 四面圖')
views = MV.copy()
dbg = []
sources = {0: (os.path.join(S, 'main_rgba.png'), True)}
if USE_2D:
    for i, k in V2D.items():
        p = os.path.join(S, 'views_2d', k + '.png')
        if os.path.exists(p):
            sources[i] = (p, False)
Cfront = None
info = {}
MIN_IOU = float(os.environ.get('MS_PROJ_MIN_IOU', '0.85'))  # 輪廓對不上（主圖其實是斜角、3D 形狀走樣）就不投影
for i in range(6):
    T = MASK[i]
    if i in sources:
        rgb, m = load_src(*sources[i])
        al, am = align(rgb, m, T, MV[i], USE_FLOW)
        iou = float((am & T).sum() / max(1, (am | T).sum()))
        if iou < MIN_IOU:
            info[i] = dict(src=os.path.basename(sources[i][0]), iou=round(iou, 3), skip=True)
            if i == 0:
                # 正面對不上：整個不做（顏色的對齊也是用正面算的）
                print('PROJ', json.dumps(info), flush=True)
                json.dump(dict(info=info, skipped=True, reason=f'主圖和 3D 形狀的輪廓對不上（重疊 {iou:.0%}）'),
                          open(os.path.join(S, 'proj.json'), 'w'), ensure_ascii=False)
                say(stage='proj', msg=f'投影貼圖略過：主圖和 3D 形狀的輪廓對不上（重疊 {iou:.0%}）')
                sys.exit(5)
            views[i] = apply_c(MV[i], Cfront) * T[..., None] + MV[i] * (1 - T[..., None])
            continue
        C = color_fit(MV[i], al, am & T)
        if i == 0:
            Cfront = C
        # 邊緣內縮幾個像素（2D 圖的邊上混到白底）
        use = cv2.erode((am & T).astype(np.uint8), np.ones((7, 7), np.uint8)) > 0
        base = apply_c(MV[i], C if C is not None else Cfront)
        # 交界處羽化，避免硬邊
        wgt = cv2.GaussianBlur(use.astype(np.float32), (0, 0), 2.5) * use
        v = al * wgt[..., None] + base * (1 - wgt[..., None])
        info[i] = dict(src=os.path.basename(sources[i][0]), cover=round(float(use.sum() / max(1, T.sum())), 3),
                       iou=round(float((am & T).sum() / max(1, (am | T).sum())), 3))
        dbg.append(np.where(T[..., None], v, 255))
        dbg.append(np.where(T[..., None], MV[i], 255))
    else:
        v = apply_c(MV[i], Cfront)
    views[i] = np.where(T[..., None], v, MV[i])
print('PROJ', json.dumps(info), flush=True)
grid = np.concatenate([v.clip(0, 255).astype(np.uint8) for v in views], axis=1)
Image.fromarray(grid).save(os.path.join(S, 'proj_views6.png'))
if dbg:
    d = np.concatenate([x.clip(0, 255).astype(np.uint8) for x in dbg], axis=1)
    Image.fromarray(d).resize((d.shape[1] // 4, d.shape[0] // 4)).save(os.path.join(S, 'proj_debug.png'))

# 烘焙：沿用 TexturePipeline，只把各視角的權重換掉（正面＝主圖最優先）
_cp = tex.cam_proj.__class__.__call__


def cp(self, *a, **k):
    vw = k.get('uv_exp_blend_view_weight')
    if vw is not None and len(vw) == 6:
        k['uv_exp_blend_view_weight'] = torch.as_tensor(W)
    return _cp(self, *a, **k)


tex.cam_proj.__class__.__call__ = cp
say(stage='proj', msg='投影貼圖：烘焙')
gp = os.path.join(work, 'views6.png')
Image.fromarray(grid).save(gp)
r = tex(mesh_path=mesh_path, save_dir=work, save_name='proj', preprocess_mesh=False, uv_size=UV, uv_unwarp=False,
        rgb_path=gp, rgb_process_config=ModProcessConfig(view_upscale=False, inpaint_mode='view'), camera_azimuth_deg=AZ)
shutil.move(r.shaded_model_save_path, dst)
shutil.rmtree(work, ignore_errors=True)
json.dump(dict(info=info, skipped=False, w=W, flow=USE_FLOW, use2d=USE_2D, sec=round(time.time() - t0, 1)),
          open(os.path.join(S, 'proj.json'), 'w'), ensure_ascii=False)
say(stage='proj', msg='投影貼圖完成', sec=round(time.time() - t0, 1))
