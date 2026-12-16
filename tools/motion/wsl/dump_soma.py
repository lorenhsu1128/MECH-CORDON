"""動作工坊：匯出 SOMA 骨架的參考資料給網頁端（關節、父節點、參考姿勢的局部變換、模型空間 → 執行時空間的變換）。
   cd ~/motionbricks && uv run python <這個檔> <輸出 json>
"""
import json, sys
import numpy as np
import warp as wp
sys.path.insert(0, 'docs/examples')
from _rig import load_rig
from motionbricks.model.contract import MODEL_POSES_PER_TOKEN as P4, MODEL_SAMPLE_RATE as HZ, MODEL_MIN_TOKEN_COUNT as TMIN, MODEL_MAX_TOKEN_COUNT as TMAX

wp.init()
rig = load_rig('soma')
sk = rig.skeleton
L = sk.reference_local_transforms.numpy().astype(float)
out = {
    'joints': [sk.joint_name(i) for i in range(sk.num_joints)],
    'parents': [sk.joint_parent(i) for i in range(sk.num_joints)],
    'local': np.round(L, 6).tolist(),
    'toRuntime': np.round(np.array(rig.model_to_runtime, float), 6).tolist(),
    'P4': P4, 'hz': HZ, 'tokMin': TMIN, 'tokMax': TMAX,
}
json.dump(out, open(sys.argv[1], 'w'))
print('joints', len(out['joints']), 'toRuntime', out['toRuntime'])
