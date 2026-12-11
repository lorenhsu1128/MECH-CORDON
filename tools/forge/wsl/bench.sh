#!/usr/bin/env bash
# 模型工坊：引擎比較台（job.sh bench／shell／game 的 3D 部分）。
#   bench.sh <op> <資料夾>：in/i0.png × req.json 的 engines，每個引擎在 <資料夾>/<引擎>/ 跑一次機甲設計圖的流程
#   （tools/mechsheet/wsl/job.sh sheet：形狀 → 原貼圖版的四視圖 → MV-Adapter → 投影版；req.proj＝false 時只做形狀，MS_SHAPE_ONLY）
#   之後 metrics.py 量各版本的正面算繪 vs 主圖（只有正面的主圖），寫 <引擎>/result.json；status.json 記進度與結果。
#   op＝shell：之後 shell.py 整理成外殼的來源；op＝game：之後 game.sh 遊戲化（縮放、減面）
source "$(dirname "$0")/env.sh"
op=$1; D=$(readlink -f "$2")
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"$3}"; }
rq() { python3 -c "import json,sys;v=json.load(open(sys.argv[1])).get(sys.argv[2]);print('' if v is None else (' '.join(v) if isinstance(v,list) else v))" "$D/req.json" "$1"; }
ENGS=$(rq engines); MODE=$(rq mode); MODE=${MODE:-front}; UNLIT=$(rq unlit); PROJ=$(rq proj); KIND=$(rq kind)
H21=$(rq h21views)
IN=$D/in/i0.png
[ -f "$IN" ] || { say error "沒有輸入圖"; exit 2; }
pkill -f "main.py --listen 127.0.0.1 --port $COMFY_PORT" && sleep 3
# 重新上貼圖（op＝retex）：上傳的網格換成 TRELLIS.2 的座標系（Y 朝上、+Z 正面、最長邊 1）、參考圖去背，每個引擎沿用這個形狀
if [ "$op" = retex ]; then
  [ -f "$D/in/mesh.glb" ] || { say error "沒有網格（GLB）"; exit 2; }
  if [ ! -f "$D/in/norm.glb" ]; then
    "$CONDA/envs/mva/bin/python" "$MSW/norm.py" "$D/in/mesh.glb" "$D/in/norm.glb" up=y front=+z > /dev/null || { say error "網格讀不進來"; exit 1; }
  fi
  if [ ! -f "$D/in/ref_rgba.png" ]; then
    ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 flock /tmp/msgpu.lock "$CONDA/envs/trellis2/bin/python" "$MSW/rmbg.py" "$IN" "$D/in/ref_rgba.png" ) > /dev/null 2>&1 \
      || { say error "參考圖去背失敗"; exit 1; }
  fi
fi
n=$(echo $ENGS | wc -w); i=0; fails=0
for E in $ENGS; do
  i=$((i + 1)); O=$D/$E
  mkdir -p "$O/sheet"
  # 已經完成的略過（重新執行時伺服器先清掉）
  if [ -f "$O/result.json" ]; then continue; fi
  cp -n "$IN" "$O/main.png"
  echo "{\"name\": \"$E\"}" > "$O/meta.json"
  # 2D 四面圖（多視角引擎 trellis2mv 會畫）：機甲關掉膚色的臉朝向檢查、側面同時參考背面
  FACE=1; RB=0; [ "$KIND" = mech ] && FACE=0 && RB=1
  [ -f "$O/sheet/orient.json" ] || echo "{\"mode\":\"$MODE\",\"user\":0,\"pitch\":0,\"tex\":\"\",\"v2d\":0,\"unlit\":\"$UNLIT\",\"engine\":\"$E\",\"face\":$FACE,\"refback\":$RB}" > "$O/sheet/orient.json"
  # 來源是機甲設計圖、已經有 2D 四面圖（伺服器帶進 in/views_2d）：直接用，不重畫
  if [ "$E" = trellis2mv ] && [ -d "$D/in/views_2d" ] && [ ! -d "$O/sheet/views_2d" ]; then
    cp -r "$D/in/views_2d" "$O/sheet/views_2d"
  fi
  echo "{\"state\":\"running\",\"start\":$(date +%s)}" > "$O/status.json"
  say "eng" "$E（$i／$n）" ",\"i\":$i,\"n\":$n"
  # 顯示卡記憶體的高峰：背景每秒取樣
  ( peak=0; while sleep 1; do v=$(nvidia-smi --query-gpu=memory.used --format=csv,noheader,nounits 2> /dev/null | head -1); [ -n "$v" ] && [ "$v" -gt "$peak" ] && peak=$v && echo $peak > "$O/peak.txt"; done ) &
  SP=$!
  t0=$(date +%s.%N)
  if [ "$op" = retex ]; then
    cp -n "$D/in/ref_rgba.png" "$O/sheet/main_rgba.png"
    if [ "$E" = hunyuan21 ]; then
      # Hunyuan3D-Paint 2.1 只跑貼圖（STAGE=paint 沿用 shape.glb），結果換回 TRELLIS.2 的座標系當「原貼圖版」
      W=$O/h21; mkdir -p "$W"; cp "$D/in/norm.glb" "$W/shape.glb"; echo '{"peak_vram_gb": 0}' > "$W/stage_shape.json"; echo "0 0" > "$W/wall_shape.txt"
      [ -f "$O/sheet/trellis.glb" ] || { STAGE=paint H21_VIEWS=${H21:-6} bash "$MS_HOME/engines/hunyuan21/run.sh" "$O/sheet/main_rgba.png" "$W" > "$O/h21.log" 2>&1 \
        && "$CONDA/envs/mva/bin/python" "$MSW/norm.py" "$W/mesh.glb" "$O/sheet/trellis.glb" up=y front=+z > /dev/null; }
      PROJ=0
    else
      # MV-Adapter：上傳的網格（含它原本的貼圖）就是「原貼圖版」，之後照機甲設計圖的流程做 MV-Adapter 與投影版
      cp -n "$D/in/norm.glb" "$O/sheet/trellis.glb"
      PROJ=1
    fi
  fi
  shapeOnly=1; [ "$PROJ" = True ] || [ "$PROJ" = true ] || [ "$PROJ" = 1 ] && shapeOnly=0
  MS_SHAPE_ONLY=$shapeOnly H21_VIEWS=${H21:-6} bash "$MSW/job.sh" sheet "$O" 2>&1 | while IFS= read -r l; do
    case "$l" in "@@ "*) m=$(echo "${l#@@ }" | python3 -c "import json,sys;o=json.loads(sys.stdin.read());print(o.get('msg') or o.get('stage'))" 2> /dev/null); say "eng" "$E（$i／$n）：$m" ",\"i\":$i,\"n\":$n";; *) echo "$l" ;; esac
  done
  rc=${PIPESTATUS[0]}
  kill $SP 2> /dev/null; wait $SP 2> /dev/null
  sec=$(awk "BEGIN{printf \"%.0f\", $(date +%s.%N)-$t0}")
  peak=$(cat "$O/peak.txt" 2> /dev/null || echo 0)
  if [ ! -f "$O/sheet/trellis.glb" ]; then
    fails=$((fails + 1))
    echo "{\"state\":\"failed\",\"sec\":$sec,\"rc\":$rc}" > "$O/status.json"
    continue
  fi
  # 指標：正面的主圖才量（3/4 斜角的主圖和轉正後的正面不同角度）
  if [ "$MODE" = front ]; then
    say "eng" "$E（$i／$n）：量指標" ",\"i\":$i,\"n\":$n"
    args=()
    for v in trellis mva proj; do [ -f "$O/sheet/views_$v/front.png" ] && args+=("$v=$O/sheet/views_$v/front.png"); done
    HF_HUB_OFFLINE=1 flock /tmp/msgpu.lock "$CONDA/envs/mva/bin/python" "$FG/metrics.py" "$O/sheet/main_rgba.png" "$O/metrics.json" "${args[@]}" > "$O/metrics.log" 2>&1
  fi
  python3 "$FG/result.py" "$O" "$E" "$sec" "$peak" "$rc"
  echo "{\"state\":\"done\",\"sec\":$sec,\"peak\":$peak,\"rc\":$rc}" > "$O/status.json"
done
[ "$fails" = "$n" ] && { say error "全部的引擎都失敗"; exit 1; }
case "$op" in
  shell) "$CONDA/envs/mva/bin/python" "$FG/shell.py" "$D" || { say error "外殼的整理失敗"; exit 1; } ;;
  game) bash "$FG/game.sh" "$D" || exit 1 ;;
esac
say done "完成"
