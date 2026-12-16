// MotionBricks 的實驗（2026-12-16）第二步：把手寫的動作片段（render/flair-clips.js）的關鍵影格量成「身體座標的骨頭方向」，
// 交給 WSL 的 tools/motionbricks/fromkeys.py 轉成人體（SOMA）的姿勢當目標，由模型補出中間的動作。
//   node scripts/mb-keys.js vault land3 kickFront … [--out=test-results/mb/keys.json]
// 身體座標＝(右, 上, 前)，長度以靜止時的髖高為 1。要先 npm run build。
/* global window, document, localStorage, THREE -- page.evaluate 的回呼在瀏覽器端執行 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const argS = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const OUT = path.resolve(argS('out', path.join('test-results', 'mb', 'keys.json')));
// --src＝手寫的關鍵姿勢檔（module.exports＝{ 名稱: 片段 }，例如 scripts/mb-src/collapse.js），沒給名稱時量檔案裡的全部
const SRC = argS('src', '') ? require(path.resolve(argS('src', ''))) : null;
let names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!names.length && SRC) names = Object.keys(SRC);
if (!names.length) names = ['vault', 'land3', 'kickFront', 'finBlade', 'grabThrow'];

// ---------- 在頁面裡執行：量測 ----------
function pageSetup() {
  const g = window.__game,
    p = g.player,
    m = p.model;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const legs = m.legs.filter((L) => !L.quad);
  const LR = { r: legs.find((L) => L.side > 0), l: legs.find((L) => L.side < 0) };
  const A = { r: m.arms && m.arms.r, l: m.arms && m.arms.l };
  const objs = [m.torso, m.head, m.legsG, m.lift];
  for (const s of ['r', 'l']) {
    if (A[s]) objs.push(A[s].up, A[s].fore, A[s].weapon, A[s].hand);
    if (LR[s]) objs.push(LR[s].thigh, LR[s].knee, LR[s].foot);
  }
  // 存下目前的旋轉，歸零量指標，再還原
  const saved = objs.map((o) => o && o.rotation.clone());
  const ly = m.lift ? m.lift.position.y : 0;
  const myaw = p.mesh.rotation.y;
  for (const o of objs) if (o) o.rotation.set(0, 0, 0);
  if (m.lift) m.lift.position.y = 0;
  p.mesh.rotation.set(0, 0, 0);
  p.mesh.updateMatrixWorld(true);
  const root = p.mesh;
  const wp = (o) => o.getWorldPosition(V());
  const bl = (w) => root.worldToLocal(w.clone());
  const mR = bl(wp(LR.r.thigh)).sub(bl(wp(LR.l.thigh)));
  mR.y = 0;
  mR.normalize();
  const mU = V(0, 1, 0),
    mF = mU.clone().cross(mR);
  const dirW = (d) => root.localToWorld(d.clone()).sub(root.localToWorld(V()));
  const ptr = (o, w) => o.worldToLocal(w.clone());
  const P = {};
  for (const s of ['r', 'l']) {
    const L = LR[s];
    P['toe' + s] = ptr(L.foot, wp(L.foot).add(dirW(mF)));
  }
  P.tU = ptr(m.torso, wp(m.torso).add(dirW(mU)));
  P.tR = ptr(m.torso, wp(m.torso).add(dirW(mR)));
  P.pU = ptr(m.legsG, wp(m.legsG).add(dirW(mU)));
  if (m.head) P.hF = ptr(m.head, wp(m.head).add(dirW(mF)));
  const hip0 = (bl(wp(LR.r.thigh)).y + bl(wp(LR.l.thigh)).y) / 2;
  const ank0 = Math.min(bl(wp(LR.r.foot)).y, bl(wp(LR.l.foot)).y);
  objs.forEach((o, i) => o && o.rotation.copy(saved[i]));
  if (m.lift) m.lift.position.y = ly;
  p.mesh.rotation.y = myaw;
  p.mesh.updateMatrixWorld(true);
  window.__mbK = { P, mR, mU, mF, hip0, ank0, LR, A };
  return { hip0, ank0 };
}

// 目前的姿勢 → 身體座標的骨頭方向（右, 上, 前）與髖高
function pageMeasure() {
  const g = window.__game,
    p = g.player,
    m = p.model,
    K = window.__mbK;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  p.mesh.updateMatrixWorld(true);
  const root = p.mesh;
  const wp = (o) => o.getWorldPosition(V());
  const bl = (w) => root.worldToLocal(w.clone());
  const body = (v) => [v.dot(K.mR), v.dot(K.mU), v.dot(K.mF)].map((x) => +x.toFixed(4));
  const dir = (a, b) => body(b.clone().sub(a).normalize());
  const at = (o, loc) => bl(o.localToWorld(loc.clone()));
  const out = {};
  for (const s of ['r', 'l']) {
    const L = K.LR[s],
      a = K.A[s];
    const hp = bl(wp(L.thigh)),
      kn = bl(wp(L.knee)),
      an = bl(wp(L.foot));
    out['thigh' + s] = dir(hp, kn);
    out['shin' + s] = dir(kn, an);
    out['foot' + s] = dir(an, at(L.foot, K.P['toe' + s]));
    out['hip' + s] = body(hp);
    out['ank' + s] = body(an);
    if (a) {
      const sh = bl(wp(a.up)),
        el = bl(wp(a.fore)),
        wr = bl(wp(a.hand || a.weapon));
      out['up' + s] = dir(sh, el);
      out['fore' + s] = dir(el, wr);
      out['sh' + s] = body(sh);
    }
  }
  const tp = bl(wp(m.torso));
  out.chestU = dir(tp, at(m.torso, K.P.tU));
  out.chestR = dir(tp, at(m.torso, K.P.tR));
  const pp = bl(wp(m.legsG));
  out.pelvU = dir(pp, at(m.legsG, K.P.pU));
  out.pelvR = dir(bl(wp(K.LR.l.thigh)), bl(wp(K.LR.r.thigh)));
  if (m.head) out.headF = dir(bl(wp(m.head)), at(m.head, K.P.hF));
  // 髖的中點與腳踝最低點（以靜止的髖高為 1）
  const hy = (bl(wp(K.LR.r.thigh)).y + bl(wp(K.LR.l.thigh)).y) / 2;
  const ay = Math.min(bl(wp(K.LR.r.foot)).y, bl(wp(K.LR.l.foot)).y);
  out.hipH = +((hy - ay) / (K.hip0 - K.ank0)).toFixed(4); // 髖離最低的腳踝多高
  out.hipY = +((hy - K.ank0) / (K.hip0 - K.ank0)).toFixed(4); // 髖離地（靜止時的腳踝高）多高
  return out;
}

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
  const res = {};
  try {
    const page = await browser.newPage({ viewport: { width: 640, height: 440 } });
    await page.addInitScript(() => {
      window.Element.prototype.requestPointerLock = () => {};
      localStorage.setItem('mech_cordon_map', 'industrial');
      localStorage.setItem('mech_cordon_variant', 'base');
      localStorage.setItem('mech_cordon_ik', JSON.stringify({ on: false }));
    });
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
      const g = window.__game;
      g.lab.demo.auto = false;
      g.labDemoGo(0);
      window.__pump(1.5);
    });
    if (SRC) await page.evaluate((src) => Object.assign(window.__flairClips, src), SRC);
    await page.evaluate(pageSetup);
    for (const name of names) {
      const r = await page.evaluate(
        ({ name, measure }) => {
          const g = window.__game,
            p = g.player,
            clip = window.__flairClips[name];
          if (!clip) return { err: '沒有這個片段' };
          const M = new Function('return ' + measure)();
          g.labDemoGo(0);
          window.__pump(1.2);
          const keys = clip.keys.map((k) => k.t);
          const out = { T: clip.T, air: !!clip.air, keys: [] };
          const was = clip.direct;
          clip.direct = true; // 直接套角度，量到的是關鍵影格本身
          try {
            p.flairClip(p.fla, name, false);
            let n = 0;
            for (const kt of keys) {
              // 推進到這個關鍵影格（片段自己的時間）
              while (
                p.fla.pc &&
                p.fla.pc.key === name &&
                p.fla.pc.t < Math.min(kt, 0.97) * clip.T - 1e-4 &&
                n++ < 4000
              )
                window.__pump(1 / 240, 1 / 240);
              if (!p.fla.pc || p.fla.pc.key !== name) break;
              p.vel.set(0, 0, 0);
              out.keys.push({ t: kt, pc: +(p.fla.pc.t / clip.T).toFixed(4), b: M() });
            }
          } finally {
            clip.direct = was;
          }
          return out;
        },
        { name, measure: pageMeasure.toString() },
      );
      if (r.err) {
        console.log(`${name}：${r.err}`);
        continue;
      }
      res[name] = r;
      console.log(`${name}：${r.keys.length} 個關鍵影格，T＝${r.T} 秒`);
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(OUT, JSON.stringify(res));
  console.log('→ ' + OUT);
})();
