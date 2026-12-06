/* global process, console */
// 立繪第三段：品管之後的重做（docs/boss-pilot-design.md 第 8 節、docs/portrait-qa-workflow.md）
//   node scripts/pilot-portraits/stage-c.mjs flags    照 qa-plan.json 改角色卡：保留指示 keepAll／keepBase、不眨眼、眼鏡、嘴框放大
//   node scripts/pilot-portraits/stage-c.mjs bases    qa-plan.json 的 bases：每張表情底圖產 3 張候選（之後看候選表、寫 qa-bases.txt）
//   node scripts/pilot-portraits/stage-c.mjs frames   qa-bases.txt 選定底圖 → 清掉要重做的影格（qa-redo.txt 與換了底圖的表情）→ 自動完成 → 量測
// 和 stage-b.mjs 一樣：每位重開 ComfyUI、記憶體看守、伺服器沒開時等、出錯接著做（最多 4 次）；
// 做完的記在 tools/charwork/_pilots-stageC-<步驟>.done，停掉再跑會接著做
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const HERE = path.dirname(fileURLToPath(import.meta.url));
const MODE = process.argv[2];
const PLAN = JSON.parse(fs.readFileSync(path.join(HERE, 'qa-plan.json'), 'utf8'));
const CODE = PLAN['_keepBase 代號'];
const DONE = path.join(ROOT, `tools/charwork/_pilots-stageC-${MODE}.done`);
const LOG = path.join(ROOT, 'tools/charwork/_pilots-stageC.log');
if (!process.env.COMFY_EXTRA_ARGS) process.env.COMFY_EXTRA_ARGS = '--cache-none --disable-pinned-memory';
const log = (s) => {
  const line = `[${new Date().toTimeString().slice(0, 8)}] ${s}`;
  console.log(line);
  fs.appendFileSync(LOG, line + '\n');
};
const cardPath = (id) => path.join(ROOT, 'src/assets/characters', id, 'card.json');
const readCard = (id) => JSON.parse(fs.readFileSync(cardPath(id), 'utf8'));
const writeCard = (id, c) => fs.writeFileSync(cardPath(id), JSON.stringify(c, null, 2) + '\n');
const FRAMES = ['e1', 'e2', 'm1', 'm2', 'm3'];

if (MODE === 'flags') {
  const ids = new Set(
    ['keepAll', 'glasses', 'noBlink', 'keepBase', 'widenMouth'].flatMap((k) => Object.keys(PLAN[k])),
  );
  for (const id of ids) {
    const c = readCard(id);
    const P = c.poses[0];
    if (PLAN.keepAll[id]) P.keepAll = PLAN.keepAll[id];
    if (id in PLAN.glasses) c.glasses = PLAN.glasses[id];
    if (PLAN.noBlink[id]) P.noBlink = [...new Set([...(P.noBlink || []), ...PLAN.noBlink[id]])];
    for (const [ex, t] of Object.entries(PLAN.keepBase[id] || {})) {
      const txt = t.split(' ').every((w) => CODE[w])
        ? t
            .split(' ')
            .map((w) => CODE[w])
            .join(' ')
        : t;
      (P.ex[ex] ||= { cands: [], pick: null }).keepBase = txt;
    }
    // 嘴框放大（說話的嘴超出表情自己的嘴框，邊緣被切成方塊接縫）：寬 ×1.4、高 ×1.35，中心不變
    for (const ex of PLAN.widenMouth[id] || []) {
      const s = P.ex[ex] || {};
      const b = s.mb || P.boxes.mouth;
      if (!b || s.mbWide) continue;
      const [x, y, w, h] = b;
      const W = Math.round(w * 1.4),
        H = Math.round(h * 1.35);
      s.mb = [Math.round(x + w / 2 - W / 2), Math.round(y + h / 2 - H / 2), W, H];
      s.mbWide = true;
      s.mbDone = true;
      P.ex[ex] = s;
    }
    writeCard(id, c);
    log(`${id}：旗標`);
  }
  process.exit(0);
}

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
spawn(process.execPath, [path.join(HERE, 'mem-guard.mjs'), String(process.pid)], {
  cwd: ROOT,
  stdio: 'ignore',
  windowsHide: true,
}).unref();
const serverUp = () =>
  /ok|true|\{/.test(
    spawnSync('curl', ['-s', '-m', '3', 'http://127.0.0.1:80/health'], { encoding: 'utf8' }).stdout || '',
  );
const listOf = (f) => (fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split(/\s+/).filter(Boolean) : []);
const lines = (f) =>
  fs.existsSync(f)
    ? fs
        .readFileSync(f, 'utf8')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.startsWith('#'))
        .map((l) => l.split(/\s+/))
    : [];
// 出錯時接著做，最多 4 次（每次重開 ComfyUI）
function attempt(id, args) {
  for (let k = 0; k < 4; k++) {
    if (!serverUp()) {
      log('遊戲伺服器（server.js）沒有在執行，等它開');
      while (!serverUp()) nap(30);
    }
    if (!restartComfy()) continue;
    if (run(args, 3000)) return true;
    log(`${id}：出錯（第 ${k + 1} 次）`);
  }
  return false;
}

let todo;
if (MODE === 'bases') {
  todo = Object.entries(PLAN.bases).map(([id, exs]) => ({
    id,
    args: ['char', id, 'var', `--key=${exs.join(',')}`, '--n=3'],
  }));
} else if (MODE === 'frames') {
  // 1. 選定的新底圖：qa-bases.txt「<角色> <表情> <候選表的編號>」（0＝留著原本的底圖）
  const basePicks = lines(path.join(HERE, 'qa-bases.txt'));
  const redo = lines(path.join(HERE, 'qa-redo.txt'));
  const ids = [...new Set(redo.map((x) => x[0]))];
  todo = ids.map((id) => ({ id, args: ['char', id, 'auto', '--n=2'] }));
  const doneSet = new Set(listOf(DONE));
  for (const id of ids) {
    if (doneSet.has(id)) continue;
    const c = readCard(id);
    if (c.poses[0].stageC) continue; // 已經清過（停掉再跑）
    const changed = [];
    for (const [cid, ex, n] of basePicks) {
      if (cid !== id || n === '0') continue;
      if (!run(['char', id, 'pick', `p1:${ex}=${n}`])) log(`${id}：選底圖 ${ex}=${n} 失敗`);
      changed.push(ex);
    }
    const c2 = readCard(id);
    const P = c2.poses[0];
    const nb = new Set(P.noBlink || []);
    const clear = (key) => {
      const s = P.ex[key];
      if (!s) return;
      s.pick = null;
      delete s.v2;
      delete s.skip;
    };
    for (const ex of changed) {
      const s = P.ex[ex];
      if (!s.mbWide) {
        delete s.mb;
        delete s.mbDone;
      }
      for (const f of FRAMES) clear(`${ex}.${f}`);
    }
    for (const [cid, key] of redo) {
      if (cid !== id || !key.includes('.')) continue;
      const [ex, f] = key.split('.');
      if (f[0] === 'e' && nb.has(ex)) continue;
      clear(key);
    }
    P.stageC = Date.now();
    writeCard(id, c2);
    log(`${id}：換底圖 ${changed.join(',') || '—'}，清掉要重做的影格`);
  }
} else {
  console.log('用法：stage-c.mjs flags|bases|frames');
  process.exit(1);
}

for (const { id, args } of todo) {
  if (listOf(DONE).includes(id)) continue;
  const t0 = Date.now();
  log(`${id}：開始（${MODE}）`);
  const ok = attempt(id, args);
  if (MODE === 'frames') run(['char', id, 'qa']);
  log(`${id}：${ok ? '完成' : '失敗四次，略過'}，${((Date.now() - t0) / 60000).toFixed(0)} 分鐘`);
  if (ok) fs.appendFileSync(DONE, id + '\n');
}
log(`第三段（${MODE}）全部完成`);
