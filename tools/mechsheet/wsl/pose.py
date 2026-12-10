# 動漫人物的姿勢骨架（OpenPose 18 點格式，給 NoobAI 的 OpenPose ControlNet 固定 T pose／A pose）
# 座標以身高為 1（頭頂 0、腳底 1），動漫比例約 7.5 頭身；畫面的左邊＝人物的右手
import math
from PIL import Image, ImageDraw

COLORS = [(255, 0, 0), (255, 85, 0), (255, 170, 0), (255, 255, 0), (170, 255, 0), (85, 255, 0), (0, 255, 0), (0, 255, 85),
          (0, 255, 170), (0, 255, 255), (0, 170, 255), (0, 85, 255), (0, 0, 255), (85, 0, 255), (170, 0, 255), (255, 0, 255),
          (255, 0, 170), (255, 0, 85)]
LIMBS = [(1, 2), (1, 5), (2, 3), (3, 4), (5, 6), (6, 7), (1, 8), (8, 9), (9, 10), (1, 11), (11, 12), (12, 13), (1, 0), (0, 14),
         (14, 16), (0, 15), (15, 17)]
UP, FORE = 0.155, 0.145  # 上臂、前臂


def keypoints(pose):
    """回傳 18 點 (x, y)：x 以身體中線為 0，往畫面右邊為正"""
    sh, sy = 0.095, 0.185
    if pose == 't':
        ang = 0.0  # 手臂水平
        foot = 0.045
    else:
        ang = math.radians(45)  # A pose：手臂往下張開 45 度
        foot = 0.07
    dx, dy = math.cos(ang), math.sin(ang)
    p = [None] * 18
    p[0] = (0, 0.07)
    p[1] = (0, 0.155)
    p[14], p[15] = (-0.022, 0.058), (0.022, 0.058)
    p[16], p[17] = (-0.048, 0.068), (0.048, 0.068)
    for side, (s, e, w) in ((-1, (2, 3, 4)), (1, (5, 6, 7))):
        p[s] = (side * sh, sy)
        p[e] = (side * (sh + UP * dx), sy + UP * dy)
        p[w] = (side * (sh + (UP + FORE) * dx), sy + (UP + FORE) * dy)
    for side, (h, k, a) in ((-1, (8, 9, 10)), (1, (11, 12, 13))):
        p[h] = (side * 0.055, 0.50)
        p[k] = (side * (0.055 + foot) / 2 * 1.05, 0.725)
        p[a] = (side * foot, 0.955)
    return p


def draw(pose, w, h, fill=0.9, path=None):
    """在 w×h 的黑底上畫骨架，人物高 fill×h、置中"""
    H = h * fill
    top = (h - H) / 2
    pts = [(w / 2 + x * H, top + y * H) for x, y in keypoints(pose)]
    im = Image.new('RGB', (w, h), 'black')
    lay = Image.new('RGB', (w, h), 'black')
    d = ImageDraw.Draw(lay)
    sw = max(3, round(h / 256))
    for i, (a, b) in enumerate(LIMBS):
        (x1, y1), (x2, y2) = pts[a], pts[b]
        L = math.hypot(x2 - x1, y2 - y1)
        ang = math.atan2(y2 - y1, x2 - x1)
        mx, my = (x1 + x2) / 2, (y1 + y2) / 2
        poly = []
        for t in range(0, 360, 10):
            r = math.radians(t)
            ex, ey = L / 2 * math.cos(r), sw * math.sin(r)
            poly.append((mx + ex * math.cos(ang) - ey * math.sin(ang), my + ex * math.sin(ang) + ey * math.cos(ang)))
        d.polygon(poly, fill=tuple(int(c * 0.6) for c in COLORS[i]))
    im = lay
    d = ImageDraw.Draw(im)
    for i, (x, y) in enumerate(pts):
        d.ellipse((x - sw, y - sw, x + sw, y + sw), fill=COLORS[i])
    if path:
        im.save(path)
    return im


if __name__ == '__main__':
    import sys
    draw(sys.argv[1], int(sys.argv[2]), int(sys.argv[3]), path=sys.argv[4])
