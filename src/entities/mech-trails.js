// ============================================================
//  MechEntity 擴充：動作的特效（機甲動作改版第四期，docs/mech-animation.md）
//  - 刀光：近戰武器的刀尖移動得快時，刀根到刀尖拉一條帶子（fx/trail.js）
//  - 地面的推進氣流帶：滑行、QB、滑停時每隻腳下方一條亮的氣流（加色）＋一條依地面材質的痕跡（2～4 秒），貼著地形，沿路揚塵
//  - 腳印與揚塵：QB 結束的滑停、急煞車、重落地時在腳下留下腳印、噴一團塵土
//  只有外觀：房主與客機各自依模型的動作狀態（rig.an）計算，不轉送
// ============================================================
import { emitPreset } from '../fx/presets.js';
import { FXG, pickCell } from '../fx/atlas.js';
import { frand, frnd as rnd } from '../fx/rand.js';
import { MechEntity } from './mech-entity.js';

const _a = new THREE.Vector3(),
  _b = new THREE.Vector3(),
  _f = new THREE.Vector3(),
  _r = new THREE.Vector3();
const SLOT = { r: 'rarm', l: 'larm' };
const PRINTS = new Set(); // 場上的腳印（上限 PRINT_MAX；fx.clear 之後不在場景裡的拿掉）
const PRINT_MAX = 80;
const BLADE_V = 9; // 刀尖速度（舊尺度 m/s × 機體倍率）超過這個才畫刀光
const GT_DUST_D = 110; // 沿路揚塵：離鏡頭多遠以內才產生（公尺 × 尺度，同 mech-vfx.js 的 NEAR）
// 滑行的痕跡依地面材質（Game.surfAt）：c 顏色、a 濃度、life 秒、w 寬度倍率、soft 邊緣、streak 條紋、add 加色、core 中線提亮
const GT_MARK = {
  conc: { c: 0x1c1915, a: 0.55, life: 2.6, w: 1, soft: 0.6, streak: 0.75 },
  sand: { c: 0x4a321b, a: 0.55, life: 3.2, w: 1.15, soft: 0.75, streak: 0.6 },
  snow: { c: 0x5a78a6, a: 0.5, life: 3.6, w: 1.2, soft: 0.7, streak: 0.5 },
  ice: { c: 0xbfe6ff, a: 0.32, life: 2.4, w: 0.85, soft: 0.5, streak: 0.85, add: true },
  metal: { c: 0x141518, a: 0.5, life: 2.2, w: 0.9, soft: 0.5, streak: 0.85 },
  water: { c: 0xeef6ff, a: 0.4, life: 2.2, w: 1.35, soft: 0.9, streak: 0.6, core: 0.1 },
};
// 戰車腳的車痕（tankTrail）：比滑行的痕跡濃、留得久、邊緣硬；bars＝橫的履帶齒紋（水面上是沒有齒紋的白色尾跡）
const TK_MARK = {
  conc: { c: 0x15130f, a: 0.6, life: 6, w: 1, soft: 0.3, streak: 0.8, bars: true },
  sand: { c: 0x3a2714, a: 0.7, life: 9, w: 1.05, soft: 0.35, streak: 0.85, bars: true },
  snow: { c: 0x4a6690, a: 0.62, life: 10, w: 1.05, soft: 0.35, streak: 0.85, bars: true },
  ice: { c: 0xbfe6ff, a: 0.3, life: 4, w: 0.9, soft: 0.3, streak: 0.7, bars: true, add: true },
  metal: { c: 0x101113, a: 0.42, life: 4, w: 0.95, soft: 0.3, streak: 0.75, bars: true },
  water: { c: 0xeef6ff, a: 0.38, life: 2.4, w: 1.4, soft: 0.9, streak: 0.6, core: 0.1, shrink: 0.4 },
};
// 戰車腳的塵雲（tankTrail）：顏色與濃度依地面材質
const TK_DUST = {
  conc: { c: 0xb4ada2, a: 0.55 },
  sand: { c: 0xf0d4a0, a: 0.7 },
  snow: { c: 0xf4f8ff, a: 0.65 },
  ice: { c: 0xe4f4ff, a: 0.35 },
  metal: { c: 0x9a9da2, a: 0.22 },
  water: { c: 0xf2f8ff, a: 0.4 },
};

Object.assign(MechEntity.prototype, {
  // move／remoteUpdate 在動作與 IK 之後呼叫
  trailsTick(dt) {
    const g = this.game,
      m = this.model;
    if (!g || !g.fx || !g.fx.ribbons || !m || !m.arms || this.dead || !(dt > 0)) return;
    if (this.mesh && !this.mesh.visible) return;
    const R = g.fx.ribbons,
      k = this.scale || 1;
    // ----- 履帶的載具（裝甲車）：和戰車腳同一套車痕與揚塵（履帶在 legsG 的 x＝±1.6、寬 0.8、長 4.1，render/vehicle-models.js） -----
    if (m.vehicle) {
      if (m.type === 'tank' && m.legsG && !this.flying) {
        if (!m.tkC)
          m.tkC = { node: m.legsG, x: [-1.6, 1.6], hw: 0.4, y: 0, z0: -1.85, z1: 1.85, zc: 0, pitch: 0.42 };
        this.tankTrail(dt, k);
      }
      return;
    }
    // ----- 刀光 -----
    const bt = this.bladeT || (this.bladeT = {});
    for (const s of ['l', 'r']) {
      const w = this.weapons && this.weapons[SLOT[s]];
      const a = m.arms[s];
      if (!w || w.dropped || !w.def || !w.def.combo || !a || !a.bladeTip) continue;
      a.bladeRef.updateWorldMatrix(true, false);
      _b.copy(a.bladeTip).applyMatrix4(a.bladeRef.matrixWorld);
      _a.copy(a.bladeBase).applyMatrix4(a.bladeRef.matrixWorld);
      const prev = bt[s] || (bt[s] = new THREE.Vector3().copy(_b));
      const sp = prev.distanceTo(_b) / dt;
      prev.copy(_b);
      const key = this.id + 'b' + s;
      // 渲染風格的「刀光」（slash，docs/zzz-style-design.md）：顏色更飽和、更亮、留得更久
      const sl = (g.styleP && g.styleP.slash) || 0;
      if (sp > BLADE_V * k)
        R.push(key, _a, _b, {
          color: sl > 0 ? slashColor(w.def.color || 0xbfe8ff, sl) : w.def.color || 0xbfe8ff,
          opacity: 0.75 + 0.25 * sl,
          life: 0.18 * (1 + 0.9 * sl),
          max: 14 + Math.round(10 * sl),
          additive: true,
          edge: 0.15,
        });
      else if (sp < BLADE_V * 0.4 * k) R.cut(key);
    }
    // ----- 戰車腳：履帶的車痕、沿路揚塵、地面材質的效果 -----
    if (m.type === 'tank') {
      this.tankTrail(dt, k);
      return;
    }
    // ----- 地面的推進氣流帶（動漫風：亮的氣流＋依地面材質的痕跡＋沿路揚塵） -----
    const an = m.an;
    if (!an || !m.legs || !m.legs.length) return;
    const legged = m.type === 'biped' || m.type === 'reverse' || m.type === 'quad'; // 四足也有（2026-12-03）
    const hv = Math.hypot(this.vel.x, this.vel.z);
    const on =
      this.grounded && legged && hv > 6 * (this.dk || 1) && (an.gW > 0.5 || an.qW > 0.3 || an.skid > 0.05);
    const gy = this.pos.y + 0.05 * k;
    // 停下（或離地）時換一組 key：舊的帶子不切斷、照壽命自然淡出，下次滑行另起一條
    if (on) {
      this.groundTrail(dt, an, hv, k);
      this.gtOn = true;
    } else if (this.gtOn) {
      this.gtOn = false;
      this.gtSeg = (this.gtSeg || 0) + 1;
    }
    // ----- 腳印與揚塵：滑停開始、急煞車開始、重落地 -----
    const skid0 = an.skid > 0.3 && !(this.fxSkid > 0.3);
    this.fxSkid = an.skid;
    const brake0 = an.bW > 0.5 && !(this.fxBrake > 0.5);
    this.fxBrake = an.bW;
    const land0 =
      this.grounded && this.landT !== undefined && this.landT <= dt + 1e-4 && (this.landV || 0) > 10;
    if (legged && this.grounded && (skid0 || brake0 || land0)) {
      const sfx = g.ctrl.mechFx !== 'simple' && this.mvSurf; // 地面材質的效果（entities/mech-vfx.js）
      for (const L of m.legs) {
        L.foot.getWorldPosition(_f);
        _f.y = gy;
        g.fx.dust(_f.clone(), land0 ? 1.3 : 0.9, land0 ? 7 : 5);
        this.footPrint(_f);
        if (sfx) this.mvSurf(_f, land0 ? 1 : 0.7, land0 ? 1.6 : 1);
      }
      // 重落地（含下劈）：貼地的衝擊環與地面的裂痕
      if (sfx && land0 && this.landV > 14) this.mvLandRing();
    }
  },
  // 滑行中每格：每隻腳兩條貼地的帶子（fx/trail.js 的地面模式）與沿路的揚塵（docs/mech-animation.md 的「地面的推進氣流帶」）
  //   氣流：短（GT_JET.life）、加色、帶推進器的顏色，條紋往後流
  //   痕跡：2～4 秒、一般混合、依地面材質（GT_MARK），條紋固定在地上、越舊越窄
  //   每個邊點各自貼地形（groundAt；水裡也貼著腳下的地面），斜坡與高低不平的地面也貼得住
  groundTrail(dt, an, hv, k) {
    const g = this.game,
      m = this.model,
      R = g.fx.ribbons,
      w = g.world;
    _r.set(this.vel.z, 0, -this.vel.x);
    if (_r.lengthSq() > 1e-6) _r.normalize();
    const qb = Math.min(1, an.qW || 0),
      skid = Math.min(1, an.skid || 0);
    // 越快越寬、越濃；QB 起步最寬，之後收窄
    const sp = Math.min(1, hv / (Math.max(8, (this.stats && this.stats.speed) || 20) * 1.6));
    const seg = ':' + (this.gtSeg || 0);
    const camD = g.camera ? g.camera.position.distanceTo(this.pos) : 0;
    const dustOn = g.ctrl.mechFx !== 'simple' && camD < GT_DUST_D * (g.fx.k || 1) && this.mvSurf;
    const jc = jetColor(this.mvCol != null ? this.mvCol : this.isPlayer ? 0x8fe8ff : 0xffb060);
    m.legs.forEach((L, i) => {
      L.foot.getWorldPosition(_f);
      const surf = g.surfAt ? g.surfAt(_f.x, _f.z, this.pos.y) : 'conc';
      const M = GT_MARK[surf] || GT_MARK.conc;
      // ---- 氣流 ----
      const hj = (0.24 + 0.1 * sp + 0.2 * qb + 0.06 * skid) * k;
      this.gtEdge(w, _f, hj, k, surf);
      R.push(this.id + 'j' + i + seg, _a, _b, {
        color: jc,
        opacity: (0.26 + 0.14 * sp + 0.2 * qb) * (surf === 'water' ? 0.7 : 1),
        life: 0.16 + 0.08 * qb,
        max: 16,
        additive: true,
        shrink: 0.9,
        ground: { soft: 0.9, streak: 0.9, freq: 7, along: 1.6, flow: 6, core: 0.25, k },
      });
      // ---- 痕跡（key 帶地面材質：換材質時另起一條，舊的自然淡出） ----
      const hm = (0.26 + 0.08 * sp + 0.1 * skid) * k * M.w;
      this.gtEdge(w, _f, hm, k, surf);
      R.push(this.id + 'm' + i + seg + surf, _a, _b, {
        color: M.c,
        opacity: M.a * (0.75 + 0.25 * sp + 0.3 * skid),
        life: M.life,
        max: 80,
        additive: !!M.add,
        shrink: 0.45,
        minD: 0.8 * k,
        ground: { soft: M.soft, streak: M.streak, freq: 10, along: 0.9, flow: 0, core: M.core || 0, k },
      });
      // ---- 沿路揚塵：往後、往外踢 ----
      if (dustOn) {
        const T = this.gtDust || (this.gtDust = []);
        T[i] = (T[i] || 0) - dt * (8 + 8 * sp + 14 * qb + 10 * skid);
        if (T[i] <= 0) {
          T[i] = 1;
          _a.set(_f.x, _a.y, _f.z);
          _b.copy(this.vel).multiplyScalar(-0.18);
          _b.y = 1.2 * k;
          _b.addScaledVector(_r, (i % 2 ? -1 : 1) * 1.2 * k);
          if (!g.fx.skip(_a, 1))
            emitPreset(g.fx.g, 'g_' + surf, _a, { S: k * (0.7 + 0.4 * qb), n: 0.8, vel: _b });
        }
      }
    });
  },
  // 帶子的兩個邊點（_a、_b）：腳的位置往左右 hw，各自貼地形並稍微抬起
  gtEdge(w, f, hw, k, surf) {
    const top = this.pos.y + 1.2 * k,
      lift = 0.06 * k;
    _a.set(f.x + _r.x * hw, 0, f.z + _r.z * hw);
    _b.set(f.x - _r.x * hw, 0, f.z - _r.z * hw);
    for (const p of [_a, _b]) {
      let y = this.pos.y;
      if (w) {
        y = w.groundAt(p.x, p.z, top);
        // 離機體的腳太遠（懸崖邊、物件邊緣）時照機體的高度
        if (Math.abs(y - this.pos.y) > 0.9 * k) y = this.pos.y;
        // 水面上不再抬到水面：淺水裡看得到腳，抬上去的帶子會浮在小腿／膝蓋的高度、對不到腳底（2026-11-24 使用者回報）
      }
      p.y = y + lift;
    }
  },
  // 戰車腳（2026-12-03 使用者回報：移動時地面沒有車痕與煙塵）：兩條履帶各一條貼地的車痕（橫的履帶齒紋，
  // 依地面材質；水面上是白色的尾跡）、履帶後端往後踢的揚塵與地面材質的效果（沙、雪、水花），QB／急煞的大團揚塵，
  // 重落地的揚塵與衝擊環。只有外觀，各端自己算（emitPreset 不轉送）
  tankTrail(dt, k) {
    const g = this.game,
      m = this.model,
      w = g.world,
      an = m.an || {};
    const C = this.tkContact(m);
    if (!C) return;
    const hv = Math.hypot(this.vel.x, this.vel.z),
      dk = this.dk || 1;
    const fxOn = g.ctrl.mechFx !== 'simple';
    const camD = g.camera ? g.camera.position.distanceTo(this.pos) : 0;
    const near = fxOn && camD < GT_DUST_D * (g.fx.k || 1);
    const qb = Math.min(1, an.qW || 0),
      skid = Math.min(1, an.skid || 0);
    const E = C.node.matrixWorld.elements;
    const sc = Math.hypot(E[0], E[1], E[2]) || 1;
    // 重落地：兩條履帶下一起揚起一大團、衝擊環
    const land0 =
      this.grounded && this.landT !== undefined && this.landT <= dt + 1e-4 && (this.landV || 0) > 10;
    if (land0 && near) {
      for (const x of C.x) {
        _f.set(x, C.y, C.zc).applyMatrix4(C.node.matrixWorld);
        _f.y = this.pos.y + 0.05 * k;
        this.mvSurf(_f, 1.2, 1.8);
      }
      if (this.landV > 14) this.mvLandRing();
    }
    // QB 起步／滑停／急煞：履帶下噴一大團（開始的那一格）
    const burst0 =
      (an.skid > 0.3 && !(this.fxSkid > 0.3)) ||
      (an.bW > 0.5 && !(this.fxBrake > 0.5)) ||
      (qb > 0.3 && !(this.fxQb > 0.3));
    this.fxSkid = an.skid;
    this.fxBrake = an.bW;
    this.fxQb = qb;
    const on = this.grounded && hv > 1.5 * dk;
    if (!on) {
      if (this.gtOn) {
        this.gtOn = false;
        this.gtSeg = (this.gtSeg || 0) + 1;
      }
      return;
    }
    this.gtOn = true;
    const sp = Math.min(1, hv / (Math.max(8, (this.stats && this.stats.speed) || 20) * 1.2));
    const seg = ':' + (this.gtSeg || 0);
    _r.set(this.vel.z, 0, -this.vel.x).normalize();
    // 後端＝往移動方向的反方向那一端（倒車時是前端）
    _a.set(0, 0, C.z0).applyMatrix4(C.node.matrixWorld);
    _b.set(0, 0, C.z1).applyMatrix4(C.node.matrixWorld);
    const zKick = (_a.x - _b.x) * this.vel.x + (_a.z - _b.z) * this.vel.z < 0 ? C.z0 : C.z1;
    const hw = C.hw * sc;
    const T = this.gtDust || (this.gtDust = []);
    C.x.forEach((x, i) => {
      _f.set(x, C.y, C.zc).applyMatrix4(C.node.matrixWorld);
      const surf = g.surfAt ? g.surfAt(_f.x, _f.z, this.pos.y) : 'conc';
      const M = TK_MARK[surf] || TK_MARK.conc;
      // ---- 車痕（key 帶地面材質：換材質時另起一條，舊的自然淡出） ----
      this.gtEdge(w, _f, hw * M.w, k, surf);
      g.fx.ribbons.push(this.id + 't' + i + seg + surf, _a, _b, {
        color: M.c,
        opacity: M.a * (0.8 + 0.2 * sp + 0.25 * skid),
        life: M.life,
        max: 120,
        additive: !!M.add,
        shrink: M.shrink || 0,
        minD: 0.5 * dk * k,
        ground: {
          soft: M.soft,
          streak: M.streak,
          freq: 5,
          along: M.bars ? -1 / Math.max(0.2, (C.pitch * sc) / k) : 0.8,
          flow: 0,
          core: M.core || 0,
          k,
        },
      });
      if (!near) return;
      // ---- 履帶後端往後、往上踢的揚塵 ----
      _f.set(x, C.y, zKick).applyMatrix4(C.node.matrixWorld);
      _f.y = this.pos.y + 0.1 * k;
      if (burst0) this.mvSurf(_f, 1, 1.5);
      T[i] = (T[i] || 0) - dt * (5 + 11 * sp + 14 * qb + 10 * skid);
      if (T[i] > 0) return;
      T[i] = 1;
      if (g.fx.skip(_f, 1)) return;
      _b.copy(this.vel).multiplyScalar(-0.12);
      _b.y = (1 + 0.8 * sp) * k;
      _b.addScaledVector(_r, (i ? -1 : 1) * 0.8 * k);
      emitPreset(g.fx.g, 'g_' + surf, _f, { S: k * (0.8 + 0.5 * sp + 0.4 * qb), n: 0.9, vel: _b });
      // 塵雲：履帶後面慢慢擴散、飄起來的一團（越快越大；水面上是水霧、金屬地板很淡）
      const D = TK_DUST[surf] || TK_DUST.conc;
      if (!D.a) return;
      const K = g.fx.k || 1,
        r = (1.4 + 1.6 * sp + qb) * K * k;
      g.fx.g.sm.emit({
        p: _f.clone().addScaledVector(_r, (i ? -1 : 1) * 0.3 * hw),
        v: _b.clone().setY(rnd(0.6, 1.4) * K * k),
        drag: 1.6,
        life: rnd(1.1, 1.8) * (0.8 + 0.4 * sp),
        s0: r * 0.5,
        s1: r * 1.7,
        c0: D.c,
        a: D.a * (0.55 + 0.45 * sp),
        cell: pickCell(FXG.smoke),
        rot: frand() * 6.28,
        rv: rnd(-0.8, 0.8),
      });
    });
  },
  // 戰車腳的兩條履帶在下半身區塊座標裡的位置（命中外框 rig.hb 的腳部區塊，換模型時重算）：
  // x＝左右履帶的中線、hw＝半寬、y＝底面、z0／z1＝前後兩端、zc＝中間、pitch＝履帶齒的間距
  tkContact(m) {
    if (m.tkC !== undefined) return m.tkC;
    const h = (m.hb || []).find((b) => b.ok && /^legs\//.test(b.slot));
    if (!h) return null; // 外框還沒量（第一格）：下一格再試
    const W = h.max.x - h.min.x,
      cx = (h.max.x + h.min.x) / 2;
    const tw = W * 0.24;
    let pitch = (h.max.z - h.min.z) * 0.06;
    // 程式模型的履帶：照履帶片的實際間距
    const P = m.tank && m.tank.parts;
    if (P && P.tracks && P.tracks[0] && P.tracks[0].n) {
      const t = P.tracks[0];
      let L = 0;
      for (let i = 0; i < t.pts.length; i++) {
        const p = t.pts[i],
          q = t.pts[(i + 1) % t.pts.length];
        L += Math.hypot(q[0] - p[0], q[1] - p[1]);
      }
      const s = m.tank.g.matrixWorld.elements,
        e = h.node.matrixWorld.elements;
      pitch = ((L / t.n) * Math.hypot(s[0], s[1], s[2])) / (Math.hypot(e[0], e[1], e[2]) || 1);
    }
    return (m.tkC = {
      node: h.node,
      x: [cx - W / 2 + tw / 2, cx + W / 2 - tw / 2],
      hw: tw / 2,
      y: h.min.y,
      z0: h.min.z + (h.max.z - h.min.z) * 0.1,
      z1: h.max.z - (h.max.z - h.min.z) * 0.1,
      zc: (h.min.z + h.max.z) / 2,
      pitch,
    });
  },
  // 腳印：貼地的暗色橢圓，6 秒後淡出
  footPrint(p) {
    const g = this.game;
    for (const d of PRINTS) if (!d.parent) PRINTS.delete(d);
    if (PRINTS.size >= PRINT_MAX || g.fx.skip(p, 1)) return;
    const k = this.scale || 1;
    const d = new THREE.Mesh(
      g.fx.discGeo,
      new THREE.MeshBasicMaterial({
        color: 0x14120f,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    );
    d.position.copy(p);
    d.rotation.order = 'YXZ';
    d.rotation.y = this.yaw + (this.model.legsG ? this.model.legsG.rotation.y : 0);
    d.rotation.x = -Math.PI / 2;
    d.scale.set(0.25 * k, 0.45 * k, 1);
    d.userData.noFade = true;
    PRINTS.add(d);
    g.fx.add(d, 6, (e, t) => {
      e.mesh.material.opacity = 0.32 * (t < 0.6 ? 1 : (1 - t) / 0.4);
    });
  },
});

// 氣流的顏色：推進器的顏色往白色靠（動漫的亮線）
const _jc = new THREE.Color(),
  _jw = new THREE.Color(0xffffff);
function jetColor(hex) {
  return _jc.set(hex).lerp(_jw, 0.3).getHex();
}
// 刀光的顏色依風格加飽和、提亮（色相不變）
const _hsl = { h: 0, s: 0, l: 0 };
const _sc = new THREE.Color();
function slashColor(hex, k) {
  _sc.set(hex).getHSL(_hsl);
  _sc.setHSL(_hsl.h, Math.min(1, _hsl.s + (1 - _hsl.s) * 0.85 * k), _hsl.l + (0.62 - _hsl.l) * 0.6 * k);
  return _sc.getHex();
}
