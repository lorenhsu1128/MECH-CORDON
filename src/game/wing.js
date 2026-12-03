// Game：主線的僚機（主線擴充 D1，data/wingmen.js、docs/campaign-expansion-design.md）——有僚機同行的出擊（WING_SORTIES）
// 每個區段在玩家旁邊生成（AP 延續到下一段），Z 鍵／手把十字鍵左切換指令，倒地時站在旁邊 3 秒救起來，
// 好感度（save.story.bond）依救援、出擊完成與丟下不管增減，影響台詞。行為在 entities/mech-wing.js。
// 多人（2026-12-03）：主線的僚機出擊、委託板的雇用（大廳勾選，房主付 SP）、自由出擊的作戰設定都有——
// 跟著房主、照房主的指令，任何人都能救援，客機照 campView 的 wr 畫救援圈（wingClientRing），通訊給全體（wingComm）。
import { SFX } from '../audio/audio.js';
import { DS, MS } from '../core/scale.js';
import { AC_ROSTER } from '../data/enemies.js';
import { WING, WINGMEN, WING_MODES, WING_SORTIES, wingAsm, wingFor } from '../data/wingmen.js';
import { MechEntity } from '../entities/mech-entity.js';
import { PALETTES } from '../render/materials.js';
import { buildReviveRing, reviveRingSet } from '../render/ground-marks.js';
import { lineExpr } from '../data/line-expr.js';
import { Game } from './game.js';

Object.assign(Game.prototype, {
  // 這次出擊的僚機（沒有＝''）
  wingKey() {
    const c = this.camp;
    if (!c || (!WING_SORTIES.has(c.sid) && !c.wingHire)) return ''; // 委託板可以雇用（board.js）
    if (!c.wingK)
      c.wingK = wingFor((c.choice && c.choice.key) || this.campLastPick(this.campSortie().chapter));
    return c.wingK;
  },
  wingBond(k) {
    const st = this.campStory();
    st.bond = st.bond || {};
    return st.bond[k] || 0;
  },
  wingBondAdd(k, v) {
    const st = this.campStory();
    st.bond = st.bond || {};
    st.bond[k] = Math.max(-5, Math.min(10, (st.bond[k] || 0) + v));
  },
  // 區段開始（campEnterSeg，玩家放好之後）
  wingSpawn() {
    this.wing = null;
    this.wingMode = this.wingMode || 'focus';
    this.wingHold = null;
    const k = this.wingKey();
    const type = this.campSegType();
    if (!k || type === 'supply' || type === 'air') return;
    const W = WINGMEN[k],
      R = AC_ROSTER[W.roster];
    const p = this.player;
    const a = new MechEntity(this, wingAsm(k), PALETTES[W.pal] || PALETTES.ally, {
      team: 'ally',
      palKey: W.pal,
      name: W.name,
      ai: 'ac',
      hpMul: W.hpMul * (this.scaleHp || 1),
      dmgMul: W.dmgMul * (this.scaleDmg || 1),
      stabMul: R.stabMul * 1.3,
      wantDist: W.wantDist,
      speedMul: R.speedMul,
      allyDur: 1e9,
    });
    const [x, z] = this.world.nearSolid(p.pos.x - 8 * DS, p.pos.z + 6 * DS);
    a.pos.set(x, this.world.groundAt(x, z, 999), z);
    a.mesh.position.copy(a.pos);
    a.allyT = 1e9;
    a.kits = 0;
    a.wing = k;
    const c = this.camp;
    const hp = c.wingHp === undefined ? 1 : c.wingHp;
    a.hp = Math.max(1, Math.round(a.maxHp * Math.max(0.5, hp))); // 上一段倒地的：下一段以 50% 回來
    this.allies.push(a);
    this.registerSpawn(a);
    this.wing = a;
    const ctx = this.campCtx({ wing: k });
    if (!c.wingIntro) {
      c.wingIntro = true;
      this.wingComm('wingStart', ctx);
    }
  },
  // 每格（campTick）：指令的切換、救援
  wingTick(dt) {
    const a = this.wing,
      c = this.camp,
      p = this.player;
    if (!a || !c || !p) return this.wingRingDrop();
    // 指令：按下的那一格切換
    const on = this.act('wing');
    if (on && !this._wingK) {
      const i = WING_MODES.findIndex((m) => m.k === this.wingMode);
      const M = WING_MODES[(i + 1) % WING_MODES.length];
      this.wingMode = M.k;
      if (M.k === 'hold') this.wingHold = p.pos.clone();
      if (!SFX.aiPlay('wing_command', 0.6, 1, 0.03, 0.05, null, 'ui')) SFX.ui();
      this.flashMsg(`僚機指令：${M.name}（${M.tip}）`, 0x80ffb0, 1.6);
    }
    this._wingK = on;
    if (!a.wingDowned) return this.wingRingDrop();
    // 救援：站在綠色圈裡（水平距離；高度放寬）累積 REVIVE_T 秒；被打不會中斷，離開圈時進度慢慢退回
    const R = WING.REVIVE_R * MS;
    // 多人：任何一個還站著的玩家都算
    const near = (this.campMp() ? this.players || [] : [p]).some(
      (q) =>
        q &&
        !q.dead &&
        !q.downed &&
        Math.hypot(q.pos.x - a.pos.x, q.pos.z - a.pos.z) < R &&
        Math.abs(q.pos.y - a.pos.y) < WING.REVIVE_Y * MS,
    );
    c.wingRev = near ? (c.wingRev || 0) + dt : Math.max(0, (c.wingRev || 0) - dt * WING.REVIVE_DECAY);
    if (near) c.hint = `救援 ${a.name}… ${Math.min(100, Math.round((c.wingRev / WING.REVIVE_T) * 100))}%`;
    if (near) SFX.loopAt('wingRev', '@wing_revive_loop', 0.6, 1, a.center()); // 救援中（自製音效的循環）
    // 地上的綠色圈：範圍＋進度
    if (this.wingRing && this.wingRing.parent !== this.scene) this.wingRing = null;
    if (!this.wingRing) {
      this.wingRing = buildReviveRing(R);
      this.scene.add(this.wingRing);
    }
    this.wingRing.position.set(a.pos.x, a.pos.y, a.pos.z);
    reviveRingSet(this.wingRing, c.wingRev / WING.REVIVE_T, near, this.time || 0);
    if (c.wingRev >= WING.REVIVE_T) {
      c.wingRev = 0;
      this.wingRingDrop();
      a.wingRevive(WING.REVIVE_HP);
      this.fx.ring(a.center(), 6, 0x80ffb0);
      if (
        !SFX.aiPlay('wing_revived', 0.8, 1, 0.03, 0.05, null, 'ui') && // 救援完成（自製音效）
        !SFX.aiPlay('wing_revive', 0.7, 1, 0.03, 0.05, null, 'ui')
      )
        SFX.kit();
      this.wingBondAdd(a.wing, 1);
      this.wingComm('wingRevive', this.campCtx({ wing: a.wing }));
    }
  },
  // 僚機的通訊：多人時台詞也給客機（wcomm 事件 → wingCommClient）
  wingComm(ev, ctx) {
    const e = this.campComm(ev, ctx);
    if (e && this.campMp()) this.netEv({ t: 'wcomm', l: e.lines.slice(0, 6) });
    return e;
  },
  wingCommClient(lines) {
    if (!Array.isArray(lines)) return;
    const L = lines
      .filter((x) => Array.isArray(x) && typeof x[1] === 'string')
      .map(([sp, t]) => [String(sp).slice(0, 20), t.slice(0, 200), '', lineExpr(t, { ev: 'live', sp })]);
    if (!L.length) return;
    this.commQ = (this.commQ || []).concat(L);
    if (!this.commBusy) this.commNext();
  },
  // 多人：campView 的 wr＝[倒地的僚機 id, 救援進度 0～1]（沒倒地＝undefined）
  wingViewSer() {
    const a = this.wing,
      c = this.camp;
    if (!a || a.dead || !a.wingDowned || !c) return undefined;
    return [a.id, +Math.min(1, (c.wingRev || 0) / WING.REVIVE_T).toFixed(2)];
  },
  // 客機：照房主的 wr 畫救援圈（campClientView 每次快照）
  wingClientRing(wr) {
    const a = Array.isArray(wr) ? this.entById(+wr[0]) : null;
    if (!a || a.dead) return this.wingRingDrop();
    const R = WING.REVIVE_R * MS,
      p = this.player;
    if (this.wingRing && this.wingRing.parent !== this.scene) this.wingRing = null;
    if (!this.wingRing) {
      this.wingRing = buildReviveRing(R);
      this.scene.add(this.wingRing);
    }
    this.wingRing.position.set(a.pos.x, a.pos.y, a.pos.z);
    const near =
      !!p &&
      !p.dead &&
      !p.downed &&
      Math.hypot(p.pos.x - a.pos.x, p.pos.z - a.pos.z) < R &&
      Math.abs(p.pos.y - a.pos.y) < WING.REVIVE_Y * MS;
    reviveRingSet(this.wingRing, +wr[1] || 0, near, this.time || 0);
  },
  // 拿掉地上的救援圈
  wingRingDrop() {
    const g = this.wingRing;
    if (!g) return;
    this.wingRing = null;
    if (g.parent) g.parent.remove(g);
    g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  },
  // 僚機倒地（entities/mech-wing.js）
  wingOnDown(a) {
    if (this.campMp()) this.netEv({ t: 'msg', txt: `${a.name} 倒地 — 靠近救援`, c: 0xff8a50 }); // 多人：給全體
    this.flashMsg(`${a.name} 倒地 — 靠近救援`, 0xff8a50, 2.2, {
      k: 'warn',
      m: `${a.name} 倒地`,
      s: '站在旁邊救援',
    });
    this.wingComm('wingDown', this.campCtx({ wing: a.wing }));
  },
  // 離開區段（campLeave 的 capture 之前）：記下 AP；倒地沒救＝好感度 −1
  wingCapture() {
    const a = this.wing,
      c = this.camp;
    if (!a || !c) return;
    this.wingRingDrop();
    if (a.wingDowned) {
      c.wingHp = 0;
      this.wingBondAdd(a.wing, -1);
    } else c.wingHp = a.hp / a.maxHp;
  },
  // 出擊完成（campEnd）：僚機還在的話好感度 +1
  wingSortieEnd(success) {
    const k = this.camp && this.camp.wingK;
    if (!k || !success) return;
    if (this.wing && !this.wing.wingDowned) this.wingBondAdd(k, 1);
  },
  // 簡報的一列（hub.js）
  wingBriefHtml(sid) {
    if (!WING_SORTIES.has(sid)) return '';
    const k = wingFor(this.campLastPick(9));
    const W = WINGMEN[k];
    return `<div class="brFoe"><div class="brFN"><b>僚機同行：${W.name}</b><span class="dim">${W.title}・好感度 ${this.wingBond(k)}</span></div><div class="brFT">Z 鍵／手把十字鍵左切換指令（集中攻擊、自由攻擊、跟著我、守在這裡）；倒地時站在旁邊 3 秒救起來</div></div>`;
  },
});
