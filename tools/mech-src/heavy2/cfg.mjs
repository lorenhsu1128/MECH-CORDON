// 重裝機型（第二台，暫定名稱 heavy2）：使用者提供的整台 GLB（Tripo 的單一網格、高度正規化成 1）→ 區塊
// 給 scripts/glb-split-mech.mjs 用。座標是來源 GLB 的（+Z 正面、Y 朝上、高度 1；只做右半邊 x<0）
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_heavy2_joints.js', 'TMP_HEAVY2_JOINTS'];
export const SCALE = 10.35; // 和其他機型一樣：Tripo 的高度 1 × 3.45 × 建模倍率 3
export const GROUND = -0.5013; // 腳底
export const LUM = 0.19; // 貼圖亮度在這以上＝main、以下＝joint（橘色＝acc）

// 通過 (x0,y0)、(x1,y1) 的垂直面（沿 z 延伸）：法線朝 +x 那一側
function line2(x0, y0, x1, y1) {
  let n = [y1 - y0, -(x1 - x0), 0];
  const l = Math.hypot(n[0], n[1]);
  n = n.map((v) => v / l);
  if (n[0] < 0) n = n.map((v) => -v);
  return { n, d: n[0] * x0 + n[1] * y0 };
}
const nrm = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 關節（旋轉中心）
export const JOINTS = {
  neck: [0, 0.25, 0.03],
  waist: [0, 0.125, 0],
  shoulder: [-0.245, 0.235, -0.06], // 肩甲塊底下的關節球
  elbow: [-0.28, 0.18, 0.01],
  wrist: [-0.325, 0.03, 0.085],
  hip: [-0.19, -0.07, 0.015], // 大腿外側的圓盤
  knee: [-0.215, -0.265, 0.02],
  ankle: [-0.2, -0.39, -0.03], // 腳踝的圓柱
};
const J = JOINTS;
// 前臂的軸（手肘 → 手腕）：手肘與手腕的切面垂直於它
const FA = nrm([J.wrist[0] - J.elbow[0], J.wrist[1] - J.elbow[1], J.wrist[2] - J.elbow[2]]);
const Y_POD = 0.272; // 肩甲塊（歸核心）的底部：手臂從這裡往下
const ARM_LINE = line2(-0.237, 0.195, -0.275, 0.0); // 手臂和裙甲之間
const inArm = (x, y) =>
  y > -0.14 && y < 0.34 && (y >= 0.195 ? x < -0.17 : ARM_LINE.n[0] * x + ARM_LINE.n[1] * y < ARM_LINE.d);
const inLeg = (x, y) => y < -0.005 && x < -0.085;
export const CUTS = [
  // ── 手臂 ──
  { name: 'shoulder', n: [0, 1, 0], d: Y_POD, where: (x, y) => x < -0.14 && x > -0.3 && y > 0.2 && y < 0.34 },
  // 手肘附近、關節球和裙甲黏在一起的地方
  { name: 'armSkirt', ...ARM_LINE, where: (x, y) => y > -0.06 && y < 0.195 && x > -0.31 && x < -0.2 },
  {
    name: 'armSkirtTop',
    n: [0, 1, 0],
    d: 0.195,
    where: (x, y) => x > -0.2365 && x < -0.17 && y > 0.15 && y < 0.24,
  },
  { name: 'elbow', n: FA, d: dot(FA, J.elbow), where: inArm },
  { name: 'wrist', n: FA, d: dot(FA, J.wrist), where: inArm },
  // ── 腿 ──
  // 髖：裙甲（上，歸襠部）和大腿前裝甲（下）之間的縫
  { name: 'hip', n: [0, 1, 0], d: -0.005, where: (x, y) => x < -0.085 && x > -0.295 && y > -0.1 && y < 0.1 },
  {
    name: 'groin',
    n: [1, 0, 0],
    d: -0.085,
    where: (x, y) => y < -0.005 && y > -0.14 && x > -0.13 && x < -0.04,
  },
  { name: 'knee', n: [0, 1, 0], d: -0.265, where: inLeg },
  { name: 'ankle', n: [0, 1, 0], d: -0.412, where: inLeg },
  // ── 頭（圓頂＋面罩；後面是背包、兩側是肩甲塊）──
  {
    name: 'neckBottom',
    n: [0, 1, 0],
    d: 0.238,
    where: (x, y, z) => x > -0.12 && z > -0.06 && y > 0.2 && y < 0.28,
  },
  {
    name: 'neckSide',
    n: [1, 0, 0],
    d: -0.108,
    where: (x, y, z) => y > 0.23 && z > -0.14 && x > -0.14 && x < -0.08,
  },
  {
    name: 'neckBack',
    n: [0, 0, 1],
    d: -0.045,
    where: (x, y, z) => y > 0.23 && y < 0.41 && x > -0.12 && z > -0.08 && z < -0.01,
  },
  {
    name: 'domeUnder',
    n: [0, 1, 0],
    d: 0.4,
    where: (x, y, z) => x > -0.12 && z > -0.135 && z < -0.035 && y > 0.37 && y < 0.43,
  },
  {
    name: 'domeBack',
    n: [0, 0, 1],
    d: -0.125,
    where: (x, y, z) => y > 0.39 && x > -0.12 && z > -0.16 && z < -0.09,
  },
  // ── 腰（裙甲的上緣比腰高，歸襠部）──
  { name: 'waist', n: [0, 1, 0], d: 0.125, where: (x, y) => x > -0.17 && y > 0.09 && y < 0.16 },
  {
    name: 'waistSide',
    n: [1, 0, 0],
    d: -0.16,
    where: (x, y) => y > 0.115 && y < 0.22 && x > -0.19 && x < -0.13,
  },
  {
    name: 'waistTop',
    n: [0, 1, 0],
    d: 0.21,
    where: (x, y) => x < -0.15 && x > -0.25 && y > 0.18 && y < 0.24,
  },
];
export const SEEDS = {
  head: [
    [-0.03, 0.46, 0.0],
    [-0.05, 0.3, 0.15],
  ],
  core: [
    [-0.05, 0.16, 0.1],
    [-0.19, 0.4, 0.05],
  ],
  pelvis: [
    [-0.03, 0.05, 0.14],
    [-0.18, 0.08, 0.17],
  ],
  upper: [[-0.335, 0.26, -0.05]],
  fore: [[-0.33, 0.1, 0.05]],
  hand: [[-0.33, -0.03, 0.1]],
  thigh: [[-0.2, -0.2, 0.1]],
  shin: [[-0.25, -0.33, 0.08]],
  foot: [[-0.26, -0.47, 0.05]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (y > 0.245 && y < 0.3 && x > -0.26 && z > -0.01) return 'core'; // 肩甲塊的底板
  if (inArm(x, y)) {
    const p = [x, y, z];
    if (dot(FA, p) > dot(FA, J.wrist)) return 'hand';
    if (dot(FA, p) > dot(FA, J.elbow)) return 'fore';
    if (y < Y_POD || x < -0.285) return 'upper';
  }
  if (inLeg(x, y)) return y < -0.412 ? 'foot' : y < -0.265 ? 'shin' : 'thigh';
  if (x > -0.108 && y > 0.238 && (z > -0.045 || (y > 0.4 && z > -0.125))) return 'head';
  if (y < 0.125 || (x < -0.16 && y < 0.21)) return 'pelvis';
  return 'core';
}
// 區塊：central＝左右對稱的中央區塊；origin＝原點（關節名稱，或座標）；tris＝減面的目標（整塊）；
// pitchTo＝[起, 訖]：這根骨頭在側面看轉成垂直往下（前臂與手：模型的手臂往前伸，動作的基準是垂直）
export const PIECES = {
  pelvis: { central: true, origin: [0, GROUND, 0], tris: 2600 },
  core: { central: true, origin: 'waist', tris: 4600 },
  head: { central: true, origin: 'neck', tris: 1100 },
  upper: { origin: 'shoulder', tris: 900 },
  fore: { origin: 'elbow', tris: 520, pitchTo: ['elbow', 'wrist'] },
  hand: { origin: 'wrist', tris: 460, pitchTo: ['elbow', 'wrist'] },
  thigh: { origin: 'hip', tris: 1500 },
  shin: { origin: 'knee', tris: 760 },
  foot: { origin: 'ankle', tris: 680 },
};
// 其他的連接點：背包座、肩上武器座（來源 GLB 的座標）、握點（手的區塊座標、公尺）
export const EXTRA = {
  backpack: [0, 0.4, -0.2],
  back: [-0.19, 0.5, -0.03],
  grip: { p: [0, -0.45, 0.15], r: [90, 0, 0] },
};
