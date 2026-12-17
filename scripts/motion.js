// 動作工坊的命令列（docs/motion-workshop-design.md 第 3.6 節）：和網頁同一份資料（透過執行中的 mech-cordon-server，npm start）。
// 生成、擬合、修整、輸出都在網頁裡算，所以這裡開一個無頭瀏覽器操作 /motion/（window.__motion），結果和網頁相同。
//
//   node scripts/motion.js projects
//   node scripts/motion.js list [--p=專案]
//   node scripts/motion.js new <id> [--p] [--name=名稱] [--src=flair:vault | --keys=<檔案.js|.json>[:鍵]] [--T=秒] [--force]
//       --keys：module.exports／JSON＝一個片段 { name, T, keys:[{ t, e, p, root? }] } 或 { 鍵: 片段 }（scripts/mb-src/ 的格式）
//   node scripts/motion.js show <id> [--p]
//   node scripts/motion.js set <id> [--p] [--loop=1|0] [--stride=前,右,轉向] [--foot=1|0] [--clamp=1|0] [--mask=arms:keys,head:gen]
//       [--warp=1|0] [--ts=放慢] [--T=秒]
//   node scripts/motion.js gen <id> [--p] [--variants=time,long,auto]       生成（WSL 的 MotionBricks；版本照網頁的規則）
//   node scripts/motion.js check <id> [--p] [--sheet=<檔案.png>] [--n=8]     品質指標＋總表（n 格）
//   node scripts/motion.js photo <id> <圖檔> [--p] [--key=第幾個（從 1）] [--mirror] [--fast] [--points=JSON] [--shot=png]
//        照片的姿勢 → 關鍵影格（預設 SAM 3D Body；--fast＝瀏覽器的 MediaPipe；--points＝修正的 2D 點 {MHR70 編號: [x, y]} 重推；
//        --shot＝存下點的預覽）
//   node scripts/motion.js text <id> "<英文描述>" [--p] [--T=秒（1～10）] [--name=名稱] [--tol=疏|標準|密] [--seed=整數] [--force]
//       文字描述 → WSL 的 Kimodo → 關鍵姿勢＋整段的版本（「A person …」開頭；中文先改寫成英文）
//   node scripts/motion.js video <id> <影片> [--p] [--step=0.5] [--mirror] [--fast]  影片 → 一串關鍵影格（取代原本的）
//   node scripts/motion.js out <id> [--p] --game=<鍵> [--step=2] [--speed=1] [--split] [--gmask=armR,armL] [--arms]
//       寫進 src/render/mb-clips.js（MECH CORDON）；--gmask＝遊戲播的時候不播的群組（改用同名的手寫片段），--arms＝只動手臂的片段
//   node scripts/motion.js out <id> [--p] --glb=<檔> | --bvh=<檔> | --json=<檔> [--fps=30] [--move]   人形專案的輸出
//
// 共用：--host=http://localhost:80（沒給時照 mech-cordon-server.json 的 port）、--show（顯示瀏覽器視窗）
/* global window, document, MotionRig -- page.evaluate 的回呼在瀏覽器端執行 */
'use strict';
const fs = require('fs'),
  path = require('path');

const ROOT = path.join(__dirname, '..');
const argv = process.argv.slice(2);
const pos = argv.filter((a) => !a.startsWith('--'));
const opt = Object.fromEntries(
  argv
    .filter((a) => a.startsWith('--'))
    .map((a) => {
      const i = a.indexOf('=');
      return i < 0 ? [a.slice(2), true] : [a.slice(2, i), a.slice(i + 1)];
    }),
);
const cmd = pos[0];
const P = opt.p || 'mech_cordon';

function host() {
  if (opt.host) return String(opt.host).replace(/\/$/, '') + '/';
  let port = 80;
  try {
    port = JSON.parse(fs.readFileSync(path.join(ROOT, 'mech-cordon-server.json'), 'utf8')).port || 80;
  } catch (e) {
    // 沒有設定檔：預設 80
  }
  return `http://localhost${port === 80 ? '' : ':' + port}/`;
}
const H = host();
async function api(u, o = {}) {
  let r;
  try {
    r = await fetch(H + u.replace(/^\//, ''), {
      method: o.method || (o.body ? 'POST' : 'GET'),
      headers: o.body ? { 'Content-Type': 'application/json' } : {},
      body: o.body ? JSON.stringify(o.body) : undefined,
    });
  } catch (e) {
    throw new Error(`連不到伺服器 ${H}（先 npm start；或用 --host=）`);
  }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || `HTTP ${r.status}`);
  return j;
}
const enc = encodeURIComponent;

// ───────── 無頭瀏覽器 ─────────
let browser = null,
  page = null;
async function openPage() {
  if (page) return page;
  const { chromium } = require('playwright-core');
  const exe = [
    process.env.BENCH_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((p) => p && fs.existsSync(p));
  browser = await chromium.launch({
    executablePath: exe,
    headless: !opt.show,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => console.error('[網頁] ' + e.message));
  await page.goto(`${H}motion/#${P}`);
  await page.waitForFunction(
    (p) =>
      window.__motion && window.__motion.sk && window.__motion.st.proj === p && !window.__motion.st.switching,
    P,
    { timeout: 60000 },
  );
  return page;
}
async function openMotion(id) {
  const pg = await openPage();
  await pg.evaluate((id) => window.__motion.open(id), id);
  await pg.waitForFunction((id) => window.__motion.st.cur && window.__motion.st.cur.motion.id === id, id);
  return pg;
}
async function done() {
  if (browser) await browser.close();
}

// ───────── 指令 ─────────
async function loadKeys(spec) {
  const [file, key] = spec.split(/:(?=[^\\/:]+$)/);
  const f = path.resolve(file);
  const raw = f.endsWith('.json') ? JSON.parse(fs.readFileSync(f, 'utf8')) : require(f);
  if (raw.keys) return raw;
  const ks = Object.keys(raw);
  const k = key || ks[0];
  if (!raw[k]) throw new Error(`${file} 裡沒有 ${k}（有 ${ks.join('、')}）`);
  return raw[k];
}
const fmtQ = (q) => {
  if (!q) return '（還沒生成）';
  const n = { err: '擬合誤差', slide: '腳滑', pen: '穿地', over: '超出上下限', jit: '抖動' };
  return (
    `品質 ${q.score}（${q.n} 格）\n` +
    Object.keys(n)
      .map((k) => `  ${n[k]}：最大 ${q.sum[k].max.toFixed(3)}、${q.sum[k].bad} 格超過注意的門檻`)
      .join('\n')
  );
};

const CMDS = {
  async projects() {
    const r = await api('api/motion/state');
    for (const p of r.projects) console.log(`${p.id}\t${p.name || ''}\t${(p.rig && p.rig.kind) || ''}`);
    console.log(
      `推論：${r.fake ? '假推論（測試）' : r.worker.ready ? '就緒' : r.worker.starting ? '啟動中' : '沒有啟動'}`,
    );
  },
  async list() {
    const r = await api(`api/motion/motions?p=${enc(P)}`);
    for (const m of r.items)
      console.log(`${m.id}\t${m.name}\t${m.keys} 個關鍵影格・${m.T} 秒${m.gen ? '・已生成' : ''}`);
  },
  async show(id) {
    const r = await api(`api/motion/motion?p=${enc(P)}&id=${enc(id)}`);
    const m = r.motion;
    console.log(`${m.id}「${m.name}」${m.T} 秒、${m.keys.length} 個關鍵影格；來源 ${m.from || '空白'}`);
    console.log('設定：' + JSON.stringify(m.gen || {}));
    m.keys.forEach((k, i) =>
      console.log(`  ${i + 1}. t=${k.t}${k.root ? ' root=' + k.root.join(',') : ''} ${JSON.stringify(k.p)}`),
    );
    const R = r.result;
    if (R && R.versions) {
      R.versions.forEach((v, i) =>
        console.log(
          `  版本 ${i + 1}${i === (R.pick || 0) ? '（選用）' : ''}：${v.label}・${v.frames.length} 格・誤差 ${v.err}`,
        ),
      );
    }
  },
  async new(id) {
    if (!id) throw new Error('要給代號');
    const ex = await api(`api/motion/motions?p=${enc(P)}`);
    if (ex.items.some((x) => x.id === id) && !opt.force) throw new Error(`已經有 ${id}（--force 覆蓋）`);
    let mo = {
      id,
      name: opt.name || id,
      T: 1.2,
      keys: [],
      gen: { tok: null, warp: true, ts: 1, correct: true },
    };
    if (opt.keys) {
      const c = await loadKeys(String(opt.keys));
      mo.T = c.T || 1;
      mo.name = opt.name || c.name || id;
      mo.keys = c.keys.map((k) => ({
        t: k.t,
        e: k.e || 'io',
        p: JSON.parse(JSON.stringify(k.p)),
        root: k.root,
      }));
      mo.from = 'file:' + path.basename(String(opt.keys));
    } else if (opt.src) {
      // 遊戲的片段：flair:<鍵>、melee:<鍵>、mb:<鍵>；手寫檔：src:<檔名>:<鍵>（scripts/mb-src/）
      const sp = String(opt.src).split(':');
      const k = sp.pop(),
        g = sp.join(':');
      const pg = await openPage();
      const clip = await pg.evaluate(
        async ([g, k]) => {
          if (g.startsWith('src:')) {
            const r = await window.__motion.api('/api/motion/sources');
            return ((r.mbsrc || {})[g.slice(4)] || {})[k] || null;
          }
          return (MotionRig.sources()[g] || {})[k] || null;
        },
        [g, k],
      );
      if (!clip) throw new Error(`找不到來源 ${opt.src}（flair:鍵、melee:鍵、mb:鍵、src:檔名:鍵）`);
      mo.T = clip.T || 1;
      mo.keys = clip.keys.map((x) => ({ t: x.t, e: x.e || 'io', p: JSON.parse(JSON.stringify(x.p)) }));
      mo.from = String(opt.src);
    } else
      mo.keys = [
        { t: 0, e: 'io', p: {} },
        { t: 1, e: 'io', p: {} },
      ];
    if (opt.T) mo.T = +opt.T;
    await api(`api/motion/motion?p=${enc(P)}&id=${enc(id)}`, { method: 'PUT', body: { motion: mo } });
    console.log(`建立 ${P}/${id}：${mo.keys.length} 個關鍵影格、${mo.T} 秒`);
  },
  async set(id) {
    const r = await api(`api/motion/motion?p=${enc(P)}&id=${enc(id)}`);
    const m = r.motion,
      g = (m.gen = m.gen || {});
    const b = (v) => v === true || v === '1' || v === 'true';
    if ('loop' in opt) {
      g.loop = b(opt.loop);
      if (g.loop) m.keys[m.keys.length - 1].p = JSON.parse(JSON.stringify(m.keys[0].p));
    }
    if (opt.stride) g.stride = String(opt.stride).split(',').map(Number);
    if ('foot' in opt) g.footLock = b(opt.foot);
    if ('clamp' in opt) g.clamp = b(opt.clamp);
    if ('warp' in opt) g.warp = b(opt.warp);
    if (opt.ts) g.ts = +opt.ts;
    if (opt.T) m.T = +opt.T;
    if (opt.mask) {
      g.mask = g.mask || {};
      for (const kv of String(opt.mask).split(',')) {
        const [k, v] = kv.split(':');
        g.mask[k] = isNaN(+v) ? v : +v;
      }
    }
    m.edit = Date.now();
    await api(`api/motion/motion?p=${enc(P)}&id=${enc(id)}`, {
      method: 'PUT',
      body: { motion: m, result: r.result },
    });
    console.log('設定：' + JSON.stringify(g));
  },
  async gen(id) {
    const pg = await openMotion(id);
    const vs = opt.variants ? String(opt.variants).split(',') : null;
    const t0 = Date.now();
    const r = await pg.evaluate(async (vs) => {
      const M = window.__motion;
      await M.generate(vs || undefined);
      const c = M.st.cur;
      if (!c.result || M.st.stale) return { error: document.querySelector('#toast').textContent };
      const f = M.finalOf(c.result);
      return {
        n: c.result.frames.length,
        err: c.result.err,
        ms: c.result.ms,
        versions: c.versions.length,
        q: f.q,
      };
    }, vs);
    if (r.error) throw new Error(r.error);
    console.log(
      `生成完成：${r.n} 格、推論 ${r.ms} ms、擬合誤差 ${r.err}、${r.versions} 個版本（${Date.now() - t0} ms）`,
    );
    console.log(fmtQ(r.q));
  },
  async check(id) {
    const pg = await openMotion(id);
    const q = await pg.evaluate(() => {
      const M = window.__motion,
        r = M.st.cur.result;
      return r && !M.st.stale ? M.finalOf(r).q : null;
    });
    console.log(fmtQ(q));
    if (opt.sheet) await sheet(pg, String(opt.sheet), +opt.n || 8);
  },
  async photo(id, file) {
    if (!file) throw new Error('要給圖檔');
    const pg = await openMotion(id);
    const k = Math.max(0, (+opt.key || 1) - 1);
    await pg.evaluate((k) => (window.__motion.st.sel = k), k);
    await pg.evaluate(() => window.__motion.renderAll && window.__motion.renderAll());
    await pg.click('#btnPhoto');
    await pg.check(`#modal input[name=phMode][value=${opt.fast ? 'mp' : 'sam'}]`);
    if (opt.mirror) await pg.check('#phMirror');
    await pg.setInputFiles('#phFile', path.resolve(file));
    const done = () => /抓到了|推好了|找不到|失敗/.test(document.querySelector('#phMsg').textContent);
    await pg.waitForFunction(done, null, { timeout: 600000 });
    let msg = await pg.textContent('#phMsg');
    if (!/抓到了|推好了/.test(msg)) throw new Error(msg);
    // --points='{"41":[x,y],…}'（MHR70 編號：送出的圖的像素）＝修正的點，重推一次
    if (opt.points && !opt.fast) {
      const pts = JSON.parse(String(opt.points));
      await pg.evaluate((pts) => {
        const ed = document.querySelector('#modal')._ed;
        for (const k in pts) {
          ed.pts[k] = pts[k];
          ed.moved.add(+k);
        }
        document.querySelector('#phMsg').textContent = '';
        document.querySelector('#phRedo').disabled = false;
        document.querySelector('#phRedo').click();
      }, pts);
      await pg.waitForFunction(
        () => /重推好了|失敗/.test(document.querySelector('#phMsg').textContent),
        null,
        {
          timeout: 600000,
        },
      );
      msg = await pg.textContent('#phMsg');
      if (!/重推好了/.test(msg)) throw new Error(msg);
    }
    if (opt.shot) await (await pg.$('#phCv')).screenshot({ path: path.resolve(String(opt.shot)) });
    await pg.click('#modal [data-ok]');
    await pg.evaluate(() => window.__motion.save(false));
    console.log(`第 ${k + 1} 個關鍵影格換成照片的姿勢（${msg}）；之後 gen 重新生成`);
  },
  async text(id, prompt) {
    if (!id || !prompt) throw new Error('要給代號與描述');
    const ex = await api(`api/motion/motions?p=${enc(P)}`);
    if (ex.items.some((x) => x.id === id) && !opt.force) throw new Error(`已經有 ${id}（--force 覆蓋）`);
    const pg = await openPage();
    const t0 = Date.now();
    await pg.evaluate((o) => window.__motion.textCreate(o), {
      id,
      prompt,
      T: +opt.T || 4,
      name: opt.name || '',
      tol: opt.tol || '標準',
      seed: opt.seed != null ? +opt.seed : null,
    });
    const m = await pg.evaluate(() => {
      const c = window.__motion.st.cur;
      return { n: c.motion.keys.length, f: c.result.frames.length, T: c.motion.T, seed: c.motion.src.seed };
    });
    console.log(
      `${id}：${m.f} 格（${m.T} 秒）、${m.n} 個關鍵姿勢、種子 ${m.seed}（${((Date.now() - t0) / 1000).toFixed(0)} 秒）；之後 check 看品質、gen 交給 MotionBricks 重新生成`,
    );
  },
  async video(id, file) {
    if (!file) throw new Error('要給影片');
    const pg = await openMotion(id);
    await pg.click('#btnPhoto');
    await pg.check(`#modal input[name=phMode][value=${opt.fast ? 'mp' : 'sam'}]`);
    if (opt.mirror) await pg.check('#phMirror');
    if (opt.step) await pg.fill('#phStep', String(opt.step));
    await pg.setInputFiles('#phFile', path.resolve(file));
    await pg.waitForFunction(
      () => /抓到人的|推了|失敗|讀不了|沒有畫面/.test(document.querySelector('#phMsg').textContent),
      null,
      {
        timeout: 600000,
      },
    );
    const msg = await pg.textContent('#phMsg');
    if (!/抓到人的|推了/.test(msg)) throw new Error(msg);
    await pg.click('#modal [data-ok]');
    await pg.evaluate(() => window.__motion.save(false));
    const m = await pg.evaluate(() => window.__motion.st.cur.motion);
    console.log(`${msg} → ${m.keys.length} 個關鍵影格、${m.T} 秒；之後 gen 生成`);
  },
  async out(id) {
    const pg = await openMotion(id);
    const has = await pg.evaluate(() => !!window.__motion.st.cur.result && !window.__motion.st.stale);
    if (!has) throw new Error('還沒生成（或關鍵影格改過）：先 gen');
    if (opt.game) {
      await pg.evaluate(
        ([k, step, speed, mask, arms]) => {
          const g = window.__motion.st.cur.motion.gen;
          g.outKey = k;
          g.step = step;
          g.speed = speed;
          g.outMask = mask;
          g.outArms = arms;
          window.__motion.renderAll();
        },
        [
          String(opt.game),
          +opt.step || 2,
          +opt.speed || 1,
          opt.gmask ? String(opt.gmask).split(',') : null,
          !!opt.arms && opt.arms !== '0',
        ],
      );
      await pg.click(opt.split ? '#btnOutSplit' : '#btnOutGame');
      await pg.waitForFunction(
        () => /已寫進|鍵名|失敗|只有/.test(document.querySelector('#toast').textContent),
        null,
        {
          timeout: 60000,
        },
      );
      const t = await pg.textContent('#toast');
      if (!/已寫進/.test(t)) throw new Error(t);
      console.log(t);
      return;
    }
    const kind = opt.glb ? 'glb' : opt.bvh ? 'bvh' : opt.json ? 'json' : null;
    if (!kind) throw new Error('要給 --game=<鍵> 或 --glb／--bvh／--json=<檔案>');
    const b64 = await pg.evaluate(
      async ([kind, fps, move]) => {
        const M = window.__motion,
          r = M.st.cur.result;
        if (M.sk.kind !== 'human') return { error: 'GLB／BVH／JSON 的輸出只給人形的專案（機甲用 --game）' };
        const f = M.finalOf(r);
        const fn = { glb: M.mods.exportGlb, bvh: M.mods.exportBvh, json: M.mods.exportJson }[kind];
        const d = await fn(M.rig, M.sk, { ...f.clip, name: M.st.cur.motion.id }, fps, {
          move,
          root: r.root,
          k: r.k || 1,
          keys: f.clip.keys,
        });
        if (typeof d === 'string') return { text: d };
        let s = '';
        const u = new Uint8Array(d);
        for (let i = 0; i < u.length; i += 0x8000)
          s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
        return { b64: btoa(s) };
      },
      [kind, +opt.fps || 30, !!opt.move],
    );
    if (b64.error) throw new Error(b64.error);
    const out = path.resolve(String(opt[kind]));
    fs.writeFileSync(out, b64.text != null ? b64.text : Buffer.from(b64.b64, 'base64'));
    console.log(`輸出 ${out}（${fs.statSync(out).size} bytes）`);
  },
};

// 總表：n 格（等間隔）的畫面拼成一張圖，每格下面標時間與那一格的品質
async function sheet(pg, file, n) {
  const shots = [];
  const vp = await pg.$('#vp');
  for (let i = 0; i < n; i++) {
    const ph = n > 1 ? i / (n - 1) : 0;
    const info = await pg.evaluate((ph) => {
      const M = window.__motion;
      M.st.playing = false;
      M.st.mode = 'gen';
      M.st.ph = ph;
      const r = M.st.cur.result;
      const f = r ? M.finalOf(r) : null;
      let lv = 0;
      if (f && f.q) {
        const ks = f.clip.keys;
        let j = 0;
        while (j < ks.length - 1 && ks[j + 1].t <= ph) j++;
        lv = f.q.lv[j];
      }
      return { t: (ph * M.st.cur.motion.T).toFixed(2), lv };
    }, ph);
    await pg.waitForTimeout(120);
    shots.push({ ...info, png: (await vp.screenshot()).toString('base64') });
  }
  const col = ['#3c6e47', '#d7b13a', '#e0524a'];
  const cols = Math.min(4, n);
  const html = `<html><body style="margin:0;background:#111;font:14px sans-serif;color:#ddd">
    <div style="display:grid;grid-template-columns:repeat(${cols},1fr);gap:4px;padding:4px">${shots
      .map(
        (s) =>
          `<div><img src="data:image/png;base64,${s.png}" style="width:100%;display:block"/><div style="border-top:4px solid ${col[s.lv]};padding:2px 4px">${s.t} 秒</div></div>`,
      )
      .join('')}</div></body></html>`;
  const sp = await browser.newPage({ viewport: { width: 1600, height: 400 } });
  await sp.setContent(html);
  await sp.waitForTimeout(200);
  await sp.screenshot({ path: path.resolve(file), fullPage: true });
  await sp.close();
  console.log('總表：' + path.resolve(file));
}

(async () => {
  try {
    if (!CMDS[cmd]) {
      console.log(fs.readFileSync(__filename, 'utf8').split('\n').slice(0, 20).join('\n'));
      process.exitCode = cmd ? 1 : 0;
      return;
    }
    await CMDS[cmd](...pos.slice(1));
  } catch (e) {
    console.error('失敗：' + e.message);
    process.exitCode = 1;
  } finally {
    await done();
  }
})();
