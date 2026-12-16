// 動作工坊：SOMA 人體骨架（MotionBricks 的骨架，77 個關節）的運算——正向運算、從「身體座標的骨頭方向」解出姿勢。
// 參考資料 /motion/soma-ref.json 由 tools/motion/wsl/dump_soma.py 匯出（關節、父節點、參考姿勢的局部變換、模型 → 執行時的變換）。
// 姿勢＝每個關節的局部變換 [px, py, pz, qx, qy, qz, qw]；根節點（Hips）在執行時的座標（Z 朝上），和 MotionBricks 的輸入輸出相同。
// 身體座標＝(右, 上, 前)；SOMA 的模型座標＝(左＝+X, 上＝+Y, 前＝+Z)。

// ---------- 四元數（x, y, z, w） ----------
export const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
export const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export function qrot(q, v) {
  const u = [q[0], q[1], q[2]];
  const t = cross(u, v).map((x, i) => x + q[3] * v[i]);
  const t2 = cross(u, t);
  return [v[0] + 2 * t2[0], v[1] + 2 * t2[1], v[2] + 2 * t2[2]];
}
export function qarc(a, b) {
  a = norm(a);
  b = norm(b);
  const d = dot(a, b);
  if (d < -0.9999) {
    let ax = cross(a, [1, 0, 0]);
    if (Math.hypot(...ax) < 1e-3) ax = cross(a, [0, 1, 0]);
    ax = norm(ax);
    return [ax[0], ax[1], ax[2], 0];
  }
  const c = cross(a, b);
  const q = [c[0], c[1], c[2], 1 + d];
  const l = Math.hypot(...q);
  return q.map((x) => x / l);
}
function qslerpId(q, t) {
  if (q[3] < 0) q = q.map((x) => -x);
  const ang = 2 * Math.acos(Math.max(-1, Math.min(1, q[3])));
  if (ang < 1e-6) return [0, 0, 0, 1];
  const s = Math.sin(ang / 2);
  const h = (ang * t) / 2;
  return [(q[0] / s) * Math.sin(h), (q[1] / s) * Math.sin(h), (q[2] / s) * Math.sin(h), Math.cos(h)];
}
export function qslerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) {
    b = b.map((x) => -x);
    d = -d;
  }
  if (d > 0.9995) {
    const r = a.map((x, i) => x + (b[i] - x) * t);
    const l = Math.hypot(...r);
    return r.map((x) => x / l);
  }
  const th = Math.acos(d),
    s = Math.sin(th);
  const ka = Math.sin((1 - t) * th) / s,
    kb = Math.sin(t * th) / s;
  return a.map((x, i) => x * ka + b[i] * kb);
}
// 3×3（欄＝右、上、前）→ 四元數
function qfromMat(m) {
  const t = m[0][0] + m[1][1] + m[2][2];
  if (t > 0) {
    const s = Math.sqrt(t + 1) * 2;
    return [(m[2][1] - m[1][2]) / s, (m[0][2] - m[2][0]) / s, (m[1][0] - m[0][1]) / s, s / 4];
  }
  const dg = [m[0][0], m[1][1], m[2][2]];
  const i = dg.indexOf(Math.max(...dg)),
    j = (i + 1) % 3,
    k = (i + 2) % 3;
  const s = Math.sqrt(m[i][i] - m[j][j] - m[k][k] + 1) * 2;
  const q = [0, 0, 0, 0];
  q[i] = s / 4;
  q[j] = (m[j][i] + m[i][j]) / s;
  q[k] = (m[k][i] + m[i][k]) / s;
  q[3] = (m[k][j] - m[j][k]) / s;
  return q;
}
// 右、上 → 正交的座標軸矩陣（m[列][欄]，欄＝右、上、前）
function frame(r, u) {
  r = norm(r);
  const ud = dot(u, r);
  u = norm([u[0] - r[0] * ud, u[1] - r[1] * ud, u[2] - r[2] * ud]);
  const f = cross(r, u);
  return [0, 1, 2].map((i) => [r[i], u[i], f[i]]);
}
const matMulT = (A, B) =>
  [0, 1, 2].map((i) => [0, 1, 2].map((j) => A[i][0] * B[j][0] + A[i][1] * B[j][1] + A[i][2] * B[j][2])); // A·Bᵀ
const c = (v) => [-v[0], v[1], v[2]]; // 身體座標（右, 上, 前）→ SOMA 的模型座標

export class Soma {
  constructor(ref) {
    this.ref = ref;
    this.names = ref.joints;
    this.n = ref.joints.length;
    this.par = ref.parents;
    this.Lp = ref.local.map((x) => x.slice(0, 3));
    this.Lq = ref.local.map((x) => x.slice(3));
    this.rt = ref.toRuntime; // [px, py, pz, qx, qy, qz, qw]
    this.ix = Object.fromEntries(this.names.map((n, i) => [n, i]));
    this.P4 = ref.P4;
    this.hz = ref.hz;
    const w = this.fkLocal(this.Lq);
    this.Wq0 = w.Wq;
    this.Wp0 = w.Wp;
  }
  // 模型座標（Y 朝上）的正向運算
  fkLocal(Lq, rootP) {
    const Wp = [],
      Wq = [];
    for (let j = 0; j < this.n; j++) {
      const p = this.par[j];
      if (p < 0) {
        Wp[j] = rootP || this.Lp[j];
        Wq[j] = Lq[j];
      } else {
        Wq[j] = qmul(Wq[p], Lq[j]);
        const o = qrot(Wq[p], this.Lp[j]);
        Wp[j] = [Wp[p][0] + o[0], Wp[p][1] + o[1], Wp[p][2] + o[2]];
      }
    }
    return { Wp, Wq };
  }
  // 姿勢（執行時的局部變換，77×7）→ 每個關節的世界位置（Z 朝上，和 MotionBricks 的 compute_world_transforms 相同）
  world(pose) {
    const Wp = [],
      Wq = [];
    for (let j = 0; j < this.n; j++) {
      const L = pose[j],
        p = this.par[j];
      if (p < 0) {
        Wp[j] = L.slice(0, 3);
        Wq[j] = L.slice(3);
      } else {
        Wq[j] = qmul(Wq[p], L.slice(3));
        const o = qrot(Wq[p], L.slice(0, 3));
        Wp[j] = [Wp[p][0] + o[0], Wp[p][1] + o[1], Wp[p][2] + o[2]];
      }
    }
    return Wp;
  }
  // 參考姿勢的世界位置（Y 朝上）
  refPos() {
    return this.Wp0.map((p) => p.slice());
  }
  // 根節點換到執行時的座標（Z 朝上）
  toRuntime(L) {
    const rq = this.rt.slice(3),
      rp = this.rt.slice(0, 3);
    const out = L.map((x) => x.slice());
    const p = qrot(rq, L[0].slice(0, 3));
    out[0] = [rp[0] + p[0], rp[1] + p[1], rp[2] + p[2], ...qmul(rq, L[0].slice(3))];
    return out;
  }
  // ---------- 根節點（第 4 期：路線、轉場） ----------
  // 姿勢（執行時的座標）的朝向：右腿 − 左腿的水平方向（弧度，繞 Z）
  heading(pose) {
    const W = this.world(pose);
    const r = [
      W[this.ix.RightLeg][0] - W[this.ix.LeftLeg][0],
      W[this.ix.RightLeg][1] - W[this.ix.LeftLeg][1],
    ];
    return Math.atan2(r[1], r[0]);
  }
  // 整個人繞原點的垂直軸轉 dyaw、再平移 (dx, dy)（執行時的座標：Z 朝上）
  place(pose, dx, dy, dyaw) {
    const out = pose.map((x) => x.slice());
    const qz = [0, 0, Math.sin(dyaw / 2), Math.cos(dyaw / 2)];
    const p = qrot(qz, pose[0].slice(0, 3));
    out[0] = [p[0] + dx, p[1] + dy, p[2], ...qmul(qz, pose[0].slice(3))];
    return out;
  }
  // 身體座標的根節點位移（從標準的朝向看：前、右，公尺；轉向＝弧度，正＝左轉）
  withRoot(pose, fwd, right, yaw) {
    if (!fwd && !right && !yaw) return pose;
    // 參考姿勢的朝向（正前方）→ 執行時的前、右
    const h = this.heading(this.refPose());
    const R = [Math.cos(h), Math.sin(h)],
      F = [-R[1], R[0]]; // 上(+Z) × 右
    return this.place(pose, fwd * F[0] + right * R[0], fwd * F[1] + right * R[1], yaw || 0);
  }
  // 參考姿勢（執行時的座標）
  refPose() {
    return this.toRuntime(this.ref.local.map((x) => x.slice()));
  }
  // 身體座標的骨頭方向（工坊的 mech.js 量出來的）→ 姿勢（執行時的座標）
  // b：thighr／shinr／footr／upr／forer（左邊 l）、chestU／chestR、pelvU／pelvR、headF、hipY
  solve(b) {
    const I = this.ix,
      n = this.n;
    const Wq = new Array(n),
      Wp = new Array(n);
    const D = matMulT(frame(c(b.pelvR), c(b.pelvU)), frame([-1, 0, 0], [0, 1, 0]));
    const hips = I.Hips;
    Wq[hips] = qmul(qfromMat(D), this.Wq0[hips]);
    const ank = this.Wp0[I.RightFoot][1];
    Wp[hips] = [0, ank + (this.Lp[hips][1] - ank) * (b.hipY ?? 1), 0];
    const Dc = qfromMat(matMulT(frame(c(b.chestR), c(b.chestU)), frame([-1, 0, 0], [0, 1, 0])));
    const chestT = qmul(Dc, this.Wq0[I.Chest]);
    const limbs = {},
      feet = {};
    for (const [S, s] of [
      ['Left', 'l'],
      ['Right', 'r'],
    ]) {
      limbs[I[S + 'Arm']] = [I[S + 'ForeArm'], b['up' + s]];
      limbs[I[S + 'ForeArm']] = [I[S + 'Hand'], b['fore' + s]];
      limbs[I[S + 'Leg']] = [I[S + 'Shin'], b['thigh' + s]];
      limbs[I[S + 'Shin']] = [I[S + 'Foot'], b['shin' + s]];
      feet[I[S + 'Foot']] = [I[S + 'ToeBase'], b['foot' + s]];
    }
    const spine = { [I.Spine1]: 1 / 3, [I.Spine2]: 1 / 2, [I.Chest]: 1 };
    const neck = { [I.Neck1]: 0.5, [I.Head]: 1 };
    for (let j = 0; j < n; j++) {
      const p = this.par[j];
      if (p < 0) continue;
      Wq[j] = qmul(Wq[p], this.Lq[j]);
      const o = qrot(Wq[p], this.Lp[j]);
      Wp[j] = [Wp[p][0] + o[0], Wp[p][1] + o[1], Wp[p][2] + o[2]];
      if (spine[j] !== undefined) {
        let cur = Wq[j];
        for (let k = j + 1; k <= I.Chest; k++) cur = qmul(cur, this.Lq[k]);
        Wq[j] = qmul(qslerpId(qmul(chestT, qinv(cur)), spine[j]), Wq[j]);
      } else if (neck[j] !== undefined && b.headF) {
        let cur = Wq[j];
        for (let k = j + 1; k <= I.Head; k++) cur = qmul(cur, this.Lq[k]);
        const f = qrot(qmul(cur, qinv(this.Wq0[I.Head])), [0, 0, 1]);
        Wq[j] = qmul(qslerpId(qarc(f, c(b.headF)), neck[j]), Wq[j]);
      } else if (limbs[j] && limbs[j][1]) {
        const [ch, tgt] = limbs[j];
        Wq[j] = qmul(qarc(qrot(Wq[j], this.Lp[ch]), c(tgt)), Wq[j]);
      } else if (feet[j] && feet[j][1]) {
        const [ch, tgt] = feet[j];
        const d = qrot(Wq[j], this.Lp[ch]);
        const ref = qrot(this.Wq0[j], this.Lp[ch]); // 機甲靜止時腳掌朝正前方：只套「從正前方到目前」的轉動
        const want = qrot(qarc([0, 0, 1], c(tgt)), ref);
        Wq[j] = qmul(qarc(d, want), Wq[j]);
      }
    }
    const L = [];
    for (let j = 0; j < n; j++) {
      const p = this.par[j];
      const q = p < 0 ? Wq[j] : qmul(qinv(Wq[p]), Wq[j]);
      L[j] = [...(j === hips ? Wp[hips] : this.Lp[j]), ...q];
    }
    return this.toRuntime(L);
  }
}

// 畫骨架用的連線（只畫主要的骨頭，略過手指與臉）
export function somaBones(S) {
  const skip = /(Thumb|Index|Middle|Ring|Pinky|Eye|Jaw|Toe(?!Base))/;
  const out = [];
  for (let j = 0; j < S.n; j++) {
    const p = S.par[j];
    if (p < 0 || skip.test(S.names[j]) || skip.test(S.names[p])) continue;
    out.push([p, j]);
  }
  return out;
}
