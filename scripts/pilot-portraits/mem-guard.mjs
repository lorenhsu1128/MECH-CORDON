/* global process, console, fetch, setInterval */
// 記憶體看守（立繪批次 stage-b.mjs 啟動時一起開）：32 GB 的電腦跑 Qwen-Image-Edit 時 ComfyUI 吃到約 18 GB，
// 主記憶體用光會讓整台電腦卡死（2026-12-04 當機一次）。每 3 秒看一次可用的主記憶體：
//   低於 SOFT（預設 2500 MB）→ 叫 ComfyUI 清掉快取（/free，最多每分鐘一次）
//   連續兩次低於 HARD（預設 1000 MB）→ 直接關掉 ComfyUI 的 python（批次會重開 ComfyUI、自動完成從進度接著做）
// node scripts/pilot-portraits/mem-guard.mjs [父程序 pid]：父程序結束時自己結束；紀錄 tools/charwork/_memguard.log
import { spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const LOG = path.join(ROOT, 'tools/charwork/_memguard.log');
const SOFT = +(process.env.MEMGUARD_SOFT || 2500);
const HARD = +(process.env.MEMGUARD_HARD || 1000);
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
let lastFree = 0,
  low = 0,
  min = 1e9,
  lastRep = Date.now();
log(`開始看守（SOFT ${SOFT} MB、HARD ${HARD} MB${parent ? `、父程序 ${parent}` : ''}）`);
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
    if (++low >= 2) {
      log(`可用記憶體 ${mb} MB，關掉 ComfyUI`);
      spawnSync('powershell', ['-NoProfile', '-Command', KILL], { stdio: 'ignore', windowsHide: true });
      low = 0;
    }
    return;
  }
  low = 0;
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
