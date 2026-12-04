// 啟動角色產生器用的 ComfyUI（tools/comfyui/runtime/，先跑 npm run comfy:setup）
// npm run comfy -- [--port=8188] [--lan]（--lan＝聽 0.0.0.0，區網的其他電腦也能直接連；平常由 mech-cordon-server 轉送）
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const RT = path.join(__dirname, '..', 'tools', 'comfyui', 'runtime');
const COMFY = path.join(RT, 'ComfyUI');
const PY = path.join(RT, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const arg = (k) => {
  const a = process.argv.find((s) => s.startsWith('--' + k + '='));
  return a ? a.slice(k.length + 3) : null;
};

if (!fs.existsSync(PY) || !fs.existsSync(path.join(COMFY, 'main.py'))) {
  console.error('還沒安裝 ComfyUI：請先執行 npm run comfy:setup');
  process.exit(1);
}
const port = arg('port') || process.env.COMFY_PORT || '8188';
// 專案自己的節點（tools/comfyui/nodes/，進 git）以 extra_model_paths 的 custom_nodes 載入
const extra = path.join(RT, 'extra_model_paths.yaml');
const nodes = path.join(__dirname, '..', 'tools', 'comfyui', 'nodes').replace(/\\/g, '/');
fs.writeFileSync(extra, `mech_cordon:\n  custom_nodes: ${nodes}\n`);
const args = [
  'main.py',
  '--extra-model-paths-config',
  extra,
  '--listen',
  process.argv.includes('--lan') ? '0.0.0.0' : '127.0.0.1',
  '--port',
  port,
  '--disable-auto-launch',
  '--preview-method',
  'none',
  // 額外的參數（環境變數 COMFY_EXTRA_ARGS，空白分隔）：例如 32 GB 的電腦產立繪時 --cache-ram 6 8（保留 6～8 GB 的主記憶體，
  // 預設的快取會把不用的模型留到用光主記憶體：2026-12-04 Qwen＋NoobAI 吃到 17.8 GB、ComfyUI 掛掉）
  ...(process.env.COMFY_EXTRA_ARGS || '').split(/\s+/).filter(Boolean),
];
console.log(`ComfyUI：http://127.0.0.1:${port}/`);
// 素材一律用原本那一版的模型（2026-12-03 使用者定案，docs/sfx-gen-design.md 的坑）：See-through 等節點的模型在
// Hugging Face 的快取裡，下載過就離線，不讓它自動換成新版（要更新模型時另外設 HF_HUB_OFFLINE=0）
const env = { ...process.env };
const hub = path.join(env.HF_HOME || path.join(require('os').homedir(), '.cache', 'huggingface'), 'hub');
if (fs.existsSync(path.join(hub, 'models--layerdifforg--seethroughv0.0.2_layerdiff3d'))) {
  if (env.HF_HUB_OFFLINE === undefined) env.HF_HUB_OFFLINE = '1';
  if (env.TRANSFORMERS_OFFLINE === undefined) env.TRANSFORMERS_OFFLINE = '1';
}
const p = spawn(PY, args, { cwd: COMFY, stdio: 'inherit', env });
p.on('exit', (c) => process.exit(c ?? 0));
