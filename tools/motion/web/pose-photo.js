// 動作工坊：從照片／影片取姿勢（第 5 期）。MediaPipe 的 Pose Landmarker 抓 33 個人體點（世界座標，公尺、以骨盆為原點），
// 換成工坊的「身體座標的骨頭方向」（和 mech.js／humanoid.js 的 measure() 同一個格式）→ Soma.solve → 角色骨架擬合。
// 程式庫：/lib/motion-pose.js（PoseLandmarker）＋ /lib/gaze-assets.js 的 wasm（眼動追蹤同一份）；模型 /api/motion/pose-model。

let lib = null; // { L, files, model }
const pl = {}; // 'IMAGE'／'VIDEO' → PoseLandmarker

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error('載入失敗：' + src));
    document.head.appendChild(s);
  });
}
const b64buf = (b64) => {
  const s = atob(b64),
    u = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
  return u;
};
async function landmarker(mode) {
  if (pl[mode]) return pl[mode];
  if (!lib) {
    if (!window.MECH_CORDON_GAZE) await loadScript('/lib/gaze-assets.js');
    if (!window.MotionPoseLib) await loadScript('/lib/motion-pose.js');
    const G = window.MECH_CORDON_GAZE;
    const r = await fetch('/api/motion/pose-model');
    if (!r.ok) throw new Error('找不到姿勢模型（tools/motion/models/pose_landmarker_full.task）');
    lib = {
      L: window.MotionPoseLib,
      files: {
        wasmLoaderPath: URL.createObjectURL(new Blob([G.loader], { type: 'text/javascript' })),
        wasmBinaryPath: URL.createObjectURL(new Blob([b64buf(G.wasm)], { type: 'application/wasm' })),
      },
      model: new Uint8Array(await r.arrayBuffer()),
    };
  }
  const opt = (delegate) => ({
    baseOptions: { modelAssetBuffer: lib.model, delegate },
    runningMode: mode,
    numPoses: 1,
  });
  try {
    pl[mode] = await lib.L.PoseLandmarker.createFromOptions(lib.files, opt('GPU'));
  } catch (e) {
    pl[mode] = await lib.L.PoseLandmarker.createFromOptions(lib.files, opt('CPU'));
  }
  return pl[mode];
}

// 33 個點的編號（MediaPipe Pose）
const P = {
  nose: 0,
  lEar: 7,
  rEar: 8,
  lSh: 11,
  rSh: 12,
  lEl: 13,
  rEl: 14,
  lWr: 15,
  rWr: 16,
  lIdx: 19,
  rIdx: 20,
  lHip: 23,
  rHip: 24,
  lKn: 25,
  rKn: 26,
  lAn: 27,
  rAn: 28,
  lHeel: 29,
  rHeel: 30,
  lToe: 31,
  rToe: 32,
};
export const BONES = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
  [23, 25],
  [25, 27],
  [27, 29],
  [29, 31],
  [24, 26],
  [26, 28],
  [28, 30],
  [30, 32],
  [0, 7],
  [0, 8],
];

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const nrm = (a) => mul(a, 1 / (len(a) || 1));
const mid = (a, b) => mul(add(a, b), 0.5);

// 世界點（MediaPipe：x 往畫面右、y 往下、z 往畫面裡）→ 身體座標的骨頭方向
// minVis：可見度低於它的手腳不寫（交給目前的姿勢），回傳的 miss 列出略過的部位
export function toBody(wl, o = {}) {
  const minVis = o.minVis ?? 0.35;
  const W = wl.map((p) => [p.x, -p.y, -p.z]); // Y 朝上、+Z 朝鏡頭
  const vis = (i) => (wl[i].visibility ?? 1) >= minVis;
  const hipR = sub(W[P.rHip], W[P.lHip]);
  const R = nrm([hipR[0], 0, hipR[2]]),
    U = [0, 1, 0],
    F = cross(U, R);
  const body = (v) => {
    const n = nrm(v);
    return [dot(n, R), dot(n, U), dot(n, F)];
  };
  const dir = (a, b) => body(sub(W[b], W[a]));
  const out = {},
    miss = [];
  for (const [s, S] of [
    ['r', 'r'],
    ['l', 'l'],
  ]) {
    const hip = P[S + 'Hip'],
      kn = P[S + 'Kn'],
      an = P[S + 'An'],
      heel = P[S + 'Heel'],
      toe = P[S + 'Toe'];
    if (vis(kn) && vis(an)) {
      out['thigh' + s] = dir(hip, kn);
      out['shin' + s] = dir(kn, an);
      if (vis(toe) && vis(heel)) out['foot' + s] = dir(heel, toe);
    } else miss.push(s === 'r' ? '右腳' : '左腳');
    if (vis(P[S + 'El']) && vis(P[S + 'Wr'])) {
      out['up' + s] = dir(P[S + 'Sh'], P[S + 'El']);
      out['fore' + s] = dir(P[S + 'El'], P[S + 'Wr']);
    } else miss.push(s === 'r' ? '右手' : '左手');
  }
  const mh = mid(W[P.lHip], W[P.rHip]),
    ms = mid(W[P.lSh], W[P.rSh]);
  out.chestU = body(sub(ms, mh));
  out.chestR = dir(P.lSh, P.rSh);
  out.pelvR = body(hipR);
  // 骨盆的上方：照片看不出骨盆的前後傾，取直立與上身方向之間（往上身偏 3 成）
  const cu = nrm(sub(ms, mh));
  out.pelvU = body(add(mul(U, 0.7), mul(cu, 0.3)));
  if (vis(P.nose)) out.headF = body(sub(W[P.nose], mid(W[P.lEar], W[P.rEar])));
  // 骨盆高度：骨盆到最低的腳踝 ÷ 腿長
  const legLen =
    (len(sub(W[P.rKn], W[P.rHip])) +
      len(sub(W[P.rAn], W[P.rKn])) +
      len(sub(W[P.lKn], W[P.lHip])) +
      len(sub(W[P.lAn], W[P.lKn]))) /
    2;
  const ank = Math.min(W[P.rAn][1], W[P.lAn][1]);
  // 兩隻腳都看得到才算（半身照的腳是猜的）
  if (vis(P.rKn) && vis(P.rAn) && vis(P.lKn) && vis(P.lAn))
    out.hipY = Math.max(0.15, Math.min(1.05, (mh[1] - ank) / (legLen || 1)));
  return { b: out, miss };
}

// 一張圖（HTMLImageElement／Canvas）→ { lm（畫面上的點 0～1）, wl（世界點）} 或 null
export async function detectImage(img) {
  const L = await landmarker('IMAGE');
  const r = L.detect(img);
  if (!r.landmarks || !r.landmarks.length) return null;
  return { lm: r.landmarks[0], wl: r.worldLandmarks[0] };
}

// 影片（File／Blob）→ 每 step 秒一格 [{ t, lm, wl }]（抓不到人的格略過）
// 照實際的速度播放、每個畫面（requestVideoFrameCallback）過了下一個取樣時間就抓：
// 錄影的 webm 常常沒有索引，跳著找（seek）會停在關鍵格
export async function detectVideo(file, step, onProg) {
  const L = await landmarker('VIDEO');
  const v = document.createElement('video');
  v.muted = true;
  v.playsInline = true;
  v.src = URL.createObjectURL(file);
  await new Promise((res, rej) => {
    v.onloadeddata = res;
    v.onerror = () => rej(new Error('讀不了這個影片'));
  });
  const out = [];
  let next = 0,
    last = -1,
    dur = isFinite(v.duration) ? v.duration : 0;
  const grab = (t) => {
    const ts = Math.max(last + 1, Math.round(t * 1000));
    last = ts;
    const r = L.detectForVideo(v, ts);
    if (r.landmarks && r.landmarks.length) out.push({ t, lm: r.landmarks[0], wl: r.worldLandmarks[0] });
  };
  if (v.requestVideoFrameCallback) {
    await new Promise((res) => {
      const cb = (now, meta) => {
        const t = meta.mediaTime;
        if (t + 1e-3 >= next) {
          grab(t);
          next = t + step;
          if (onProg && dur) onProg(Math.min(1, t / dur));
        }
        if (!v.ended) v.requestVideoFrameCallback(cb);
      };
      v.requestVideoFrameCallback(cb);
      v.onended = () => setTimeout(res, 50);
      v.play().catch(res);
    });
    dur = Math.max(dur, v.currentTime);
  } else {
    for (let t = 0; t <= dur + 1e-6; t += step) {
      v.currentTime = Math.min(t, Math.max(0, dur - 0.01));
      await new Promise((r) => (v.onseeked = r));
      grab(t);
      if (onProg) onProg(t / dur);
    }
  }
  URL.revokeObjectURL(v.src);
  return { dur, frames: out, w: v.videoWidth, h: v.videoHeight };
}

// 預覽：圖＋抓到的點與骨頭（右側紅、左側藍）
export function drawPose(cv, img, lm) {
  const w = img.naturalWidth || img.videoWidth || img.width,
    h = img.naturalHeight || img.videoHeight || img.height;
  const k = Math.min(1, 420 / Math.max(w, h));
  cv.width = Math.round(w * k);
  cv.height = Math.round(h * k);
  const g = cv.getContext('2d');
  g.drawImage(img, 0, 0, cv.width, cv.height);
  if (!lm) return;
  g.lineWidth = 3;
  for (const [a, b] of BONES) {
    const side = a % 2 === 0 && b % 2 === 0 && a > 10 ? '#ff5a5a' : a % 2 && b % 2 ? '#5ab0ff' : '#e8e85a';
    g.strokeStyle = side;
    g.beginPath();
    g.moveTo(lm[a].x * cv.width, lm[a].y * cv.height);
    g.lineTo(lm[b].x * cv.width, lm[b].y * cv.height);
    g.stroke();
  }
}
