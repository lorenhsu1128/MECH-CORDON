# 模型工坊「減面」：把原網格的顏色（＋法線細節）烘焙到減面後的網格（Blender，無頭）
# 用法：blender -b -P decbake.py -- <原 GLB> <減面的 OBJ> <輸出前綴> <貼圖邊長> <法線貼圖 0/1>
#   UV 不能壞：沿用減面時 xatlas 展好的 UV（不重疊、島之間留 2＋1 個像素、不超出 0～1）→ 每個像素從原網格烘焙；
#   沒有烘到的像素（射線沒打到原網格）先填成洋紅色來數，超過 0.5% 就把射線距離加倍重烘一次。
#   輸出：<前綴>.glb（金屬度 0、粗糙度 0.8）、<前綴>_col.png、<前綴>_nrm.png、<前綴>.json（統計）
import bpy, sys, os, json, time, math
import numpy as np
a = sys.argv[sys.argv.index('--') + 1:]
high, low, outp, TEX, NRM = a[0], a[1], a[2], int(a[3]), a[4] == '1'
t0 = time.time()
bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene


def only(objs):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]


bpy.ops.import_scene.gltf(filepath=high)
H = [o for o in sc.objects if o.type == 'MESH']
only(H)
if len(H) > 1:
    bpy.ops.object.join()
hi = bpy.context.view_layer.objects.active
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
for o in [o for o in sc.objects if o.type != 'MESH']:
    bpy.data.objects.remove(o)
diag = math.sqrt(sum(d * d for d in hi.dimensions))
# 原網格的材質金屬度歸零（TRELLIS.2 常判成金屬：烘焙的是底色，不受影響，但保險）
for m in bpy.data.materials:
    if m.use_nodes:
        for nd in m.node_tree.nodes:
            if nd.type == 'BSDF_PRINCIPLED':
                for ln in list(nd.inputs['Metallic'].links):
                    m.node_tree.links.remove(ln)
                nd.inputs['Metallic'].default_value = 0.0

bpy.ops.wm.obj_import(filepath=low)
lo = [o for o in sc.objects if o.type == 'MESH' and o != hi][0]
lo.name = 'LOW'
only([lo])
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
lo.data.materials.clear()
for p in lo.data.polygons:
    p.use_smooth = True
if hasattr(lo.data, 'set_sharp_from_angle'):
    lo.data.set_sharp_from_angle(angle=math.radians(40))
# UV：減面的 OBJ 已經帶著 xatlas 展好的 UV（decmesh.py：不重疊、島之間留 2＋1 個像素）；沒有時才用 Smart UV
uv_sec = 0
if not lo.data.uv_layers:
    tu = time.time()
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=math.radians(60), island_margin=4.0 / TEX, area_weight=0.0)
    bpy.ops.uv.pack_islands(margin=4.0 / TEX, rotate=True)
    bpy.ops.object.mode_set(mode='OBJECT')
    uv_sec = round(time.time() - tu, 1)

mat = bpy.data.materials.new('baked')
mat.use_nodes = True
lo.data.materials.append(mat)
nt = mat.node_tree
bs = nt.nodes['Principled BSDF']
bs.inputs['Metallic'].default_value = 0.0
bs.inputs['Roughness'].default_value = 0.8
MISS = (1.0, 0.0, 1.0, 1.0)
imgC = bpy.data.images.new('col', TEX, TEX, alpha=False)
imgC.generated_color = MISS
tc = nt.nodes.new('ShaderNodeTexImage')
tc.image = imgC
tn = None
if NRM:
    imgN = bpy.data.images.new('nrm', TEX, TEX, alpha=False)
    imgN.colorspace_settings.name = 'Non-Color'
    imgN.generated_color = (0.5, 0.5, 1.0, 1.0)
    tn = nt.nodes.new('ShaderNodeTexImage')
    tn.image = imgN

sc.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences
prefs.compute_device_type = 'CUDA'
prefs.get_devices()
for d in prefs.devices:
    d.use = True
sc.cycles.device = 'GPU'
sc.cycles.samples = 1
bk = sc.render.bake
bk.use_selected_to_active = True
bk.margin = 8
bk.margin_type = 'EXTEND'


def bake(ray):
    bk.cage_extrusion = diag * ray / 3
    bk.max_ray_distance = diag * ray
    hi.select_set(True)
    lo.select_set(True)
    bpy.context.view_layer.objects.active = lo
    nt.nodes.active = tc
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'})
    if tn:
        nt.nodes.active = tn
        bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT')


def uv_mask():
    """UV 島蓋到的像素（像素中心在三角形裡）"""
    me = lo.data
    uvl = me.uv_layers.active.data
    uv = np.zeros(len(uvl) * 2, np.float32)
    uvl.foreach_get('uv', uv)
    uv = uv.reshape(-1, 2) * TEX
    me.calc_loop_triangles()
    lt = np.zeros(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('loops', lt)
    T = uv[lt.reshape(-1, 3)]
    mask = np.zeros((TEX, TEX), np.uint8)
    for a_, b_, c_ in T:
        x0, x1 = int(max(0, np.floor(min(a_[0], b_[0], c_[0])))), int(min(TEX - 1, np.ceil(max(a_[0], b_[0], c_[0]))))
        y0, y1 = int(max(0, np.floor(min(a_[1], b_[1], c_[1])))), int(min(TEX - 1, np.ceil(max(a_[1], b_[1], c_[1]))))
        if x1 < x0 or y1 < y0:
            continue
        d = (b_[1] - c_[1]) * (a_[0] - c_[0]) + (c_[0] - b_[0]) * (a_[1] - c_[1])
        if abs(d) < 1e-12:
            continue
        xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
        l1 = ((b_[1] - c_[1]) * (xs - c_[0]) + (c_[0] - b_[0]) * (ys - c_[1])) / d
        l2 = ((c_[1] - a_[1]) * (xs - c_[0]) + (a_[0] - c_[0]) * (ys - c_[1])) / d
        ok = (l1 >= 0) & (l2 >= 0) & (l1 + l2 <= 1)
        mask[y0:y1 + 1, x0:x1 + 1] |= ok.astype(np.uint8)
    return mask.astype(bool)


def miss_ratio(mask):
    px = np.zeros(TEX * TEX * 4, np.float32)
    imgC.pixels.foreach_get(px)
    px = px.reshape(TEX, TEX, 4)
    m = (px[..., 0] > 0.98) & (px[..., 1] < 0.02) & (px[..., 2] > 0.98)
    return float((m & mask).sum() / max(1, mask.sum())), m


tb = time.time()
RAY = 0.03
bake(RAY)
mask = uv_mask()
miss, mm = miss_ratio(mask)
retry = False
if miss > 0.005:
    # 射線太短（減面後的表面離原網格較遠）：加倍重烘
    retry = True
    imgC.generated_color = MISS
    imgC.source = 'GENERATED'
    RAY *= 2
    bake(RAY)
    miss, mm = miss_ratio(mask)
# 剩下沒烘到的像素：用鄰近像素的顏色補（不留洋紅色）
if mm.any():
    px = np.zeros(TEX * TEX * 4, np.float32)
    imgC.pixels.foreach_get(px)
    px = px.reshape(TEX, TEX, 4)
    hole = mm.copy()
    for _ in range(64):
        if not hole.any():
            break
        acc = np.zeros((TEX, TEX, 3), np.float32)
        cnt = np.zeros((TEX, TEX), np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0)):
            ok = np.roll(~hole, (dy, dx), (0, 1))
            acc += np.roll(px[..., :3], (dy, dx), (0, 1)) * ok[..., None]
            cnt += ok
        g = hole & (cnt > 0)
        px[g, :3] = acc[g] / cnt[g, None]
        hole &= ~g
    px[hole, :3] = 0.5
    imgC.pixels.foreach_set(px.ravel())
bake_sec = round(time.time() - tb, 1)

nt.links.new(tc.outputs['Color'], bs.inputs['Base Color'])
if tn:
    nm = nt.nodes.new('ShaderNodeNormalMap')
    nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
    nt.links.new(nm.outputs['Normal'], bs.inputs['Normal'])
imgC.filepath_raw = outp + '_col.png'
imgC.file_format = 'PNG'
imgC.save()
if tn:
    tn.image.filepath_raw = outp + '_nrm.png'
    tn.image.file_format = 'PNG'
    tn.image.save()
bpy.data.objects.remove(hi)
only([lo])
bpy.ops.export_scene.gltf(filepath=outp + '.glb', use_selection=True, export_format='GLB',
                          export_image_format='JPEG', export_jpeg_quality=92)
me = lo.data
stat = {
    'tris': sum(len(p.vertices) - 2 for p in me.polygons), 'verts': len(me.vertices), 'tex': TEX, 'nrm': NRM,
    'uv_sec': uv_sec, 'bake_sec': bake_sec, 'ray': RAY, 'retry': retry, 'miss': round(miss, 5),
    'uv_cover': round(float(mask.mean()), 4), 'bytes': os.path.getsize(outp + '.glb'), 'sec': round(time.time() - t0, 1),
}
json.dump(stat, open(outp + '.json', 'w'))
print('DECBAKE', json.dumps(stat), flush=True)
