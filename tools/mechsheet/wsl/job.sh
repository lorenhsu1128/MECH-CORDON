#!/usr/bin/env bash
# 機甲設計圖的工作（server-mechsheet.js 以 wsl.exe 執行；進度是 stdout 上以「@@ 」開頭的 JSON 行）
#   job.sh cands <設計資料夾>   主圖候選（ComfyUI 要已經在跑：伺服器另外開著 comfy.sh）
#   job.sh sheet <設計資料夾>   流程 B：主圖 → TRELLIS.2 → 算繪（原貼圖版）→ MV-Adapter 上貼圖 → 算繪（MV-Adapter 版）
#                               已經有的檔案略過（中途停止後可以接著跑；伺服器要重跑時先清掉 sheet/）
set -o pipefail
source "$(dirname "$0")/env.sh"
type=$1; D=$2
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"$3}"; }
[ -d "$D" ] || { say error "找不到設計資料夾"; exit 2; }
source "$CONDA/etc/profile.d/conda.sh"

if [ "$type" = cands ]; then
  conda activate mechsheet
  python "$HERE/cands.py" "$D" || { say error "產生候選失敗"; exit 1; }
  exit 0
fi

[ "$type" = sheet ] || { say error "不認得的工作 $type"; exit 2; }
S=$D/sheet; mkdir -p "$S"
[ -f "$D/main.png" ] || { say error "還沒有主圖"; exit 2; }
# ComfyUI 佔著顯示卡記憶體：伺服器已經關掉，這裡再確認一次
pkill -f "main.py --listen 127.0.0.1 --port $COMFY_PORT" && sleep 3
now() { date +%s.%N; }
tlog() { echo "{\"stage\":\"$1\",\"sec\":$(awk "BEGIN{printf \"%.1f\", $(now)-$2}")}" >> "$S/time.jsonl"; }
render() { # GLB 資料夾 → 四視圖
  local t0=$(now)
  "$BLENDER" -b -P "$HERE/render4.py" -- "$1" "$2" 1024 "$S/orient.json" >> "$S/blender.log" 2>&1
  [ -f "$2/left.png" ] || { say error "Blender 算繪失敗（見 sheet/blender.log）"; return 1; }
  tlog "$3" $t0
}
sheet() { conda activate mechsheet; python "$HERE/sheet.py" "$1" "$D/main.png" "$2" "$D/meta.json" "$3" > /dev/null; }

# 1. TRELLIS.2
if [ ! -f "$S/trellis.glb" ]; then
  t0=$(now)
  ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 "$CONDA/envs/trellis2/bin/python" "$HERE/trellis.py" "$D/main.png" "$S/main_rgba.png" "$S/trellis.tmp.glb" ) \
    || { say error "TRELLIS.2 失敗"; exit 1; }
  mv "$S/trellis.tmp.glb" "$S/trellis.glb"; tlog trellis $t0
fi
# 2. 原貼圖版的四視圖
if [ ! -f "$S/sheet_trellis.png" ]; then
  say render_trellis "算繪四視圖（TRELLIS 原貼圖）"
  render "$S/trellis.glb" "$S/views_trellis" render_trellis || exit 1
  sheet "$S/views_trellis" "$S/sheet_trellis.png" "TRELLIS" || { say error "合成設定表失敗"; exit 1; }
fi
# 3. MV-Adapter 依幾何重新上貼圖
if [ ! -f "$S/mva.glb" ]; then
  t0=$(now)
  conda deactivate 2> /dev/null
  PATH=$CONDA/envs/mva/bin:$CUDA_HOME/bin:$PATH "$CONDA/envs/mva/bin/python" "$HERE/tex.py" "$S/trellis.glb" "$S/main_rgba.png" "$S/mva.tmp.glb" "$S/mva_views6.png" \
    || { say error "MV-Adapter 上貼圖失敗（原貼圖版已經完成）"; exit 3; }
  mv "$S/mva.tmp.glb" "$S/mva.glb"; tlog mva $t0
fi
# 4. MV-Adapter 版的四視圖
if [ ! -f "$S/sheet_mva.png" ]; then
  say render_mva "算繪四視圖（MV-Adapter 貼圖）"
  render "$S/mva.glb" "$S/views_mva" render_mva || exit 1
  sheet "$S/views_mva" "$S/sheet_mva.png" "MV-Adapter" || { say error "合成設定表失敗"; exit 1; }
fi
say done "四面圖完成"
