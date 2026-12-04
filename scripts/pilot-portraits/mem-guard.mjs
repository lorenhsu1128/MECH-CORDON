/* global process, console, fetch, setInterval */
// 記憶體看守（立繪批次 stage-b.mjs 啟動時一起開）：32 GB 的電腦跑 Qwen-Image-Edit 時 ComfyUI 吃到約 18 GB，
// 主記憶體用光會讓整台電腦卡死（2026-12-04 當機一次）。每 3 秒看一次可用的主記憶體：
//   低於 SOFT（預設 2500 MB）→ 叫 ComfyUI 清掉快取（/free，最多每分鐘一次）
//   連續 60 秒低於 HARD（預設 600 MB）或連續兩次低於 CRIT（預設 150 MB）→ 直接關掉 ComfyUI 的 python
//   （批次會重開 ComfyUI、自動完成從進度接著做）。每張圖開始、模型初始化時會有幾秒掉到 200 MB 左右的尖峰
//   （讀進來的 GGUF 是可以丟掉的檔案頁），撐得過去；剛開機時模型檔不在快取裡、從磁碟讀要 20 秒以上（2026-12-05 被 15 秒、30 秒的門檻誤關：載入時 ComfyUI 私有約 19 GB，分頁檔有 64 GB，換出別的程式幾十秒不會卡死）。
//   卡死整台電腦的是長時間不夠，所以看持續的時間
// node scripts/pilot-portraits/mem-guard.mjs [父程序 pid]：父程序結束時自己結束；紀錄 tools/charwork/_memguard.log
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOG = path.join(ROOT, 'tools/charwork/_memguard.log');
const SOFT = +(process.env.MEMGUARD_SOFT || 2500);
const HARD = +(process.env.MEMGUARD_HARD || 600);
const CRIT = +(process.env.MEMGUARD_CRIT || 150);
const parent = +process.argv[2] || 0;
const log = (s) => {
  const line = `[${new Date().toTimeString().slice(0, 8)}] ${s}`;
  console.log(line);
  fs.appendFileSync(LOG, line + '\n');
};
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const KILL =
  "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -like '*ComfyUI*main.py*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force }";
const comfyPriv = () =>
  (
    spawnSync(
      'powershell',
      [
        '-NoProfile',
        '-Command',
        "Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'python*' -and $_.CommandLine -like '*main.py*' } | ForEach-Object { (Get-Process -Id $_.ProcessId).PrivateMemorySize64 } | Measure-Object -Maximum | ForEach-Object { [int]($_.Maximum / 1MB) }",
      ],
      { encoding: 'utf8', windowsHide: true },
    ).stdout || ''
  ).trim() || '?';
let lastFree = 0,
  low = 0,
  crit = 0,
  min = 1e9,
  lastRep = Date.now();
log(`開始看守（SOFT ${SOFT} MB、HARD ${HARD} MB、CRIT ${CRIT} MB${parent ? `、父程序 ${parent}` : ''}）`);
setInterval(async () => {
  if (parent && !alive(parent)) {
    log('父程序結束，看守結束');
    process.exit(0);
  }
  const mb = Math.round(os.freemem() / 1048576);
  min = Math.min(min, mb);
  if (Date.now() - lastRep > 10 * 60 * 1000) {
    log(`這 10 分鐘最低的可用記憶體 ${min} MB`);
    min = 1e9;
    lastRep = Date.now();
  }
  if (mb < HARD) {
    low++;
    crit = mb < CRIT ? crit + 1 : 0;
    if (low === 1) log(`可用記憶體 ${mb} MB（ComfyUI 私有 ${comfyPriv()} MB）`);
    if (low >= 20 || crit >= 2) {
      log(`可用記憶體 ${mb} MB 已經 ${low * 3} 秒，關掉 ComfyUI`);
      spawnSync('powershell', ['-NoProfile', '-Command', KILL], { stdio: 'ignore', windowsHide: true });
      low = crit = 0;
    }
    return;
  }
  low = crit = 0;
  if (mb < SOFT && Date.now() - lastFree > 60000) {
    lastFree = Date.now();
    try {
      await fetch('http://127.0.0.1:8188/free', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ free_memory: true }),
      });
      log(`可用記憶體 ${mb} MB，叫 ComfyUI 清快取`);
    } catch {
      /* ComfyUI 沒在跑 */
    }
  }
}, 3000);
