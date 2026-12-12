// ============================================================
//  人形機甲的情境動作（docs/mech-flair-design.md）：依機體自己的狀態與周圍的環境決定動作層要演什麼——
//  機型的個性、落地的變化（高速落地接滑行、重落地的三點著地、推進中落地的翻滾）…
//  flairAnim 每格由 animExtra 呼叫（房主的 move 與客機的 remoteUpdate 都會到），回傳 animateMech 的 st.fl／st.pc。
//  只用每一端都有的資料（位置、速度、落地）算，所以不同步；特效一律用不轉送的（emitPreset、crater）。
// ============================================================
import { clamp } from '../core/math.js';
import { FLAIR_CLIPS } from '../render/flair-clips.js';
import { MechEntity } from './mech-entity.js';

const _p = new THREE.Vector3();
// 自動化測試與截圖工具（scripts/flair-shots.js 的 --set）：直接改片段的數值試姿勢
if (typeof window !== 'undefined' && /[?&]test\b/.test(window.location.search))
  window.__flairClips = FLAIR_CLIPS;
// 落地的速度門檻（landV：舊尺度的 m/s；二足從跳躍的最高點落下約 19、逆足約 27）
const ROLL_V = 16, // 推進／QB 中落地：翻滾
  SLIDE_V = 10, // 高速落地：接滑行
  HARD_V = 31, // 幾乎垂直的重落地：三點著地
  ROLL_CD = 2.5; // 翻滾的間隔（秒；連續落地時其餘的接滑行）

Object.assign(MechEntity.prototype, {
  // 人形（二足、逆足）的機甲才有
  flairOn() {
    const m = this.model;
    return !!(
      m &&
      !m.vehicle &&
      !this.isProp &&
      !this.opts.modelKind &&
      (m.type === 'biped' || m.type === 'reverse') &&
      m.legs &&
      m.legs.length &&
      m.lift
    );
  },
  // 機型的個性 [輕量, 重裝, 逆足]（0～1）：看腳部零件，其他的看整台的重量；外殼的機體有自己的運動，不套
  flairKind() {
    if (this.opts.shell || this.model.mot) return null;
    const legs = this.asm && this.asm.legs;
    const h = clamp((((this.stats && this.stats.weight) || 26000) - 18000) / 24000, 0, 1);
    const rv = this.model.type === 'reverse' ? 1 : 0;
    // 輕量只看腳部零件（標準的機體本來就不重，照重量會全部變成輕量）；重裝另外看整台的重量
    const lt = legs === 'l_bp2' ? 1 : 0;
    const hv = legs === 'l_hv' ? 1 : rv || lt ? 0 : clamp((h - 0.6) / 0.3, 0, 1) * 0.8;
    return lt || hv || rv ? [lt, hv, rv] : null;
  },
  flairAnim() {
    let F = this.fla;
    if (F === undefined || (F && F.model !== this.model))
      F = this.fla = this.flairOn()
        ? {
            model: this.model,
            t0: this.t,
            land0: this.landT === undefined ? 9 : this.landT, // 換模型時不把上一次的落地再算一次
            n: 0,
            rollT: 9,
            skT: 0,
            skE: 0,
            pc: null,
            fl: { pk: this.flairKind(), skid: null },
            pcO: { clip: null, ph: 0, mirror: false },
            res: { fl: null, pc: null },
          }
        : null;
    if (!F) return null;
    const dt = clamp(this.t - F.t0, 0, 0.1);
    F.t0 = this.t;
    F.fl.skid = null;
    F.rollT += dt;
    // 落地的那一格（landT 歸零）
    const lt = this.landT === undefined ? 9 : this.landT;
    if (lt < F.land0 - 1e-6 && this.grounded) this.flairLand(F);
    F.land0 = lt;
    // 接滑行：腳下的塵土與火花
    if (F.skT > 0) {
      F.skT -= dt;
      F.skE -= dt;
      if (this.grounded && F.skE <= 0 && this.mvSurf) {
        F.skE = 0.05;
        this.mvSurf(_p.copy(this.pos), 0.5, 0.7);
      }
    }
    // 動作片段的進度
    const P = F.pc;
    if (P) {
      P.t += dt;
      if (this.melee.active || this.staggerT > 0 || this.downed || !this.grounded || this.qbT > 0)
        F.pc = null;
      else {
        if (this.moving && P.t > P.T * 0.3) P.t += dt * 1.5; // 過了最低點之後有移動：加快站起來
        if (P.t >= P.T) F.pc = null;
      }
    }
    F.res.fl = F.fl;
    F.res.pc = null;
    if (F.pc) {
      F.pcO.clip = F.pc.clip;
      F.pcO.ph = clamp(F.pc.t / F.pc.T, 0, 1);
      F.pcO.mirror = F.pc.mirror;
      F.res.pc = F.pcO;
    }
    return F.res;
  },
  // 這隻手是空的（沒有武器、武器丟掉了）
  flairEmpty(slot) {
    const w = this.weapons && this.weapons[slot];
    return !w || w.dropped || !w.def || w.def.type === 'none' || w.def.id === 'w_fist';
  },
  // 播一個動作片段（FLAIR_CLIPS 的鍵）
  flairClip(F, key, mirror) {
    const clip = FLAIR_CLIPS[key];
    if (!clip) return;
    F.pc = { clip, key, t: 0, T: clip.T || 1, mirror: !!mirror };
  },
  // 落地的變化：依落下的速度與水平速度
  flairLand(F) {
    const v = this.landV || 0,
      sp = Math.max(1, this.stats.speed),
      hv = Math.hypot(this.vel.x, this.vel.z),
      hs = hv / sp;
    if (
      this.melee.active ||
      this.staggerT > 0 ||
      this.downed ||
      (this.sts && this.sts.carry) ||
      this.react ||
      this.evK || // 閃避的動作還在演（mech-dodge.js）
      this.air ||
      this.cine
    )
      return;
    const R = this.recoil,
      firing = !!(R && (R.l > 0.02 || R.r > 0.02));
    // 機體座標的移動方向（前、右）
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    const f = hv > 0.01 ? (this.vel.x * fx + this.vel.z * fz) / hv : 1,
      s = hv > 0.01 ? (this.vel.x * fz - this.vel.z * fx) / hv : 0;
    F.n++;
    if (v > HARD_V && hs < 0.5) {
      // 重落地：空著的那隻手撐地（三點著地）；兩手都拿著武器時不撐地、兩手往外張開。地面的裂痕、震動
      const er = this.flairEmpty('rarm'),
        el = this.flairEmpty('larm');
      if (er || el) this.flairClip(F, 'land3', er && el ? F.n & 1 : !er);
      else this.flairClip(F, 'land3w', F.n & 1);
      const g = this.game;
      if (g && g.fx && g.fx.crater) g.fx.crater(this.pos.x, this.pos.y, this.pos.z, 2.2 * (this.scale || 1));
      if (this.mvSurf) this.mvSurf(_p.copy(this.pos), 1.6, 1.5);
      if (this.isPlayer && g) {
        g.camShake = Math.max(g.camShake || 0, 0.14);
        if (g.rumble) g.rumble(0.6, 0.3, 160);
      }
      return;
    }
    if (
      v > ROLL_V &&
      hs > 0.7 &&
      (this.qbT > 0 || this.boost || hs > 1.15) &&
      !firing &&
      !this.evQ &&
      F.rollT > ROLL_CD
    ) {
      // 推進中落地：往移動的方向翻滾（借用閃避動作的通道，animExtra 馬上取走）
      this.evQ = { k: 'roll', f, s };
      F.rollT = 0;
      if (this.mvSurf) this.mvSurf(_p.copy(this.pos), 1, 1);
      return;
    }
    if (v > SLIDE_V && hs > 0.8) {
      // 高速落地：接滑行
      F.fl.skid = { f, s };
      F.skT = 0.4;
      F.skE = 0;
    }
  },
});
