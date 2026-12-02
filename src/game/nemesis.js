// Game：宿敵（主線擴充 D2，data/nemesis.js、docs/campaign-expansion-design.md）——擊倒玩家的敵對 AC、精英、帶詞綴的敵人
// 記進 save.story.nemesis；之後的一般區段有機率闖進來（升級、對玩家常用的武器屬性加抗性），擊破給獎金與零件（loot.js），
// 被擊破 2 次退場。只有單人。台詞用 commSay（說話者 enemy、名字換成宿敵的）。
import { SFX } from '../audio/audio.js';
import { pick, rnd } from '../core/math.js';
import { ATTRS, ATTR_KEYS, weaponAttr } from '../data/attrs.js';
import { AC_ROSTER } from '../data/enemies.js';
import { partById, weaponById } from '../data/parts.js';
import { escHtml } from '../core/html.js';
import { NEM, NEM_CALLS, NEM_LINES, NEM_TITLES, fill } from '../data/nemesis.js';
import { THEMES } from '../world/world.js';
import { Game } from './game.js';

const NEM_GONE_MAX = 8; // 已退場的宿敵記幾筆
const baseName = (n) =>
  String(n || '')
    .replace(/^【[^】]*】/, '')
    .replace(/^宿敵 /, '')
    .replace(/^敵對 AC「(.*)」$/, '$1');

Object.assign(Game.prototype, {
  nemList() {
    const st = this.campStory();
    if (!Array.isArray(st.nemesis)) st.nemesis = [];
    return st.nemesis;
  },
  // 退場的宿敵（作戰室的宿敵一覽的「已退場」）：save.story.nemGone，最近的在前、最多 NEM_GONE_MAX 筆
  nemGoneAdd(n, pushed = false) {
    const st = this.campStory();
    if (!Array.isArray(st.nemGone)) st.nemGone = [];
    st.nemGone.unshift({
      name: n.name,
      lv: n.lv,
      wins: n.wins,
      losses: n.losses,
      place: n.place || '',
      pushed,
    });
    if (st.nemGone.length > NEM_GONE_MAX) st.nemGone.length = NEM_GONE_MAX;
  },
  // 圖示列的紅點：新的宿敵、升級了的
  nemUnseen() {
    return this.nemList().filter((n) => n.seen === false).length;
  },
  // 作戰室的宿敵一覽（docs/hub-ui.md、docs/campaign-expansion-design.md 的 D2）：目前的宿敵（等級、戰績、強化、
  // 機體與武裝、擊破獎金）與退場的紀錄；打開時把紅點清掉
  hubNem(open) {
    const el = document.getElementById('hubNemBox');
    el.style.display = open ? '' : 'none';
    if (!open) return;
    SFX.ui(null, 'ui_panel_open');
    const list = this.nemList();
    const gone = this.campStory().nemGone || [];
    const pct = (v) => Math.round(v * 100) + '%';
    const card = (n) => {
      const A = n.asm || {};
      const at = ATTRS[n.hate];
      const res = Math.min(NEM.RES_MAX, NEM.RES_K * n.lv);
      const hp = 1.5 * (1 + NEM.HP_K * n.lv);
      const bounty = Math.round((NEM.BOUNTY[0] + NEM.BOUNTY[1] * n.lv) / 100) * 100;
      const left = Math.max(1, NEM.RETIRE - (n.losses || 0));
      const pips = Array.from(
        { length: NEM.LV_MAX },
        (_, i) => `<i class="${i < n.lv ? 'on' : ''}"></i>`,
      ).join('');
      const frame = ['head', 'core', 'arms', 'legs']
        .filter((k) => A[k])
        .map((k) => escHtml(partById(k, A[k]).name))
        .join('・');
      const arms = [
        ['rarm', '右手'],
        ['larm', '左手'],
        ['rback', '右肩'],
        ['lback', '左肩'],
      ]
        .map(([k, lb]) => {
          const d = weaponById(A[k]);
          if (!d || d.type === 'none') return '';
          const a = ATTRS[weaponAttr(d)];
          return `<span>${lb} ${escHtml(d.name)}${a ? `<b style="color:${a.color}">${a.short}</b>` : ''}</span>`;
        })
        .filter(Boolean)
        .join('');
      const row = (k, v) => `<div class="nemRow"><span>${k}</span><div>${v}</div></div>`;
      return (
        `<div class="nemCard${n.seen === false ? ' new' : ''}">` +
        `<div class="nemTop"><b>${escHtml(n.name)}</b><span class="nemLv">Lv ${n.lv}<span class="nemPips">${pips}</span></span>` +
        (n.seen === false ? '<em>NEW</em>' : '') +
        '</div>' +
        row('戰績', `擊倒你 ${n.wins} 次・被你擊破 ${n.losses || 0} 次（再擊破 ${left} 次退場）`) +
        row('最後交手', escHtml(n.place || '—')) +
        row(
          '強化',
          `AP 是一般敵對機甲的 ×${hp.toFixed(2)}・火力 +${pct(NEM.DMG_K * n.lv)}` +
            (at
              ? `・對<b style="color:${at.color}">${at.name}</b>抗性 ${pct(res)}（擊倒你時你右手武器的屬性）`
              : ''),
        ) +
        (frame ? row('機體', frame) : '') +
        (arms ? row('武裝', `<div class="nemArms">${arms}</div>`) : '') +
        row('擊破獎金', `${bounty.toLocaleString()} SP＋一定掉一個它的零件`) +
        '</div>'
      );
    };
    let h =
      `<div class="nemNote">擊倒你的敵對機甲、精英與帶詞綴的敵人會記住你，成為宿敵（最多 ${NEM.MAX} 個，再多時等級最低的離開）。` +
      `之後的一般區段有 ${pct(NEM.CHANCE)} 的機率闖入（一次出擊最多一次）；每再擊倒你一次就升一級（最高 Lv${NEM.LV_MAX}）。被你擊破 ${NEM.RETIRE} 次退場。` +
      '只在主線的單人出擊（作戰紀錄的重打與多人沒有）。</div>';
    h += list.length
      ? list
          .slice()
          .sort((a, b) => b.lv - a.lv || b.wins - a.wins)
          .map(card)
          .join('')
      : '<p class="dim">目前沒有宿敵。</p>';
    if (gone.length)
      h +=
        '<h4 class="nemGoneH">已退場</h4>' +
        gone
          .map(
            (g) =>
              `<div class="nemGone"><b>${escHtml(g.name)}</b><span>Lv ${g.lv}・擊倒你 ${g.wins} 次・被你擊破 ${g.losses} 次${g.pushed ? '・被新的宿敵擠走' : ''}</span></div>`,
          )
          .join('');
    document.getElementById('hubNemList').innerHTML = h;
    // 看過了：紅點清掉
    let seen = false;
    for (const n of list)
      if (n.seen === false) {
        n.seen = true;
        seen = true;
      }
    if (seen) {
      this.writeSave();
      this.renderHubNem();
    }
  },
  // 圖示列的「宿敵」按鈕：有宿敵或退場紀錄才出現，名稱帶目前的數量，紅點＝新的宿敵與升級
  renderHubNem() {
    const b = document.getElementById('btnHubNem');
    if (!b) return;
    const n = this.nemList().length,
      gone = (this.campStory().nemGone || []).length;
    b.style.display = n || gone ? '' : 'none';
    b.querySelector('.hdT').textContent = `宿敵（${n}／${NEM.MAX}）`;
    const u = this.nemUnseen(),
      e = b.querySelector('.hdN');
    e.textContent = u ? u : '';
    e.classList.toggle('on', u > 0);
  },
  nemOn() {
    const c = this.camp;
    return !!c && !this.campMp() && (!c.replay || !!(c.free && c.free.nem)); // 自由出擊：作戰設定開了才有
  },
  // 玩家被擊倒（onPlayerDead，主線單人）：擊倒的敵人變成宿敵，或已經是宿敵的升級
  nemRecord() {
    if (!this.nemOn()) return;
    const k = this.player && this.player.lastHitEnt;
    if (!k || k.team !== 'enemy' || k.isBoss || k.ai === 'part' || k.ai === 'colossus') return;
    const list = this.nemList();
    const place = THEMES[this.worldTheme] ? THEMES[this.worldTheme].name : '';
    let n = k.nemId ? list.find((x) => x.id === k.nemId) : null;
    if (n) {
      n.wins++;
      n.lv = Math.min(NEM.LV_MAX, n.lv + 1);
      n.place = place;
      n.seen = false; // 作戰室的宿敵一覽：圖示列的紅點
      SFX.aiPlay('nemesis_levelup', 0.9, 1, 0.02, 1, null, 'ui'); // 宿敵升級（自製音效）
      this.commSay('enemy', fill(pick(NEM_LINES.win), n), '宿敵 ' + n.name);
      this.writeSave();
      return;
    }
    const big = k.ai === 'ac' || k.ace || (this.camp.ss && this.camp.ss.elite === k);
    if (!big && !k.af) return;
    const w = this.player.weapons && (this.player.weapons.rarm || this.player.weapons.larm);
    const hate = w && w.def && w.def.type !== 'none' ? weaponAttr(w.def) : 'kin';
    let name, asm, ai, pal, wantDist;
    const title = () => {
      const i = Math.floor(Math.random() * NEM_TITLES.length);
      return `${NEM_TITLES[i]}的 ${NEM_CALLS[i]}-${Math.floor(rnd(2, 99))}`;
    };
    if (big && k.asm) {
      name = baseName(k.name);
      if (!name || name === '敵對機甲') name = title(); // 沒有名字的敵對 AC：取一個稱號
      asm = { ...k.asm };
      ai = k.ai === 'ac' || !k.ai ? 'ac' : k.ai;
      pal = k.palKey || 'enemy';
      wantDist = (k.opts && k.opts.wantDist) || 25;
    } else {
      // 雜兵升格：駕駛員換了一台 AC
      name = title();
      const r = pick(Object.values(AC_ROSTER));
      asm = { ...r.asm };
      ai = 'ac';
      pal = r.pal;
      wantDist = r.wantDist || 25;
    }
    n = {
      id: Date.now() % 1e9,
      name,
      asm,
      ai,
      pal,
      wantDist,
      lv: 1,
      wins: 1,
      losses: 0,
      hate,
      place,
      seen: false,
    };
    list.push(n);
    // 最多 NEM.MAX 個：拿掉等級最低的
    if (list.length > NEM.MAX) {
      const low = list.reduce((a, b) => (b.lv < a.lv ? b : a));
      list.splice(list.indexOf(low), 1);
      this.nemGoneAdd(low, true);
    }
    SFX.aiPlay('nemesis_levelup', 0.9, 1, 0.02, 1, null, 'ui'); // 新的宿敵（擊倒玩家後記下）
    this.commSay('enemy', fill(pick(NEM_LINES.born), n), '宿敵 ' + n.name);
    this.writeSave();
  },
  // 區段開始（campEnterSeg）：這一段會不會有宿敵闖進來
  nemPlan(type) {
    const c = this.camp;
    if (!this.nemOn() || c.nemDone || ['supply', 'air', 'boss', 'colossus'].includes(type)) return;
    const list = this.nemList();
    if (!list.length) return;
    if (!(this.nemForce || Math.random() < NEM.CHANCE)) return;
    c.nemPend = { t: this.nemForce ? 0.1 : rnd(NEM.DELAY[0], NEM.DELAY[1]), id: pick(list).id };
  },
  // 每格（campTick）
  nemTick(dt) {
    const c = this.camp;
    if (!c || !c.nemPend || this.state !== 'play') return;
    if ((c.nemPend.t -= dt) > 0) return;
    const n = this.nemList().find((x) => x.id === c.nemPend.id);
    c.nemPend = null;
    if (!n) return;
    c.nemDone = true;
    this.nemSpawn(n);
  },
  nemSpawn(n) {
    const res = [0, 0, 0];
    const i = ATTR_KEYS.indexOf(n.hate);
    if (i >= 0) res[i] = Math.min(NEM.RES_MAX, NEM.RES_K * n.lv);
    const p = this.player;
    const at = this.waveEdgePoint(p.pos);
    const e = this.spawnEnemy({
      name: '宿敵 ' + n.name,
      asm: { ...n.asm },
      pal: n.pal || 'enemy',
      scale: 1,
      hpMul: 1.5 * (this.scaleHp || 1) * (1 + NEM.HP_K * n.lv),
      dmgMul: (this.scaleDmg || 1) * (1 + NEM.DMG_K * n.lv),
      stabMul: 1.3,
      ai: n.ai || 'ac',
      wantDist: n.wantDist || 25,
      res,
      ace: true,
      at:
        at && at.x !== undefined ? new THREE.Vector3(at.x, this.world.groundAt(at.x, at.z, 999), at.z) : null,
    });
    e.nemesis = true;
    e.nemId = n.id;
    if (!SFX.aiPlay('nemesis_intrude', 1, 1, 0.02, 1, p.pos)) SFX.play('alarm', 0.7, 0.9, 0, 0.3, p.pos);
    this.flashMsg(`宿敵 ${n.name} 闖入`, 0xff4d4d, 2.8, { k: 'ace', m: n.name, s: `宿敵 Lv${n.lv}・闖入` });
    this.commSay('enemy', fill(pick(NEM_LINES.back), { ...n, n: n.wins }), '宿敵 ' + n.name);
    return e;
  },
  // 擊破（onEnemyKilled，房主／單機）
  nemKilled(e) {
    if (!e.nemId || !this.camp) return;
    const list = this.nemList();
    const n = list.find((x) => x.id === e.nemId);
    if (!n) return;
    n.losses++;
    const v = Math.round((NEM.BOUNTY[0] + NEM.BOUNTY[1] * n.lv) / 100) * 100;
    this.save.coam += v;
    this.missionEarned = (this.missionEarned || 0) + v;
    this.bountyPops.push({ txt: '+' + v.toLocaleString() + ' SP', life: 2.2, y: 0 });
    SFX.aiPlay('nemesis_down', 1, 1, 0.02, 1, null, 'ui'); // 宿敵擊破（自製音效；只有單人）
    this.flashMsg(`宿敵 ${n.name} 擊破 — +${v.toLocaleString()} SP`, 0xffd060, 2.6, {
      k: 'good',
      m: '宿敵擊破',
      s: n.name,
    });
    if (n.losses >= NEM.RETIRE) {
      list.splice(list.indexOf(n), 1);
      this.nemGoneAdd(n);
      this.commSay('enemy', fill(pick(NEM_LINES.retire), n), '宿敵 ' + n.name);
    } else this.commSay('enemy', fill(pick(NEM_LINES.down), n), '宿敵 ' + n.name);
    this.writeSave();
  },
});
