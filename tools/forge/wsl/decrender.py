# 模型工坊「減面」的比較圖（Blender，無頭）：blender -b -P decrender.py -- <in.glb> <輸出前綴> <framing.json> [解析度]
#  四個方位（正、3/4、側、背）× 兩種：color＝只看貼圖顏色（自發光），clay＝灰色材質＋燈光（看造型，法線貼圖照用）
import bpy, sys, os, json, math, mathutils
a = sys.argv[sys.argv.index('--') + 1:]
src, outp, fr = a[0], a[1], a[2]; RES = int(a[3]) if len(a) > 3 else 512
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
bpy.ops.import_scene.gltf(filepath=src)
M = [o for o in sc.objects if o.type == 'MESH']
if os.path.exists(fr):
    F = json.load(open(fr))
else:
    pts = [o.matrix_world @ mathutils.Vector(c) for o in M for c in o.bound_box]
    lo = [min(p[i] for p in pts) for i in range(3)]; hi = [max(p[i] for p in pts) for i in range(3)]
    F = {'c': [(lo[i] + hi[i]) / 2 for i in range(3)], 'r': math.dist(lo, hi) / 2}
    json.dump(F, open(fr, 'w'))
C = mathutils.Vector(F['c']); R = F['r']
sc.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'CUDA'; prefs.get_devices()
for d in prefs.devices: d.use = True
sc.cycles.device = 'GPU'
sc.render.resolution_x = sc.render.resolution_y = RES
sc.render.film_transparent = True
sc.view_settings.view_transform = 'Standard'
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
cam.data.type = 'ORTHO'; cam.data.ortho_scale = R * 2.05
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.35
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sc.collection.objects.link(sun)
sun.data.energy = 3.0

orig = {}
for m in bpy.data.materials:
    if not m.use_nodes: continue
    nt = m.node_tree; bs = next((n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if not bs: continue
    for ln in list(bs.inputs['Metallic'].links): nt.links.remove(ln)
    bs.inputs['Metallic'].default_value = 0
    src_col = bs.inputs['Base Color'].links[0].from_socket if bs.inputs['Base Color'].links else None
    orig[m.name] = (bs, src_col)

def setmode(md):
    for m in bpy.data.materials:
        if m.name not in orig: continue
        nt = m.node_tree; bs, srcc = orig[m.name]
        out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
        em = nt.nodes.get('EMI') or nt.nodes.new('ShaderNodeEmission'); em.name = 'EMI'
        if md == 'color':
            if srcc: nt.links.new(srcc, em.inputs['Color'])
            else: em.inputs['Color'].default_value = bs.inputs['Base Color'].default_value
            nt.links.new(em.outputs['Emission'], out.inputs['Surface'])
        else:
            for ln in list(bs.inputs['Base Color'].links): nt.links.remove(ln)
            bs.inputs['Base Color'].default_value = (0.6, 0.6, 0.6, 1)
            bs.inputs['Roughness'].default_value = 0.6
            nt.links.new(bs.outputs['BSDF'], out.inputs['Surface'])

for md in ('color', 'clay'):
    setmode(md)
    sc.cycles.samples = 4 if md == 'color' else 24
    sc.cycles.use_denoising = md == 'clay'
    for name, az in (('f', 0), ('q', 45), ('s', 90), ('b', 180)):
        r = math.radians(az)
        d = mathutils.Vector((math.sin(r), -math.cos(r), 0.0))
        cam.location = C + d * R * 4
        cam.rotation_euler = (-d).to_track_quat('-Z', 'Y').to_euler()
        sun.rotation_euler = (d + mathutils.Vector((0.5, 0, 0.9))).normalized().to_track_quat('Z', 'Y').to_euler()
        sc.render.filepath = f'{outp}_{md}_{name}.png'
        bpy.ops.render.render(write_still=True)
print('RENDER OK')
