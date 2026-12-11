# 機甲設計圖：主圖 → 2D 四面圖（流程 B 的「2D 版」：不經過 3D，直接用圖片編輯模型換視角）
# Qwen-Image-Edit 2511＋換視角 LoRA（fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA）從主圖產生右、背、左三張，
# 每個視角產生幾張候選，依「白底、身高與主圖一致、配色接近主圖、側面的臉朝對的方向」自動挑一張。ComfyUI 要已經在跑。
# 用法：python views2d.py <sheet 資料夾>（讀 main_rgba.png，沒有時讀上一層的 main.png；輸出 views_2d/{front,right,back,left}.png 與 cand/）
#   環境變數 MS_V2D_N＝每個視角的候選數（預設 4）、MS_V2D_K＝LoRA 強度（預設 0.9）、
#   MS_V2D_VIEWS＝要畫的視角（逗號分隔，預設 back,right,left；另有 q34＝右前方 3/4、q34l＝左前方 3/4，給 3D 引擎當輸入）、
#   MS_V2D_ELEV＝鏡頭高度（LoRA 的用語，預設 eye-level shot；elevated shot＝稍微俯看）、MS_V2D_OUT＝輸出的子資料夾（預設 views_2d）、
#   MS_V2D_FACE＝側面的臉朝向檢查（1＝開、0＝關；沒給時看 sheet/orient.json 的 face，再沒有＝開）：
#   用膚色找臉，只適合動漫人物；機甲的米色、沙色裝甲會被當成臉而誤判「朝錯邊」、改用另一側的左右翻轉（左右不對稱的設計會錯）
import json, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import numpy as np
from PIL import Image
from comfy import run, put_input, wait_up
from flows import qwen_edit, L_ANGLES


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


S = os.path.abspath(sys.argv[1])
OUT = os.path.join(S, os.environ.get('MS_V2D_OUT', 'views_2d'))
CAND = os.path.join(OUT, 'cand')
os.makedirs(CAND, exist_ok=True)
N = int(os.environ.get('MS_V2D_N', '4'))
K = float(os.environ.get('MS_V2D_K', '0.9'))
try:
    _ori = json.load(open(os.path.join(S, 'orient.json'), encoding='utf-8'))
except Exception:
    _ori = {}
FACE = os.environ.get('MS_V2D_FACE', str(_ori.get('face', 1))) not in ('0', 'False', 'false')
# 這個 LoRA 的「right side view」＝鏡頭轉到觀看者的右邊＝看到人物的左側；設計圖的「右側」＝人物的右側
ALL_VIEWS = {'back': 'back view', 'right': 'left side view', 'left': 'right side view',
             'q34': 'front-left quarter view', 'q34l': 'front-right quarter view'}
VIEWS = [(k, ALL_VIEWS[k]) for k in os.environ.get('MS_V2D_VIEWS', 'back,right,left').split(',')]
# MS_V2D_REFBACK＝1（沒給時看 orient.json 的 refback；機甲預設開）：先畫背面，左右側同時參考正面與背面（Qwen-Image-Edit 可以吃多張圖；前後的零件比較對得上）
REFBACK = os.environ.get('MS_V2D_REFBACK', str(_ori.get('refback', 0))) in ('1', 'True', 'true')
if REFBACK and 'back' in [k for k, _ in VIEWS]:
    VIEWS.sort(key=lambda kv: kv[0] != 'back')
PROMPT = '<sks> {v} ' +os.environ.get('MS_V2D_ELEV', 'eye-level shot') + ' wide shot'


def on_white(im):
    im = im.convert('RGBA')
    bg = Image.new('RGBA', im.size, (255, 255, 255, 255))
    return Image.alpha_composite(bg, im).convert('RGB')


def pad_fit(im, fill=0.82):
    """主體四周留白：主體高度佔畫布的 fill（換視角時腳與頭不會被切到），畫布維持原本的長寬比"""
    a = np.asarray(im).min(2) < 235
    ys, xs = np.where(a)
    if not len(ys):
        return im
    box = im.crop((xs.min(), ys.min(), xs.max() + 1, ys.max() + 1))
    W, H = im.size
    s = min(fill * H / box.height, 0.92 * W / box.width)
    box = box.resize((max(1, round(box.width * s)), max(1, round(box.height * s))), Image.LANCZOS)
    out = Image.new('RGB', (W, H), 'white')
    out.paste(box, ((W - box.width) // 2, (H - box.height) // 2))
    return out


def mask_of(im):
    """主體（不是接近白色的像素）"""
    a = np.asarray(im.convert('RGB')).astype(np.float32)
    return a.min(2) < 235


def stats(im):
    a = np.asarray(im.convert('RGB')).astype(np.float32) / 255
    m = mask_of(im)
    h, w = m.shape
    rows = np.where(m.sum(1) > 2)[0]
    height = (rows[-1] - rows[0]) / h if len(rows) else 0
    # 邊框一圈（寬 3%）不是白色的比例＝背景不乾淨
    b = max(2, int(min(h, w) * 0.03))
    edge = np.concatenate([m[:b].ravel(), m[-b:].ravel(), m[:, :b].ravel(), m[:, -b:].ravel()]).mean()
    # 碰到上下緣（頭或腳被切到）
    touch = bool(m[:2].any() or m[-2:].any())
    # 主體的顏色分布（粗的 RGB 直方圖，8×8×8）
    c = a[m]
    hist = np.histogramdd(c, bins=(8, 8, 8), range=((0, 1),) * 3)[0].ravel() if len(c) else np.zeros(512)
    hist = hist / max(1, hist.sum())
    return dict(height=height, edge=float(edge), hist=hist, cover=float(m.mean()), face=facing(a, m), touch=touch)


def facing(a, m):
    """側面的臉朝哪邊：頭部（身體最上面 14%）裡膚色像素的重心在頭部重心的右邊＝+（朝畫面右邊）。看不出來＝0"""
    rows = np.where(m.sum(1) > 2)[0]
    if not len(rows):
        return 0.0
    y0 = rows[0]; y1 = y0 + int((rows[-1] - rows[0]) * 0.14)
    hm = m[y0:y1]
    if hm.sum() < 50:
        return 0.0
    h = a[y0:y1]
    r, g, b = h[..., 0], h[..., 1], h[..., 2]
    skin = hm & (r > 0.62) & (r > g + 0.03) & (g > b + 0.01) & (r - b > 0.1) & (r - b < 0.45)
    if skin.sum() < 20:
        return 0.0
    xs = np.arange(hm.shape[1])
    cx = (hm * xs).sum() / hm.sum()
    sx = (skin * xs).sum() / skin.sum()
    w = max(1, np.ptp(np.where(hm.any(0))[0]))
    return float((sx - cx) / w)


# 側面的臉應該朝的方向：右側（人物的右側）＝臉朝畫面右邊
WANT = {'right': 1, 'left': -1, 'back': 0, 'q34': 0, 'q34l': 0}


def score(st, ref, key):
    """越大越好：背景乾淨、身高接近主圖、配色接近主圖（側面的面積比較小，不比面積）；側面的臉朝錯邊大扣分"""
    hsim = 1 - min(1, abs(st['height'] - ref['height']) / max(0.05, ref['height']))
    csim = float(np.minimum(st['hist'], ref['hist']).sum())  # 直方圖交集 0～1
    f = st['face'] * WANT[key]
    wrong = FACE and WANT[key] != 0 and f < -0.03
    return (round(2.0 * csim + 1.0 * hsim - 6.0 * st['edge'] - (3.0 if wrong else 0) - (1.5 if st['touch'] else 0), 4), round(csim, 3), round(hsim, 3),
            round(st['edge'], 4), round(st['face'], 3), wrong)


t0 = time.time()
# 去背的主圖（TRELLIS 之後才有）；還沒有時用主圖本身（候選本來就是白底）
mp = os.path.join(S, 'main_rgba.png')
front = on_white(Image.open(mp if os.path.exists(mp) else os.path.join(os.path.dirname(S), 'main.png')))
front.save(os.path.join(OUT, 'front.png'))
# 送去換視角的是留白過的主圖（front.png 照原樣當四面圖的正面）；候選的身高與它比
pin = pad_fit(front)
pin.save(os.path.join(OUT, 'input.png'))
ref = stats(pin)
wait_up(300)
name = put_input(os.path.join(OUT, 'input.png'), f'ms_v2d_{os.path.basename(os.path.dirname(S))}.png')
pick = {}
total = len(VIEWS) * N
i = 0
for key, v in VIEWS:
    best = None
    for s in range(N):
        i += 1
        say(stage='views2d', msg=f'2D 四面圖：{ {"back": "背面", "right": "右側", "left": "左側", "q34": "右前方 3/4", "q34l": "左前方 3/4"}[key] }（{s + 1}／{N}）', i=i, n=total)
        ims = [name]
        if REFBACK and key in ('right', 'left') and 'back' in pick:
            ims = [name, back_name]  # 側面同時看正面與已經挑好的背面（前後一致）
        g = qwen_edit(ims, PROMPT.format(v=v), seed=101 + s * 17, light=True, prefix='v2d', loras=[(L_ANGLES, K)])
        files, dt, pk = run(g, CAND, f'{key}_{s}')
        if not files:
            continue
        st = stats(Image.open(files[0]))
        sc = score(st, ref, key)
        print('V2D', key, s, sc, round(dt, 1), flush=True)
        if best is None or sc[0] > best[0][0]:
            best = (sc, files[0])
    if best:
        Image.open(best[1]).convert('RGB').save(os.path.join(OUT, key + '.png'))
        pick[key] = dict(file=os.path.basename(best[1]), score=best[0], wrong=best[0][5])
        if key == 'back' and REFBACK:
            back_name = put_input(os.path.join(OUT, 'back.png'), f'ms_v2d_back_{os.path.basename(os.path.dirname(S))}.png')
# 側面都朝錯邊：用另一側（朝對的）左右翻轉代替（細節的左右會相反，比朝錯邊好）
for a, b in [('left', 'right'), ('right', 'left')]:
    if a in pick and pick[a]['wrong'] and b in pick and not pick[b]['wrong']:
        Image.open(os.path.join(OUT, b + '.png')).transpose(Image.FLIP_LEFT_RIGHT).save(os.path.join(OUT, a + '.png'))
        pick[a]['mirror'] = b
        print('V2D', a, '朝錯邊，改用', b, '的翻轉', flush=True)
json.dump(dict(pick=pick, n=N, k=K, face=FACE, elev=PROMPT, sec=round(time.time() - t0, 1)), open(os.path.join(OUT, 'pick.json'), 'w'), ensure_ascii=False, indent=1)
missing = [k for k, _ in VIEWS if k not in pick]
if missing:
    raise SystemExit('2D 四面圖沒有產生：' + ','.join(missing))
say(stage='views2d', msg='2D 四面圖完成', sec=round(time.time() - t0, 1))
