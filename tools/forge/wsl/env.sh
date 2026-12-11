#!/usr/bin/env bash
# 模型工坊（docs/model-forge-design.md）：WSL 端的設定，沿用機甲設計圖的（tools/mechsheet/wsl/env.sh：ComfyUI、Blender、conda、TRELLIS.2）
FG=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
MSW=$(cd "$FG/../../mechsheet/wsl" && pwd)
source "$MSW/env.sh"
ENG=${ENG:-$MS_HOME/engines}
export FG MSW ENG
