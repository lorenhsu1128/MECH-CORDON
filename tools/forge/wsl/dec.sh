#!/usr/bin/env bash
# 模型工坊「減面」：in/mesh.glb → 每個目標面數一級（dec/l<n>.glb）＋四方位的比較圖＋檢查 → result.json
#   req.json：{ targets: [三角形數…], tex: 貼圖邊長, nrm: 法線貼圖 }
#   每一級：只看形狀減面（decmesh.py）→ 重新展 UV、從原網格烘焙顏色＋法線（decbake.py）→ 算繪（decrender.py）
#   最後 decmetrics.py 比外觀、形狀，檢查 UV（不超出、不重疊、沒有沒烘到的像素）
set -o pipefail
source "$(dirname "$0")/env.sh"
D=$1
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"$3}"; }
PY=$CONDA/envs/mva/bin/python
O=$D/dec
rm -rf "$O"; mkdir -p "$O"
[ -s "$D/in/mesh.glb" ] || { say error "沒有輸入的 GLB"; exit 1; }
$PY - "$D" <<'PY' || { say error "請求不對"; exit 1; }
import json, sys
D = sys.argv[1]
R = json.load(open(f'{D}/req.json'))
t = sorted({max(100, min(500000, int(x))) for x in R.get('targets') or [20000]}, reverse=True)[:6]
json.dump({'targets': t, 'tex': int(R.get('tex') or 2048), 'nrm': bool(R.get('nrm', True))}, open(f'{D}/dec/levels.json', 'w'))
PY
read -r TG TEX NRM < <($PY -c "import json;L=json.load(open('$O/levels.json'));print(','.join(map(str,L['targets'])),L['tex'],int(L['nrm']))")
IFS=, read -ra T <<< "$TG"
N=${#T[@]}
say dec "原模型的比較圖" ",\"i\":0,\"n\":$N"
"$BLENDER" -b -P "$FG/decprep.py" -- "$D/in/mesh.glb" "$O/orig.obj" > "$O/orig.prep.log" 2>&1 && [ -s "$O/orig.obj" ] \
  || { say error "原模型讀不進 Blender（dec/orig.prep.log）"; exit 1; }
"$BLENDER" -b -P "$FG/decrender.py" -- "$D/in/mesh.glb" "$O/orig" "$O/frame.json" 384 > "$O/orig.render.log" 2>&1 \
  || { say error "原模型讀不進 Blender（dec/orig.render.log）"; exit 1; }
i=0
for n in "${T[@]}"; do
  i=$((i + 1))
  say dec "減到 $n 面（$i／$N）" ",\"i\":$i,\"n\":$N"
  $PY "$FG/decmesh.py" "$O/orig.obj" "$O/l$n.obj" "$n" "$TEX" > "$O/l$n.log" 2>&1 || { echo "減面失敗 $n" >&2; continue; }
  "$BLENDER" -b -P "$FG/decbake.py" -- "$D/in/mesh.glb" "$O/l$n.obj" "$O/l$n" "$TEX" "$NRM" >> "$O/l$n.log" 2>&1 \
    || { echo "烘焙失敗 $n（dec/l$n.log）" >&2; continue; }
  "$BLENDER" -b -P "$FG/decrender.py" -- "$O/l$n.glb" "$O/l$n" "$O/frame.json" 384 >> "$O/l$n.log" 2>&1
  rm -f "$O/l$n.obj"
done
ls "$O"/l*.glb > /dev/null 2>&1 || { say error "每一級的減面都失敗（dec/l*.log）"; exit 1; }
say dec "比較外觀、檢查 UV" ",\"i\":$N,\"n\":$N"
$PY "$FG/decmetrics.py" "$D" > "$O/metrics.log" 2>&1 || { say error "檢查失敗（dec/metrics.log）"; exit 1; }
cat "$O/metrics.log"
rm -f "$O/orig.obj"
say done "減面完成"
