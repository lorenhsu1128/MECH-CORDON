// 敵人的垃圾話與 Boss 駕駛員的對白（docs/boss-pilot-design.md 第 4 節）
// - 垃圾話：房主／單機每格 tauntTick 看玩家與敵人的狀態（受傷、失衡、AP 門檻、擊破…）決定誰講哪一句，
//   以 SFX.bark（NET_FNS 的高階呼叫，客機照自己的距離重播）送出，播放與字幕在 tauntPlay（各端）。
//   鍵：'<聲音資料夾>/<語音鍵>|<說話者>|<針對的玩家 slot，-1＝全員>|<名字>'
// - Boss 對白：通訊框（有立繪），每個事件一場只講一次；多人以事件 btalk 送給客機
import { Game } from './game.js';
import { SFX } from '../audio/audio.js';
import { TAUNTS, TAUNT_EV, TAUNT_FREQ, GRUNT_TAUNT_EVS, TAUNT_EXPR, tauntKey } from '../data/taunts.js';
import { bossLines } from '../data/boss-lines.js';
import { pilotOf, bossKindOf } from '../data/pilots.js';
import { lineExpr } from '../data/line-expr.js';
import { TAUNTS_WING, WING_TAUNT_EV, WING_TAUNT_EXPR, wingTauntKey } from '../data/taunts-ext.js';

const GRUNTS = ['grunt1', 'grunt2', 'grunt3'];
if (typeof location !== 'undefined' && /[?&]test(&|=|$)/.test(location.search)) window.__pilotOf = pilotOf; // 冒煙測試 testTaunts
const FAR_D = 85; // 玩家離這麼遠（×dk）6 秒＝far
const MISS_T = 15; // 交戰中這麼久沒打中玩家＝miss
const NEAR_D = 70; // 一般敵兵（沒有無線電）的垃圾話：離玩家這麼近才講（×dk）

Object.assign(Game.prototype, {
  // 這一場講不講：PvP、實驗室、過場、靶場、教學、地圖預覽器不講；冒煙測試要設 tauntTest
  tauntOn() {
    if (this.pvp || this.lab || this.cine || this.range || this.tut || this.mapv) return false;
    if (window.__game && !this.tauntTest) return false;
    return !!this.tauntFreq();
  },
  // 頻率設定（ctrl.taunt：many 預設／mid／few／off）
  tauntFreq() {
    const v = (this.ctrl && this.ctrl.taunt) || 'many';
    return v === 'off' ? null : TAUNT_FREQ[v] || TAUNT_FREQ.many;
  },
  // 這台敵人講一句（房主／單機）；tgt＝被針對的玩家（多人時只在他的畫面顯示）；回傳有沒有講
  tauntSay(e, ev, tgt) {
    if (!e || this.isClient || !this.tauntOn()) return false;
    const sp = e.tnSp !== undefined ? e.tnSp : (e.tnSp = pilotOf(e));
    if (!sp) return false;
    if (sp === 'grunt' && !GRUNT_TAUNT_EVS.includes(ev)) return false;
    const pool = TAUNTS[sp] && TAUNTS[sp][ev];
    const E = TAUNT_EV[ev];
    if (!pool || !pool.length || !E) return false;
    const F = this.tauntFreq();
    if (F.priOnly && !E.pri) return false;
    const now = this.time || 0;
    if ((this.btalkUntil || 0) > now) return false; // Boss 的對白播放中不講
    const radio = sp !== 'grunt' && sp !== 'nem';
    if (!radio) {
      const L = tgt || this.player;
      if (!L || !e.pos || e.pos.distanceTo(L.pos) > NEAR_D * (e.dk || 1)) return false;
    }
    const st = (this.tnSt = this.tnSt || { all: -99, sp: {}, ev: {} });
    if (now - st.all < (E.pri ? F.all * 0.5 : F.all)) return false;
    if (ev !== 'down' && now - (st.sp[sp] || -99) < F.one) return false;
    const ek = sp + ':' + ev;
    if (now - (st.ev[ek] || -99) < E.cd) return false;
    if (ev === 'open' || ev === 'low' || ev === 'down') {
      const once = (e.tnOnce = e.tnOnce || {});
      if (once[ev]) return false;
      once[ev] = 1;
    }
    st.all = st.sp[sp] = st.ev[ek] = now;
    const n = this.bagPick('taunt:' + sp + ':' + ev, pool.length);
    const folder = radio ? sp : GRUNTS[(e.id || 0) % GRUNTS.length];
    const slot = E.tgt && tgt && tgt.slot !== undefined && this.net && this.net.role ? tgt.slot : -1;
    const nm = sp === 'nem' ? String(e.name || '').replace(/\|/g, '') : '';
    SFX.bark(`${folder}/${tauntKey(sp, ev, n)}|${sp}|${slot}|${nm}`, e.center ? e.center() : e.pos);
    if (this.tauntLog) this.tauntLog.push({ sp, ev, n, id: e.id, slot });
    return true;
  },
  // 播放＋字幕（各端；SFX.barkSrc 收到含「|」的鍵時轉過來）
  async tauntPlay(key, pos) {
    const [vk, sp, slot, nm] = key.split('|');
    if (!this.tauntFreq()) return;
    const me = this.player;
    if (+slot >= 0 && me && me.slot !== undefined && me.slot !== +slot) return; // 針對別的玩家的
    const [folder, k] = vk.split('/');
    const m = /^([tnw])_([a-zA-Z]+)(\d+)$/.exec(k);
    const T = m && (m[1] === 'w' ? TAUNTS_WING : TAUNTS); // w_＝僚機（data/taunts-ext.js）
    const text = m && T[sp] && T[sp][m[2]] && T[sp][m[2]][+m[3]];
    if (!text) return;
    const radio = sp !== 'grunt' && sp !== 'nem';
    let b = null;
    // 還沒有語音包的說話者（新角色在第 3 期之前不在 CAST_IDS）不載入；一般敵兵照敵兵的聲音
    const hasVoice = radio ? !!this.voiceFolder(sp) : true;
    if (hasVoice && SFX.ctx && SFX.on && !(this.ctrl && this.ctrl.voiceCast === 'off')) {
      try {
        b = await this.voiceBuf(k, folder + this.voiceSuf());
      } catch {
        b = null;
      }
    }
    if (b) SFX.barkPlay(b, radio ? null : pos);
    const subSp = radio ? sp : 'grunt';
    const dur = b ? b.duration : Math.max(1.6, text.length * 0.13);
    this.subBar(
      this.subText(text, subSp, k),
      radio ? sp : folder,
      dur,
      (m[1] === 'w' ? WING_TAUNT_EXPR : TAUNT_EXPR)[m[2]],
      sp === 'nem' ? nm : null,
    );
  },

  // ---------- 每格的判斷（房主／單機，主迴圈的 aiDirectorTick 之後）----------
  tauntTick(dt) {
    if (this.isClient || !this.tauntOn()) return;
    const now = this.time || 0;
    const players = (this.players && this.players.length ? this.players : [this.player]).filter(Boolean);
    // 玩家這邊：被打痛、AP 見底、失衡、被擊倒（說的人＝最後打他的敵人）
    for (const p of players) {
      const by = p.lastHitEnt && p.lastHitEnt.team === 'enemy' ? p.lastHitEnt : null;
      if (p.tnHp === undefined) p.tnHp = p.hp;
      const drop = p.tnHp - p.hp;
      p.tnHp = p.hp;
      if (p.dead) {
        if (!p.tnDead && by) this.tauntSay(by, 'kill', p);
        p.tnDead = true;
        continue;
      }
      p.tnDead = false;
      if (by && drop > p.maxHp * 0.08) {
        by.tnHitT = now;
        this.tauntSay(by, 'hitP', p);
      } else if (by && drop > 0) by.tnHitT = now;
      const stag = p.staggerT > 0;
      if (stag && !p.tnStag && by) this.tauntSay(by, 'pStag', p);
      p.tnStag = stag;
      const low = p.hp < p.maxHp * 0.3;
      if (low && !p.tnLow) this.tauntSay(by || this.tauntNear(p.pos), 'pLow', p);
      if (!low && p.hp > p.maxHp * 0.5) p.tnLow = false;
      else if (low) p.tnLow = true;
    }
    // 敵人這邊：開打、受傷、失衡、AP 見底、拉開距離、一直打不中、被擊破
    for (const e of this.enemies || []) {
      if (e.tnSp === undefined) e.tnSp = pilotOf(e);
      if (!e.tnSp) continue;
      if (e.dead) {
        if (!e.tnDeadDone) {
          e.tnDeadDone = true;
          this.tauntSay(e, 'down');
          const n = this.tauntNear(e.pos, e, 40 * (e.dk || 1));
          if (n) this.tauntSay(n, 'allyDown');
        }
        continue;
      }
      const engaged = e.isBoss || !e.sn || e.sn.st === 2;
      if (engaged && e.tnEngT === undefined) e.tnEngT = now;
      if (!engaged) continue;
      if (now - e.tnEngT > (e.isBoss ? 8 : 0.5)) this.tauntSay(e, 'open');
      if (e.tnHp === undefined) e.tnHp = e.hp;
      if (e.tnHp - e.hp > e.maxHp * 0.12) this.tauntSay(e, 'hurt');
      e.tnHp = e.hp;
      const stag = e.staggerT > 0;
      if (stag && !e.tnStag) this.tauntSay(e, 'stag');
      e.tnStag = stag;
      if (e.hp < e.maxHp * 0.3) this.tauntSay(e, 'low');
      const L = this.tauntNearP(e.pos, players);
      if (L) {
        const far = e.pos.distanceTo(L.pos) > FAR_D * (e.dk || 1);
        e.tnFarT = far ? (e.tnFarT || 0) + dt : 0;
        if (e.tnFarT > 6) {
          e.tnFarT = -24;
          this.tauntSay(e, 'far', L);
        }
        if (now - Math.max(e.tnEngT, e.tnHitT || -99) > MISS_T && now - (e.tnMissT || -99) > 30) {
          if (this.tauntSay(e, 'miss', L)) e.tnMissT = now;
        }
      }
    }
    this.wingTauntTick(players);
    this.bossTalkTick();
  },
  // ---------- 僚機的對戰喊話（BASALT／WREN，站在玩家這邊；data/taunts-ext.js）----------
  wingSay(a, ev) {
    if (!a || !a.wing || a.wingDowned || this.isClient || !this.tauntOn()) return false;
    const sp = a.wing;
    const pool = TAUNTS_WING[sp] && TAUNTS_WING[sp][ev];
    const E = WING_TAUNT_EV[ev];
    if (!pool || !pool.length || !E) return false;
    const F = this.tauntFreq();
    if (F.priOnly && !E.pri) return false;
    const now = this.time || 0;
    if ((this.btalkUntil || 0) > now) return false;
    const st = (this.tnSt = this.tnSt || { all: -99, sp: {}, ev: {} });
    if (now - st.all < (E.pri ? F.all * 0.5 : F.all)) return false;
    if (now - (st.sp[sp] || -99) < F.one) return false;
    const ek = 'w:' + sp + ':' + ev;
    if (now - (st.ev[ek] || -99) < E.cd) return false;
    st.all = st.sp[sp] = st.ev[ek] = now;
    const n = this.bagPick('wtaunt:' + sp + ':' + ev, pool.length);
    SFX.bark(`${sp}/${wingTauntKey(ev, n)}|${sp}|-1|`, a.center ? a.center() : a.pos);
    if (this.tauntLog) this.tauntLog.push({ sp, ev, n, id: a.id, wing: 1 });
    return true;
  },
  wingKillSay(e) {
    const a = this.wing;
    if (!a || a.dead || a.wingDowned) return;
    const by = e.lastHitEnt;
    if (by === a) this.wingSay(a, 'kill');
    else if (by && by.team === 'player' && a.pos.distanceTo(e.pos) < 60 * (a.dk || 1))
      this.wingSay(a, 'pKill');
  },
  wingTauntTick(players) {
    const a = this.wing;
    if (!a || a.dead || !this.camp) return;
    if (a.tnHp === undefined) a.tnHp = a.hp;
    const drop = a.tnHp - a.hp;
    a.tnHp = a.hp;
    if (a.wingDowned) return;
    const en = (this.enemies || []).some((e) => !e.dead && (e.isBoss || (e.sn && e.sn.st === 2)));
    if (en && !a.tnOpen) a.tnOpen = this.wingSay(a, 'open');
    if (drop > a.maxHp * 0.12) this.wingSay(a, 'hurt');
    const stag = a.staggerT > 0;
    if (stag && !a.tnStag) this.wingSay(a, 'stag');
    a.tnStag = stag;
    if (a.hp < a.maxHp * 0.3 && !a.tnLow) a.tnLow = this.wingSay(a, 'low');
    // 僚機打出的大傷害：敵人這一格被扣的量（最後打它的是僚機）
    for (const e of this.enemies || []) {
      if (e.dead) {
        if (!e.wnDead) this.wingKillSay(e);
        e.wnDead = true;
        continue;
      }
      if (e.wnHp === undefined) e.wnHp = e.hp;
      const d = e.wnHp - e.hp;
      e.wnHp = e.hp;
      if (d > 0 && e.lastHitEnt === a && d > Math.max(e.maxHp * 0.15, 200)) this.wingSay(a, 'hitE');
      if (e.isBoss) {
        const bs = e.staggerT > 0;
        if (bs && !e.wnStag && e.lastHitEnt && e.lastHitEnt.team === 'player') this.wingSay(a, 'bStag');
        e.wnStag = bs;
      }
    }
    for (const p of players) {
      const low = p.hp < p.maxHp * 0.3 && !p.dead;
      if (low && !p.wnLow) this.wingSay(a, 'pLow');
      if (!low && p.hp > p.maxHp * 0.5) p.wnLow = false;
      else if (low) p.wnLow = true;
    }
  },
  // 附近有駕駛員的敵人（最近的一台；skip＝排除自己）
  tauntNear(pos, skip, maxD = 120) {
    let best = null,
      bd = maxD;
    for (const o of this.enemies || []) {
      if (o === skip || o.dead || !pos) continue;
      if (o.tnSp === undefined) o.tnSp = pilotOf(o);
      if (!o.tnSp) continue;
      const d = o.pos.distanceTo(pos);
      if (d < bd) {
        bd = d;
        best = o;
      }
    }
    return best;
  },
  tauntNearP(pos, players) {
    let best = null,
      bd = Infinity;
    for (const p of players) {
      if (p.dead) continue;
      const d = p.pos.distanceTo(pos);
      if (d < bd) {
        bd = d;
        best = p;
      }
    }
    return best;
  },
  // 玩家的近戰打中敵人、完美 QB 閃過（MechEntity 的掛勾）
  tauntHit(e, ev, p) {
    if (!this.isClient) this.tauntSay(e, ev, p);
  },

  // ---------- Boss 駕駛員的對白 ----------
  bossTalkOn() {
    if (this.pvp || this.lab || this.cine || this.range || this.tut || this.mapv) return false;
    return !window.__game || !!this.bossTalkTest;
  },
  bossTalkCtx(b) {
    const c = this.camp;
    return {
      free: !c || !!c.free,
      sid: c && !c.free ? c.sid : '',
      picks: c && !c.free && this.campPickCtx ? this.campPickCtx() : {},
      echo: /^ECHO-/.test(String(b.name || '')),
    };
  },
  bossTalkTick() {
    if (!this.bossTalkOn()) return;
    const now = this.time || 0;
    const done = (this.btDone = this.btDone || {});
    for (const b of this.bosses || []) {
      const kind = bossKindOf(b);
      if (!kind) continue;
      const say = (ev) => {
        const once = kind + ':' + ev; // 一場（clearMission 清掉）每個事件一次；雙機小隊兩台共用
        if (done[once]) return;
        done[once] = 1;
        this.bossTalk(kind, ev, this.bossTalkCtx(b));
      };
      if (b.dead) {
        if (!b.btDown) {
          b.btDown = true;
          // 雙機小隊：兩台都倒了才講擊破
          if (!(this.bosses || []).some((o) => o !== b && !o.dead && bossKindOf(o) === kind)) say('down');
        }
        continue;
      }
      if (!b.introShown) continue;
      if (b.btT0 === undefined) b.btT0 = now;
      if (now - b.btT0 < 1.5) continue;
      say('intro');
      if (b.hp < b.maxHp * 0.5) say('half');
      if (b.bossPhase && b.bossPhase() >= 3) say('p3');
      if (b.tierOn && b.tierOn() && b.tierState && b.tierState().ch) say('big');
      if (b.staggerT > 0) say('stag');
    }
    // 擊倒玩家（主線的失敗、自由出擊的陣亡）：最後打玩家的是 Boss（或它的部位）
    const p = this.player;
    if (p && p.dead && !this.btWin) {
      const by = p.lastHitEnt;
      const kind = by && bossKindOf(by);
      if (kind) {
        this.btWin = true;
        this.bossTalk(kind, 'win', this.bossTalkCtx(by));
      }
    } else if (p && !p.dead) this.btWin = false;
  },
  // 播放一個事件的句子（房主轉送給客機）
  bossTalk(kind, ev, ctx) {
    const lines = bossLines(kind, ev, ctx);
    if (!lines.length) return;
    if (this.net && this.net.role === 'host') this.netEv({ t: 'btalk', k: kind, e: ev, c: ctx });
    this.bossTalkPlay(lines, ev);
  },
  bossTalkPlay(lines, ev) {
    this.commQ = (this.commQ || []).concat(
      lines.map(([sp, t]) => [sp, t, '', lineExpr(t, { ev: 'boss_' + ev, sp })]),
    );
    if (!this.commBusy) this.commNext();
    const sec = lines.reduce((a, [, t]) => a + 1.8 + t.length * 0.09, 0);
    this.btalkUntil = (this.time || 0) + sec;
    if (this.btLog) this.btLog.push(ev);
  },
  // 客機：收到房主的 btalk
  bossTalkClient(e) {
    if (!e || typeof e.k !== 'string' || typeof e.e !== 'string') return;
    const c = e.c && typeof e.c === 'object' ? e.c : {};
    const ctx = {
      free: !!c.free,
      sid: typeof c.sid === 'string' ? c.sid : '',
      picks: c.picks && typeof c.picks === 'object' ? c.picks : {},
      echo: !!c.echo,
    };
    const lines = bossLines(e.k, e.e, ctx);
    if (lines.length) this.bossTalkPlay(lines, e.e);
  },
});
