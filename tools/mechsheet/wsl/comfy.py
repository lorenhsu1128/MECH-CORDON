# 呼叫 WSL 裡的 ComfyUI（127.0.0.1:COMFY_PORT）：送出工作流程、等完成、取回輸出圖
import json, os, shutil, subprocess, time, urllib.error, urllib.request, uuid

PORT = int(os.environ.get('COMFY_PORT', '18288'))
HOST = f'http://127.0.0.1:{PORT}'
CUI = os.path.join(os.environ.get('MS_HOME', os.path.expanduser('~/mechsheet')), 'ComfyUI')


def _req(path, data=None, timeout=600):
    r = urllib.request.Request(HOST + path, data=json.dumps(data).encode() if data is not None else None,
                               headers={'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(r, timeout=timeout) as f:
            return json.loads(f.read())
    except urllib.error.HTTPError as e:
        # ComfyUI 驗證失敗時，原因在回應的內容裡（哪個節點、哪個輸入）：一起印出來
        body = e.read().decode('utf-8', 'replace')[:2000]
        raise RuntimeError(f'ComfyUI {path} 回應 {e.code}：{body}') from None


def wait_up(sec):
    t0 = time.time()
    while time.time() - t0 < sec:
        try:
            st = _req('/system_stats', timeout=3)
        except Exception:
            time.sleep(2)
            continue
        # 鏡像網路下 Windows 的 ComfyUI 也聽得到：不是 WSL 自己的就不能用（模型與自訂節點都不一樣）
        if (st.get('system') or {}).get('os') != 'linux':
            raise RuntimeError(f'port {PORT} 上是別的 ComfyUI（{(st.get("system") or {}).get("os")}），不是 WSL 的；請改 env.sh 的 COMFY_PORT 或關掉它')
        return
    raise RuntimeError(f'ComfyUI 在 {sec} 秒內沒有啟動（port {PORT}）')


def vram_mb():
    try:
        out = subprocess.check_output(['nvidia-smi', '--query-gpu=memory.used', '--format=csv,noheader,nounits'])
        return int(out.decode().strip().split('\n')[0])
    except Exception:
        return -1


def put_input(path, name=None):
    """把圖片放進 ComfyUI/input（轉成 PNG），回傳檔名"""
    from PIL import Image
    name = name or os.path.basename(path)
    Image.open(path).save(os.path.join(CUI, 'input', name))
    return name


def run(graph, out_dir, prefix, timeout=1800):
    """送出工作流程、等完成、把輸出圖片搬到 out_dir；回傳 (檔案清單, 秒數, 期間最高 VRAM)"""
    os.makedirs(out_dir, exist_ok=True)
    t0 = time.time()
    pid = _req('/prompt', {'prompt': graph, 'client_id': str(uuid.uuid4())})['prompt_id']
    peak = 0
    while True:
        time.sleep(1)
        peak = max(peak, vram_mb())
        h = _req('/history/' + pid)
        if pid in h:
            st = h[pid].get('status', {})
            if st.get('status_str') == 'error':
                raise RuntimeError('ComfyUI 錯誤：' + json.dumps(st.get('messages', []), ensure_ascii=False)[-1500:])
            if st.get('completed'):
                break
        if time.time() - t0 > timeout:
            raise RuntimeError('逾時')
    files = []
    for node in h[pid]['outputs'].values():
        for im in node.get('images', []):
            if im.get('type') != 'output':
                continue
            src = os.path.join(CUI, 'output', im.get('subfolder', ''), im['filename'])
            if not os.path.exists(src):
                continue
            dst = os.path.join(out_dir, f'{prefix}_{len(files)}.png' if files else f'{prefix}.png')
            shutil.move(src, dst)
            files.append(dst)
    return files, time.time() - t0, peak


class G:
    """簡單的工作流程組裝器"""

    def __init__(self):
        self.g = {}
        self.n = 0

    def add(self, cls, **inputs):
        self.n += 1
        k = str(self.n)
        self.g[k] = {'class_type': cls, 'inputs': inputs}
        return [k, 0]
