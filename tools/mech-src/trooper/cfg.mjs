// 迷彩機型（暫定名稱 trooper）：使用者提供的整台 GLB（TRELLIS 的單一網格、高度正規化成 1、右手拿步槍、左後方背著武器）→ 區塊
// 給 scripts/glb-split-mech.mjs 用。座標是來源 GLB 平移 X0 之後的（+Z 正面、Y 朝上；x<0＝機體的右側）
// 武器的拿掉方式：身體（頭、核心、襠部）與腳取右半邊（背後的武器整個在左半邊，鏡像之後就沒有了）；
// 手臂取左半邊的鏡像（side: 'L'：右手和步槍黏在一起，左手是空的）
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_trooper_joints.js', 'TMP_TROOPER_JOINTS'];
export const X0 = 0.049; // 左右對稱面（外框含步槍，所以身體不在外框的中心）
export const SCALE = 10.35; // 和其他機型一樣（去掉背後的武器之後身高 0.936 → 9.69 m）
export const GROUND = -0.5009; // 腳底

const nrm = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 關節（旋轉中心）
export const JOINTS = {
  neck: [0, 0.322, -0.03],
  waist: [0, 0.165, 0.0],
  shoulder: [-0.205, 0.207, -0.04], // 肩甲塊底下的關節
  elbow: [-0.225, 0.1, -0.05],
  wrist: [-0.215, -0.012, -0.02],
  hip: [-0.115, -0.085, 0.02],
  knee: [-0.125, -0.27, 0.0],
  ankle: [-0.135, -0.435, -0.03],
};
const J = JOINTS;
const FA = nrm([J.wrist[0] - J.elbow[0], J.wrist[1] - J.elbow[1], J.wrist[2] - J.elbow[2]]);
// 手臂和髖部裝甲之間：兩者在俯視圖上是斜著貼在一起的（手臂在外後方、裝甲在內前方），所以用斜的垂直面
const AH = { n: [0.894, 0, 0.447], d: -0.152 };
const inArm = (x, y, z) =>
  y > -0.14 &&
  y < 0.213 &&
  (y >= 0.15 ? x < -0.135 : y >= 0 ? AH.n[0] * x + AH.n[2] * z < AH.d : x < -0.16 && z < 0.045);
const inLeg = (x, y) => y < -0.085 && x < -0.005;
export const CUTS = [
  // ── 手臂（掛在肩甲塊底下；肩甲塊歸核心）──
  { name: 'shoulder', n: [0, 1, 0], d: 0.213, where: (x, y) => x < -0.135 && y > 0.17 && y < 0.25 },
  {
    name: 'armHip',
    ...AH,
    where: (x, y, z) => y > -0.01 && y < 0.15 && x > -0.25 && x < -0.09 && z > -0.1 && z < 0.1,
  },
  { name: 'elbow', n: FA, d: dot(FA, J.elbow), where: inArm },
  { name: 'wrist', n: FA, d: dot(FA, J.wrist), where: inArm },
  // ── 腿（髖部的裝甲塊歸襠部）──
  { name: 'hip', n: [0, 1, 0], d: -0.085, where: (x, y, z) => !inArm(x, y, z) && y > -0.15 && y < 0.0 },
  { name: 'knee', n: [0, 1, 0], d: -0.27, where: inLeg },
  { name: 'ankle', n: [0, 1, 0], d: -0.435, where: inLeg },
  // ── 頭（頂上的罩子）──
  {
    name: 'neckBottom',
    n: [0, 1, 0],
    d: 0.322,
    where: (x, y, z) => x > -0.09 && z > -0.13 && y > 0.28 && y < 0.36,
  },
  {
    name: 'neckSide',
    n: [1, 0, 0],
    d: -0.078,
    where: (x, y, z) => y > 0.322 && z > -0.13 && x > -0.11 && x < -0.05,
  },
  { name: 'neckBack', n: [0, 0, 1], d: -0.118, where: (x, y) => y > 0.322 && y < 0.385 && x > -0.09 },
  // ── 腰 ──
  { name: 'waist', n: [0, 1, 0], d: 0.165, where: (x, y) => x > -0.13 && y > 0.13 && y < 0.2 },
];
export const SEEDS = {
  head: [[-0.03, 0.43, -0.02]],
  core: [
    [-0.03, 0.26, 0.12],
    [-0.22, 0.3, 0.06],
  ],
  pelvis: [
    [-0.02, 0.08, 0.1],
    [-0.11, 0.02, 0.1],
  ],
  upper: [[-0.26, 0.15, -0.06]],
  fore: [[-0.25, 0.05, -0.03]],
  hand: [[-0.2, -0.06, 0.0]],
  thigh: [[-0.11, -0.18, 0.12]],
  shin: [[-0.13, -0.35, -0.08]],
  foot: [[-0.15, -0.48, 0.05]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (inArm(x, y, z)) {
    const p = [x, y, z];
    if (dot(FA, p) > dot(FA, J.wrist)) return 'hand';
    if (dot(FA, p) > dot(FA, J.elbow)) return 'fore';
    return 'upper';
  }
  if ((x < -0.29 && y < 0.2) || (x < -0.25 && y < -0.1 && y > -0.43)) return 'none'; // 步槍（右半邊；手臂取左半邊，那裡沒有）
  if (inLeg(x, y) || y < -0.15) return y < -0.435 ? 'foot' : y < -0.27 ? 'shin' : 'thigh';
  if (x > -0.078 && y > 0.322 && (z > -0.118 || y > 0.385)) return 'head';
  if (y < 0.165) return 'pelvis';
  return 'core';
}
// 色槽（2026-12-09 使用者定案：身體的裝甲都是單一色系）：裝甲一律 main（下半身的橄欖迷彩、上半身原本灰色的肩甲塊、頭罩、胸甲），
// 黑的（關節、手、腳掌、背包、裝甲之間的凹處）＝joint、紅與亮黃（頭罩的後半、燈）＝acc；不用 sub
export function slotOf(c, p) {
  const mx = Math.max(...c),
    mn = Math.min(...c);
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255,
    sat = mx ? (mx - mn) / mx : 0;
  if (c[0] > c[1] * 1.5 && c[0] > 60) return 3; // 紅
  if (lum > 0.55 && c[0] > c[2] * 1.15) return 3; // 亮黃（燈、標示）
  if (p[1] < -0.44) return 2; // 腳掌整個是黑的
  if (Math.abs(p[0]) > 0.14 && p[1] > 0.213) return 0; // 肩甲塊整個是裝甲（底下與正面的暗塊是烘進去的陰影）
  if (p[1] > 0.165) return lum >= UP_LUM ? 0 : 2; // 上半身的裝甲在貼圖上是深灰的：比下半身暗也算裝甲
  if (lum < 0.07) return 2;
  if (c[0] >= c[2] * 1.13 && sat >= 0.15) return 0; // 橄欖
  return lum >= 0.17 ? 0 : 2;
}
const UP_LUM = 0.1;
// 貼圖很糊（烘進去的陰影、迷彩的花紋）：分好的色槽再和附近的面投票，只留大塊的分色
export const SLOT_SMOOTH = { r: 0.024, rounds: 4, keep: [3] };
// 預覽用的顏色（橄欖、灰（沒用到）、黑、紅）
export const SLOT_COL = [
  [0.42, 0.42, 0.26],
  [0.45, 0.47, 0.47],
  [0.09, 0.09, 0.1],
  [0.75, 0.1, 0.08],
];
// 區塊：central＝左右對稱的中央區塊；side: 'L'＝從左半邊的鏡像取
export const PIECES = {
  pelvis: { central: true, origin: [0, GROUND, 0], tris: 2600 },
  core: { central: true, origin: 'waist', tris: 4600 },
  head: { central: true, origin: 'neck', tris: 900 },
  upper: { side: 'L', origin: 'shoulder', tris: 800 },
  fore: { side: 'L', origin: 'elbow', tris: 600, pitchTo: ['elbow', 'wrist'] },
  hand: { side: 'L', origin: 'wrist', tris: 460, pitchTo: ['elbow', 'wrist'] },
  thigh: { origin: 'hip', tris: 1300 },
  shin: { origin: 'knee', tris: 1000 },
  foot: { origin: 'ankle', tris: 680 },
};
// 其他的連接點：背包座、肩上武器座（來源 GLB 的座標）、握點（手的區塊座標、公尺）
export const EXTRA = {
  backpack: [0, 0.24, -0.16], // 背包的下緣（噴口掛在這裡）
  back: [-0.21, 0.405, -0.03],
  grip: { p: [0, -0.42, 0.1], r: [90, 0, 0] },
};
