// 垂直主題的深層（2026-12-03，docs/campaign-design.md 5.3 的「真正的深層」）：主線往下一段（planSortie 的 depth）就在原本的
// 地圖（主題＋變體）上疊一層深層——
//   1. 畫面：天空、霧、環境光、地面往這個主題的深處色調偏（明度不變，亮度照 docs/brightness-design.md；整體的變暗照舊
//      是 World.applyLight 的 depth），有岩頂的變體岩頂壓低
//   2. 深層的地物：每個主題自己的一組（礦坑的發光結晶、Lattice-9 的管線與警示燈…），越深越多
//   3. 環境事件（Game 端 game/deep.js）：DEEP 的 hz
// 只在 World 的 opt.depth > 0（主線的垂直主題、自由出擊選了深度）；地物用自己的亂數串（不動原本的生成），各端一樣。
import { withRng, rnd } from '../core/math.js';
import { WS } from '../core/scale.js';
import {
  buildBollard,
  buildCrystal,
  buildGroundPipe,
  buildLampPost,
  buildRockPile,
  buildStorageTank,
  buildToxicDrum,
} from './variants.js';

const G = WS;

// 每個主題：name＝第 1 層／第 2 層以後的名稱、tint＝色調、k＝每層往色調靠多少、roof＝有岩頂時每層壓低的比例、
// props＝地物、hz＝環境事件（game/deep.js 的 DEEP_HZ）
export const DEEP = {
  desert: {
    name: ['深層坑道', '最深層礦脈'],
    tint: 0xff8a4a,
    k: 0.14,
    roof: 0.08,
    props: mineProps,
    hz: 'rock',
  },
  grid086: {
    name: ['構造體深層', '構造體最深層'],
    tint: 0x5fc8ff,
    k: 0.14,
    roof: 0,
    props: conduitProps,
    hz: 'steam',
  },
  institute: {
    name: ['深層研究區', '最深層收容區'],
    tint: 0x6dff9a,
    k: 0.12,
    roof: 0.08,
    props: labProps,
    hz: 'spark',
  },
  xylem: {
    name: ['下層甲板', '最下層甲板'],
    tint: 0x3fb8b0,
    k: 0.12,
    roof: 0,
    props: underProps,
    hz: 'surge',
  },
  spaceport: {
    name: ['機庫深層', '最深層燃料區'],
    tint: 0xffa040,
    k: 0.12,
    roof: 0.06,
    props: fuelProps,
    hz: 'fuel',
  },
};
// 環境事件（Game 端 game/deep.js）：R＝半徑（舊尺度 ×MS）、lead＝預警秒數、frac＝傷害（最大 AP 的比例；玩家與友軍再 ×0.5、Boss ×0.08，devHurt）、
// imp＝衝擊、attr＝屬性、color＝預警圈與特效的顏色、push＝往外推（m/s ×MS）、pool／dps＝留下燃燒地面的秒數與每秒傷害
export const DEEP_HZ = {
  rock: { name: '落石', R: 7, lead: 1.8, frac: 0.12, imp: 900, attr: 'exp', color: 0xffa040 },
  steam: { name: '蒸氣噴發', R: 6, lead: 1.5, frac: 0.1, imp: 700, attr: 'exp', color: 0xdff4ff },
  spark: { name: '漏電', R: 8, lead: 1.6, frac: 0.1, imp: 400, attr: 'en', color: 0x9fe0ff },
  surge: {
    name: '海水倒灌',
    R: 9,
    lead: 1.8,
    frac: 0.07,
    imp: 1300,
    attr: 'none',
    color: 0x7ff0e0,
    push: 22,
  },
  fuel: {
    name: '燃料起火',
    R: 7,
    lead: 1.6,
    frac: 0.09,
    imp: 800,
    attr: 'exp',
    color: 0xff6a2a,
    pool: 5,
    dps: 140,
  },
};
// 深層的一般敵人每層加強（Boss 不加：強度另外校正過；第 3 層以後不再加，game/campaign.js 的 campEnterSeg）
export const DEEP_FOE = { hp: 0.06, dmg: 0.04 };
export function deepFoeK(w) {
  const n = w && w.deep ? Math.min(w.depth, DEEP_MAX) : 0;
  return { hp: 1 + DEEP_FOE.hp * n, dmg: 1 + DEEP_FOE.dmg * n };
}
// 不發生環境事件的區段類型
export const DEEP_NO_HZ = new Set(['boss', 'supply', 'air', 'colossus']);
export const DEEP_MAX = 3; // 第 3 層以後效果不再加
export function deepOf(theme, depth) {
  return depth > 0 ? DEEP[theme] || null : null;
}
export function deepName(theme, depth) {
  const D = deepOf(theme, depth);
  return D ? D.name[depth >= 2 ? 1 : 0] : '';
}

// 顏色往 tint 靠 k、亮度（Rec.709 的相對亮度）維持原本的
const _a = new THREE.Color(),
  _b = new THREE.Color();
const lum = (c) => 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
function tintHex(hex, tint, k) {
  if (hex === undefined || hex === null) return hex;
  _a.set(hex);
  const L0 = lum(_a);
  _b.set(tint);
  _a.lerp(_b, k);
  const L1 = lum(_a);
  if (L1 > 1e-4) _a.multiplyScalar(L0 / L1);
  _a.r = Math.min(1, _a.r);
  _a.g = Math.min(1, _a.g);
  _a.b = Math.min(1, _a.b);
  return _a.getHex();
}
// World 的建構子在主題（含變體）合併、縮放之後呼叫：回傳改過顏色與岩頂的主題（不改原本的物件）
export function deepTheme(T, themeKey, depth) {
  const D = deepOf(themeKey, depth);
  if (!D) return T;
  const n = Math.min(depth, DEEP_MAX),
    k = D.k * n;
  const o = { ...T };
  for (const key of ['sky', 'fog', 'amb']) if (T[key] !== undefined) o[key] = tintHex(T[key], D.tint, k);
  for (const key of ['ground', 'slope', 'rock'])
    if (T[key] !== undefined) o[key] = tintHex(T[key], D.tint, k * 0.5);
  if (T.roof && D.roof) o.roof = { ...T.roof, y: T.roof.y * Math.max(0.75, 1 - D.roof * n) };
  return o;
}
// 地物（World 的建構子：變體與地標之後）
export function buildDeep(w) {
  const D = deepOf(w.themeKey, w.depth);
  if (!D) return;
  const n = Math.min(w.depth, DEEP_MAX);
  const n0 = w.obstacles.length;
  withRng(w.seed * 71 + w.depth * 13 + 29, () => D.props(w, n));
  w.deepN = w.obstacles.length - n0; // 深層的地物數（測試看）
  w.deepSig = w.obstacles
    .slice(n0)
    .reduce((h, o) => (h * 31 + Math.round(o.x * 10) * 7 + Math.round(o.z * 10)) % 1000000007, 7);
}

// ---------- 各主題的地物 ----------
const scaleN = (w, a, b, n) => Math.round(w.cnt(a, b) * (0.6 + 0.4 * n));
// 照明柱（可破壞）
function lamps(w, cnt, color) {
  w.scatter(cnt, 8, (x, z, y) => {
    const h = rnd(7, 10);
    const g = buildLampPost(h, color);
    g.rotation.y = rnd(0, 6.28);
    w.addSmall(g, x, y - 0.2, z, { r: 0.4, h }, 'lamppost', 600, 0x2a2c2e);
  });
}
// 落石堆（掩體、可破壞）
function rocks(w, cnt, color) {
  w.scatter(cnt, 12, (x, z, y) => {
    const s = rnd(1.6, 3.2);
    w.addSmall(
      buildRockPile(s, color),
      x,
      y - 0.3 * s,
      z,
      { r: 2 * s, h: 2.6 * s },
      'rockpile',
      2000 * s,
      color,
    );
  });
}
// 地面的管線（障礙物）
function pipes(w, cnt) {
  for (let i = 0; i < cnt; i++) {
    const len = rnd(28, 56),
      axis = rnd(0, 1) < 0.5;
    const x = rnd(-w.span(50), w.span(50)),
      z = rnd(-w.span(50), w.span(50));
    if (w.onCorridor(x, z, 6) || w.isReserved(x, z, 3) || w.isVoid(x, z) || w.offLimits(x, z)) continue;
    if (Math.hypot(x, z) < 14 * G) continue;
    const g = buildGroundPipe(len);
    const y = w.terrainHeight(x, z) - 0.2;
    g.position.set(x, y, z);
    if (axis) g.rotation.y = Math.PI / 2;
    w.addDecorMesh(g);
    w.obstacles.push({ kind: 'box', x, z, w: axis ? len : 1.6, d: axis ? 1.6 : len, y, top: y + 1.6 });
  }
}
// 發光的結晶（礦坑）：最深層改成琥珀色（熱）
const AMBER = new Map();
function amber(mat) {
  let m = AMBER.get(mat);
  if (!m) {
    m = mat.clone();
    m.color.set(0xffb060);
    if (m.emissive) m.emissive.set(0xff7a20);
    AMBER.set(mat, m);
  }
  return m;
}
function crystals(w, cnt, hot) {
  w.scatter(cnt, 10, (x, z, y) => {
    const h = rnd(2.2, 4.8) * G;
    const g = buildCrystal(h);
    g.rotation.y = rnd(0, 6.28);
    if (hot)
      g.traverse((o) => {
        if (o.isMesh && o.material && o.material.emissive && o.material.emissive.getHex() !== 0)
          o.material = amber(o.material);
      });
    w.addSmall(g, x, y, z, { r: h * 0.3, h }, 'crystal', 300 * h, hot ? 0xffa050 : 0x7fe0ff);
  });
}
function mineProps(w, n) {
  crystals(w, scaleN(w, 8, 12, n), n >= 2);
  lamps(w, scaleN(w, 5, 8, n), 0xffc070); // 礦燈
  rocks(w, scaleN(w, 3, 5, n), 0x4e4440); // 崩落的岩塊
}
// 蒸氣口（Lattice-9）：地面的短管＋發光的口
const VENT = {};
function ventMesh() {
  if (!VENT.m) {
    VENT.m = new THREE.MeshStandardMaterial({ color: 0x3a3e44, roughness: 0.7, metalness: 0.5 });
    VENT.g = new THREE.MeshStandardMaterial({ color: 0xffd0a0, emissive: 0xff7a30, emissiveIntensity: 1.4 });
  }
  const g = new THREE.Group();
  const a = new THREE.Mesh(new THREE.CylinderGeometry(1.1 * G, 1.3 * G, 0.9 * G, 10), VENT.m);
  a.position.y = 0.45 * G;
  const b = new THREE.Mesh(new THREE.CylinderGeometry(0.75 * G, 0.75 * G, 0.06 * G, 10), VENT.g);
  b.position.y = 0.92 * G;
  g.add(a, b);
  return g;
}
function conduitProps(w, n) {
  pipes(w, scaleN(w, 4, 7, n));
  lamps(w, scaleN(w, 5, 8, n), 0xff3a2a); // 紅色的警示燈
  w.addDecor(scaleN(w, 6, 10, n), ventMesh);
}
function labProps(w, n) {
  w.scatter(
    scaleN(w, 12, 18, n),
    4,
    (x, z, y) => {
      const g = buildToxicDrum();
      g.rotation.set(rnd(-0.3, 0.3), rnd(0, 6), rnd(-0.3, 0.3));
      w.addSmall(g, x, y - 0.2, z, { r: 0.5, h: 1.2 }, 'drum', 300, 0x8a9a2a);
    },
    false,
  );
  // 收容槽（小型的儲存槽）
  w.scatter(scaleN(w, 2, 4, n), 14, (x, z, y) => {
    const r = rnd(2.5, 4),
      h = rnd(6, 9);
    w.addSmall(buildStorageTank(r, h), x, y - 0.2, z, { r, h });
  });
  lamps(w, scaleN(w, 4, 7, n), n >= 2 ? 0xff3a2a : 0x9dffb0);
}
function underProps(w, n) {
  rocks(w, scaleN(w, 4, 7, n), 0x3f5650); // 長滿藤壺的礁石
  w.scatter(scaleN(w, 6, 10, n), 6, (x, z, y) => {
    const b = buildBollard();
    b.position.set(x, y, z);
    b.rotation.y = rnd(0, 6.28);
    w.addDecorMesh(b);
  });
  lamps(w, scaleN(w, 4, 7, n), 0x7ff0e0);
}
function fuelProps(w, n) {
  w.scatter(scaleN(w, 2, 4, n), 16, (x, z, y) => {
    const r = rnd(3.5, 6),
      h = rnd(7, 11);
    w.addSmall(buildStorageTank(r, h), x, y - 0.2, z, { r, h });
  });
  pipes(w, scaleN(w, 3, 5, n));
  lamps(w, scaleN(w, 4, 7, n), 0xffa040);
}
