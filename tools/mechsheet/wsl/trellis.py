# 機甲設計圖：主圖 → 3D（TRELLIS.2，conda 環境 trellis2；原始碼在 TRELLIS_DIR，只讀）
# 用法：python trellis.py <主圖> <去背圖輸出 .png> <GLB 輸出>
import os, sys, time, json
os.environ['OPENCV_IO_ENABLE_OPENEXR'] = '1'
os.environ['PYTORCH_CUDA_ALLOC_CONF'] = 'expandable_segments:True'
sys.dont_write_bytecode = True
sys.path.insert(0, os.environ.get('TRELLIS_DIR', '/mnt/c/Users/ADMIN/Desktop/TRELLIS.2'))
import numpy as np
import torch
from PIL import Image
from trellis2.pipelines import Trellis2ImageTo3DPipeline, rembg
from trellis2.modules import image_feature_extractor
import o_voxel


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


# 官方的 DINOv3、RMBG-2.0 要申請權限，改用內容相同的公開鏡像（照 TRELLIS.2 的 app_zh.py）
_d = image_feature_extractor.DinoV3FeatureExtractor.__init__
def _dm(self, model_name, *a, **k):
    _d(self, 'visualbruno/dinov3-vitl16-pretrain-lvd1689m' if model_name == 'facebook/dinov3-vitl16-pretrain-lvd1689m' else model_name, *a, **k)
image_feature_extractor.DinoV3FeatureExtractor.__init__ = _dm
_r = rembg.BiRefNet.__init__
def _rm(self, model_name='briaai/RMBG-2.0', *a, **k):
    _r(self, 'camenduru/RMBG-2.0' if model_name == 'briaai/RMBG-2.0' else model_name, *a, **k)
rembg.BiRefNet.__init__ = _rm

src, rgba_out, dst = sys.argv[1], sys.argv[2], sys.argv[3]
t0 = time.time()
say(stage='trellis_load', msg='載入 TRELLIS.2')
pipe = Trellis2ImageTo3DPipeline.from_pretrained('microsoft/TRELLIS.2-4B')
pipe.cuda()
say(stage='trellis_load', msg='載入完成', sec=round(time.time() - t0, 1))

# 去背：原圖已經有透明就用它；否則 RMBG。存下來給 MV-Adapter 當參考圖
img = Image.open(src)
if img.mode != 'RGBA' or np.all(np.array(img)[:, :, 3] == 255):
    low = getattr(pipe, 'low_vram', False)  # 照 preprocess_image：low_vram 時去背模型平常放在 CPU
    if low:
        pipe.rembg_model.to(pipe.device)
    img = pipe.rembg_model(img.convert('RGB'))
    if low:
        pipe.rembg_model.cpu()
arr = np.array(img.convert('RGBA'))
arr[:, :, 3][arr[:, :, 3] < 16] = 0  # 很淡的透明邊緣歸零（MV-Adapter 以 alpha > 0 的範圍裁主體）
img = Image.fromarray(arr, 'RGBA')
a = arr[:, :, 3]
if (a > 200).sum() < 100:
    raise RuntimeError('去背之後沒有主體：主圖要是白底或單純背景、主體完整的全身圖')
img.save(rgba_out)

t1 = time.time()
say(stage='trellis_gen', msg='產生 3D 形狀與貼圖')
torch.cuda.reset_peak_memory_stats()
mesh = pipe.run(img, seed=1)[0]
mesh.simplify(16777216)
t2 = time.time()
say(stage='trellis_gen', msg='產生完成', sec=round(t2 - t1, 1))
say(stage='trellis_export', msg='輸出 GLB（減面到 30 萬、貼圖 2048）')
glb = o_voxel.postprocess.to_glb(vertices=mesh.vertices, faces=mesh.faces, attr_volume=mesh.attrs, coords=mesh.coords,
                                 attr_layout=mesh.layout, voxel_size=mesh.voxel_size,
                                 aabb=[[-0.5, -0.5, -0.5], [0.5, 0.5, 0.5]], decimation_target=300000,
                                 texture_size=2048, remesh=True, remesh_band=1, remesh_project=0, verbose=False)
glb.export(dst, extension_webp=False)
say(stage='trellis_export', msg='輸出完成', sec=round(time.time() - t2, 1),
    peak_gb=round(torch.cuda.max_memory_allocated() / 2**30, 1))
