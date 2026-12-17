// 暗黑式的尋路量測（docs/topdown-d4-design.md 第 3 期）：每個主題的每個變體（含交界）與每個地標各一張圖，
// 在每張圖上點「直線走不過去」的地面落點與高處的頂面，讓機體照尋路走過去（scripts/d4-path-lib.js）。
//   node scripts/d4-path-bench.js [industrial,grid086,…] [--ground=4] [--high=2] [--secs=15] [--only=3,5] [--tag=名稱]
//   要先 npm run build；亂數固定（--only＝只跑第幾張圖，失敗的落點附上路線與狀態）
//   輸出 test-results/d4-path/<tag>.md（每張圖一列、沒走到的落點列在最後）
/* global window, localStorage */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const { runD4Map, d4MapPlan } = require('./d4-path-lib.js');
const args = process.argv.slice(2);
const arg = (k, d) => {
  const a = args.find((x) => x.startsWith('--' + k + '='));
  return a ? a.slice(k.length + 3) : d;
};
const GROUND = +arg('ground', 4),
  HIGH = +arg('high', 2),
  SECS = +arg('secs', 15),
  TAG = arg('tag', 'all');
const only = (args.find((a) => !a.startsWith('--')) || '').split(',').filter(Boolean);
const OUT = path.join(__dirname, '..', 'test-results', 'd4-path');
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const exe = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const url =
    'file:///' +
    path.resolve(__dirname, '..', 'dist', 'mech-cordon.html').split(path.sep).join('/') +
    '?test&tile=32'; // tile＝參考點跟著玩家（和實際遊玩一樣；釘在第 0 格時格子邊上的坡道與地形會對不上）
  const rows = [],
    bad = [];
  const t0 = Date.now();
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.addInitScript(() => {
      window.Element.prototype.requestPointerLock = () => {};
      window.requestAnimationFrame = () => 0;
      // 固定的亂數（每張圖開頭重設）：同樣的參數每次產生同樣的地圖與落點
      let a = 1;
      Math.random = () => {
        a = (a + 0x6d2b79f5) >>> 0;
        let t = a;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
      };
      window.__reseed = (s) => (a = s >>> 0);
      localStorage.setItem('mech_cordon_ctrl', JSON.stringify({ topCtl: 'd4' }));
    });
    page.on('pageerror', (e) => console.log('頁面錯誤', e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
      timeout: 60000,
    });
    const plan = await d4MapPlan(page, only.length ? only : null);
    console.log(`共 ${plan.length} 張圖`);
    const pick = arg('only', '').split(',').filter(Boolean).map(Number);
    let ran = 0;
    for (const [i, m] of plan.entries()) {
      if (pick.length && !pick.includes(i + 1)) continue;
      // 同一個頁面連續開很多次任務會用光記憶體：每 12 張圖重新載入
      if (++ran % 12 === 0) {
        await page.goto(url);
        await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
          timeout: 60000,
        });
      }
      // --smoke：和冒煙測試 testTopD4Maps 同樣的亂數（只跑一個主題時，編號＝那個主題裡的第幾張）
      const SM = !!arg('smoke', '');
      await page.evaluate((s) => window.__reseed(s), (SM ? 5200 : 9100) + i);
      const r = await runD4Map(page, {
        ...m,
        ground: GROUND,
        high: HIGH,
        secs: SECS,
        seed: (SM ? 300 : 1000) + i,
        trace: arg('trace', '') === '' ? -1 : +arg('trace', -1),
        probe: arg('probe', '') ? JSON.parse(arg('probe', '')) : null,
        stack: !!arg('stack', ''),
      });
      const L = r.res || [];
      const ok = L.filter((x) => x.ok).length,
        legit = L.filter((x) => !x.ok && x.legit).length,
        fail = L.filter((x) => !x.ok && !x.legit);
      const row = {
        map: `${r.theme}／${r.variant || 'base'}${r.landmark ? '＋' + r.landmark : ''}`,
        n: L.length,
        ok,
        legit,
        fail: fail.length,
        high: L.filter((x) => x.k === 'high').length,
        jumps: L.reduce((a, x) => a + x.jumps, 0),
        stuck: L.reduce((a, x) => a + x.stuck, 0),
        t: L.length ? (L.reduce((a, x) => a + x.t, 0) / L.length).toFixed(1) : '-',
        planMs: Math.max(0, ...L.map((x) => x.planMs)).toFixed(1),
        err: r.err ? r.err + JSON.stringify(r.dbg || '') : '',
      };
      rows.push(row);
      for (const f of fail) bad.push({ map: row.map, ...f });
      if (r.probe) console.log(JSON.stringify(r.probe, null, 0));
      if (r.trace && r.trace.length) for (const t of r.trace) console.log('  ', JSON.stringify(t));
      console.log(`[${i + 1}/${plan.length}]`, JSON.stringify(row), fail.length ? JSON.stringify(fail) : '');
    }
  } finally {
    await browser.close();
  }
  const sum = (k) => rows.reduce((a, r) => a + r[k], 0);
  const md = [
    `# 暗黑式的尋路量測（${TAG}）`,
    '',
    `每張圖：地面上直線走不過去的落點 ${GROUND} 個＋高處的頂面 ${HIGH} 個，最多走 ${SECS} 秒；` +
      '走到＝水平 9 m、高度 6 m 以內；到不了＝停在最接近的地方而且再搜尋也到不了。',
    '',
    `合計 ${rows.length} 張圖、${sum('n')} 個落點：走到 ${sum('ok')}、到不了 ${sum('legit')}、**失敗 ${sum('fail')}**；` +
      `耗時 ${((Date.now() - t0) / 60000).toFixed(1)} 分`,
    '',
    '| 地圖 | 落點 | 走到 | 到不了 | 失敗 | 高處 | 跳躍 | 卡住 | 平均秒數 | 最慢的搜尋 ms | 備註 |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
    ...rows.map(
      (r) =>
        `| ${r.map} | ${r.n} | ${r.ok} | ${r.legit} | ${r.fail} | ${r.high} | ${r.jumps} | ${r.stuck} | ${r.t} | ${r.planMs} | ${r.err} |`,
    ),
    '',
    '## 失敗的落點',
    '',
    ...bad.map((b) => `- ${b.map}：${JSON.stringify(b)}`),
    '',
  ].join('\n');
  fs.writeFileSync(path.join(OUT, TAG + '.md'), md);
  console.log(md.split('\n').slice(0, 6).join('\n'));
})();
