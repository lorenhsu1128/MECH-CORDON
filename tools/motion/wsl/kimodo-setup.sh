#!/bin/bash
# 動作工坊的文字描述（docs/motion-workshop-design.md 第 11 節的 11c）：WSL 的 Kimodo 環境。
# 和 ~/motionbricks 分開（~/kimodo/.venv，uv 管理的 Python 3.10、PyTorch cu128），不動 Windows 的 ComfyUI。
#   wsl -d Ubuntu-22.04 -- bash /mnt/c/.../tools/motion/wsl/kimodo-setup.sh
# 文字編碼器（LLM2Vec）的底層是 Meta Llama 3 8B Instruct：官方的需要申請，這裡用 NousResearch 的未上鎖鏡像
# （和官方逐位元組同大小、設定與分詞器的雜湊相同；Llama 3 社群授權，2026-12-17 使用者定案）。
# LLM2Vec 的轉接層放一份到 ~/kimodo/text_encoders/（Kimodo 的 TEXT_ENCODERS_DIR），adapter_config.json 的底層改指到鏡像。
set -e
# xet 的傳輸在這台會卡住（2026-12-17），改用一般的 HTTP 下載（可以續傳）
export HF_HUB_DISABLE_XET=1
export PATH=$HOME/.local/bin:$PATH
cd ~
[ -d kimodo ] || git clone -q https://github.com/nv-tlabs/kimodo.git
cd ~/kimodo
if [ ! -x .venv/bin/python ]; then
  # uv 自己管理的 Python 才有開發標頭檔（Kimodo 的腳步修正要編譯 C++ 擴充）
  uv venv -q --python-preference only-managed --python 3.10 .venv
fi
. .venv/bin/activate
uv pip install -q torch --index-url https://download.pytorch.org/whl/cu128
uv pip install -q cmake
# soma 選用套件（py-soma-x）的倉庫缺 LFS 檔，裝不起來；只顯示網格用，不需要
uv pip install -q -e .
python - <<'PY'
import json, os
from huggingface_hub import snapshot_download
kim = snapshot_download('nvidia/Kimodo-SOMA-RP-v1.2')
mntp = snapshot_download('McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp')
sup = snapshot_download('McGill-NLP/LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised')
llama = snapshot_download('NousResearch/Meta-Llama-3-8B-Instruct', allow_patterns=['*.json', '*.safetensors', 'LICENSE', 'USE_POLICY.md'])
root = os.path.expanduser('~/kimodo/text_encoders/McGill-NLP')
for name, src in [('LLM2Vec-Meta-Llama-3-8B-Instruct-mntp', mntp), ('LLM2Vec-Meta-Llama-3-8B-Instruct-mntp-supervised', sup)]:
    d = os.path.join(root, name)
    os.makedirs(d, exist_ok=True)
    for f in os.listdir(src):
        dst = os.path.join(d, f)
        if os.path.lexists(dst):
            os.remove(dst)
        if f == 'adapter_config.json':
            c = json.load(open(os.path.join(src, f)))
            c['base_model_name_or_path'] = llama
            json.dump(c, open(dst, 'w'), indent=2)
        else:
            os.symlink(os.path.realpath(os.path.join(src, f)), dst)
print('Kimodo', kim)
print('Llama 3（鏡像）', llama)
print('文字編碼器', root)
PY
python -c "import torch; print('torch', torch.__version__, torch.cuda.is_available())"
echo 安裝完成
