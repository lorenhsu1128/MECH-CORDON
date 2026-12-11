# 機甲設計圖：四視圖 → 一張設定表（主圖＋正、右、背、左，下方標字）
# 用法：python sheet.py <視圖資料夾> <主圖> <輸出 png> <meta.json（標題＝name）> [副標]
import json, os, sys
from PIL import Image, ImageDraw, ImageFont

vd, main, dst, mf = sys.argv[1:5]
try:
    title = json.load(open(mf, encoding='utf-8')).get('name') or ''
except Exception:
    title = ''
if len(sys.argv) > 5:
    title = (title + '　' + sys.argv[5]).strip()
NAMES = [('front', '正面'), ('right', '右側'), ('back', '背面'), ('left', '左側')]
H = 900


def font(sz):
    for f in ('/mnt/c/Windows/Fonts/msjh.ttc', '/mnt/c/Windows/Fonts/msjhbd.ttc', '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        if os.path.exists(f):
            return ImageFont.truetype(f, sz)
    return ImageFont.load_default()


def crop_white(im):
    """主體的範圍（不是白色的像素；每一行、每一列至少 3 個才算，忽略算繪雜訊的孤立點）"""
    import numpy as np
    m = np.asarray(im.convert('L')) < 240
    cols = np.where(m.sum(0) >= 3)[0]
    rows = np.where(m.sum(1) >= 3)[0]
    if not len(cols) or not len(rows):
        return None
    return (int(cols[0]), int(rows[0]), int(cols[-1]) + 1, int(rows[-1]) + 1)


views = [Image.open(os.path.join(vd, k + '.png')).convert('RGB') for k, _ in NAMES]
# 尺寸不同時（2D 四面圖：正面＝主圖 1104×1472、換視角畫的 880×1184）先縮到同一個高度，
# 否則用正面的上下範圍裁其他張會裁到圖外（黑色）
views = [v if v.height == views[0].height else v.resize((max(1, round(v.width * views[0].height / v.height)), views[0].height), Image.LANCZOS) for v in views]
# 四張共用的上下範圍＝各自範圍的聯集，所以比例一致、腳底對齊
boxes = [crop_white(v) or (0, 0, v.width, v.height) for v in views]
top = min(b[1] for b in boxes); bot = max(b[3] for b in boxes)
m = int((bot - top) * 0.04)
top, bot = max(0, top - m), min(views[0].height, bot + m)
cells = []
for v, b in zip(views, boxes):
    l, r = max(0, b[0] - m), min(v.width, b[2] + m)
    c = v.crop((l, top, r, bot))
    cells.append(c.resize((max(1, int(c.width * H / c.height)), H), Image.LANCZOS))
mi = Image.open(main).convert('RGB')
mb = crop_white(mi) or (0, 0, mi.width, mi.height)
mm = int((mb[3] - mb[1]) * 0.04)
mi = mi.crop((max(0, mb[0] - mm), max(0, mb[1] - mm), min(mi.width, mb[2] + mm), min(mi.height, mb[3] + mm)))
mi0 = mi
mi = mi.resize((max(1, int(mi.width * H / mi.height)), H), Image.LANCZOS)

G = 40; TOP = 90; LAB = 70
W = G + mi.width + G * 2 + sum(c.width + G for c in cells)
if W / (TOP + H + LAB) <= 5:
    # 一排：主圖＋正、右、背、左
    S = Image.new('RGB', (W, TOP + H + LAB), 'white')
    d = ImageDraw.Draw(S)
    d.text((G, 24), title, fill=(20, 20, 24), font=font(40))
    x = G
    S.paste(mi, (x, TOP)); d.text((x, TOP + H + 14), '主圖', fill=(90, 90, 100), font=font(32))
    x += mi.width + G
    d.line([(x, TOP), (x, TOP + H)], fill=(200, 200, 205), width=3)
    x += G
    for c, (_, lab) in zip(cells, NAMES):
        S.paste(c, (x, TOP)); d.text((x + c.width // 2 - 32, TOP + H + 14), lab, fill=(20, 20, 24), font=font(32))
        x += c.width + G
else:
    # 很寬的東西（飛機、列車、步槍的側面）：一排會變成細長條，改成主圖＋2×2（上排正、右，下排背、左）
    HR = 620
    rs = [c.resize((max(1, int(c.width * HR / c.height)), HR), Image.LANCZOS) for c in cells]
    MH = HR * 2 + LAB
    mi = mi0.resize((max(1, int(mi0.width * MH / mi0.height)), MH), Image.LANCZOS)
    cw = [max(rs[0].width, rs[2].width), max(rs[1].width, rs[3].width)]
    W = G + mi.width + G * 2 + cw[0] + G + cw[1] + G
    S = Image.new('RGB', (W, TOP + MH + LAB), 'white')
    d = ImageDraw.Draw(S)
    d.text((G, 24), title, fill=(20, 20, 24), font=font(40))
    S.paste(mi, (G, TOP)); d.text((G, TOP + MH + 14), '主圖', fill=(90, 90, 100), font=font(32))
    x0 = G + mi.width + G
    d.line([(x0, TOP), (x0, TOP + MH)], fill=(200, 200, 205), width=3)
    x0 += G
    for i, (c, (_, lab)) in enumerate(zip(rs, NAMES)):
        col, row = i % 2, i // 2
        x = x0 + (0 if col == 0 else cw[0] + G) + (cw[col] - c.width) // 2
        y = TOP + row * (HR + LAB)
        S.paste(c, (x, y)); d.text((x + c.width // 2 - 32, y + HR + 10), lab, fill=(20, 20, 24), font=font(32))
S.save(dst)
print('SHEET_DONE', dst, S.size)
