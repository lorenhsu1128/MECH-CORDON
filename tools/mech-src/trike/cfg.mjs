// 三足的機體（暫定名稱 trike）：使用者提供的整台 GLB（TRELLIS 的單一網格；前面兩隻大腳、後面中央一隻帶雙輪的腳、
// 方盒形的頭、機身前下方兩隻小手）→ 區塊。給 scripts/glb-split-mech.mjs 用。座標是來源 GLB 的（+Z 正面、Y 朝上；x<0＝機體的右側）
// 使用者的設定：高度 5 m；三足的關節與連桿比較複雜、三隻腳裡都有輪子。區塊照建模尺寸（整台高 10 m）做，機甲以倍率 0.5 建立＝5 m
// 區塊：根＝body（機身：連同後面的艙體與兩側的肩關節——腳接在它上面，所以它是根）、核心＝空的（原點在兩隻小手的肩膀之間：
//   上半身跟著瞄準俯仰時頭與小手一起動）、頭＝方盒形的頭、手臂＝前下方的小手（上臂／前臂／手）；
// 腳：前面的兩隻（f_，左側是鏡像）大腿＝肩上的方塊＋往下的上連桿、小腿＝肘以下的大塊（裡面有輪子）、腳掌＝警示條紋的腳墊；
//   後面中央的一隻（c_，鍵 bc_：左右對稱的中央區塊）大腿＝吊著的連桿、小腿＝叉架與擋泥板、腳掌＝雙輪（原點在輪軸：滾動時轉它）；
//   四足骨架的後腳（b_）是空的
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_trike_joints.js', 'TMP_TRIKE_JOINTS'];
export const SCALE = 11.24; // 整台高 0.89 → 10 m
export const GROUND = -0.45; // 腳底

// 關節（旋轉中心）
export const JOINTS = {
  neck: [0, 0.222, 0.12],
  waist: [0, 0.0, 0.11],
  shoulder: [-0.05, 0.0, 0.12],
  elbow: [-0.05, -0.1, 0.25],
  wrist: [-0.05, -0.1, 0.385],
  hip_f: [-0.12, 0.15, 0.14],
  knee_f: [-0.19, 0.02, 0.13],
  ankle_f: [-0.33, -0.385, 0.38],
  hip_c: [0, 0.03, -0.12],
  knee_c: [0, -0.11, -0.06],
  ankle_c: [0, -0.36, -0.325], // 輪軸
  hip_b: [-0.1, 0.0, -0.1],
  knee_b: [-0.1, -0.1, -0.1],
  ankle_b: [-0.1, -0.2, -0.1],
};
const Y_NECK = 0.222;
const X_LEG = -0.115; // 前腳和機身（肩關節）之間
const Y_KNEE_F = 0.02,
  Y_ANKLE_F = -0.385;
const Y_HIP_C = 0.03, // 後腳吊在艙體底下
  Z_REAR = 0.03; // 後腳在這之後
const Y_WHEEL = -0.27,
  Z_WHEEL = -0.235;
// 小手：機身前下方
const inArm = (x, y, z) => x > -0.095 && z > 0.06 && y < 0.0 && y > -0.25;
const inRear = (x, y, z) => x > -0.1 && z < Z_REAR && y < Y_HIP_C;
const inLegF = (x) => x < X_LEG;
const inWheel = (x, y, z) => inRear(x, y, z) && y < Y_WHEEL && z < Z_WHEEL;
// 手肘：垂直於上臂方向的面；手腕：垂直的面
const NE = (() => {
  const d = [0, -0.1, 0.13],
    l = Math.hypot(...d);
  return d.map((v) => v / l);
})();
const DE = NE[1] * -0.1 + NE[2] * 0.25;
const Z_WRIST = 0.385;
export const CUTS = [
  // ── 頭 ──
  // 頭的底面；後面艙體的頂（z −0.09 以後）比這個面高一點，不切
  {
    name: 'neck',
    n: [0, 1, 0],
    d: Y_NECK,
    where: (x, y, z) => x > -0.1 && z > -0.09 && y > 0.18 && y < 0.27,
  },
  // ── 前腳 ──
  { name: 'hipF', n: [1, 0, 0], d: X_LEG, where: () => true },
  { name: 'kneeF', n: [0, 1, 0], d: Y_KNEE_F, where: (x) => inLegF(x) },
  { name: 'ankleF', n: [0, 1, 0], d: Y_ANKLE_F, where: (x) => inLegF(x) },
  // ── 小手 ──
  {
    name: 'shoulder',
    n: [0, 1, 0],
    d: 0.0,
    where: (x, y, z) => x > -0.095 && z > 0.06 && z < 0.3 && y > -0.05 && y < 0.05,
  },
  { name: 'elbow', n: NE, d: DE, where: inArm },
  { name: 'wrist', n: [0, 0, 1], d: Z_WRIST, where: inArm },
  // ── 後腳（中央）──
  {
    name: 'hipC',
    n: [0, 1, 0],
    d: Y_HIP_C,
    where: (x, y, z) => x > -0.1 && z < Z_REAR && y > -0.02 && y < 0.08,
  },
  { name: 'rearFront', n: [0, 0, 1], d: Z_REAR, where: (x, y) => x > -0.1 && y < Y_HIP_C },
  { name: 'kneeC', n: [0, 1, 0], d: -0.11, where: (x, y, z) => inRear(x, y, z) && z > -0.2 },
  { name: 'wheelTop', n: [0, 1, 0], d: Y_WHEEL, where: (x, y, z) => inRear(x, y, z) && z < -0.2 },
  { name: 'wheelFront', n: [0, 0, 1], d: Z_WHEEL, where: (x, y, z) => inRear(x, y, z) && y < Y_WHEEL },
];
export const SEEDS = {
  head: [[-0.03, 0.33, 0.15]],
  body: [[-0.03, 0.12, 0.0]],
  upper: [[-0.05, -0.05, 0.18]],
  fore: [[-0.05, -0.1, 0.32]],
  hand: [[-0.05, -0.1, 0.42]],
  f_thigh: [[-0.22, 0.16, 0.2]],
  f_shin: [[-0.28, -0.2, 0.3]],
  f_foot: [[-0.33, -0.4, 0.38]],
  c_thigh: [[-0.03, -0.04, -0.1]],
  c_shin: [[-0.03, -0.2, -0.2]],
  c_foot: [[-0.05, -0.36, -0.325]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (inLegF(x)) return y < Y_ANKLE_F ? 'f_foot' : y < Y_KNEE_F ? 'f_shin' : 'f_thigh';
  if (x > -0.1 && y > Y_NECK && z > -0.09) return 'head';
  if (inWheel(x, y, z)) return 'c_foot';
  if (inRear(x, y, z)) return y > -0.11 && z > -0.2 ? 'c_thigh' : 'c_shin';
  if (inArm(x, y, z)) return z > Z_WRIST ? 'hand' : NE[1] * y + NE[2] * z > DE ? 'fore' : 'upper';
  return 'body';
}
// 色槽（使用者的定案：身體的裝甲都是單一色系）：白色的裝甲＝main、深色的輪胎、管線、窗＝joint、紅白的警示條紋＝acc
export function slotOf(c) {
  if (c[0] - Math.max(c[1], c[2]) > 60) return 3;
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  return lum >= 0.42 ? 0 : 2;
}
export const SLOT_SMOOTH = { r: 0.012, rounds: 2, keep: [3] };
export const SLOT_COL = [
  [0.82, 0.82, 0.8],
  [0.5, 0.5, 0.5],
  [0.14, 0.14, 0.15],
  [0.85, 0.15, 0.1],
];
// 區塊：central＝左右對稱的中央區塊；empty＝空的
export const PIECES = {
  body: { central: true, origin: [0, GROUND, 0], tris: 5200 },
  core: { empty: true, origin: 'waist' },
  head: { central: true, origin: 'neck', tris: 1600 },
  upper: { origin: 'shoulder', tris: 400 },
  fore: { origin: 'elbow', tris: 400 },
  hand: { origin: 'wrist', tris: 400 },
  f_thigh: { key: 'fr_thigh', origin: 'hip_f', tris: 1600 },
  f_shin: { key: 'fr_qshin', origin: 'knee_f', tris: 2000 },
  f_foot: { key: 'fr_qfoot', origin: 'ankle_f', tris: 500 },
  b_thigh: { key: 'br_thigh', empty: true, origin: 'hip_b' },
  b_shin: { key: 'br_qshin', empty: true, origin: 'knee_b' },
  b_foot: { key: 'br_qfoot', empty: true, origin: 'ankle_b' },
  c_thigh: { key: 'bc_thigh', central: true, origin: 'hip_c', tris: 500 },
  c_shin: { key: 'bc_qshin', central: true, origin: 'knee_c', tris: 900 },
  c_foot: { key: 'bc_qfoot', central: true, origin: 'ankle_c', tris: 900 },
};
// 其他的連接點：背包座、肩上武器座、握點
export const EXTRA = {
  backpack: [0, 0.15, -0.3],
  back: [-0.1, 0.26, -0.15],
  grip: { p: [0, 0, 0.3], r: [0, 0, 0] },
};
