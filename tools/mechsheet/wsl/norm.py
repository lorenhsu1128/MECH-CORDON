# 機甲設計圖：把其他 3D 引擎的 GLB 換成 TRELLIS.2 的座標系（engines.sh 呼叫；conda 環境 mva，要 trimesh）
#   TRELLIS.2：glTF 的 Y 朝上、正面朝 +Z、外框置中、最長邊 1
# 用法：python norm.py <輸入 GLB／OBJ> <輸出 GLB> [up=y|z|-y|-z|x|-x] [front=+z|-z|+x|-x|auto]
#   up 沒給＝y；front 沒給或 auto＝看腳尖（腳底最下面一層的頂點比小腿突出的那一側＝正面，人物與機甲都適用）
import sys
import numpy as np
import trimesh

src, dst = sys.argv[1], sys.argv[2]
opt = dict(a.split('=', 1) for a in sys.argv[3:])
AX = {'x': [1, 0, 0], 'y': [0, 1, 0], 'z': [0, 0, 1]}


def vec(s):
    s = s.strip().lower()
    sg = -1.0 if s.startswith('-') else 1.0
    return sg * np.array(AX[s.lstrip('+-')], float)


sc = trimesh.load(src, force='scene')


def verts(scene):
    g = scene.to_geometry() if hasattr(scene, 'to_geometry') else scene.dump(concatenate=True)
    return np.asarray(g.vertices)


def rot_to(a, b):
    """把單位向量 a 轉到 b 的旋轉（4×4）"""
    a = a / np.linalg.norm(a); b = b / np.linalg.norm(b)
    c = np.cross(a, b); d = float(np.dot(a, b))
    if np.linalg.norm(c) < 1e-8:
        if d > 0:
            return np.eye(4)
        # 反向：繞任一條垂直軸轉 180°
        p = np.array([1.0, 0, 0]) if abs(a[0]) < 0.9 else np.array([0, 0, 1.0])
        return trimesh.transformations.rotation_matrix(np.pi, np.cross(a, p))
    return trimesh.transformations.rotation_matrix(np.arctan2(np.linalg.norm(c), d), c)


# 1. 朝上的軸 → +Y
sc.apply_transform(rot_to(vec(opt.get('up', 'y')), np.array([0, 1.0, 0])))

# 2. 正面 → +Z
f = opt.get('front', 'auto')
if f == 'auto':
    v = verts(sc); h = v[:, 1]; H = np.ptp(h)
    foot = v[h < h.min() + 0.03 * H]
    shin = v[(h > h.min() + 0.08 * H) & (h < h.min() + 0.15 * H)]
    if len(foot) and len(shin):
        dx, dz = foot[:, [0, 2]].mean(0) - shin[:, [0, 2]].mean(0)
        f = ('+z' if dz > 0 else '-z') if abs(dz) >= abs(dx) else ('+x' if dx > 0 else '-x')
    else:
        f = '+z'
    print('NORM front(auto)', f, flush=True)
fv = vec(f)
sc.apply_transform(rot_to(fv, np.array([0, 0, 1.0])))

# 3. 置中、最長邊 1
v = verts(sc); lo, hi = v.min(0), v.max(0)
T = np.eye(4); T[:3, 3] = -(lo + hi) / 2
S = np.eye(4) * (1.0 / max(1e-6, float(np.max(hi - lo)))); S[3, 3] = 1
sc.apply_transform(S @ T)
sc.export(dst)
v = verts(trimesh.load(dst, force='scene'))
print('NORM done', dst, v.min(0).round(3).tolist(), v.max(0).round(3).tolist(), flush=True)
