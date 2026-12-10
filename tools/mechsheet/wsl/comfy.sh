#!/usr/bin/env bash
# WSL 裡的 ComfyUI（產生主圖候選用）。伺服器以一個一直開著的 wsl.exe 執行它，wsl.exe 結束時 ComfyUI 也跟著結束。
# 已經有別的在聽同一個 port 時直接結束（伺服器照樣用它）。
source "$(dirname "$0")/env.sh"
if curl -s -m 2 127.0.0.1:$COMFY_PORT/system_stats > /dev/null; then
  echo "ComfyUI 已經在執行（port $COMFY_PORT）"
  exit 0
fi
source "$CONDA/etc/profile.d/conda.sh"
conda activate mechsheet
cd "$MS_HOME/ComfyUI"
exec python main.py --listen 127.0.0.1 --port $COMFY_PORT --disable-auto-launch
