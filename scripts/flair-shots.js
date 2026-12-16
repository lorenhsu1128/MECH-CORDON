// 人形機甲情境動作的連拍（docs/mech-flair-design.md）：在渲染風格實驗室的「動作展示」播指定的段落，
// 每隔一段時間拍一格，排成一張總表。
//   node scripts/flair-shots.js 三點著地 翻滾 [--n=12] [--t0=0] [--dt=0.25] [--cam=0～3] [--d=距離倍率] [--h=鏡頭高度] [--s=每格的縮放] [--cols=欄數] [--set=片段:關鍵影格:關節:值,值]
// 段落名稱只要包含就算；要先 npm run build；輸出 test-results/flair/<名稱>.jpg
/* global window, document, localStorage -- page.evaluate 的回呼在瀏覽器端執行 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const arg = (k, d) =>
  +(process.argv.find((a) => a.startsWith(`--${k}=`)) || `--${k}=${d}`).slice(k.length + 3);
const N = arg('n', 12),
  T0 = arg('t0', 0),
  DT = arg('dt', 0.25),
  CAM = arg('cam', 0),
  CD = arg('d', 1),
  CH = arg('h', NaN),
  SC = arg('s', 0.5), // 總表裡每一格的縮放
  COLS = arg('cols', 4);
// --set=片段:第幾個關鍵影格:關節:值,值,值（可以給很多個）：不重建就試片段的數值
const SETS = process.argv
  .filter((a) => a.startsWith('--set='))
  .map((a) => a.slice(6).split(':'))
  .map(([c, k, j, v]) => ({ c, k: +k, j, v: v.split(',').map(Number) }));
// --ctrl=設定:值（可以給很多個）：遊戲設定 mech_cordon_ctrl，例如 --ctrl=mbAnim:old 看舊的手寫動作；--tag＝輸出檔名的後綴
const CTRL = Object.fromEntries(
  process.argv.filter((a) => a.startsWith('--ctrl=')).map((a) => a.slice(7).split(':')),
);
const TAG = (process.argv.find((a) => a.startsWith('--tag=')) || '--tag=').slice(6);
const OUT = path.join(__dirname, '..', 'test-results', 'flair');
fs.mkdirSync(OUT, { recursive: true });
const W = 640,
  H = 440;
(async () => {
  const exe = [
    process.env.BENCH_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const url =
    'file:///' +
    path.resolve(__dirname, '..', 'dist', 'mech-cordon.html').split(path.sep).join('/') +
    '?test';
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.addInitScript((ctrl) => {
      window.Element.prototype.requestPointerLock = () => {}; // 不鎖住使用者的滑鼠
      localStorage.setItem('mech_cordon_map', 'industrial');
      localStorage.setItem('mech_cordon_variant', 'base');
      if (Object.keys(ctrl).length) {
        let c = {};
        try {
          c = JSON.parse(localStorage.getItem('mech_cordon_ctrl') || '{}');
        } catch (e) {}
        localStorage.setItem('mech_cordon_ctrl', JSON.stringify({ ...c, ...ctrl }));
      }
    }, CTRL);
    const errs = [];
    page.on('pageerror', (e) => errs.push(e.message));
    page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
      timeout: 60000,
    });
    await page.evaluate(() => {
      document.getElementById('titleTools')?.classList.add('on');
      document.getElementById('btnStyleLab').click();
    });
    await page.waitForFunction(() => window.__game.lab && window.__game.player, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    await page.evaluate(() => document.getElementById('labDemoBtn').click());
    await page.waitForTimeout(500);
    // 停住主迴圈，之後以固定的 dt 逐格推進
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      window.__pump = (sec, dt = 1 / 60) => {
        const g = window.__game;
        g.pumpDt = dt;
        for (let t = 0; t < sec - 1e-6; t += dt) {
          g.lastT = performance.now() - dt * 1000;
          g.loop();
        }
        g.pumpDt = 0;
      };
      for (const id of ['ui', 'labPanel', 'labDemo', 'labDemoCap']) {
        const el = document.getElementById(id);
        if (el) el.style.visibility = 'hidden';
      }
    });
    await page.waitForTimeout(300);
    if (SETS.length)
      await page.evaluate((sets) => {
        for (const { c, k, j, v } of sets) {
          const key = window.__flairClips[c].keys[k];
          if (key.p[j]) v.forEach((x, i) => (key.p[j][i] = x));
          else console.error('片段沒有這個關節：' + c + ':' + k + ':' + j);
        }
      }, SETS);
    for (const name of names) {
      const ok = await page.evaluate(
        ({ name, cam, cd, ch, t0 }) => {
          const g = window.__game,
            D = g.lab.demo;
          const list = [...document.querySelectorAll('#labDemoList button')].map((b) => b.textContent);
          const e = list.findIndex((n) => n.replace(/^\d+\.\s*/, '').trim() === name),
            i = e >= 0 ? e : list.findIndex((n) => n.includes(name)); // 名稱完全相同的優先
          if (i < 0) return null;
          D.auto = false;
          const A = [-Math.PI / 4, -Math.PI / 2, 0, Math.PI * 0.8];
          D.camA = A[cam] !== undefined ? A[cam] : cam;
          D.camD = 10 * cd;
          if (ch === ch) D.camH = ch;
          g.labDemoGo(i);
          window.__pump(Math.max(1 / 60, t0));
          return list[i];
        },
        { name, cam: CAM, cd: CD, ch: CH, t0: T0 },
      );
      if (!ok) {
        console.log('找不到段落：' + name);
        continue;
      }
      const shots = [];
      for (let k = 0; k < N; k++) {
        const buf = await page.screenshot({ type: 'jpeg', quality: 82 });
        shots.push('data:image/jpeg;base64,' + buf.toString('base64'));
        await page.evaluate((dt) => window.__pump(dt), DT);
      }
      const cols = Math.min(COLS, N);
      const sheet = await browser.newPage({
        viewport: { width: cols * (W * SC), height: Math.ceil(N / cols) * (H * SC) },
      });
      await sheet.setContent(
        `<body style="margin:0;background:#000;display:grid;grid-template-columns:repeat(${cols},${W * SC}px)">${shots
          .map(
            (s, k) =>
              `<div style="position:relative"><img src="${s}" width="${W * SC}" height="${H * SC}" style="display:block"><span style="position:absolute;left:4px;top:2px;color:#fff;font:11px monospace;text-shadow:0 0 3px #000">${(T0 + k * DT).toFixed(2)}</span></div>`,
          )
          .join('')}</body>`,
      );
      const file = path.join(
        OUT,
        `${ok.replace(/[^\w\u4e00-\u9fff]+/g, '_')}-c${CAM}${TAG ? '-' + TAG : ''}.jpg`,
      );
      await sheet.screenshot({ path: file, type: 'jpeg', quality: 88 });
      await sheet.close();
      console.log(ok + ' → ' + file);
    }
    if (errs.length) console.log('錯誤：\n' + [...new Set(errs)].slice(0, 10).join('\n'));
  } finally {
    await browser.close();
  }
})();
