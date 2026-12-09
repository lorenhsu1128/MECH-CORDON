// 四足的砲車（暫定名稱 quadcart）：使用者提供的整台 GLB（TRELLIS 的單一網格；四足、機身前下方一門主砲、沒有手臂）→ 區塊
// 給 scripts/glb-split-mech.mjs 用。座標是來源 GLB 的（+Z 正面、Y 朝上；x<0＝機體的右側）
// 使用者的設定：高度 6 m、要取代各地圖專屬的砲車敵人，**機身的主砲可以換成各地圖專屬的武器**——所以主砲是獨立的區塊（頭），
// 機身在主砲拆下來的地方是封起來的。區塊照建模尺寸（整台高 10 m）做，機甲以倍率 0.6 建立＝6 m
// 下半身（腳的基座與四隻腳）左右對稱：腳取右側、左側是鏡像；機身是不對稱的設計（座艙偏一邊、主砲在旁邊），照原樣
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_quadcart_joints.js', 'TMP_QUADCART_JOINTS'];
export const SCALE = 18.35; // 整台高 0.545（右側的腳底到機身頂）→ 10 m
export const GROUND = -0.257; // 腳底（右側的腳；來源左側的腳站得比較低，左側是右側的鏡像）

const nrm = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
// 關節（旋轉中心）
export const JOINTS = {
  neck: [0.022, 0.087, 0.085], // 主砲的根部（砲管的軸線上）：頭＝主砲，跟著目標轉
  waist: [0, 0.06, -0.12],
  // 沒有手臂：上臂、前臂、手都是空的區塊（骨架上還是要有）
  shoulder: [-0.12, 0.13, -0.12],
  elbow: [-0.12, 0.1, -0.12],
  wrist: [-0.12, 0.07, -0.12],
  // 前腳、後腳（右側）：髖＝基座旁的關節球、膝＝內側與外側兩節之間、踝＝外側那一節和立著的腳板之間
  hip_f: [-0.1, -0.005, 0.02],
  knee_f: [-0.27, -0.01, 0.08],
  ankle_f: [-0.38, -0.02, 0.12],
  hip_b: [-0.1, -0.005, -0.27],
  knee_b: [-0.25, -0.01, -0.34],
  ankle_b: [-0.33, -0.02, -0.41],
};
const J = JOINTS;
const X_HIP = -0.085; // 腳的根部（關節球）和中央的基座之間
const Y_WAIST = 0.06;
const Z_GUN = 0.075; // 主砲和機身之間
// 腳的範圍：內側那一節的頂在 y 0.06（上面是機身的底），外側立著的腳板比較高
const inLeg = (x, y) => x < X_HIP && (x < -0.2 ? y < 0.095 : y < 0.068);
const inGun = (x, y, z) => z > Z_GUN && x > -0.085 && y < 0.115 && y > -0.04;
const isF = (z) => z > -0.13; // 前腳／後腳
// 膝、踝：垂直於那一節方向的面
const NF1 = nrm(sub(J.knee_f, J.hip_f)),
  NF2 = nrm(sub(J.ankle_f, J.knee_f)),
  NB1 = nrm(sub(J.knee_b, J.hip_b)),
  NB2 = nrm(sub(J.ankle_b, J.knee_b));
export const CUTS = [
  // ── 主砲（機身前下方；可以換成各地圖專屬的武器）──
  { name: 'gun', n: [0, 0, 1], d: Z_GUN, where: (x, y) => x > -0.085 && y < 0.115 && y > -0.04 },
  {
    name: 'gunTop',
    n: [0, 1, 0],
    d: 0.115,
    where: (x, y, z) => x > -0.085 && z > Z_GUN && y > 0.08 && y < 0.15,
  },
  // ── 腰（機身和腳的基座之間）──
  {
    name: 'waist',
    n: [0, 1, 0],
    d: Y_WAIST,
    where: (x, y, z) => x > X_HIP && y > 0.02 && y < 0.1 && z < Z_GUN,
  },
  // ── 腳 ──
  { name: 'hipIn', n: [1, 0, 0], d: X_HIP, where: (x, y) => y < 0.068 && x > -0.14 && x < -0.04 },
  { name: 'legTop', n: [0, 1, 0], d: 0.068, where: (x, y) => x < X_HIP && x > -0.2 && y > 0.03 && y < 0.11 },
  { name: 'kneeF', n: NF1, d: dot(NF1, J.knee_f), where: (x, y, z) => inLeg(x, y) && isF(z) },
  { name: 'ankleF', n: NF2, d: dot(NF2, J.ankle_f), where: (x, y, z) => inLeg(x, y) && isF(z) },
  { name: 'kneeB', n: NB1, d: dot(NB1, J.knee_b), where: (x, y, z) => inLeg(x, y) && !isF(z) },
  { name: 'ankleB', n: NB2, d: dot(NB2, J.ankle_b), where: (x, y, z) => inLeg(x, y) && !isF(z) },
];
export const SEEDS = {
  head: [[-0.02, 0.05, 0.3]],
  core: [[-0.05, 0.15, -0.2]],
  body: [[-0.03, 0.0, -0.1]],
  f_thigh: [[-0.18, 0.02, 0.05]],
  f_shin: [[-0.33, -0.03, 0.1]],
  f_foot: [[-0.42, -0.15, 0.13]],
  b_thigh: [[-0.18, 0.02, -0.31]],
  b_shin: [[-0.29, -0.03, -0.37]],
  b_foot: [[-0.37, -0.15, -0.44]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (inGun(x, y, z)) return 'head';
  if (inLeg(x, y)) {
    const p = [x, y, z];
    if (isF(z))
      return dot(NF2, p) > dot(NF2, J.ankle_f)
        ? 'f_foot'
        : dot(NF1, p) > dot(NF1, J.knee_f)
          ? 'f_shin'
          : 'f_thigh';
    return dot(NB2, p) > dot(NB2, J.ankle_b)
      ? 'b_foot'
      : dot(NB1, p) > dot(NB1, J.knee_b)
        ? 'b_shin'
        : 'b_thigh';
  }
  return y < Y_WAIST ? 'body' : 'core';
}
// 色槽（使用者的定案：身體的裝甲都是單一色系）：白色的裝甲＝main、深灰的機械結構與關節＝joint；這一台沒有點綴色
export function slotOf(c) {
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  return lum >= 0.5 ? 0 : 2;
}
export const SLOT_SMOOTH = { r: 0.014, rounds: 2, keep: [3] };
export const SLOT_COL = [
  [0.82, 0.82, 0.8],
  [0.5, 0.5, 0.5],
  [0.16, 0.16, 0.17],
  [0.85, 0.7, 0.1],
];
// 區塊：central＝左右對稱的中央區塊；whole＝不對稱的中央區塊（照原樣）；empty＝空的；level＝把這個方向轉成正前方
export const PIECES = {
  body: { central: true, origin: [0, GROUND, 0], tris: 2600 },
  core: { whole: true, origin: 'waist', tris: 5200 },
  head: { whole: true, origin: 'neck', tris: 1100, level: [-0.1695, -0.1755, 1] },
  upper: { empty: true, origin: 'shoulder' },
  fore: { empty: true, origin: 'elbow' },
  hand: { empty: true, origin: 'wrist' },
  f_thigh: { key: 'fr_thigh', origin: 'hip_f', tris: 900 },
  f_shin: { key: 'fr_qshin', origin: 'knee_f', tris: 900 },
  f_foot: { key: 'fr_qfoot', origin: 'ankle_f', tris: 900 },
  b_thigh: { key: 'br_thigh', origin: 'hip_b', tris: 900 },
  b_shin: { key: 'br_qshin', origin: 'knee_b', tris: 900 },
  b_foot: { key: 'br_qfoot', origin: 'ankle_b', tris: 900 },
};
// 其他的連接點：背包座、肩上武器座、握點、主砲的砲口／機匣／尾端（來源的座標）
export const EXTRA = {
  backpack: [0, 0.12, -0.45],
  back: [-0.1, 0.21, -0.2],
  grip: { p: [0, -0.4, 0.1], r: [90, 0, 0] },
  headGunSrc: { tip: [-0.046, 0.016, 0.5], mid: [0.005, 0.069, 0.2], rear: [0.022, 0.087, 0.09] },
};
