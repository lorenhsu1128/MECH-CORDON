// MotionBricks 的實驗（2026-12-16）：把 WSL 產生的人體動作（30 個關節的世界座標，30 Hz）在遊戲頁面裡
// 用真正的機甲骨架逐格擬合關節角度，轉成 render/flair-clips.js 格式的片段，播在實驗室的機體上拍連拍總表。
//   node scripts/mb-retarget.js [名稱…] [--in=test-results/mb/motions.json] [--ts=1.4] [--n=16] [--dt=0.4] [--cam=0～3] [--d=1]
// 輸出 test-results/mb/<名稱>-c<鏡頭>.jpg 與擬合好的片段 test-results/mb/clips.json；要先 npm run build。
/* global window, document, localStorage, THREE -- page.evaluate 的回呼在瀏覽器端執行 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const argS = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const arg = (k, d) => +argS(k, d);
const IN = path.resolve(argS('in', path.join('test-results', 'mb', 'motions.json')));
const TS = arg('ts', 1.4), // 放慢的倍率（機甲比人重）
  N = arg('n', 16),
  DT = arg('dt', 0.4),
  CAM = arg('cam', 0),
  CD = arg('d', 2.6),
  SC = 0.5,
  VIDEO = process.argv.includes('--video'),
  ORIG = process.argv.includes('--orig'), // 播原本手寫的片段（同名的 FLAIR_CLIPS）當對照
  TAG = argS('tag', ''),
  SLOW = arg('slow', 1), // 影片放慢的倍數
  VMAX = arg('vmax', 14),
  FFMPEG = path.join(
    __dirname,
    '..',
    'tools',
    'sfxgen',
    'venv',
    'Lib',
    'site-packages',
    'imageio_ffmpeg',
    'binaries',
    'ffmpeg-win-x86_64-v9.0.2.exe',
  ),
  COLS = 4;
const OUT = path.join(__dirname, '..', 'test-results', 'mb');
fs.mkdirSync(OUT, { recursive: true });
const DATA = JSON.parse(fs.readFileSync(IN, 'utf8'));
const SRC = argS('src', '') ? require(path.resolve(argS('src', ''))) : null; // --orig 時播的手寫來源
let names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!names.length) names = Object.keys(DATA.motions);
const W = 640,
  H = 440;

// ---------- 在頁面裡執行：擬合 ----------
function pageFit({ data, name, ts, warp }) {
  const g = window.__game,
    p = g.player,
    m = p.model;
  const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
  const J = data.joints,
    ix = (n) => J.indexOf(n);
  const M = data.motions[name];
  // Z 朝上的人體座標 → 每格的「骨盆朝向座標」：右、上、前
  const zUp = (a) => V(a[0], a[1], a[2]);
  const yUp = (a) => V(a[0], -a[2], a[1]); // 參考姿勢是 Y 朝上：轉成 Z 朝上（右手座標系）
  const frames = M.pos.map((f) => f.map(zUp));
  const ref = data.ref.map(yUp);
  const UPv = V(0, 0, 1);
  const headingOf = (f) => {
    const r = f[ix('RightLeg')].clone().sub(f[ix('LeftLeg')]);
    r.z = 0;
    return Math.atan2(r.y, r.x); // 右方的方位角
  };
  // 朝向：骨盆的方位角，平滑（約 0.5 秒）之後當整台的朝向；殘差給下半身朝向 hip
  const raw = frames.map(headingOf);
  for (let i = 1; i < raw.length; i++) while (raw[i] - raw[i - 1] > Math.PI) ((raw[i] -= Math.PI * 2), 0);
  for (let i = 1; i < raw.length; i++) while (raw[i] - raw[i - 1] < -Math.PI) raw[i] += Math.PI * 2;
  const smooth = raw.map((_, i) => {
    let s = 0,
      n = 0;
    for (let k = -8; k <= 8; k++) {
      const j = Math.min(raw.length - 1, Math.max(0, i + k));
      s += raw[j];
      n++;
    }
    return s / n;
  });
  const basis = (a) => {
    const R = V(Math.cos(a), Math.sin(a), 0);
    return { R, U: UPv.clone(), F: UPv.clone().cross(R) };
  };
  const toBody = (v, B) => V(v.dot(B.R), v.dot(B.U), v.dot(B.F)); // (右, 上, 前)
  // ---------- 機甲：所有關節歸零，量靜止時的指標 ----------
  const legs = m.legs.filter((L) => !L.quad);
  const LR = { r: legs.find((L) => L.side > 0), l: legs.find((L) => L.side < 0) };
  const A = { r: m.arms && m.arms.r, l: m.arms && m.arms.l };
  const objs = [m.torso, m.head, m.legsG, m.lift];
  for (const s of ['r', 'l']) {
    if (A[s]) objs.push(A[s].up, A[s].fore, A[s].weapon, A[s].hand);
    if (LR[s]) objs.push(LR[s].thigh, LR[s].knee, LR[s].foot);
  }
  const zero = () => {
    for (const o of objs) if (o) o.rotation.set(0, 0, 0);
    if (m.lift) m.lift.position.y = 0;
    p.mesh.rotation.set(0, 0, 0);
    p.mesh.updateMatrixWorld(true);
  };
  zero();
  const root = p.mesh;
  const wp = (o) => o.getWorldPosition(V());
  const bl = (w) => root.worldToLocal(w.clone()); // 機體座標
  // 機甲的身體座標軸（機體座標裡）：右＝右大腿 − 左大腿、上＝+Y、前＝上 × 右
  const mR = bl(wp(LR.r.thigh)).sub(bl(wp(LR.l.thigh)));
  mR.y = 0;
  mR.normalize();
  const mU = V(0, 1, 0),
    mF = mU.clone().cross(mR);
  const toMech = (b) =>
    mR.clone().multiplyScalar(b.x).add(mU.clone().multiplyScalar(b.y)).add(mF.clone().multiplyScalar(b.z));
  // 指標：在 o 的區域座標裡的一點（靜止時量，之後 o 轉動它跟著轉）
  const ptr = (o, w) => o.worldToLocal(w.clone());
  const P = {};
  for (const s of ['r', 'l']) {
    const a = A[s],
      L = LR[s];
    if (a) P['arm' + s] = { elbow: ptr(a.up, wp(a.fore)), wrist: ptr(a.fore, wp(a.hand || a.weapon)) };
    P['leg' + s] = {
      knee: ptr(L.thigh, wp(L.knee)),
      ankle: ptr(L.knee, wp(L.foot)),
      toe: ptr(L.foot, wp(L.foot).add(root.localToWorld(mF.clone()).sub(root.localToWorld(V())))),
    };
  }
  const tw0 = wp(m.torso);
  const torsoUp = ptr(m.torso, tw0.clone().add(root.localToWorld(mU.clone()).sub(root.localToWorld(V())))),
    torsoR = ptr(m.torso, tw0.clone().add(root.localToWorld(mR.clone()).sub(root.localToWorld(V()))));
  const headF = m.head
    ? ptr(m.head, wp(m.head).add(root.localToWorld(mF.clone()).sub(root.localToWorld(V()))))
    : null;
  const hipH = bl(wp(LR.r.thigh)).y; // 機甲的髖高（機體座標）
  const ank0 = Math.min(bl(wp(LR.r.foot)).y, bl(wp(LR.l.foot)).y); // 靜止時的腳踝高
  // 機體座標裡 o 的指標方向
  const dirOf = (o, loc) =>
    bl(o.localToWorld(loc.clone()))
      .sub(bl(wp(o)))
      .normalize();
  // 數值擬合：params＝[物件, 軸] 的清單，err() 回傳誤差
  const fit = (params, err) => {
    let best = err();
    for (const st of [0.4, 0.15, 0.05, 0.015, 0.005]) {
      for (let it = 0; it < 6; it++) {
        let imp = false;
        for (const [o, ax, lo = -9, hi = 9] of params) {
          for (const d of [st, -st]) {
            if (o.rotation[ax] + d < lo || o.rotation[ax] + d > hi) continue; // 關節的上下限
            o.rotation[ax] += d;
            o.updateMatrixWorld(true);
            const e = err();
            if (e < best - 1e-7) {
              best = e;
              imp = true;
            } else {
              o.rotation[ax] -= d;
              o.updateMatrixWorld(true);
            }
          }
        }
        if (!imp) break;
      }
    }
    return best;
  };
  const cosErr = (a, b) => 1 - a.dot(b);
  // 參考姿勢（人體）的身體座標：脊椎、肩線、頭的前方、腳掌的仰角
  const Bref = basis(headingOf(ref));
  const spineOf = (f, B) => toBody(f[ix('Neck1')].clone().sub(f[ix('Spine1')]), B).normalize();
  const shoulderOf = (f, B) => toBody(f[ix('RightArm')].clone().sub(f[ix('LeftArm')]), B).normalize();
  const headFOf = (f, B) => {
    const up = toBody(f[ix('Head')].clone().sub(f[ix('Neck2')]), B).normalize();
    const r = toBody(f[ix('RightEye')].clone().sub(f[ix('LeftEye')]), B).normalize();
    return up.clone().cross(r).normalize();
  };
  const toeElev = (f, B, s) => {
    const d = toBody(f[ix(s + 'ToeBase')].clone().sub(f[ix(s + 'Foot')]), B).normalize();
    return Math.asin(Math.max(-1, Math.min(1, d.y)));
  };
  // 從參考姿勢到這一格的轉換（正交基底）：用來換算脊椎、頭
  const frameRot = (u0, r0, u1, r1) => {
    const m0 = new THREE.Matrix4().makeBasis(r0, u0, r0.clone().cross(u0).normalize().negate());
    const f1 = r1
      .clone()
      .sub(u1.clone().multiplyScalar(r1.dot(u1)))
      .normalize();
    const m1 = new THREE.Matrix4().makeBasis(f1, u1, f1.clone().cross(u1).normalize().negate());
    return m1.multiply(m0.transpose());
  };
  const sp0 = spineOf(ref, Bref),
    sh0 = shoulderOf(ref, Bref);
  const sh0o = sh0
    .clone()
    .sub(sp0.clone().multiplyScalar(sh0.dot(sp0)))
    .normalize();
  const hf0 = headFOf(ref, Bref);
  const te0 = { Right: toeElev(ref, Bref, 'Right'), Left: toeElev(ref, Bref, 'Left') };
  const footZ0 = ref[ix('RightFoot')].z;
  const hip0 = ref[ix('Hips')].z,
    k = hipH / hip0; // 人 → 機甲（機體座標）的長度倍率
  const D2 = 180 / Math.PI;
  const WARP = !!(warp && M.seg);
  const bnd = [0];
  if (WARP) for (const n of M.seg) bnd.push(bnd[bnd.length - 1] + n);
  const warpT = (i) => {
    if (!WARP) return i / Math.max(1, frames.length - 1);
    let s = 0;
    while (s < M.seg.length - 1 && i > bnd[s + 1]) s++;
    const u = Math.min(1, (i - bnd[s]) / M.seg[s]);
    return M.keys[s] + u * (M.keys[s + 1] - M.keys[s]);
  };
  const keys = [];
  const skel = []; // 對照用的人體骨架（機體座標）
  const track = []; // 整台的位置與朝向（世界座標的位移交給截圖時套用）
  const f0 = frames[0];
  let err = 0;
  frames.forEach((f, i) => {
    zero();
    const B = basis(smooth[i]);
    const pose = {};
    // 下半身朝向
    const hipRes = raw[i] - smooth[i];
    m.legsG.rotation.y = -hipRes;
    m.legsG.updateMatrixWorld(true);
    pose.hip = [m.legsG.rotation.y * D2];
    // 上身：參考姿勢的脊椎／肩線 → 這一格，套到機甲靜止的上、右
    const sp = spineOf(f, B),
      sh = shoulderOf(f, B);
    const Rt = frameRot(sp0, sh0o, sp, sh);
    const tU = toMech(mU.clone().applyMatrix4(Rt)).normalize(),
      tR = toMech(mR.clone().applyMatrix4(Rt)).normalize();
    // 注意：mU/mR 是機甲座標，Rt 是人體座標；兩者的 (右, 上, 前) 對應相同，所以先換回 (右, 上, 前) 再轉
    const bU = V(0, 1, 0).applyMatrix4(Rt),
      bR = V(1, 0, 0).applyMatrix4(Rt);
    const tU2 = toMech(bU).normalize(),
      tR2 = toMech(bR).normalize();
    void tU;
    void tR;
    err += fit(
      [
        [m.torso, 'x', -1.2, 1.2],
        [m.torso, 'y', -1.3, 1.3],
        [m.torso, 'z', -0.6, 0.6],
      ],
      () => cosErr(dirOf(m.torso, torsoUp), tU2) + cosErr(dirOf(m.torso, torsoR), tR2),
    );
    pose.torso = [m.torso.rotation.x * D2, m.torso.rotation.z * D2];
    pose.twist = [m.torso.rotation.y * D2];
    // 頭
    if (m.head && headF) {
      m.head.rotation.order = 'YXZ';
      const hf = headFOf(f, B);
      const q = new THREE.Quaternion().setFromUnitVectors(hf0, hf);
      const tgt = toMech(V(0, 0, 1).applyQuaternion(q)).normalize();
      fit(
        [
          [m.head, 'x', -0.9, 0.9],
          [m.head, 'y', -1.4, 1.4],
        ],
        () => cosErr(dirOf(m.head, headF), tgt),
      );
      pose.head = [m.head.rotation.x * D2, m.head.rotation.y * D2];
    }
    // 手臂：上臂往手肘、前臂往手腕的方向（直接對準人體的方向）
    for (const [s, S] of [
      ['r', 'Right'],
      ['l', 'Left'],
    ]) {
      const a = A[s];
      if (!a) continue;
      const e = toMech(toBody(f[ix(S + 'ForeArm')].clone().sub(f[ix(S + 'Arm')]), B)).normalize(),
        w = toMech(toBody(f[ix(S + 'Hand')].clone().sub(f[ix(S + 'ForeArm')]), B)).normalize();
      const pa = P['arm' + s];
      err += fit(
        [
          [a.up, 'x'],
          [a.up, 'y', -1.6, 1.6],
          [a.up, 'z'],
          [a.fore, 'x', -0.05, 2.6],
          [a.fore, 'y', -0.9, 0.9],
        ],
        () => cosErr(dirOf(a.up, pa.elbow), e) + 0.7 * cosErr(dirOf(a.fore, pa.wrist), w),
      );
      const U = s.toUpperCase();
      pose['up' + U] = [a.up.rotation.x * D2, a.up.rotation.y * D2, a.up.rotation.z * D2];
      pose['fore' + U] = [a.fore.rotation.x * D2, a.fore.rotation.y * D2];
    }
    // 腳：大腿往膝、小腿往腳踝；腳掌只看仰角（減掉參考姿勢的腳掌仰角）
    for (const [s, S] of [
      ['r', 'Right'],
      ['l', 'Left'],
    ]) {
      const L = LR[s],
        pl = P['leg' + s];
      const kd = toMech(toBody(f[ix(S + 'Shin')].clone().sub(f[ix(S + 'Leg')]), B)).normalize(),
        ad = toMech(toBody(f[ix(S + 'Foot')].clone().sub(f[ix(S + 'Shin')]), B)).normalize();
      err += fit(
        [
          [L.thigh, 'x', -1.4, 2.3],
          [L.thigh, 'y', -0.6, 0.6],
          [L.thigh, 'z', -0.9, 0.9],
          [L.knee, 'x', -2.6, 0.03],
        ],
        () => cosErr(dirOf(L.thigh, pl.knee), kd) + cosErr(dirOf(L.knee, pl.ankle), ad),
      );
      const el = toeElev(f, B, S) - te0[S];
      fit([[L.foot, 'x', -1.2, 1.2]], () => {
        const d = dirOf(L.foot, pl.toe);
        return Math.abs(Math.asin(Math.max(-1, Math.min(1, d.y))) - el);
      });
      const U = s.toUpperCase();
      pose['thigh' + U] = [L.thigh.rotation.x * D2, L.thigh.rotation.y * D2, L.thigh.rotation.z * D2];
      pose['knee' + U] = [L.knee.rotation.x * D2];
      pose['foot' + U] = [L.foot.rotation.x * D2];
    }
    // 高低：兩腳的腳踝比靜止時高多少＝整台要壓低多少（支撐腳貼地）；人離地（跳起來）的部分交給整台的高度
    const ank = Math.min(bl(wp(LR.r.foot)).y, bl(wp(LR.l.foot)).y) - ank0;
    const air = Math.max(0, (Math.min(f[ix('RightFoot')].z, f[ix('LeftFoot')].z) - footZ0) * k);
    const net = ank - air; // 正＝壓低
    pose.drop = [window.__mbNoDrop ? 0 : Math.max(0, net) / 3]; // animateMech 的 crouch × MB（3）
    const dp = f[ix('Hips')].clone().sub(f0[ix('Hips')]);
    track.push({ x: dp.x * k, y: dp.y * k, up: Math.max(0, -net), yaw: smooth[i] - smooth[0] });
    {
      const h = f[ix('Hips')];
      skel.push(
        f.map((q) => {
          const b = toBody(V(q.x - h.x, q.y - h.y, q.z - footZ0), B).multiplyScalar(k);
          const v = toMech(b);
          return [+v.x.toFixed(3), +v.y.toFixed(3), +v.z.toFixed(3)];
        }),
      );
    }
    for (const j in pose) pose[j] = pose[j].map((v) => Math.round(v * 100) / 100);
    keys.push({ t: warpT(i), e: 'lin', p: pose });
  });
  zero();
  // 依關鍵影格對齊（--warp：每段補出來的格數壓回原本片段的關鍵影格時間、總長＝原本的 T）
  const T = WARP ? M.T * ts : (frames.length / M.hz) * ts;
  const clip = { name: 'MB ' + name, T, air: true, direct: true, keys };
  window.__flairClips['mb_' + name] = clip;
  window.__mbSkel = { skel, side: mR.clone().multiplyScalar(hipH * 1.3) };
  return { clip, track, err: err / frames.length, k, hipH };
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
  const clips = {};
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H } });
    await page.addInitScript(() => {
      window.Element.prototype.requestPointerLock = () => {};
      localStorage.setItem('mech_cordon_map', 'industrial');
      localStorage.setItem('mech_cordon_variant', 'base');
      localStorage.setItem('mech_cordon_ik', JSON.stringify({ on: false })); // 片段管全身，IK 不要蓋過去
    });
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
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      window.__pump = (sec, dt = 1 / 60, each) => {
        const g = window.__game;
        g.pumpDt = dt;
        for (let t = 0; t < sec - 1e-6; t += dt) {
          if (each) each(dt);
          g.lastT = performance.now() - dt * 1000;
          g.loop();
          if (window.__mbAfter) window.__mbAfter();
        }
        g.pumpDt = 0;
      };
      for (const id of ['ui', 'labPanel', 'labDemo', 'labDemoCap']) {
        const el = document.getElementById(id);
        if (el) el.style.visibility = 'hidden';
      }
      const g = window.__game;
      g.lab.demo.auto = false;
      g.labDemoGo(0); // 待機
    });
    for (const name of names) {
      await page.evaluate((J) => (window.__mbJ = J), DATA.joints);
      await page.evaluate((o) => (window.__mbOrig = o), ORIG);
      if (SRC) await page.evaluate((src) => Object.assign(window.__flairClips, src), SRC);
      if (process.env.MB_OVERRIDE) await page.evaluate(() => (window.__mbDirect = true)); // 舊的：測試端直接改關節
      if (process.env.MB_NODROP) await page.evaluate(() => (window.__mbNoDrop = true));
      const r = await page.evaluate(pageFit, {
        data: DATA,
        name,
        ts: TS,
        warp: process.argv.includes('--warp'),
      });
      clips[name] = r.clip;
      const STATIC = argS('static', '');
      if (STATIC) {
        // 除錯：擬合的姿勢直接套到骨架上算繪（不經過動作層），看擬合本身對不對
        const shots = [];
        for (const fi of STATIC.split(',').map(Number)) {
          await page.evaluate(
            ({ name, fi, cam, cd }) => {
              const g = window.__game,
                p = g.player,
                m = p.model,
                D = g.lab.demo;
              const P = window.__flairClips['mb_' + name].keys[fi].p,
                R = Math.PI / 180;
              const set = (o, ax, v) => v && ax.forEach((a, i) => (o[a] = v[i] * R));
              set(m.torso.rotation, ['x', 'z'], P.torso);
              m.torso.rotation.y = P.twist[0] * R;
              m.head.rotation.order = 'YXZ';
              set(m.head.rotation, ['x', 'y'], P.head);
              m.legsG.rotation.set(0, P.hip[0] * R, 0);
              for (const s of ['r', 'l']) {
                const U = s.toUpperCase(),
                  a = m.arms[s],
                  L = m.legs.find((l) => (s === 'r' ? l.side > 0 : l.side < 0));
                a.up.rotation.set(0, 0, 0);
                a.fore.rotation.set(0, 0, 0);
                set(a.up.rotation, ['x', 'y', 'z'], P['up' + U]);
                set(a.fore.rotation, ['x', 'y'], P['fore' + U]);
                L.thigh.rotation.set(0, 0, 0);
                set(L.thigh.rotation, ['x', 'y', 'z'], P['thigh' + U]);
                L.knee.rotation.set(P['knee' + U][0] * R, 0, 0);
                L.foot.rotation.set(P['foot' + U][0] * R, 0, 0);
              }
              D.camA = [-Math.PI / 4, -Math.PI / 2, 0, Math.PI * 0.8][cam];
              D.camD = 10 * cd;
              D.camH = 6;
              g.lab.snap = true;
              g.labDemoCamera(1);
              p.mesh.updateMatrixWorld(true);
              g.renderMain();
            },
            { name, fi, cam: CAM, cd: CD },
          );
          const buf = await page.screenshot({ type: 'jpeg', quality: 82 });
          shots.push('data:image/jpeg;base64,' + buf.toString('base64'));
        }
        const sheet = await browser.newPage({
          viewport: { width: 4 * W * SC, height: Math.ceil(shots.length / 4) * H * SC },
        });
        await sheet.setContent(
          `<body style="margin:0;background:#000;display:grid;grid-template-columns:repeat(4,${W * SC}px)">${shots.map((s2) => `<img src="${s2}" width="${W * SC}" height="${H * SC}">`).join('')}</body>`,
        );
        const file = path.join(OUT, `${name}-static.jpg`);
        await sheet.screenshot({ path: file, type: 'jpeg', quality: 88 });
        await sheet.close();
        console.log('  靜態 → ' + file);
        continue;
      }
      console.log(
        `${name}：${r.clip.keys.length} 格、${r.clip.T.toFixed(2)} 秒，平均擬合誤差 ${r.err.toFixed(4)}`,
      );
      await page.evaluate(
        ({ name, track, cam, cd }) => {
          const g = window.__game,
            p = g.player,
            D = g.lab.demo;
          window.__mbC0 = window.__mbC0 || D.C.clone();
          D.C.copy(window.__mbC0);
          D.B = 0;
          g.labDemoGo(0);
          const A = [-Math.PI / 4, -Math.PI / 2, 0, Math.PI * 0.8];
          D.camA = A[cam] !== undefined ? A[cam] : cam;
          D.camD = 10 * cd;
          D.camH = 6;
          p.flairClip(p.fla || (p.flairAnim(), p.fla), window.__mbOrig ? name : 'mb_' + name, false);
        },
        { name, cam: CAM, cd: CD },
      );
      // track 的位移要換到起點的朝向座標：在 Node 端算好再送一次
      const t0 = DATA.motions[name].pos[0];
      const J = DATA.joints,
        ix = (n) => J.indexOf(n);
      const rr = [t0[ix('RightLeg')][0] - t0[ix('LeftLeg')][0], t0[ix('RightLeg')][1] - t0[ix('LeftLeg')][1]];
      const rl = Math.hypot(rr[0], rr[1]);
      const R0 = [rr[0] / rl, rr[1] / rl],
        F0 = [-R0[1], R0[0]]; // 上 × 右（Z 朝上）
      const tr2 = r.track.map((t) => ({
        r: t.x * R0[0] + t.y * R0[1],
        f: t.x * F0[0] + t.y * F0[1],
        up: t.up,
        yaw: t.yaw,
      }));
      if (ORIG) tr2.forEach((t) => ((t.r = 0), (t.f = 0), (t.up = 0), (t.yaw = 0))); // 原本的片段：原地播
      await page.evaluate((tr) => (window.__mbTrack = tr), tr2);
      await page.evaluate(
        ({ name, scale }) => {
          const g = window.__game,
            p = g.player,
            D = g.lab.demo,
            C = D.C.clone(),
            B0 = D.B,
            clip = window.__flairClips[window.__mbOrig ? name : 'mb_' + name],
            track = window.__mbTrack;
          const st = (window.__mbSt = { t: 0 }),
            A0 = D.camA;
          window.__mbT = clip.T;
          window.__mbKey = window.__mbOrig ? name : 'mb_' + name;
          window.__mbStep = (dt) => {
            D.t = 0;
            st.t =
              p.fla && p.fla.pc && p.fla.pc.key === (window.__mbOrig ? name : 'mb_' + name)
                ? p.fla.pc.t
                : st.t + dt; // 跟著片段的進度
            const i = Math.min(track.length - 1, Math.floor((st.t / clip.T) * track.length));
            const tr = track[i];
            const yaw = B0 - tr.yaw;
            p.yaw = p.aimYaw = yaw;
            D.B = yaw;
            D.camA = A0 + B0 - yaw; // 鏡頭固定在起點的方向
            const fx = -Math.sin(B0),
              fz = -Math.cos(B0),
              rx = Math.cos(B0),
              rz = -Math.sin(B0);
            const W = scale; // 機體座標 → 世界
            p.pos.set(C.x + (rx * tr.r + fx * tr.f) * W, 0, C.z + (rz * tr.r + fz * tr.f) * W);
            p.pos.y = g.world.terrainHeight(p.pos.x, p.pos.z) + tr.up * W;
            p.vel.set(0, 0, 0);
            p.mesh.position.copy(p.pos);
            D.C.copy(p.pos); // 動作展示離起點 40 m 會拉回：起點跟著走
            for (const s of ['r', 'l']) {
              const a = p.model.arms && p.model.arms[s];
              if (a) for (const o of [a.weapon, a.back]) if (o) o.visible = false;
            }
            const SK = window.__mbSkel;
            if (SK && window.__mbShowSkel) {
              const J = window.__mbJ;
              const BONES = [
                ['Hips', 'Spine1'],
                ['Spine1', 'Spine2'],
                ['Spine2', 'Chest'],
                ['Chest', 'Neck1'],
                ['Neck1', 'Head'],
                ['Chest', 'LeftShoulder'],
                ['LeftShoulder', 'LeftArm'],
                ['LeftArm', 'LeftForeArm'],
                ['LeftForeArm', 'LeftHand'],
                ['Chest', 'RightShoulder'],
                ['RightShoulder', 'RightArm'],
                ['RightArm', 'RightForeArm'],
                ['RightForeArm', 'RightHand'],
                ['Hips', 'LeftLeg'],
                ['LeftLeg', 'LeftShin'],
                ['LeftShin', 'LeftFoot'],
                ['LeftFoot', 'LeftToeBase'],
                ['Hips', 'RightLeg'],
                ['RightLeg', 'RightShin'],
                ['RightShin', 'RightFoot'],
                ['RightFoot', 'RightToeBase'],
              ];
              if (!window.__mbLines) {
                const geo = new THREE.BufferGeometry();
                geo.setAttribute(
                  'position',
                  new THREE.Float32BufferAttribute(new Float32Array(BONES.length * 6), 3),
                );
                window.__mbLines = new THREE.LineSegments(
                  geo,
                  new THREE.LineBasicMaterial({ color: 0xff3060, depthTest: false }),
                );
                window.__mbLines.renderOrder = 999;
                window.__mbLines.frustumCulled = false;
                g.scene.add(window.__mbLines);
              }
              const fr = SK.skel[i],
                arr = window.__mbLines.geometry.attributes.position.array;
              const base = new THREE.Vector3(p.pos.x, g.world.terrainHeight(p.pos.x, p.pos.z), p.pos.z);
              p.mesh.updateMatrixWorld(true);
              const toW = (q) => {
                const v = new THREE.Vector3(q[0] + SK.side.x, q[1], q[2] + SK.side.z);
                const o = p.mesh
                  .localToWorld(v.clone())
                  .sub(p.mesh.localToWorld(new THREE.Vector3(0, v.y, 0)));
                return o.add(base).add(new THREE.Vector3(0, v.y * p.mesh.scale.y, 0));
              };
              BONES.forEach(([a, b], n) => {
                const A = toW(fr[J.indexOf(a)]),
                  Bq = toW(fr[J.indexOf(b)]);
                arr.set([A.x, A.y, A.z, Bq.x, Bq.y, Bq.z], n * 6);
              });
              window.__mbLines.geometry.attributes.position.needsUpdate = true;
            }
          };
          window.__mbStep(0);
          // 直接套用（不經過彈簧）：主迴圈算完之後把片段這一格的角度直接寫到關節上，再畫一次
          window.__mbAfter = window.__mbDirect
            ? () => {
                const m = p.model,
                  R = Math.PI / 180;
                const i = Math.min(
                  clip.keys.length - 1,
                  Math.round((st.t / clip.T) * (clip.keys.length - 1)),
                );
                const P = clip.keys[i].p;
                const set = (o, ax, v) => v && ax.forEach((a, n) => (o[a] = v[n] * R));
                set(m.torso.rotation, ['x', 'z'], P.torso);
                m.torso.rotation.y = P.twist[0] * R;
                if (m.head && P.head) {
                  m.head.rotation.order = 'YXZ';
                  set(m.head.rotation, ['x', 'y'], P.head);
                }
                m.legsG.rotation.y = P.hip[0] * R;
                for (const s of ['r', 'l']) {
                  const U = s.toUpperCase(),
                    a = m.arms && m.arms[s],
                    L = m.legs.find((l) => (s === 'r' ? l.side > 0 : l.side < 0));
                  if (a) {
                    set(a.up.rotation, ['x', 'y', 'z'], P['up' + U]);
                    set(a.fore.rotation, ['x', 'y'], P['fore' + U]);
                  }
                  set(L.thigh.rotation, ['x', 'y', 'z'], P['thigh' + U]);
                  L.knee.rotation.x = P['knee' + U][0] * R;
                  L.foot.rotation.x = P['foot' + U][0] * R;
                }
                const lift = -P.drop[0] * 3;
                m.legsG.position.y = lift;
                if (window.__mbTorsoY === undefined)
                  window.__mbTorsoY = m.torso.position.y + m.legsG.position.y;
                m.torso.position.y = window.__mbTorsoY + lift;
                p.mesh.updateMatrixWorld(true);
                g.renderMain();
              }
            : null;
        },
        { name, scale: await page.evaluate(() => window.__game.player.mesh.scale.x || 1) },
      );
      await page.evaluate(() => {
        window.__game.lab.snap = true;
        window.__pump(1 / 30, 1 / 60, window.__mbStep);
      });
      if (VIDEO) {
        // 影片：每 1/15 秒一格，整段（最多 VMAX 秒）→ ffmpeg
        const dir = path.join(OUT, 'frames_' + name);
        fs.rmSync(dir, { recursive: true, force: true });
        fs.mkdirSync(dir);
        const T = Math.min(VMAX, r.clip.T + 0.3);
        const nF = Math.round(T * 15 * SLOW);
        for (let k = 0; k < nF; k++) {
          await page.screenshot({
            path: path.join(dir, String(k).padStart(4, '0') + '.jpg'),
            type: 'jpeg',
            quality: 85,
          });
          await page.evaluate((sl) => window.__pump(1 / 15 / sl, 1 / 60 / sl, window.__mbStep), SLOW);
        }
        const mp4 = path.join(OUT, name + TAG + '.mp4');
        require('child_process').execFileSync(FFMPEG, [
          '-y',
          '-loglevel',
          'error',
          '-framerate',
          '15',
          '-i',
          path.join(dir, '%04d.jpg'),
          '-c:v',
          'libx264',
          '-pix_fmt',
          'yuv420p',
          '-crf',
          '22',
          mp4,
        ]);
        fs.rmSync(dir, { recursive: true, force: true });
        console.log('  影片 → ' + mp4);
        continue;
      }
      const shots = [];
      for (let i = 0; i < N; i++) {
        const buf = await page.screenshot({ type: 'jpeg', quality: 82 });
        shots.push('data:image/jpeg;base64,' + buf.toString('base64'));
        const dbg = await page.evaluate((dt) => {
          window.__pump(dt, 1 / 60, window.__mbStep);
          const p = window.__game.player;
          return [p.pos.x, p.pos.z, p.yaw, window.__mbTrack.length].map((v) => +v.toFixed(2));
        }, DT);
        if (process.env.MB_DEBUG) console.log('   ', i, dbg);
        if (process.env.MB_CMP) {
          const cmp = await page.evaluate(() => {
            const g = window.__game,
              p = g.player,
              m = p.model,
              SK = window.__mbSkel,
              J = window.__mbJ;
            const st = window.__mbSt;
            const i = Math.min(SK.skel.length - 1, Math.floor((st.t / window.__mbT) * SK.skel.length));
            const fr = SK.skel[i];
            const bl = (o) => p.mesh.worldToLocal(o.getWorldPosition(new THREE.Vector3()));
            const ang = (a, b) => (Math.acos(Math.max(-1, Math.min(1, a.dot(b)))) * 180) / Math.PI;
            const out = {};
            for (const [s, S] of [
              ['r', 'Right'],
              ['l', 'Left'],
            ]) {
              const L = m.legs.find((l) => (s === 'r' ? l.side > 0 : l.side < 0));
              const th = bl(L.knee).sub(bl(L.thigh)).normalize(),
                sh = bl(L.foot).sub(bl(L.knee)).normalize();
              const H = (n) => new THREE.Vector3(...fr[J.indexOf(n)]);
              const hth = H(S + 'Shin')
                  .sub(H(S + 'Leg'))
                  .normalize(),
                hsh = H(S + 'Foot')
                  .sub(H(S + 'Shin'))
                  .normalize();
              out[s] = [ang(th, hth), ang(sh, hsh), L.thigh.rotation.x * 57.3, L.knee.rotation.x * 57.3].map(
                (v) => +v.toFixed(1),
              );
            }
            out.i = i;
            {
              const P = window.__flairClips[window.__mbKey].keys[i].p,
                R = 57.3,
                L = m.legs.find((l) => l.side > 0);
              out.dbg = {
                hip: [P.hip[0], +(m.legsG.rotation.y * R).toFixed(1)],
                thR: [
                  P.thighR,
                  [L.thigh.rotation.x * R, L.thigh.rotation.y * R, L.thigh.rotation.z * R].map(
                    (v) => +v.toFixed(1),
                  ),
                ],
                knR: [P.kneeR[0], +(L.knee.rotation.x * R).toFixed(1)],
                tw: [P.twist[0], +(m.torso.rotation.y * R).toFixed(1)],
                ph: p.fla && p.fla.pc ? +(p.fla.pc.t / p.fla.pc.T).toFixed(3) : null,
                ti: +(st.t / window.__mbT).toFixed(3),
              };
            }
            return out;
          });
          console.log('    比對', JSON.stringify(cmp));
        }
      }
      const cols = Math.min(COLS, N);
      const sheet = await browser.newPage({
        viewport: { width: cols * (W * SC), height: Math.ceil(N / cols) * (H * SC) },
      });
      await sheet.setContent(
        `<body style="margin:0;background:#000;display:grid;grid-template-columns:repeat(${cols},${W * SC}px)">${shots
          .map(
            (s, k) =>
              `<div style="position:relative"><img src="${s}" width="${W * SC}" height="${H * SC}" style="display:block"><span style="position:absolute;left:4px;top:2px;color:#fff;font:11px monospace;text-shadow:0 0 3px #000">${(k * DT).toFixed(2)}</span></div>`,
          )
          .join('')}</body>`,
      );
      const file = path.join(OUT, `${name}${TAG}-c${CAM}.jpg`);
      await sheet.screenshot({ path: file, type: 'jpeg', quality: 88 });
      await sheet.close();
      console.log('  → ' + file);
    }
    fs.writeFileSync(path.join(OUT, 'clips.json'), JSON.stringify(clips));
    if (errs.length) console.log('錯誤：\n' + [...new Set(errs)].slice(0, 10).join('\n'));
  } finally {
    await browser.close();
  }
})();
