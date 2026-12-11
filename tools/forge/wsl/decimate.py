# 模型工坊：減面＋重新烘焙貼圖（conda 環境 mva：pymeshlab、trimesh、xatlas、scipy）
# 用法：python decimate.py <輸入 GLB> <輸出 GLB> <三角形預算> [貼圖邊長，預設 1024]
#   引擎的網格（TRELLIS 等）在貼圖座標的接縫處頂點是分開的、又很碎：保留貼圖座標的減面（MeshLab 的 with_texture）
#   在接縫處會撕開、拉出尖刺（2026-12-11 實測坦克 28.6 萬 → 7759 面變成一堆碎片），所以改成：
#   1. 只看形狀的二次誤差邊收縮（先焊接頂點）；2. xatlas 重新展 UV；3. 原網格表面密集取樣（位置＋貼圖顏色），
#   每個貼圖像素找最近的取樣點的顏色（KD 樹）；4. 往外擴幾圈填掉接縫的空隙
import os, sys, tempfile
import numpy as np
import pymeshlab
import trimesh
import xatlas
from PIL import Image
from scipy.spatial import cKDTree

src, dst, budget = sys.argv[1], sys.argv[2], int(sys.argv[3])
TEX = int(sys.argv[4]) if len(sys.argv) > 4 else 1024
sc = trimesh.load(src, force='scene')
geoms = [g.copy().apply_transform(sc.graph.get(n)[0]) for n in sc.graph.nodes_geometry for g in [sc.geometry[sc.graph.get(n)[1]]]]
t0 = sum(len(g.faces) for g in geoms)


def surface_samples(m, n):
    """網格表面取樣 n 點：位置與顏色（有貼圖取貼圖、有頂點色取頂點色、都沒有就灰）"""
    pts, fi = trimesh.sample.sample_surface(m, n, seed=1)
    vis = m.visual
    img = None
    if isinstance(vis, trimesh.visual.TextureVisuals) and vis.uv is not None:
        mat = vis.material
        img = getattr(mat, 'baseColorTexture', None) or getattr(mat, 'image', None)
    bc = trimesh.triangles.points_to_barycentric(m.triangles[fi], pts)
    if img is not None:
        tex = np.asarray(img.convert('RGB'), np.float32)
        uv = (vis.uv[m.faces[fi]] * bc[:, :, None]).sum(1)
        h, w = tex.shape[:2]
        x = np.clip(((uv[:, 0] % 1.0) * w).astype(int), 0, w - 1)
        y = np.clip(((1 - uv[:, 1] % 1.0) * h).astype(int), 0, h - 1)
        col = tex[y, x]
        fac = getattr(vis.material, 'baseColorFactor', None)
        if fac is not None:
            f = np.asarray(fac[:3], np.float32)
            col = col * (f / 255.0 if f.max() > 1 else f)
        return pts, col
    try:
        vc = m.visual.to_color().vertex_colors[:, :3].astype(np.float32)
        return pts, (vc[m.faces[fi]] * bc[:, :, None]).sum(1)
    except Exception:
        return pts, np.full((len(pts), 3), 160, np.float32)


# 原網格的顏色取樣（每個網格依面積分配點數）
area = np.array([g.area for g in geoms])
P_all, C_all = [], []
for g, a in zip(geoms, area):
    k = max(1000, int(3_000_000 * a / max(area.sum(), 1e-9)))
    p, c = surface_samples(g, k)
    P_all.append(p)
    C_all.append(c)
pts, col = np.concatenate(P_all), np.concatenate(C_all)
tree = cKDTree(pts)

# 1. 只看形狀的減面
mesh = trimesh.util.concatenate([trimesh.Trimesh(g.vertices, g.faces, process=False) for g in geoms])
tmp = tempfile.mkdtemp()
ply = os.path.join(tmp, 'm.ply')
mesh.export(ply)
ms = pymeshlab.MeshSet()
ms.load_new_mesh(ply)
ms.meshing_merge_close_vertices(threshold=getattr(pymeshlab, 'PercentageValue', getattr(pymeshlab, 'Percentage', None))(0.05))
ms.meshing_remove_duplicate_faces()
ms.meshing_remove_null_faces()
ms.meshing_remove_unreferenced_vertices()
tgt = int(budget * 0.97)
for _ in range(6):
    n = ms.current_mesh().face_number()
    if n <= budget:
        break
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=tgt, qualitythr=0.4, preservenormal=True, preservetopology=False,
                                                optimalplacement=True, planarquadric=True, autoclean=True)
    if ms.current_mesh().face_number() >= n:
        break
cm = ms.current_mesh()
low = trimesh.Trimesh(cm.vertex_matrix(), cm.face_matrix(), process=False)

# 2. 重新展 UV
vmap, F2, uvs = xatlas.parametrize(low.vertices.astype(np.float32), low.faces.astype(np.uint32))
V2 = low.vertices[vmap]

# 3. 每個貼圖像素的 3D 位置（UV 三角形裡做重心內插），取原網格最近的幾個取樣點的平均顏色
img = np.zeros((TEX, TEX, 3), np.float32)
filled = np.zeros((TEX, TEX), bool)
UV = uvs * TEX
for f in range(len(F2)):
    a, b, c = UV[F2[f]]
    x0, x1 = int(np.floor(min(a[0], b[0], c[0]))), int(np.ceil(max(a[0], b[0], c[0])))
    y0, y1 = int(np.floor(min(a[1], b[1], c[1]))), int(np.ceil(max(a[1], b[1], c[1])))
    d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
    if abs(d) < 1e-12:
        continue
    xs, ys = np.meshgrid(np.arange(x0, x1 + 1), np.arange(y0, y1 + 1))
    qx, qy = xs.ravel() + 0.5, ys.ravel() + 0.5
    l1 = ((b[1] - c[1]) * (qx - c[0]) + (c[0] - b[0]) * (qy - c[1])) / d
    l2 = ((c[1] - a[1]) * (qx - c[0]) + (a[0] - c[0]) * (qy - c[1])) / d
    l3 = 1 - l1 - l2
    ok = (l1 >= -0.02) & (l2 >= -0.02) & (l3 >= -0.02)
    if not ok.any():
        continue
    tri = V2[F2[f]]
    pos = l1[ok, None] * tri[0] + l2[ok, None] * tri[1] + l3[ok, None] * tri[2]
    px = np.clip(qx[ok].astype(int), 0, TEX - 1)
    py = TEX - 1 - np.clip(qy[ok].astype(int), 0, TEX - 1)
    _, nn = tree.query(pos, k=4)
    img[py, px] = col[nn].mean(1)
    filled[py, px] = True

# 4. 接縫的空隙往外擴（mip 取樣時不會帶進黑邊）
for _ in range(8):
    if filled.all():
        break
    acc = np.zeros_like(img)
    cnt = np.zeros(filled.shape, np.float32)
    for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
        sf = np.roll(filled, (dy, dx), (0, 1))
        acc += np.roll(img, (dy, dx), (0, 1)) * sf[..., None]
        cnt += sf
    grow = ~filled & (cnt > 0)
    img[grow] = acc[grow] / cnt[grow, None]
    filled |= grow

tex = Image.fromarray(np.clip(img, 0, 255).astype(np.uint8))
mat = trimesh.visual.material.PBRMaterial(baseColorTexture=tex, metallicFactor=0.0, roughnessFactor=0.8)
trimesh.Trimesh(V2, F2, visual=trimesh.visual.TextureVisuals(uv=uvs, material=mat), process=False).export(dst)
print('DEC', t0, len(F2), 'rebake', TEX, flush=True)
