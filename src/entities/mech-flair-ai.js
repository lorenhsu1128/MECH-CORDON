// 敵人也會用人形機甲的情境動作（docs/mech-flair-design.md 第 4 期）：MechEntity 的擴充（mixin，不 export）
//   對象＝人形（二足、逆足）的具名 AC、精英、敵對 AC、機甲型 Boss、HOPLITE／MAULER（flairAIOn）
//   踢擊（1）：目標貼得很近、失衡中或正在出招的收招 → 前踢；突擊推進衝過去時 → 推進踢
//   抓取與投擲（2）：目標失衡、就在面前 → 抓起來丟（只抓本機的玩家與電腦的機體：客機的玩家自己在預測移動）
//   受身（5）：失衡快結束、被打飛在空中 → 依技巧的機率受身
//   蹬牆跳（7）：空中往下掉、旁邊有牆 → 蹬牆跳回去
//   翻越（10）：QB／突擊推進中朝中等高度的障礙、移動時卡住 → 翻過去
//   判定都在房主／單機（updateAI 只在那裡跑）。
import { MechEntity } from './mech-entity.js';

// 每秒的機率（×技巧）與冷卻（秒）
const FA = {
  kickR: 5.5, // 踢擊的距離（倍 dk，加在兩台的半徑上）
  kickP: 0.5,
  kickStagP: 2.5, // 目標失衡中：很快就踢
  kickCd: 6,
  grabR: 4.5,
  grabP: 1.2,
  grabCd: 12,
  ukP: 0.55, // 一次失衡受身的機率（×技巧；具名 AC 與 Boss 多一些）
  wkP: 0.7, // 一次下落蹬牆的機率
  stuckVault: 0.35, // 卡住多久之後試著翻越
};

Object.assign(MechEntity.prototype, {
  flairAIOn() {
    const g = this.game;
    if (this.pilotEnt() || this.remote || g.pvp || this.cine || this.team !== 'enemy') return false;
    if (!this.flairOn() || !this.kickOk() || !this.model.arms) return false;
    const m = this.model;
    if (!(m.type === 'biped' || m.type === 'reverse')) return false;
    const et = String(this.etype || '');
    return !!(
      this.ace ||
      this.ai === 'ac' ||
      this.isElite ||
      this.isBoss ||
      et.startsWith('hoplite') ||
      et.startsWith('mauler')
    );
  },
  // 擲骰（動作展示的 faForce＝一定成功）
  faRoll() {
    return this.faForce ? -1 : Math.random();
  },
  flairSkill() {
    return Math.min(1.4, Math.max(0.4, (this.aiSkill || 1) * (this.ace || this.isBoss ? 1.25 : 1)));
  },
  // updateAI（選好目標之後）
  flairAITick(dt, pl) {
    if (this.faOn === undefined || this.faCk !== this.model) {
      this.faCk = this.model;
      this.faOn = this.flairAIOn();
    }
    if (!this.faOn) return;
    const only = this.faOnly; // 動作展示：只做這一項
    const sk = this.flairSkill(),
      dk = this.dk;
    // 受身：失衡快結束、被打飛在空中（一次失衡只試一次）
    if (this.staggerT > 0 || (this.react && !this.grounded)) {
      const R = this.react;
      const air = !this.grounded && R && (R.k === 'blow' || R.k === 'launch' || R.k === 'slam');
      if (!this.faUk && (!only || only === 'ukemi') && ((this.staggerT > 0 && this.staggerT < 0.8) || air)) {
        this.faUk = true;
        if (this.faRoll() < FA.ukP * sk && this.en >= this.stats.parts.booster.qbCost) {
          this.en -= this.stats.parts.booster.qbCost;
          this.ukemiGo(air);
          const g = this.game;
          if (g.net && g.net.role === 'host') g.netEv({ t: 'ukm', i: this.id, a: air ? 1 : 0 });
        }
      }
      return;
    }
    this.faUk = false;
    // 空中：往下掉、旁邊有牆＝蹬牆跳（jumpMove 讀 aiWkQ）
    if (!this.grounded) {
      if (this.vel.y < -2 * dk && !this.faWk && (!only || only === 'wk') && this.game.world) {
        this.faWk = true;
        if (this.faRoll() < FA.wkP * sk && this.wallNormal(this.game.world)) this.aiWkQ = true;
      }
      return;
    }
    this.faWk = false;
    if (
      !pl ||
      pl.dead ||
      !this.canAct() ||
      this.melee.active ||
      this.kick ||
      this.grab ||
      this.clash ||
      this.sxe
    )
      return;
    const t = this.t;
    const dx = pl.pos.x - this.pos.x,
      dz = pl.pos.z - this.pos.z,
      d = Math.hypot(dx, dz);
    const near = (this.radius || 1.5 * dk) + (pl.radius || 1.5 * dk);
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    const front = d > 0.01 ? (dx * fx + dz * fz) / d : 1;
    // 抓取與投擲：目標失衡、就在面前
    if (
      (!only || only === 'grab') &&
      pl.staggerT > 0 &&
      d < near + FA.grabR * dk &&
      front > 0.5 &&
      (this.faGrabCd || 0) < t &&
      Math.abs(pl.pos.y - this.pos.y) < 3 * dk &&
      !(pl.pilotEnt() && pl !== this.game.player) && // 客機的玩家：自己在預測移動，不抓
      this.grabOk(pl) &&
      this.faRoll() < dt * FA.grabP * sk
    ) {
      this.faGrabCd = t + FA.grabCd;
      const slot = this.weapons.rarm && this.weapons.rarm.def.type === 'melee' ? 'rarm' : 'larm';
      this.grabStart(slot, pl);
      return;
    }
    // 踢擊：貼得很近（失衡中的很快就踢）、突擊推進衝過去時推進踢
    if ((this.faKickCd || 0) < t && front > 0.6 && (!only || only === 'kick')) {
      const close = d < near + FA.kickR * dk;
      const busy = pl.staggerT > 0 || (pl.melee && pl.melee.active && pl.melee.t > 0.3);
      const p = busy ? FA.kickStagP : FA.kickP;
      if ((close || (this.abT > 0 && d < 30 * dk)) && this.faRoll() < dt * p * sk) {
        this.faKickCd = t + FA.kickCd * (0.7 + Math.random() * 0.6);
        this.kickQ = true;
      }
    }
  },
});
