// ============================================================
//  暗黑式操作的尋路（docs/topdown-d4-design.md 第 3 期）
//  機體周圍一塊局部的格子（NAV_N×NAV_N 格、每格 NAV_C），每格最多 NAV_L 層「站得上去的面」：
//  地形（含坡道）、方塊障礙物的頂面（貨櫃、平台、甲板）、懸空的坡道。每一層記「擋住」（機體的碰撞半徑放大之後碰到
//  擋得住的障礙物）與「代價」的旗標（貼牆、涉水、熔岩、要踩平的雜物、頭頂很低）。
//  A* 在（格子, 層）上搜尋：相鄰的格子高低差在一階（STEP）以內＝走過去、往下＝走下去（掉下去）、
//  往上而且上面是方塊的頂面＝跳上去（有上限、代價高），地形再陡都是走（機體會被推上去）。
//  格子以 16×16 的區塊在用到時才算（障礙物用 World 的空間格子 obsAt 取），障礙物有增減時只重算碰到的區塊。
//  座標一律相對於格子的原點用 World.dx 算（相接的地圖繞過接縫也對），回傳的路點在原點那一份的座標。
//  純模組：不 import Game、不呼叫亂數（多人各端各自算自己的機體）。
// ============================================================
import { clamp, lerp } from '../core/math.js';
import { MS, WS } from '../core/scale.js';

export const NAV_C = 0.5 * MS; // 格子邊長（1.5 m；機體的碰撞半徑約 3.1 m）
const HALF = 96, // 半邊的格數：視窗 288 m 見方（暗黑式的畫面約 150 m 寬）
  N = HALF * 2,
  NN = N * N,
  L = 3, // 每格最多幾層
  CH = 16, // 區塊的邊長（格）
  NCH = N / CH,
  STEP = 0.6 * MS, // ＝ world.js 的 STEP_H：方塊頂在腳底這麼高以內就踩上去
  TOP_PAD = 0.3 * MS, // ＝ groundAt：站上方塊頂的寬限
  NEAR = 0.9 * MS, // 貼牆的範圍（碰撞半徑之外再這麼遠）
  RECENTER = HALF * NAV_C * 0.45, // 機體離原點這麼遠就換原點
  SIDE_IN = 0.75 * NAV_C, // 坡道兩側往內縮（半格）
  START_R = 3, // 起點那一格擋住時往外找幾格
  SQ2 = Math.SQRT2;
// 旗標
// RP＝坡道的坡面（比地形高）：從坡道的兩側爬不上去（側面是斷崖），只能從低的那一頭走上去
export const NF = { B: 1, S: 2, NEAR: 4, CR: 8, LAVA: 16, WATER: 32, LOW: 64, RP: 128 };
const { B, S, NEAR: NR, CR, LAVA, WATER, LOW, RP } = NF;
// 代價（公尺的等效距離）
const K_NEAR = 0.7, // 貼牆：乘在步長上
  K_WATER = 0.25, // 涉水（速度 ×0.85）
  K_CRUSH = 2.2, // 要踩平的雜物：繞得過去就繞
  K_LOW = 0.5, // 頭頂很低（平台底下）
  K_LAVA = 10 * NAV_C, // 熔岩：每格另外加
  K_UP = 0.8, // 地形往上爬：每公尺
  JUMP_PEN = 14 * MS, // 跳上去：固定的代價（約 42 m 的繞路才划算）
  K_JUMP = 1.5, // 跳上去：每公尺的高度
  DROP_PEN = 0.5 * NAV_C; // 走下去（掉下去）

const DX8 = [1, -1, 0, 0, 1, 1, -1, -1],
  DZ8 = [0, 0, 1, -1, 1, -1, 1, -1];

export class D4Nav {
  constructor(world) {
    this.w = world;
    this.ox = this.oz = 0;
    this.gen = 1; // 區塊的版本：換原點時 +1
    this.chSt = new Uint32Array(NCH * NCH); // 區塊算過的版本
    this.nl = new Uint8Array(NN); // 每格幾層
    this.hh = new Float32Array(NN * L); // 每層的高度
    this.fl = new Uint8Array(NN * L); // 每層的旗標
    // A*
    this.g = new Float32Array(NN * L);
    this.f = new Float32Array(NN * L);
    this.par = new Int32Array(NN * L);
    this.st = new Uint32Array(NN * L); // 這一次搜尋碰過（g 有效）
    this.cl = new Uint32Array(NN * L); // 這一次搜尋關閉
    this.sGen = 0;
    this.heap = new Int32Array(NN * L);
    this.pen = new Map(); // 暫時的代價（卡住的地方）：格子 → { v, until }
    this.time = 0;
    this.rad = 3.1; // 機體的碰撞半徑（setAgent）
    this.jumpMax = 27; // 跳得上去的最大高度
    this.crush = null; // (prop) → 這個地圖物件會被踩平嗎
    this.sig = '';
    this.seen = new Set(); // 上次看到的障礙物（增減時找出變了哪些）
    this.obsRef = null;
    this.stats = { plans: 0, ms: 0, exp: 0, chunks: 0 };
    this._cand = [];
    this._list = [];
  }
  // 機體：碰撞半徑、跳得上去的高度、踩平的判斷（換了就全部重算）
  setAgent(rad, jumpMax, crush, crushKey) {
    const k = rad.toFixed(2) + '|' + crushKey; // 跳得上去的高度只影響搜尋的邊，不用重算格子
    this.jumpMax = jumpMax;
    this.crush = crush;
    if (k !== this.agentKey) {
      this.agentKey = k;
      this.rad = rad;
      this.invalidate();
    }
  }
  invalidate() {
    this.gen++;
  }
  // 每次搜尋之前：原點離機體太遠就換、地圖有變就重算受影響的區塊
  sync(px, pz) {
    const w = this.w;
    if (Math.abs(w.dx(px, this.ox)) > RECENTER || Math.abs(w.dx(pz, this.oz)) > RECENTER || !this.based) {
      this.ox = Math.round(px / NAV_C) * NAV_C;
      this.oz = Math.round(pz / NAV_C) * NAV_C;
      this.based = true;
      this.gen++;
    }
    // 作戰區域、坡道、水位、破壞的設定：改了就全部重算
    const Z = w.fenced ? w.zone : null;
    const sig =
      (Z ? Z.map((v) => v.toFixed(1)).join(',') : '-') +
      '|' +
      (w.ramps ? w.ramps.length : 0) +
      '|' +
      (w.theme.water ? w.theme.water.level : '') +
      '|' +
      this.agentKey;
    if (sig !== this.sig) {
      this.sig = sig;
      this.gen++;
    }
    this.obsSync();
  }
  // 障礙物的增減（陣列原地 splice、尾端加入、整個換掉都有）：和上次的集合比，只重算碰到的區塊
  obsSync() {
    const L0 = this.w.obstacles;
    const last = L0[L0.length - 1];
    if (this.obsRef === L0 && this.obsN === L0.length && this.obsLast === last) return;
    const first = this.obsRef === null;
    this.obsRef = L0;
    this.obsN = L0.length;
    this.obsLast = last;
    const now = new Set(L0);
    if (!first) {
      for (const o of this.seen) if (!now.has(o)) this.dirtyOb(o);
      for (const o of L0) if (!this.seen.has(o)) this.dirtyOb(o);
    }
    this.seen = now;
  }
  dirtyOb(o) {
    const w = this.w,
      ex = (o.kind === 'box' ? o.w / 2 : o.r || 1) + this.rad + NEAR + TOP_PAD,
      ez = (o.kind === 'box' ? o.d / 2 : o.r || 1) + this.rad + NEAR + TOP_PAD;
    const rx = w.dx(o.x, this.ox),
      rz = w.dx(o.z, this.oz);
    const i0 = Math.floor((rx - ex) / NAV_C) + HALF,
      i1 = Math.floor((rx + ex) / NAV_C) + HALF,
      j0 = Math.floor((rz - ez) / NAV_C) + HALF,
      j1 = Math.floor((rz + ez) / NAV_C) + HALF;
    if (i1 < 0 || j1 < 0 || i0 >= N || j0 >= N) return;
    for (let cj = Math.max(0, j0 >> 4); cj <= Math.min(NCH - 1, j1 >> 4); cj++)
      for (let ci = Math.max(0, i0 >> 4); ci <= Math.min(NCH - 1, i1 >> 4); ci++)
        this.chSt[cj * NCH + ci] = 0;
  }
  // 暫時的代價（卡住的地方）：(x, z) 半徑 r 公尺以內，t 秒
  penalize(x, z, r, v, t) {
    const c = this.cellOf(x, z);
    if (c < 0) return;
    const ci = c % N,
      cj = (c / N) | 0,
      R = Math.ceil(r / NAV_C);
    for (let j = cj - R; j <= cj + R; j++)
      for (let i = ci - R; i <= ci + R; i++) {
        if (i < 0 || j < 0 || i >= N || j >= N) continue;
        if ((i - ci) * (i - ci) + (j - cj) * (j - cj) > R * R) continue;
        const k = j * N + i,
          o = this.pen.get(k);
        this.pen.set(k, { v: Math.max(v, o && o.until > this.time ? o.v : 0), until: this.time + t });
      }
  }
  tick(dt) {
    this.time += dt;
    if (this.pen.size && (this.penT = (this.penT || 0) - dt) <= 0) {
      this.penT = 1;
      for (const [k, o] of this.pen) if (o.until <= this.time) this.pen.delete(k);
    }
  }
  // ---------- 格子 ----------
  cellOf(x, z) {
    const i = Math.floor(this.w.dx(x, this.ox) / NAV_C) + HALF,
      j = Math.floor(this.w.dx(z, this.oz) / NAV_C) + HALF;
    if (i < 0 || j < 0 || i >= N || j >= N) return -1;
    return j * N + i;
  }
  cx(c) {
    return this.ox + ((c % N) - HALF + 0.5) * NAV_C;
  }
  cz(c) {
    return this.oz + (((c / N) | 0) - HALF + 0.5) * NAV_C;
  }
  // 這一格算過了沒（沒有就把整個區塊算好）
  need(c) {
    const ch = ((((c / N) | 0) >> 4) * NCH + ((c % N) >> 4)) | 0;
    if (this.chSt[ch] !== this.gen) this.evalChunk(ch);
  }
  // 一個區塊：先找出碰得到它的障礙物（World 的空間格子），再逐格算每一層
  evalChunk(ch) {
    const w = this.w;
    this.chSt[ch] = this.gen;
    this.stats.chunks++;
    const i0 = (ch % NCH) * CH,
      j0 = ((ch / NCH) | 0) * CH;
    const x0 = this.ox + (i0 - HALF) * NAV_C,
      z0 = this.oz + (j0 - HALF) * NAV_C,
      span = CH * NAV_C;
    const pad = this.rad + NEAR + TOP_PAD;
    // 碰得到這個區塊的障礙物：四角＋中心所在的空間格子（obsAt 的格子 24 m、每個障礙物外框加寬 18 m 登記）
    const list = this._list;
    list.length = 0;
    const tag = (this._tag = (this._tag || 0) + 1);
    const step = span / 2;
    for (let a = 0; a <= 2; a++)
      for (let b = 0; b <= 2; b++)
        for (const o of w.obsAt(x0 + a * step, z0 + b * step, 0)) {
          if (o._navTag === tag) continue;
          o._navTag = tag;
          const hx = (o.kind === 'box' ? o.w / 2 : o.r) + pad,
            hz = (o.kind === 'box' ? o.d / 2 : o.r) + pad;
          const rx = w.dx(o.x, x0),
            rz = w.dx(o.z, z0);
          if (rx + hx < 0 || rx - hx > span || rz + hz < 0 || rz - hz > span) continue;
          list.push(o);
        }
    const Z = w.fenced ? w.zone : null;
    const lava = w.theme.lava ? w.theme.lava.y * WS : null; // ＝ game/lava.js
    for (let j = j0; j < j0 + CH; j++)
      for (let i = i0; i < i0 + CH; i++) this.evalCell(j * N + i, list, Z, lava);
  }
  evalCell(c, list, Z, lavaY) {
    const w = this.w,
      x = this.cx(c),
      z = this.cz(c),
      rad = this.rad;
    // 地形＋不懸空的坡道＝最底下那一層；懸空的坡道與方塊的頂面是候選
    const ter = w.terrainHeight(x, z);
    let base = ter;
    const cand = this._cand;
    cand.length = 0;
    if (w.ramps)
      for (const r of w.ramps) {
        const rx = w.dx(x, r.x),
          rz = w.dx(z, r.z);
        // 坡道的兩側往內縮一點：格子的中心在坡面上、機體的中心卻可能在坡道外（沿著邊走就掉到地上）
        const ix = r.side[0] ? 0 : SIDE_IN,
          iz = r.side[0] ? SIDE_IN : 0;
        if (Math.abs(rx) > r.w / 2 - ix || Math.abs(rz) > r.d / 2 - iz) continue;
        const along = r.side[0] ? -rx * r.side[0] : -rz * r.side[1];
        const h = lerp(r.y0, r.y1, clamp((along + r.len / 2) / r.len, 0, 1));
        if (r.lift) cand.push(h);
        else base = Math.max(base, h);
      }
    for (const o of list) {
      if (o.kind !== 'box') continue;
      if (Math.abs(w.dx(x, o.x)) < o.w / 2 + TOP_PAD && Math.abs(w.dx(z, o.z)) < o.d / 2 + TOP_PAD)
        cand.push(o.top);
    }
    cand.sort((a, b) => a - b);
    // 層：由下往上，在上一層的一階以內的併進上一層（groundAt 會直接站上去）
    let n = 0;
    const kb = c * L;
    this.hh[kb] = base;
    this.fl[kb] = base > ter + STEP ? RP : 0;
    n = 1;
    for (const t of cand) {
      if (t <= this.hh[kb + n - 1] + STEP) {
        if (t > this.hh[kb + n - 1]) {
          this.hh[kb + n - 1] = t;
          this.fl[kb + n - 1] |= S;
        }
      } else if (n < L) {
        this.hh[kb + n] = t;
        this.fl[kb + n] = S;
        n++;
      }
    }
    this.nl[c] = n;
    // 作戰區域外（有邊的地圖）：整格擋住
    let out = false;
    if (Z) {
      const rx = w.dx(x, (Z[0] + Z[1]) / 2),
        rz = w.dx(z, (Z[2] + Z[3]) / 2);
      out = Math.abs(rx) > (Z[1] - Z[0]) / 2 || Math.abs(rz) > (Z[3] - Z[2]) / 2;
    }
    const wd = w.theme.water ? w.waterDepth(x, z) : 0;
    for (let l = 0; l < n; l++) {
      const s = this.hh[kb + l];
      let f = this.fl[kb + l];
      if (out) f |= B;
      let blk = false,
        crush = false,
        near = false,
        low = false;
      for (const o of list) {
        const ax = Math.abs(w.dx(x, o.x)),
          az = Math.abs(w.dx(z, o.z));
        if (o.kind === 'box') {
          if (s >= o.top - STEP) continue;
          if (o.deck && s < o.y - 0.2 * MS) {
            // 從甲板底下通過：太低的算「頭頂很低」
            if (o.y - s < 7 * MS && ax < o.w / 2 && az < o.d / 2) low = true;
            continue;
          }
          const ex = ax - o.w / 2,
            ez = az - o.d / 2;
          if (ex < rad && ez < rad) {
            if (this.crushable(o)) crush = true;
            else blk = true;
          } else if (ex < rad + NEAR && ez < rad + NEAR) near = true;
        } else {
          if (o.top !== undefined && s >= o.top - STEP) continue;
          const d = Math.hypot(ax, az);
          if (d < o.r + rad) {
            if (this.crushable(o)) crush = true;
            else blk = true;
          } else if (d < o.r + rad + NEAR) near = true;
        }
      }
      if (blk) f |= B;
      if (crush) f |= CR;
      if (near) f |= NR;
      if (low) f |= LOW;
      if (!(f & S)) {
        if (lavaY !== null && s <= lavaY + 0.2 * MS) f |= LAVA;
        if (wd > 0.6 * MS && s < w.theme.water.level) f |= WATER;
      }
      this.fl[kb + l] = f;
    }
  }
  crushable(o) {
    const p = o.prop;
    return !!(p && !p.dead && this.crush && this.crush(p));
  }
  // 層 l 之外，這一格有沒有和高度 h 接得上（一階以內）的通行層：對角線不切角用
  passNear(c, ha, hb) {
    this.need(c);
    const kb = c * L;
    for (let l = 0; l < this.nl[c]; l++) {
      const f = this.fl[kb + l];
      if (f & B) continue;
      const h = this.hh[kb + l];
      if (h <= Math.max(ha, hb) + STEP) return true;
    }
    return false;
  }
  // 格子 c 從高度 lo 往上到 hi（再加一台機體的高度）之間沒有任何面（甲板、平台；起跳點在甲板底下＝撞到底面）
  clearAbove(c, lo, hi) {
    const kb = c * L;
    for (let l = 0; l < this.nl[c]; l++) {
      const h = this.hh[kb + l];
      if (h > lo + STEP && h < hi + 4 * MS) return false; // 同一片甲板的底下也不行（從底下跳會撞到底面）
    }
    return true;
  }
  // 跳上去／走下去的長邊：中間的格子沒有比 hTop 高出一階的東西
  midOK(ci, cj, di, dj, m, hTop) {
    for (let s = 1; s < m; s++) {
      const c = (cj + dj * s) * N + ci + di * s;
      this.need(c);
      const kb = c * L;
      for (let l = 0; l < this.nl[c]; l++) if (this.hh[kb + l] > hTop + STEP) return false;
    }
    return true;
  }
  // 從（c, la）走到（d, lb）的代價；走不過去＝-1；jump 時另外記在 this._jmp
  edge(ka, kd, diag) {
    const fb = this.fl[kd];
    if (fb & B) return -1;
    const fa = this.fl[ka];
    const ha = this.hh[ka],
      hb = this.hh[kd],
      dh = hb - ha;
    let cost = diag ? NAV_C * SQ2 : NAV_C;
    let k = 1;
    if (fb & NR) k += K_NEAR;
    if (fb & WATER) k += K_WATER;
    if (fb & CR) k += K_CRUSH;
    if (fb & LOW) k += K_LOW;
    cost *= k;
    if (fb & LAVA) cost += K_LAVA;
    this._jmp = false;
    if (dh > STEP) {
      if (fb & S) {
        // 方塊的頂面：跳上去
        if (dh > this.jumpMax) return -1;
        cost += JUMP_PEN + dh * K_JUMP;
        this._jmp = true;
      } else if (fb & RP && !(fa & RP))
        return -1; // 坡道的側面
      else cost += dh * K_UP; // 地形：機體會被推上去（陡的地方慢慢爬）
    } else if (dh > 0) cost += dh * K_UP;
    else if (dh < -STEP) cost += DROP_PEN - dh * 0.05;
    return cost;
  }
  // 目標格附近找一個站得住的（格子, 層）：low＝只要不用跳就到得了的高度（按住跟著游標走）；否則離 gy 最近的
  goalNode(gx, gy, gz, low, hFrom) {
    const c0 = this.cellOf(gx, gz);
    if (c0 < 0) return -1;
    const i0 = c0 % N,
      j0 = (c0 / N) | 0;
    let best = -1,
      bd = Infinity;
    for (let R = 0; R <= 14; R++) {
      for (let j = j0 - R; j <= j0 + R; j++)
        for (let i = i0 - R; i <= i0 + R; i++) {
          if (Math.max(Math.abs(i - i0), Math.abs(j - j0)) !== R) continue;
          if (i < 0 || j < 0 || i >= N || j >= N) continue;
          const c = j * N + i;
          this.need(c);
          const kb = c * L;
          for (let l = 0; l < this.nl[c]; l++) {
            const f = this.fl[kb + l];
            if (f & B) continue;
            const h = this.hh[kb + l];
            if (low && f & S && h > hFrom + STEP) continue;
            const d =
              Math.hypot(i - i0, j - j0) * NAV_C +
              (low ? 0 : Math.abs(h - gy) * 0.5) +
              (f & (LAVA | CR) ? 2 * NAV_C : 0);
            if (d < bd) {
              bd = d;
              best = kb + l;
            }
          }
        }
      if (best >= 0 && bd <= (R + 1) * NAV_C) break;
    }
    return best;
  }
  // 起點：機體所在的格子、離腳底最近的那一層（擋住也算：碰撞放大之後貼著牆的時候）
  startNode(px, py, pz) {
    const c = this.cellOf(px, pz);
    if (c < 0) return -1;
    this.need(c);
    const kb = c * L;
    let best = kb,
      bd = Infinity;
    for (let l = 0; l < this.nl[c]; l++) {
      const h = this.hh[kb + l];
      const d = Math.abs(h - py) + (h > py + STEP ? 100 : 0);
      if (d < bd) {
        bd = d;
        best = kb + l;
      }
    }
    return best;
  }
  // 起點那一格擋住（貼著牆、被推進牆邊加寬的範圍）：從附近最近的站得住的格子出發（同一層或低一點的），
  // 不然一步都走不出去、整個搜尋當成到不了
  freeStart(k) {
    if (k < 0 || !(this.fl[k] & B)) return k;
    const c = (k / L) | 0,
      i0 = c % N,
      j0 = (c / N) | 0,
      h0 = this.hh[k];
    let best = k,
      bd = Infinity;
    for (let r = 1; r <= START_R && best === k; r++)
      for (let dj = -r; dj <= r; dj++)
        for (let di = -r; di <= r; di++) {
          if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
          const i = i0 + di,
            j = j0 + dj;
          if (i < 0 || j < 0 || i >= N || j >= N) continue;
          const cc = j * N + i;
          this.need(cc);
          for (let l = 0; l < this.nl[cc]; l++) {
            const kk = cc * L + l;
            if (this.fl[kk] & B || this.hh[kk] > h0 + STEP) continue;
            const d = Math.hypot(di, dj) + Math.max(0, h0 - this.hh[kk]) * 0.1;
            if (d < bd) {
              bd = d;
              best = kk;
            }
          }
        }
    return best;
  }
  // 機體所在那一層的高度（walkClear 的起點）
  layerY(px, py, pz) {
    this.sync(px, pz);
    const k = this.startNode(px, py, pz);
    return k < 0 ? py : this.hh[k];
  }
  // ---------- A* ----------
  // from／goal：{ x, y, z }；o：{ low, maxExp, budgetMs, slice }
  // 回傳 { pts: [{ x, y, z, j }]（第一個是起點之後的第一個路點；j＝跳上去的路點）, ok（到得了目標）, exp, ms } 或 null
  // plan：一次算完（上限 maxExp 次展開或 budgetMs 毫秒，到了就回傳到目前最接近的地方，cut）。
  // o.slice＝分好幾格算：時間到了但展開次數還沒到上限時回傳 { pending: true }，之後每格 planMore(毫秒) 接著算
  // （第一次走進一片區域時要先算格子，多層的平台要繞很遠才找得到坡道，一格算不完）
  plan(from, goal, o = {}) {
    this.job = null;
    const t0 = performance.now();
    this.sync(from.x, from.z);
    const w = this.w;
    // 目標在視窗外：夾到視窗的邊（之後走近了再算）
    let gx = goal.x,
      gz = goal.z,
      clamped = false;
    const lim = (HALF - 2) * NAV_C;
    const rx = w.dx(gx, this.ox),
      rz = w.dx(gz, this.oz);
    if (Math.abs(rx) > lim || Math.abs(rz) > lim) {
      const k = lim / Math.max(Math.abs(rx), Math.abs(rz));
      gx = this.ox + rx * k;
      gz = this.oz + rz * k;
      clamped = true;
    }
    const sN = this.freeStart(this.startNode(from.x, from.y, from.z));
    const gN = this.goalNode(gx, goal.y, gz, !!o.low, from.y);
    if (sN < 0 || gN < 0) return null;
    const gc = (gN / L) | 0;
    const J = (this.job = {
      gen: ++this.sGen,
      cgen: this.gen, // 格子的版本（換原點、地圖改了＝這次搜尋作廢）
      sN,
      gN,
      gc,
      gi: gc % N,
      gj: (gc / N) | 0,
      hg: this.hh[gN],
      best: sN,
      bh: 0,
      exp: 0,
      ms: 0,
      maxExp: o.maxExp || 40000,
      slice: !!o.slice,
      clamped,
      from: { x: from.x, y: from.y, z: from.z },
      goal: { x: goal.x, z: goal.z },
    });
    this.hn = 0;
    this.g[sN] = 0;
    this.st[sN] = J.gen;
    this.par[sN] = -1;
    this.f[sN] = J.bh = this.heur(J, (sN / L) | 0, this.hh[sN]);
    this.push(sN);
    J.ms = performance.now() - t0;
    return this.planRun(Math.max(0.5, (o.budgetMs || 6) - J.ms));
  }
  // 分格搜尋的下一段：{ pending: true }＝還沒算完；null＝沒有在算的（或格子變了、作廢）；否則是結果
  planMore(budgetMs) {
    const J = this.job;
    if (!J) return null;
    if (J.cgen !== this.gen) {
      this.job = null;
      return null;
    }
    return this.planRun(budgetMs);
  }
  heur(J, c, h) {
    const dx = Math.abs((c % N) - J.gi),
      dz = Math.abs(((c / N) | 0) - J.gj);
    // 八方向的距離＋往上爬的最低代價（地形與坡道每公尺 K_UP；跳上去更貴）：可採納，而且平台底下不會被當成「很接近」
    return NAV_C * (Math.max(dx, dz) + (SQ2 - 1) * Math.min(dx, dz)) + (J.hg > h ? (J.hg - h) * K_UP : 0);
  }
  push(k) {
    // 同一個節點可能放進去好幾次（找到更短的路）：滿了就加大
    if (this.hn >= this.heap.length) {
      const h2 = new Int32Array(this.heap.length * 2);
      h2.set(this.heap);
      this.heap = h2;
    }
    const H = this.heap,
      F = this.f;
    let i = this.hn++;
    while (i > 0) {
      const pi = (i - 1) >> 1;
      if (F[H[pi]] <= F[k]) break;
      H[i] = H[pi];
      i = pi;
    }
    H[i] = k;
  }
  pop() {
    const H = this.heap,
      F = this.f;
    const top = H[0],
      last = H[--this.hn];
    const hn = this.hn;
    let i = 0;
    while (true) {
      let c = 2 * i + 1;
      if (c >= hn) break;
      if (c + 1 < hn && F[H[c + 1]] < F[H[c]]) c++;
      if (F[H[c]] >= F[last]) break;
      H[i] = H[c];
      i = c;
    }
    if (hn > 0) H[i] = last;
    return top;
  }
  planRun(budget) {
    const t0 = performance.now();
    const J = this.job;
    const gen = J.gen,
      gN = J.gN;
    const G = this.g,
      F = this.f,
      P = this.par,
      ST = this.st,
      CL = this.cl;
    const pen = this.pen,
      now = this.time;
    let found = false,
      cut = false, // 搜尋的上限到了（不是真的到不了）
      timeUp = false;
    while (this.hn > 0) {
      const k = this.pop();
      if (CL[k] === gen) continue;
      CL[k] = gen;
      if (k === gN) {
        found = true;
        J.best = k;
        break;
      }
      const c = (k / L) | 0;
      const hk = F[k] - G[k];
      if (hk < J.bh) {
        J.bh = hk;
        J.best = k;
      }
      if (++J.exp >= J.maxExp) {
        cut = true;
        break;
      }
      if ((J.exp & 127) === 0 && performance.now() - t0 > budget) {
        // 時間到：分格算的先記著（這個節點放回去），否則就此結束
        timeUp = true;
        CL[k] = 0;
        this.push(k);
        break;
      }
      const ci = c % N,
        cj = (c / N) | 0,
        ha = this.hh[k];
      const fa = this.fl[k];
      // 走到了視窗的邊：視窗外可能有路（坡道、缺口），所以找不到也不能說「到不了」
      if (ci < 3 || cj < 3 || ci >= N - 3 || cj >= N - 3) J.edge = true;
      for (let d = 0; d < 8; d++) {
        const diag = d >= 4;
        // m＝1：相鄰的格子。m＝2、3（對角線 2）：只給跳上去／走下去——站在方塊頂上的範圍（外框＋TOP_PAD）和
        // 地上走得到的範圍（離方塊一個碰撞半徑）之間隔著一兩格，相鄰的格子接不起來
        for (let m = 1; m <= (diag ? 2 : 3); m++) {
          const ni = ci + DX8[d] * m,
            nj = cj + DZ8[d] * m;
          if (ni < 0 || nj < 0 || ni >= N || nj >= N) break;
          const nc = nj * N + ni;
          this.need(nc);
          const nb = nc * L;
          for (let l = 0; l < this.nl[nc]; l++) {
            const kd = nb + l;
            if (CL[kd] === gen) continue;
            const hb = this.hh[kd],
              dh = hb - ha;
            if (m > 1) {
              const jump = dh > STEP && this.fl[kd] & S,
                drop = dh < -STEP && fa & S;
              if (!jump && !drop) continue;
              if (!this.midOK(ci, cj, DX8[d], DZ8[d], m, Math.max(ha, hb))) continue;
            }
            let cost = this.edge(k, kd, diag);
            if (cost < 0) continue;
            // 跳上去：起跳的那一格頭上不能有東西（平台底下往上爬會撞到）；走下去：落地的那一格同理
            if (dh > STEP && !this.clearAbove(c, ha, hb)) continue;
            if (dh < -STEP && !this.clearAbove(nc, hb, ha)) continue;
            if (m > 1) cost += (m - 1) * NAV_C * (diag ? SQ2 : 1);
            // 對角線：兩側的格子都要過得去（不切過牆角）
            else if (diag && (!this.passNear(cj * N + ni, ha, hb) || !this.passNear(nj * N + ci, ha, hb)))
              continue;
            if (pen.size) {
              const pp = pen.get(nc);
              if (pp && pp.until > now) cost += pp.v;
            }
            const ng = G[k] + cost;
            if (ST[kd] === gen && ng >= G[kd]) continue;
            ST[kd] = gen;
            G[kd] = ng;
            P[kd] = k;
            F[kd] = ng + this.heur(J, nc, hb);
            this.push(kd);
          }
        }
      }
    }
    J.ms += performance.now() - t0;
    if (timeUp && J.slice && J.cgen === this.gen) return { pending: true, exp: J.exp, ms: J.ms };
    if (timeUp) cut = true;
    this.job = null;
    return this.planDone(J, found, cut);
  }
  planDone(J, found, cut) {
    const w = this.w,
      P = this.par;
    const { sN, gN, gc, best, clamped, exp, from, goal } = J;
    this.stats.plans++;
    this.stats.ms = J.ms;
    this.stats.exp = exp;
    const edge = !!J.edge && !found;
    if (best === sN && !found)
      return { pts: [], ok: false, partial: true, cut, exp, ms: J.ms, clamped, edge };
    // 路線：格子中心＋跳的旗標
    const raw = [];
    for (let k = best; k >= 0; k = P[k]) raw.push(k);
    raw.reverse();
    const pts = raw.map((k, i) => {
      const c = (k / L) | 0;
      const prev = i ? raw[i - 1] : -1;
      const j = prev >= 0 && this.hh[k] - this.hh[prev] > STEP && !!(this.fl[k] & S);
      return { x: this.cx(c), y: this.hh[k], z: this.cz(c), j, k, cr: !!(this.fl[k] & CR) };
    });
    // 終點換成目標本身（格子中心差半格）；夾過的、找不到的照格子
    // sub＝目標那一格站不住（點在牆上、建築裡），終點換成旁邊最近站得住的格子：走到那裡就算到了
    let sub = false;
    if (found && !clamped && pts.length) {
      const e = pts[pts.length - 1];
      if (!(this.fl[gN] & B) && gc === this.cellOf(goal.x, goal.z)) {
        e.x = this.ox + w.dx(goal.x, this.ox);
        e.z = this.oz + w.dx(goal.z, this.oz);
      } else sub = true;
    }
    const out = this.smooth(pts, from);
    // ok＝到得了目標；partial＝到不了、走到最接近的地方（cut＝搜尋的上限到了，走近了再算；否則真的到不了）
    // edge＝找不到、而且搜尋走到了視窗的邊（視窗外可能有路：當成還不知道，走近了再算）
    return { pts: out, ok: found && !clamped, partial: !found, cut, clamped, edge, sub, exp, ms: J.ms };
  }
  // 背景：每格先算好機體附近還沒算過的區塊（由近到遠，最多 ms 毫秒），之後的搜尋就不用邊找邊算
  warm(px, pz, ms) {
    this.sync(px, pz);
    const t0 = performance.now();
    const c = this.cellOf(px, pz);
    if (c < 0) return;
    const ci = (c % N) >> 4,
      cj = ((c / N) | 0) >> 4;
    for (let R = 0; R < NCH; R++) {
      for (let j = cj - R; j <= cj + R; j++)
        for (let i = ci - R; i <= ci + R; i++) {
          if (Math.max(Math.abs(i - ci), Math.abs(j - cj)) !== R) continue;
          if (i < 0 || j < 0 || i >= NCH || j >= NCH) continue;
          const ch = j * NCH + i;
          if (this.chSt[ch] === this.gen) continue;
          this.evalChunk(ch);
          if (performance.now() - t0 > ms) return;
        }
    }
  }
  // 直線走得過去嗎：每半格取樣，每一點都要有和目前高度接得上、沒擋住的層（不跳、不掉超過一階、不踩熔岩）
  // 回傳終點的高度，走不過去＝null
  walkClear(ax, ay, az, bx, bz, o = {}) {
    const w = this.w;
    const dx = w.dx(bx, ax),
      dz = w.dx(bz, az);
    const len = Math.hypot(dx, dz);
    const n = Math.max(1, Math.ceil(len / (NAV_C * 0.5)));
    let cur = ay,
      curS = false,
      curR = false,
      first = true;
    for (let s = 0; s <= n; s++) {
      const t = s / n;
      const c = this.cellOf(ax + dx * t, az + dz * t);
      if (c < 0) return null;
      this.need(c);
      const kb = c * L;
      let bh = null,
        bs = false,
        br = false,
        bd = Infinity;
      for (let l = 0; l < this.nl[c]; l++) {
        const f = this.fl[kb + l];
        const h = this.hh[kb + l];
        const dh = h - cur;
        const sl = !!(f & S);
        if (f & B && !first) continue; // 起點貼著牆（碰撞放大後的格子）：照樣出發
        if (f & LAVA && !o.lava) continue;
        if (f & CR && !o.crush && !first) continue;
        if (sl ? Math.abs(dh) > STEP : curS && dh < -STEP) {
          if (!(dh < 0 && o.drop)) continue; // 方塊的頂面只走一階以內；從方塊上走下去要 drop
        }
        if (!sl && f & RP && !curR && dh > STEP && !first) continue; // 從坡道的側面爬上去
        if (!sl && !(f & RP) && curR && dh < -STEP && !o.drop) continue; // 從坡道的側面掉下去
        const d = Math.abs(dh);
        if (d < bd) {
          bd = d;
          bh = h;
          bs = sl;
          br = !!(f & RP);
        }
      }
      if (bh === null) return null;
      cur = bh;
      curS = bs;
      curR = br;
      first = false;
    }
    return cur;
  }
  // 拉直：從錨點往後找最遠、直線走得過去的路點；跳上去的路點（與起跳點）一定保留
  smooth(pts, from) {
    if (pts.length <= 1) return pts;
    const out = [];
    let ax = from.x,
      ay = pts[0].y,
      az = from.z;
    let i = 0; // pts[i]＝錨點（pts[0]＝起點那一格）
    const lavaOK = !!(this.fl[pts[0].k] & LAVA);
    // 原本的路線到第 t 點經過幾格要踩平的雜物（拉直時只有原本就穿過雜物的那一段可以穿過）
    const crN = [0];
    for (let t = 1; t < pts.length; t++) crN.push(crN[t - 1] + (this.fl[pts[t].k] & CR ? 1 : 0));
    while (i < pts.length - 1) {
      let j = i + 1;
      let last = j;
      // 往前試：跳的路點之前停下
      for (let t = i + 1; t < pts.length; t++) {
        if (pts[t].j) {
          if (t === i + 1) last = t;
          break;
        }
        const ok = this.walkClear(ax, ay, az, pts[t].x, pts[t].z, {
          lava: lavaOK || !!(this.fl[pts[t].k] & LAVA),
          crush: crN[t] > crN[i],
        });
        if (ok !== null && Math.abs(ok - pts[t].y) <= STEP * 1.5) last = t;
        else if (t - last > 6) break; // 連續好幾個都不行就不再往前試
      }
      j = last;
      out.push(pts[j]);
      ax = pts[j].x;
      ay = pts[j].y;
      az = pts[j].z;
      i = j;
    }
    // 跳的路點前面補上起跳點（跳的格子的前一格）：拉直之後可能被省掉
    const res = [];
    for (let k = 0; k < out.length; k++) {
      const p = out[k];
      if (p.j) {
        const idx = pts.indexOf(p);
        const pre = idx > 0 ? pts[idx - 1] : null;
        if (pre && res[res.length - 1] !== pre) res.push(pre);
      }
      res.push(p);
    }
    return res;
  }
  // 測試與除錯：某一點的格子資訊
  probe(x, z) {
    const c = this.cellOf(x, z);
    if (c < 0) return null;
    this.need(c);
    const L0 = [];
    for (let l = 0; l < this.nl[c]; l++)
      L0.push({ h: +this.hh[c * L + l].toFixed(2), f: this.fl[c * L + l] });
    return L0;
  }
}
