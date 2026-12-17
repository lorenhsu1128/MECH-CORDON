// 動作工坊：匯入動畫檔（docs/motion-workshop-design.md 第 11 節的 11b）。
// FBX（Mixamo…）、BVH（CMU…）、GLB／glTF（Quaternius…）→ 骨頭對應（humanoid.js 的 detectByName）→ 每格量骨頭的世界位置，
// 排成 MediaPipe 的 33 個點（pose-photo.js 的 toBody，和照片同一條路）→ 身體座標的骨頭方向；骨盆的軌跡 → 根節點的位移。
// 之後由 app.js 挑關鍵姿勢（pickKeys）、每格解成 SOMA 的姿勢（整段直接用），或只把關鍵姿勢交給 MotionBricks 補中間。
// 程式庫：GLTFLoader 在 lib/three/three.js 裡；FBXLoader、BVHLoader 在 /lib/motion-anim.js（第一次用到才載入）。
import { detectByName, missingSlots } from './humanoid.js';
import { toBody } from './pose-photo.js';

function loadScript(src) {
  return new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = res;
    s.onerror = () => rej(new Error('載入失敗：' + src));
    document.head.appendChild(s);
  });
}
async function animLib() {
  if (!window.MotionAnimLib) await loadScript('/lib/motion-anim.js');
  return window.MotionAnimLib;
}
export const ANIM_EXT = '.fbx,.bvh,.glb,.gltf';

// 檔案 → { root（要給 AnimationMixer 的根）, clips, kind }
export async function readAnimFile(name, buf) {
  const ext = String(name).toLowerCase().split('.').pop();
  if (ext === 'bvh') {
    const { BVHLoader } = await animLib();
    const r = new BVHLoader().parse(new TextDecoder().decode(buf));
    const root = new THREE.Group();
    root.add(r.skeleton.bones[0]);
    r.clip.name = r.clip.name || name.replace(/\.[^.]+$/, '');
    return { root, clips: [r.clip], kind: 'BVH' };
  }
  if (ext === 'fbx') {
    const { FBXLoader } = await animLib();
    const g = new FBXLoader().parse(buf, '');
    return { root: g, clips: g.animations || [], kind: 'FBX' };
  }
  if (ext === 'glb' || ext === 'gltf') {
    const data = ext === 'gltf' ? new TextDecoder().decode(buf) : buf;
    const g = await new Promise((res, rej) => new THREE.GLTFLoader().parse(data, '', res, rej));
    return { root: g.scene, clips: g.animations || [], kind: 'GLB' };
  }
  throw new Error('不支援的檔案：' + name + '（可以用 FBX、BVH、GLB）');
}

// 骨頭對應：{ map, miss, src }。所有有名字的節點都算（GLB 的動作檔常常沒有蒙皮，骨頭只是一般節點）
export function mapBones(root) {
  const nodes = [];
  root.traverse((o) => o.name && !o.isMesh && nodes.push(o));
  const map = detectByName(nodes);
  const src = nodes.some((b) => /^mixamorig/i.test(b.name)) ? 'Mixamo' : '名稱';
  return { map, miss: missingSlots(map), src, nodes };
}

const V = () => new THREE.Vector3();
// 取樣：動畫 clip 每 1／hz 秒一格（從 t0 到 t1）→ { b: 每格的骨頭方向, root: 每格 [前, 右, 轉向（弧度，＋左轉）]（來源單位）,
//   leg: 來源的腿長（換算尺度）, n, hz }
export function sampleAnim(file, clip, map, o = {}) {
  const hz = o.hz || 30;
  const root = file.root;
  const byName = {};
  root.traverse((x) => x.name && (byName[x.name] = byName[x.name] || x));
  const B = (k) => byName[map[k]] || null;
  const need = [
    'hips',
    'lUpperLeg',
    'lLowerLeg',
    'lFoot',
    'rUpperLeg',
    'rLowerLeg',
    'rFoot',
    'lUpperArm',
    'lLowerArm',
    'lHand',
    'rUpperArm',
    'rLowerArm',
    'rHand',
    'head',
  ];
  for (const k of need) if (!B(k)) throw new Error('找不到骨頭：' + k);
  const top = B('neck') || B('head');
  const spine = B('spine') || top;
  const wp = (b) => b.getWorldPosition(V());
  const wq = (b) => b.getWorldQuaternion(new THREE.Quaternion());
  // 靜止姿勢（還沒播動畫）：量腳跟、鼻子、耳朵在骨頭局部空間的位置（之後每格跟著骨頭轉）
  root.updateMatrixWorld(true);
  const rest = {};
  for (const s of ['l', 'r']) {
    const an = wp(B(s + 'Foot'));
    const toeB = B(s + 'Toes');
    const toe = toeB ? wp(toeB) : null;
    rest[s] = { an, toe };
  }
  const hR = wp(B('rUpperLeg')).sub(wp(B('lUpperLeg')));
  hR.y = 0;
  hR.normalize();
  const U = new THREE.Vector3(0, 1, 0);
  const F = new THREE.Vector3().crossVectors(U, hR);
  const head0 = wp(B('head'));
  const ground0 = Math.min(rest.l.an.y, rest.r.an.y);
  const H = Math.max(0.01, head0.y - ground0);
  const local = (b, p) => p.clone().sub(wp(b)).applyQuaternion(wq(b).invert());
  const off = {};
  for (const s of ['l', 'r']) {
    const { an, toe } = rest[s];
    const t =
      toe ||
      an
        .clone()
        .addScaledVector(F, 0.09 * H)
        .setY(ground0);
    const heel = an.clone().setY(t.y);
    off[s] = { toe: local(B(s + 'Foot'), t), heel: local(B(s + 'Foot'), heel) };
  }
  off.nose = local(B('head'), head0.clone().addScaledVector(F, 0.06 * H));
  off.lEar = local(B('head'), head0.clone().addScaledVector(hR, -0.045 * H));
  off.rEar = local(B('head'), head0.clone().addScaledVector(hR, 0.045 * H));
  const at = (b, l) => l.clone().applyQuaternion(wq(b)).add(wp(b));

  const mixer = new THREE.AnimationMixer(root);
  const act = mixer.clipAction(clip);
  act.play();
  const t0 = Math.max(0, o.t0 || 0),
    t1 = Math.min(clip.duration, o.t1 == null ? clip.duration : o.t1);
  const n = Math.max(2, Math.round((t1 - t0) * hz) + 1);
  const raw = [];
  for (let i = 0; i < n; i++) {
    mixer.setTime(Math.min(t1, t0 + i / hz));
    root.updateMatrixWorld(true);
    const P = {};
    P.hips = wp(B('hips'));
    for (const s of ['l', 'r']) {
      P[s + 'Hip'] = wp(B(s + 'UpperLeg'));
      P[s + 'Kn'] = wp(B(s + 'LowerLeg'));
      P[s + 'An'] = wp(B(s + 'Foot'));
      P[s + 'Toe'] = at(B(s + 'Foot'), off[s].toe);
      P[s + 'Heel'] = at(B(s + 'Foot'), off[s].heel);
      P[s + 'Sh'] = wp(B(s + 'UpperArm'));
      P[s + 'El'] = wp(B(s + 'LowerArm'));
      P[s + 'Wr'] = wp(B(s + 'Hand'));
    }
    P.nose = at(B('head'), off.nose);
    P.lEar = at(B('head'), off.lEar);
    P.rEar = at(B('head'), off.rEar);
    P.spine = wp(spine);
    raw.push(P);
  }
  mixer.stopAllAction();
  mixer.uncacheRoot(root);
  return fromPoints(raw, hz, H);
}

// 每格的點（THREE.Vector3，Y 朝上：hips、spine、左右的 Hip／Kn／An／Toe／Heel／Sh／El／Wr、nose、lEar、rEar）→ 樣本
function fromPoints(raw, hz, H) {
  const n = raw.length;
  const U = new THREE.Vector3(0, 1, 0);
  // 腿長與地面（整段最低的腳踝：跳起來的時候骨盆高度照樣算，不會被夾掉）
  const d = (a, b) => a.distanceTo(b);
  const P0 = raw[0];
  const leg = (d(P0.lHip, P0.lKn) + d(P0.lKn, P0.lAn) + d(P0.rHip, P0.rKn) + d(P0.rKn, P0.rAn)) / 2;
  const ground = Math.min(...raw.map((P) => Math.min(P.lAn.y, P.rAn.y)));
  const IDX = {
    nose: 0,
    lEar: 7,
    rEar: 8,
    lSh: 11,
    rSh: 12,
    lEl: 13,
    rEl: 14,
    lWr: 15,
    rWr: 16,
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
  const heading = (P) => {
    const r = P.rHip.clone().sub(P.lHip);
    return Math.atan2(-r.z, r.x); // 從上方看逆時針＝左轉
  };
  const h0 = heading(P0);
  const R0 = P0.rHip.clone().sub(P0.lHip).setY(0).normalize();
  const F0 = new THREE.Vector3().crossVectors(U, R0);
  let hPrev = h0,
    hAcc = 0;
  const out = raw.map((P) => {
    const wl = new Array(33).fill(null).map(() => ({ x: 0, y: 0, z: 0, visibility: 1 }));
    for (const [k, i] of Object.entries(IDX)) wl[i] = { x: P[k].x, y: -P[k].y, z: -P[k].z, visibility: 1 };
    const { b } = toBody(wl);
    // 骨盆的上方：照實際的骨盆 → 脊椎（照片才要猜）
    const r = P.rHip.clone().sub(P.lHip).setY(0).normalize();
    const f = new THREE.Vector3().crossVectors(U, r);
    const pu = P.spine.clone().sub(P.hips).normalize();
    b.pelvU = [pu.dot(r), pu.y, pu.dot(f)];
    const mh = P.lHip.clone().add(P.rHip).multiplyScalar(0.5);
    b.hipY = Math.max(0.15, Math.min(3, (mh.y - ground) / (leg || 1)));
    // 根節點：相對第 1 格的前、右（來源單位）與累積的轉向
    const h = heading(P);
    let dh = h - hPrev;
    while (dh > Math.PI) dh -= 2 * Math.PI;
    while (dh < -Math.PI) dh += 2 * Math.PI;
    hAcc += dh;
    hPrev = h;
    const dv = P.hips.clone().sub(P0.hips);
    return { b, root: [dv.dot(F0), dv.dot(R0), hAcc] };
  });
  return { b: out.map((x) => x.b), root: out.map((x) => x.root), leg, n, hz, dur: (n - 1) / hz, H };
}

// SOMA 77 關節的世界位置（文字生成的 Kimodo 輸出：每格 [77][3]，Y 朝上、公尺）→ 樣本（和動畫檔同一個格式）。
// names＝關節名稱；ref＝SOMA 靜止姿勢的位置（soma.refPos()，Y 朝上），量腳掌與頭在靜止時往下／往上偏的角度
export function sampleJoints(names, frames, hz, ref) {
  const I = Object.fromEntries(names.map((k, i) => [k, i]));
  const v = (a) => new THREE.Vector3(a[0], a[1], a[2]);
  const U = new THREE.Vector3(0, 1, 0);
  // 靜止姿勢裡「腳踝 → 腳尖」「頭 → 兩眼中間」偏離水平的角度：每格照這個角度轉回來，才是「正前方」
  const pitch0 = (a, b) => {
    const d = v(ref[b]).sub(v(ref[a]));
    return Math.atan2(d.y, Math.hypot(d.x, d.z));
  };
  const eyes = (R) => v(R[I.LeftEye]).add(v(R[I.RightEye])).multiplyScalar(0.5);
  const footP = pitch0(I.LeftFoot, I.LeftToeBase);
  const hd = eyes(ref).sub(v(ref[I.Head]));
  const headP = Math.atan2(hd.y, Math.hypot(hd.x, hd.z));
  const level = (d, p) => {
    const ax = new THREE.Vector3().crossVectors(d, U);
    if (ax.lengthSq() < 1e-8) return d;
    return d.clone().applyAxisAngle(ax.normalize(), p); // 往上轉 −p（p 負＝原本往下）
  };
  const J = (F, k) => v(F[I[k]]);
  const raw = frames.map((F) => {
    const P = { hips: J(F, 'Hips'), spine: J(F, 'Spine1') };
    for (const [s, S] of [
      ['l', 'Left'],
      ['r', 'Right'],
    ]) {
      P[s + 'Hip'] = J(F, S + 'Leg');
      P[s + 'Kn'] = J(F, S + 'Shin');
      P[s + 'An'] = J(F, S + 'Foot');
      P[s + 'Toe'] = J(F, S + 'ToeBase');
      P[s + 'Heel'] = P[s + 'Toe'].clone().sub(level(P[s + 'Toe'].clone().sub(P[s + 'An']), -footP));
      P[s + 'Sh'] = J(F, S + 'Arm');
      P[s + 'El'] = J(F, S + 'ForeArm');
      P[s + 'Wr'] = J(F, S + 'Hand');
    }
    const h = J(F, 'Head');
    const e = eyes(F);
    P.lEar = h.clone();
    P.rEar = h.clone();
    P.nose = h.clone().add(level(e.sub(h), -headP));
    return P;
  });
  const H = v(ref[I.Head]).y - Math.min(ref[I.LeftFoot][1], ref[I.RightFoot][1]);
  return fromPoints(raw, hz, H);
}

// 挑關鍵姿勢：頭尾＋貪婪地加「用前後兩個關鍵姿勢內插、誤差最大」的那一格，到誤差低於 tol 或關鍵影格到上限。
// 間隔至少 minGap 格（MotionBricks 一個 token＝4 格）
const FEAT = [
  'thighr',
  'shinr',
  'thighl',
  'shinl',
  'upr',
  'forer',
  'upl',
  'forel',
  'chestU',
  'chestR',
  'headF',
  'pelvU',
];
function feat(b) {
  const v = [];
  for (const k of FEAT) {
    const x = b[k] || [0, 0, 0];
    v.push(x[0], x[1], x[2]);
  }
  v.push(b.hipY * 2);
  return v;
}
export function pickKeys(s, o = {}) {
  const tol = o.tol ?? 0.22,
    minGap = o.minGap ?? 4,
    max = o.max ?? Math.min(24, Math.max(2, Math.ceil(s.dur / 0.2) + 1));
  const F = s.b.map(feat);
  // 根節點的位移也算（轉向、往前的距離：以腿長為單位）
  s.root.forEach((r, i) => F[i].push(r[0] / s.leg, r[1] / s.leg, r[2]));
  const n = F.length;
  const keys = [0, n - 1];
  const err = (i, a, b) => {
    const t = (i - a) / (b - a);
    let m = 0;
    for (let c = 0; c < F[i].length; c++) {
      const e = Math.abs(F[a][c] + (F[b][c] - F[a][c]) * t - F[i][c]);
      if (e > m) m = e;
    }
    return m;
  };
  while (keys.length < max) {
    keys.sort((a, b) => a - b);
    let best = -1,
      bi = -1;
    for (let k = 0; k < keys.length - 1; k++) {
      const a = keys[k],
        b = keys[k + 1];
      for (let i = a + minGap; i <= b - minGap; i++) {
        const e = err(i, a, b);
        if (e > best) {
          best = e;
          bi = i;
        }
      }
    }
    if (bi < 0 || best < tol) break;
    keys.push(bi);
  }
  return keys.sort((a, b) => a - b);
}

// 著地：每格 [左跟, 左尖, 右跟, 右尖]（世界位置是 SOMA 執行時的座標：Z 朝上）——貼近整段最低的高度、水平速度慢
export function contactsOf(pos, ix, hz) {
  const J = ['LeftFoot', 'LeftToeBase', 'RightFoot', 'RightToeBase'].map((k) => ix[k]);
  const low = J.map((j) => Math.min(...pos.map((p) => p[j][2])));
  return pos.map((p, i) =>
    J.map((j, c) => {
      const q = pos[Math.max(0, i - 1)][j],
        r = pos[Math.min(pos.length - 1, i + 1)][j];
      const v = (Math.hypot(r[0] - q[0], r[1] - q[1]) * hz) / (i > 0 && i < pos.length - 1 ? 2 : 1);
      return p[j][2] - low[c] < 0.05 && v < 0.5 ? 1 : 0;
    }),
  );
}
