# 機甲設計圖：產生主圖候選（WSL 的 ComfyUI）。
# 用法：python cands.py <設計資料夾>   讀資料夾裡的 req.json：
#   { "n": 4, "seed": 基準種子, "prompt": 文字描述, "kind": "mech"|"beast", "ref": "ref.png" 或 null, "start": 第一張的編號, "round": 第幾批 }
# 只有文字：Qwen-Image 2512（4 步）；文字＋參考圖：Qwen-Image-Edit 2511（空白畫布＋參考圖，Lightning 4 步）。
# 輸出 cands/c<編號>.png 與同名的 .json（種子、提示詞、秒數），每張做完印一行 @@ 進度。
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from PIL import Image
from comfy import run, put_input, wait_up, CUI
from flows import qwen_t2i, qwen_edit

# 種類的定義（網頁、伺服器共用）：web/types.json
TYPES = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'web', 'types.json'), encoding='utf-8'))['kinds']
COMMON = 'plain white background, clean concept art, game concept design, highly detailed hard-surface design, soft even studio lighting, no text'
# 主圖的角度：機甲、機獸用正面（TRELLIS 轉 3D 時把它當正面）；載具與武器的正面照沒有立體資訊，改 3/4 斜角（四面圖前再轉正）
VIEW = {
    'front_full': 'full body, entire figure visible from head to feet, standing neutral pose, facing the viewer, front view, centered',
    'front_beast': 'full body, entire creature visible including all legs and tail, standing pose, facing the viewer, front view, centered',
    'side34': 'the entire weapon visible from end to end, three-quarter side view showing the side profile and a little of the front, horizontal, centered, nobody holding it',
    'front34': 'the entire vehicle visible, three-quarter view from the front-left and slightly above, showing both the front and the full left side, nose pointing to the lower left, not a head-on view, centered, no people',
    'obj34': 'the entire object visible, three-quarter front view from slightly above, centered, single object, no people',
    'free': 'single subject, entirely visible, three-quarter view, centered',
}
NEG = 'cropped, cut off, partial, text, watermark, logo, multiple views, blurry, low quality, background scenery, human pilot'
# 參考圖模式在 4 步加速下換種子幾乎不變：同一批每張加一個不同的變化方向（第一張忠實照參考圖）
VARY = {
    'mech': ['', 'bulkier, heavier armor with larger shoulder and leg plates', 'slimmer, more agile silhouette with sharper angular armor',
             'redesign the head and chest with a different sensor and vent layout', 'more exposed mechanical joints, pistons and cables',
             'add extra armor panels, antennae and small surface details', 'simplified, cleaner large armor surfaces with bold panel lines',
             'change the weapon and backpack design while keeping the body'],
    'beast': ['', 'bulkier, heavier armored body', 'sleeker, more agile predatory silhouette', 'redesign the head with different sensors and jaws',
              'more exposed mechanical joints, pistons and cables', 'add extra armor plates, spikes and fins', 'simplified, cleaner large armor surfaces',
              'change the mounted weapons while keeping the body'],
}
GENERIC = ['', 'bulkier, heavier proportions', 'sleeker, more streamlined proportions', 'different layout of panels, vents and surface details',
           'more exposed mechanical parts and greebles', 'add extra attachments, antennae and small details', 'simplified, cleaner large surfaces with bold panel lines',
           'change the secondary parts while keeping the main shape']


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


d = sys.argv[1]
req = json.load(open(os.path.join(d, 'req.json'), encoding='utf-8'))
kind = req.get('kind') if req.get('kind') in TYPES else 'mech'
T = TYPES[kind]
sub = req.get('sub') if req.get('sub') in T.get('subs', {}) else (next(iter(T['subs'])) if T.get('subs') else '')
head = T['head'].replace('{sub}', T['subs'][sub][1]) if sub else T['head']
style = VIEW[T['view']] + ', ' + COMMON
vary = VARY.get(T['vary'], GENERIC)
SW, SH = T['size']
text = (req.get('prompt') or '').strip()
n = max(1, min(8, int(req.get('n', 4))))
seed0 = int(req.get('seed', 1))
start = int(req.get('start', 0))
out = os.path.join(d, 'cands')
os.makedirs(out, exist_ok=True)

say(stage='comfy', msg='等待 ComfyUI 啟動')
t0 = time.time()
wait_up(300)
say(stage='comfy', msg=f'ComfyUI 就緒（{time.time() - t0:.0f} 秒）')

ref = None
if req.get('ref'):
    ref = put_input(os.path.join(d, req['ref']), f'ms_{os.path.basename(d)}_ref.png')
    w, h = SW, SH
    blank = f'ms_blank_{w}x{h}.png'
    if not os.path.exists(os.path.join(CUI, 'input', blank)):
        Image.new('RGB', (w, h), 'white').save(os.path.join(CUI, 'input', blank))

for i in range(n):
    idx = start + i
    seed = seed0 + i
    t1 = time.time()
    say(stage='cand', msg=f'產生第 {i + 1}／{n} 張', i=i, n=n)
    if ref:
        v = vary[idx % len(vary)]
        prompt = (f'Draw on the blank white canvas of image 1 a new {head or "design"}. Use the design in image 2 as the reference for '
                  f'style, shapes, proportions and details. Design brief: {text or "keep the design of image 2"}. '
                  f'{"Variation: " + v + ". " if v else ""}{style}.')
        g = qwen_edit([blank, ref], prompt, seed=seed, light=True, prefix='ms', mp=1.6)
        model = 'qwen-image-edit-2511'
    else:
        # 不限種類：使用者的文字放最前面（沒有種類的開頭）
        prompt = ', '.join(x for x in [head, text, style] if x)
        w, h = SW, SH
        g = qwen_t2i(prompt, NEG, seed=seed, w=w, h=h, fast=True, prefix='ms')
        model = 'qwen-image-2512'
    files, dt, pk = run(g, out, f'c{idx}')
    if not files:
        raise RuntimeError('ComfyUI 沒有輸出圖片')
    if files[0] != os.path.join(out, f'c{idx}.png'):
        os.replace(files[0], os.path.join(out, f'c{idx}.png'))
    meta = dict(idx=idx, seed=seed, vary=vary[idx % len(vary)] if ref else '', sub=sub, round=req.get('round', 1), kind=kind, text=text, ref=bool(ref), model=model, prompt=prompt,
                sec=round(time.time() - t1, 1), vram=pk, t=int(time.time() * 1000))
    json.dump(meta, open(os.path.join(out, f'c{idx}.json'), 'w', encoding='utf-8'), ensure_ascii=False)
    say(stage='cand', msg=f'第 {i + 1}／{n} 張完成（{meta["sec"]} 秒）', i=i + 1, n=n, sec=meta['sec'])
say(stage='done', msg='候選完成')
