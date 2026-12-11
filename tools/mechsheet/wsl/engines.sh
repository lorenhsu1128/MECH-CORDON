#!/usr/bin/env bash
# 機甲設計圖：TRELLIS.2 以外的 3D 引擎（job.sh 的第 1 步；orient.json 的 engine）
#   engines.sh <引擎> <主圖 png> <sheet 資料夾> <輸出 GLB>
# 引擎裝在 ~/mechsheet/engines/<引擎>/（各自的 conda 環境 eng_<引擎>），包裝腳本 run.sh <去背 png> <輸出資料夾>
#   會在輸出資料夾留下 mesh.glb（run.sh 自己拿顯示卡鎖）；選用的 conv.txt 寫座標系（例如「up=y front=-z」，
#   沒有時 up＝y、正面看腳尖自動判斷）。輸出換成 TRELLIS.2 的座標系（norm.py），之後的步驟不用分引擎。
source "$(dirname "$0")/env.sh"
E=$1; IMG=$2; S=$3; OUT=$4
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"}"; }
R=$MS_HOME/engines/$E
[ -x "$R/run.sh" ] || [ -f "$R/run.sh" ] || { say error "沒有安裝 3D 引擎 $E"; exit 2; }
W=$S/engine_$E; mkdir -p "$W"

# 去背（和 TRELLIS.2 一樣用 RMBG-2.0）
say trellis "3D 形狀（$E）：去背"
if [ ! -f "$S/main_rgba.png" ]; then
  ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 flock /tmp/msgpu.lock "$CONDA/envs/trellis2/bin/python" "$HERE/rmbg.py" "$IMG" "$S/main_rgba.png" ) \
    || { say error "去背失敗"; exit 1; }
fi

say trellis "3D 形狀（$E）"
# Hunyuan3D 的貼圖用 8 個視角時顯示卡記憶體貼近 32 GB（實測會失敗）：預設 6 個
export H21_VIEWS=${H21_VIEWS:-6}
bash "$R/run.sh" "$S/main_rgba.png" "$W" || { say error "3D 引擎 $E 失敗"; exit 1; }
M=$W/mesh.glb; [ -f "$M" ] || M=$(ls "$W"/*.glb 2> /dev/null | head -1)
[ -f "$M" ] || { say error "3D 引擎 $E 沒有輸出 GLB"; exit 1; }
CONV=$(cat "$R/conv.txt" 2> /dev/null)
"$CONDA/envs/mva/bin/python" "$HERE/norm.py" "$M" "$OUT" $CONV || { say error "換座標系失敗"; exit 1; }
