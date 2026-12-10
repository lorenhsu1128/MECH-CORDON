# ComfyUI 的工作流程：Qwen-Image 2512 文生圖、Qwen-Image-Edit 2511 圖文生圖
import os
from comfy import G, CUI

QE = 'qwen_image_edit_2511_fp8mixed.safetensors'
QE_GGUF = 'qwen-image-edit-2511-Q4_K_M.gguf'
QT_FAST = 'qwen_image_2512_fp8_e4m3fn_scaled_comfyui_4steps_v1.0.safetensors'
TE = 'qwen_2.5_vl_7b_fp8_scaled.safetensors'
VAE = 'qwen_image_vae.safetensors'
L_LIGHT = 'Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors'


def qwen_t2i(prompt, neg='', seed=1, w=1104, h=1472, fast=True, prefix='t2i'):
    g = G()
    unet = g.add('UNETLoader', unet_name=QT_FAST, weight_dtype='default')
    model = g.add('ModelSamplingAuraFlow', model=unet, shift=3.1)
    clip = g.add('CLIPLoader', clip_name=TE, type='qwen_image', device='default')
    vae = g.add('VAELoader', vae_name=VAE)
    pos = g.add('CLIPTextEncode', clip=clip, text=prompt)
    ng = g.add('CLIPTextEncode', clip=clip, text=neg)
    lat = g.add('EmptySD3LatentImage', width=w, height=h, batch_size=1)
    ks = g.add('KSampler', model=model, seed=seed, steps=4, cfg=1.0, sampler_name='euler',
               scheduler='simple', positive=pos, negative=ng, latent_image=lat, denoise=1.0)
    dec = g.add('VAEDecode', samples=ks, vae=vae)
    g.add('SaveImage', images=dec, filename_prefix=prefix)
    return g.g


def qwen_edit(images, prompt, seed=1, light=True, prefix='edit', mp=None):
    """Qwen-Image-Edit-2511：images＝輸入圖檔名（1～3 張；第 1 張決定輸出大小）"""
    g = G()
    if os.path.exists(os.path.join(CUI, 'models', 'diffusion_models', QE)):
        model = g.add('UNETLoader', unet_name=QE, weight_dtype='default')
    else:
        model = g.add('UnetLoaderGGUF', unet_name=QE_GGUF)
    if light:
        model = g.add('LoraLoaderModelOnly', model=model, lora_name=L_LIGHT, strength_model=1.0)
    model = g.add('ModelSamplingAuraFlow', model=model, shift=3.1)
    model = g.add('CFGNorm', model=model, strength=1.0)
    clip = g.add('CLIPLoader', clip_name=TE, type='qwen_image', device='default')
    vae = g.add('VAELoader', vae_name=VAE)
    ims = []
    for name in images:
        im = g.add('LoadImage', image=name)
        if mp:
            im = g.add('ImageScaleToTotalPixels', image=im, upscale_method='lanczos', megapixels=mp, resolution_steps=16)
        else:
            im = g.add('FluxKontextImageScale', image=im)
        ims.append(im)
    kw = {f'image{i + 1}': im for i, im in enumerate(ims)}
    pos = g.add('TextEncodeQwenImageEditPlus', clip=clip, prompt=prompt, vae=vae, **kw)
    ng = g.add('TextEncodeQwenImageEditPlus', clip=clip, prompt='', vae=vae, **kw)
    pos = g.add('FluxKontextMultiReferenceLatentMethod', conditioning=pos, reference_latents_method='index_timestep_zero')
    ng = g.add('FluxKontextMultiReferenceLatentMethod', conditioning=ng, reference_latents_method='index_timestep_zero')
    lat = g.add('VAEEncode', pixels=ims[0], vae=vae)
    st = 4 if light else 40
    ks = g.add('KSampler', model=model, seed=seed, steps=st, cfg=1.0 if light else 4.0, sampler_name='euler',
               scheduler='simple', positive=pos, negative=ng, latent_image=lat, denoise=1.0)
    dec = g.add('VAEDecode', samples=ks, vae=vae)
    g.add('SaveImage', images=dec, filename_prefix=prefix)
    return g.g
