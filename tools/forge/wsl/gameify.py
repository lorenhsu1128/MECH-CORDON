# 模型工坊：槽位素材的遊戲化（docs/model-forge-design.md 的 M2；Blender 的 Python）
# 用法：blender -b -P gameify.py -- <輸入 GLB> <輸出 GLB> <設定 json>
#   設定：{ size: [寬 x, 高 y, 深 z]（公尺）, budget: 三角形預算, ground: 原點在底面中心（否則外框中心）, tint: keep|slots,
#           yaw: 繞垂直軸轉幾度（四面圖的自動轉正＋使用者轉的）, tex: 貼圖的最長邊 }
#   1. 轉正（yaw）→ 逐軸縮放到外框（程式模型的大小、碰撞不變）→ 原點
#   2. 合併成一個網格、Decimate（collapse）到預算的 98%
#   3. 貼圖縮到 tex、存成 WebP；金屬度 0、粗糙度 0.8（遊戲的材質一律不是金屬）
#   4. tint＝slots：依每個面在貼圖上的顏色分成 main／sub／joint／acc 四個色槽（亮→暗＋飽和的橘紅＝acc），
#      各色槽的貼圖轉灰階、亮度依那一群的平均正規化（和 scripts/colorize-player-mech.js 相同的規則），顏色交給遊戲的配色
#   印出一行 GAME { tris, size, mats, tex, slots }
import bpy, bmesh, json, math, sys
import numpy as np
from mathutils import Matrix, Vector

argv = sys.argv[sys.argv.index('--') + 1:]
src, dst, cfgf = argv[:3]
C = json.load(open(cfgf))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
objs = [o for o in bpy.context.scene.objects if o.type == 'MESH']
if not objs:
    raise SystemExit('GLB 裡沒有網格')
bpy.ops.object.select_all(action='DESELECT')
for o in objs:
    o.select_set(True)
bpy.context.view_layer.objects.active = objs[0]
if len(objs) > 1:
    bpy.ops.object.join()
ob = bpy.context.view_layer.objects.active
# 套用所有父層的變換，清掉空節點
ob.parent = None
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in list(bpy.context.scene.objects):
    if o != ob:
        bpy.data.objects.remove(o, do_unlink=True)

# 1. 轉正、縮放、原點（Blender 的 Z 朝上：遊戲的 y＝Blender 的 z，遊戲的 +z（正面）＝Blender 的 −y）
FIT = {"uniform": False}


def fit():
    vs = np.array([v.co[:] for v in ob.data.vertices])
    lo, hi = vs.min(0), vs.max(0)
    ext = np.maximum(hi - lo, 1e-6)
    W, Hh, Dp = [float(v) for v in C["size"]]
    k = np.array([W / ext[0], Dp / ext[1], Hh / ext[2]])
    # 三個方向的比例差不多（12% 以內）才各自拉到槽位的外框；差很多＝形狀不一樣（例如細的天線在減面時消失），
    # 硬拉會把機身拉變形：改成等比例縮放，取比例最接近的兩個方向的平均（檢查會報出差多少）
    if k.max() / k.min() > 1.12:
        i, j = min(((0, 1), (0, 2), (1, 2)), key=lambda p: abs(math.log(k[p[0]] / k[p[1]])))
        k = np.full(3, (k[i] + k[j]) / 2)
        FIT['uniform'] = True
    cx, cy = (lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2
    cz = lo[2] if C.get("ground", True) else (lo[2] + hi[2]) / 2
    ob.data.transform(Matrix.Diagonal((k[0], k[1], k[2], 1)) @ Matrix.Translation((-cx, -cy, -cz)))
    ob.data.update()


yaw = math.radians(float(C.get('yaw', 0)))
ob.data.transform(Matrix.Rotation(yaw, 4, 'Z'))
# 水平的長短邊和槽位相反時轉 90°（3/4 斜角的主圖自動轉正時，長邊會變成前後方向；槽位的長邊可能是左右）
_v = np.array([v.co[:] for v in ob.data.vertices])
_e = _v.max(0) - _v.min(0)
_W, _D = float(C['size'][0]), float(C['size'][2])
if max(_W, _D) / max(min(_W, _D), 1e-6) > 1.2 and (_W > _D) != (_e[0] > _e[1]):
    ob.data.transform(Matrix.Rotation(math.pi / 2, 4, 'Z'))
    FIT['turn90'] = True
fit()

# 2. 減面
def tris(o):
    return sum(len(p.vertices) - 2 for p in o.data.polygons)


budget = int(C.get('budget', 2000))
t0 = tris(ob)
# 引擎的網格在貼圖座標的接縫處頂點是分開的（一片一片的島）：先焊接（貼圖座標存在每個角上，焊接不影響貼圖），減面才不會撕開
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.remove_doubles(threshold=1e-4)
bpy.ops.mesh.delete_loose()
bpy.ops.object.mode_set(mode='OBJECT')
# 一次減不到（接縫、非流形的邊會擋住）時重複，最多 6 次
for _ in range(6):
    t1 = tris(ob)
    if t1 <= budget:
        break
    m = ob.modifiers.new('dec', 'DECIMATE')
    m.ratio = max(0.02, budget * 0.97 / t1)
    m.use_collapse_triangulate = True
    bpy.ops.object.modifier_apply(modifier='dec')
    if tris(ob) > t1 * 0.95:  # 減不下去：拿掉貼圖座標的接縫限制（只影響貼圖的接縫處），再試
        bpy.ops.object.mode_set(mode='EDIT')
        bpy.ops.mesh.select_all(action='SELECT')
        bpy.ops.mesh.remove_doubles(threshold=2e-3)
        bpy.ops.object.mode_set(mode='OBJECT')
bpy.ops.object.mode_set(mode='EDIT')
bpy.ops.mesh.select_all(action='SELECT')
bpy.ops.mesh.quads_convert_to_tris()
bpy.ops.object.mode_set(mode='OBJECT')
fit()  # 減面會讓外框稍微變大：再縮放一次

# 3. 貼圖與材質
TEX = int(C.get('tex', 1024))
img = None
for mat in ob.data.materials:
    if not mat or not mat.use_nodes:
        continue
    for n in mat.node_tree.nodes:
        if n.type == 'TEX_IMAGE' and n.image and img is None:
            img = n.image
        if n.type == 'BSDF_PRINCIPLED':
            n.inputs['Metallic'].default_value = 0.0
            n.inputs['Roughness'].default_value = 0.8
            # 金屬度／粗糙度的貼圖拿掉
            for inp in ('Metallic', 'Roughness'):
                for l in list(n.inputs[inp].links):
                    mat.node_tree.links.remove(l)
if img is not None and max(img.size) > TEX:
    s = TEX / max(img.size)
    img.scale(max(1, int(img.size[0] * s)), max(1, int(img.size[1] * s)))

slots_info = None
if C.get('tint') == 'slots' and img is not None and ob.data.uv_layers:
    # 每個面的顏色（面的貼圖座標中心取樣）
    w, h = img.size
    px = np.array(img.pixels[:], np.float32).reshape(h, w, 4)[..., :3]
    uv = ob.data.uv_layers.active.data
    cols = []
    for p in ob.data.polygons:
        u = np.mean([uv[li].uv[:] for li in p.loop_indices], 0)
        x = int(np.clip((u[0] % 1) * w, 0, w - 1))
        y = int(np.clip((u[1] % 1) * h, 0, h - 1))
        cols.append(px[y, x])
    cols = np.array(cols)
    lum = cols @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    mx, mn = cols.max(1), cols.min(1)
    sat = (mx - mn) / np.maximum(mx, 1e-4)
    acc = (sat > 0.45) & (mx > 0.25)
    # 其餘依亮度分三群（main 最亮、sub 中間、joint 最暗）：亮度的 1/3、2/3 分位
    q1, q2 = np.percentile(lum[~acc], [30, 65]) if (~acc).any() else (0.3, 0.6)
    slot = np.where(acc, 3, np.where(lum >= q2, 0, np.where(lum >= q1, 1, 2)))
    names = ['main', 'sub', 'joint', 'acc']
    # 灰階貼圖：每群的平均亮度正規化成 0.8（遊戲以配色乘上去）
    gray = px @ np.array([0.2126, 0.7152, 0.0722], np.float32)
    mats = []
    for i, nm in enumerate(names):
        m = bpy.data.materials.new(nm)
        m.use_nodes = True
        bs = m.node_tree.nodes['Principled BSDF']
        bs.inputs['Metallic'].default_value = 0.0
        bs.inputs['Roughness'].default_value = 0.8
        sel = slot == i
        mean = float(lum[sel].mean()) if sel.any() else 0.5
        g = np.clip(gray / max(mean, 1e-3) * 0.8, 0, 1)
        gi = bpy.data.images.new(f'{nm}_gray', w, h)
        gi.pixels[:] = np.dstack([g, g, g, np.ones_like(g)]).ravel()
        tn = m.node_tree.nodes.new('ShaderNodeTexImage')
        tn.image = gi
        m.node_tree.links.new(tn.outputs['Color'], bs.inputs['Base Color'])
        mats.append(m)
    ob.data.materials.clear()
    for m in mats:
        ob.data.materials.append(m)
    for p, s in zip(ob.data.polygons, slot):
        p.material_index = int(s)
    slots_info = [float((slot == i).mean()) for i in range(4)]

bpy.ops.export_scene.gltf(filepath=dst, export_format='GLB', export_image_format='WEBP', export_materials='EXPORT',
                          export_yup=True, use_selection=False, export_apply=True)
vs = np.array([v.co[:] for v in ob.data.vertices])
ext = vs.max(0) - vs.min(0)
print('GAME', json.dumps({'tris': tris(ob), 'tris0': t0, 'size': [float(ext[0]), float(ext[2]), float(ext[1])],
                          'mats': [m.name for m in ob.data.materials if m], 'tex': list(img.size) if img else None,
                          'slots': slots_info, 'uniform': FIT['uniform']}), flush=True)

# 預覽：正面斜上方、工作台算繪（Blender 的 −Y＝遊戲的正面）
if len(argv) > 3:
    prev = argv[3]
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_WORKBENCH'
    sc.display.shading.light = 'STUDIO'
    sc.display.shading.color_type = 'TEXTURE'
    sc.render.resolution_x = sc.render.resolution_y = 768
    sc.render.film_transparent = False
    sc.world = bpy.data.worlds.new('w')
    sc.world.color = (1, 1, 1)
    vs = np.array([ob.matrix_world @ v.co for v in ob.data.vertices])
    c = (vs.min(0) + vs.max(0)) / 2
    r = float(np.linalg.norm(vs.max(0) - vs.min(0))) / 2
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    sc.collection.objects.link(cam)
    d = Vector((0.55, -1.0, 0.45)).normalized()
    cam.location = Vector(c) + d * r * 3.0  # 50 mm 鏡頭的半視角約 20°：外接球要放得進去
    cam.rotation_euler = (Vector(c) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    cam.data.lens = 50
    sc.camera = cam
    sc.render.filepath = prev
    bpy.ops.render.render(write_still=True)
