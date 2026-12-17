"""動作工坊的文字描述（docs/motion-workshop-design.md 第 11 節的 11c）：WSL 的常駐 Kimodo 推論程序。
   cd ~/kimodo && .venv/bin/python <這個檔>（環境 tools/motion/wsl/kimodo-setup.sh）
stdin 一行一個 JSON 工作，stdout 以 "@@" 開頭的一行回覆（其他輸出伺服器略過）；協定和 worker.py 相同。

工作：
  {"id": 1, "op": "ping"}
  {"id": 2, "op": "text", "prompts": ["A person ..."], "durations": [秒…], "n": 樣本數, "seed": 整數或 null,
   "steps": 取樣步數（預設 100）}
   prompts 有好幾句時依序接起來（Kimodo 的 multi_prompt）。
回覆：{"id", "ok", "fps", "names": [77 個關節名稱], "samples": [{"joints": [T][77][3]（世界位置，Y 朝上、公尺）,
       "contacts": [T][4]（左跟、左尖、右跟、右尖）}], "ms"}
"""
import json
import os
import sys
import time
import traceback

os.environ.setdefault('TEXT_ENCODERS_DIR', os.path.expanduser('~/kimodo/text_encoders'))
os.environ.setdefault('TEXT_ENCODER_MODE', 'local')

import numpy as np  # noqa: E402
import torch  # noqa: E402

MODEL = os.environ.get('KIMODO_MODEL', 'Kimodo-SOMA-RP-v1.2')


def reply(o):
    sys.stdout.write('@@' + json.dumps(o, separators=(',', ':')) + '\n')
    sys.stdout.flush()


def main():
    from kimodo import load_model

    dev = 'cuda:0' if torch.cuda.is_available() else 'cpu'
    model = load_model(MODEL, device=dev, default_family='Kimodo')
    # 輸出一律是 77 個關節（somaskel77）；模型內部用的是 30 個關節的骨架，名稱要照輸出的
    sk = getattr(model, 'output_skeleton', None) or getattr(model.skeleton, 'somaskel77', None) or model.skeleton
    names = list(sk.bone_order_names)
    reply({'ready': True, 'joints': len(names), 'fps': float(model.fps), 'model': MODEL})
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        job = {}
        try:
            job = json.loads(line)
            op = job.get('op')
            if op == 'ping':
                reply({'id': job.get('id'), 'ok': True})
                continue
            if op == 'quit':
                break
            if op != 'text':
                raise ValueError('不認得的工作：' + str(op))
            t0 = time.time()
            prompts = [str(p).strip() for p in job.get('prompts') or [] if str(p).strip()]
            if not prompts:
                raise ValueError('沒有文字')
            durs = job.get('durations') or [4.0]
            if len(durs) == 1 and len(prompts) > 1:
                durs = durs * len(prompts)
            frames = [max(10, min(int(model.fps * 10), int(round(float(d) * model.fps)))) for d in durs]
            n = max(1, min(4, int(job.get('n') or 1)))
            if job.get('seed') is not None:
                from kimodo.tools import seed_everything

                seed_everything(int(job['seed']))
            out = model(
                prompts if len(prompts) > 1 else prompts[0],
                frames if len(prompts) > 1 else frames[0],
                num_denoising_steps=int(job.get('steps') or 100),
                num_samples=n,
                multi_prompt=len(prompts) > 1,
                constraint_lst=[],
                post_processing=True,
                return_numpy=True,
                progress_bar=lambda x, **k: x,
            )
            pj = np.asarray(out['posed_joints'])
            fc = np.asarray(out['foot_contacts']) if 'foot_contacts' in out else None
            if pj.ndim == 3:
                pj = pj[None]
                fc = fc[None] if fc is not None else None
            samples = []
            for i in range(pj.shape[0]):
                samples.append(
                    {
                        'joints': pj[i].round(4).tolist(),
                        'contacts': (fc[i].astype(float).round(2).tolist() if fc is not None else None),
                    }
                )
            reply(
                {
                    'id': job.get('id'),
                    'ok': True,
                    'fps': float(model.fps),
                    'names': names,
                    'samples': samples,
                    'ms': int((time.time() - t0) * 1000),
                }
            )
        except Exception as e:  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
            reply({'id': job.get('id'), 'ok': False, 'error': str(e)})


if __name__ == '__main__':
    main()
