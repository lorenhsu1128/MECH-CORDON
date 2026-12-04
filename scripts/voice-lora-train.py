"""VoxCPM2 的 LoRA 微調（scripts/voice-lora.py 的 train 步驟用）。

官方原始碼的 tools/voxcpm/src/scripts/train_voxcpm_finetune.py 不在這台電腦、也不能下載時，用這個代替：
只用已安裝的 voxcpm 套件（voxcpm.training 的資料載入、打包、累加器，voxcpm.model.voxcpm2 的模型與 LoRA）
組出同樣的訓練迴圈，吃同一份 YAML（voice-lora.py 的 step_train 寫的 train.yaml）。

  python scripts/voice-lora-train.py --config_path tools/voxcpm/lora/<聲音>/train.yaml

流程：載入預訓練模型（training 模式：LoRA 以外的權重全部凍結）→ 讀 manifest（jsonl，每行 audio、text）、
把文字轉成 token → 依 max_batch_tokens 濾掉太長的句子 → AudioVAE 把聲音編成特徵（BatchProcessor）→
模型的訓練用 forward 回傳 loss/diff（擴散）與 loss/stop（停止）→ 依 lambdas 加權 → 梯度累加、裁切 →
AdamW＋warmup＋cosine。輸出 <save_path>/step_<步數>/lora_weights.safetensors＋lora_config.json，
格式和進 git 的 tools/voice-lora/<ja|zh>/<聲音>/ 相同（鍵名＝模型參數名稱裡有 lora_ 的、float16），
VoxCPM2Model.load_lora_weights 讀得到（voice-gen.py 的 use_lora、voice-lora.py 的 step_eval）。
要語音的 conda 環境（rubicon-voice）。
"""
import argparse
import contextlib
import json
import math
import os
import sys
import time
from pathlib import Path

# 素材一律用原本那一版的模型（和 voice-lora.py 相同）：VoxCPM2 下載過就離線
_HF = os.environ.get('HF_HOME') or os.path.join(os.path.expanduser('~'), '.cache', 'huggingface')
if os.path.isdir(os.path.join(_HF, 'hub', 'models--openbmb--VoxCPM2')):
    os.environ.setdefault('HF_HUB_OFFLINE', '1')

import torch  # noqa: E402
import yaml  # noqa: E402

DEFAULTS = {
    'val_manifest': '',
    'sample_rate': 16000,
    'batch_size': 1,
    'grad_accum_steps': 1,
    'num_workers': 0,
    'num_iters': 1000,
    'log_interval': 20,
    'valid_interval': 0,
    'save_interval': 0,
    'learning_rate': 1e-4,
    'weight_decay': 1e-2,
    'warmup_steps': 0,
    'max_steps': 0,
    'max_batch_tokens': 0,
    'max_grad_norm': 1.0,
    'tensorboard': '',
    'lambdas': {'loss/diff': 1.0, 'loss/stop': 1.0},
    'lora': None,
    'seed': 42,
}


def load_cfg(path):
    with open(path, encoding='utf-8') as f:
        c = yaml.safe_load(f) or {}
    for k in ('pretrained_path', 'train_manifest', 'save_path'):
        if not c.get(k):
            sys.exit(f'設定檔少了 {k}：{path}')
    return {**DEFAULTS, **c}


def log(msg):
    print(msg, flush=True)


def tb_writer(d):
    """tensorboard 沒裝時不寫（只印到 stdout）"""
    if not d:
        return None
    try:
        from torch.utils.tensorboard import SummaryWriter
        return SummaryWriter(log_dir=d)
    except Exception as e:  # noqa: BLE001
        log(f'（沒有 tensorboard，不寫 {d}：{type(e).__name__}）')
        return None


def save_lora(model, folder, pretrained_path):
    """存成和進 git 的 LoRA 一樣的格式：lora_weights.safetensors（只有 lora_A／lora_B、float16）＋lora_config.json"""
    from safetensors.torch import save_file
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    sd = {k: v.detach().to('cpu', torch.float16).contiguous() for k, v in model.state_dict().items() if 'lora_' in k}
    save_file(sd, str(folder / 'lora_weights.safetensors'))
    cfg = model.lora_config
    info = {'base_model': str(pretrained_path).replace('\\', '/'),
            'lora_config': cfg.model_dump() if hasattr(cfg, 'model_dump') else dict(vars(cfg))}
    with open(folder / 'lora_config.json', 'w', encoding='utf-8', newline='\n') as f:
        json.dump(info, f, indent=2, ensure_ascii=False)
    return len(sd)


def run_model(model, p, progress):
    return model(p['text_tokens'], p['text_mask'], p['audio_feats'], p['audio_mask'], p['loss_mask'],
                 p['position_ids'], p['labels'], progress=progress)


@torch.no_grad()
def validate(model, loader, bp, acc, lambdas, progress):
    model.eval()
    tot, n = {}, 0
    for batch in loader:
        p = bp(batch)
        with acc.autocast(dtype=torch.bfloat16):
            out = run_model(model, p, progress)
        for k, v in out.items():
            if k.startswith('loss/'):
                tot[k] = tot.get(k, 0.0) + float(v)
        n += 1
    model.train()
    if not n:
        return None
    m = {k: v / n for k, v in tot.items()}
    m['loss'] = sum(lambdas.get(k, 1.0) * v for k, v in m.items())
    return m


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--config_path', required=True)
    a = ap.parse_args()
    c = load_cfg(a.config_path)
    t0 = time.time()

    from transformers import get_cosine_schedule_with_warmup
    from voxcpm.model.voxcpm2 import LoRAConfig, VoxCPM2Model
    from voxcpm.training import Accelerator, BatchProcessor, build_dataloader, load_audio_text_datasets
    from voxcpm.training.data import DEFAULT_ID_COLUMN, compute_sample_lengths

    if not torch.cuda.is_available():
        sys.exit('沒有 CUDA：LoRA 訓練要顯示卡')
    torch.set_float32_matmul_precision('high')
    acc = Accelerator(amp=True, seed=int(c['seed']))
    lambdas = dict(c['lambdas'] or {})
    lora = c['lora']
    if not lora:
        sys.exit('設定檔沒有 lora：這個腳本只做 LoRA 微調')
    lcfg = LoRAConfig(**lora)

    # ---------- 模型 ----------
    log(f'載入模型：{c["pretrained_path"]}')
    model = VoxCPM2Model.from_local(c['pretrained_path'], optimize=False, training=True, lora_config=lcfg)
    tok = model.text_tokenizer

    # ---------- 資料 ----------
    train_ds, val_ds = load_audio_text_datasets(train_manifest=c['train_manifest'], val_manifest=c['val_manifest'] or '',
                                                sample_rate=int(c['sample_rate']))

    def tokenize(batch):
        return {'text_ids': [tok(t) for t in batch['text']]}

    train_ds = train_ds.map(tokenize, batched=True, remove_columns=['text'])
    if val_ds is not None:
        val_ds = val_ds.map(tokenize, batched=True, remove_columns=['text'])
    dataset_cnt = int(max(train_ds[DEFAULT_ID_COLUMN])) + 1 if DEFAULT_ID_COLUMN in train_ds.column_names else 1

    bs = int(c['batch_size'])
    mbt = int(c['max_batch_tokens'] or 0)
    if mbt > 0:
        fps = model.audio_vae.sample_rate / model.audio_vae.hop_length
        lens = compute_sample_lengths(train_ds, audio_vae_fps=fps, patch_size=model.config.patch_size)
        cap = mbt // max(bs, 1)
        keep = [i for i, L in enumerate(lens) if L <= cap]
        if len(keep) < len(lens):
            log(f'略過 {len(lens) - len(keep)} 句估計長度超過 {cap} 個 token 的（max_batch_tokens {mbt} ÷ batch {bs}）')
            train_ds = train_ds.select(keep)
    n_train = len(train_ds)
    if n_train == 0:
        sys.exit('訓練資料是空的')
    log(f'訓練資料：{n_train} 句' + (f'、驗證 {len(val_ds)} 句' if val_ds is not None else ''))

    train_loader = build_dataloader(train_ds, accelerator=acc, batch_size=bs, num_workers=int(c['num_workers']),
                                    drop_last=n_train >= bs)
    val_loader = (build_dataloader(val_ds, accelerator=acc, batch_size=bs, num_workers=int(c['num_workers']))
                  if val_ds is not None and len(val_ds) else None)

    # AudioVAE 只拿來把聲音編成特徵（凍結、float32），不放進要訓練的模型
    bp = BatchProcessor(config=model.config, audio_vae=model.audio_vae, dataset_cnt=dataset_cnt, device=acc.device)
    del model.audio_vae
    model = acc.prepare_model(model)
    net = acc.unwrap(model)
    net.train()

    params = [p for p in net.parameters() if p.requires_grad]
    n_lora = sum(p.numel() for p in params)
    n_all = sum(p.numel() for p in net.parameters())
    bad = [n for n, p in net.named_parameters() if p.requires_grad and 'lora_' not in n]
    if bad:
        sys.exit(f'LoRA 以外有參數沒有凍結（{len(bad)} 個，例：{bad[0]}）')
    log(f'可訓練參數 {n_lora / 1e6:.2f} M／全部 {n_all / 1e6:.1f} M（{len(params)} 個 LoRA 矩陣）')

    opt = torch.optim.AdamW(params, lr=float(c['learning_rate']), weight_decay=float(c['weight_decay']))
    num_iters = int(c['num_iters'])
    total = min(num_iters, int(c['max_steps'])) if int(c['max_steps'] or 0) > 0 else num_iters
    sched = get_cosine_schedule_with_warmup(opt, num_warmup_steps=int(c['warmup_steps']), num_training_steps=total)
    accum = max(1, int(c['grad_accum_steps']))
    log_iv = max(1, int(c['log_interval']))
    val_iv = int(c['valid_interval'] or 0)
    save_iv = int(c['save_interval'] or 0)
    max_norm = float(c['max_grad_norm'] or 0)
    save_dir = Path(c['save_path'])
    writer = tb_writer(c['tensorboard'])
    log(f'開始訓練：{total} 步、batch {bs}×累加 {accum}、學習率 {c["learning_rate"]}、warmup {c["warmup_steps"]}'
        f'（載入 {time.time() - t0:.0f} 秒）')

    t1 = time.time()
    it = iter(train_loader)
    run, run_n = {}, 0
    saved_at = -1
    for step in range(total):
        opt.zero_grad(set_to_none=True)
        prog = step / max(1, total)
        for ms in range(accum):
            try:
                batch = next(it)
            except StopIteration:
                it = iter(train_loader)
                batch = next(it)
            p = bp(batch)
            sync = contextlib.nullcontext() if ms == accum - 1 else acc.no_sync()
            with sync:
                with acc.autocast(dtype=torch.bfloat16):
                    out = run_model(model, p, prog)
                loss = 0.0
                for k, v in out.items():
                    if k.startswith('loss/'):
                        loss = loss + v * lambdas.get(k, 1.0) / accum
                        run[k] = run.get(k, 0.0) + float(v.detach()) / accum
                acc.backward(loss)
        acc.scaler.unscale_(opt)
        gn = torch.nn.utils.clip_grad_norm_(params, max_norm if max_norm > 0 else 1e9)
        acc.step(opt)
        acc.update()
        sched.step()
        done = step + 1
        run['grad_norm'] = run.get('grad_norm', 0.0) + float(gn)
        run_n += 1
        if done % log_iv == 0 or done == total or step == 0:
            m = {k: v / run_n for k, v in run.items()}
            m['loss'] = sum(lambdas.get(k, 1.0) * v for k, v in m.items() if k.startswith('loss/'))
            lr = sched.get_last_lr()[0]
            el = time.time() - t1
            eta = el / done * (total - done)
            if not math.isfinite(m['loss']):
                sys.exit(f'第 {done} 步的 loss 不是有限值（{m["loss"]}），停止')
            log(f'步數 {done}/{total}  loss {m["loss"]:.4f}（擴散 {m.get("loss/diff", 0):.4f}、停止 {m.get("loss/stop", 0):.4f}）'
                f'  梯度 {m["grad_norm"]:.3f}  學習率 {lr:.2e}  經過 {el / 60:.1f} 分鐘、剩 {eta / 60:.1f} 分鐘')
            if writer is not None:
                for k, v in m.items():
                    writer.add_scalar(f'train/{k}', v, done)
                writer.add_scalar('train/lr', lr, done)
            run, run_n = {}, 0
        if val_loader is not None and val_iv > 0 and done % val_iv == 0:
            vm = validate(model, val_loader, bp, acc, lambdas, prog)
            if vm:
                log(f'  驗證 步數 {done}：loss {vm["loss"]:.4f}（擴散 {vm.get("loss/diff", 0):.4f}、停止 {vm.get("loss/stop", 0):.4f}）')
                if writer is not None:
                    for k, v in vm.items():
                        writer.add_scalar(f'val/{k}', v, done)
        if (save_iv > 0 and done % save_iv == 0) or done == total:
            if saved_at != done:
                f = save_dir / f'step_{done:07d}'
                n = save_lora(net, f, c['pretrained_path'])
                saved_at = done
                log(f'  存檔：{f}（{n} 個 LoRA 權重）')
    if writer is not None:
        writer.close()
    log(f'訓練完成：{total} 步、{(time.time() - t0) / 60:.1f} 分鐘')


if __name__ == '__main__':
    main()
