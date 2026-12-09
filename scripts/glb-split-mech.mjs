// 整台、單一網格的機甲 GLB（Tripo 這類產生器的輸出：一個外殼、顏色在貼圖上、沒有分部位）→ 機甲的區塊 GLB＋關節設定，
// 給 scripts/glb-to-proc.mjs 重建成程式模型（docs/glb-to-proc.md 的「整台單一網格的 GLB」）。
//   node scripts/glb-split-mech.mjs <設定檔 cfg.mjs> [--label=<標色的 GLB>] [--path=x,y,z:x,y,z] [--comps=20] [--only=<區塊,…>]
//     [--side=L]（除錯的輸出看左半邊的鏡像）[--slots=<色槽上色的 GLB>]
// 做法（只做右半邊 x<0，左右對稱由鏡像產生）：
//   1. 以設定檔的切面（CUTS）把跨過切面的三角形切開；不跨過切面相連的三角形是一個連通塊，
//      種子點（SEEDS）所在的連通塊得到標籤，其他的小碎塊照 fallback(重心) 決定。
//   2. 每個區塊：中央的（頭、核心、襠部）先鏡射成整塊；切口（邊界的迴圈）補面（色槽 joint）；減面到目標三角形數；
//      中央的在 x＝0 再切一次、只留右半邊並鏡射（完全對稱）。
//   3. 色槽：原本的三角形在貼圖上取色 → 橘色＝acc、亮的＝main、暗的＝joint；減面後的三角形取最近的原三角形的色槽、再和相鄰的投票。
//   4. 換到區塊自己的座標（原點＝旋轉中心、公尺）、輸出 <OUT>/<區塊>.glb（材質名稱＝色槽）與 joints.json（連接點，glTF 座標）。
// --label：只做第 1 步，輸出每個標籤一個顏色的 GLB（調切面時看）；--path：兩個點之間沿表面的最短路徑（找還黏在一起的地方）。
/* global process, console, Buffer */
import fs from 'fs';
import path from 'path';
import { pathToFileURL } from 'url';

const ROOT = process.cwd();
const argv = process.argv.slice(2);
const cfgPath = path.resolve(argv.find((a) => !a.startsWith('--')));
const ARG = {};
for (const a of argv) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (m) ARG[m[1]] = m[2] === undefined ? true : m[2];
}
const cfg = await import(pathToFileURL(cfgPath).href);
const DIR = path.dirname(cfgPath);
const THREE = await import(pathToFileURL(path.join(ROOT, 'node_modules/three/build/three.module.js')).href);
const { MeshoptSimplifier } = await import(
  pathToFileURL(path.join(ROOT, 'node_modules/meshoptimizer/meshopt_simplifier.js')).href
);
await MeshoptSimplifier.ready;
const sharp = (await import('sharp')).default;

const SL = ['main', 'sub', 'joint', 'acc'];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cen = (t) => [
  (t[0][0] + t[1][0] + t[2][0]) / 3,
  (t[0][1] + t[1][1] + t[2][1]) / 3,
  (t[0][2] + t[1][2] + t[2][2]) / 3,
];
const triN = (t) => cross(sub(t[1], t[0]), sub(t[2], t[0]));
const area = (t) => 0.5 * Math.hypot(...triN(t));

// ---------- 讀 GLB（單一網格）----------
const buf = fs.readFileSync(path.resolve(DIR, cfg.SRC));
const jl = buf.readUInt32LE(12);
const J = JSON.parse(buf.slice(20, 20 + jl).toString());
const bin = buf.slice(20 + jl + 8);
function acc(i) {
  const a = J.accessors[i],
    v = J.bufferViews[a.bufferView];
  const off = (v.byteOffset || 0) + (a.byteOffset || 0);
  const n = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 }[a.type];
  const T = { 5126: Float32Array, 5123: Uint16Array, 5125: Uint32Array }[a.componentType];
  const st = v.byteStride || T.BYTES_PER_ELEMENT * n;
  const dv = new DataView(bin.buffer, bin.byteOffset + off);
  const o = new T(a.count * n);
  for (let k = 0; k < a.count; k++)
    for (let c = 0; c < n; c++) {
      const p = k * st + c * T.BYTES_PER_ELEMENT;
      o[k * n + c] =
        T === Float32Array
          ? dv.getFloat32(p, true)
          : T === Uint16Array
            ? dv.getUint16(p, true)
            : dv.getUint32(p, true);
    }
  return o;
}
const prim = J.meshes[0].primitives[0];
const FRONT_X = cfg.FRONT === '+x';
const FRONT_NX = cfg.FRONT === '-x';
const X0 = cfg.X0 || 0; // 左右對稱面的 x（來源沒有置中時：手上拿著武器的整台，外框的中心不是身體的中心）
// 三角形：三個頂點，每個 [x, y, z, u, v]
let T = [];
{
  const P = acc(prim.attributes.POSITION),
    I = acc(prim.indices),
    UV = acc(prim.attributes.TEXCOORD_0);
  for (let t = 0; t < I.length; t += 3)
    T.push(
      [0, 1, 2].map((k) => {
        const i = I[t + k];
        // cfg.FRONT＝'+x'：來源的正面朝 +X（繞 Y 轉 90° 成 +Z）；'-x'：正面朝 −X（反方向轉 90°）
        const q = FRONT_X
          ? [-P[i * 3 + 2], P[i * 3 + 1], P[i * 3]]
          : FRONT_NX
            ? [P[i * 3 + 2], P[i * 3 + 1], -P[i * 3]]
            : [P[i * 3], P[i * 3 + 1], P[i * 3 + 2]];
        return [q[0] - X0, q[1], q[2], UV[i * 2], UV[i * 2 + 1]];
      }),
    );
}

// ---------- 色槽：每個原三角形在貼圖上取色 ----------
const tex = await (async () => {
  const t = J.textures[J.materials[prim.material].pbrMetallicRoughness.baseColorTexture.index];
  const src = t.source !== undefined ? t.source : t.extensions.EXT_texture_webp.source;
  const bv = J.bufferViews[J.images[src].bufferView];
  const { data, info } = await sharp(bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength))
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  return { data, w: info.width, h: info.height };
})();
const LUM = cfg.LUM || 0.19; // 亮度在這以上＝main，以下＝joint
function slotOfTri(t) {
  const c = [0, 0, 0];
  const W = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.6, 0.2, 0.2],
    [0.2, 0.6, 0.2],
    [0.2, 0.2, 0.6],
  ];
  for (const w of W) {
    const u = t[0][3] * w[0] + t[1][3] * w[1] + t[2][3] * w[2],
      v = t[0][4] * w[0] + t[1][4] * w[1] + t[2][4] * w[2];
    const x = Math.min(tex.w - 1, Math.max(0, Math.floor((u - Math.floor(u)) * tex.w))),
      y = Math.min(tex.h - 1, Math.max(0, Math.floor((v - Math.floor(v)) * tex.h)));
    for (let q = 0; q < 3; q++) c[q] += tex.data[(y * tex.w + x) * 3 + q] / W.length;
  }
  if (cfg.slotOf) return cfg.slotOf(c, cen(t)); // 設定檔自己分（顏色 0～255、重心）→ 0 main／1 sub／2 joint／3 acc
  const mx = Math.max(...c),
    mn = Math.min(...c);
  if (mx && (mx - mn) / mx > 0.4 && c[0] > c[2] * 1.5 && c[0] > 70) return 3; // 橘色
  return (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255 >= LUM ? 0 : 2;
}

// ---------- 第 1 步：切開、連通塊、標籤 ----------
const E = 1e-7;
const lerp = (p, q, f) => p.map((v, i) => v + (q[i] - v) * f);
// 以平面 n·p＝d 切開 tris（where(重心) 為真的才切）；回傳新的陣列
function splitTris(tris, n, d, where) {
  const out = [];
  for (const t of tris) {
    const c = cen(t);
    if (where && !where(c[0], c[1], c[2])) {
      out.push(t);
      continue;
    }
    const s = t.map((p) => n[0] * p[0] + n[1] * p[1] + n[2] * p[2] - d);
    if (s.every((v) => v >= -E) || s.every((v) => v <= E)) {
      out.push(t);
      continue;
    }
    for (let k = 0; k < 3; k++) {
      const a = s[k],
        b = s[(k + 1) % 3],
        c2 = s[(k + 2) % 3];
      if ((a > E && b <= E && c2 <= E) || (a < -E && b >= -E && c2 >= -E)) {
        const pa = t[k],
          pb = t[(k + 1) % 3],
          pc = t[(k + 2) % 3];
        const ab = Math.abs(b) <= E ? pb : lerp(pa, pb, a / (a - b)),
          ac = Math.abs(c2) <= E ? pc : lerp(pa, pc, a / (a - c2));
        const add = (x) => {
          x.s = t.s;
          out.push(x);
        };
        add([pa, ab, ac]);
        if (Math.abs(b) > E && Math.abs(c2) > E) {
          add([ab, pb, pc]);
          add([ab, pc, ac]);
        } else if (Math.abs(b) > E) add([ab, pb, ac]);
        else if (Math.abs(c2) > E) add([ab, pc, ac]);
        break;
      }
    }
  }
  return out;
}
for (const t of T) t.s = slotOfTri(t);
const key = (p) => Math.round(p[0] * 2e5) + ',' + Math.round(p[1] * 2e5) + ',' + Math.round(p[2] * 2e5);
function weldTris(tris) {
  const vid = new Map(),
    VP = [];
  const TI = tris.map((t) =>
    t.map((p) => {
      const k = key(p);
      let i = vid.get(k);
      if (i === undefined) {
        i = VP.length;
        vid.set(k, i);
        VP.push(p);
      }
      return i;
    }),
  );
  return { VP, TI };
}
// 色槽的平滑（設定檔的 SLOT_SMOOTH＝{ r 半徑, rounds 輪數, keep 不被蓋掉的色槽 }）：貼圖很糊、有烘進去的陰影與迷彩花紋時，
// 每個三角形和半徑內、法線方向相近的三角形依面積投票，去掉零碎的雜色，只留大塊的分色
function smoothSlots(T, o) {
  const r = o.r || 0.018,
    keep = o.keep || [3];
  const C = T.map(cen),
    A = T.map(area),
    N = T.map((t) => {
      const n = triN(t),
        l = Math.hypot(...n) || 1;
      return n.map((v) => v / l);
    });
  const grid = new Map();
  const gk = (x, y, z) => x + ',' + y + ',' + z;
  C.forEach((c, i) => {
    const k = gk(Math.floor(c[0] / r), Math.floor(c[1] / r), Math.floor(c[2] / r));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  const nb = C.map((c, i) => {
    const g = c.map((v) => Math.floor(v / r)),
      l = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (let dz = -1; dz <= 1; dz++)
          for (const j of grid.get(gk(g[0] + dx, g[1] + dy, g[2] + dz)) || [])
            if (
              j !== i &&
              (C[j][0] - c[0]) ** 2 + (C[j][1] - c[1]) ** 2 + (C[j][2] - c[2]) ** 2 < r * r &&
              dot(N[i], N[j]) > (o.dot ?? 0.3)
            )
              l.push(j);
    return l;
  });
  for (let round = 0; round < (o.rounds || 3); round++) {
    const ns = T.map((t, i) => {
      if (keep.includes(t.s)) return t.s;
      const vote = [0, 0, 0, 0];
      vote[t.s] += A[i];
      for (const j of nb[i]) vote[T[j].s] += A[j];
      for (const k of keep) vote[k] = 0; // 不被蓋掉的色槽也不往外擴
      return vote.indexOf(Math.max(...vote));
    });
    T.forEach((t, i) => (t.s = ns[i]));
  }
}
// 來源左右鏡射（三角形的方向也反過來）：區塊的 side: 'L' ＝從左半邊取（右半邊拿著武器、黏在一起的時候）
const mirrorSrc = (t) => {
  const m = [t[0], t[2], t[1]].map((p) => [-p[0], p[1], p[2], p[3], p[4]]);
  m.s = t.s;
  return m;
};
// 去掉被遮住的面 → 只留 x<0 → 切開 → 連通塊 → 標籤；回傳這一側的三角形 T、標籤 L 與除錯用的資料
function stage1(T, tag) {
  // 完全被遮住的面（外殼裡面的夾層、零件互相埋進去的部分）拿掉：它們看不到、卻會佔掉減面的額度，
  // 減面之後還會從外殼穿出來。從三角形上的 4 個點各射 9 條射線（法線＋繞一圈斜 55°），全部被擋住才算被遮住。
  if (cfg.HIDDEN !== false) {
    const G = 1 / 44; // 格子的邊長
    const mn = [1e9, 1e9, 1e9],
      mx = [-1e9, -1e9, -1e9];
    for (const t of T)
      for (const p of t)
        for (let k = 0; k < 3; k++) ((mn[k] = Math.min(mn[k], p[k])), (mx[k] = Math.max(mx[k], p[k])));
    const dim = [0, 1, 2].map((k) => Math.ceil((mx[k] - mn[k]) / G) + 1);
    const cells = new Map();
    const ck = (x, y, z) => (x * dim[1] + y) * dim[2] + z;
    T.forEach((t, i) => {
      const lo = [0, 1, 2].map((k) => Math.floor((Math.min(t[0][k], t[1][k], t[2][k]) - mn[k]) / G)),
        hi = [0, 1, 2].map((k) => Math.floor((Math.max(t[0][k], t[1][k], t[2][k]) - mn[k]) / G));
      for (let x = lo[0]; x <= hi[0]; x++)
        for (let y = lo[1]; y <= hi[1]; y++)
          for (let z = lo[2]; z <= hi[2]; z++) {
            const k = ck(x, y, z);
            if (!cells.has(k)) cells.set(k, []);
            cells.get(k).push(i);
          }
    });
    const E1 = T.map((t) => sub(t[1], t[0])),
      E2 = T.map((t) => sub(t[2], t[0]));
    // 射線 o＋t·d 有沒有打到東西（略過 self）
    const blocked = (o, d, self) => {
      const c = [0, 1, 2].map((k) => Math.floor((o[k] - mn[k]) / G));
      const st = d.map((v) => (v > 0 ? 1 : -1));
      const tD = d.map((v) => (v ? Math.abs(G / v) : 1e9));
      const tM = [0, 1, 2].map((k) => (d[k] ? (mn[k] + (c[k] + (d[k] > 0 ? 1 : 0)) * G - o[k]) / d[k] : 1e9));
      for (;;) {
        if (c[0] < 0 || c[1] < 0 || c[2] < 0 || c[0] >= dim[0] || c[1] >= dim[1] || c[2] >= dim[2])
          return false;
        const l = cells.get(ck(c[0], c[1], c[2]));
        if (l)
          for (const i of l) {
            if (i === self) continue;
            const e1 = E1[i],
              e2 = E2[i];
            const pv = cross(d, e2),
              det = dot(e1, pv);
            if (Math.abs(det) < 1e-14) continue;
            const tv = sub(o, T[i][0]),
              u = dot(tv, pv) / det;
            if (u < -1e-6 || u > 1 + 1e-6) continue;
            const qv = cross(tv, e1),
              v = dot(d, qv) / det;
            if (v < -1e-6 || u + v > 1 + 1e-6) continue;
            if (dot(e2, qv) / det > 1e-5) return true;
          }
        const a = tM[0] < tM[1] ? (tM[0] < tM[2] ? 0 : 2) : tM[1] < tM[2] ? 1 : 2;
        c[a] += st[a];
        tM[a] += tD[a];
      }
    };
    const SAMP = [
      [1 / 3, 1 / 3, 1 / 3],
      [0.7, 0.15, 0.15],
      [0.15, 0.7, 0.15],
      [0.15, 0.15, 0.7],
    ];
    const sn = Math.sin((55 * Math.PI) / 180),
      cs = Math.cos((55 * Math.PI) / 180);
    let nh = 0;
    T.forEach((t, i) => {
      if (Math.min(t[0][0], t[1][0], t[2][0]) > 0.002) return; // 左半邊反正不要
      const n0 = triN(t),
        nl = Math.hypot(...n0);
      if (nl < 1e-12) return;
      const n = n0.map((v) => v / nl);
      const u0 = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
      const u = cross(n, u0),
        ul = Math.hypot(...u);
      for (let k = 0; k < 3; k++) u[k] /= ul;
      const v = cross(n, u);
      const dirs = [n];
      for (let a = 0; a < 8; a++) {
        const ca = Math.cos((a * Math.PI) / 4),
          sa = Math.sin((a * Math.PI) / 4);
        dirs.push([0, 1, 2].map((k) => n[k] * cs + (u[k] * ca + v[k] * sa) * sn));
      }
      for (const w of SAMP) {
        const o = [0, 1, 2].map((k) => t[0][k] * w[0] + t[1][k] * w[1] + t[2][k] * w[2] + n[k] * 2e-4);
        for (const d of dirs) if (!blocked(o, d, i)) return;
      }
      t.hid = true;
      nh++;
    });
    console.log(`完全被遮住的三角形 ${nh}（拿掉）`);
    T = T.filter((t) => !t.hid);
  }
  T = splitTris(T, [1, 0, 0], 0).filter((t) => cen(t)[0] < 0); // 只留右半邊
  if (cfg.SLOT_SMOOTH) smoothSlots(T, cfg.SLOT_SMOOTH);
  for (const c of cfg.CUTS) T = splitTris(T, c.n, c.d, c.where);
  const C = T.map(cen);
  const { VP, TI } = weldTris(T);
  const onCut = cfg.CUTS.map((c) =>
    VP.map((p) => Math.abs(c.n[0] * p[0] + c.n[1] * p[1] + c.n[2] * p[2] - c.d) < 2e-6),
  );
  const sideOf = (c, i) => c.n[0] * C[i][0] + c.n[1] * C[i][1] + c.n[2] * C[i][2] - c.d;
  const em = new Map();
  TI.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      const kk = a < b ? a + '_' + b : b + '_' + a;
      let l = em.get(kk);
      if (!l) em.set(kk, (l = []));
      l.push(ti);
    }
  });
  const par = new Uint32Array(T.length);
  for (let i = 0; i < par.length; i++) par[i] = i;
  const find = (x) => {
    while (par[x] !== x) {
      par[x] = par[par[x]];
      x = par[x];
    }
    return x;
  };
  const adj = T.map(() => []);
  const link = (a, b) => {
    par[find(a)] = find(b);
    adj[a].push(b);
    adj[b].push(a);
  };
  for (const [kk, l] of em) {
    if (l.length < 2) continue;
    const [a, b] = kk.split('_').map(Number);
    // 這條邊在哪些切面上（而且在那個切面的範圍裡）
    const cuts = [];
    for (let ci = 0; ci < cfg.CUTS.length; ci++) {
      if (!onCut[ci][a] || !onCut[ci][b]) continue;
      const c = cfg.CUTS[ci],
        m = [(VP[a][0] + VP[b][0]) / 2, (VP[a][1] + VP[b][1]) / 2, (VP[a][2] + VP[b][2]) / 2];
      if (!c.where || c.where(m[0], m[1], m[2])) cuts.push(c);
    }
    if (!cuts.length) for (let i = 1; i < l.length; i++) link(l[i], l[0]);
    else
      for (let i = 0; i < l.length; i++)
        for (let j = i + 1; j < l.length; j++)
          if (cuts.every((c) => sideOf(c, l[i]) * sideOf(c, l[j]) > 0)) link(l[i], l[j]); // 同一側的還是相連
  }
  const comp = T.map((_, i) => find(i));
  const CS = new Map();
  T.forEach((t, i) => {
    let s = CS.get(comp[i]);
    if (!s)
      CS.set(comp[i], (s = { n: 0, a: 0, c: [0, 0, 0], min: [9, 9, 9], max: [-9, -9, -9], label: null }));
    const ar = area(t);
    s.n++;
    s.a += ar;
    for (let k = 0; k < 3; k++) {
      s.c[k] += C[i][k] * ar;
      for (const p of t) {
        s.min[k] = Math.min(s.min[k], p[k]);
        s.max[k] = Math.max(s.max[k], p[k]);
      }
    }
  });
  for (const s of CS.values()) s.c = s.c.map((v) => v / (s.a || 1));
  const nearTri = (sp) => {
    let b = -1,
      bd = 1e9;
    for (let i = 0; i < T.length; i++) {
      const d = (C[i][0] - sp[0]) ** 2 + (C[i][1] - sp[1]) ** 2 + (C[i][2] - sp[2]) ** 2;
      if (d < bd) {
        bd = d;
        b = i;
      }
    }
    return b;
  };
  for (const [name, pts] of Object.entries(cfg.SEEDS))
    for (const sp of pts) {
      const s = CS.get(comp[nearTri(sp)]);
      if (s.label && s.label !== name)
        console.log('！種子衝突（' + tag + '）：', name, sp, '所在的連通塊已經是', s.label);
      s.label = name;
    }
  for (const s of CS.values()) if (!s.label) s.label = cfg.fallback(s.c[0], s.c[1], s.c[2], s) || 'none';
  const L = T.map((_, i) => CS.get(comp[i]).label);
  {
    const cnt = {};
    L.forEach((n) => (cnt[n] = (cnt[n] || 0) + 1));
    console.log(tag + '三角形', T.length, JSON.stringify(cnt));
  }
  return { T, L, C, CS, comp, adj, nearTri };
}
const needL = ARG.side === 'L' || Object.values(cfg.PIECES).some((d) => d.side === 'L' || d.whole);
const SIDES = { R: stage1(T, '右半邊') };
if (needL) SIDES.L = stage1(T.map(mirrorSrc), '左半邊（鏡像）');
{
  const { T, C, CS, adj, nearTri } = SIDES[ARG.side === 'L' ? 'L' : 'R']; // 除錯的輸出看哪一側：--side=L
  if (ARG.comps) {
    const f = (a) => a.map((x) => x.toFixed(3)).join(',');
    for (const s of [...CS.values()].sort((a, b) => b.a - a.a).slice(0, +ARG.comps || 20))
      console.log(s.label.padEnd(7), String(s.n).padStart(6), s.a.toFixed(4), f(s.min), '→', f(s.max));
  }
  if (ARG.path) {
    const [p0, p1] = ARG.path.split(':').map((q) => q.split(',').map(Number));
    const a = nearTri(p0),
      b = nearTri(p1);
    const prev = new Int32Array(T.length).fill(-1);
    prev[a] = a;
    let q = [a];
    while (q.length && prev[b] < 0) {
      const nq = [];
      for (const u of q)
        for (const v of adj[u])
          if (prev[v] < 0) {
            prev[v] = u;
            nq.push(v);
          }
      q = nq;
    }
    if (prev[b] < 0) console.log('兩個點不相連');
    else {
      const pth = [];
      for (let u = b; u !== a; u = prev[u]) pth.push(u);
      pth.reverse();
      console.log('相連，路徑上的三角形', pth.length);
      for (let i = 0; i < pth.length; i += Math.max(1, Math.floor(pth.length / 40)))
        console.log(C[pth[i]].map((v) => v.toFixed(3)).join(', '));
    }
  }
}

// ---------- 寫 GLB：groups＝[{ name, pos:[x,y,z…], color }] ----------
function writeGlb(file, groups, nodeName) {
  const bufs = [],
    views = [],
    accs = [],
    prims = [],
    mats = [];
  let off = 0;
  for (const g of groups) {
    if (!g.pos.length) continue;
    const arr = new Float32Array(g.pos);
    const mn = [1e9, 1e9, 1e9],
      mx = [-1e9, -1e9, -1e9];
    for (let i = 0; i < arr.length; i += 3)
      for (let c = 0; c < 3; c++) {
        mn[c] = Math.min(mn[c], arr[i + c]);
        mx[c] = Math.max(mx[c], arr[i + c]);
      }
    const b = Buffer.from(arr.buffer);
    views.push({ buffer: 0, byteOffset: off, byteLength: b.length, target: 34962 });
    bufs.push(b);
    off += b.length;
    accs.push({
      bufferView: views.length - 1,
      componentType: 5126,
      count: arr.length / 3,
      type: 'VEC3',
      min: mn,
      max: mx,
    });
    mats.push({
      name: g.name,
      pbrMetallicRoughness: { baseColorFactor: [...g.color, 1], metallicFactor: 0.2, roughnessFactor: 0.7 },
    });
    prims.push({ attributes: { POSITION: accs.length - 1 }, material: mats.length - 1 });
  }
  const json = {
    asset: { version: '2.0', generator: 'mech-cordon glb-split-mech' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: nodeName, mesh: 0 }],
    meshes: [{ name: nodeName, primitives: prims }],
    materials: mats,
    accessors: accs,
    bufferViews: views,
    buffers: [{ byteLength: off }],
  };
  let js = Buffer.from(JSON.stringify(json));
  if (js.length % 4) js = Buffer.concat([js, Buffer.alloc(4 - (js.length % 4), 0x20)]);
  const bn = Buffer.concat(bufs);
  const head = Buffer.alloc(12);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(12 + 8 + js.length + 8 + bn.length, 8);
  const h1 = Buffer.alloc(8);
  h1.writeUInt32LE(js.length, 0);
  h1.writeUInt32LE(0x4e4f534a, 4);
  const h2 = Buffer.alloc(8);
  h2.writeUInt32LE(bn.length, 0);
  h2.writeUInt32LE(0x004e4942, 4);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, h1, js, h2, bn]));
}
const LABEL_COL = {
  head: [0.95, 0.8, 0.2],
  core: [0.3, 0.55, 0.95],
  pelvis: [0.6, 0.35, 0.85],
  upper: [0.95, 0.35, 0.3],
  fore: [0.3, 0.8, 0.4],
  hand: [0.9, 0.5, 0.85],
  thigh: [0.2, 0.75, 0.75],
  shin: [0.95, 0.6, 0.25],
  meta: [0.55, 0.3, 0.15],
  body: [0.6, 0.35, 0.85],
  f_thigh: [0.2, 0.75, 0.75],
  f_shin: [0.95, 0.6, 0.25],
  f_foot: [0.6, 0.6, 0.2],
  b_thigh: [0.1, 0.5, 0.9],
  b_shin: [0.9, 0.4, 0.5],
  b_foot: [0.4, 0.7, 0.3],
  m_thigh: [0.75, 0.9, 0.2],
  c_thigh: [0.3, 0.3, 0.9],
  c_shin: [0.9, 0.3, 0.6],
  c_foot: [0.2, 0.2, 0.2],
  m_shin: [0.5, 0.2, 0.8],
  m_foot: [0.2, 0.45, 0.2],
  foot: [0.6, 0.6, 0.2],
  none: [0.35, 0.35, 0.35],
};
if (ARG.label) {
  const { T, L } = SIDES[ARG.side === 'L' ? 'L' : 'R'];
  const only = ARG.only ? String(ARG.only).split(',') : null;
  writeGlb(
    path.resolve(ARG.label),
    [...new Set(L)]
      .filter((n) => !only || only.includes(n))
      .map((n) => {
        const pos = [];
        T.forEach((t, i) => {
          if (L[i] === n) for (const p of t) pos.push(p[0], p[1], p[2]);
        });
        return { name: n, pos, color: LABEL_COL[n] || [1, 0, 1] };
      }),
    'labels',
  );
  console.log('標色的 GLB：' + ARG.label);
}
if (ARG.slots) {
  const { T } = SIDES[ARG.side === 'L' ? 'L' : 'R'];
  writeGlb(
    path.resolve(ARG.slots),
    SL.map((n, si) => {
      const pos = [];
      for (const t of T) if (t.s === si) for (const p of t) pos.push(p[0], p[1], p[2]);
      return {
        name: n,
        pos,
        color: cfg.SLOT_COL
          ? cfg.SLOT_COL[si]
          : [
              [0.62, 0.64, 0.7],
              [0.35, 0.42, 0.55],
              [0.12, 0.12, 0.14],
              [0.9, 0.5, 0.1],
            ][si],
      };
    }),
    'slots',
  );
  console.log('色槽上色的 GLB：' + ARG.slots);
}
if (ARG.label || ARG.path || ARG.slots) process.exit(0);

// ---------- 第 2、3 步：每個區塊補面、減面、色槽 ----------
const mirrorTri = (t) => {
  const m = [t[0], t[2], t[1]].map((p) => [-p[0], p[1], p[2]]);
  m.s = t.s;
  return m;
};
// 邊界的迴圈補面（色槽 joint）：邊界邊＝只有一個三角形用到的邊；照三角形的方向走成迴圈，投影到最合適的平面三角化
function capLoops(tris) {
  const { VP: V, TI: I } = weldTris(tris);
  const cnt = new Map();
  for (const t of I)
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      if (a === b) continue;
      const kk = a < b ? a + '_' + b : b + '_' + a;
      cnt.set(kk, (cnt.get(kk) || 0) + 1);
    }
  const next = new Map(); // a → [b…]（邊界邊照三角形的方向 a→b）
  for (const t of I)
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      if (a === b) continue;
      if (cnt.get(a < b ? a + '_' + b : b + '_' + a) === 1) {
        if (!next.has(a)) next.set(a, []);
        next.get(a).push(b);
      }
    }
  const caps = [];
  let nLoop = 0;
  for (const start of [...next.keys()]) {
    while (next.get(start) && next.get(start).length) {
      const loop = [start];
      let cur = next.get(start).pop();
      let ok = false;
      for (let guard = 0; guard < 200000; guard++) {
        if (cur === start) {
          ok = true;
          break;
        }
        loop.push(cur);
        const l = next.get(cur);
        if (!l || !l.length) break;
        cur = l.pop();
      }
      if (!ok || loop.length < 3) continue;
      // 迴圈照三角形的方向；補的面要反過來（共用的邊方向相反）
      const pts = loop.reverse().map((i) => V[i]);
      const N = [0, 0, 0];
      for (let i = 0; i < pts.length; i++) {
        const p = pts[i],
          q = pts[(i + 1) % pts.length];
        N[0] += (p[1] - q[1]) * (p[2] + q[2]);
        N[1] += (p[2] - q[2]) * (p[0] + q[0]);
        N[2] += (p[0] - q[0]) * (p[1] + q[1]);
      }
      const nl = Math.hypot(...N);
      if (nl < 1e-9) continue;
      const n = N.map((v) => v / nl);
      const u0 = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
      const u = cross(n, u0),
        ul = Math.hypot(...u);
      for (let k = 0; k < 3; k++) u[k] /= ul;
      const v = cross(n, u);
      const c2 = pts.map((p) => new THREE.Vector2(dot(p, u), dot(p, v)));
      let faces = [];
      try {
        faces = THREE.ShapeUtils.triangulateShape(c2, []);
      } catch {
        faces = [];
      }
      nLoop++;
      for (const f of faces) {
        let t = [pts[f[0]], pts[f[1]], pts[f[2]]].map((p) => [p[0], p[1], p[2], 0, 0]);
        if (dot(triN(t), n) < 0) t = [t[0], t[2], t[1]];
        t.s = 2;
        caps.push(t);
      }
    }
  }
  return { caps, nLoop };
}
// 減面（meshoptimizer，只看位置）；回傳三角形 [p0,p1,p2]
function simplify(tris, target) {
  const { VP: V, TI: I } = weldTris(tris);
  const pos = new Float32Array(V.length * 3);
  V.forEach((p, i) => pos.set([p[0], p[1], p[2]], i * 3));
  const idx = new Uint32Array(I.length * 3);
  I.forEach((t, i) => idx.set(t, i * 3));
  // 來源本來就比目標少（低面數的來源）時不減面
  const [out] =
    idx.length <= target * 3
      ? [idx]
      : MeshoptSimplifier.simplify(idx, pos, 3, target * 3, cfg.SIMPLIFY_ERR || 0.05, ['Prune']);
  const res = [];
  for (let i = 0; i < out.length; i += 3) {
    const t = [0, 1, 2].map((k) => [pos[out[i + k] * 3], pos[out[i + k] * 3 + 1], pos[out[i + k] * 3 + 2]]);
    if (area(t) > 1e-10) res.push(t);
  }
  return res;
}
// 色槽轉移：src＝原三角形（有 .s），dst＝減面後的；每個 dst 三角形取幾個點、找最近（法線方向相近的優先）的原三角形投票
function transferSlots(src, dst) {
  const CELL = 0.012;
  const grid = new Map();
  const sc = src.map(cen),
    sn = src.map((t) => {
      const n = triN(t),
        l = Math.hypot(...n) || 1;
      return n.map((v) => v / l);
    });
  const gk = (x, y, z) => x + ',' + y + ',' + z;
  sc.forEach((c, i) => {
    const k = gk(Math.floor(c[0] / CELL), Math.floor(c[1] / CELL), Math.floor(c[2] / CELL));
    if (!grid.has(k)) grid.set(k, []);
    grid.get(k).push(i);
  });
  const W = [
    [1 / 3, 1 / 3, 1 / 3],
    [0.6, 0.2, 0.2],
    [0.2, 0.6, 0.2],
    [0.2, 0.2, 0.6],
    [0.45, 0.45, 0.1],
    [0.45, 0.1, 0.45],
    [0.1, 0.45, 0.45],
  ];
  for (const t of dst) {
    const n0 = triN(t),
      nl = Math.hypot(...n0) || 1;
    const n = n0.map((v) => v / nl);
    const vote = [0, 0, 0, 0];
    for (const w of W) {
      const p = [0, 1, 2].map((k) => t[0][k] * w[0] + t[1][k] * w[1] + t[2][k] * w[2]);
      const g = p.map((v) => Math.floor(v / CELL));
      let best = -1,
        bd = 1e9;
      for (let r = 1; r <= 4 && best < 0; r++)
        for (let dx = -r; dx <= r; dx++)
          for (let dy = -r; dy <= r; dy++)
            for (let dz = -r; dz <= r; dz++) {
              const l = grid.get(gk(g[0] + dx, g[1] + dy, g[2] + dz));
              if (!l) continue;
              for (const i of l) {
                let d = Math.hypot(sc[i][0] - p[0], sc[i][1] - p[1], sc[i][2] - p[2]);
                if (dot(sn[i], n) < 0.3) d += 0.02; // 法線差很多的（背面、補的面）排後面
                if (d < bd) {
                  bd = d;
                  best = i;
                }
              }
            }
      if (best >= 0) vote[src[best].s]++;
    }
    t.s = vote.indexOf(Math.max(...vote));
  }
  // 去雜色：和幾乎同平面的相鄰三角形（共用邊）依面積投票
  const { TI: I } = weldTris(dst);
  const edge = new Map();
  I.forEach((t, ti) => {
    for (let k = 0; k < 3; k++) {
      const a = t[k],
        b = t[(k + 1) % 3];
      const kk = a < b ? a + '_' + b : b + '_' + a;
      if (!edge.has(kk)) edge.set(kk, []);
      edge.get(kk).push(ti);
    }
  });
  const nb = dst.map(() => []);
  for (const l of edge.values())
    if (l.length === 2) {
      nb[l[0]].push(l[1]);
      nb[l[1]].push(l[0]);
    }
  const dn = dst.map((t) => {
      const n = triN(t),
        l = Math.hypot(...n) || 1;
      return n.map((v) => v / l);
    }),
    da = dst.map(area);
  for (let round = 0; round < 3; round++) {
    const ns = dst.map((t, i) => {
      const vote = [0, 0, 0, 0];
      vote[t.s] += da[i] * 0.9;
      for (const j of nb[i]) if (dot(dn[i], dn[j]) > 0.94) vote[dst[j].s] += da[j];
      return vote.indexOf(Math.max(...vote));
    });
    dst.forEach((t, i) => (t.s = ns[i]));
  }
}

const S = cfg.SCALE,
  JT = cfg.JOINTS;
const rotX = (p, a) => [
  p[0],
  p[1] * Math.cos(a) - p[2] * Math.sin(a),
  p[1] * Math.sin(a) + p[2] * Math.cos(a),
];
// 區塊的旋轉（只繞 X 軸：把「原點 → pitchTo」這根骨頭在側面看轉成垂直往下，左右的外張保留）
const pitchOf = (def) => {
  if (!def.pitchTo) return 0;
  const v = sub(JT[def.pitchTo[1]], JT[def.pitchTo[0]]);
  return Math.atan2(v[2], -v[1]);
};
// 區塊的 level＝[dx, dy, dz]：把這個方向轉成正前方 +Z（不對稱、斜著放的東西：頭頂的機槍——槍管轉正，頭部注視才對得準）
const levelOf = (def) => {
  if (!def.level) return null;
  const l = Math.hypot(...def.level);
  const a = def.level.map((v) => v / l),
    b = [0, 0, 1];
  const ax = cross(a, b),
    sn = Math.hypot(...ax),
    cs = dot(a, b);
  if (sn < 1e-9) return null;
  const k = ax.map((v) => v / sn);
  // 羅德里格斯旋轉：p·cos＋(k×p)·sin＋k(k·p)(1−cos)
  return (p) => {
    const kp = cross(k, p),
      kd = dot(k, p);
    return [0, 1, 2].map((i) => p[i] * cs + kp[i] * sn + k[i] * kd * (1 - cs));
  };
};
const originOf = (def) => (typeof def.origin === 'string' ? JT[def.origin] : def.origin);
const toPiece = (def, p) => {
  const q = sub(p, originOf(def)),
    lv = levelOf(def);
  return (lv ? lv(q) : rotX(q, pitchOf(def))).map((v) => v * S);
};
const r4 = (v) => Math.round(v * 1e4) / 1e4;
const OUT = path.resolve(DIR, cfg.OUT || 'pieces');
const only = ARG.only ? String(ARG.only).split(',') : null;
// 預覽與區塊 GLB 的材質顏色（只是給人看的，遊戲裡照配色）；設定檔可以給接近原本外觀的顏色
const SLOT_COL = cfg.SLOT_COL || [
  [0.62, 0.64, 0.7],
  [0.35, 0.42, 0.55],
  [0.12, 0.12, 0.14],
  [0.9, 0.5, 0.1],
];
const preview = [[], [], [], []];
let total = 0;
for (const [name, def] of Object.entries(cfg.PIECES)) {
  if (only && !only.includes(name)) continue;
  const h = SIDES[def.side === 'L' ? 'L' : 'R'];
  let src = h.T.filter((_, i) => h.L[i] === name);
  if (def.central) src = src.concat(src.map(mirrorTri));
  // whole＝左右不對稱的中央區塊（頭頂的機槍）：兩半邊都照原樣（左半邊是鏡像過的，鏡射回去），不做對稱
  if (def.whole) src = src.concat(SIDES.L.T.filter((_, i) => SIDES.L.L[i] === name).map(mirrorSrc));
  const mid = def.central || def.whole; // 中央的區塊：不分左右
  // 空的區塊（def.empty：只是骨架上的一節，沒有外觀——手臂整支是砲的時候上臂與手）：不輸出 GLB，連接點照樣寫
  if (def.empty) {
    console.log(`${name.padEnd(7)} 空的區塊（只有連接點）`);
    continue;
  }
  const { caps, nLoop } = capLoops(src);
  src = src.concat(caps);
  let dst = simplify(src, def.central ? def.tris : def.tris);
  if (def.central) {
    dst = splitTris(dst, [1, 0, 0], 0).filter((t) => cen(t)[0] < 0);
    transferSlots(src, dst);
    dst = dst.concat(dst.map(mirrorTri));
  } else transferSlots(src, dst);
  const groups = SL.map((n, si) => ({ name: n, pos: [], color: SLOT_COL[si] }));
  for (const t of dst) {
    for (const p of t) groups[t.s].pos.push(...toPiece(def, p).map(r4));
    // 預覽：整台照原本的姿勢（公尺、原點在腳底），四肢加上鏡像
    const g = (p) => [p[0] * S, (p[1] - cfg.GROUND) * S, p[2] * S];
    for (const p of t) preview[t.s].push(...g(p));
    if (!mid) for (const p of mirrorTri(t)) preview[t.s].push(...g(p));
  }
  const file = path.join(OUT, (mid ? name : def.key || 'r_' + name) + '.glb');
  writeGlb(file, groups, name);
  total += dst.length * (mid ? 1 : 2);
  console.log(
    `${name.padEnd(7)} 原本 ${String(src.length - caps.length).padStart(6)} 個三角形、補面 ${String(caps.length).padStart(5)}（${nLoop} 圈）→ ${dst.length}` +
      `　色槽 ${SL.map((n, i) => n + ' ' + dst.filter((t) => t.s === i).length).join('、')}`,
  );
}
if (!only) {
  writeGlb(
    path.join(OUT, '_preview.glb'),
    SL.map((n, si) => ({ name: n, pos: preview[si], color: SLOT_COL[si] })),
    'preview',
  );
  // ---------- 第 4 步：關節設定（glTF 座標、公尺；連接點相對於父區塊的原點）----------
  const P = cfg.PIECES;
  const conn = (piece, joint) => ({ p: toPiece(P[piece], JT[joint]).map(r4), r: [0, 0, 0] });
  const mir = (c) => ({ p: [-c.p[0], c.p[1], c.p[2]], r: [c.r[0], -c.r[1], -c.r[2]] });
  const extra = (piece, p, r = [0, 0, 0]) => ({ p: toPiece(P[piece], p).map(r4), r });
  const X = cfg.EXTRA;
  const QUAD = !!P.body; // 四足：根區塊是 body，腳是 f_／b_ 開頭的三節（右前、右後；左側是鏡像）；六足多 m_（右中）
  const joints = {
    ...(QUAD
      ? {
          body: {
            waist: conn('body', 'waist'),
            hip_fr: conn('body', 'hip_f'),
            hip_fl: mir(conn('body', 'hip_f')),
            hip_br: conn('body', 'hip_b'),
            hip_bl: mir(conn('body', 'hip_b')),
            // 六足（設定檔有 m_ 開頭的腳）：中間那一對
            ...(P.m_thigh ? { hip_mr: conn('body', 'hip_m'), hip_ml: mir(conn('body', 'hip_m')) } : {}),
            // 三足（設定檔有 c_ 開頭的腳）：後面中央的那一隻
            ...(P.c_thigh ? { hip_bc: conn('body', 'hip_c') } : {}),
          },
        }
      : {
          pelvis: {
            waist: conn('pelvis', 'waist'),
            hip_r: conn('pelvis', 'hip'),
            hip_l: mir(conn('pelvis', 'hip')),
          },
        }),
    core: {
      neck: conn('core', 'neck'),
      backpack: extra('core', X.backpack),
      shoulder_r: conn('core', 'shoulder'),
      shoulder_l: mir(conn('core', 'shoulder')),
      back_r: extra('core', X.back),
      back_l: mir(extra('core', X.back)),
    },
    r_upper: { elbow: conn('upper', 'elbow') },
    r_fore: { wrist: conn('fore', 'wrist') },
    r_hand: { grip: { p: X.grip.p, r: X.grip.r } },
    ...(QUAD
      ? {
          fr_thigh: { knee: conn('f_thigh', 'knee_f') },
          fr_qshin: { ankle: conn('f_shin', 'ankle_f') },
          br_thigh: { knee: conn('b_thigh', 'knee_b') },
          br_qshin: { ankle: conn('b_shin', 'ankle_b') },
          ...(P.m_thigh
            ? {
                mr_thigh: { knee: conn('m_thigh', 'knee_m') },
                mr_qshin: { ankle: conn('m_shin', 'ankle_m') },
              }
            : {}),
          ...(P.c_thigh
            ? {
                bc_thigh: { knee: conn('c_thigh', 'knee_c') },
                bc_qshin: { ankle: conn('c_shin', 'ankle_c') },
              }
            : {}),
        }
      : {
          r_thigh: { knee: conn('thigh', 'knee') },
          // 逆關節的腳（設定檔有 meta＝蹠骨與 hock＝跗關節）：小腿 → 跗關節 → 蹠骨 → 腳踝
          ...(P.meta
            ? { r_shin: { hock: conn('shin', 'hock') }, r_meta: { ankle: conn('meta', 'ankle') } }
            : { r_shin: { ankle: conn('shin', 'ankle') } }),
        }),
  };
  // 自帶的砲（來源 GLB 的座標，腳本換成區塊座標）：EXTRA.headGunSrc＝頭頂的、EXTRA.armGunSrc＝手臂的（前臂的區塊）
  const gunOf = (piece, G) =>
    Object.fromEntries(['tip', 'mid', 'rear'].map((k) => ['gun_' + k, extra(piece, G[k])]));
  if (X.headGunSrc) joints.head = gunOf('head', X.headGunSrc);
  if (X.armGunSrc) Object.assign(joints.r_fore, gunOf('fore', X.armGunSrc));
  // 頭頂自帶的武器（EXTRA.headGun＝{ tip 槍口, mid 機匣, rear 尾端 }：頭的區塊座標、公尺）
  if (X.headGun)
    joints.head = Object.fromEntries(
      ['tip', 'mid', 'rear'].map((k) => ['gun_' + k, { p: X.headGun[k], r: [0, 0, 0] }]),
    );
  const mirKey = (k) => (k.startsWith('r_') ? 'l_' + k.slice(2) : k.replace(/^(f|b|m)r_/, '$1l_'));
  for (const k of Object.keys(joints).filter((k) => /^(r|fr|br|mr)_/.test(k)))
    joints[mirKey(k)] = Object.fromEntries(Object.entries(joints[k]).map(([n, c]) => [n, mir(c)]));
  fs.writeFileSync(path.join(OUT, 'joints.json'), JSON.stringify(joints, null, 1) + '\n');
  // 也寫成模組（cfg.JOINTS_JS＝[相對於專案根目錄的路徑, 匯出名稱]），給模型庫的暫時分類與之後的登記用
  if (cfg.JOINTS_JS)
    fs.writeFileSync(
      path.resolve(ROOT, cfg.JOINTS_JS[0]),
      `// scripts/glb-split-mech.mjs 產生（${path.relative(ROOT, cfgPath).split(path.sep).join('/')}）：各區塊的連接點（glTF 座標、公尺）。不要手改\n` +
        `// prettier-ignore\nexport const ${cfg.JOINTS_JS[1]} = ${JSON.stringify(joints)};\n`,
    );
  console.log(`整台（含鏡像）${total} 個三角形；輸出 ${path.relative(ROOT, OUT)}`);
}
