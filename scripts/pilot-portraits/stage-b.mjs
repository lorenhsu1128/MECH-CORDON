/* global process, console */
// 立繪第二段：照 picks.txt（「<id> <主圖編號>」一行一位）設主圖 → 自動完成（表情、眨眼、嘴型、發佈）→ 量測
// node scripts/pilot-portraits/stage-b.mjs（做完的角色記在 tools/charwork/_pilots-stageB.done，停掉再跑會接著做；picks.txt 可以邊跑邊加）
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DONE = path.join(ROOT, 'tools/charwork/_pilots-stageB.done');
const LOG = path.join(ROOT, 'tools/charwork/_pilots-stageB.log');
const log = (s) => {
  const line = `[${new Date().toTimeString().slice(0, 8)}] ${s}`;
  console.log(line);
  fs.appendFileSync(LOG, line + '\n');
};
const run = (args, tail = 800) => {
  const r = spawnSync('node', ['scripts/studio.js', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 256 << 20,
  });
  const out = (r.stdout || '') + (r.stderr || '');
  fs.appendFileSync(LOG, out.slice(-tail) + '\n');
  return r.status === 0;
};
for (;;) {
  const done = new Set(fs.existsSync(DONE) ? fs.readFileSync(DONE, 'utf8').split(/\s+/).filter(Boolean) : []);
  const picks = fs
    .readFileSync(path.join(HERE, 'picks.txt'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((x) => x.length === 2 && !done.has(x[0]));
  if (!picks.length) {
    if (fs.existsSync(path.join(HERE, 'picks.final'))) break; // 全部挑完、全部做完
    spawnSync(process.execPath, ['-e', 'setTimeout(()=>{},60000)']); // 等新的挑選
    continue;
  }
  const [id, n] = picks[0];
  log(`${id}：主圖 ${n}，開始自動完成`);
  const t0 = Date.now();
  const card = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/assets/characters', id, 'card.json'), 'utf8'));
  const hasMaster = card.poses && card.poses[0] && card.poses[0].master;
  if (!hasMaster && !run(['char', id, 'master', `--n=${n}`])) {
    log(`${id}：設主圖失敗，略過`);
    fs.appendFileSync(DONE, id + '\n');
    continue;
  }
  // ComfyUI 沒在跑時先啟動（自動完成的 --restart-comfy 只在它已經在跑時重開）
  const up = spawnSync('curl', ['-s', '-m', '3', 'http://127.0.0.1:8188/system_stats'], { encoding: 'utf8' });
  if (!/system/.test(up.stdout || '')) {
    log('ComfyUI 沒在跑，先啟動');
    spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/comfy-restart.ps1'], { cwd: ROOT, stdio: 'ignore', windowsHide: true, timeout: 8 * 60 * 1000 });
  }
  const ok = run(['char', id, 'auto', '--restart-comfy'], 3000);
  run(['char', id, 'qa']);
  log(
    `${id}：自動完成${ok ? '' : '（有錯誤，看上面的紀錄）'}，${((Date.now() - t0) / 60000).toFixed(0)} 分鐘`,
  );
  fs.appendFileSync(DONE, id + '\n');
}
log('第二段全部完成');
