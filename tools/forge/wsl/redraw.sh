#!/usr/bin/env bash
# 模型工坊：槽位素材的「先重畫草稿」（M2）：in/i0.png（模型庫送來的程式模型截圖）用 Qwen-Image-Edit 照 extra.redraw 的文字重畫，
# 結果存成 in/redraw.png、取代 in/i0.png 當 3D 的主圖（原本的改名 in/draft.png）。ComfyUI 自己開、做完關掉（3D 引擎要顯示卡記憶體）
source "$(dirname "$0")/env.sh"
D=$1
say() { echo "@@ {\"stage\":\"$1\",\"msg\":\"$2\"}"; }
P=$("$CONDA/envs/mva/bin/python" -c "import json;print((json.load(open('$D/req.json')).get('extra') or {}).get('redraw') or '')")
[ -n "$P" ] || exit 0
[ -f "$D/in/redraw.png" ] && exit 0
say redraw "重畫草稿：啟動 ComfyUI"
R=$D/redraw; rm -rf "$R"; mkdir -p "$R/in"; cp "$D/in/i0.png" "$R/in/i0.png"
"$CONDA/envs/mva/bin/python" - "$R" "$P" <<'PY'
import json, sys
json.dump({'mode': 'edit', 'prompt': sys.argv[2] + ', same shape and proportions, plain white background, full view, clean concept art',
           'n': 1, 'seed': 7, 'inputs': ['in/i0.png']}, open(sys.argv[1] + '/req.json', 'w'))
PY
exec 8> /tmp/msgpu.lock; flock 8
if [ "$(comfy_who)" != wsl ]; then
  ( cd "$MS_HOME/ComfyUI" && "$CONDA/envs/mechsheet/bin/python" main.py --listen 127.0.0.1 --port $COMFY_PORT --disable-auto-launch > "$R/comfy.log" 2>&1 8>&- & )
fi
"$CONDA/envs/mechsheet/bin/python" "$FG/img.py" "$R"; rc=$?
pkill -f "main.py --listen 127.0.0.1 --port $COMFY_PORT"; sleep 3
flock -u 8; exec 8>&-
[ $rc = 0 ] && [ -f "$R/out/o0.png" ] || { say error "重畫草稿失敗"; exit 1; }
mv "$D/in/i0.png" "$D/in/draft.png"
cp "$R/out/o0.png" "$D/in/redraw.png"
cp "$R/out/o0.png" "$D/in/i0.png"
say redraw "重畫草稿完成"
