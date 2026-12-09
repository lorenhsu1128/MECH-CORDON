// 四足的小型機（暫定名稱 quaddrone）：使用者提供的整台 GLB（TRELLIS 的單一網格；四足、圓頂的機身、後方有一組小設備、
// 機身兩側各一個莢艙）→ 區塊。給 scripts/glb-split-mech.mjs 用。來源的正面朝 −X：FRONT 轉成 +Z；座標是轉過之後的
// （+Z 正面、Y 朝上；x<0＝機體的右側）
// 使用者的設定：高度 4 m、要取代各地圖專屬的無人機敵人，**機身的左側與右側可以換成無人機專屬的攻擊武器或設備**——
// 所以兩側的莢艙是獨立的區塊（前臂；上臂與手是空的），機身在莢艙拆下來的地方是封起來的。
// 區塊照建模尺寸（整台高 10 m）做，機甲以倍率 0.4 建立＝4 m
// 區塊：根＝body（下面的球形底盤）、核心＝圓頂的機身（連同後方的小設備；跟著瞄準轉）、頭＝空的；
// 四隻腳各三節——大腿＝從底盤伸出去的連桿＋關節的方塊與裝甲、小腿＝往下的那一節、腳掌＝爪。右側的前／後（f_／b_），左側是鏡像
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_quaddrone_joints.js', 'TMP_QUADDRONE_JOINTS'];
export const FRONT = '-x';
export const SCALE = 14.58; // 整台高 0.686 → 10 m
export const GROUND = -0.343; // 腳底

const nrm = (a) => {
  const l = Math.hypot(...a);
  return a.map((v) => v / l);
};
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// 關節（旋轉中心）
export const JOINTS = {
  neck: [0, 0.19, 0.2], // 前面的鏡頭（頭是空的區塊）
  waist: [0, 0.003, 0], // 機身底下的支柱和球形底盤之間
  // 兩側的莢艙＝前臂（肩、肘幾乎在同一點；上臂與手是空的）：掛武器或設備的位置＝莢艙的中心（手腕）
  shoulder: [-0.165, 0.085, -0.02],
  elbow: [-0.17, 0.085, -0.02],
  wrist: [-0.205, 0.085, -0.02],
  // 右側的前、後腳：髖＝連桿接上底盤的地方、膝＝裝甲的外端（往下那一節接上去的地方）、踝＝爪的上面
  hip_f: [-0.12, -0.08, 0.14],
  knee_f: [-0.25, -0.2, 0.35],
  ankle_f: [-0.3, -0.3, 0.44],
  hip_b: [-0.15, -0.1, -0.09],
  knee_b: [-0.28, -0.2, -0.17],
  ankle_b: [-0.38, -0.3, -0.29],
};
const Y_WAIST = 0.003;
const X_POD = -0.165, // 莢艙和機身之間
  Y_POD = 0.128; // 莢艙的上緣（上面是圓頂的邊）
const Y_LEG = -0.055; // 腳的最高點
const Y_KNEE = -0.2,
  Y_ANKLE = -0.3;
// 髖的切面：垂直於腳往外伸的方向
const NF = nrm([-0.5, 0, 0.87]),
  DF = 0.19;
const NB = nrm([-0.76, 0, -0.65]),
  DB = 0.188;
const legF = (x, y, z) => y < Y_LEG && z > 0.05 && dot(NF, [x, y, z]) > DF;
const legB = (x, y, z) => y < Y_LEG && z < 0.02 && dot(NB, [x, y, z]) > DB;
const inLeg = (x, y, z) => legF(x, y, z) || legB(x, y, z);
const inPod = (x, y, z) => x < X_POD && y < Y_POD && y > -0.05 && z > -0.13 && z < 0.09;
export const CUTS = [
  // ── 腰（機身底下的支柱）──
  {
    name: 'waist',
    n: [0, 1, 0],
    d: Y_WAIST,
    where: (x, y, z) => x > -0.09 && Math.abs(z) < 0.09 && Math.abs(y) < 0.05,
  },
  // ── 兩側的莢艙（可以換成武器或設備）──
  {
    name: 'pod',
    n: [1, 0, 0],
    d: X_POD,
    where: (x, y, z) => y < Y_POD && y > -0.05 && z > -0.13 && z < 0.09,
  },
  {
    name: 'podTop',
    n: [0, 1, 0],
    d: Y_POD,
    where: (x, y, z) => x < X_POD && z > -0.13 && z < 0.09 && y > 0.09 && y < 0.16,
  },
  // ── 髖 ──
  { name: 'hipF', n: NF, d: DF, where: (x, y, z) => y < Y_LEG && z > 0.05 && x < -0.05 },
  { name: 'hipB', n: NB, d: DB, where: (x, y, z) => y < Y_LEG && z < 0.02 && x < -0.1 },
  // ── 膝、踝（水平的面）──
  { name: 'knee', n: [0, 1, 0], d: Y_KNEE, where: inLeg },
  { name: 'ankle', n: [0, 1, 0], d: Y_ANKLE, where: inLeg },
];
export const SEEDS = {
  core: [[0, 0.25, 0]],
  body: [[0, -0.1, 0]],
  fore: [[-0.21, 0.09, -0.02]],
  f_thigh: [[-0.17, -0.13, 0.25]],
  f_shin: [[-0.28, -0.25, 0.4]],
  f_foot: [[-0.3, -0.33, 0.48]],
  b_thigh: [[-0.24, -0.13, -0.12]],
  b_shin: [[-0.34, -0.25, -0.24]],
  b_foot: [[-0.4, -0.32, -0.31]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (inPod(x, y, z)) return 'fore';
  const k = legF(x, y, z) ? 'f' : legB(x, y, z) ? 'b' : '';
  if (k) return k + (y < Y_ANKLE ? '_foot' : y < Y_KNEE ? '_shin' : '_thigh');
  return y < Y_WAIST && Math.hypot(x, z) < 0.2 && y > -0.25 ? 'body' : 'core';
}
// 色槽（使用者的定案：身體的裝甲都是單一色系）：灰色的裝甲＝main、更暗的機械結構＝joint、黃色的警示與紅色的莢艙＝acc
export function slotOf(c) {
  const mx = Math.max(c[0], c[1], c[2]),
    mn = Math.min(c[0], c[1], c[2]);
  if (mx - mn > 60 && mx > 90) return 3;
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  return lum >= 0.14 ? 0 : 2;
}
export const SLOT_SMOOTH = { r: 0.014, rounds: 2, keep: [3] };
export const SLOT_COL = [
  [0.55, 0.57, 0.6],
  [0.5, 0.5, 0.5],
  [0.12, 0.12, 0.13],
  [0.9, 0.75, 0.1],
];
// 區塊：central＝左右對稱的中央區塊；empty＝空的
export const PIECES = {
  body: { central: true, origin: [0, GROUND, 0], tris: 2400 },
  core: { central: true, origin: 'waist', tris: 6000 },
  head: { empty: true, origin: 'neck' },
  upper: { empty: true, origin: 'shoulder' },
  fore: { origin: 'elbow', tris: 500 },
  hand: { empty: true, origin: 'wrist' },
  f_thigh: { key: 'fr_thigh', origin: 'hip_f', tris: 1000 },
  f_shin: { key: 'fr_qshin', origin: 'knee_f', tris: 700 },
  f_foot: { key: 'fr_qfoot', origin: 'ankle_f', tris: 300 },
  b_thigh: { key: 'br_thigh', origin: 'hip_b', tris: 1000 },
  b_shin: { key: 'br_qshin', origin: 'knee_b', tris: 700 },
  b_foot: { key: 'br_qfoot', origin: 'ankle_b', tris: 300 },
};
// 其他的連接點：背包座、肩上武器座、握點（兩側掛武器的位置＝莢艙的中心：手的原點，武器的槍管朝正前方）
export const EXTRA = {
  backpack: [0, 0.2, -0.3],
  back: [-0.1, 0.3, -0.05],
  grip: { p: [0, 0, 0], r: [0, 0, 0] },
};
