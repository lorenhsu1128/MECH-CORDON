"""動作工坊（docs/motion-workshop-design.md）的 WSL 常駐推論程序：MotionBricks（SOMA）的引擎只載入一次。
   cd ~/motionbricks && uv run python <這個檔>
stdin 一行一個 JSON 工作，stdout 以 "@@" 開頭的一行回覆（其他輸出是 warp 的紀錄，伺服器略過）。

工作：
  {"id": 1, "op": "ping"}
  {"id": 2, "op": "gen", "ctx": [4 個姿勢] 或 "start": 姿勢, "targets": [姿勢…], "tok": [6, 7] 或 null,
   "tokSeg": [每段的 token 清單或 null…]（優先於 tok）, "correct": true}
姿勢＝SOMA 77 個關節的局部變換 [px, py, pz, qx, qy, qz, qw]，根節點在執行時的座標（Z 朝上），和 MotionBricks 的輸出相同。
回覆：{"id", "ok", "frames": [[77×7]…]（含起點那一格）, "seg": [每段的格數], "contacts": [[左跟, 左尖, 右跟, 右尖]…], "ms"}
"""
import json, sys, time, traceback
import numpy as np
import warp as wp

sys.path.insert(0, 'docs/examples')
from _rig import load_rig
from motionbricks.model.contract import MODEL_POSES_PER_TOKEN as P4
from motionbricks.model.config import MotionBricksInferenceConfig


def reply(o):
    sys.stdout.write('@@' + json.dumps(o, separators=(',', ':')) + '\n')
    sys.stdout.flush()


def main():
    wp.init()
    wp.set_device('cuda:0')
    rig = load_rig('soma')
    sk = rig.skeleton
    nj = sk.num_joints
    engine = rig.engine
    engine.__enter__()
    stream = engine.stream
    ctx_t = engine.create_input(sk)
    tgt_t = engine.create_input(sk)
    out = engine.create_output(sk)
    reply({'ready': True, 'joints': nj})

    def arr(poses):
        a = np.asarray(poses, dtype=np.float32).reshape(-1, nj, 7)
        return wp.array(a, dtype=wp.transform)

    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        job = {}
        try:
            job = json.loads(line)
            if job.get('op') == 'ping':
                reply({'id': job.get('id'), 'ok': True})
                continue
            if job.get('op') == 'quit':
                break
            t0 = time.time()
            corr = bool(job.get('correct', True))

            def cfg_of(tok):
                if not tok:
                    return MotionBricksInferenceConfig(correct_generated_diff=corr)
                return MotionBricksInferenceConfig(allowed_token_counts=tuple(int(x) for x in tok), correct_generated_diff=corr)

            base_tok = job.get('tok')
            tok_seg = job.get('tokSeg') or []
            with wp.ScopedStream(stream):
                if job.get('ctx'):
                    cp = arr(job['ctx'])
                else:
                    cp = arr([job['start']] * P4)
                frames = [cp.numpy()[-1:]]
                contacts = [[1.0, 1.0, 1.0, 1.0]]
                seg = []
                for si, tg in enumerate(job['targets']):
                    cfg = cfg_of((tok_seg[si] if si < len(tok_seg) else None) or base_tok)
                    ctx_t.update_from_poses(cp, stream=stream)
                    tgt_t.update_from_poses(arr([tg] * P4), stream=stream)
                    engine.generate_animation(ctx_t, tgt_t, out, config=cfg)
                    engine.synchronize()
                    n = out.num_frames
                    frames.append(out.poses[1:n].numpy())
                    if out.foot_contacts is not None:
                        contacts.extend(out.foot_contacts[1:n].numpy().round(3).tolist())
                    else:
                        contacts.extend([[0, 0, 0, 0]] * (n - 1))
                    seg.append(n - 1)
                    cp = wp.clone(out.poses[n - P4:n])
            loc = np.concatenate(frames).astype(np.float64).round(5)
            reply({'id': job.get('id'), 'ok': True, 'frames': loc.tolist(), 'seg': seg, 'contacts': contacts,
                   'ms': int((time.time() - t0) * 1000)})
        except Exception as e:
            reply({'id': job.get('id'), 'ok': False, 'error': str(e), 'trace': traceback.format_exc()[-1500:]})
    engine.__exit__(None, None, None)


if __name__ == '__main__':
    main()
