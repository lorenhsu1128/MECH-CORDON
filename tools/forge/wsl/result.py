# 模型工坊：一個引擎跑完後整理 <引擎>/result.json（比較台的網頁讀）：各版本（原貼圖、MV-Adapter、投影）的 GLB、四視圖、設定表、指標
# 用法：python3 result.py <引擎資料夾> <引擎> <秒數> <顯示卡高峰 MB> <結束碼>
import json, os, sys
O, E, sec, peak, rc = sys.argv[1], sys.argv[2], float(sys.argv[3]), int(sys.argv[4] or 0), int(sys.argv[5] or 0)
S = os.path.join(O, 'sheet')
m = {}
try:
    m = json.load(open(os.path.join(O, 'metrics.json')))
except Exception:
    pass
times = {}
try:
    for l in open(os.path.join(S, 'time.jsonl')):
        if l.strip():
            r = json.loads(l)
            times[r['stage']] = r['sec']
except Exception:
    pass
pj = {}
try:
    pj = json.load(open(os.path.join(S, 'proj.json')))
except Exception:
    pass
NAMES = {'trellis': '自帶貼圖', 'mva': 'MV-Adapter', 'proj': '投影版'}
GLB = {'trellis': 'trellis.glb', 'mva': 'mva.glb', 'proj': 'proj.glb'}
vs = []
for v in ('trellis', 'mva', 'proj'):
    if not os.path.exists(os.path.join(S, GLB[v])):
        continue
    views = [f'{E}/sheet/views_{v}/{k}.png' for k in ('front', 'right', 'back', 'left') if os.path.exists(os.path.join(S, f'views_{v}', f'{k}.png'))]
    sh = f'{E}/sheet/sheet_{v}.png' if os.path.exists(os.path.join(S, f'sheet_{v}.png')) else ''
    vs.append({'v': v, 'name': NAMES[v], 'glb': f'{E}/sheet/{GLB[v]}', 'views': views, 'sheet': sh, 'm': m.get(v)})
out = {'engine': E, 'sec': round(sec), 'peak_gb': round(peak / 1024, 1), 'rc': rc, 'times': times, 'variants': vs,
       'proj_skip': pj.get('reason') if pj.get('skipped') else ''}
json.dump(out, open(os.path.join(O, 'result.json'), 'w'), ensure_ascii=False)
print('RESULT', E, len(vs), 'variants')
