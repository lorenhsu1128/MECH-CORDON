#!/usr/bin/env bash
# 模型工坊的工作（server-forge.js 以 wsl.exe 執行；進度是 stdout 上以「@@ 」開頭的 JSON 行）
#   job.sh img <資料夾>     圖文生圖（req.json 的 mode：t2i／noob／edit／angle／inpaint／rmbg／up／tile；ComfyUI 要已經在跑）
#   job.sh bench <資料夾>   引擎比較台：in.png × req.json 的 engines → <引擎>/mesh.glb、norm.glb、四面圖、指標
#   job.sh shell <資料夾>   機甲整台 → 外殼：比較台＋選分數最好的（或 pick.json）→ 外殼的來源（Tripo 輸出的樣子）＋cfg.mjs 的草稿（shell.py）
#   job.sh shellmk／gamemk <資料夾>：換了選定的引擎後只重做整理
#   job.sh game <資料夾>    槽位素材化：比較台＋選定的 GLB → 縮放到外框、減面、貼圖縮小 → game.glb（game.sh）
#   job.sh dec <資料夾>     減面：in/mesh.glb → 多個目標面數，重新展 UV＋從原網格烘焙顏色與法線（dec.sh）
#   job.sh retex <資料夾>   現成網格重新上貼圖：in/mesh.glb＋參考圖 in/i0.png → <引擎>/sheet/（MV-Adapter：原網格、MV-Adapter 版、投影版；Hunyuan3D-Paint：重新上的 PBR 貼圖）
set -o pipefail
source "$(dirname "$0")/env.sh"
op=$1; D=$2
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"}"; }
[ -d "$D" ] || { say error "找不到資料夾"; exit 2; }
source "$CONDA/etc/profile.d/conda.sh"
case "$op" in
  img)
    conda activate mechsheet
    python "$FG/img.py" "$D" || { say error "產圖失敗"; exit 1; } ;;
  bench | retex)
    bash "$FG/bench.sh" "$op" "$D" ;;
  shell)
    bash "$FG/bench.sh" "$op" "$D" ;;
  game)
    bash "$FG/redraw.sh" "$D" || exit 1
    bash "$FG/bench.sh" "$op" "$D" ;;
  shellmk)
    "$CONDA/envs/mva/bin/python" "$FG/shell.py" "$D" || { say error "外殼的整理失敗"; exit 1; } ;;
  dec)
    bash "$FG/dec.sh" "$D" ;;
  gamemk)
    bash "$FG/game.sh" "$D" ;;
  *) say error "不認得的工作 $op"; exit 2 ;;
esac
