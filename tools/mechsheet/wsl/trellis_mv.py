# 機甲設計圖（引擎 trellis2mv，模型工坊也用）：TRELLIS.2 的多張輸入（照 TRELLIS 第一代的 multi-image「stochastic」做法：取樣的每一步輪流用其中一張圖當條件）。
# TRELLIS.2 官方只吃一張圖；這裡不改它的原始碼（TRELLIS_DIR 只讀），只包住流程模型：條件一次算好 N 張，
# 每個取樣步（以 t 區分，CFG 的有條件／無條件兩次呼叫用同一張）挑一張。conda 環境 trellis2。
# 用法：python trellis_mv.py <GLB 輸出> <圖 1> [<圖 2> …]（第一張當去背的主圖；全部要已經去背的 RGBA）
import os, sys, time, json
os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
os.environ['PYTORCH_CUDA_ALLOC_CONF'] = 'expandable_segments:True'
sys.dont_write_bytecode = True
sys.path.insert(0, os.environ.get('TRELLIS_DIR', '/mnt/c/Users/ADMIN/Desktop/TRELLIS.2'))
import torch
from PIL import Image
from trellis2.pipelines import Trellis2ImageTo3DPipeline, rembg
from trellis2.modules import image_feature_extractor
import o_voxel

# 公開鏡像（同 tools/mechsheet/wsl/trellis.py）
_d = image_feature_extractor.DinoV3FeatureExtractor.__init__
def _dm(self, model_name, *a, **k):
    _d(self, 'visualbruno/dinov3-vitl16-pretrain-lvd1689m' if model_name == 'facebook/dinov3-vitl16-pretrain-lvd1689m' else model_name, *a, **k)
image_feature_extractor.DinoV3FeatureExtractor.__init__ = _dm
_r = rembg.BiRefNet.__init__
def _rm(self, model_name='briaai/RMBG-2.0', *a, **k):
    _r(self, 'camenduru/RMBG-2.0' if model_name == 'briaai/RMBG-2.0' else model_name, *a, **k)
rembg.BiRefNet.__init__ = _rm

dst, srcs = sys.argv[1], sys.argv[2:]
t0 = time.time()
pipe = Trellis2ImageTo3DPipeline.from_pretrained('microsoft/TRELLIS.2-4B')
pipe.cuda()
imgs = [pipe.preprocess_image(Image.open(s).convert('RGBA')) for s in srcs]
N = len(imgs)

_get = pipe.get_cond
def get_cond(image, resolution, include_neg_cond=True):
    c = _get(imgs, resolution, include_neg_cond)  # 條件：N 張一起算
    return c
pipe.get_cond = get_cond


def pick(m):
    """換掉流程模型這個實例的 forward（管線會檢查它是不是 nn.Module，所以不能另外包一層）：
    cond 有 N 張時，依取樣步輪流挑一張（同一個 t 用同一張）"""
    fwd, seen = m.forward, {}

    def forward(x, t, cond=None, *a, **k):
        b = x.shape[0] if isinstance(x, torch.Tensor) else 1
        if isinstance(cond, torch.Tensor) and N > 1 and cond.shape[0] == N * b:
            key = round(float(t.flatten()[0]), 6)
            if key not in seen:
                seen[key] = len(seen) % N
            i = seen[key]
            cond = cond[i::N] if b > 1 else cond[i:i + 1]
        return fwd(x, t, cond, *a, **k)
    m.forward = forward


for k in list(pipe.models):
    if 'flow_model' in k:
        pick(pipe.models[k])

t1 = time.time()
torch.cuda.reset_peak_memory_stats()
mesh = pipe.run(imgs[0], seed=1, preprocess_image=False)[0]
mesh.simplify(16777216)
t2 = time.time()
glb = o_voxel.postprocess.to_glb(vertices=mesh.vertices, faces=mesh.faces, attr_volume=mesh.attrs, coords=mesh.coords,
                                 attr_layout=mesh.layout, voxel_size=mesh.voxel_size,
                                 aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]], decimation_target=300000,
                                 texture_size=2048, remesh=True, remesh_band=1, remesh_project=0, verbose=False)
glb.export(dst, extension_webp=False)
print('TRELLIS_MV', json.dumps(dict(n=N, load=round(t1 - t0, 1), gen=round(t2 - t1, 1),
                                    peak_gb=round(torch.cuda.max_memory_allocated() / 2**30, 1))))
