// Game：作戰室的委託板（主線擴充 C2，data/board.js、docs/campaign-expansion-design.md）——短委託的清單、接受（可以雇用僚機）、
// 完成時的報酬與換新的委託；規則的判斷 campRule（各處的掛勾：mech-entity.js 的 fire／move／takeDamage、campaign.js、
// affix.js、seg-ops.js）。多人時房主在大廳「主線合作」接（mp-lobby.js），規則以 campView 的 rule 給客機。
import { escHtml } from '../core/html.js';
import { AIR_ONLY_DMG, AIR_ONLY_T, BOARD_N, HIRE_COST, RULES, boardRegister, genJob } from '../data/board.js';
import { MODULES } from '../data/modules.js';
import { MS } from '../core/scale.js';
import { SEG_TYPES } from '../data/campaign.js';
import { MATS } from '../data/tune.js';
import { WINGMEN, wingFor } from '../data/wingmen.js';
import { THEMES } from '../world/world.js';
import { Game } from './game.js';

Object.assign(Game.prototype, {
  // 雇用僚機的價錢（委託板、多人大廳的委託）
  boardHireCost() {
    const B = this.boardEnsure();
    return HIRE_COST[0] + HIRE_COST[1] * B.chapter;
  },
  // 這次出擊的規則（委託板的出擊才有）
  campRule(k) {
    const c = this.camp;
    // 客機：房主帶來的規則（campView 的 rule，campaign-mp.js）
    if (!c) return !!(this.campC && this.campC.view && this.campC.view.rule === k);
    const so = this.campSortie();
    return !!(so && so.rule === k) || !!(c.free && c.free.rule === k); // 自由出擊的作戰設定（free-ops.js）
  },
  // 規則擋下的武器（fire：玩家操作的機體）
  campRuleBlocks(d) {
    if (!this.camp || !d) return false;
    if (this.campRule('noMissile') && d.type === 'missile') return true;
    if (this.campRule('noMelee') && d.type === 'melee') return true;
    if (this.campRule('meleeOnly') && d.type !== 'melee' && d.type !== 'shield') return true;
    return false;
  },
  // 委託板的「濃霧」：霧拉近（換新的 Fog，渲染風格的管線重新記錄基準）；房主在 campEnterSeg、客機在開局（mp-client.js）
  campRuleFog() {
    if (this.campRule('fog') && this.scene.fog)
      this.scene.fog = new THREE.Fog(
        this.scene.fog.color,
        this.scene.fog.near * 0.3,
        this.scene.fog.far * 0.35,
      );
  },
  // 這次出擊的規則鍵（客機的 campView 用）
  campRuleKey() {
    const so = this.camp && this.campSortie();
    return (so && so.rule) || (this.camp && this.camp.free && this.camp.free.rule) || '';
  },
  // 只有空中跳（房主／單機，campTick 每格）：每台玩家的機體落地連續超過 AIR_ONLY_T 秒，之後每秒受傷 AIR_ONLY_DMG；
  // 本機玩家的提示寫在任務資訊（c.hint）
  boardRuleTick(dt) {
    if (!this.campRule('airOnly') || this.state !== 'play') return;
    const c = this.camp;
    for (const p of this.players && this.players.length ? this.players : [this.player]) {
      if (!p || p.dead || p.downed) continue;
      p.aoT = p.grounded ? (p.aoT || 0) + dt : 0;
      if (p.isPlayer && p.aoT > 0.8)
        c.hint =
          p.aoT < AIR_ONLY_T
            ? `地面通電：${(AIR_ONLY_T - p.aoT).toFixed(1)} 秒內離地`
            : '地面通電中：跳起來！';
      if (p.aoT < AIR_ONLY_T) continue;
      p.aoAcc = (p.aoAcc || 0) + dt;
      if (p.aoAcc < 0.5) continue;
      p.aoAcc = 0;
      const f = p.pos.clone();
      this.fx.arc(f.setY(f.y + 0.6 * MS), 1.6, 0x9fe0ff);
      p.takeDamage(p.maxHp * AIR_ONLY_DMG * 0.5, 120, null, p.center(), null, null, null, 'none');
    }
  },
  // 委託板：這一章的委託補到 BOARD_N 個（換章時全部換新）
  boardEnsure() {
    const st = this.campStory();
    const ch = Math.max(1, this.hubChapter ? this.hubChapter() : 1);
    if (!st.board || st.board.chapter !== ch || !Array.isArray(st.board.jobs))
      st.board = { chapter: ch, seq: (st.board && st.board.seq) || 0, jobs: [] };
    const B = st.board;
    while (B.jobs.length < BOARD_N) B.jobs.push(genJob(ch, ++B.seq, Math.random));
    boardRegister(st);
    return B;
  },
  // 委託板：作戰室「委託方」面板的「獨立委託」分頁（guide.js 的 hubFactions）
  hubBoard(open) {
    this.hubFactions(open, 'board');
  },
  hubBoardRender() {
    const B = this.boardEnsure();
    this.writeSave();
    const ch = B.chapter;
    const cost = HIRE_COST[0] + HIRE_COST[1] * ch;
    const wk = wingFor(this.campLastPick(9));
    const matTxt = (m) =>
      Object.keys(MATS)
        .filter((k) => m[k])
        .map((k) => `${MATS[k].name}×${m[k]}`)
        .join('、');
    const rows = B.jobs
      .map((j) => {
        const R = RULES[j.rule];
        const segs = j.segs.map((s) => SEG_TYPES[s.pool[0]].name).join(' → ');
        const lg =
          j.lg && MODULES[j.lg]
            ? `、<span class="boardLg">★ 傳說模組的預約「${escHtml(MODULES[j.lg].name)}」</span>`
            : '';
        return `<div class="facSec boardJob"><div class="facHead"><b>${escHtml(j.name)}</b><span class="dim">${escHtml(THEMES[j.theme] ? THEMES[j.theme].name : '')}・${j.segs.length} 段（${escHtml(segs)}）・Lv${j.level}</span></div><div class="boardRule">⚑ ${escHtml(R.name)}：${escHtml(R.desc)}</div><div class="dim">報酬：${j.coam.toLocaleString()} SP、${escHtml(matTxt(j.mats))}、${Math.round(j.part * 100)}% 機率得到零件${lg}</div><div class="boardBtns"><button data-job="${j.id}">接受委託</button><button data-job="${j.id}" data-hire="1"${this.save.coam < cost ? ' disabled' : ''}>雇用僚機 ${escHtml(WINGMEN[wk].name)} 並接受（${cost.toLocaleString()} SP）</button></div></div>`;
      })
      .join('');
    const busy = !!this.campStory().sortie;
    const res = this.campStory().lgRes;
    const resTxt =
      res && MODULES[res]
        ? `<p class="boardLg">★ 已預約傳說模組「${escHtml(MODULES[res].name)}」：下一次出擊的第一個三選一必定出現</p>`
        : '';
    document.getElementById('hubFacJobN').textContent = ` ${B.jobs.length}`;
    document.getElementById('hubBoardList').innerHTML =
      `<p class="dim">委託板的獨立委託：和主線無關的短委託，1～2 段、帶一條特殊規則；不算進整章完成，完成後換新的委託。多人時房主在大廳的「主線合作」也接得到。</p>${resTxt}${busy ? '<p class="boardBusy">還有進行中的出擊：先繼續或放棄它才能接</p>' : ''}${rows}`;
    for (const b of document.querySelectorAll('#hubBoardList button[data-job]'))
      b.onclick = () => this.boardAccept(+b.dataset.job, !!b.dataset.hire);
  },
  boardAccept(id, hire) {
    const B = this.boardEnsure();
    const job = B.jobs.find((j) => j.id === id);
    if (!job) return;
    const st = this.campStory();
    if (st.sortie) return this.flashMsg('還有進行中的出擊：先繼續或放棄它', 0xff8a50, 2.2);
    if (hire) {
      const cost = this.boardHireCost();
      if (this.save.coam < cost) return this.flashMsg('SP 不足', 0xff4d4d, 1.2);
      this.save.coam -= cost;
    }
    this.hubBoard(false);
    this.campBegin('jb_' + id);
    if (hire && this.camp) {
      this.camp.wingHire = true;
      this.camp.wingK = wingFor(this.campLastPick(9));
      this.campCheckpoint();
    }
    // 帶傷出擊：AP 30%、沒有修復套件
    if (this.camp && job.rule === 'lowAp') {
      this.camp.carry = { hp: 0.3, kits: 0, ammo: {} };
      this.campCheckpoint();
    }
  },
  // 出擊結束（campEnd）：委託板的出擊完成時給素材與零件、換新的委託
  boardEnd(success) {
    const c = this.camp;
    if (!c || !/^jb_/.test(c.sid)) return;
    const st = this.campStory();
    const B = st.board;
    const id = +c.sid.slice(3);
    const job = B && B.jobs.find((j) => j.id === id);
    if (!job || !success || c.replay) return;
    for (const k in job.mats) if (job.mats[k]) this.lootMat(k, job.mats[k]);
    this.gearReward('委託報酬'); // 零件品級：一件至少改良的裝備（gear-loot.js）
    // 傳說模組的預約：下一次出擊的第一個三選一必定出現（tactics.js 的 campOpenPick 用掉）
    if (job.lg && MODULES[job.lg]) {
      st.lgRes = job.lg;
      st.lgResSid = c.sid; // 這次出擊自己的三選一（結果畫面的）不用掉
      this.flashMsg(`委託報酬：預約了傳說模組「${MODULES[job.lg].name}」`, 0xffd060, 3.2);
    }
    // 多人：客機也拿到素材；傳說模組的預約記在房主存檔（story.mpLgRes[暱稱]，campaign-mp.js 的 campMpRes）
    if (this.campMp()) {
      const n = this.net;
      for (const pl of n.players.filter((p) => p.online && p.slot !== n.me)) {
        if (job.lg && MODULES[job.lg]) (st.mpLgRes = st.mpLgRes || {})[pl.nick] = { id: job.lg, sid: c.sid };
        n.tr.send(pl.peerId, { t: 'jrew', m: { ...job.mats }, lg: job.lg && MODULES[job.lg] ? job.lg : '' });
      }
    }
    B.jobs = B.jobs.filter((j) => j !== job);
    this.writeSave();
  },
});
