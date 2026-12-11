# 機甲設計圖：Blender 無頭算繪 GLB → 正交四視圖（正、右、背、左），白底、Cycles GPU、不描線
# 用法：blender -b -P render4.py -- in.glb out_dir [解析度] [orient.json]（同資料夾的 main_rgba.png＝自動曝光的目標亮度）
# orient.json＝{ unlit: ''|'1'|'toon'（平塗，見下方）, mode: front|long|auto, user: 使用者轉的角度, pitch: 使用者調的俯仰（繞左右軸，正＝機頭往下）, auto: 自動轉正的角度（第一次算完寫回，之後沿用） }：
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

# 只有頂點色、沒有材質的網格（StdGEN 這類以頂點色上色的引擎）：補一個以頂點色當底色的材質，否則算出來一片白
for o in meshes:
    if o.data.materials or not o.data.color_attributes:
        continue
    vm = bpy.data.materials.new('vcol_' + o.name)
    vm.use_nodes = True
    vb = next(n for n in vm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    ca = vm.node_tree.nodes.new('ShaderNodeVertexColor')
    ca.layer_name = o.data.color_attributes[0].name
    vm.node_tree.links.new(ca.outputs['Color'], vb.inputs['Base Color'])
    vb.inputs['Roughness'].default_value = 1.0
    o.data.materials.append(vm)

# 金屬度歸零：TRELLIS.2 常把整個物體判成金屬（金屬度貼圖接近 1，動漫人物也是），金屬不吸收漫射光，
# 底色又偏暗，白底算繪出來整台發黑（MV-Adapter 版的 metallicFactor 本來就是 0）。設計圖要看的是顏色與造型，所以一律當非金屬
if os.environ.get('MS_KEEP_METAL') != '1':
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        for nd in mat.node_tree.nodes:
            if nd.type == 'BSDF_PRINCIPLED':
                inp = nd.inputs['Metallic']
                for ln in list(inp.links):
                    mat.node_tree.links.remove(ln)
                inp.default_value = 0.0

# 平塗（動漫人物）：MS_UNLIT=1＝材質換成強度 1 的 Emission（算出來的顏色＝貼圖的顏色，不受光照與曝光影響）；
# MS_UNLIT=toon＝Emission 0.8＋原本的著色×0.3（保留一點立體感）
UNLIT = os.environ.get('MS_UNLIT', '')
if not UNLIT and ORI and os.path.exists(ORI):  # orient.json 的 unlit（伺服器依種類寫入：動漫人物＝'1'）
    UNLIT = str(json.load(open(ORI, encoding='utf-8')).get('unlit') or '')
if UNLIT in ('1', 'toon'):
    for mat in bpy.data.materials:
        if not mat.use_nodes:
            continue
        nt = mat.node_tree
        bsdf = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
        mo = next((n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'), None)
        if not bsdf or not mo:
            continue
        em = nt.nodes.new('ShaderNodeEmission')
        bc = bsdf.inputs['Base Color']
        if bc.links:
            nt.links.new(bc.links[0].from_socket, em.inputs['Color'])
        else:
            em.inputs['Color'].default_value = bc.default_value
        if UNLIT == '1':
            em.inputs['Strength'].default_value = 1.0
            nt.links.new(em.outputs[0], mo.inputs['Surface'])
        else:
            # toon：Emission 0.8＋原本的著色（Base Color 先乘 0.3，所以著色只佔一點）
            em.inputs['Strength'].default_value = 0.8
            add = nt.nodes.new('ShaderNodeAddShader')
            nt.links.new(em.outputs[0], add.inputs[0])
            nt.links.new(bsdf.outputs[0], add.inputs[1])
            if bc.links:
                mul = nt.nodes.new('ShaderNodeMixRGB'); mul.blend_type = 'MULTIPLY'; mul.inputs[0].default_value = 1.0
                mul.inputs[2].default_value = (0.3, 0.3, 0.3, 1)
                nt.links.new(bc.links[0].from_socket, mul.inputs[1])
                nt.links.new(mul.outputs[0], bc)
            nt.links.new(add.outputs[0], mo.inputs['Surface'])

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


def shot(name, deg):
    a = math.radians(deg)
    cam.location = ctr + mathutils.Vector((-math.sin(a) * R, -math.cos(a) * R, 0))
    cam.rotation_euler = (ctr - cam.location).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = os.path.join(out, f'{name}.png')
    bpy.ops.render.render(write_still=True)


def lum(path, alpha=False):
    """不是白底（或 alpha 不透明）的像素的平均亮度（sRGB 值）"""
    im = bpy.data.images.load(path)
    a = np.array(im.pixels[:], dtype=np.float32).reshape(-1, 4)
    bpy.data.images.remove(im)
    m = a[:, 3] > 0.8 if alpha else a[:, :3].min(1) < 0.92
    if m.sum() < 100:
        return None
    c = a[m, :3]
    return float((0.2126 * c[:, 0] + 0.7152 * c[:, 1] + 0.0722 * c[:, 2]).mean())


# 自動曝光：TRELLIS 的貼圖常比主圖暗（底色本身就暗），正面圖的亮度比主圖低時把曝光調高（只調亮、最多 +1.5 檔；白底照樣是白的）
main = os.path.join(os.path.dirname(ORI), 'main_rgba.png') if ORI else ''
target = lum(main, True) if main and os.path.exists(main) and os.environ.get('MS_NO_EXPOSE') != '1' and UNLIT != '1' else None
if target:
    for it in range(3):
        shot('front', 0)
        cur = lum(os.path.join(out, 'front.png'))
        if not cur or cur >= target * 0.95:
            break
        ev = min(1.5, sc.view_settings.exposure + math.log2(target / cur) * 1.8)
        if ev - sc.view_settings.exposure < 0.05:
            break
        sc.view_settings.exposure = ev
    print('EXPOSURE', round(sc.view_settings.exposure, 2), 'target', round(target, 3), 'now', round(cur or 0, 3))
for name, deg in [('front', 0), ('right', 90), ('back', 180), ('left', 270)]:
    shot(name, deg)
print('RENDER4_DONE', out)
