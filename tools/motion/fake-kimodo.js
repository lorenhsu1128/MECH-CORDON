// 動作工坊的假 Kimodo（測試用：MECHSHEET_FAKE＝1 時 server-motion.js 用它代替 WSL 的 kimodo_worker.py）：
// 協定相同；不管文字，從 SOMA 的靜止姿勢做一段往前走的動作（腿前後擺、膝蓋彎），每格 77 個關節的世界位置（Y 朝上）。
//   node tools/motion/fake-kimodo.js <soma-ref.json>
const readline = require('readline');
const fs = require('fs');
const ref = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const say = (o) => process.stdout.write('@@' + JSON.stringify(o) + '\n');
const FPS = 30;
const N = ref.joints.length;
// 四元數
const qmul = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
  a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
  a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const qrot = (q, v) => {
  const p = qmul(qmul(q, [v[0], v[1], v[2], 0]), [-q[0], -q[1], -q[2], q[3]]);
  return [p[0], p[1], p[2]];
};
// 靜止姿勢的世界位置（local 是模型座標，Y 朝上）
const W = [],
  Q = [];
for (let j = 0; j < N; j++) {
  const L = ref.local[j],
    p = ref.parents[j];
  if (p < 0) {
    W[j] = L.slice(0, 3);
    Q[j] = L.slice(3);
  } else {
    const o = qrot(Q[p], L.slice(0, 3));
    W[j] = [W[p][0] + o[0], W[p][1] + o[1], W[p][2] + o[2]];
    Q[j] = qmul(Q[p], L.slice(3));
  }
}
const I = Object.fromEntries(ref.joints.map((k, i) => [k, i]));
const desc = (r) =>
  ref.joints
    .map((_, j) => j)
    .filter((j) => {
      for (let k = j; k >= 0; k = ref.parents[k]) if (k === r) return true;
      return false;
    });
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const R = sub(W[I.RightLeg], W[I.LeftLeg]);
const lat = (() => {
  const l = Math.hypot(R[0], R[2]);
  return [R[0] / l, 0, R[2] / l];
})();
const fwd = [-lat[2], 0, lat[0]]; // 上 × 右
// 繞水平軸（lat）轉 a 弧度、以 c 為中心
function rot(P, ids, c, a) {
  const q = [lat[0] * Math.sin(a / 2), 0, lat[2] * Math.sin(a / 2), Math.cos(a / 2)];
  for (const j of ids) {
    const v = qrot(q, sub(P[j], c));
    P[j] = [c[0] + v[0], c[1] + v[1], c[2] + v[2]];
  }
}
function walk(T) {
  const L = { thigh: desc(I.LeftLeg), shin: desc(I.LeftShin) },
    Rr = { thigh: desc(I.RightLeg), shin: desc(I.RightShin) };
  const out = [],
    con = [];
  for (let f = 0; f < T; f++) {
    const t = f / FPS,
      ph = t * 2 * Math.PI * 0.9;
    const P = W.map((p) => p.slice());
    for (const [leg, s] of [
      [L, 1],
      [Rr, -1],
    ]) {
      const sw = Math.sin(ph) * s;
      rot(P, leg.thigh, P[leg.thigh[0]].slice(), -0.45 * sw);
      rot(P, leg.shin, P[leg.shin[0]].slice(), 0.5 * Math.max(0, -Math.cos(ph) * s));
    }
    const d = 1.1 * t;
    out.push(P.map((p) => [p[0] + fwd[0] * d, p[1], p[2] + fwd[2] * d].map((x) => +x.toFixed(4))));
    const l = Math.sin(ph) < 0 ? 1 : 0;
    con.push([l, l, 1 - l, 1 - l]);
  }
  return { joints: out, contacts: con };
}
setTimeout(() => say({ ready: true, joints: N, fps: FPS, model: 'fake' }), 200);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let job;
  try {
    job = JSON.parse(line);
  } catch (e) {
    return;
  }
  if (job.op === 'quit') process.exit(0);
  if (job.op === 'ping') return say({ id: job.id, ok: true });
  const T = Math.round((job.durations || [4]).reduce((a, b) => a + b, 0) * FPS);
  const samples = [];
  for (let i = 0; i < (job.n || 1); i++) samples.push(walk(T));
  say({ id: job.id, ok: true, fps: FPS, names: ref.joints, samples, ms: 5 });
});
