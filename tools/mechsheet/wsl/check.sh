#!/usr/bin/env bash
# 檢查 WSL 端的環境，輸出一行 JSON（伺服器的 /api/mechsheet/state 顯示）
source "$(dirname "$0")/env.sh"
j() { [ -e "$2" ] && echo "\"$1\":true" || echo "\"$1\":false"; }
M=$MS_HOME/ComfyUI/models
items=(
  "$(j comfyui "$MS_HOME/ComfyUI/main.py")"
  "$(j qwen_image "$M/diffusion_models/qwen_image_2512_fp8_e4m3fn_scaled_comfyui_4steps_v1.0.safetensors")"
  "$(j qwen_edit "$M/unet/qwen-image-edit-2511-Q4_K_M.gguf")"
  "$(j lightning "$M/loras/Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors")"
  "$(j noob "$M/checkpoints/NoobAI-XL-v1.1.safetensors")"
  "$(j noob_pose "$M/controlnet/noob_openpose.safetensors")"
  "$(j text_encoder "$M/text_encoders/qwen_2.5_vl_7b_fp8_scaled.safetensors")"
  "$(j trellis "$TRELLIS_DIR/trellis2/pipelines/trellis2_image_to_3d.py")"
  "$(j env_trellis "$CONDA/envs/trellis2/bin/python")"
  "$(j env_mva "$CONDA/envs/mva/bin/python")"
  "$(j env_main "$CONDA/envs/mechsheet/bin/python")"
  "$(j mvadapter "$MS_HOME/MV-Adapter/mvadapter")"
  "$(j mva_weights "$MS_HOME/mvadapter/mvadapter_ig2mv_sdxl.safetensors")"
  "$(j sdxl "$MS_HOME/sdxl/sd_xl_base_1.0.safetensors")"
  "$(j blender "$BLENDER")"
  "$(j angles "$M/loras/qwen-image-edit-2511-multiple-angles-lora.safetensors")"
  "$(j eng_hunyuan21 "$MS_HOME/engines/hunyuan21/run.sh")"
  "$(j eng_step1x3d "$MS_HOME/engines/step1x3d/run.sh")"
  "$(j eng_stdgen "$MS_HOME/engines/stdgen/run.sh")"
  "$(j eng_charactergen "$MS_HOME/engines/charactergen/run.sh")"
)
who=$(comfy_who)
up=false; busy=false
[ "$who" = wsl ] && up=true
[ "$who" = other ] && busy=true
IFS=,; echo "{\"ok\":true,${items[*]},\"comfy_up\":$up,\"port_busy\":$busy,\"comfy_port\":$COMFY_PORT,\"ms_home\":\"$MS_HOME\"}"
