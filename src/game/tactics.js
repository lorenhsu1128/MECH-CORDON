// Game：主線的戰術模組（data/modules.js）——三選一（出口獎勵）、補給區段的商店、延續到整章結束
// 持有的模組存在 save.story.mods＝{ chapter, list: [{ id, lv }] }；紀錄點另外保存一份（失敗重試時還原）
import { SFX } from '../audio/audio.js';
import { escHtml } from '../core/html.js';
import { SORTIES } from '../data/campaign.js';
import {
  LEGEND_MAX,
  LEGEND_NEED,
  MODULES,
  MOD_TIPS,
  legendPickN,
  modFxCompare,
  modLabel,
  modOffer,
  modsPm,
  RESONANCE,
  resoOf,
  resoTag,
} from '../data/modules.js';
import { BRIEFINGS, FACTIONS } from '../data/story.js';
import { Game } from './game.js';

// 自動化測試（網址帶 ?test）：模組表（scripts/boss-bench.js 的配裝）
if (typeof location !== 'undefined' && /[?&]test\b/.test(location.search))
  window.__mods = { MODULES, modsPm };

Object.assign(Game.prototype, {
  // 目前這一章持有的模組（換章時清空）
  campMods(chapter) {
    if (this.camp && this.camp.replay) return (this.camp.rmods = this.camp.rmods || []); // 作戰紀錄的重打
    const st = this.campStory();
    if (!st.mods || typeof st.mods !== 'object' || !Array.isArray(st.mods.list))
      st.mods = { chapter: 0, list: [] };
    if (chapter && st.mods.chapter !== chapter) st.mods = { chapter, list: [] };
    st.mods.list = st.mods.list.filter((m) => MODULES[m.id]);
    return st.mods.list;
  },
  campSetMods(list) {
    if (this.camp && this.camp.replay) {
      this.camp.rmods = list.map((m) => ({ ...m }));
      return;
    }
    const st = this.campStory();
    st.mods = { chapter: (st.mods && st.mods.chapter) || 0, list: list.map((m) => ({ ...m })) };
  },
  // 玩家機體的加成：駕駛員（PvE）＋模組
  campPilotPm() {
    const pm = { ...(this.pilotLocalMods('pve') || { pf: {} }) };
    const mp = modsPm(this.campMods());
    for (const k in mp) pm[k] = (pm[k] || 0) + mp[k];
    return pm;
  },
  // 有沒有玩家持有這個模組（加成表的鍵；data/modules.js 的 lg* 行為模組）
  lgAny(k) {
    return this.lgMax(k) > 0;
  },
  // 玩家持有的最高等級倍率（一般模組的 lg* 鍵＝LV_MUL：1／1.6／2.2）
  lgMax(k) {
    let v = 0;
    for (const p of this.playersAlive()) if (p.pmv) v = Math.max(v, p.pmv(k));
    return v;
  },
  // 敵人的投射物（對這台機體來說；entities/mech-legend.js 的近迫防禦、停滯力場）
  lgHostileShot(p, ent) {
    const o = p.owner;
    if (o) return o !== ent && this.isHostile(o, ent);
    return !!p.team && p.team !== ent.team;
  },
  // 傳說模組「停滯力場」：投射物在力場裡的時間倍率（projectile.js 的 update）
  // 「零式加速」：持有者 30 m 內的敵人投射物 ×0.35
  lgFieldK(p) {
    for (const Z of this.lgZeros || [])
      if (Z.t > 0 && this.lgHostileShot(p, Z.owner) && p.pos.distanceTo(Z.owner.pos) < 30 * this.fx.k)
        return 0.35;
    for (const f of this.lgFields || [])
      if (f.t > 0 && this.lgHostileShot(p, f.owner) && p.pos.distanceTo(f.pos) < f.r) return 0.3;
    return 1;
  },
  // 傳說模組「零式加速」：敵人的時間倍率（game.js 的 aiStep；持有者 30 m 內）
  lgZeroK(e) {
    for (const Z of this.lgZeros || [])
      if (Z.t > 0 && !Z.owner.dead && e.pos.distanceTo(Z.owner.pos) < 30 * this.fx.k) return 0.35;
    return 1;
  },
  // 客機（多人）：房主的零式加速 lgz、停滯力場 lgf——客機的子彈也照它變慢；計時由這裡（clientTick）倒數
  lgNetEv(e) {
    const o = this.entById(+e.i);
    if (!o) return;
    const d = Math.max(0, Math.min(10, +e.d || 0));
    if (e.t === 'lgz') {
      this.lgZeros = (this.lgZeros || []).filter((z) => z.owner !== o);
      this.lgZeros.push({ owner: o, t: d });
    } else if (Array.isArray(e.p)) {
      const pos = new THREE.Vector3(+e.p[0] || 0, +e.p[1] || 0, +e.p[2] || 0);
      (this.lgFields = this.lgFields || []).push({ owner: o, pos, r: +e.r || 0, t: d, ringT: 99 });
    }
  },
  lgClientTick(dt) {
    if (this.lgZeros) {
      for (const z of this.lgZeros) z.t -= dt;
      this.lgZeros = this.lgZeros.filter((z) => z.t > 0);
      if (!this.lgZeros.length) this.lgZeros = null;
    }
    if (this.lgFields) {
      for (const f of this.lgFields) f.t -= dt;
      this.lgFields = this.lgFields.filter((f) => f.t > 0);
      if (!this.lgFields.length) this.lgFields = null;
    }
  },
  // 改變打法的模組：擊破時（mission.js 的 onEnemyKilled，房主／單機）
  modKillFx(e, from) {
    from.lgKill(e); // 傳說模組（entities/mech-legend.js）
    if (from.gx) from.gearKill(e); // 零件品級的詞條（entities/mech-gear.js）
    const kb = from.pmv('killBlast');
    if (kb > 0) {
      // 連鎖殉爆：爆炸再擊破的敵人也會爆炸
      const c = e.center();
      this.explodeAt(c, Math.min(e.maxHp * 0.35, 2600) * kb, 700 * kb, (6 + kb * 2) * this.fx.k, from, false);
      this.fx.shockwave(c, 6 + kb * 2, 0xff8030, 0.35);
    }
    const ks = from.pmv('killStag');
    if (ks > 0) {
      const R = (8 + ks * 2) * this.fx.k;
      this.fx.shockwave(e.center(), R / this.fx.k, 0x9fd8ff, 0.4);
      for (const h of this.enemies) {
        if (h.dead || h === e || h.isBoss || h.ai === 'objective' || h.pos.distanceTo(e.pos) > R) continue;
        h.acs = h.acsMax;
        h.staggerT = Math.max(h.staggerT, 1.6);
        this.netEv({ t: 'stag', i: h.id });
      }
    }
  },
  // 整章的出擊都完成時清空模組
  campChapterCheck(chapter) {
    const st = this.campStory();
    // 依陣營抉擇不會出現的出擊、周目限定的委託（BRIEFINGS 的 cycle）不算
    const all = Object.keys(SORTIES).filter(
      (sid) =>
        SORTIES[sid].chapter === chapter &&
        this.hubSortieState(sid) !== 'hidden' &&
        !(BRIEFINGS[sid] && BRIEFINGS[sid].cycle),
    );
    if (all.every((sid) => st.done[sid])) {
      st.mods = { chapter: chapter + 1, list: [] };
      return true;
    }
    return false;
  },
  // ---------- 三選一 ----------
  // 打開選擇畫面（遊戲暫停）；faction＝null 時任意委託方
  // legend＝固定放一個傳說模組（精英、大型兵器、最後一段擊破後；data/modules.js 的 modOffer）
  campOpenPick(faction, title, legend) {
    const opts = modOffer(this.campMods(), faction, Math.random, legendPickN(this.campMods()), !!legend); // 共鳴＝四選一
    // 委託板的「傳說模組的預約」（board.js 的 boardEnd）：這一次的三選一第一張換成它（還沒持有、傳說沒滿時；出現就用掉）
    const st = this.campStory();
    const res = st.lgRes;
    const sameSortie = this.camp && st.lgResSid === this.camp.sid;
    if (res && MODULES[res] && !sameSortie && !(this.net && this.net.role === 'client')) {
      const mine = this.campMods();
      const nLg = mine.filter((m) => MODULES[m.id] && MODULES[m.id].legend).length;
      if (!mine.some((m) => m.id === res) && nLg < LEGEND_MAX) {
        const k = opts.findIndex((o) => o.id === res);
        if (k >= 0) opts.splice(k, 1);
        opts.unshift({ id: res, lv: 1, res: true });
        if (opts.length > Math.max(3, legendPickN(mine))) opts.pop();
      }
      st.lgRes = null;
      st.lgResSid = null;
      this.writeSave();
    }
    resoTag(opts, this.campMods()); // 共鳴的組合技（卡片上的金色一行）
    // 冒煙測試：直接選第一個（傳說模組會改變打法，自動選的時候略過，其他測試的結果才穩定）
    if (this.autoPickMod)
      return opts.length && this.campTakeMod(opts.find((o) => !MODULES[o.id].legend) || opts[0]);
    if (!opts.length) return this.flashMsg('沒有可以選的模組（全部已滿級）', 0x8a97a6, 2);
    if (!(this.net && this.net.role)) {
      // 單人暫停；多人不暫停（其他玩家還在打）
      this.modPrev = this.state;
      this.state = 'modpick';
    }
    this.modOpts = opts;
    SFX.cue('mod');
    const $ = (id) => document.getElementById(id);
    const F = FACTIONS[faction];
    $('mpTitle').textContent = title || (F ? `${F.name} 提供的戰術模組` : '戰術模組');
    $('mpSub').textContent =
      '選一個（從下一個區段開始生效，延續到這一章結束）' +
      (legend &&
      !opts.some((o) => MODULES[o.id].legend) &&
      this.campMods().filter((m) => MODULES[m.id] && MODULES[m.id].legend).length < LEGEND_MAX
        ? `；還沒有委託方符合傳說模組的條件（持有同一家的模組 ${LEGEND_NEED} 個），改成一個升級`
        : '');
    if (opts[0] && opts[0].res) $('mpSub').textContent += '；★ 第一張是委託板預約的傳說模組';
    $('mpCards').innerHTML = opts.map((o, i) => this.modCardHtml(o, i, '選擇')).join('');
    $('mpDuo').innerHTML = this.guideDuoHtml(faction);
    $('mpSkip').textContent = '略過';
    $('mpSkip').style.display = '';
    $('modPick').classList.add('on');
    for (const b of $('mpCards').querySelectorAll('button[data-i]'))
      b.onclick = () => this.campTakeMod(this.modOpts[Number(b.dataset.i)]);
  },
  modCardHtml(o, i, btn, price) {
    const M = MODULES[o.id];
    const F = M.faction === 'duo' ? null : FACTIONS[M.faction];
    const col = F ? F.color : '#ff8ad8';
    const tag = M.faction === 'duo' ? `雙重：${M.need.map((f) => FACTIONS[f].short).join('＋')}` : F.short;
    // 白話效果、數值（升級時前後比較）、對目前武器的適用性
    const fit = this.guideFit(o.id);
    const vals = modFxCompare(o.id, o.lv)
      .map((t) => `<div>${escHtml(t)}</div>`)
      .join('');
    // 傳說模組：金框、★、沒有等級（data/modules.js 的 legend）
    if (M.legend)
      return `<div class="mpCard legend" style="border-color:#ffd060;--mc:#ffd060"><div class="mpTag" style="color:#ffd060">★ 傳說模組　${escHtml(tag)}</div><b>${escHtml(M.name)}</b><div class="mpTip">${escHtml(M.desc)}</div>${o.rs && RESONANCE[o.rs] ? `<div class="mpReso">✦ 共鳴「${escHtml(RESONANCE[o.rs].name)}」：${escHtml(RESONANCE[o.rs].desc)}</div>` : ''}<div class="dim">改變規則、不能升級；最多持有 ${LEGEND_MAX} 個。持有兩家的傳說時共鳴：之後的三選一變成四選一</div><button data-i="${i}"${price && this.save.coam < price ? ' disabled' : ''}>${escHtml(btn)}${price ? `（${price.toLocaleString()} SP）` : ''}</button></div>`;
    return `<div class="mpCard" style="border-color:${col};--mc:${col}"><div class="mpTag" style="color:${col}">${escHtml(tag)}${o.lv > 1 ? `　強化 Lv${o.lv - 1} → Lv${o.lv}` : '　新'}</div><b>${escHtml(M.name)} Lv${o.lv}</b><div class="mpTip">${escHtml(MOD_TIPS[o.id] || M.desc)}</div><div class="dim">${vals}</div>${fit ? `<div class="mpFit${fit.bad ? ' bad' : ''}">${escHtml(fit.txt)}</div>` : ''}<button data-i="${i}"${price && this.save.coam < price ? ' disabled' : ''}>${escHtml(btn)}${price ? `（${price.toLocaleString()} SP）` : ''}</button></div>`;
  },
  campTakeMod(o) {
    if (!o) return this.campClosePick();
    const list = this.campMods().slice();
    const cur = list.find((m) => m.id === o.id);
    if (cur) cur.lv = o.lv;
    else list.push({ id: o.id, lv: o.lv });
    this.campSetMods(list);
    this.writeSave();
    SFX.ui(null, 'mod_take');
    this.flashMsg(`取得戰術模組：${modLabel(o.id, o.lv)}`, 0xffd060, 2.6);
    this.campClosePick();
  },
  campClosePick() {
    document.getElementById('modPick').classList.remove('on');
    if (this.state === 'modpick') {
      this.state = this.modPrev === 'modpick' ? 'play' : this.modPrev || 'play';
      this.lastT = performance.now();
    }
    // 排隊的三選一（Boss 擊破評價 S 的獎勵、傳說模組）：字串＝委託方（Boss 擊破評價 S），物件＝{ f, title, legend }
    if (this.modPickQ && this.modPickQ.length) {
      const q = this.modPickQ.shift();
      setTimeout(
        () =>
          typeof q === 'string'
            ? this.campOpenPick(q, 'Boss 擊破評價 S 的獎勵')
            : this.campOpenPick(q.f, q.title, q.legend),
        300,
      );
    }
    // 客機：房主送來、排隊中的三選一（campaign-mp.js 的 cpick）
    if (this.cpickQ && this.cpickQ.length && this.net && this.net.role === 'client') {
      const d = this.cpickQ.shift();
      setTimeout(() => this.campClientMsg(d), 300);
    }
    this.campChoicePendShow(); // 排隊的抉擇說明卡（guide.js）
    this.fpRelock(); // 追尾／第一人稱：選完直接回到瞄準（first-person.js）
  },
  // 三選一：已經有一個開著時排隊（campClosePick 接著開）
  campQueuePick(f, title, legend) {
    if (document.getElementById('modPick').classList.contains('on') || this.state === 'modpick')
      (this.modPickQ = this.modPickQ || []).push({ f, title, legend });
    else this.campOpenPick(f, title, legend);
  },
  // ---------- 商店（補給區段） ----------
  campOpenShop() {
    const L = this.campLevel();
    const price = Math.round((7000 + L * 1500) / 100) * 100;
    const opts = modOffer(this.campMods(), null, Math.random, 2);
    if (!opts.length || this.autoPickMod) return;
    if (!(this.net && this.net.role)) {
      // 單人暫停；多人不暫停（其他玩家還在打）
      this.modPrev = this.state;
      this.state = 'modpick';
    }
    this.modOpts = opts;
    SFX.cue('mod');
    const $ = (id) => document.getElementById(id);
    $('mpTitle').textContent = '補給站的商店';
    $('mpSub').textContent = `用 SP 購買戰術模組（持有 ${this.save.coam.toLocaleString()} SP）`;
    $('mpCards').innerHTML = opts.map((o, i) => this.modCardHtml(o, i, '購買', price)).join('');
    $('mpDuo').innerHTML = this.guideDuoHtml(null);
    $('mpSkip').textContent = '略過';
    $('mpSkip').style.display = '';
    $('modPick').classList.add('on');
    for (const b of $('mpCards').querySelectorAll('button[data-i]'))
      b.onclick = () => {
        if (this.save.coam < price) return;
        this.save.coam -= price;
        this.campTakeMod(this.modOpts[Number(b.dataset.i)]);
      };
  },
  // 客機：房主送來的選項（自己選、回報房主；price＝商店價格，自己付 COAM）
  campShowPick(opts, title, onPick, price) {
    if (!opts.length) return;
    if (this.autoPickMod) return onPick(opts[0]);
    const $ = (id) => document.getElementById(id);
    this.modOpts = opts;
    $('mpTitle').textContent = title;
    $('mpSub').textContent = price
      ? `用 SP 購買（持有 ${this.save.coam.toLocaleString()} SP）`
      : '選一個（從下一個區段開始生效，延續到這一章結束）';
    if (!price && opts[0] && opts[0].res) $('mpSub').textContent += '；★ 第一張是委託板預約的傳說模組';
    $('mpCards').innerHTML = opts
      .map((o, i) => this.modCardHtml(o, i, price ? '購買' : '選擇', price))
      .join('');
    const f0 = opts[0] && MODULES[opts[0].id] && MODULES[opts[0].id].faction;
    $('mpDuo').innerHTML = this.guideDuoHtml(!price && f0 && f0 !== 'duo' ? f0 : null);
    $('mpSkip').textContent = '略過';
    $('modPick').classList.add('on');
    for (const b of $('mpCards').querySelectorAll('button[data-i]'))
      b.onclick = () => {
        if (price) {
          if (this.save.coam < price) return;
          this.save.coam -= price;
          this.writeSave();
        }
        SFX.ui(null, 'mod_take');
        onPick(this.modOpts[Number(b.dataset.i)]);
        this.campClosePick();
      };
  },
  // 持有模組的一覽（轉場畫面、車庫整備、機庫）
  campModsHtml() {
    const list = this.campMods();
    if (!list.length) return '<span class="dim">戰術模組：尚未取得</span>';
    const rs = resoOf(list)
      .map((k) => `<span class="modChip reso">✦ 共鳴「${escHtml(RESONANCE[k].name)}」</span>`)
      .join('');
    return (
      rs +
      '<span class="dim">戰術模組：</span>' +
      list
        .map((m) => {
          const M = MODULES[m.id];
          const F = M.faction === 'duo' ? null : FACTIONS[M.faction];
          return `<span class="modChip" style="border-color:${F ? F.color : '#ff8ad8'}" title="${escHtml(modLabel(m.id, m.lv))}">${escHtml(M.name)} ${m.lv}</span>`;
        })
        .join('') +
      this.guideModsSum()
    );
  },
});
