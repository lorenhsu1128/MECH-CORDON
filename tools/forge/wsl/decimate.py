# 模型工坊：保留貼圖的減面（conda 環境 mva：pymeshlab、trimesh）
# 用法：python decimate.py <輸入 GLB> <輸出 GLB> <三角形預算>
#   引擎的網格（TRELLIS 等）在貼圖座標的接縫處頂點是分開的、又很碎，Blender 的 Decimate 減不下去，
#   所以改用 MeshLab 的「保留貼圖座標的二次誤差邊收縮」：先焊接頂點，再減到預算的 97%，貼圖不動
import os, sys, tempfile
import numpy as np
import pymeshlab
import trimesh

src, dst, budget = sys.argv[1], sys.argv[2], int(sys.argv[3])
sc = trimesh.load(src, force='scene')
geoms = [g.copy().apply_transform(sc.graph.get(n)[0]) for n in sc.graph.nodes_geometry for g in [sc.geometry[sc.graph.get(n)[1]]]]
mesh = geoms[0] if len(geoms) == 1 else trimesh.util.concatenate(geoms)
tmp = tempfile.mkdtemp()
obj = os.path.join(tmp, 'm.obj')
mesh.export(obj)
t0 = len(mesh.faces)
ms = pymeshlab.MeshSet()
ms.load_new_mesh(obj)
has_tex = ms.current_mesh().has_wedge_tex_coord() or ms.current_mesh().has_vertex_tex_coord()
if ms.current_mesh().has_vertex_tex_coord() and not ms.current_mesh().has_wedge_tex_coord():
    ms.compute_texcoord_transfer_vertex_to_wedge()
ms.meshing_merge_close_vertices(threshold=getattr(pymeshlab, "PercentageValue", getattr(pymeshlab, "Percentage", None))(0.01))
ms.meshing_remove_duplicate_faces()
ms.meshing_remove_null_faces()
tgt = int(budget * 0.97)
for _ in range(4):
    n = ms.current_mesh().face_number()
    if n <= budget:
        break
    if has_tex:
        ms.meshing_decimation_quadric_edge_collapse_with_texture(targetfacenum=tgt, qualitythr=0.3, preserveboundary=False,
                                                                 preservenormal=True, planarquadric=True, extratcoordw=1.0)
    else:
        ms.meshing_decimation_quadric_edge_collapse(targetfacenum=tgt, qualitythr=0.3, preservenormal=True,
                                                    planarquadric=True, autoclean=True)
    if ms.current_mesh().face_number() > n * 0.97:  # 卡住：貼圖接縫擋住，接縫的權重放低再試
        has_tex = False
out = os.path.join(tmp, 'o.obj')
ms.save_current_mesh(out, save_wedge_texcoord=True)
m2 = trimesh.load(out, force='mesh')
# 材質照原本的（MeshLab 存的 OBJ 會把貼圖另外寫，trimesh 讀回時有時候是空的）
if hasattr(mesh.visual, 'material') and hasattr(m2.visual, 'uv') and m2.visual.uv is not None:
    m2.visual = trimesh.visual.TextureVisuals(uv=m2.visual.uv, material=mesh.visual.material)
m2.export(dst)
print('DEC', t0, len(m2.faces), flush=True)
