# 動作工坊的測試檔（docs/motion-workshop-design.md 第 11 節的 11b）：從 Quaternius 的 CC0 動作庫
# （src/assets/people/anims/ual.glb）取一個走路的動作，輸出成 FBX → scripts/fixtures/anim-walk.fbx（BVH 由 scripts/anim-fixture-bvh.mjs 產生：Blender 的 BVH 匯出器處理不好這套骨架）。
# 用法：blender -b -P scripts/blender/anim-fixture.py -- <ual.glb> <輸出資料夾>
import sys
import os
import bpy

argv = sys.argv[sys.argv.index('--') + 1 :]
src, out = argv[0], argv[1]
os.makedirs(out, exist_ok=True)
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
arm = next(o for o in bpy.context.scene.objects if o.type == 'ARMATURE')
acts = [a for a in bpy.data.actions]
walk = next((a for a in acts if 'walk' in a.name.lower()), acts[0])
print('動作：', [a.name for a in acts], '→', walk.name)
arm.animation_data.action = walk
# 其他動作刪掉（FBX 只帶這一個）
for a in acts:
    if a != walk:
        bpy.data.actions.remove(a)
fs, fe = (int(x) for x in walk.frame_range)
bpy.context.scene.frame_start, bpy.context.scene.frame_end = fs, fe
bpy.context.scene.render.fps = 30
for o in list(bpy.context.scene.objects):
    if o.type == 'MESH':
        bpy.data.objects.remove(o)
bpy.ops.object.select_all(action='DESELECT')
arm.select_set(True)
bpy.context.view_layer.objects.active = arm
bpy.ops.export_scene.fbx(
    filepath=os.path.join(out, 'anim-walk.fbx'),
    use_selection=True,
    object_types={'ARMATURE'},
    bake_anim=True,
    bake_anim_use_all_actions=False,
    bake_anim_use_nla_strips=False,
    add_leaf_bones=False,
)
print('完成', fs, fe)
