#!/usr/bin/env bash
# 模型工坊：槽位素材化（M2）。選定的 GLB（pick.json，沒有時取比較台第一個成功的引擎）→ gameify.py（Blender）→ game/game.glb＋預覽
#   req.json 的 extra：{ slot, size: [x,y,z], budget, tint: keep|slots, ground, tex }
set -o pipefail
source "$(dirname "$0")/env.sh"
D=$1
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"}"; }
mkdir -p "$D/game"
"$CONDA/envs/mva/bin/python" - "$D" <<'PY' || { say error "找不到可以用的模型"; exit 1; }
import json, os, sys
D = sys.argv[1]
R = json.load(open(f'{D}/req.json'))
x = R.get('extra') or {}
pick = None
if os.path.exists(f'{D}/pick.json'):
    pick = json.load(open(f'{D}/pick.json'))
glb = yaw = None
for e in ([pick['engine']] if pick else R.get('engines', [])):
    try:
        r = json.load(open(f'{D}/{e}/result.json'))
    except Exception:
        continue
    vs = r.get('variants') or []
    v = next((v for v in vs if pick and v['v'] == pick['v']), None) or (vs[-1] if vs else None)
    if v:
        pick = {'engine': e, 'v': v['v']}
        glb = f"{D}/{v['glb']}"
        try:
            o = json.load(open(f'{D}/{e}/sheet/orient.json'))
            yaw = o.get('auto', 0) + o.get('user', 0)
        except Exception:
            yaw = 0
        break
if not glb:
    sys.exit(1)
cfg = {'size': x.get('size') or [1, 1, 1], 'budget': x.get('budget') or 2000, 'tint': x.get('tint') or 'keep',
       'ground': x.get('ground', True), 'tex': x.get('tex') or 1024, 'yaw': yaw}
json.dump(cfg, open(f'{D}/game/cfg.json', 'w'))
json.dump({'pick': pick, 'src': glb}, open(f'{D}/game/pick.json', 'w'))
PY
SRC=$("$CONDA/envs/mva/bin/python" -c "import json;print(json.load(open('$D/game/pick.json'))['src'])")
say game "減面（保留貼圖）"
B=$("$CONDA/envs/mva/bin/python" -c "import json;print(json.load(open('$D/game/cfg.json'))['budget'])")
"$CONDA/envs/mva/bin/python" "$FG/decimate.py" "$SRC" "$D/game/dec.glb" "$B" > "$D/game/dec.log" 2>&1 || { say error "減面失敗（game/dec.log）"; exit 1; }
SRC=$D/game/dec.glb
say game "縮放、貼圖縮小"
"$BLENDER" -b -P "$FG/gameify.py" -- "$SRC" "$D/game/game.glb" "$D/game/cfg.json" "$D/game/preview.png" > "$D/game/blender.log" 2>&1
grep '^GAME ' "$D/game/blender.log" | tail -1 | sed 's/^GAME //' > "$D/game/info.json"
[ -s "$D/game/info.json" ] || { say error "Blender 失敗（game/blender.log）"; exit 1; }
"$CONDA/envs/mva/bin/python" - "$D" <<'PY'
import json, os, sys, time
D = sys.argv[1]
c = json.load(open(f'{D}/game/cfg.json')); i = json.load(open(f'{D}/game/info.json')); p = json.load(open(f'{D}/game/pick.json'))
R = json.load(open(f'{D}/req.json')); x = R.get('extra') or {}
msgs = []
if i['tris'] > c['budget']:
    msgs.append(f"三角形 {i['tris']} 超過預算 {c['budget']}")
for a, b, n in zip(i['size'], c['size'], 'xyz'):
    if abs(a - b) > max(0.02 * b, 0.005):
        msgs.append(f'{n} 方向 {a:.3f} m，目標 {b:.3f} m')
if i.get('uniform'):
    msgs.insert(0, '形狀的比例和槽位的外框差很多（例如細的天線在減面時消失），改成等比例縮放，沒有硬拉')
names = {'keep': '保留貼圖', 'slots': 'main／sub／joint／acc'}
res = {'pick': p['pick'], 'glb': 'game/game.glb', 'preview': 'game/preview.png' if os.path.exists(f'{D}/game/preview.png') else '',
       'redraw': 'in/redraw.png' if os.path.exists(f'{D}/in/redraw.png') else '', 'tris': i['tris'], 'tris0': i['tris0'],
       'size': i['size'], 'tex': '×'.join(map(str, i['tex'])) + ' WebP' if i.get('tex') else '沒有貼圖',
       'mats': names.get(c['tint'], c['tint']), 'slots': i.get('slots'), 'slot': x.get('slot', ''),
       'bytes': os.path.getsize(f'{D}/game/game.glb'), 't': int(time.time()), 'check': {'ok': not msgs, 'msgs': msgs}}
json.dump(res, open(f'{D}/result.json', 'w'), ensure_ascii=False)
PY
say done "遊戲化完成"
