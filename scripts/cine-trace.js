// 過場的時間線追蹤（docs/cine-redesign-design.md 的「序章剩下的卡頓」）：播一段過場，記錄每個 3D 場景
// 建立／預熱／釋放／提前建／停下來建的時間與 JS 記憶體，以及每次卡頓（≥ 50 ms）發生在哪一鏡、那一格做了什麼。
//   node scripts/cine-trace.js p1 [--tag=名稱]   要先 npm run build；結果 test-results/cine-trace-<鍵>-<tag>.json
/* global window, requestAnimationFrame -- page.evaluate 的回呼在瀏覽器端執行 */
const fs = require('fs');
const path = require('path');
const { launch } = require('./perf-lib');
const KEY = process.argv[2] || 'p1';
const TAG = (process.argv.find((a) => a.startsWith('--tag=')) || '--tag=now').slice(6);
(async () => {
  const browser = await launch();
  const url =
    'file:///' +
    path.resolve(__dirname, '..', 'dist', 'mech-cordon.html').split(path.sep).join('/') +
    '?test';
  try {
    const page = await (await browser.newContext({ viewport: { width: 1600, height: 900 } })).newPage();
    page.on('pageerror', (e) => console.log('頁面錯誤', e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
      timeout: 60000,
    });
    const r = await page.evaluate(
      (key) =>
        new Promise((done) => {
          const g = window.__game;
          const T0 = performance.now();
          const mem = () =>
            performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0;
          const ev = [];
          let cur = null; // 這一格做了什麼
          const log = (n, x) => {
            const c = g.cine;
            const e = {
              n,
              at: +((performance.now() - T0) / 1000).toFixed(2),
              t: c && c.started ? +c.t.toFixed(2) : null,
              mem: mem(),
              ...x,
            };
            ev.push(e);
            if (cur) cur.push(n);
          };
          const wrap = (name, info) => {
            const f = g[name];
            g[name] = function (...a) {
              const t = performance.now();
              const res = f.apply(this, a);
              const fin = () =>
                log(name, { ms: Math.round(performance.now() - t), ...(info ? info(a, res) : {}) });
              if (res && typeof res.then === 'function') res.then(fin, fin);
              else fin();
              return res;
            };
          };
          const spec = (S) =>
            S ? [S.k, S.theme || S.kind || '', S.variant || '', S.seed || ''].join(':') : '';
          wrap('cineMakeSet', (a) => ({ s: spec(a[1]) }));
          wrap('cineResOk', (a, res) => ({
            ok: res,
            est: g.cine && g.cineMemEst ? Math.round(g.cineMemEst(g.cine, a[1]) / 1048576) : null,
            base: g.cine ? Math.round((g.cine.memBase || 0) / 1048576) : null,
          }));
          wrap('cineWarmSet', (a) => ({ s: a[1] && spec(a[1].spec) }));
          wrap('cineSetFree', (a) => ({ s: a[0] && spec(a[0].spec) }));
          wrap('cineAheadBuild', (a) => ({ s: spec(a[1].S), shot: a[1].i }));
          wrap('cineHoldBuild', (a) => ({ s: '' }));
          wrap('cineUploadSet', (a) => ({ s: a[0] && spec(a[0].spec) }));
          // 每一格的 JS 時間：cineTick（含演員、事件）、renderMain（送出繪製）、cineAddActor（生成演員）
          const fr = { tick: 0, rend: 0, act: 0 };
          for (const [nm, k] of [
            ['cineTick', 'tick'],
            ['renderMain', 'rend'],
            ['cineAddActor', 'act'],
          ]) {
            const f = g[nm];
            g[nm] = function (...a) {
              const t = performance.now();
              try {
                return f.apply(this, a);
              } finally {
                fr[k] += performance.now() - t;
              }
            };
          }
          let started = 0,
            last = 0,
            shot = -1;
          const gaps = [];
          g.cinePlay(key, () => {});
          const tick = (now) => {
            const c = g.cine;
            if (!c) return done({ ev, gaps, prep: started ? (started - T0) / 1000 : 0 });
            if (c.shot !== shot) {
              shot = c.shot;
              if (c.started) log('shot', { i: shot, set: spec(g.cineSetSpec(c, c.def.shots[shot].set)) });
            }
            if (c.started && !started) {
              started = now;
              last = now;
              log('start', { prep: c.prepInfo });
            } else if (started) {
              const gap = now - last;
              if (gap >= 50)
                gaps.push({
                  ms: Math.round(gap),
                  t: +c.t.toFixed(2),
                  shot: c.shot,
                  tick: Math.round(fr.tick),
                  rend: Math.round(fr.rend),
                  act: Math.round(fr.act),
                });
              last = now;
            }
            cur = [];
            fr.tick = fr.rend = fr.act = 0;
            if (started && c.t >= c.def.dur - 0.4) return done({ ev, gaps, prep: (started - T0) / 1000 });
            requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        }),
      KEY,
    );
    const out = path.join(__dirname, '..', 'test-results', `cine-trace-${KEY}-${TAG}.json`);
    fs.writeFileSync(out, JSON.stringify(r, null, 1));
    console.log(`準備 ${r.prep.toFixed(1)} 秒、卡頓 ${r.gaps.length} 次`);
    for (const e of r.ev) if (e.n !== 'shot') console.log(JSON.stringify(e));
    console.log('--- 卡頓（前 15）');
    for (const x of [...r.gaps].sort((a, b) => b.ms - a.ms).slice(0, 15)) console.log(JSON.stringify(x));
  } finally {
    await browser.close();
  }
})();
