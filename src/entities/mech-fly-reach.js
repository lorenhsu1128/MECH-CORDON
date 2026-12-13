// ---------- MechEntity 擴充：飛行的敵人，玩家一直打不到時降低高度、靠近 ----------
// 2026-12-13 使用者回報：軌道衛星卡在高空打不到、區段清不掉。懸浮的一般敵人（衛星、無人機…）
// 一段時間（FR.IDLE 秒）沒被玩家打中，就慢慢降低懸浮高度、縮短保持的距離（fr 0 → 1）；
// 被打中之後再慢慢回到原本的高度與距離。Boss、部位、空域的敵人不套用。房主／單機（updateAI）；
// 高度與位置隨快照同步，客機不用另外算。
import { MechEntity } from './mech-entity.js';
import { clamp } from '../core/math.js';

const FR = {
  IDLE: 10, // 幾秒沒被玩家打中開始降低
  DOWN: 4, // 降到最低要幾秒
  UP: 15, // 被打中之後幾秒回到原本
  H: 0.7, // 最低時懸浮高度少幾成
  HMIN: 2.5, // 懸浮高度的下限（×dk）
  W: 0.5, // 最低時保持的距離少幾成
  R: 70, // 目標在這個距離（×dk）內才算交戰中
};

Object.assign(MechEntity.prototype, {
  flyReachOn(pl) {
    const g = this.game;
    return (
      this.team === 'enemy' &&
      !this.isBoss &&
      this.ai !== 'part' &&
      this.ai !== 'objective' &&
      !g.airMode &&
      this.airAlt === undefined &&
      !!pl &&
      !pl.dead &&
      !!pl.pilotEnt &&
      pl.pilotEnt() &&
      pl.pos.distanceTo(this.pos) < FR.R * this.dk
    );
  },
  flyReachTick(dt, pl) {
    const s = this.aiState;
    if (this.frW0 === undefined) {
      this.fr = 0;
      this.frW0 = s.want;
      this.frT0 = this.t;
    }
    const on = this.flyReachOn(pl);
    if (!on) this.frT0 = this.t; // 沒在交戰：不累積
    const idle = this.t - Math.max(this.plHitT ?? -1e9, this.frT0);
    if (on && idle > FR.IDLE) this.fr = Math.min(1, this.fr + dt / FR.DOWN);
    else if (idle < FR.IDLE) this.fr = Math.max(0, this.fr - dt / FR.UP);
    s.want = this.frW0 * (1 - FR.W * this.fr);
  },
  // move 的懸浮高度
  flyHoverH() {
    const f = this.fr || 0;
    if (!f) return this.hoverH;
    return Math.max(Math.min(this.hoverH, FR.HMIN * this.dk), this.hoverH * (1 - FR.H * clamp(f, 0, 1)));
  },
});
