# 沒有 UV 或貼圖的形狀（Hunyuan3D、多視角引擎只出形狀）先用 xatlas 展 UV、配一張灰色的底圖，
#   MV-Adapter（load_mesh 要從貼圖量 UV 的尺寸）與投影貼圖才烘焙得了
#   （MV-Adapter 自己的 uv_unwarp 用 Open3D 的 UVAtlas，不吃非流形網格）
# 用法（conda 環境 mva）：python uvfix.py <GLB>（原地改寫；已經有 UV 與貼圖時不動）
import sys
import numpy as np
import trimesh
import xatlas
from PIL import Image

p = sys.argv[1]
sc = trimesh.load(p, force='scene')
geos = list(sc.geometry.values())


def ok(g):
    v = getattr(g, 'visual', None)
    if getattr(v, 'uv', None) is None:
        return False
    m = getattr(v, 'material', None)
    return getattr(m, 'baseColorTexture', None) is not None or getattr(m, 'image', None) is not None


if geos and all(ok(g) for g in geos):
    print('UVFIX 已有 UV 與貼圖')
    sys.exit(0)
m = sc.to_geometry() if hasattr(sc, 'to_geometry') else sc.dump(concatenate=True)
vmap, F, uv = xatlas.parametrize(m.vertices.astype(np.float32), m.faces.astype(np.uint32))
V = m.vertices[vmap]
img = Image.new('RGB', (1024, 1024), (180, 180, 180))
mat = trimesh.visual.material.PBRMaterial(baseColorTexture=img, metallicFactor=0.0, roughnessFactor=0.8)
vis = trimesh.visual.TextureVisuals(uv=uv, material=mat)
trimesh.Trimesh(V, F, visual=vis, process=False).export(p)
print(f'UVFIX 展開 {len(F)} 面 {len(V)} 點')
