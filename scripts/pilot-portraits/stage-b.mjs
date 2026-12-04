/* global process, console */
// 立繪第二段：照 picks.txt（「<id> <主圖編號>」一行一位）設主圖 → 自動完成（表情、眨眼、嘴型、發佈）→ 量測
// node scripts/pilot-portraits/stage-b.mjs（做完的角色記在 tools/charwork/_pilots-stageB.done，失敗兩次的記在 .failed；
// 停掉再跑會接著做；picks.txt 可以邊跑邊加，全部挑完時放一個 picks.final）
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const DONE = path.join(ROOT, 'tools/charwork/_pilots-stageB.done');
const FAILED = path.join(ROOT, 'tools/charwork/_pilots-stageB.failed');
const LOG = path.join(ROOT, 'tools/charwork/_pilots-stageB.log');
// ComfyUI 的主記憶體上限（scripts/comfy-start.js 的 COMFY_EXTRA_ARGS）：32 GB 的電腦不設時 Qwen＋NoobAI 吃到 17.8 GB 而掛掉
if (!process.env.COMFY_EXTRA_ARGS) process.env.COMFY_EXTRA_ARGS = '--cache-none --disable-pinned-memory --reserve-vram 2.5';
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
  return r.status === 0 && !/fetch failed|沒有在執行/.test(out);
};
const nap = (s) => spawnSync(process.execPath, ['-e', `setTimeout(() => {}, ${s * 1000})`]);
const comfyUp = () =>
  /system/.test(
    spawnSync('curl', ['-s', '-m', '3', 'http://127.0.0.1:8188/system_stats'], { encoding: 'utf8' }).stdout ||
      '',
  );
// 每個角色開始前重開 ComfyUI（顯示卡記憶體不會越吃越多）：先關掉、等埠真的關了再啟動、連續三次回應才算好。
// 不用自動完成的 --restart-comfy：comfy-restart.ps1 在舊的程序還沒完全結束時就判斷「已啟動」，
// 接著舊的程序死掉，自動完成的第一個請求就 fetch failed（2026-12-04）
const KILL =
  "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -like '*ComfyUI*main.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }; " +
  "Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -like '*comfy-start.js*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }";
function restartComfy() {
  spawnSync('powershell', ['-NoProfile', '-Command', KILL], { stdio: 'ignore', windowsHide: true });
  for (let i = 0; i < 60 && comfyUp(); i++) nap(2);
  spawnSync(
    'powershell',
    ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', 'scripts/comfy-restart.ps1'],
    {
      cwd: ROOT,
      stdio: 'ignore',
      windowsHide: true,
      timeout: 8 * 60 * 1000,
    },
  );
  let ok = 0;
  for (let i = 0; i < 90 && ok < 3; i++) {
    ok = comfyUp() ? ok + 1 : 0;
    nap(3);
  }
  log(ok >= 3 ? 'ComfyUI 重開好了' : 'ComfyUI 重開失敗');
  return ok >= 3;
}
// 記憶體看守（mem-guard.mjs）：主記憶體快用光時清 ComfyUI 的快取或關掉它，不讓整台電腦卡死
spawn(process.execPath, [path.join(HERE, 'mem-guard.mjs'), String(process.pid)], {
  cwd: ROOT,
  stdio: 'ignore',
  windowsHide: true,
}).unref();
// 標框、自動完成要透過遊戲的區網伺服器寫檔（開發模式的 server.js）：重開機後沒開時 fetch failed，先等它
const serverUp = () =>
  /ok|true|\{/.test(
    spawnSync('curl', ['-s', '-m', '3', 'http://127.0.0.1:80/health'], { encoding: 'utf8' }).stdout || '',
  );
const listOf = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(/\s+/).filter(Boolean) : []);
for (;;) {
  const done = new Set([...listOf(DONE), ...listOf(FAILED)]);
  const picks = fs
    .readFileSync(path.join(HERE, 'picks.txt'), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim().split(/\s+/))
    .filter((x) => x.length === 2 && !done.has(x[0]));
  if (!picks.length) {
    if (fs.existsSync(path.join(HERE, 'picks.final'))) break; // 全部挑完、全部做完
    nap(60); // 等新的挑選
    continue;
  }
  // 框（boxes.txt：「<id> 臉 眼睛 嘴 [flag 的參數…]」；這台電腦沒有自動標框的偵測模型）：還沒量的先跳過、等量好
  const boxes = Object.fromEntries(
    fs
      .readFileSync(path.join(HERE, 'boxes.txt'), 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim() && !l.startsWith('#'))
      .map((l) => l.trim().split(/\s+/))
      .map((x) => [x[0], x.slice(1)]),
  );
  const next = picks.find((x) => boxes[x[0]]);
  if (!next) {
    nap(60);
    continue;
  }
  if (!serverUp()) {
    log('遊戲伺服器（server.js）沒有在執行，等它開');
    while (!serverUp()) nap(30);
  }
  const [id, n] = next;
  log(`${id}：主圖 ${n}，開始自動完成`);
  const t0 = Date.now();
  const card = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/assets/characters', id, 'card.json'), 'utf8'));
  const hasMaster = card.poses && card.poses[0] && card.poses[0].master;
  if (!hasMaster && !run(['char', id, 'master', `--n=${n}`])) {
    log(`${id}：設主圖失敗，略過`);
    fs.appendFileSync(FAILED, id + '\n');
    continue;
  }
  const [face, eyes, mouth, ...flags] = boxes[id];
  run(['char', id, 'box', `--face=${face}`, `--eyes=${eyes}`, `--mouth=${mouth}`]);
  if (flags.length) run(['char', id, 'flag', ...flags]);
  let ok = false;
  // 每格的候選 2 張（預設 3）：RTX 4070 一張 Qwen 改圖約 1 分鐘，3 張時一位約 3 小時；量測都不合格時自動完成會加強指示再一輪
  // 出錯時接著做（自動完成停掉再跑會接著做），最多 4 次；ComfyUI 的錯誤紀錄（重開時會被覆蓋）先抄到批次的紀錄
  for (let k = 0; k < 4 && !ok; k++) {
    if (!restartComfy()) continue;
    ok = run(['char', id, 'auto', '--n=2'], 3000);
    if (!ok) {
      log(`${id}：自動完成出錯（第 ${k + 1} 次）`);
      const ce = path.join(process.env.TEMP || '', 'comfy.err.log');
      if (fs.existsSync(ce)) {
        // 整份留在 test-results/（gitignore）：錯誤的開頭（Windows fatal exception…）在很前面
        const keep = path.join(ROOT, 'test-results', `comfy-crash-${id}-${Date.now()}.log`);
        fs.mkdirSync(path.dirname(keep), { recursive: true });
        fs.copyFileSync(ce, keep);
        const L = fs.readFileSync(ce, 'utf8').split(/\r?\n/);
        const i = L.findIndex(
          (l) => /fatal|Fatal|Error|error:/.test(l) && !/Failed to remove temp|triton/.test(l),
        );
        fs.appendFileSync(
          LOG,
          (i >= 0 ? L.slice(i, i + 6) : L.slice(-8)).join('\n') + `\n（全文：${keep}）\n`,
        );
      }
    }
  }
  run(['char', id, 'qa']);
  log(`${id}：自動完成${ok ? '' : '失敗四次，略過'}，${((Date.now() - t0) / 60000).toFixed(0)} 分鐘`);
  fs.appendFileSync(ok ? DONE : FAILED, id + '\n');
}
log('第二段全部完成');
