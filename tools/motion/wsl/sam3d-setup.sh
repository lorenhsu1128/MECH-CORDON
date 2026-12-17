#!/bin/bash
# 動作工坊的照片取姿勢（docs/motion-workshop-design.md 第 11 節的 11d）：WSL 的 SAM 3D Body 環境。
# 和 ~/motionbricks、~/kimodo 分開（~/sam3db/.venv，uv 管理的 Python 3.11、PyTorch cu128），不動 Windows 的 ComfyUI。
#   wsl -d Ubuntu-22.04 -- bash /mnt/c/.../tools/motion/wsl/sam3d-setup.sh
# 權重：官方 facebook/sam-3d-body-dinov3 需要申請，這裡用 jetjodh/sam-3d-body-dinov3 的未上鎖鏡像
# （model.ckpt、assets/mhr_model.pt 的 LFS 指標和官方逐字相同＝同一個 SHA-256，model_config.yaml、LICENSE 也相同；
#  SAM License，2026-12-17 使用者定案用未上鎖的鏡像）。
# 只裝推論用得到的套件：人物偵測（detectron2）、遮罩（SAM2）、視角估計（MoGe）、網格算繪（pyrender）都不用——
# 框由網頁給（預設整張圖），網頁自己畫骨架。
set -e
export HF_HUB_DISABLE_XET=1
export PATH=$HOME/.local/bin:$PATH
REV=b5c765a # 2026-02-19 的 main
mkdir -p ~/sam3db
cd ~/sam3db
if [ ! -d src ]; then
  git clone -q https://github.com/facebookresearch/sam-3d-body.git src
fi
git -C src fetch -q --depth 50 origin main || true
git -C src checkout -q $REV
# 骨幹 DINOv3 的程式碼：SAM 3D Body 用 torch.hub 從 GitHub 的 main 抓（不固定版本），這裡固定一份在本機，
# sam3d_worker.py 改從這裡載入（只用程式碼，權重在 model.ckpt 裡）
DINO_REV=6876159a11b4df116f30f667f8c9888617df0751 # 2026-07-15 的 main
[ -d dinov3 ] || git clone -q https://github.com/facebookresearch/dinov3.git dinov3
git -C dinov3 fetch -q origin main || true
git -C dinov3 checkout -q $DINO_REV
if [ ! -x .venv/bin/python ]; then
  uv venv -q --python-preference only-managed --python 3.11 .venv
fi
. .venv/bin/activate
uv pip install -q torch torchvision --index-url https://download.pytorch.org/whl/cu128
uv pip install -q pytorch-lightning opencv-python-headless yacs omegaconf einops timm roma braceexpand \
  pillow numpy huggingface_hub termcolor torchmetrics ftfy regex
python - <<'PY'
from huggingface_hub import snapshot_download
p = snapshot_download('jetjodh/sam-3d-body-dinov3', allow_patterns=['model.ckpt', 'model_config.yaml', 'LICENSE', 'assets/*'])
print('SAM 3D Body（鏡像）', p)
PY
python -c "import torch; print('torch', torch.__version__, torch.cuda.is_available())"
echo 安裝完成
