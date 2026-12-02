// ============================================================
//  Boss 的目標選擇（docs/boss-pressure-design.md 的 A；2026-12-02 使用者定案：友軍保留一成）
//  以前 Boss 每格挑「最近的敵對單位」，僚機、召喚的友軍、友軍部隊貼近時 Boss 就轉頭打它們。
//  現在：主要目標一律是玩家（多人依仇恨在玩家之間分配：距離＋最近對 Boss 造成的傷害，要被超過 1.5 倍才換、
//  換了至少保持 HOLD 秒）；友軍只在「分心」的短時間裡被當成目標，時間比例約 ALLY_SHARE，
//  而且大招蓄力中、連段中不分心。部位與分身跟著本體的目標。沒有活著的玩家時才找最近的友軍。
//  只在房主／單機（updateAI）。mixin：不能 export。
// ============================================================
import { rnd } from '../core/math.js';
import { DS } from '../core/scale.js';
import { MechEntity } from './mech-entity.js';

const HOLD = 5; // 換了目標至少保持幾秒（多人）
const STICKY = 1.5; // 別的玩家的分數要超過目前目標的幾倍才換
const DMG_HALF = 6; // 對 Boss 造成的傷害的半衰期（秒）
const ALLY_SHARE = 0.1; // 友軍分到的時間比例（約等於攻擊的比例）
const DIV_T = [1.1, 0.5]; // 分心一次幾秒 [基本, 隨機再加]
const DIV_R = 70; // 友軍離 Boss 多遠以內才會分心（舊尺度 × DS）

Object.assign(MechEntity.prototype, {
  // 是否用這套選擇（實驗室、過場、地圖預覽、PvP、靶場照舊找最近的）
  bossAggroOn() {
    const g = this.game;
    return !g.pvp && !g.lab && !g.cine && !g.mapv && !g.range && !g.airMode;
  },
  // 被打（takeDamage，real＝這一下的傷害）：記在本體的仇恨上
  bossAggroHit(from, real) {
    const b = this.isBoss ? this : this.tierBoss && this.tierBoss();
    if (!b || !from || !from.pilotEnt || !from.pilotEnt()) return;
    const A = b.bag || (b.bag = b.bossAggroInit());
    const t = this.game.time || 0;
    const r = A.dmg.get(from.id);
    const v = r ? r.v * Math.pow(0.5, (t - r.t) / DMG_HALF) : 0;
    A.dmg.set(from.id, { v: v + real, t });
  },
  bossAggroInit() {
    return { tgt: null, hold: 0, div: null, divT: 0, next: rnd(4, 8), dmg: new Map() };
  },
  // updateAI 的目標：回傳實體（或 null）
  bossTarget(dt) {
    const g = this.game;
    // 部位、分身：跟著本體
    if (!this.isBoss) {
      const b = this.tierBoss && this.tierBoss();
      if (b && !b.dead && b.bag && b.bag.cur && !b.bag.cur.dead && !b.bag.cur.noLock) return b.bag.cur;
    }
    const A = this.bag || (this.bag = this.bossAggroInit());
    const pls = g.playersAlive().filter((p) => !p.noLock);
    if (!pls.length) {
      // 沒有活著的玩家：最近的友軍
      A.cur = this.bossNearest(g.allies);
      return A.cur;
    }
    // 主要目標（玩家之間）
    A.hold -= dt;
    if (!A.tgt || A.tgt.dead || A.tgt.noLock || !pls.includes(A.tgt)) {
      A.tgt = this.bossBestPlayer(pls, A);
      A.hold = HOLD;
    } else if (pls.length > 1 && A.hold <= 0) {
      const best = this.bossBestPlayer(pls, A);
      if (best !== A.tgt && this.bossScore(best, A) > this.bossScore(A.tgt, A) * STICKY) {
        A.tgt = best;
        A.hold = HOLD;
      } else A.hold = 1; // 每秒再看一次
    }
    // 分心：一陣子才一次，時間比例約 ALLY_SHARE
    if (A.div) {
      A.divT -= dt;
      if (A.divT <= 0 || A.div.dead || A.div.noLock || A.div.downed) A.div = null;
    } else {
      A.next -= dt;
      if (A.next <= 0) {
        const len = DIV_T[0] + Math.random() * DIV_T[1];
        // 平均間隔：len × (1 − 比例) ÷ 比例
        A.next = len * ((1 - ALLY_SHARE) / ALLY_SHARE) * rnd(0.7, 1.3);
        const busy = (this.bt && (this.bt.ch || this.bt.chain > 0)) || (this.pr && this.pr.combo);
        const al = busy ? null : this.bossNearest(g.allies, DIV_R * DS);
        if (al) {
          A.div = al;
          A.divT = len;
        }
      }
    }
    A.cur = A.div || A.tgt;
    return A.cur;
  },
  bossScore(p, A) {
    const d = Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z);
    const r = A.dmg.get(p.id);
    const t = this.game.time || 0;
    const dm = r ? r.v * Math.pow(0.5, (t - r.t) / DMG_HALF) : 0;
    // 距離：60 m 內差不多；傷害：Boss 最大 AP 的 2% 約等於近 30 m
    return 1 / (1 + d / (60 * DS)) + dm / Math.max(1, this.maxHp * 0.04);
  },
  bossBestPlayer(pls, A) {
    let best = pls[0],
      bs = -1;
    for (const p of pls) {
      const sc = this.bossScore(p, A);
      if (sc > bs) {
        bs = sc;
        best = p;
      }
    }
    return best;
  },
  bossNearest(list, maxD = 1e9) {
    let best = null,
      bd = maxD * maxD;
    for (const h of list || []) {
      if (!h || h.dead || h.noLock || h.downed || !h.pos) continue;
      const dd = h.pos.distanceToSquared(this.pos);
      if (dd < bd) {
        bd = dd;
        best = h;
      }
    }
    return best;
  },
});
