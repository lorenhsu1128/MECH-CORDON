// 逆足的步行機（暫定名稱 gunwalker）：使用者提供的整台 GLB（TRELLIS 的單一網格、高度正規化成 1；逆關節的腳、頭頂自帶機槍）→ 區塊
// 給 scripts/glb-split-mech.mjs 用。座標是來源 GLB 平移 X0 之後的（+Z 正面、Y 朝上；x<0＝機體的右側）
// 使用者的設定：高度 6 m、要取代遊戲裡的 MT 敵人。區塊照建模尺寸（高度 1 → 10 m）做，機甲以倍率 0.59 建立＝6 m（和現在的 MT 一樣靠倍率縮小）
export const SRC = 'source.glb';
export const OUT = 'pieces';
export const JOINTS_JS = ['src/render/proc/tmp_gunwalker_joints.js', 'TMP_GUNWALKER_JOINTS'];
export const X0 = 0.015; // 左右對稱面
export const SCALE = 10; // 整台（含頭頂的機槍）高 1 → 10 m；機槍轉正之後 10.17 m × 機甲的倍率 0.59 ＝ 6 m
export const GROUND = -0.5001; // 腳底

// 關節（旋轉中心）
export const JOINTS = {
  neck: [-0.021, 0.43, 0.03], // 機槍的槍架（頭＝頭頂的機槍，跟著目標轉；槍在中線右邊一點，轉軸放在槍管的軸線上）
  waist: [0, 0.02, 0.03],
  shoulder: [-0.23, 0.215, 0.075], // 肩的關節球
  elbow: [-0.31, 0.08, 0.07],
  wrist: [-0.325, -0.065, 0.1],
  hip: [-0.17, -0.04, -0.05],
  knee: [-0.225, -0.28, 0.065], // 膝的關節球（在前面）
  hock: [-0.21, -0.365, -0.125], // 跗關節的球（在後面）：小腿從膝往後接到這裡
  ankle: [-0.205, -0.425, -0.07],
};
// 機艙的頂是斜的（後高前低）；機槍坐在上面：頭的切面跟著斜面
const ROOF = { n: [0, 0.9748, 0.2232], d: 0.412 * 0.9748 };
const aboveRoof = (x, y, z) => ROOF.n[1] * y + ROOF.n[2] * z > ROOF.d;
const inArm = (x, y) => y > -0.16 && y < 0.34 && (y >= 0.12 ? x < -0.19 : x < -0.258);
const inLeg = (x, y, z) => x < -0.125 && y < 0.085 && !inArm(x, y, z);
export const CUTS = [
  // ── 頭頂的機槍 ──
  { name: 'roof', ...ROOF, where: (x, y, z) => x > -0.1 && z > -0.05 && y > 0.34 },
  // ── 手臂 ──
  {
    name: 'shoulder',
    n: [1, 0, 0],
    d: -0.19,
    where: (x, y) => y > 0.1 && y < 0.34 && x > -0.24 && x < -0.14,
  },
  { name: 'elbow', n: [0, 1, 0], d: 0.082, where: inArm },
  { name: 'wrist', n: [0, 1, 0], d: -0.068, where: inArm },
  // ── 腿（逆關節：大腿 → 膝（前）→ 小腿往後 → 跗關節（後）→ 蹠骨 → 腳踝 → 腳掌）──
  {
    name: 'hipIn',
    n: [1, 0, 0],
    d: -0.125,
    where: (x, y) => y < 0.085 && y > -0.3 && x > -0.17 && x < -0.08,
  },
  {
    name: 'hipTop',
    n: [0, 1, 0],
    d: 0.085,
    where: (x, y) => x < -0.125 && x > -0.26 && y > 0.04 && y < 0.13,
  },
  { name: 'knee', n: [0, 1, 0], d: -0.25, where: inLeg },
  { name: 'hock', n: [0, 0, 1], d: -0.085, where: (x, y, z) => inLeg(x, y, z) && y < -0.29 && y > -0.39 },
  { name: 'shinBottom', n: [0, 1, 0], d: -0.385, where: (x, y, z) => inLeg(x, y, z) && z > -0.085 },
  { name: 'ankle', n: [0, 1, 0], d: -0.44, where: (x, y, z) => inLeg(x, y, z) && z < -0.02 },
  { name: 'toeBack', n: [0, 0, 1], d: -0.02, where: (x, y, z) => inLeg(x, y, z) && y < -0.385 && y > -0.44 },
  // ── 腰 ──
  { name: 'waist', n: [0, 1, 0], d: 0.02, where: (x, y) => x > -0.125 && y > -0.03 && y < 0.07 },
];
export const SEEDS = {
  head: [[-0.01, 0.45, 0.12]],
  core: [
    [-0.05, 0.3, 0.15],
    [-0.1, 0.25, -0.3],
  ],
  pelvis: [
    [-0.04, -0.1, 0.25],
    [-0.03, -0.08, 0.0],
  ],
  upper: [[-0.23, 0.21, 0.12]],
  fore: [[-0.385, 0.0, 0.1]],
  hand: [[-0.31, -0.11, 0.1]],
  thigh: [[-0.18, -0.05, -0.12]],
  shin: [[-0.225, -0.28, 0.1]],
  meta: [[-0.21, -0.365, -0.165]],
  foot: [[-0.2, -0.47, 0.08]],
};
// 沒有種子的連通塊（小碎塊）：照重心的位置
export function fallback(x, y, z) {
  if (aboveRoof(x, y, z) && x > -0.1 && z > -0.05) return 'head';
  if (inArm(x, y, z)) return y < -0.068 ? 'hand' : y < 0.082 ? 'fore' : 'upper';
  if (inLeg(x, y, z)) {
    if (y > -0.25) return 'thigh';
    if (y < -0.44) return 'foot';
    if (y > -0.385) return z > -0.085 ? 'shin' : 'meta';
    return z < -0.02 ? 'meta' : 'foot';
  }
  return y < 0.02 ? 'pelvis' : 'core';
}
// 色槽（使用者的定案：身體的裝甲都是單一色系）：白色的裝甲＝main、深灰的機械結構與關節＝joint、黃色的標示＝acc；不用 sub
export function slotOf(c) {
  const mx = Math.max(...c),
    mn = Math.min(...c);
  const lum = (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255,
    sat = mx ? (mx - mn) / mx : 0;
  if (sat > 0.35 && c[0] > c[2] * 1.5 && lum > 0.25) return 3; // 黃
  return lum >= 0.42 ? 0 : 2;
}
export const SLOT_SMOOTH = { r: 0.02, rounds: 3, keep: [3] };
export const SLOT_COL = [
  [0.82, 0.82, 0.8],
  [0.5, 0.5, 0.5],
  [0.2, 0.2, 0.21],
  [0.85, 0.7, 0.1],
];
// 區塊：central＝左右對稱的中央區塊；whole＝不對稱的中央區塊（兩半邊照原樣）；level＝把這個方向轉成正前方
export const PIECES = {
  pelvis: { central: true, origin: [0, GROUND, 0], tris: 3000 },
  core: { central: true, origin: 'waist', tris: 5200 },
  head: { whole: true, origin: 'neck', tris: 900, level: [0.095, -0.377, 1] },
  upper: { origin: 'shoulder', tris: 800 },
  fore: { origin: 'elbow', tris: 800, pitchTo: ['elbow', 'wrist'] },
  hand: { origin: 'wrist', tris: 460, pitchTo: ['elbow', 'wrist'] },
  thigh: { origin: 'hip', tris: 1500 },
  shin: { origin: 'knee', tris: 600 },
  meta: { origin: 'hock', tris: 400 },
  foot: { origin: 'ankle', tris: 800 },
};
// 其他的連接點：背包座、肩上武器座（來源 GLB 的座標）、握點（手的區塊座標、公尺）
export const EXTRA = {
  backpack: [0, 0.18, -0.2],
  back: [-0.11, 0.33, -0.12],
  grip: { p: [0, -0.4, 0.1], r: [90, 0, 0] },
  // 頭頂機槍的槍口、機匣（彈殼）、尾端：頭的區塊座標（槍管轉正之後沿 +Z）
  headGun: { tip: [0, 0.615, 3.84], mid: [0, 0.55, 1.2], rear: [0, 0.45, 0.2] },
};
