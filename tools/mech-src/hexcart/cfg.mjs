// 六足的砲車（暫定名稱 hexcart）：使用者提供的整台 GLB（TRELLIS 的單一網格；六足、上面是砲塔與一門主砲、沒有手臂）→ 區塊
// 給 scripts/glb-split-mech.mjs 用。來源的正面朝 +X：FRONT 轉成 +Z；座標是轉過之後的（+Z 正面、Y 朝上；x<0＝機體的右側）
// 使用者的設定：高度 6 m、要取代各地圖專屬的砲車敵人，**機身的主砲可以換成各地圖專屬的武器**——所以主砲（砲塔前面伸出來的
// 砲管）是獨立的區塊（頭），砲塔在砲管拆下來的地方是封起來的。區塊照建模尺寸（整台高 10 m）做，機甲以倍率 0.6 建立＝6 m
// 區塊：根＝body（底盤）、核心＝砲塔（跟著瞄準轉）、頭＝主砲；六隻腳各三節——大腿＝上段的裝甲板（連同接到底盤的連桿）、
// 小腿＝球關節以下的下段、腳掌＝爪。右側的前／中／後三隻（f_／m_／b_），左側是鏡像
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_hexcart_joints.js', 'TMP_HEXCART_JOINTS'];
export const FRONT = '+x';
export const SCALE = 18.66; // 整台高 0.536 → 10 m
export const GROUND = -0.268; // 腳底

const nrm = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 關節（旋轉中心）
export const JOINTS = {
  neck: [0, 0.185, 0.31], // 主砲的根部（砲管的軸線上）：頭＝主砲
  waist: [0, 0.073, -0.04], // 砲塔環
  // 沒有手臂：上臂、前臂、手都是空的區塊（骨架上還是要有）
  shoulder: [-0.15, 0.15, -0.1],
  elbow: [-0.15, 0.13, -0.1],
  wrist: [-0.15, 0.11, -0.1],
  // 右側的前、中、後腳：髖＝底盤的角落（裝甲板接上去的地方）、膝＝裝甲板下端內側的球關節、踝＝爪的上面
  hip_f: [-0.21, 0.0, 0.25],
  knee_f: [-0.25, -0.145, 0.31],
  ankle_f: [-0.29, -0.238, 0.36],
  hip_m: [-0.235, 0.0, -0.03],
  knee_m: [-0.32, -0.145, -0.03],
  ankle_m: [-0.39, -0.238, -0.03],
  hip_b: [-0.2, 0.0, -0.29],
  knee_b: [-0.25, -0.145, -0.35],
  ankle_b: [-0.28, -0.238, -0.4],
};
const Y_WAIST = 0.073; // 砲塔和底盤之間（腳的裝甲板頂在 0.07）
const Z_GUN = 0.31; // 砲管和砲塔之間
const Y_KNEE = -0.155,
  Y_ANKLE = -0.238;
// 髖的切面：前、後腳接在底盤斜切的角落（切面垂直於腳往外伸的方向），中間的腳接在側面
const NF = nrm([-0.76, 0, 0.65]),
  DF = 0.29;
const NB = nrm([-0.7, 0, -0.7]),
  DB = 0.335;
const X_M = -0.225;
const legF = (x, y, z) => y < Y_WAIST && z > 0.1 && dot(NF, [x, y, z]) > DF;
const legB = (x, y, z) => y < Y_WAIST && z < -0.15 && dot(NB, [x, y, z]) > DB;
const legM = (x, y, z) => y < Y_WAIST && x < X_M && z > -0.13 && z < 0.07;
const inLeg = (x, y, z) => legF(x, y, z) || legB(x, y, z) || legM(x, y, z);
const inGun = (x, y, z) => z > Z_GUN && x > -0.05 && y > 0.14 && y < 0.23;
export const CUTS = [
  // ── 主砲（砲塔前面伸出來的砲管；可以換成各地圖專屬的武器）──
  { name: 'gun', n: [0, 0, 1], d: Z_GUN, where: (x, y) => x > -0.05 && y > 0.14 && y < 0.23 },
  // ── 腰（砲塔環）──
  { name: 'waist', n: [0, 1, 0], d: Y_WAIST, where: (x, y) => y > 0.04 && y < 0.11 },
  // ── 髖 ──
  { name: 'hipF', n: NF, d: DF, where: (x, y, z) => y < Y_WAIST && z > 0.1 && x < -0.05 },
  { name: 'hipB', n: NB, d: DB, where: (x, y, z) => y < Y_WAIST && z < -0.15 && x < -0.05 },
  { name: 'hipM', n: [1, 0, 0], d: X_M, where: (x, y, z) => y < Y_WAIST && z > -0.13 && z < 0.07 },
  // ── 膝、踝（水平的面）──
  { name: 'knee', n: [0, 1, 0], d: Y_KNEE, where: inLeg },
  { name: 'ankle', n: [0, 1, 0], d: Y_ANKLE, where: inLeg },
];
export const SEEDS = {
  head: [[0, 0.185, 0.42]],
  core: [[0, 0.2, -0.1]],
  body: [[0, -0.05, 0]],
  f_thigh: [[-0.28, -0.03, 0.33]],
  f_shin: [[-0.29, -0.2, 0.35]],
  f_foot: [[-0.29, -0.255, 0.37]],
  m_thigh: [[-0.36, -0.05, -0.03]],
  m_shin: [[-0.39, -0.2, -0.03]],
  m_foot: [[-0.39, -0.255, -0.03]],
  b_thigh: [[-0.28, -0.03, -0.38]],
  b_shin: [[-0.28, -0.2, -0.4]],
  b_foot: [[-0.28, -0.255, -0.41]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (inGun(x, y, z)) return 'head';
  if (y > Y_WAIST) return 'core';
  const k = legF(x, y, z) ? 'f' : legB(x, y, z) ? 'b' : legM(x, y, z) ? 'm' : '';
  if (!k) return 'body';
  return k + (y < Y_ANKLE ? '_foot' : y < Y_KNEE ? '_shin' : '_thigh');
}
// 色槽（使用者的定案：身體的裝甲都是單一色系）：這一台的貼圖整台都是深灰——亮度 0.1 以上的裝甲面＝main、更暗的機械結構與縫＝joint
export function slotOf(c) {
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  return lum >= 0.1 ? 0 : 2;
}
export const SLOT_SMOOTH = { r: 0.014, rounds: 2, keep: [3] };
export const SLOT_COL = [
  [0.55, 0.57, 0.6],
  [0.5, 0.5, 0.5],
  [0.16, 0.16, 0.17],
  [0.85, 0.7, 0.1],
];
// 區塊：central＝左右對稱的中央區塊；empty＝空的
export const PIECES = {
  body: { central: true, origin: [0, GROUND, 0], tris: 3200 },
  core: { central: true, origin: 'waist', tris: 5200 },
  head: { central: true, origin: 'neck', tris: 500 },
  upper: { empty: true, origin: 'shoulder' },
  fore: { empty: true, origin: 'elbow' },
  hand: { empty: true, origin: 'wrist' },
  f_thigh: { key: 'fr_thigh', origin: 'hip_f', tris: 900 },
  f_shin: { key: 'fr_qshin', origin: 'knee_f', tris: 600 },
  f_foot: { key: 'fr_qfoot', origin: 'ankle_f', tris: 500 },
  m_thigh: { key: 'mr_thigh', origin: 'hip_m', tris: 900 },
  m_shin: { key: 'mr_qshin', origin: 'knee_m', tris: 600 },
  m_foot: { key: 'mr_qfoot', origin: 'ankle_m', tris: 500 },
  b_thigh: { key: 'br_thigh', origin: 'hip_b', tris: 900 },
  b_shin: { key: 'br_qshin', origin: 'knee_b', tris: 600 },
  b_foot: { key: 'br_qfoot', origin: 'ankle_b', tris: 500 },
};
// 其他的連接點：背包座、肩上武器座、握點、主砲的砲口／機匣／尾端（來源的座標）
export const EXTRA = {
  backpack: [0, 0.15, -0.4],
  back: [-0.12, 0.26, -0.15],
  grip: { p: [0, -0.4, 0.1], r: [90, 0, 0] },
  headGunSrc: { tip: [0, 0.185, 0.485], mid: [0, 0.185, 0.4], rear: [0, 0.185, 0.32] },
};
