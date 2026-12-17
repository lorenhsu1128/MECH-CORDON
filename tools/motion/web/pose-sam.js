// 動作工坊：照片取姿勢的「精準」模式（11d，docs/motion-workshop-design.md 第 11 節）。
// WSL 的 SAM 3D Body（tools/motion/wsl/sam3d_worker.py，伺服器的 /api/motion/photo）推出 70 個人體點（MHR70）的 3D 位置，
// 排成 MediaPipe 的 33 個點（pose-photo.js 的 toBody 吃的格式）。動漫圖先看它推出來的 2D 點、拖曳修正，
// 修正過的點當提示重推一次（模型自己挑最偏的點逐一加進去）。

// MediaPipe 的 33 個點 ← MHR70 的編號（眼睛內外角、嘴角沒有，用最近的點）
const MP_FROM_MHR = [
  0, 1, 1, 1, 2, 2, 2, 3, 4, 0, 0, 5, 6, 7, 8, 62, 41, 58, 37, 46, 25, 42, 21, 9, 10, 11, 12, 13, 14, 17, 20,
  15, 18,
];

// 可以拖曳修正的點：[MHR70 編號, 名稱, 側（r／l／c）]
export const EDIT_PTS = [
  [0, '鼻子', 'c'],
  [6, '右肩', 'r'],
  [8, '右肘', 'r'],
  [41, '右腕', 'r'],
  [5, '左肩', 'l'],
  [7, '左肘', 'l'],
  [62, '左腕', 'l'],
  [10, '右髖', 'r'],
  [12, '右膝', 'r'],
  [14, '右踝', 'r'],
  [20, '右跟', 'r'],
  [18, '右尖', 'r'],
  [9, '左髖', 'l'],
  [11, '左膝', 'l'],
  [13, '左踝', 'l'],
  [17, '左跟', 'l'],
  [15, '左尖', 'l'],
];
const EDGES = [
  [6, 5],
  [6, 8],
  [8, 41],
  [5, 7],
  [7, 62],
  [6, 10],
  [5, 9],
  [10, 9],
  [10, 12],
  [12, 14],
  [14, 20],
  [20, 18],
  [14, 18],
  [9, 11],
  [11, 13],
  [13, 17],
  [17, 15],
  [13, 15],
  [0, 69],
];
const COL = { r: '#ff5a5a', l: '#5ab0ff', c: '#e8e85a' };
const sideOf = (i) => (EDIT_PTS.find((p) => p[0] === i) || [0, 0, 'c'])[2];

// SAM 3D Body 的結果（k3＝公尺，x 往右、y 往下、z 往前＝離開鏡頭；k2＝像素）→ MediaPipe 的世界點（同一個座標慣例）。
// 2D 點在圖外（照片只拍到半身）的當作看不到（visibility 0），toBody 就不改那隻手腳
export function toWl(res) {
  const k3 = res.k3 || res,
    k2 = res.k2,
    m = 0.02;
  const inside = (i) =>
    !k2 ||
    (k2[i][0] >= -m * res.w &&
      k2[i][0] <= (1 + m) * res.w &&
      k2[i][1] >= -m * res.h &&
      k2[i][1] <= (1 + m) * res.h);
  return MP_FROM_MHR.map((i) => ({ x: k3[i][0], y: k3[i][1], z: k3[i][2], visibility: inside(i) ? 1 : 0 }));
}

// 圖（img／canvas）→ base64 JPEG；長邊最多 max 像素（回傳的縮放比例 k：原圖像素 × k＝送出的像素）
export function encodeImage(img, max = 1280) {
  const w = img.naturalWidth || img.videoWidth || img.width,
    h = img.naturalHeight || img.videoHeight || img.height;
  const k = Math.min(1, max / Math.max(w, h));
  const cv = document.createElement('canvas');
  cv.width = Math.round(w * k);
  cv.height = Math.round(h * k);
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, cv.width, cv.height);
  g.drawImage(img, 0, 0, cv.width, cv.height);
  return { b64: cv.toDataURL('image/jpeg', 0.92).split(',')[1], k, w: cv.width, h: cv.height };
}

// 編輯器：畫圖＋點與骨頭，點可以拖曳；auto＝模型推出來的 2D 點（骨架照它畫），pts＝{ MHR 編號: [x, y] }＝
// 拖過的點用使用者的位置、其他照模型的（送出的像素），moved＝拖過的編號。拖過的點畫成白色空心圈、
// 虛線連到模型目前放的位置，重推之後看得出模型有沒有跟上。encK＝encodeImage 的 k（原圖像素 × k＝送出的像素）
export function pointEditor(cv, img, encK, onChange) {
  const E = {
    pts: {},
    auto: null,
    moved: new Set(),
    set(k2n) {
      E.auto = k2n.map((p) => p.slice());
      for (const [i] of EDIT_PTS) if (!E.moved.has(i)) E.pts[i] = k2n[i].slice();
      draw();
    },
    reset() {
      E.moved.clear();
    },
  };
  const w = img.naturalWidth || img.videoWidth || img.width,
    h = img.naturalHeight || img.videoHeight || img.height;
  const sc = Math.min(1, 460 / Math.max(w, h));
  cv.width = Math.round(w * sc);
  cv.height = Math.round(h * sc);
  const toCv = (p) => [(p[0] / encK) * sc, (p[1] / encK) * sc];
  const fromCv = (x, y) => [(x / sc) * encK, (y / sc) * encK];
  function draw() {
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; // 透明的圖（去背的立繪）墊白底
    g.fillRect(0, 0, cv.width, cv.height);
    g.drawImage(img, 0, 0, cv.width, cv.height);
    if (!E.auto) return;
    const A = E.auto;
    g.lineWidth = 2;
    g.setLineDash([]);
    for (const [a, b] of EDGES) {
      const [x0, y0] = toCv(A[a]),
        [x1, y1] = toCv(A[b]);
      g.strokeStyle = COL[sideOf(a) === 'c' ? sideOf(b) : sideOf(a)];
      g.beginPath();
      g.moveTo(x0, y0);
      g.lineTo(x1, y1);
      g.stroke();
    }
    for (const [i, , s] of EDIT_PTS) {
      const [x, y] = toCv(A[i]);
      g.fillStyle = COL[s];
      g.strokeStyle = '#000';
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(x, y, 4.5, 0, Math.PI * 2);
      g.fill();
      g.stroke();
    }
    // 拖過的點：白色空心圈＋虛線連到模型的位置
    for (const i of E.moved) {
      const [x, y] = toCv(E.pts[i]),
        [ax, ay] = toCv(A[i]);
      g.strokeStyle = '#fff';
      g.lineWidth = 1.5;
      g.setLineDash([4, 3]);
      g.beginPath();
      g.moveTo(ax, ay);
      g.lineTo(x, y);
      g.stroke();
      g.setLineDash([]);
      g.lineWidth = 3;
      g.strokeStyle = '#000';
      g.beginPath();
      g.arc(x, y, 7, 0, Math.PI * 2);
      g.stroke();
      g.lineWidth = 2;
      g.strokeStyle = '#fff';
      g.stroke();
    }
  }
  E.draw = draw;
  let drag = null;
  const pos = (ev) => {
    const r = cv.getBoundingClientRect();
    return [((ev.clientX - r.left) * cv.width) / r.width, ((ev.clientY - r.top) * cv.height) / r.height];
  };
  cv.onpointerdown = (ev) => {
    const [x, y] = pos(ev);
    let best = null,
      bd = 14;
    for (const [i] of EDIT_PTS) {
      if (!E.pts[i]) continue;
      const [px, py] = toCv(E.pts[i]);
      const d = Math.hypot(px - x, py - y);
      if (d < bd) ((bd = d), (best = i));
    }
    if (best == null) return;
    drag = best;
    cv.setPointerCapture(ev.pointerId);
    ev.preventDefault();
  };
  cv.onpointermove = (ev) => {
    if (drag == null) return;
    const [x, y] = pos(ev);
    E.pts[drag] = fromCv(Math.max(0, Math.min(cv.width, x)), Math.max(0, Math.min(cv.height, y)));
    E.moved.add(drag);
    draw();
  };
  cv.onpointerup = () => {
    if (drag != null && onChange) onChange(drag);
    drag = null;
  };
  cv.style.touchAction = 'none';
  cv.style.cursor = 'crosshair';
  draw();
  return E;
}

// 影片（File／Blob）→ 每 step 秒一張 JPEG（照實際速度播放、每個畫面過了下一個取樣時間就截；最多 max 張）
export async function grabFrames(file, step, onProg, max = 120) {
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
    dur = isFinite(v.duration) ? v.duration : 0;
  const grab = (t) => {
    if (out.length >= max) return;
    const e = encodeImage(v, 960);
    out.push({ t, b64: e.b64, k: e.k });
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
        if (!v.ended && out.length < max) v.requestVideoFrameCallback(cb);
        else res();
      };
      v.requestVideoFrameCallback(cb);
      v.onended = () => setTimeout(res, 50);
      v.play().catch(res);
    });
    dur = Math.max(dur, v.currentTime);
    v.pause();
  } else {
    for (let t = 0; t <= dur + 1e-6 && out.length < max; t += step) {
      v.currentTime = Math.min(t, Math.max(0, dur - 0.01));
      await new Promise((r) => (v.onseeked = r));
      grab(t);
      if (onProg) onProg(t / dur);
    }
  }
  URL.revokeObjectURL(v.src);
  return { dur, frames: out };
}
