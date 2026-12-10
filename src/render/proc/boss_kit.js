// Boss 改版（2026-12-10，docs/boss-remodel-design.md）的建模工具：把外殼機體（PROC_SHELLS）的區塊當組件「拼裝」，
// 加上手寫的部分（beast_kit.js 的工具）。座標是 glTF（+Z 正面、+Y 上）；純函式。
import { primsTris } from '../proc-prims.js';
import { hull, mapply, rotM, vadd } from './beast_kit.js';

const mxp = (q) => [-q[0], q[1], q[2]];
// 外殼的區塊 → 'T'（三角形湯）：等比縮放 s → 旋轉 rot（角度，依序繞 X、Y、Z）→ 平移 pos；
// map＝色槽的對照（{ 來源: 目的 }；固定色的色槽 4 起也可以對到配色的色槽）；mir＝左右鏡射再放一份
export function kit(prims, o = {}) {
  const { s = 1, rot = null, pos = [0, 0, 0], map = null, mir = false, sx = 1 } = o;
  const M = rot ? rotM(...rot) : null;
  const tris = [];
  primsTris(prims).forEach((arr, slot) => {
    const sl = map && map[slot] !== undefined ? map[slot] : slot;
    for (let i = 0; i < arr.length; i += 9) {
      const v = [0, 1, 2].map((k) => {
        let p = [arr[i + k * 3] * s * sx, arr[i + k * 3 + 1] * s, arr[i + k * 3 + 2] * s];
        if (M) p = mapply(M, p);
        return vadd(p, pos);
      });
      // sx＝−1：這一份本身是鏡像（繞向反過來）
      if (sx < 0) tris.push([sl, v[0], v[2], v[1]]);
      else tris.push([sl, v[0], v[1], v[2]]);
      if (mir) {
        const w = sx < 0 ? [v[0], v[1], v[2]] : [v[0], v[2], v[1]];
        tris.push([sl, mxp(w[0]), mxp(w[1]), mxp(w[2])]);
      }
    }
  });
  return ['T', tris];
}
// 裝甲板：XZ 平面上的凸多邊形 poly＝[[x, z]…]、中面的高度 yf(x, z)、厚 t、四周倒角 ch（上下兩面往內縮）
export function plate(slot, poly, yf, t = 0.2, ch = 0.05, mir = false) {
  const n = poly.length;
  const c = poly.reduce((a, p) => [a[0] + p[0] / n, a[1] + p[1] / n], [0, 0]);
  const pts = [];
  for (const [x, z] of poly) {
    const d = Math.hypot(x - c[0], z - c[1]) || 1;
    const k = Math.min(ch / d, 0.4);
    const xi = x + (c[0] - x) * k,
      zi = z + (c[1] - z) * k;
    const y = yf(x, z),
      yi = yf(xi, zi);
    const h = Math.max(t / 2 - ch, t * 0.15);
    pts.push([x, y + h, z], [x, y - h, z], [xi, yi + t / 2, zi], [xi, yi - t / 2, zi]);
  }
  return hull(slot, pts, mir);
}
// 清單（'H' 與 'T'）整個旋轉再平移
export function xfAll(prims, rot, pos = [0, 0, 0]) {
  const M = rot ? rotM(...rot) : null;
  const f = (v) => vadd(M ? mapply(M, v) : v, pos);
  return prims.map((p) => {
    if (p[0] === 'H') {
      const q = p.slice();
      q[2] = p[2].map(f);
      return q;
    }
    if (p[0] === 'T' || p[0] === 'D') return [p[0], p[1].map(([s, a, b, c]) => [s, f(a), f(b), f(c)])];
    throw new Error('xfAll 只收 H、T、D');
  });
}
// 左右鏡射（x → −x）：'H' 與 'T'
export function mirAll(prims) {
  return prims.map((p) => {
    if (p[0] === 'H') {
      const q = p.slice();
      q[2] = p[2].map(mxp);
      q[3] = p[3].map((f) => f.slice().reverse());
      return q;
    }
    return [p[0], p[1].map(([s, a, b, c]) => [s, mxp(a), mxp(c), mxp(b)])];
  });
}
// 三角形數
export function trisOf(prims) {
  return primsTris(prims).reduce((n, a) => n + a.length / 9, 0);
}
// 區塊表：add(名稱, 上層, 轉軸, 世界座標的清單)；pair＝左右一對（右側＝左側的鏡像）。格式同機獸（beast_lion.js 的 assembler）
export function pieces() {
  const list = [];
  const add = (name, parent, pivot, world) =>
    list.push({
      name,
      parent,
      pivot,
      prims: xfAll(
        world,
        null,
        pivot.map((v) => -v),
      ),
    });
  const pair = (l, r, parent, pivot, world) => {
    add(l, parent, pivot, world);
    add(r, parent, mxp(pivot), mirAll(world));
  };
  const done = (cols, kind) => ({
    pieces: list,
    cols,
    kind,
    tris: list.reduce((n, q) => n + trisOf(q.prims), 0),
  });
  return { add, pair, done };
}
