#!/usr/bin/env bash
# 機甲設計圖（tools/mechsheet/README.md）：WSL 端的路徑設定。伺服器（server-mechsheet.js）可以用環境變數覆寫。
MS_HOME=${MS_HOME:-$HOME/mechsheet}                                   # 實驗時建的工作資料夾：ComfyUI、MV-Adapter、Blender、SDXL
TRELLIS_DIR=${TRELLIS_DIR:-/mnt/c/Users/ADMIN/Desktop/TRELLIS.2}      # TRELLIS.2 的原始碼（只讀）
CONDA=${CONDA:-$HOME/miniconda3}
BLENDER=${BLENDER:-$MS_HOME/blender-4.2.5-linux-x64/blender}
COMFY_PORT=${COMFY_PORT:-8288}
CUDA_HOME=${CUDA_HOME:-/usr/local/cuda}
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
export MS_HOME TRELLIS_DIR CONDA BLENDER COMFY_PORT CUDA_HOME HERE
export PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
