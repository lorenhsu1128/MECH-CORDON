"""動作工坊的照片取姿勢（docs/motion-workshop-design.md 第 11 節的 11d）：WSL 的常駐 SAM 3D Body 推論程序。
   cd ~/sam3db && .venv/bin/python <這個檔>（環境 tools/motion/wsl/sam3d-setup.sh）
stdin 一行一個 JSON 工作，stdout 以 "@@" 開頭的一行回覆（其他輸出伺服器略過）；協定和 worker.py 相同。

工作：
  {"id": 1, "op": "ping"}
  {"id": 2, "op": "pose", "images": [base64（JPEG／PNG）…], "box": [x0, y0, x1, y1]（像素，null＝整張圖）,
   "points": {"<MHR70 編號>": [x, y]（像素）…}（使用者修正過的 2D 點，null＝沒有）, "clicks": 最多用幾個修正點（預設 8）}
   points 只對第一張圖有用（照片的點修正）；影片的每一格各自推。
回覆：{"id", "ok", "results": [{"k3": [70][3]（公尺，相機座標：x 往右、y 往下、z 往前；以骨盆為原點）,
       "k2": [70][2]（像素）, "w", "h", "box", "used": [用到的修正點編號…]}], "ms"}
"""
import base64
import json
import os
import sys
import time
import traceback

import numpy as np  # noqa: E402
import torch  # noqa: E402

SRC = os.path.expanduser('~/sam3db/src')
DINO = os.path.expanduser('~/sam3db/dinov3')  # 固定版本的 DINOv3 程式碼（sam3d-setup.sh）
sys.path.insert(0, SRC)

# SAM 3D Body 的骨幹以 torch.hub.load('facebookresearch/dinov3', …, source='github') 抓 main；改成本機固定的那一份
_hub_load = torch.hub.load


def _local_hub(repo, model, *a, **k):
    if repo == 'facebookresearch/dinov3' and os.path.isdir(DINO):
        k['source'] = 'local'
        return _hub_load(DINO, model, *a, **k)
    return _hub_load(repo, model, *a, **k)


torch.hub.load = _local_hub
REPO = os.environ.get('SAM3D_REPO', 'jetjodh/sam-3d-body-dinov3')


def reply(o):
    sys.stdout.write('@@' + json.dumps(o, separators=(',', ':')) + '\n')
    sys.stdout.flush()


def decode(b64):
    import cv2

    buf = np.frombuffer(base64.b64decode(b64.split(',')[-1]), np.uint8)
    img = cv2.imdecode(buf, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError('讀不了這張圖')
    return cv2.cvtColor(img, cv2.COLOR_BGR2RGB)


def main():
    from huggingface_hub import snapshot_download
    from sam_3d_body import load_sam_3d_body
    from sam_3d_body.data.transforms import Compose, GetBBoxCenterScale, TopdownAffine, VisionTransformWrapper
    from sam_3d_body.data.utils.prepare_batch import prepare_batch
    from sam_3d_body.utils import recursive_to
    from torchvision.transforms import ToTensor

    d = snapshot_download(REPO, allow_patterns=['model.ckpt', 'model_config.yaml', 'assets/*'])
    dev = torch.device('cuda' if torch.cuda.is_available() else 'cpu')
    model, cfg = load_sam_3d_body(os.path.join(d, 'model.ckpt'), device=dev, mhr_path=os.path.join(d, 'assets', 'mhr_model.pt'))
    tf = Compose([GetBBoxCenterScale(), TopdownAffine(input_size=cfg.MODEL.IMAGE_SIZE, use_udp=False), VisionTransformWrapper(ToTensor())])
    reply({'ready': True, 'model': REPO, 'device': str(dev)})

    def one(img, box, points, clicks):
        h, w = img.shape[:2]
        if box is None:
            box = [0, 0, w, h]
        boxes = np.array(box, dtype=np.float32).reshape(1, 4)
        batch = prepare_batch(img, tf, boxes, None, None)
        batch = recursive_to(batch, 'cuda' if dev.type == 'cuda' else 'cpu')
        model._initialize_batch(batch)
        out = model.run_inference(img, batch, inference_type='body')
        used = []
        if points:
            # 使用者修正過的點當提示：每一輪挑「推出來的位置離使用者的點最遠」的那個加進去，和訓練時的互動方式相同
            want = {int(k): np.array(v, dtype=np.float32) for k, v in points.items() if 0 <= int(k) < 70}
            prompts = []
            for _ in range(max(0, min(len(want), int(clicks)))):
                k2 = out['mhr']['pred_keypoints_2d'][0].detach().cpu().numpy()
                cand = [(float(np.linalg.norm(k2[i] - p)), i) for i, p in want.items() if i not in used]
                if not cand:
                    break
                dist, i = max(cand)
                if dist < 2.0:  # 已經對上（像素）
                    break
                xy = torch.tensor(want[i][None, None], dtype=torch.float32, device=batch['img'].device)
                crop = model._full_to_crop(batch, xy)[0, 0]  # [-0.5, 0.5]
                pt = torch.clamp(crop + 0.5, 0.0, 1.0)
                prompts.append(torch.tensor([[[pt[0].item(), pt[1].item(), float(i)]]], device=batch['img'].device))
                used.append(i)
                out, _ = model.run_keypoint_prompt(batch, out, torch.cat(prompts, dim=1))
        m = out['mhr']
        k3 = m['pred_keypoints_3d'][0].detach().float().cpu().numpy()[:70]
        k2 = m['pred_keypoints_2d'][0].detach().float().cpu().numpy()[:70]
        pel = (k3[9] + k3[10]) / 2
        return {
            'k3': (k3 - pel).round(4).tolist(),
            'k2': k2.round(1).tolist(),
            'w': int(w),
            'h': int(h),
            'box': [float(x) for x in box],
            'used': used,
        }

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
            if op != 'pose':
                raise ValueError('不認得的工作：' + str(op))
            t0 = time.time()
            imgs = job.get('images') or []
            if not imgs:
                raise ValueError('沒有圖')
            res = []
            with torch.no_grad():
                for n, b in enumerate(imgs):
                    res.append(
                        one(
                            decode(b),
                            job.get('box') if n == 0 or job.get('boxAll') else None,
                            job.get('points') if n == 0 else None,
                            job.get('clicks') or 8,
                        )
                    )
            reply({'id': job.get('id'), 'ok': True, 'results': res, 'ms': int((time.time() - t0) * 1000)})
        except Exception as e:  # noqa: BLE001
            traceback.print_exc(file=sys.stderr)
            reply({'id': job.get('id'), 'ok': False, 'error': str(e)})


if __name__ == '__main__':
    main()
