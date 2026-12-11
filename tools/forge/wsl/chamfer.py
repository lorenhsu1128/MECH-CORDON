# 第 0 期：引擎的形狀 vs 標準答案（Tripo 的外殼），兩者都是 norm.py 換過座標系的（最長邊 1、置中、+Z 正面）
# 用法：python chamfer.py <標準答案 norm.glb> <引擎 norm.glb>…  → 每個一行 CHAMFER {…}
#   cd＝雙向 Chamfer 距離的平均（越低越好，單位＝最長邊的比例）、f1＝距離 1% 以內的 F-score（越高越好）、
#   ncos＝最近點的法線夾角 cos 的平均（越高越好：表面的方向對不對）
import sys, json, numpy as np, trimesh
from scipy.spatial import cKDTree

N = 60000


def pts(path):
    m = trimesh.load(path, force='mesh')
    p, fi = trimesh.sample.sample_surface(m, N, seed=1)
    return p, m.face_normals[fi]


gp, gn = pts(sys.argv[1])
gt = cKDTree(gp)
for f in sys.argv[2:]:
    p, n = pts(f)
    d1, i1 = gt.query(p)
    d2, i2 = cKDTree(p).query(gp)
    tau = 0.01
    pr, rc = (d1 < tau).mean(), (d2 < tau).mean()
    f1 = 2 * pr * rc / max(pr + rc, 1e-9)
    ncos = (np.abs((n * gn[i1]).sum(1)).mean() + np.abs((gn * n[i2]).sum(1)).mean()) / 2
    print('CHAMFER', json.dumps({'file': f, 'cd': round(float(d1.mean() + d2.mean()) / 2, 4), 'f1': round(float(f1), 3), 'ncos': round(float(ncos), 3)}))
