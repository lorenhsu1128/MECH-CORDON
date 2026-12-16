"""MECH CORDON 的實驗：用 MotionBricks 從關鍵姿勢補出完整動作，輸出每格 30 個關節的世界座標（Z 朝上）。
   uv run python mc/gen.py <輸出 json>
每段動作：從片段的 t0 取 4 個姿勢當起點，依序以片段在 keys 各時間的 4 個姿勢為目標，由模型補中間。
"""
import json, sys
import numpy as np
import warp as wp
sys.path.insert(0, 'docs/examples')
from _rig import load_rig, sample_window
from motionbricks.model.contract import MODEL_POSES_PER_TOKEN as P4, MODEL_SAMPLE_RATE as HZ

# 名稱、片段、起點、關鍵時間（秒）
MOTIONS = [
    ('vault', 'jump/jump_over_obstacle_0_75m_R_102__A416', 0.3, None),
    ('turn180', 'locomotion/bs_1d_linear/neutral_jog_ff_180_R_001__A534', 0.3, None),
    ('injured', 'variations/injured_L_leg_grab_walk_ff_180_002__A549', 0.3, None),
    ('quickstep', 'variations/angry_combat_quickstep_ff_idle_360_R_001__A365', 0.3, None),
    ('lookaround', 'locomotion/idle/neutral_looking_around_R_001__A542', 0.3, None),
    ('crouch', 'locomotion/bs_2d_directional_crouch/crouch_ff_loop_180_R_001__A196', 0.3, None),
    ('sit', 'sitting/sit_on_chair_start_R_001__A047', 0.3, None),
]
KEY_GAP = 0.8  # 關鍵姿勢的間隔（秒）：比片段稀，讓模型自己補


def run(out_path):
    wp.init()
    wp.set_device('cuda:0')
    res = {}
    for name, clip_name, t0, keys in MOTIONS:
        rig = load_rig('soma', clip_name)
        dur = rig.clip.duration
        if keys is None:
            keys = [float(k) for k in np.arange(t0 + KEY_GAP, dur - 0.2, KEY_GAP)] + [float(dur) - 0.2]
        sk = rig.skeleton
        with rig.engine as engine, wp.ScopedStream(engine.stream):
            ctx = engine.create_input(sk)
            tgt = engine.create_input(sk)
            out = engine.create_output(sk)
            cp = wp.empty_like(ctx.poses)
            tp = wp.empty_like(ctx.poses)
            sample_window(rig, t0 - (P4 - 1) / HZ, cp)
            frames = [cp.numpy()[-1:]]
            for kt in keys:
                sample_window(rig, kt, tp)
                ctx.update_from_poses(cp, stream=engine.stream)
                tgt.update_from_poses(tp, stream=engine.stream)
                engine.generate_animation(ctx, tgt, out)
                engine.synchronize()
                n = out.num_frames
                frames.append(out.poses[1:n].numpy())
                cp = wp.clone(out.poses[n - P4:n])
            loc = np.concatenate(frames)
            # 世界座標
            wt = wp.empty(sk.num_joints, dtype=wp.transform)
            pos = []
            for f in loc:
                sk.compute_world_transforms(wp.array(f, dtype=wp.transform), wt)
                pos.append(wt.numpy()[:, :3].round(4).tolist())
        res[name] = {'clip': clip_name, 'keys': [round(float(k), 3) for k in keys], 'hz': HZ, 'pos': pos}
        print(f'{name}: {len(pos)} 格（{len(pos) / HZ:.2f} 秒），片段 {dur:.2f} 秒，關鍵 {len(keys)} 個')
    wt = wp.empty(sk.num_joints, dtype=wp.transform)
    sk.compute_world_transforms(sk.reference_local_transforms, wt)
    ref = wt.numpy()[:, :3].round(4).tolist()
    json.dump({'joints': list(sk.joint_names), 'ref': ref, 'motions': res}, open(out_path, 'w'))


if __name__ == '__main__':
    run(sys.argv[1])
