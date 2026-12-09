// 四足的砲擊機（暫定名稱 quadcannon）：使用者提供的整台 GLB（TRELLIS 的單一網格；四足、頭頂一門大砲、兩側的手臂是雙管砲）→ 區塊
// 給 scripts/glb-split-mech.mjs 用。來源的正面朝 +X：FRONT 轉成 +Z；座標是轉過之後的（+Z 正面、Y 朝上；x<0＝機體的右側）
// 使用者的設定：高度 8 m、要取代遊戲裡的砲車敵人。區塊照建模尺寸（整台高 10 m）做，機甲以倍率 0.8 建立＝8 m
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_quadcannon_joints.js', 'TMP_QUADCANNON_JOINTS'];
export const FRONT = '+x';
export const SCALE = 14.6; // 整台（含後上方的小砲管）高 0.685 → 10 m
export const GROUND = -0.3427; // 腳底

const nrm = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 關節（旋轉中心）
export const JOINTS = {
  neck: [0, 0.135, -0.12], // 主砲的砲耳（頭＝頭頂的大砲，跟著目標轉）
  waist: [0, -0.025, -0.12],
  // 手臂＝兩側的雙管砲莢艙：整個莢艙是前臂（肩、肘幾乎在同一點；上臂與手是空的），砲管的方向＝前臂的骨頭
  shoulder: [-0.13, 0.06, -0.25],
  elbow: [-0.135, 0.058, -0.25],
  wrist: [-0.135, 0.058, -0.02],
  // 前腳、後腳（右側）
  hip_f: [-0.13, -0.07, -0.03],
  knee_f: [-0.23, -0.15, 0.09],
  ankle_f: [-0.31, -0.3, 0.17],
  hip_b: [-0.13, -0.08, -0.21],
  knee_b: [-0.19, -0.14, -0.33],
  ankle_b: [-0.225, -0.3, -0.41],
};
const J = JOINTS;
const X_ARM = -0.128; // 砲塔和砲莢艙之間
const Y_WAIST = -0.025;
const Z_F = -0.068, // 前腳和機身側面的裝甲塊之間
  Z_B = -0.18; // 後腳和裝甲塊之間
const X_HIP = -0.085; // 腳的根部和中央的機身之間
const isLegF = (x, y, z) => y < Y_WAIST && x < X_HIP && z > Z_F;
const isLegB = (x, y, z) => y < Y_WAIST && x < X_HIP && z < Z_B;
// 膝：垂直於大腿方向（髖 → 膝）的面
const NF = nrm([J.knee_f[0] - J.hip_f[0], J.knee_f[1] - J.hip_f[1], J.knee_f[2] - J.hip_f[2]]);
const NB = nrm([J.knee_b[0] - J.hip_b[0], J.knee_b[1] - J.hip_b[1], J.knee_b[2] - J.hip_b[2]]);
export const CUTS = [
  // ── 頭頂的大砲（連同後上方的兩根小砲管）──
  { name: 'roof', n: [0, 1, 0], d: 0.105, where: (x, y) => x > -0.128 && y > 0.06 && y < 0.16 },
  // 砲塔後緣上面的小零件留在砲塔；後上方的兩根小砲管（往後上方伸出去，y 0.17 以上）跟著主砲
  { name: 'roofBack', n: [0, 0, 1], d: -0.335, where: (x, y) => x > -0.128 && y > 0.105 && y < 0.17 },
  { name: 'roofBackTop', n: [0, 1, 0], d: 0.17, where: (x, y, z) => x > -0.128 && z < -0.335 },
  // ── 兩側的砲莢艙 ──
  { name: 'arm', n: [1, 0, 0], d: X_ARM, where: (x, y) => y > Y_WAIST && y < 0.16 && x > -0.17 && x < -0.09 },
  // ── 腰 ──
  { name: 'waist', n: [0, 1, 0], d: Y_WAIST, where: (x, y) => y > -0.07 && y < 0.02 },
  // ── 腳 ──
  { name: 'legF', n: [0, 0, 1], d: Z_F, where: (x, y) => y < Y_WAIST && x < X_HIP },
  { name: 'legB', n: [0, 0, 1], d: Z_B, where: (x, y) => y < Y_WAIST && x < X_HIP },
  {
    name: 'hipIn',
    n: [1, 0, 0],
    d: X_HIP,
    where: (x, y, z) => y < Y_WAIST && (z > Z_F || z < Z_B) && x > -0.13,
  },
  { name: 'kneeF', n: NF, d: dot(NF, J.knee_f), where: isLegF },
  { name: 'kneeB', n: NB, d: dot(NB, J.knee_b), where: isLegB },
  { name: 'ankleF', n: [0, 1, 0], d: -0.3, where: isLegF },
  { name: 'ankleB', n: [0, 1, 0], d: -0.3, where: isLegB },
];
export const SEEDS = {
  head: [[-0.01, 0.15, 0.0]],
  core: [[-0.03, 0.06, -0.25]],
  body: [
    [-0.02, -0.1, -0.05],
    [-0.18, -0.1, -0.11],
  ],
  fore: [[-0.2, 0.06, -0.28]],
  f_thigh: [[-0.14, -0.08, -0.03]],
  f_shin: [[-0.27, -0.2, 0.13]],
  f_foot: [[-0.31, -0.32, 0.18]],
  b_thigh: [[-0.13, -0.09, -0.22]],
  b_shin: [[-0.2, -0.2, -0.37]],
  b_foot: [[-0.225, -0.32, -0.42]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (y > 0.105 && x > X_ARM) return z > -0.335 || y > 0.17 ? 'head' : 'core';
  if (y > Y_WAIST) return x < X_ARM ? 'fore' : 'core';
  if (isLegF(x, y, z))
    return y < -0.3 ? 'f_foot' : dot(NF, [x, y, z]) > dot(NF, J.knee_f) ? 'f_shin' : 'f_thigh';
  if (isLegB(x, y, z))
    return y < -0.3 ? 'b_foot' : dot(NB, [x, y, z]) > dot(NB, J.knee_b) ? 'b_shin' : 'b_thigh';
  return 'body';
}
// 色槽（使用者的定案：身體的裝甲都是單一色系）：裝甲（深灰的、砲莢艙米色的）＝main、黑的＝joint、紅的＝acc；不用 sub
export function slotOf(c) {
  const mx = Math.max(...c),
    mn = Math.min(...c);
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255,
    sat = mx ? (mx - mn) / mx : 0;
  if (c[0] > c[1] * 1.6 && c[0] > 70 && sat > 0.45) return 3; // 紅
  return lum >= 0.13 ? 0 : 2;
}
export const SLOT_SMOOTH = { r: 0.016, rounds: 3, keep: [3] };
export const SLOT_COL = [
  [0.3, 0.31, 0.33],
  [0.5, 0.5, 0.5],
  [0.08, 0.08, 0.09],
  [0.8, 0.12, 0.1],
];
// 區塊：central＝左右對稱的中央區塊；whole＝不對稱的中央區塊；empty＝空的（只有連接點）；key＝右側的檔名與關節設定的鍵
export const PIECES = {
  body: { central: true, origin: [0, GROUND, 0], tris: 3200 },
  core: { central: true, origin: 'waist', tris: 4600 },
  head: { whole: true, origin: 'neck', tris: 1800 },
  upper: { empty: true, origin: 'shoulder' },
  fore: { origin: 'elbow', tris: 2000, pitchTo: ['elbow', 'wrist'] },
  hand: { empty: true, origin: 'wrist', pitchTo: ['elbow', 'wrist'] },
  f_thigh: { key: 'fr_thigh', origin: 'hip_f', tris: 900 },
  f_shin: { key: 'fr_qshin', origin: 'knee_f', tris: 1300 },
  f_foot: { key: 'fr_qfoot', origin: 'ankle_f', tris: 500 },
  b_thigh: { key: 'br_thigh', origin: 'hip_b', tris: 900 },
  b_shin: { key: 'br_qshin', origin: 'knee_b', tris: 1300 },
  b_foot: { key: 'br_qfoot', origin: 'ankle_b', tris: 500 },
};
// 其他的連接點（來源轉正之後的座標）：背包座、肩上武器座、握點（手的區塊座標、公尺）、自帶的砲的砲口／機匣／尾端
export const EXTRA = {
  backpack: [0, 0.05, -0.42],
  back: [-0.105, 0.11, -0.24], // 右肩的武器座：砲塔頂的右後方（主砲與小砲管的旁邊）
  grip: { p: [0, -0.4, 0.1], r: [90, 0, 0] },
  headGunSrc: { tip: [0, 0.15, 0.5], mid: [0, 0.15, 0.0], rear: [0, 0.15, -0.18] },
  armGunSrc: { tip: [-0.205, 0.068, -0.01], mid: [-0.2, 0.068, -0.18], rear: [-0.2, 0.06, -0.36] },
};
