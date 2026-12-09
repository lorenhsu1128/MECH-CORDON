// 三足機（外殼 trike）後腳的雙輪：手寫的旋轉體（2026-12-09 使用者回報：照 GLB 重建的清單減面之後輪子不圓）。
// 區塊的座標（原點＝輪軸；glTF：+Z 正面、公尺、建模尺寸），輪軸沿 X。色槽 0＝輪框（裝甲的顏色）、2＝輪胎與輪軸（深色）。
// 尺寸照來源 GLB 量的：半徑 0.955、兩個輪胎各寬 0.72、中心在 x ±0.59
const norm = (v) => {
  const l = Math.hypot(v[0], v[1], v[2]);
  return [v[0] / l, v[1] / l, v[2] / l];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const r3 = (x) => Math.round(x * 1000) / 1000;
// 繞 dir 的旋轉體（凸）：rings＝[[沿 dir 的距離, 半徑]…]，n 邊；mir＝左右鏡射再放一份（同 head_h_spd.js 的 lathe）
function lathe(slot, c, dir, rings, n, mir) {
  const d = norm(dir);
  const u = norm(cross(Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0], d));
  const v = cross(d, u);
  const pts = [];
  for (const [off, r] of rings)
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2,
        cu = Math.cos(a) * r,
        cv = Math.sin(a) * r;
      pts.push([0, 1, 2].map((k) => r3(c[k] + d[k] * off + u[k] * cu + v[k] * cv)));
    }
  const faces = [];
  const ring = (k) => Array.from({ length: n }, (_, i) => k * n + i);
  faces.push(ring(0).reverse());
  for (let k = 0; k + 1 < rings.length; k++)
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      faces.push([k * n + i, k * n + j, (k + 1) * n + j, (k + 1) * n + i]);
    }
  faces.push(ring(rings.length - 1));
  return mir ? ['H', slot, pts, faces, 1] : ['H', slot, pts, faces];
}
const X = [1, 0, 0];
const R = 0.955, // 輪胎的半徑
  CX = 0.59, // 輪胎的中心
  HW = 0.36; // 輪胎寬度的一半
export const p_trike_wheelPrims = [
  // 輪胎（右側的；鏡射出左側的）：胎肩倒圓
  lathe(
    2,
    [-CX, 0, 0],
    X,
    [
      [-HW, R * 0.8],
      [-HW * 0.86, R * 0.93],
      [-HW * 0.6, R],
      [HW * 0.6, R],
      [HW * 0.86, R * 0.93],
      [HW, R * 0.8],
    ],
    32,
    1,
  ),
  // 輪框：兩面都比輪胎凸出一點
  lathe(
    0,
    [-CX, 0, 0],
    X,
    [
      [-HW - 0.05, R * 0.34],
      [-HW - 0.02, R * 0.56],
      [HW + 0.02, R * 0.56],
      [HW + 0.05, R * 0.34],
    ],
    24,
    1,
  ),
  // 輪軸
  lathe(
    2,
    [0, 0, 0],
    X,
    [
      [-CX, 0.17],
      [CX, 0.17],
    ],
    14,
  ),
];
