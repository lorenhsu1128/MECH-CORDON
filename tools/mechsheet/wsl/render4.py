# 機甲設計圖：Blender 無頭算繪 GLB → 正交四視圖（正、右、背、左），白底、Cycles GPU、不描線
# 用法：blender -b -P render4.py -- in.glb out_dir [解析度] [orient.json]
# orient.json＝{ mode: front|long|auto, user: 使用者轉的角度, pitch: 使用者調的俯仰（繞左右軸，正＝機頭往下）, auto: 自動轉正的角度（第一次算完寫回，之後沿用） }：
#   模型繞垂直軸轉 auto＋user 度再算繪（3/4 斜角的主圖轉成 3D 後是斜放的：長軸轉成前後、朝向觀看者的一端當正面）
# （Freestyle 描線會把 TRELLIS 網格的三角形邊也畫成雜線，所以不用）
import bpy, sys, os, math, json, mathutils
import numpy as np

argv = sys.argv[sys.argv.index('--') + 1:]
src, out = argv[0], argv[1]
RES = int(argv[2]) if len(argv) > 2 else 1024
ORI = argv[3] if len(argv) > 3 else None
os.makedirs(out, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
meshes = [o for o in bpy.context.scene.objects if o.type == 'MESH']
if not meshes:
    raise SystemExit('GLB 裡沒有網格')

# ── 轉正 ──
ori = {}
if ORI and os.path.exists(ORI):
    ori = json.load(open(ORI, encoding='utf-8'))
if 'auto' not in ori:
    auto, ratio = 0.0, 1.0
    mode = ori.get('mode', 'front')
    if mode != 'front':
        pts = []
        for o in meshes:
            n = len(o.data.vertices)
            a = np.empty(n * 3, dtype=np.float32)
            o.data.vertices.foreach_get('co', a)
            a = a.reshape(-1, 3)
            M = np.array(o.matrix_world)
            pts.append(a @ M[:3, :3].T + M[:3, 3])
        P = np.concatenate(pts)[:, :2].astype(np.float64)
        if len(P) > 200000:
            P = P[np.random.default_rng(0).choice(len(P), 200000, replace=False)]
        P -= P.mean(0)
        w, v = np.linalg.eigh(np.cov(P.T))
        ax = v[:, 1]
        # 長短軸的比例用外框量（頂點密度會偏）
        q = P @ v
        ratio = float((q[:, 1].max() - q[:, 1].min()) / max(1e-6, q[:, 0].max() - q[:, 0].min()))
        if (mode == 'long' and ratio >= 1.1) or ratio >= 1.35:
            # 兩端裡朝向觀看者（主圖的鏡頭＝−Y）的那一端當正面
            if ax[1] > 0:
                ax = -ax
            auto = math.degrees(math.atan2(-1, 0) - math.atan2(ax[1], ax[0]))
            auto = (auto + 180) % 360 - 180
    ori.update(auto=round(auto, 1), ratio=round(ratio, 2))
    if ORI:
        json.dump(ori, open(ORI, 'w', encoding='utf-8'))
yaw = ori.get('auto', 0) + ori.get('user', 0)
pitch = ori.get('pitch', 0)
print('ORIENT', json.dumps(ori), 'yaw', yaw)
if yaw or pitch:
    # 先轉 auto（長軸成前後）→ 俯仰（繞左右軸 X）→ 使用者轉的角度
    R = (mathutils.Matrix.Rotation(math.radians(ori.get('user', 0)), 4, 'Z') @ mathutils.Matrix.Rotation(math.radians(pitch), 4, 'X')
         @ mathutils.Matrix.Rotation(math.radians(ori.get('auto', 0)), 4, 'Z'))
    for o in bpy.context.scene.objects:
        if o.parent is None:
            o.matrix_world = R @ o.matrix_world
    bpy.context.view_layer.update()

mn = mathutils.Vector((1e9, 1e9, 1e9)); mx = -mn
for o in meshes:
    for c in o.bound_box:
        w = o.matrix_world @ mathutils.Vector(c)
        mn = mathutils.Vector(map(min, mn, w)); mx = mathutils.Vector(map(max, mx, w))
ctr = (mn + mx) / 2
size = max(mx.x - mn.x, mx.y - mn.y, mx.z - mn.z)

sc = bpy.context.scene
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.film_transparent = False
sc.view_settings.view_transform = 'Standard'
world = bpy.data.worlds.new('w'); sc.world = world
world.use_nodes = True
bg = world.node_tree.nodes['Background']; bg.inputs[0].default_value = (1, 1, 1, 1); bg.inputs[1].default_value = 1.0

try:
    sc.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'CUDA'; prefs.get_devices()
    for d in prefs.devices: d.use = True
    sc.cycles.device = 'GPU'
    sc.cycles.samples = 48
    sc.cycles.use_denoising = True
except Exception as e:
    print('Cycles GPU 失敗，改用預設', e)

def sun(rot, e):
    l = bpy.data.lights.new('s', 'SUN'); l.energy = e
    o = bpy.data.objects.new('s', l); sc.collection.objects.link(o); o.rotation_euler = rot
sun((math.radians(50), 0, math.radians(30)), 3.0)
sun((math.radians(60), 0, math.radians(200)), 1.5)
sun((math.radians(-30), 0, 0), 0.6)
sc.render.use_freestyle = False

cam_d = bpy.data.cameras.new('c'); cam_d.type = 'ORTHO'; cam_d.ortho_scale = size * 1.12
cam_d.clip_start = 0.01; cam_d.clip_end = size * 10
cam = bpy.data.objects.new('c', cam_d); sc.collection.objects.link(cam); sc.camera = cam

# glTF 的 +Z 正面 → Blender 的 −Y 正面。'right'＝鏡頭在機體的右側（−X）
R = size * 3
for name, deg in [('front', 0), ('right', 90), ('back', 180), ('left', 270)]:
    a = math.radians(deg)
    cam.location = ctr + mathutils.Vector((-math.sin(a) * R, -math.cos(a) * R, 0))
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(out, f'{name}.png')
    bpy.ops.render.render(write_still=True)
print('RENDER4_DONE', out)
