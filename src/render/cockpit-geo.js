// 第一人稱的駕駛艙（docs/cockpit-hud-design.md）：全周天螢幕上的全像線條。純資料、不碰 THREE。
// 座標：座艙的座標（原點＝眼睛，+X 右、+Y 上、−Z 前），單位公尺；角度寫法 (方位°, 俯仰°)，方位往右為正。
// 線條一律切成短的線段（[x1,y1,z1, x2,y2,z2]…），繪製端（game/cockpit.js）逐段投影到 HUD 的畫布。
const D2R = Math.PI / 180;
export const CK_R = 4; // 圓頂的半徑
export const HEX_A = 35, // 正前方六角格：左右頂點的方位
  HEX_H = 30; // 上下邊的俯仰

export function ckDir(yaw, pit, r = 1) {
  const y = yaw * D2R,
    p = pit * D2R;
  return [Math.sin(y) * Math.cos(p) * r, Math.sin(p) * r, -Math.cos(y) * Math.cos(p) * r];
}

class Lines {
  constructor() {
    this.sets = {}; // 樣式 → 線段的數字
    this.fills = {}; // 樣式 → 多邊形（每個是 [x,y,z…]）
  }
  arr(st) {
    return this.sets[st] || (this.sets[st] = []);
  }
  // 3D 的直線（投影後也是直線），切成 n 段
  seg(st, a, b, n = 1) {
    const o = this.arr(st);
    for (let i = 0; i < n; i++) {
      const t0 = i / n,
        t1 = (i + 1) / n;
      for (const t of [t0, t1])
        o.push(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t);
    }
  }
  // 角度座標的直線：兩端在圓頂上，中間走弦
  ang(st, a, b, r = CK_R, n = 3) {
    this.seg(st, ckDir(a[0], a[1], r), ckDir(b[0], b[1], r), n);
  }
  // 沿著圓頂的弧（角度內插）
  arc(st, a, b, r = CK_R, n = 6) {
    const o = this.arr(st);
    for (let i = 0; i < n; i++)
      for (const t of [i / n, (i + 1) / n])
        o.push(...ckDir(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, r));
  }
  poly(st, pts, r = CK_R, outline) {
    const f = this.fills[st] || (this.fills[st] = []);
    f.push(pts.flatMap((q) => ckDir(q[0], q[1], r)));
    if (outline)
      for (let i = 0; i < pts.length; i++) this.ang(outline, pts[i], pts[(i + 1) % pts.length], r, 1);
  }
  poly3(st, pts, outline) {
    const f = this.fills[st] || (this.fills[st] = []);
    f.push(pts.flat());
    if (outline) for (let i = 0; i < pts.length; i++) this.seg(outline, pts[i], pts[(i + 1) % pts.length], 1);
  }
  done() {
    const sets = {},
      fills = {};
    for (const k in this.sets) sets[k] = new Float32Array(this.sets[k]);
    for (const k in this.fills) fills[k] = this.fills[k].map((p) => new Float32Array(p));
    return { sets, fills };
  }
}

// 圓頂的六角格：欄的間隔 1.5a、奇數欄上下錯開半格；正前方那一格的樣式是 hex，其他是 grid（暗）
function lattice(L) {
  const a = HEX_A,
    h = HEX_H;
  const seen = new Set();
  const edge = (p, q, st) => {
    const cl = (v) => [v[0], Math.max(-78, Math.min(78, v[1]))];
    p = cl(p);
    q = cl(q);
    if (Math.abs(p[0]) > 176 || Math.abs(q[0]) > 176) return;
    if (p[0] === q[0] && p[1] === q[1]) return;
    const k1 = p.join(',') + '|' + q.join(','),
      k2 = q.join(',') + '|' + p.join(',');
    if (seen.has(k1) || seen.has(k2)) return;
    seen.add(k1);
    L.ang(st, p, q, CK_R, 4);
  };
  for (let i = -3; i <= 3; i++) {
    const cx = i * 1.5 * a;
    const rows = i % 2 ? [-h, h] : [-2 * h, 0, 2 * h];
    for (const cy of rows) {
      const v = [
        [cx - a, cy],
        [cx - a / 2, cy + h],
        [cx + a / 2, cy + h],
        [cx + a, cy],
        [cx + a / 2, cy - h],
        [cx - a / 2, cy - h],
      ];
      const st = i === 0 && cy === 0 ? 'hex' : 'grid';
      for (let k = 0; k < 6; k++) edge(v[k], v[(k + 1) % 6], st);
    }
  }
}

// 六角格的一條邊上、往格子中心縮進 ins 度的一排刻度（量表）：回傳每一格的線段
function gauge(a, b, n, ins, len) {
  const out = [];
  const mx = (a[0] + b[0]) / 2,
    my = (a[1] + b[1]) / 2;
  const l = Math.hypot(mx, my) || 1;
  const nx = -mx / l,
    ny = -my / l; // 往中心
  for (let i = 0; i < n; i++) {
    const t = 0.07 + (0.86 * (i + 0.5)) / n;
    const x = a[0] + (b[0] - a[0]) * t,
      y = a[1] + (b[1] - a[1]) * t;
    out.push([
      ...ckDir(x + nx * ins, y + ny * ins, CK_R),
      ...ckDir(x + nx * (ins + len), y + ny * (ins + len), CK_R),
    ]);
  }
  return out;
}

export function buildCockpitLines() {
  const L = new Lines();
  const a = HEX_A,
    h = HEX_H;
  lattice(L);
  // ---- 正前方六角格裡的裝飾（照參考圖）----
  // 放射狀的刻度環
  for (let d = 0; d < 360; d += 10) {
    const s = Math.sin(d * D2R),
      c = Math.cos(d * D2R);
    if (Math.abs(s) < 0.3) continue; // 左右留給速度／高度的框
    const big = d % 30 === 0;
    L.ang('line', [(big ? 23.5 : 25.5) * c, (big ? 20 : 21.8) * s], [28 * c, 24 * s], CK_R, 1);
  }
  // 上方左右的小三角（正反交錯）
  for (const sx of [-1, 1])
    for (let k = 0; k < 4; k++) {
      const x = sx * (10.5 + k * 1.7),
        y = 21.2,
        up = k % 2 ? 1 : -1,
        s = 0.62;
      const t = [
        [x - s, y - (up * s) / 2],
        [x + s, y - (up * s) / 2],
        [x, y + up * s * 0.9],
      ];
      for (let i = 0; i < 3; i++) L.ang('line', t[i], t[(i + 1) % 3], CK_R, 1);
    }
  // 等號記號、三點、內側的箭頭
  for (const sx of [-1, 1]) {
    for (const dy of [0, -0.7]) L.ang('line', [sx * 18.2, 15.6 + dy], [sx * 20, 15.6 + dy], CK_R, 1);
    for (let k = 0; k < 3; k++)
      L.ang('line', [sx * (18.2 + k * 0.7), -14.6], [sx * (18.45 + k * 0.7), -14.6], CK_R, 1);
    const cx = sx * 22.2,
      cy = -9.6;
    L.ang('line', [cx, cy + 0.8], [cx - sx * 0.7, cy], CK_R, 1);
    L.ang('line', [cx - sx * 0.7, cy], [cx, cy - 0.8], CK_R, 1);
    // 中央的水平記號（準星兩側）
    L.ang('dim', [sx * 3.2, 0], [sx * 9.5, 0], CK_R, 2);
    L.ang('dim', [sx * 9.5, 0.5], [sx * 9.5, -0.5], CK_R, 1);
  }
  // 中央的垂直線（上段、下段）
  L.ang('dim', [0, 22.5], [0, 16.8], CK_R, 2);
  L.ang('dim', [0, -5.5], [0, -21.5], CK_R, 4);
  // 速度（左）、高度（右）的框：尖端朝內
  for (const sx of [-1, 1]) {
    const x0 = sx * 24.6,
      x1 = sx * 19.4,
      tip = sx * 18.5;
    const box = [
      [x0, 1.15],
      [x1, 1.15],
      [tip, 0],
      [x1, -1.15],
      [x0, -1.15],
    ];
    for (let i = 0; i < 5; i++) L.ang('hex', box[i], box[(i + 1) % 5], CK_R, 1);
  }
  // ---- 兩側（比圓頂近，位移時動得比較多）----
  for (const sx of [-1, 1]) {
    // 刻度帶
    for (const [yw, r, w0] of [
      [50, 2.7, 1.5],
      [67, 2.4, 1.9],
    ])
      for (let p = -36; p <= 36; p += 2) {
        const w = p % 10 === 0 ? w0 * 2.1 : w0;
        L.ang(p % 10 === 0 ? 'line' : 'dim', [sx * (yw - w / 2), p], [sx * (yw + w / 2), p], r, 1);
      }
    // 六角格紋（半透明的色塊）
    for (let p = -38; p <= 38; p += 9.5) {
      const cx = sx * 58.5,
        s = 3.6;
      L.poly(
        'tile',
        [
          [cx - s, p],
          [cx - s / 2, p + s * 0.85],
          [cx + s / 2, p + s * 0.85],
          [cx + s, p],
          [cx + s / 2, p - s * 0.85],
          [cx - s / 2, p - s * 0.85],
        ],
        2.35,
      );
    }
    // 下方的托架（雷達／武器欄上面）
    L.poly(
      'plate',
      [
        [sx * 41.5, -13],
        [sx * 51.5, -13],
        [sx * 52.3, -14],
        [sx * 51.3, -15.6],
        [sx * 50.4, -14.2],
        [sx * 42.6, -14.2],
        [sx * 41.7, -15.6],
        [sx * 40.7, -14],
      ],
      2.9,
      'line',
    );
    // 手臂的全像線（雙線＋橫紋）與內側的箭頭記號：正前方的畫面在左右下角露出一點
    const y = -1.55,
      z = -2.2;
    for (const dz of [0, 0.1]) L.seg('line', [sx * 1.75, y, z - dz], [sx * 8, y, z - dz], 14);
    for (let x = 2.2; x < 8; x += 0.45) L.seg('dim', [sx * x, y, z + 0.06], [sx * x, y, z - 0.16], 1);
    L.poly3(
      'plate',
      [
        [sx * 1.68, y + 0.09, z],
        [sx * 1.56, y + 0.115, z],
        [sx * 1.44, y, z],
        [sx * 1.56, y - 0.115, z],
        [sx * 1.68, y - 0.09, z],
      ],
      'hex',
    );
    L.seg('acc', [sx * 1.38, y + 0.09, z], [sx * 1.3, y, z], 1);
    L.seg('acc', [sx * 1.3, y, z], [sx * 1.38, y - 0.09, z], 1);
  }
  const base = L.done();
  // ---- 機體的全像（地板上，照下半身的朝向；低頭才看得到）----
  const B = new Lines();
  for (let i = 0; i < 7; i++) {
    const z = 2.3 - i * 0.75,
      w = [0.3, 0.36, 0.44, 0.52, 0.44, 0.34, 0.24][i],
      d = 0.3;
    B.poly3('tile', [
      [-w, -2.05, z],
      [-w / 2, -2.05, z - d],
      [w / 2, -2.05, z - d],
      [w, -2.05, z],
      [w / 2, -2.05, z + d],
      [-w / 2, -2.05, z + d],
    ]);
  }
  for (let z = 2.4; z > -2.3; z -= 0.14) B.seg('dim', [0.72, -2.05, z], [0.95, -2.05, z], 1);
  for (let z = 2.4; z > -2.3; z -= 0.14) B.seg('dim', [-0.72, -2.05, z], [-0.95, -2.05, z], 1);
  // 機首的箭頭
  B.seg('line', [-0.3, -2.05, -2.5], [0, -2.05, -2.95], 1);
  B.seg('line', [0.3, -2.05, -2.5], [0, -2.05, -2.95], 1);
  const body = B.done();
  // ---- 量表（EN：左下邊、BAL：右下邊、AP：下邊）與文字的錨點 ----
  const gauges = {
    en: gauge([-a, 0], [-a / 2, -h], 22, 1.3, 1.5),
    bal: gauge([a, 0], [a / 2, -h], 22, 1.3, 1.5),
    ap: gauge([-a / 2, -h], [a / 2, -h], 36, 1.3, 1.5),
  };
  const anchors = {
    spd: ckDir(-22, 0, CK_R),
    spdL: ckDir(-22, 2.3, CK_R),
    alt: ckDir(22, 0, CK_R),
    altL: ckDir(22, 2.3, CK_R),
    en: ckDir(-30.5, -17.5, CK_R),
    bal: ckDir(30.5, -17.5, CK_R),
    ap: ckDir(0, -26.3, CK_R),
    larm: ckDir(-27.5, -8, CK_R),
    rarm: ckDir(27.5, -8, CK_R),
    lback: ckDir(-27.5, 8.5, CK_R),
    rback: ckDir(27.5, 8.5, CK_R),
    tgt: ckDir(0, 26.6, CK_R),
    warn: ckDir(0, 12.5, CK_R),
  };
  // 正前方六角格的頂點（俯仰刻度的裁切範圍）
  const hex = [
    [-a, 0],
    [-a / 2, h],
    [a / 2, h],
    [a, 0],
    [a / 2, -h],
    [-a / 2, -h],
  ].map((q) => ckDir(q[0], q[1], CK_R));
  return { base, body, gauges, anchors, hex };
}
