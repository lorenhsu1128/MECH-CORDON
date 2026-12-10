# ComfyUI 的工作流程：Qwen-Image 2512 文生圖、Qwen-Image-Edit 2511 圖文生圖
import os
from comfy import G, CUI

QE = 'qwen_image_edit_2511_fp8mixed.safetensors'
QE_GGUF = 'qwen-image-edit-2511-Q4_K_M.gguf'
QT_FAST = 'qwen_image_2512_fp8_e4m3fn_scaled_comfyui_4steps_v1.0.safetensors'
TE = 'qwen_2.5_vl_7b_fp8_scaled.safetensors'
VAE = 'qwen_image_vae.safetensors'
L_LIGHT = 'Qwen-Image-Edit-2511-Lightning-4steps-V1.0-bf16.safetensors'
# 換視角（fal/Qwen-Image-Edit-2511-Multiple-Angles-LoRA，Apache-2.0）：提示詞 <sks> [方位] [仰角] [距離]
L_ANGLES = 'qwen-image-edit-2511-multiple-angles-lora.safetensors'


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


def qwen_edit(images, prompt, seed=1, light=True, prefix='edit', mp=None, loras=()):
    """Qwen-Image-Edit-2511：images＝輸入圖檔名（1～3 張；第 1 張決定輸出大小）"""
    g = G()
    if os.path.exists(os.path.join(CUI, 'models', 'diffusion_models', QE)):
        model = g.add('UNETLoader', unet_name=QE, weight_dtype='default')
    else:
        model = g.add('UnetLoaderGGUF', unet_name=QE_GGUF)
    if light:
        model = g.add('LoraLoaderModelOnly', model=model, lora_name=L_LIGHT, strength_model=1.0)
    for name, k in loras:  # 其他 LoRA（例如換視角的 L_ANGLES）
        model = g.add('LoraLoaderModelOnly', model=model, lora_name=name, strength_model=k)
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


# 動漫人物：NoobAI（立繪工房的主圖同一個底模與畫風提示詞，mech_cordon_studio/js/workflows.js）
NOOB = 'NoobAI-XL-v1.1.safetensors'
NOOB_PRE = 'masterpiece, best quality, newest, absurdres, highres'
NOOB_NEG = ('worst quality, low quality, lowres, bad anatomy, bad hands, extra fingers, missing fingers, jpeg artifacts, signature, '
            'watermark, text, logo, emblem, symbol, letters, username, artist name, blurry, censored, zzz, onomatopoeia')


def noob_t2i(prompt, neg='', seed=1, w=832, h=1216, prefix='noob', pose=None, pose_k=0.8, cn=None):
    """pose＝OpenPose 骨架圖的檔名（ComfyUI/input），有給而且有 ControlNet 時以它固定姿勢"""
    g = G()
    ck = g.add('CheckpointLoaderSimple', ckpt_name=NOOB)
    model, clip, vae = [ck[0], 0], [ck[0], 1], [ck[0], 2]
    pos = g.add('CLIPTextEncode', clip=clip, text=f'{NOOB_PRE}, {prompt}')
    ng = g.add('CLIPTextEncode', clip=clip, text=', '.join(x for x in [NOOB_NEG, neg] if x))
    if pose and cn:
        cnm = g.add('ControlNetLoader', control_net_name=cn)
        im = g.add('LoadImage', image=pose)
        ap = g.add('ControlNetApplyAdvanced', positive=pos, negative=ng, control_net=cnm, image=im,
                   strength=pose_k, start_percent=0.0, end_percent=0.85, vae=vae)
        pos, ng = [ap[0], 0], [ap[0], 1]
    lat = g.add('EmptyLatentImage', width=w, height=h, batch_size=1)
    ks = g.add('KSampler', model=model, seed=seed, steps=28, cfg=5.5, sampler_name='euler_ancestral',
               scheduler='normal', positive=pos, negative=ng, latent_image=lat, denoise=1.0)
    dec = g.add('VAEDecode', samples=ks, vae=vae)
    g.add('SaveImage', images=dec, filename_prefix=prefix)
    return g.g
