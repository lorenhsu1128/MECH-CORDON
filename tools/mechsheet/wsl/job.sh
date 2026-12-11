#!/usr/bin/env bash
# 機甲設計圖的工作（server-mechsheet.js 以 wsl.exe 執行；進度是 stdout 上以「@@ 」開頭的 JSON 行）
#   job.sh cands <設計資料夾>   主圖候選（ComfyUI 要已經在跑：伺服器另外開著 comfy.sh）
#   job.sh sheet <設計資料夾>   四面圖：
#     0. 2D 四面圖（sheet/orient.json 的 v2d＝1，動漫人物）：Qwen-Image-Edit＋換視角 LoRA 直接畫右、背、左（views2d.py）
#     1. 3D 形狀（orient.json 的 engine：trellis2＝TRELLIS.2（預設）；其他＝~/mechsheet/engines/<引擎>/run.sh，見 engines.sh）
#        → 算繪（原貼圖版；不論引擎，檔名一律 trellis.glb／sheet_trellis.png）
#     2. MV-Adapter 依形狀重新上貼圖 → 算繪（MV-Adapter 版）
#     3. 投影貼圖（proj.py：正面＝主圖、背面與左右＝2D 四面圖，其他用 MV-Adapter 補並對齊主圖的顏色）→ 算繪（投影版）
#   已經有的檔案略過（中途停止後可以接著跑；伺服器要重跑時先清掉 sheet/）。用到顯示卡的步驟都拿 /tmp/msgpu.lock（和評測、其他工具輪流）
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
now() { date +%s.%N; }
gpu() { flock /tmp/msgpu.lock "$@"; }
tlog() { echo "{\"stage\":\"$1\",\"sec\":$(awk "BEGIN{printf \"%.1f\", $(now)-$2}")}" >> "$S/time.jsonl"; }
oj() { python3 -c "import json,sys;print(json.load(open(sys.argv[1])).get(sys.argv[2]) or '')" "$S/orient.json" "$1" 2> /dev/null; }
ENGINE=$(oj engine); ENGINE=${ENGINE:-trellis2}
V2D=$(oj v2d)
# TRELLIS.2 多視角（trellis2mv）吃主圖＋2D 四面圖，所以一定要先畫 2D 四面圖
[ "$ENGINE" = trellis2mv ] && V2D=1

# 已經有 2D 四面圖（模型工坊從機甲設計圖帶過來）：只合成設定表，不重畫
if [ "$V2D" = 1 ] && [ ! -f "$S/sheet_2d.png" ] && [ -f "$S/views_2d/back_rgba.png" ] && [ -f "$S/views_2d/front.png" ]; then
  conda activate mechsheet
  python "$HERE/sheet.py" "$S/views_2d" "$D/main.png" "$S/sheet_2d.png" "$D/meta.json" "2D" > /dev/null || { say error "合成設定表失敗"; exit 1; }
  conda deactivate
fi
# 0. 2D 四面圖（要 ComfyUI：自己開一個，做完關掉）
if [ "$V2D" = 1 ] && [ ! -f "$S/sheet_2d.png" ]; then
  t0=$(now)
  say views2d "2D 四面圖：啟動 ComfyUI"
  exec 8> /tmp/msgpu.lock; flock 8
  if [ "$(comfy_who)" != wsl ]; then
    ( cd "$MS_HOME/ComfyUI" && "$CONDA/envs/mechsheet/bin/python" main.py --listen 127.0.0.1 --port $COMFY_PORT --disable-auto-launch         > "$S/comfy.log" 2>&1 8>&- & )
  fi
  conda activate mechsheet
  python "$HERE/views2d.py" "$S"; rc=$?
  conda deactivate
  pkill -f "main.py --listen 127.0.0.1 --port $COMFY_PORT"; sleep 3
  flock -u 8; exec 8>&-
  [ $rc = 0 ] || { say error "2D 四面圖失敗"; exit 1; }
  # 去背後放回白底：清掉換視角畫出來的地面、陰影、雜點（失敗時照用原本的圖）
  say views2d "2D 四面圖：去背"
  V=$S/views_2d
  # 先留一份去背的 RGBA（*_rgba.png，給 TRELLIS.2 多視角當輸入），再放回白底
  ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 gpu "$CONDA/envs/trellis2/bin/python" "$HERE/rmbg.py" \
      "$V/right.png" "$V/right_rgba.png" "$V/back.png" "$V/back_rgba.png" "$V/left.png" "$V/left_rgba.png" ) > /dev/null 2>&1 \
    || echo "2D 四面圖的去背（RGBA）失敗"
  ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 gpu "$CONDA/envs/trellis2/bin/python" "$HERE/rmbg.py" --white       "$V/right.png" "$V/right.png" "$V/back.png" "$V/back.png" "$V/left.png" "$V/left.png" ) > /dev/null 2>&1     || echo "2D 四面圖的去背失敗，用原本的圖"
  conda activate mechsheet
  python "$HERE/sheet.py" "$S/views_2d" "$D/main.png" "$S/sheet_2d.png" "$D/meta.json" "2D" > /dev/null || { say error "合成設定表失敗"; exit 1; }
  conda deactivate
  tlog views2d $t0
fi
# ComfyUI 佔著顯示卡記憶體：伺服器已經關掉，這裡再確認一次
pkill -f "main.py --listen 127.0.0.1 --port $COMFY_PORT" && sleep 3
render() { # GLB 資料夾 → 四視圖
  local t0=$(now)
  gpu "$BLENDER" -b -P "$HERE/render4.py" -- "$1" "$2" 1024 "$S/orient.json" >> "$S/blender.log" 2>&1
  [ -f "$2/left.png" ] || { say error "Blender 算繪失敗（見 sheet/blender.log）"; return 1; }
  tlog "$3" $t0
}
sheet() { conda activate mechsheet; python "$HERE/sheet.py" "$1" "$D/main.png" "$2" "$D/meta.json" "$3" > /dev/null; }

# 1. 3D 形狀（TRELLIS.2 或 orient.json 的 engine；其他引擎由 engines.sh 換成 TRELLIS.2 的座標系，檔名照舊 trellis.glb）
if [ ! -f "$S/trellis.glb" ]; then
  t0=$(now)
  V=$S/views_2d
  if [ "$ENGINE" = trellis2mv ] && [ -f "$V/right_rgba.png" ] && [ -f "$V/back_rgba.png" ] && [ -f "$V/left_rgba.png" ]; then
    # 多視角：取樣的每一步輪流用主圖與 2D 的右、背、左當條件（trellis_mv.py）；主圖要先去背
    if [ ! -f "$S/main_rgba.png" ]; then
      ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 gpu "$CONDA/envs/trellis2/bin/python" "$HERE/rmbg.py" "$D/main.png" "$S/main_rgba.png" ) \
        || { say error "去背失敗"; exit 1; }
    fi
    ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 gpu "$CONDA/envs/trellis2/bin/python" "$HERE/trellis_mv.py" "$S/trellis.tmp.glb" \
        "$S/main_rgba.png" "$V/right_rgba.png" "$V/back_rgba.png" "$V/left_rgba.png" ) \
      || { say error "TRELLIS.2 多視角失敗"; exit 1; }
  elif [ "$ENGINE" = trellis2 ] || [ "$ENGINE" = trellis2mv ]; then
    ( cd "$TRELLIS_DIR" && HF_HUB_OFFLINE=1 "$CONDA/envs/trellis2/bin/python" "$HERE/trellis.py" "$D/main.png" "$S/main_rgba.png" "$S/trellis.tmp.glb" ) \
      || { say error "TRELLIS.2 失敗"; exit 1; }
  else
    bash "$HERE/engines.sh" "$ENGINE" "$D/main.png" "$S" "$S/trellis.tmp.glb" || exit 1
  fi
  mv "$S/trellis.tmp.glb" "$S/trellis.glb"; tlog trellis $t0
fi
# 2. 原貼圖版的四視圖
if [ ! -f "$S/sheet_trellis.png" ]; then
  say render_trellis "算繪四視圖（TRELLIS 原貼圖）"
  render "$S/trellis.glb" "$S/views_trellis" render_trellis || exit 1
  sheet "$S/views_trellis" "$S/sheet_trellis.png" "TRELLIS" || { say error "合成設定表失敗"; exit 1; }
fi
# 只要形狀（模型工坊的比較台不要貼圖的版本時：MS_SHAPE_ONLY=1）
[ "$MS_SHAPE_ONLY" = 1 ] && { say done "形狀完成"; exit 0; }
# 沒有 UV 的形狀（Hunyuan3D 等只出形狀的引擎）先展 UV，MV-Adapter 與投影貼圖才烘焙得了
"$CONDA/envs/mva/bin/python" "$HERE/uvfix.py" "$S/trellis.glb" > /dev/null || { say error "展 UV 失敗"; exit 3; }
# 3. MV-Adapter 依幾何重新上貼圖
if [ ! -f "$S/mva.glb" ]; then
  t0=$(now)
  conda deactivate 2> /dev/null
  PATH=$CONDA/envs/mva/bin:$CUDA_HOME/bin:$PATH gpu "$CONDA/envs/mva/bin/python" "$HERE/tex.py" "$S/trellis.glb" "$S/main_rgba.png" "$S/mva.tmp.glb" "$S/mva_views6.png" \
    || { say error "MV-Adapter 上貼圖失敗（原貼圖版已經完成）"; exit 3; }
  mv "$S/mva.tmp.glb" "$S/mva.glb"; tlog mva $t0
fi
# 4. MV-Adapter 版的四視圖
if [ ! -f "$S/sheet_mva.png" ]; then
  say render_mva "算繪四視圖（MV-Adapter 貼圖）"
  render "$S/mva.glb" "$S/views_mva" render_mva || exit 1
  sheet "$S/views_mva" "$S/sheet_mva.png" "MV-Adapter" || { say error "合成設定表失敗"; exit 1; }
fi
# 5. 投影貼圖（主圖與 2D 四面圖投影到形狀上）：只有正面的主圖（機甲、機獸、動漫人物）；3/4 斜角的主圖（載具、武器）投影不上去
[ "$(oj mode)" = front ] || { say done "四面圖完成"; exit 0; }
[ -f "$S/proj.json" ] && grep -q '"skipped": true' "$S/proj.json" && { say done "四面圖完成（投影版略過）"; exit 0; }
if [ ! -f "$S/proj.glb" ]; then
  t0=$(now)
  conda deactivate 2> /dev/null
  PATH=$CONDA/envs/mva/bin:$CUDA_HOME/bin:$PATH gpu "$CONDA/envs/mva/bin/python" "$HERE/proj.py" "$S/trellis.glb" "$S" "$S/proj.tmp.glb"; rc=$?
  # 5＝略過（主圖和 3D 形狀對不上；proj.json 記原因）：其他版本照樣完成
  [ $rc = 5 ] && { say done "四面圖完成（投影版略過）"; exit 0; }
  [ $rc = 0 ] || { say error "投影貼圖失敗（其他版本已經完成）"; exit 3; }
  mv "$S/proj.tmp.glb" "$S/proj.glb"; tlog proj $t0
fi
if [ ! -f "$S/sheet_proj.png" ]; then
  say render_proj "算繪四視圖（投影版）"
  render "$S/proj.glb" "$S/views_proj" render_proj || exit 1
  sheet "$S/views_proj" "$S/sheet_proj.png" "投影" || { say error "合成設定表失敗"; exit 1; }
fi
say done "四面圖完成"
