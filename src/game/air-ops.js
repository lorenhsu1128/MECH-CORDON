// ============================================================
//  Game 擴充：空域的作戰設定（2026-12-03，docs/air-combat-design.md 的 E／F；資料 data/air-ops.js）
//  只在自由出擊的空域（主線的空戰區段 this.camp 不套用；多人的 PVE 合作照房主的設定，大廳選）：
//   F 難度（敵機的 AP／火力、同時開火的名額、脫離戰鬥回復）、E 任務種類（防衛雷達站／攔截轟炸機／限時計分）、
//   E 僚機（0～2 台友軍的空戰機甲）、E 分數（擊墜依種類給分、4 秒內的連擊倍率、結束時的獎勵、評價與最高分）。
//  機甲庫選了「空域」地圖時多一列設定（airOpsUi）。
// ============================================================
import { SFX } from '../audio/audio.js';
import { escHtml } from '../core/html.js';
import { clamp } from '../core/math.js';
import {
  AIR_COMBO_MAX,
  AIR_COMBO_T,
  AIR_DIFF,
  AIR_MIS,
  AIR_OPS_KEY,
  AIR_PTS,
  AIR_SCORE_T,
  AIR_WING_MAX,
  airOpsSanitize,
  airPtsKind,
  airRank,
} from '../data/air-ops.js';
import { AIR } from '../data/air.js';
import { AC_ROSTER } from '../data/enemies.js';
import { PALETTES } from '../render/materials.js';
import { MechEntity } from '../entities/mech-entity.js';
import { Game } from './game.js';

Object.assign(Game.prototype, {
  // 存在 localStorage 的設定（讀不到時用預設）
  airOpsCfg() {
    if (this.airOpsC) return this.airOpsC;
    let raw = null;
    try {
      raw = JSON.parse(localStorage.getItem(AIR_OPS_KEY) || 'null');
    } catch (e) {
      raw = null;
    }
    return (this.airOpsC = airOpsSanitize(raw));
  },
  airOpsSave() {
    try {
      localStorage.setItem(AIR_OPS_KEY, JSON.stringify(this.airOpsC));
    } catch (e) {
      // 存不了（私密模式）：照記憶體裡的用
    }
  },
  // 這一場的作戰設定（startMission 的空域、單人、不是主線）；其他時候 null
  airOpsBegin(L) {
    const C = this.airOpsCfg();
    this.airOps = {
      L,
      mis: C.mis,
      diff: C.diff,
      wing: C.wing,
      D: AIR_DIFF[C.diff],
      score: 0,
      combo: 0,
      comboT: 0,
      par: 0, // 出現過的敵機的基本分（評價的分母）
      t: 0,
      done: false,
    };
    return this.airOps;
  },
  airOpsOn() {
    return !!(this.airMode && this.airOps && !this.camp);
  },
  // 難度：敵機的 AP／火力（startMission 乘進 scaleHp／scaleDmg）
  airDiffK() {
    const D = AIR_DIFF[this.airOpsCfg().diff];
    return { hp: D.hp, dmg: D.dmg };
  },
  // 同時開火的名額（air.js 的 airDirTick）、脫離戰鬥回復的倍率（airSupplyTick）
  airTokN() {
    return this.airOpsOn() ? this.airOps.D.tok : AIR.TOK_N;
  },
  airRegenK() {
    return this.airOpsOn() ? this.airOps.D.regen : 1;
  },
  // 生成：任務種類決定編成與雷達站（air.js 的 airSpawn 開頭）
  airOpsComp(L, comp) {
    const m = this.airOps && this.airOps.mis;
    if (m === 'intercept') {
      // 攔截：轟炸機多、護航少
      const n = 4 + Math.floor(L / 3);
      const out = [];
      for (let i = 0; i < n; i++) out.push('bomber', i % 2 ? 'drone' : 'swarm');
      return out.concat(comp.filter((t) => t === 'ac'));
    }
    return comp;
  },
  // 生成之後（spawnEnemy 的空域）：記下基本分；僚機
  airOpsSpawned(e) {
    if (!this.airOpsOn() || e.team !== 'enemy') return;
    this.airOps.par += AIR_PTS[airPtsKind(e)] * this.airOps.D.score;
  },
  airOpsWing() {
    const A = this.airOps;
    if (!A || !A.wing) return;
    const p = this.player;
    const roster = Object.values(AC_ROSTER);
    for (let i = 0; i < Math.min(AIR_WING_MAX, A.wing); i++) {
      const r = roster[(i * 3 + 1) % roster.length];
      const pal = r.pal || 'ally';
      const a = new MechEntity(this, { ...r.asm }, PALETTES[pal] || PALETTES.ally, {
        name: `僚機 WING-${i + 1}`,
        team: 'ally',
        ai: 'ac',
        palKey: pal,
        hpMul: 2.2,
        dmgMul: 0.8,
        wantDist: 30,
      });
      const side = i ? -1 : 1;
      a.pos.set(p.pos.x + side * 60, p.pos.y + 20, p.pos.z + 50);
      a.mesh.position.copy(a.pos);
      a.allyT = 1e9;
      a.airWing = true;
      a.airFoeInit('ace', p.pos.y + 20, p.pos.clone().add(new THREE.Vector3(0, 0, -400)));
      this.registerSpawn(a);
      this.allies.push(a);
    }
    this.flashAlert(`僚機 ${A.wing} 台加入：會自己找敵機攻擊`);
  },
  // 擊墜（air.js 的 airKilled）：分數與連擊
  airOpsKill(e, from) {
    if (!this.airOpsOn() || !from || from.team !== 'player') return;
    const A = this.airOps;
    A.combo = A.comboT > 0 ? A.combo + 1 : 1;
    A.comboT = AIR_COMBO_T;
    const mult = Math.min(AIR_COMBO_MAX, 1 + 0.25 * (A.combo - 1));
    const v = Math.round(AIR_PTS[airPtsKind(e)] * mult * A.D.score);
    A.score += v;
    const c = e.center();
    this.popDamage(
      c.setY(c.y + 6),
      `+${v.toLocaleString()}${mult > 1 ? ` ×${mult.toFixed(2)}` : ''}`,
      false,
      true,
      false,
      0,
      e.id,
    );
  },
  // 每格（air.js 的 airPlayerTick）：連擊的倒數、任務的勝負
  airOpsTick(dt) {
    if (!this.airOpsOn() || this.state !== 'play') return;
    const A = this.airOps;
    A.t += dt;
    if (A.comboT > 0) A.comboT -= dt;
    if (A.done) return;
    if (A.mis === 'score') {
      // 限時計分：敵機一直飛來（增援用完就再排一波），時間到結束
      if (!this.waves.length && !this.wavePend) this.waves.push(this.airComp(A.L || 3).slice(0, 6));
      if (A.t >= AIR_SCORE_T) {
        A.done = true;
        this.airOpsFinish(true, '時間到');
      }
      return;
    }
    if (A.mis === 'intercept') {
      // 攔截：場上與還沒飛來的轟炸機都沒了＝成功，護航的撤退
      const alive = this.enemies.some((e) => !e.dead && e.airRole === 'bomber');
      const pend =
        this.waves.some((w) => w.includes('bomber')) ||
        (this.wavePend && (this.wavePend.list || []).includes('bomber'));
      if (!alive && !pend && A.t > 5) {
        A.done = true;
        this.waves = [];
        this.wavePend = null;
        for (const e of this.enemies) if (!e.dead && !e.isBoss && e.ai !== 'flak' && e.depart) e.depart();
        this.airOpsFinish(true, '轟炸機全數擊落 — 攔截成功');
      }
    }
  },
  // 限時計分的結束（成功）：endMission
  airOpsFinish(win, why) {
    this.state = 'ending';
    this.flashMsg(why, 0x7ee081, 2, { k: 'done', m: why });
    SFX.cue('wave');
    setTimeout(() => this.state === 'ending' && this.endMission(win, false), 1500);
  },
  // 結果畫面（air.js 的 airResultRows）：分數的明細、評價、最高分
  airOpsRows(win) {
    if (!this.airOps || this.camp) return [];
    const A = this.airOps,
      p = this.player;
    const rows = [['作戰', `${AIR_MIS[A.mis].name}・${A.D.name}${A.wing ? `・僚機 ${A.wing}` : ''}`]];
    let bonus = 0;
    if (win) {
      const ap = p && p.maxHp ? clamp(p.hp / p.maxHp, 0, 1) : 0;
      bonus += Math.round(ap * 2000 * A.D.score);
      if (this.airBase && !this.airBase.dead)
        bonus += Math.round((this.airBase.hp / this.airBase.maxHp) * 3000 * A.D.score);
      if (A.mis !== 'score') bonus += Math.round(Math.max(0, 600 - A.t) * 5 * A.D.score);
    }
    const total = A.score + bonus;
    const rank = airRank(A.par > 0 ? total / A.par : 0);
    rows.push([
      '分數',
      `${total.toLocaleString()}（擊墜 ${A.score.toLocaleString()}＋獎勵 ${bonus.toLocaleString()}）`,
    ]);
    rows.push(['評價', rank]);
    const C = this.airOpsCfg(),
      key = A.mis + ':' + A.diff;
    const best = C.best[key] || 0;
    if (win && total > best) {
      C.best[key] = total;
      this.airOpsSave();
      rows.push(['最高分', `${total.toLocaleString()}（新紀錄）`]);
    } else rows.push(['最高分', best ? best.toLocaleString() : '—']);
    A.final = { total, rank };
    return rows;
  },
  // 過關條件（air.js 的 airGoal）
  airOpsGoal(g) {
    if (!this.airOpsOn()) return g;
    const A = this.airOps;
    if (A.mis === 'intercept') {
      g.win = ['擊落全部轟炸機（護航機會跟著撤退）'];
      g.opt = '轟炸機飛向友軍雷達站——優先擊落';
    } else if (A.mis === 'score') {
      g.win = [`${AIR_SCORE_T / 60} 分鐘內盡量擊墜（敵機一直飛來，連續擊墜有倍率）`];
      g.lose = g.lose.filter((t) => !/雷達站/.test(t));
      g.opt = '';
    }
    g.sub = `${g.sub}・${AIR_MIS[A.mis].name}（${A.D.name}）`;
    return g;
  },
  // HUD（air.js 的 drawAirHud）：分數、連擊、限時的剩餘時間
  drawAirOps(c, W, H, S) {
    if (!this.airOpsOn()) return;
    const A = this.airOps;
    c.save();
    c.textAlign = 'center';
    c.textBaseline = 'top';
    c.fillStyle = 'rgba(255,224,96,0.95)';
    c.font = `${Math.round(18 * S)}px "Share Tech Mono", monospace`;
    const y = H * 0.12;
    c.fillText(`SCORE ${A.score.toLocaleString()}`, W * 0.5, y);
    c.font = `${Math.round(13 * S)}px "Share Tech Mono", monospace`;
    if (A.comboT > 0 && A.combo > 1)
      c.fillText(
        `COMBO ×${Math.min(AIR_COMBO_MAX, 1 + 0.25 * (A.combo - 1)).toFixed(2)}`,
        W * 0.5,
        y + 22 * S,
      );
    if (A.mis === 'score') {
      const left = Math.max(0, AIR_SCORE_T - A.t);
      c.fillStyle = left < 30 ? 'rgba(255,90,70,0.95)' : 'rgba(120,255,190,0.9)';
      c.fillText(
        `TIME ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`,
        W * 0.5,
        y + 40 * S,
      );
    }
    c.restore();
  },
  // ---------- 多人（2026-12-03）----------
  // 房主的快照：分數、連擊、時間（mp-host.js 的 mis.ao）
  airOpsSnap() {
    if (!this.airOpsOn()) return undefined;
    const A = this.airOps;
    return [A.score, A.combo, +Math.max(0, A.comboT).toFixed(1), +A.t.toFixed(1)];
  },
  // 客機：開局訊息的 ao＝{ mis, diff, wing }（沒有＝不是空域的作戰）
  airOpsClient(ao) {
    if (!ao || !AIR_MIS[ao.mis] || !AIR_DIFF[ao.diff]) {
      this.airOps = null;
      return;
    }
    this.airOps = {
      mis: ao.mis,
      diff: ao.diff,
      wing: Math.max(0, Math.min(AIR_WING_MAX, +ao.wing || 0)),
      D: AIR_DIFF[ao.diff],
      score: 0,
      combo: 0,
      comboT: 0,
      par: 0,
      t: 0,
      done: false,
      client: true,
    };
  },
  airOpsClientSnap(a) {
    const A = this.airOps;
    if (!A || !Array.isArray(a)) return;
    A.score = +a[0] || 0;
    A.combo = +a[1] || 0;
    A.comboT = +a[2] || 0;
    A.t = +a[3] || 0;
  },
  // 大廳（PVE 合作、地圖選了空域）：房主選任務、難度、僚機（存在房主自己的設定），客機看摘要
  airOpsLobbyHtml(host, S) {
    if (S.mode === 'pvp' || S.map !== 'airspace') return '';
    const C = this.airOpsCfg();
    if (!host) return `<div class="krow"><span>空戰</span><span>${escHtml(S.airSum || '')}</span></div>`;
    const opt = (o, v) =>
      Object.keys(o)
        .map((k) => `<option value="${k}"${k === v ? ' selected' : ''}>${escHtml(o[k].name)}</option>`)
        .join('');
    return (
      `<div class="krow"><span>空戰</span><span><select id="pvAirMis" title="${escHtml(AIR_MIS[C.mis].desc)}">${opt(AIR_MIS, C.mis)}</select>` +
      `<select id="pvAirDiff">${opt(AIR_DIFF, C.diff)}</select>` +
      `<select id="pvAirWing">${[0, 1, 2].map((n) => `<option value="${n}"${n === C.wing ? ' selected' : ''}>${n ? `僚機 ${n}` : '沒有僚機'}</option>`).join('')}</select></span></div>`
    );
  },
  airOpsLobbySum() {
    const C = this.airOpsCfg();
    return `${AIR_MIS[C.mis].name}・${AIR_DIFF[C.diff].name}${C.wing ? `・僚機 ${C.wing}` : ''}`;
  },
  airOpsLobbyBind(S) {
    const n = this.net;
    if (S.mode === 'pvp' && S.map === 'airspace') S.map = ''; // PVP 不在空域
    // 摘要跟著房主的設定（客機的大廳顯示）
    const sum = S.map === 'airspace' && S.mode !== 'pvp' ? this.airOpsLobbySum() : '';
    if (S.airSum !== sum) {
      S.airSum = sum;
      setTimeout(() => n && n.role === 'host' && n.syncLobby(), 0);
    }
    const C = this.airOpsCfg();
    const bind = (id, k, num) => {
      const s = document.getElementById(id);
      if (!s) return;
      s.onchange = () => {
        C[k] = num ? +s.value : s.value;
        this.airOpsSave();
        this.renderLobby();
      };
    };
    bind('pvAirMis', 'mis');
    bind('pvAirDiff', 'diff');
    bind('pvAirWing', 'wing', true);
  },
  // 機甲庫：選了「空域」時多一列（任務、難度、僚機、最高分）；單人才有（多人在大廳選）
  airOpsUi() {
    const map = document.getElementById('gMap');
    if (!map) return;
    let el = document.getElementById('gAirOps');
    const sel = document.getElementById('gMapSel');
    const on = !!(sel && sel.value === 'airspace' && !(this.net && this.net.role));
    if (!on) {
      if (el) el.remove();
      return;
    }
    if (!el) {
      el = document.createElement('div');
      el.id = 'gAirOps';
      el.className = map.className;
      map.insertAdjacentElement('afterend', el);
    }
    const C = this.airOpsCfg();
    const opt = (o, v) =>
      Object.keys(o)
        .map((k) => `<option value="${k}"${k === v ? ' selected' : ''}>${escHtml(o[k].name)}</option>`)
        .join('');
    const best = C.best[C.mis + ':' + C.diff];
    el.innerHTML =
      `<span>空戰</span><span><select id="gAirMis" title="${escHtml(AIR_MIS[C.mis].desc)}">${opt(AIR_MIS, C.mis)}</select>` +
      `<select id="gAirDiff" title="難度：敵機的 AP／火力、同時開火的數量、脫離戰鬥的回復">${opt(AIR_DIFF, C.diff)}</select>` +
      `<select id="gAirWing" title="僚機：友軍的空戰機甲，會自己找敵機攻擊">${[0, 1, 2].map((n) => `<option value="${n}"${n === C.wing ? ' selected' : ''}>${n ? `僚機 ${n}` : '沒有僚機'}</option>`).join('')}</select>` +
      `<span class="dim" id="gAirBest">最高分 ${best ? best.toLocaleString() : '—'}</span></span>`;
    const bind = (id, k, num) => {
      const s = document.getElementById(id);
      s.onchange = () => {
        C[k] = num ? +s.value : s.value;
        this.airOpsSave();
        this.airOpsUi();
      };
    };
    bind('gAirMis', 'mis');
    bind('gAirDiff', 'diff');
    bind('gAirWing', 'wing', true);
  },
});
