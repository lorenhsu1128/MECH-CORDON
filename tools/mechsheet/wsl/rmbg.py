# 機甲設計圖：去背（RMBG-2.0，和 trellis.py 同一個模型；conda 環境 trellis2）
# 用法：python rmbg.py <輸入> <去背圖輸出 .png>            （透明背景，給 TRELLIS.2 以外的 3D 引擎用）
#       python rmbg.py --white <輸入> <輸出> [<輸入> <輸出> …]  （去背後放回白底，清掉 2D 四面圖的地面線與雜點；原地覆寫也可以）
import os, sys
sys.path.insert(0, os.environ.get('TRELLIS_DIR', '/mnt/c/Users/ADMIN/Desktop/TRELLIS.2'))
import numpy as np
from PIL import Image
from trellis2.pipelines import rembg

args = sys.argv[1:]
white = args[:1] == ['--white']
if white:
    args = args[1:]
pairs = list(zip(args[0::2], args[1::2]))
model = None


def cut(img):
    global model
    if img.mode == 'RGBA' and not np.all(np.array(img)[:, :, 3] == 255):
        return img
    if model is None:
        # 官方的 RMBG-2.0 要申請權限：改用內容相同的公開鏡像（照 trellis.py）
        model = rembg.BiRefNet('camenduru/RMBG-2.0')
        model.cuda()
    return model(img.convert('RGB'))


for src, dst in pairs:
    img = Image.open(src)
    arr = np.array(cut(img).convert('RGBA'))
    arr[:, :, 3][arr[:, :, 3] < 16] = 0
    if (arr[:, :, 3] > 200).sum() < 100:
        raise SystemExit(f'去背之後沒有主體：{src}')
    out = Image.fromarray(arr, 'RGBA')
    if white:
        bg = Image.new('RGBA', out.size, (255, 255, 255, 255))
        out = Image.alpha_composite(bg, out).convert('RGB')
    out.save(dst)
    print('RMBG_DONE', dst, flush=True)
