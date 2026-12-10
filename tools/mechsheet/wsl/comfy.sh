#!/usr/bin/env bash
# WSL 裡的 ComfyUI（產生主圖候選用）。伺服器以一個一直開著的 wsl.exe 執行它，wsl.exe 結束時 ComfyUI 也跟著結束。
# 已經有 WSL 的 ComfyUI 在聽時直接結束（伺服器照樣用它）；port 被別的程式（Windows 的 ComfyUI）佔住時結束碼 4，不能用它。
source "$(dirname "$0")/env.sh"
case "$(comfy_who)" in
  wsl) echo "ComfyUI 已經在執行（port $COMFY_PORT）"; exit 0 ;;
  other) echo "port $COMFY_PORT 被別的程式佔用（不是 WSL 的 ComfyUI）"; exit 4 ;;
esac
source "$CONDA/etc/profile.d/conda.sh"
conda activate mechsheet
cd "$MS_HOME/ComfyUI"
exec python main.py --listen 127.0.0.1 --port $COMFY_PORT --disable-auto-launch
