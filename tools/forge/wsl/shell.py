# 模型工坊：機甲整台 → 外殼的來源（docs/model-forge-design.md 的 M1；conda 環境 mva：trimesh、scipy）
# 用法：python shell.py <項目資料夾>
#   1. 選定的引擎與版本：pick.json（網頁選的），沒有時依指標自動選（輪廓 IoU＋外觀相似－顏色差）
#   2. 整理成 Tripo／TRELLIS 輸出的樣子：單一網格（保留貼圖）、高度 1、腳底 y＝−0.5、xz 置中、+Z 正面 → shell/source.glb
#   3. 切割設定的草稿（scripts/glb-split-mech.mjs 的 cfg.mjs 格式，docs/glb-to-proc.md 第 10 節）：
#      對稱面 X0＝左右鏡像最吻合的位置；水平切片找出腳的分岔（髖）、手臂和身體分開的範圍（肩、手腕）、脖子（最窄）；
#      關節的 x 取那一層右側（x<X0）連通塊的中心；色槽依貼圖的亮度分亮／暗／橘。這些都是起點，切面要看圖修。
#   4. shell/preview.png：正面的點雲（貼圖的顏色）＋關節與切面的標示
#   輸出 result.json：{ pick, source, cfg, preview, tris, size, cfg_info }
import json, os, sys, time
import numpy as np
import trimesh
from scipy.spatial import cKDTree
from PIL import Image, ImageDraw


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


D = os.path.abspath(sys.argv[1])
R = json.load(open(os.path.join(D, 'req.json'), encoding='utf-8'))
OUT = os.path.join(D, 'shell')
os.makedirs(OUT, exist_ok=True)
say(stage='shell', msg='整理外殼的來源')

# ── 1. 選定 ──
def score(m):
    return m['iou'] + m['dino'] - m['dE'] / 100


pick = None
pf = os.path.join(D, 'pick.json')
if os.path.exists(pf):
    pick = json.load(open(pf))
cands = []
for e in R.get('engines', []):
    try:
        r = json.load(open(os.path.join(D, e, 'result.json')))
    except Exception:
        continue
    for v in r.get('variants', []):
        cands.append((score(v['m']) if v.get('m') and 'iou' in v['m'] else -9, e, v['v'], v['glb']))
if not cands:
    raise SystemExit('沒有可以用的引擎結果')
if pick:
    hit = [c for c in cands if c[1] == pick['engine'] and c[2] == pick['v']]
    if not hit:
        raise SystemExit('選定的版本不存在')
    c = hit[0]
else:
    # 自動：分數最好的；同一個引擎優先投影版（貼圖最貼主圖、色槽比較乾淨）
    c = max(cands, key=lambda c: (c[0] + (0.02 if c[2] == 'proj' else 0)))
pick = {'engine': c[1], 'v': c[2]}
src = os.path.join(D, c[3])

# ── 2. 整理 ──
sc = trimesh.load(src, force='scene')
mesh = sc.dump(concatenate=True) if hasattr(sc, 'dump') else sc
if isinstance(mesh, list):
    mesh = trimesh.util.concatenate(mesh)
lo, hi = mesh.bounds
h = hi[1] - lo[1]
T = np.eye(4)
T[:3, :3] *= 1.0 / h
T[:3, 3] = [-(lo[0] + hi[0]) / 2 / h, -lo[1] / h - 0.5, -(lo[2] + hi[2]) / 2 / h]
mesh.apply_transform(T)
src_out = os.path.join(OUT, 'source.glb')
mesh.export(src_out)
lo, hi = mesh.bounds
size = (hi - lo).tolist()
say(stage='shell', msg=f'來源：{len(mesh.faces)} 個三角形')

# ── 3. 草稿 ──
pts, fi = trimesh.sample.sample_surface(mesh, 120000, seed=3)
def vertex_colors(m):
    """每個頂點的顏色：有貼圖時依貼圖座標取樣，沒有時用頂點色或材質的底色"""
    vis = m.visual
    try:
        mat = vis.material
        img = getattr(mat, 'baseColorTexture', None) or getattr(mat, 'image', None)
        if img is not None and getattr(vis, 'uv', None) is not None:
            a = np.asarray(img.convert('RGB'), np.float32)
            uv = np.asarray(vis.uv, np.float64) % 1.0
            px = np.clip((uv[:, 0] * a.shape[1]).astype(int), 0, a.shape[1] - 1)
            py = np.clip(((1 - uv[:, 1]) * a.shape[0]).astype(int), 0, a.shape[0] - 1)
            return a[py, px]
        if getattr(mat, 'baseColorFactor', None) is not None:
            return np.tile(np.asarray(mat.baseColorFactor[:3], np.float32), (len(m.vertices), 1))
    except Exception:
        pass
    try:
        return vis.to_color().vertex_colors[:, :3].astype(np.float32)
    except Exception:
        return np.full((len(m.vertices), 3), 160, np.float32)


cols = vertex_colors(mesh)[mesh.faces[fi]].mean(1)
GROUND = float(lo[1])

# 對稱面：x → 2·X0 − x 之後和原本的點最吻合
tree = cKDTree(pts)
sub = pts[::6]
best = (9, 0.0)
for x0 in np.arange(-0.08, 0.0801, 0.002):
    m = sub.copy()
    m[:, 0] = 2 * x0 - m[:, 0]
    d = tree.query(m)[0].mean()
    if d < best[0]:
        best = (d, float(x0))
symErr, X0 = best
P = pts - [X0, 0, 0]  # 以對稱面為 x＝0

# 水平切片：每一層的 x 方向連通塊（0.012 的空隙算分開）
NY = 160
ys = np.linspace(GROUND, GROUND + 1, NY + 1)


def clusters(xs, gap=0.012):
    if not len(xs):
        return []
    xs = np.sort(xs)
    cut = np.where(np.diff(xs) > gap)[0]
    out, s = [], 0
    for c in list(cut) + [len(xs) - 1]:
        out.append((xs[s], xs[c], len(xs[s:c + 1])))
        s = c + 1
    return [c for c in out if c[2] > 8]


sl = []
for i in range(NY):
    m = (P[:, 1] >= ys[i]) & (P[:, 1] < ys[i + 1])
    cl = clusters(P[m, 0])
    sl.append({'y': (ys[i] + ys[i + 1]) / 2, 'cl': cl, 'w': (cl[-1][1] - cl[0][0]) if cl else 0})
Y = np.array([s['y'] for s in sl])
# 腳的分岔：從下往上，中線（|x|<0.015）沒有點的最高一層＝胯下（下半身最可靠的特徵）
gapRows = [s for s in sl if s['cl'] and not any(a < 0.015 and b > -0.015 for a, b, n in s['cl']) and s['y'] < GROUND + 0.6]
crotch = max((s['y'] for s in gapRows), default=GROUND + 0.45)
# 機甲的比例：關節的高度照 tools/mech-src 的 trooper、heavy2、gunwalker 手調的關節（離地的高度，總高 1）平均；
# 量得到而且合理的特徵（胯下、肩甲最寬的一層、脖子最窄的一層）再往量到的值靠一半
TPL = dict(ankle=0.07, knee=0.23, hip=0.43, wrist=0.47, waist=0.6, elbow=0.63, shoulder=0.72, neck=0.8)
TOP = float(P[:, 1].max())
H0 = TOP - GROUND
y_ = {k: GROUND + v * H0 for k, v in TPL.items()}
found = {}
if abs((crotch - 0.03) - y_['hip']) < 0.08:
    found['hip'] = crotch - 0.03
upr = [s for s in sl if y_['shoulder'] - 0.08 < s['y'] < y_['shoulder'] + 0.1 and s['w'] > 0]
wide = max(upr, key=lambda s: s['w']) if upr else {'y': y_['shoulder'] + 0.03, 'w': 0.6}
# 肩甲最寬的一層常常落在手的高度（手臂往外張）：高度只用比例，寬度拿來定肩的 x
halfW = wide['w'] / 2
for k, v in found.items():
    y_[k] = (y_[k] + v) / 2
# 脖子照比例（這些機甲的頭常常埋在肩甲之間，最窄的一層不可靠）；頭的半寬＝脖子以上、跨過中線的那一塊的寬度（取偏窄的 15%：寬的那幾層是肩甲連在一起）
cw = []
for s in sl:
    if s['y'] > y_['neck'] + 0.02:
        for a, b, n in s['cl']:
            if a < 0.01 and b > -0.01:
                cw.append(max(-a, b))
headHalf = float(np.percentile(cw, 15)) + 0.02 if cw else 0.08
hip, knee, ankle, wrist, elbow, shoulder, neck, waist = (y_[k] for k in ('hip', 'knee', 'ankle', 'wrist', 'elbow', 'shoulder', 'neck', 'waist'))
armTop, armBot = shoulder, wrist


def side_x(y, outer=True):
    """那一層右側（x<0）的連通塊中心：outer＝最外側（手臂；不超過肩寬的 0.95），否則最靠近中線的（腳）"""
    s = sl[int(np.clip(np.searchsorted(Y, y), 0, NY - 1))]
    right = [c for c in s['cl'] if (c[0] + c[1]) / 2 < -0.01 and (not outer or (c[0] + c[1]) / 2 > -halfW * 0.95)]
    if not right:
        return -halfW * 0.6
    c = min(right, key=lambda c: c[0]) if outer else max(right, key=lambda c: c[1])
    return float((c[0] + c[1]) / 2)


def zc(y, x, r=0.04):
    m = (np.abs(P[:, 1] - y) < 0.015) & (np.abs(P[:, 0] - x) < r)
    return float(np.median(P[m, 2])) if m.any() else 0.0


J = {}
for k, y, outer, yq in (('elbow', elbow, True, elbow), ('wrist', wrist, True, wrist),
                        ('hip', hip, False, hip - 0.04), ('knee', knee, False, knee), ('ankle', ankle, False, ankle)):
    x = side_x(yq, outer)
    J[k] = [round(x, 3), round(float(y), 3), round(zc(y, x), 3)]
sx = -halfW * 0.68  # 肩的關節球在肩甲下面、肩寬的 2/3 左右
J['shoulder'] = [round(sx, 3), round(float(shoulder), 3), round(zc(shoulder, sx), 3)]
J['neck'] = [0, round(float(neck), 3), round(zc(neck, 0), 3)]
J['waist'] = [0, round(float(waist), 3), round(zc(waist, 0), 3)]
armX = round(sx + 0.06, 3)  # 手臂的內緣

# 色槽：亮度與橘色的比例（給 slotOf 的門檻參考）
lum = (cols @ [0.299, 0.587, 0.114]) / 255
orange = (cols[:, 0] > cols[:, 2] * 1.6) & (cols[:, 0] > 120) & (cols[:, 1] > 50)
dark = lum < np.percentile(lum, 35)
slots = [float(((~dark) & ~orange).mean()), float((dark & ~orange).mean()), float(orange.mean())]
LUM = float(np.percentile(lum, 35))

cfg = f'''// __NAME__：模型工坊（docs/model-forge-design.md 的 M1）自動產生的**草稿**——{pick['engine']} 的{ {'trellis': '自帶貼圖', 'mva': 'MV-Adapter', 'proj': '投影版'}[pick['v']] }、
// 單一網格、高度正規化成 1。給 scripts/glb-split-mech.mjs 用（docs/glb-to-proc.md 第 10 節）。
// 座標是來源 GLB 平移 X0 之後的（+Z 正面、Y 朝上；x<0＝機體的右側）。
// 自動找的：對稱面（鏡像誤差 {symErr:.4f}）、胯下 {crotch:.3f}、手臂和身體分開的範圍 {armBot:.3f}～{armTop:.3f}、脖子（最窄）{neck:.3f}。
// **要看圖修**：切面的 where 範圍、種子點、fallback、色槽的門檻，照第 10 節的方法對著截圖一個一個確認。
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp___NAME___joints.js', 'TMP___NAME___JOINTS'];
export const X0 = {X0:.4f};
export const SCALE = 10.35; // 和其他機型一樣（身高約 9.7 m；外框含背後的東西時要調）
export const GROUND = {GROUND:.4f};

const nrm = (a) => {{
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
}};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 關節（旋轉中心；右側）
export const JOINTS = {json.dumps(J, indent=2).replace('"', '')};
const J = JOINTS;
const FA = nrm([J.wrist[0] - J.elbow[0], J.wrist[1] - J.elbow[1], J.wrist[2] - J.elbow[2]]);
const inArm = (x, y) => y > J.wrist[1] - 0.09 && y < J.shoulder[1] && x < {armX:.3f};
const inLeg = (x, y) => y < J.hip[1] && x < -0.005;
export const CUTS = [
  {{ name: 'shoulder', n: [0, 1, 0], d: J.shoulder[1], where: (x, y) => x < {armX:.3f} && y > J.shoulder[1] - 0.05 && y < J.shoulder[1] + 0.05 }},
  {{ name: 'armSide', n: [1, 0, 0], d: {armX:.3f}, where: (x, y) => y > J.wrist[1] && y < J.shoulder[1] }},
  {{ name: 'elbow', n: FA, d: dot(FA, J.elbow), where: inArm }},
  {{ name: 'wrist', n: FA, d: dot(FA, J.wrist), where: inArm }},
  {{ name: 'hip', n: [0, 1, 0], d: J.hip[1], where: (x, y) => x > {armX:.3f} && y > J.hip[1] - 0.06 && y < J.hip[1] + 0.04 }},
  {{ name: 'knee', n: [0, 1, 0], d: J.knee[1], where: inLeg }},
  {{ name: 'ankle', n: [0, 1, 0], d: J.ankle[1], where: inLeg }},
  {{ name: 'neck', n: [0, 1, 0], d: J.neck[1], where: (x, y) => x > {-headHalf:.3f} && y > J.neck[1] - 0.04 && y < J.neck[1] + 0.04 }},
  {{ name: 'headSide', n: [1, 0, 0], d: {-headHalf:.3f}, where: (x, y) => y > J.neck[1] && x > {-headHalf - 0.05:.3f} && x < {-headHalf + 0.05:.3f} }},
  {{ name: 'waist', n: [0, 1, 0], d: J.waist[1], where: (x, y) => x > {armX:.3f} && y > J.waist[1] - 0.04 && y < J.waist[1] + 0.04 }},
];
const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
export const SEEDS = {{
  head: [[0, (J.neck[1] + {hi[1]:.3f}) / 2, J.neck[2]]],
  core: [[0, (J.waist[1] + J.neck[1]) / 2, J.waist[2] + 0.06]],
  pelvis: [[0, (J.hip[1] + J.waist[1]) / 2, J.waist[2] + 0.06]],
  upper: [mid(J.shoulder, J.elbow)],
  fore: [mid(J.elbow, J.wrist)],
  hand: [[J.wrist[0], J.wrist[1] - 0.04, J.wrist[2]]],
  thigh: [mid(J.hip, J.knee)],
  shin: [mid(J.knee, J.ankle)],
  foot: [[J.ankle[0], (J.ankle[1] + GROUND) / 2, J.ankle[2] + 0.02]],
}};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {{
  if (inArm(x, y)) {{
    const p = [x, y, z];
    if (dot(FA, p) > dot(FA, J.wrist)) return 'hand';
    if (dot(FA, p) > dot(FA, J.elbow)) return 'fore';
    return 'upper';
  }}
  if (inLeg(x, y)) return y < J.ankle[1] ? 'foot' : y < J.knee[1] ? 'shin' : 'thigh';
  if (y > J.neck[1] && x > {-headHalf:.3f}) return 'head';
  if (y < J.waist[1]) return 'pelvis';
  return 'core';
}}
// 色槽：亮的＝main、暗的＝joint、橘（燈、標示）＝acc（來源的比例：亮 {slots[0]:.0%}、暗 {slots[1]:.0%}、橘 {slots[2]:.0%}）
export const LUM = {LUM:.3f};
export function slotOf(c) {{
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  if (c[0] > c[2] * 1.6 && c[0] > 120 && c[1] > 50) return 3;
  return lum >= LUM ? 0 : 2;
}}
export const SLOT_SMOOTH = {{ r: 0.02, rounds: 3, keep: [3] }};
export const SLOT_COL = [
  [0.75, 0.76, 0.78],
  [0.45, 0.47, 0.47],
  [0.12, 0.12, 0.13],
  [0.95, 0.45, 0.1],
];
export const PIECES = {{
  pelvis: {{ central: true, origin: [0, GROUND, 0], tris: 2600 }},
  core: {{ central: true, origin: 'waist', tris: 4600 }},
  head: {{ central: true, origin: 'neck', tris: 900 }},
  upper: {{ origin: 'shoulder', tris: 800 }},
  fore: {{ origin: 'elbow', tris: 600, pitchTo: ['elbow', 'wrist'] }},
  hand: {{ origin: 'wrist', tris: 460, pitchTo: ['elbow', 'wrist'] }},
  thigh: {{ origin: 'hip', tris: 1300 }},
  shin: {{ origin: 'knee', tris: 1000 }},
  foot: {{ origin: 'ankle', tris: 680 }},
}};
export const EXTRA = {{
  backpack: [0, J.waist[1] + 0.08, {lo[2] + 0.04:.3f}],
  back: [J.shoulder[0], J.shoulder[1] + 0.12, J.shoulder[2]],
  grip: {{ p: [0, -0.42, 0.1], r: [90, 0, 0] }},
}};
'''
open(os.path.join(OUT, 'cfg.mjs'), 'w', encoding='utf-8').write(cfg)

# ── 4. 預覽：正面的點雲＋關節與切面 ──
S = 900
img = Image.new('RGB', (S, S), (255, 255, 255))
order = np.argsort(pts[:, 2])  # 後面的先畫
px = ((P[order, 0] + 0.55) / 1.1 * S).astype(int)
py = ((GROUND + 1.0 - P[order, 1]) * S * 0.9 + S * 0.05).astype(int)
a = np.asarray(img).copy()
ok = (px >= 0) & (px < S) & (py >= 0) & (py < S)
for dx in (0, 1):
    for dy in (0, 1):
        a[np.clip(py[ok] + dy, 0, S - 1), np.clip(px[ok] + dx, 0, S - 1)] = cols[order][ok].astype(np.uint8)
img = Image.fromarray(a)
d = ImageDraw.Draw(img)
toS = lambda x, y: ((x + 0.55) / 1.1 * S, (GROUND + 1.0 - y) * S * 0.9 + S * 0.05)
for k, col in (('shoulder', (255, 80, 0)), ('elbow', (255, 160, 0)), ('wrist', (255, 200, 0)), ('hip', (0, 140, 255)),
               ('knee', (0, 190, 255)), ('ankle', (0, 230, 230)), ('neck', (200, 0, 200)), ('waist', (120, 0, 255))):
    x, y = toS(J[k][0], J[k][1])
    d.line([(0, y), (S, y)], fill=col + (0,), width=1)
    d.ellipse([x - 7, y - 7, x + 7, y + 7], outline=col, width=3)
    d.text((6, y - 12), k, fill=col)
x, _ = toS(0, 0)
d.line([(x, 0), (x, S)], fill=(0, 160, 0), width=1)
img.save(os.path.join(OUT, 'preview.png'))

res = {
    'pick': pick, 'auto': not os.path.exists(pf), 'source': 'shell/source.glb', 'cfg': 'shell/cfg.mjs', 'preview': 'shell/preview.png',
    'tris': int(len(mesh.faces)), 'size': size, 't': int(time.time()),
    'cfg_info': {'X0': X0, 'symErr': float(symErr), 'crotch': float(crotch), 'shoulder': float(shoulder), 'elbow': float(elbow),
                 'wrist': float(wrist), 'hip': float(hip), 'knee': float(knee), 'ankle': float(ankle), 'neck': float(neck),
                 'waist': float(waist), 'headHalf': headHalf, 'slots': slots, 'joints': J},
}
json.dump(res, open(os.path.join(D, 'result.json'), 'w'), ensure_ascii=False)
say(stage='done', msg=f"外殼的來源完成（{pick['engine']}・{pick['v']}）")
