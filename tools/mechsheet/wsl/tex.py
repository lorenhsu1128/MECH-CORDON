# 機甲設計圖：MV-Adapter 依幾何重新上貼圖（ig2mv SDXL＋TexturePipeline，conda 環境 mva）
# 用法：python tex.py <TRELLIS 的 GLB> <去背的主圖 RGBA> <輸出 GLB> <六視角預覽圖輸出>
# UV 沿用 TRELLIS 原本的（TRELLIS 的網格常常不是 manifold，重新展 UV 會失敗或讓程序當掉）。
import os, sys, time, json, shutil, tempfile
MS = os.environ.get('MS_HOME', os.path.expanduser('~/mechsheet'))
sys.path.insert(0, os.path.join(MS, 'MV-Adapter'))
sys.path.insert(0, os.path.join(MS, 'MV-Adapter', 'scripts'))
os.chdir(os.path.join(MS, 'MV-Adapter'))  # checkpoints/ 用相對路徑
import torch
from PIL import Image


def say(**k):
    print('@@ ' + json.dumps(k, ensure_ascii=False), flush=True)


src, ref, dst, mv_out = [os.path.abspath(p) for p in sys.argv[1:5]]
# 提示詞依種類（server-mechsheet.js 寫進 sheet/orient.json 的 tex，types.json 的 tex；沒有＝機械）
try:
    TEXT = json.load(open(os.path.join(os.path.dirname(dst), 'orient.json'), encoding='utf-8')).get('tex') or ''
except Exception:
    TEXT = ''
TEXT = TEXT or 'mecha robot, clean mechanical design, high quality'
t0 = time.time()
say(stage='mva_load', msg='載入 SDXL 與 MV-Adapter')
from diffusers import StableDiffusionXLPipeline, AutoencoderKL
from mvadapter.pipelines.pipeline_mvadapter_i2mv_sdxl import MVAdapterI2MVSDXLPipeline
from mvadapter.pipelines.pipeline_texture import ModProcessConfig, TexturePipeline
from mvadapter.schedulers.scheduling_shift_snr import ShiftSNRScheduler
from mvadapter.models.attention_processor import DecoupledMVRowColSelfAttnProcessor2_0
from mvadapter.utils import make_image_grid
from inference_ig2mv_sdxl import run_pipeline

base = StableDiffusionXLPipeline.from_single_file(os.path.join(MS, 'sdxl', 'sd_xl_base_1.0.safetensors'), torch_dtype=torch.float16)
comps = dict(base.components)
vae_dir = os.path.join(MS, 'sdxl-vae-fp16-fix')
if os.path.isdir(vae_dir):
    comps['vae'] = AutoencoderKL.from_pretrained(vae_dir, torch_dtype=torch.float16)
pipe = MVAdapterI2MVSDXLPipeline(**comps)
pipe.scheduler = ShiftSNRScheduler.from_scheduler(pipe.scheduler, shift_mode='interpolated', shift_scale=8.0)
NV = 6
pipe.init_custom_adapter(num_views=NV, self_attn_processor=DecoupledMVRowColSelfAttnProcessor2_0)
pipe.load_custom_adapter(os.path.join(MS, 'mvadapter'), weight_name='mvadapter_ig2mv_sdxl.safetensors')
pipe.to(device='cuda', dtype=torch.float16)
pipe.cond_encoder.to(device='cuda', dtype=torch.float16)
pipe.vae.enable_slicing()
if not os.path.isdir(vae_dir):
    pipe.vae.to(torch.float32)
    pipe.vae.config.force_upcast = True
tex = TexturePipeline(upscaler_ckpt_path='./checkpoints/RealESRGAN_x2plus.pth',
                      inpaint_ckpt_path='./checkpoints/big-lama.pt', device='cuda')
say(stage='mva_load', msg='載入完成', sec=round(time.time() - t0, 1))

work = tempfile.mkdtemp(prefix='mstex_')
torch.cuda.reset_peak_memory_stats()
t1 = time.time()
say(stage='mva_mv', msg='依 3D 形狀產生六個視角的貼圖')
mesh = os.path.join(work, 'src.glb')
shutil.copy(src, mesh)
imgs, _, _, _ = run_pipeline(pipe, mesh_path=mesh, num_views=NV,
                             text=TEXT,
                             image=Image.open(ref).convert('RGBA'), height=768, width=768,
                             num_inference_steps=30, guidance_scale=3.0, seed=7,
                             reference_conditioning_scale=1.0,
                             negative_prompt='watermark, ugly, deformed, noisy, blurry, low contrast')
make_image_grid(imgs, rows=1).save(mv_out)
t2 = time.time()
say(stage='mva_mv', msg='六視角完成', sec=round(t2 - t1, 1))
torch.cuda.empty_cache()
say(stage='mva_bake', msg='烘焙貼圖')
r = tex(mesh_path=mesh, save_dir=work, save_name='tex', preprocess_mesh=False, uv_size=2048, uv_unwarp=False,
        rgb_path=mv_out, rgb_process_config=ModProcessConfig(view_upscale=True, inpaint_mode='view'),
        camera_azimuth_deg=[x - 90 for x in [0, 90, 180, 270, 180, 180]])
shutil.move(r.shaded_model_save_path, dst)
shutil.rmtree(work, ignore_errors=True)
say(stage='mva_bake', msg='烘焙完成', sec=round(time.time() - t2, 1),
    peak_gb=round(torch.cuda.max_memory_allocated() / 2**30, 1))
