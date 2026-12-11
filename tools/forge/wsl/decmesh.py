# 模型工坊「減面」：只看形狀的減面＋展 UV（conda 環境 mva：pymeshlab、trimesh、xatlas）
# 用法：python decmesh.py <輸入 OBJ（decprep.py 由 Blender 轉的）> <輸出 OBJ> <三角形數> [貼圖邊長，預設 2048]
#   不管原本的貼圖座標（引擎的網格在 UV 接縫處頂點是分開的，保留 UV 的減面會在接縫撕開、拉出尖刺），
#   先焊接頂點、再做二次誤差邊收縮；貼圖之後由 decbake.py 從原網格烘焙回來（test-results/remesh/ 的實測）
#   UV 用 xatlas 展：不重疊、島之間留 2＋1 個像素（Blender 的 Smart UV 在曲面上會折疊重疊、貼圖只用到約三成）；
#   OBJ 帶 vt 交給 decbake.py
#   注意：這個環境的 pymeshlab 和 trimesh 的 to_geometry 一起用會當掉，所以照 decimate.py 的做法：
#   各網格套上節點的變換、只取頂點與面合併，存成 PLY 再交給 MeshLab
import os, sys, time, tempfile
import numpy as np
import pymeshlab
import trimesh
import xatlas

src, dst, n = sys.argv[1], sys.argv[2], int(sys.argv[3])
TEX = int(sys.argv[4]) if len(sys.argv) > 4 else 2048
t0 = time.time()
sc = trimesh.load(src, force='scene')
geoms = []
for nd in sc.graph.nodes_geometry:
    T, g = sc.graph.get(nd)
    geoms.append(sc.geometry[g].copy().apply_transform(T))
mesh = trimesh.util.concatenate([trimesh.Trimesh(g.vertices, g.faces, process=False) for g in geoms])
ply = os.path.join(tempfile.mkdtemp(), 'm.ply')
mesh.export(ply)
ms = pymeshlab.MeshSet()
ms.load_new_mesh(ply)
ms.meshing_merge_close_vertices(threshold=getattr(pymeshlab, 'PercentageValue', getattr(pymeshlab, 'Percentage', None))(0.01))
ms.meshing_remove_duplicate_faces()
ms.meshing_remove_null_faces()
ms.meshing_remove_unreferenced_vertices()
for _ in range(4):
    # 一次減不到時再減（autoclean 偶爾留下幾個面）
    cur = ms.current_mesh().face_number()
    if cur <= n:
        break
    ms.meshing_decimation_quadric_edge_collapse(targetfacenum=n, qualitythr=0.4, preservenormal=True,
                                                preservetopology=False, optimalplacement=True,
                                                planarquadric=True, autoclean=True)
    if ms.current_mesh().face_number() >= cur:
        break
cm = ms.current_mesh()
os.remove(ply)
V = np.asarray(cm.vertex_matrix(), np.float32)
F = np.asarray(cm.face_matrix(), np.uint32)
tu = time.time()
at = xatlas.Atlas()
at.add_mesh(V, F)
po = xatlas.PackOptions()
po.resolution = TEX
po.padding = 2  # 島之間 2 個像素（另外 bilinear 再留 1 個）：TRELLIS 的機甲很碎（5 萬面約 9000 個島），4 個像素時間距吃掉一大半貼圖
po.bilinear = True
po.rotate_charts = True
at.generate(xatlas.ChartOptions(), po)
vmap, F2, UV = at[0]
with open(dst, 'w') as f:
    # 位置用原本焊接好的頂點（UV 接縫兩側共用頂點，平滑法線不會斷），vt 用 xatlas 的
    f.write(''.join('v %.6f %.6f %.6f\n' % tuple(v) for v in V))
    f.write(''.join('vt %.6f %.6f\n' % tuple(u) for u in UV))
    P = vmap[F2] + 1
    f.write(''.join('f %d/%d %d/%d %d/%d\n' % (p[0], t[0] + 1, p[1], t[1] + 1, p[2], t[2] + 1) for p, t in zip(P, F2)))
print('DECMESH', len(mesh.faces), len(F2), 'uv', round(time.time() - tu, 1), 'sec', round(time.time() - t0, 1), flush=True)
