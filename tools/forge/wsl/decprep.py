# 模型工坊「減面」：原模型 → OBJ（Blender，無頭）：blender -b -P decprep.py -- <in.glb> <out.obj>
#   由 Blender 讀 GLB（量化的頂點 KHR_mesh_quantization、節點變換、多個網格都處理對；trimesh 讀量化的 GLB 會差幾萬倍），
#   套上變換、合併成一個網格、只輸出位置與面（Y 朝上，和 GLB 一樣），給 decmesh.py 減面與 decmetrics.py 比形狀
import bpy, sys
a = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=a[0])
M = [o for o in bpy.context.scene.objects if o.type == 'MESH']
if not M:
    print('DECPREP 沒有網格')
    sys.exit(1)
bpy.ops.object.select_all(action='DESELECT')
for o in M:
    o.select_set(True)
bpy.context.view_layer.objects.active = M[0]
bpy.ops.wm.obj_export(filepath=a[1], export_selected_objects=True, apply_modifiers=True, export_uv=False,
                      export_normals=False, export_materials=False, export_triangulated_mesh=True)
print('DECPREP', sum(len(o.data.polygons) for o in M), flush=True)
