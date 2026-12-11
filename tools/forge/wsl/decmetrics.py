# 模型工坊「減面」：每一級的檢查與結果（conda 環境 mva：trimesh、scikit-image、scipy）
# 用法：python decmetrics.py <項目資料夾>（讀 dec/levels.json、dec/<級>.json、dec/<級>_<color|clay>_<f|q|s|b>.png）
#   外觀：四個方位的算繪和原模型比 SSIM（灰底合成），color＝貼圖、clay＝造型
#   形狀：表面取樣的雙向倒角距離（對角線的 %）
#   UV：超出 0～1 的比例、重疊的比例（貼圖像素被兩個以上三角形蓋到）、沒烘到的像素（decbake.py 數的）
import sys, os, json, time
import numpy as np, trimesh
from PIL import Image
from skimage.metrics import structural_similarity as ssim
from scipy.spatial import cKDTree

D = sys.argv[1]
O = f'{D}/dec'
L = json.load(open(f'{O}/levels.json'))


def load(p):
    sc = trimesh.load(p, force='scene')
    return sc.to_geometry() if hasattr(sc, 'to_geometry') else sc.dump(concatenate=True)


def img(p):
    im = Image.open(p).convert('RGBA')
    bg = Image.new('RGBA', im.size, (128, 128, 128, 255))
    bg.alpha_composite(im)
    return np.asarray(bg.convert('RGB'), np.float32) / 255


def uv_check(p, R=1024):
    sc = trimesh.load(p, force='scene')
    out = over = cov = 0
    area = 0.0
    n = 0
    for g in sc.geometry.values():
        uv = getattr(g.visual, 'uv', None)
        if uv is None:
            return None
        uv = np.asarray(uv, np.float64)
        n += len(uv)
        out += int(((uv < -1e-4) | (uv > 1 + 1e-4)).any(1).sum())
        # 貼圖利用＝UV 三角形的面積總和（很碎的網格有上萬個小島，用格子數像素會嚴重低估）
        t = uv[g.faces]
        e1, e2 = t[:, 1] - t[:, 0], t[:, 2] - t[:, 0]
        area += float(np.abs(e1[:, 0] * e2[:, 1] - e1[:, 1] * e2[:, 0]).sum() / 2)
        cnt = np.zeros((R, R), np.uint16)
        for a, b, c in uv[g.faces] * R:
            x0, x1 = int(max(0, np.floor(min(a[0], b[0], c[0])))), int(min(R - 1, np.ceil(max(a[0], b[0], c[0]))))
            y0, y1 = int(max(0, np.floor(min(a[1], b[1], c[1])))), int(min(R - 1, np.ceil(max(a[1], b[1], c[1]))))
            if x1 < x0 or y1 < y0:
                continue
            d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1])
            if abs(d) < 1e-12:
                continue
            xs, ys = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            l1 = ((b[1] - c[1]) * (xs - c[0]) + (c[0] - b[0]) * (ys - c[1])) / d
            l2 = ((c[1] - a[1]) * (xs - c[0]) + (a[0] - c[0]) * (ys - c[1])) / d
            # 共用的邊上剛好落在像素中心的不算重疊：嚴格在三角形裡面
            ok = (l1 > 1e-6) & (l2 > 1e-6) & (l1 + l2 < 1 - 1e-6)
            cnt[y0:y1 + 1, x0:x1 + 1] += ok
        cov += int((cnt > 0).sum())
        over += int((cnt > 1).sum())
    return {'out': round(out / max(1, n), 5), 'overlap': round(over / max(1, cov), 5), 'cover': round(min(1.0, area), 4)}


t0 = time.time()
# 原模型用 decprep.py 由 Blender 轉的 OBJ（trimesh 讀量化的 GLB 會錯）
src = load(f'{O}/orig.obj')
diag = float(np.linalg.norm(src.bounds[1] - src.bounds[0]))
po, _ = trimesh.sample.sample_surface(src, 200000, seed=1)
to = cKDTree(po)
res = {'orig': {'tris': int(len(src.faces)), 'bytes': os.path.getsize(f'{D}/in/mesh.glb'),
                'views': [f'dec/orig_color_{v}.png' for v in 'fqsb'], 'clay': [f'dec/orig_clay_{v}.png' for v in 'fqsb']},
       'levels': []}
for n in L['targets']:
    k = f'l{n}'
    st = json.load(open(f'{O}/{k}.json')) if os.path.exists(f'{O}/{k}.json') else None
    if not st or not os.path.exists(f'{O}/{k}.glb'):
        res['levels'].append({'n': n, 'error': '減面或烘焙失敗'})
        continue
    r = {'n': n, 'glb': f'dec/{k}.glb', 'col': f'dec/{k}_col.png', 'nrm': f'dec/{k}_nrm.png' if st.get('nrm') else '',
         'views': [f'dec/{k}_color_{v}.png' for v in 'fqsb'], 'clay': [f'dec/{k}_clay_{v}.png' for v in 'fqsb']}
    r.update(st)
    # 原本的面數就比目標少：沒有減，只是重新展 UV、重新烘焙
    r['nodec'] = st['tris'] >= res['orig']['tris'] * 0.98
    for md in ('color', 'clay'):
        s = [ssim(img(f'{O}/orig_{md}_{v}.png'), img(f'{O}/{k}_{md}_{v}.png'), channel_axis=2, data_range=1.0)
             for v in 'fqsb' if os.path.exists(f'{O}/{k}_{md}_{v}.png')]
        r['ss_' + md] = round(float(np.mean(s)), 4) if s else None
    m = load(f'{O}/{k}.glb')
    pl, _ = trimesh.sample.sample_surface(m, 200000, seed=2)
    d1, _ = cKDTree(pl).query(po)
    d2, _ = to.query(pl)
    r['cham'] = round(float((d1.mean() + d2.mean()) / 2 / diag * 100), 3)
    r['uv'] = uv_check(f'{O}/{k}.glb')
    # 檢查：UV 不能壞（不超出、不重疊、沒有沒烘到的像素）、外觀
    msgs = []
    u = r['uv']
    if not u:
        msgs.append('輸出沒有貼圖座標')
    else:
        if u['out'] > 0:
            msgs.append(f"UV 超出 0～1（{u['out'] * 100:.2f}% 的頂點）")
        if u['overlap'] > 0.005:
            msgs.append(f"UV 重疊 {u['overlap'] * 100:.2f}%")
    if r.get('miss', 0) > 0.002:
        msgs.append(f"沒烘到的像素 {r['miss'] * 100:.2f}%（已用鄰近的顏色補）")
    if r['ss_color'] is not None and r['ss_color'] < 0.9:
        msgs.append(f"外觀差異大（貼圖相似度 {r['ss_color']:.3f}）")
    r['check'] = {'ok': not msgs, 'msgs': msgs}
    res['levels'].append(r)
    print('LEVEL', n, json.dumps({x: r[x] for x in ('tris', 'ss_color', 'ss_clay', 'cham', 'uv', 'miss')}), flush=True)
res['t'] = int(time.time())
res['sec'] = round(time.time() - t0, 1)
res['targets'] = L['targets']
res['tex'] = L['tex']
res['nrm'] = L['nrm']
json.dump(res, open(f'{D}/result.json', 'w'), ensure_ascii=False)
