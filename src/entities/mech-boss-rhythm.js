// ============================================================
//  Boss 的攻勢節奏（docs/boss-pressure-design.md 的 D5；2026-12-02）
//  以前 Boss 每一招之後是平均分布的隨機冷卻，整場沒有起伏。現在每隻 Boss 照這個循環：
//    壓迫 press（連續出招、間隔很短）→ 換位 reset（拉開、繞、只用遠程）→ 喘息 rest（明顯不出手，玩家的輸出時間）→ 壓迫…
//  型態越後面壓迫越長、喘息越短。
//  - 機獸（mech-beast.js）照招數：壓迫＝連續 n 招近戰（中間 0.1～0.3 秒、玩家失衡時立刻接），同時可以開遠程；
//    換位與喘息不出近戰，喘息連遠程也不放。
//  - 其他 Boss 照時間：壓迫時 AI 的時間 ×PR_TEMPO（冷卻、預警、移動都變快），喘息時 ×REST_TEMPO（bossTempo 乘上 prTempo）。
//  只在房主／單機、有刁鑽度的 Boss（tierOn）。房主遷移後從壓迫重新開始。mixin：不能 export。
// ============================================================
import { clamp, rnd } from '../core/math.js';
import { DS, MS } from '../core/scale.js';
import { MechEntity } from './mech-entity.js';

const PRESS_N = [
  [2, 3],
  [3, 4],
  [3, 5],
]; // 機獸：每一輪壓迫連續幾招（依型態）
const PRESS_T = [
  [5, 7],
  [6, 8],
  [7, 10],
]; // 其他 Boss：壓迫幾秒
const RESET_T = [0.9, 0.5]; // 換位幾秒 [基本, 隨機再加]
const REST_T = [2.6, 2.0, 1.5]; // 喘息幾秒（依型態；刁鑽度越高越短）
const PR_TEMPO = [1.25, 1.35, 1.45]; // 其他 Boss：壓迫時的節奏倍率（依型態）
const REST_TEMPO = 0.5;

Object.assign(MechEntity.prototype, {
  prOn() {
    return this.isBoss && this.tierOn() && !this.game.airMode;
  },
  prPhase() {
    return Math.min(3, Math.max(1, (this.bossPhase && this.bossPhase()) || 1));
  },
  prState() {
    if (!this.pr) this.pr = { st: 'press', T: 0, n: 0, init: false };
    const P = this.pr;
    if (!P.init) {
      P.init = true;
      this.prEnter('press');
    }
    return P;
  },
  prEnter(st) {
    const P = this.pr,
      ph = this.prPhase() - 1;
    P.st = st;
    if (st === 'press') {
      P.n = Math.round(rnd(PRESS_N[ph][0], PRESS_N[ph][1]));
      P.T = rnd(PRESS_T[ph][0], PRESS_T[ph][1]);
    } else if (st === 'reset') P.T = RESET_T[0] + Math.random() * RESET_T[1];
    else {
      const tier = Math.min(8, Math.max(1, this.bossTier() || 4));
      P.T = REST_T[ph] * (1.12 - 0.03 * tier);
    }
  },
  // updateAI 每格（實際的 dt，不乘節奏）
  prTick(dt) {
    if (!this.prOn()) return;
    const P = this.prState();
    if (!this.canAct()) return; // 失衡中不計時
    P.T -= dt;
    if (this.ai === 'beast') {
      // 機獸的壓迫照招數（prMoveDone）；時間只是上限（追不到目標時不要一直壓）
      if (P.st === 'press' && P.T > -6) return;
    }
    if (P.T > 0) return;
    this.prEnter(P.st === 'press' ? 'reset' : P.st === 'reset' ? 'rest' : 'press');
  },
  // 機獸：一招近戰放完
  prMoveDone() {
    if (!this.prOn()) return;
    const P = this.prState();
    if (P.st !== 'press') return;
    P.n--;
    if (P.n <= 0) this.prEnter('reset');
  },
  prIs(st) {
    return !!(this.pr && this.prOn() && this.pr.st === st);
  },
  // 反制「繞圈」：迫擊砲彈打在目標前進方向的前面（依飛行時間預判），n 發沿路線排開
  b3Lead(pl, n) {
    const g = this.game,
      dm = this.b3Dm();
    for (let i = 0; i < n; i++)
      g.later(i * 0.22, () => {
        if (this.dead || pl.dead) return;
        const d = Math.hypot(pl.pos.x - this.pos.x, pl.pos.z - this.pos.z);
        const T = clamp(1.5 + d / (60 * DS), 1.6, 2.8) + i * 0.3;
        const tp = pl.pos.clone();
        tp.x += pl.vel.x * T;
        tp.z += pl.vel.z * T;
        g.mortarShot(this, tp, { dmg: 420 * dm, im: 700 * dm, R: 5 * MS });
      });
  },
  // 其他 Boss 的節奏倍率（bossTempo 乘上）
  prTempo() {
    if (this.ai === 'beast' || !this.pr || !this.prOn()) return 1;
    const st = this.pr.st;
    return st === 'press' ? PR_TEMPO[this.prPhase() - 1] : st === 'rest' ? REST_TEMPO : 1;
  },
});
