import { weakText } from '../data/attrs.js';
// Game：HUD 繪製與訊息提示
import { SFX } from '../audio/audio.js';
import { escHtml, setHtml, setText } from '../core/html.js';
import { clamp } from '../core/math.js';
import { DS, MS } from '../core/scale.js';
import { CONSUMABLES, usesAmmo } from '../data/parts.js';
import { meleeChainPos, meleeMove } from '../data/melee.js';
import { PW, PW_FX } from '../data/charge.js';
import { FEEL } from '../data/feel.js';
import { PICKUP_DEFS } from '../world/map-extras.js';
import { ENC_MARK_MIN } from './constants.js';
import { GRADES } from '../data/gear.js';
import { Game } from './game.js';
import { PACE } from '../data/pace.js';

const LH_FULL = 2; // 精簡的 HUD：鎖定提示的完整說明顯示幾秒
const ZONE_WARN = 14; // ×DS：離作戰區域的邊界這麼近時畫面邊緣發光（hud.js 的 zoneEdgeHud）

Object.assign(Game.prototype, {
  // 多連導彈的鎖定數（火控的 lockSpeed；MechEntity.missileN）
  hudMissileLock(p) {
    const out = [];
    for (const k of ['rarm', 'larm', 'rback', 'lback']) {
      const w = p.weapons[k];
      if (!w || w.dropped || w.def.type !== 'missile' || (w.def.count || 1) <= 1) continue;
      out.push(`${p.missileN(w.def, p.lock)}/${w.def.count}`);
    }
    return out.length ? '　導彈鎖定 ' + out.join('・') : '';
  },
  drawSpectateHud(dt) {
    const c = this.hctx;
    const W = innerWidth,
      H = innerHeight;
    c.clearRect(0, 0, W, H);
    const p = this.player;
    if (!p) return;
    setHtml(
      document.getElementById('hudTop'),
      `<div><b>觀戰</b>　${escHtml(this.levelName)}</div><div id="objective">殘存敵軍 ${this.clientAlive || 0}${this.clientWaves ? ' （尚有增援）' : ''} ｜ ${this.missionT.toFixed(0)}s</div><div class="dim" style="font-size:11px">鏡頭 <b>${{ follow: '跟隨', director: '導演', all: '全景', free: '自由', boss: '魔王' }[this.specMode || 'follow']}</b>　V：切換視角　C／1–5：切換模式　Tab／點擊玩家：換人　滾輪：縮放　D：${this.specDetail ? '隱藏' : '顯示'}細節</div>`,
    );
    document.getElementById('hudBottom').style.display = 'none';
    document.getElementById('weapons').style.display = 'none';
    setText(
      document.getElementById('lockHint'),
      this.specMode === 'all'
        ? '全景'
        : this.specMode === 'free'
          ? '自由視角（拖曳平移）'
          : `${this.specMode === 'director' ? '導演' : this.specMode === 'boss' ? '魔王' : '跟隨'} ▸ ${p.name}`,
    );
    // 敵人血條 / 名牌（沿用）
    for (const e of [...this.enemies, ...this.allies]) {
      if (e.dead || e.noLock) continue;
      const s = this.proj(e.center());
      if (!s.in) continue;
      const r = 22 * (e.scale || 1);
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(0,0,0,.5)';
      c.beginPath();
      c.arc(s.x, s.y - r - 6, r * 0.9, Math.PI * 1.1, Math.PI * 1.9);
      c.stroke();
      c.strokeStyle = e.team === 'ally' ? '#80ffb0' : '#fff';
      c.beginPath();
      c.arc(
        s.x,
        s.y - r - 6,
        r * 0.9,
        Math.PI * 1.1,
        Math.PI * 1.1 + Math.PI * 0.8 * clamp(e.hp / e.maxHp, 0, 1),
      );
      c.stroke();
      c.font = '11px Rubik, Noto Sans TC';
      c.fillStyle = 'rgba(255,255,255,.8)';
      c.textAlign = 'center';
      c.fillText(e.name, s.x, s.y - r - 14);
    }
    // 玩家列表與名牌
    let y = 118;
    c.textAlign = 'left';
    for (const q of this.players) {
      const col = this.net.slotColor(q.slot);
      const foc = q === p;
      c.fillStyle = foc ? 'rgba(255,176,32,.25)' : 'rgba(8,12,18,.55)';
      c.fillRect(16, y - 14, this.specDetail ? 300 : 190, this.specDetail ? 62 : 32);
      c.font = 'bold 13px Rubik, Noto Sans TC';
      c.fillStyle = col;
      c.fillText(
        (foc ? '▶ ' : '') +
          q.name +
          (q.dead ? '  ✖' : q.downed ? '  倒地 ' + Math.ceil(q.downT) + 's' : q.aiControlled ? '  (AI)' : ''),
        22,
        y,
      );
      c.fillStyle = 'rgba(0,0,0,.5)';
      c.fillRect(22, y + 5, 170, 6);
      c.fillStyle = q.downed ? '#ff4d4d' : col;
      c.fillRect(22, y + 5, 170 * clamp(q.hp / q.maxHp, 0, 1), 6);
      if (this.specDetail) {
        c.font = '10px Rubik, Noto Sans TC';
        c.fillStyle = '#cfd6e0';
        const w = q.weapons;
        const wl = ['rarm', 'larm', 'rback', 'lback']
          .map((s) => {
            const d = w[s].def;
            if (d.type === 'none') return null;
            return d.name.split(' ')[0] + (usesAmmo(d) ? ` ${w[s].mag}/${w[s].ammo}` : '');
          })
          .filter(Boolean)
          .join('  ');
        c.fillText(
          `AP ${Math.round(q.hp)}/${q.maxHp}  EN ${Math.round(q.en)}  BAL ${Math.round(q.acs)}/${q.acsMax}  套件 ${q.kits}`,
          22,
          y + 24,
        );
        c.fillText(wl, 22, y + 38);
        c.fillText(
          `鎖定：${q.lock ? q.lock.name : '—'}　${q.melee.active ? '近戰 ' + (q.melee.stage + 1) + ' 段' : q.boost ? '推進' : q.hover ? '懸浮' : q.moving ? '移動' : '待機'}`,
          22,
          y + 52,
        );
      }
      y += this.specDetail ? 72 : 40;
      const s = this.proj(q.center());
      if (s.in && !q.dead) {
        c.font = 'bold 12px Rubik, Noto Sans TC';
        c.textAlign = 'center';
        c.fillStyle = col;
        c.fillText(q.name, s.x, s.y - 40);
        c.textAlign = 'left';
      }
    }
    this.drawPopups(c); // 傷害數字（game/juice.js）
    if (this.bosses && this.bosses.length) {
      const hp = this.bosses.reduce((a, b) => a + Math.max(0, b.hp), 0),
        mx = this.bosses.reduce((a, b) => a + b.maxHp, 0);
      document.getElementById('bossHp').style.width = clamp((hp / mx) * 100, 0, 100) + '%';
      this.bossAfHud(); // Boss 的詞綴（game/affix.js）
      this.bossBodyHud(); // 身體部位破壞（game/boss-tier.js）
    }
  },
  // o：文字演出的種類與文字 { k, m 主字, s 副字 }（game/textfx.js；沒給時依顏色判斷種類）
  flashMsg(txt, color = 0xffb020, dur = 1.4, o) {
    this.netEv(o ? { t: 'msg', txt, c: color, d: dur, o } : { t: 'msg', txt, c: color, d: dur });
    const m = document.getElementById('msg');
    if (this.tfxMsg && this.tfxMsg(txt, color, dur, o)) {
      m.classList.remove('on');
      return;
    }
    m.textContent = txt;
    m.style.color = '#' + color.toString(16).padStart(6, '0');
    m.classList.add('on');
    clearTimeout(this._mt);
    this._mt = setTimeout(() => m.classList.remove('on'), dur * 1000);
  },
  flashAlert(txt) {
    this.netEv({ t: 'alert', txt });
    SFX.alert();
    const a = document.getElementById('alert');
    a.textContent = txt;
    a.classList.add('on');
    clearTimeout(this._at);
    this._at = setTimeout(() => a.classList.remove('on'), 1500);
  },
  // key：合併連續命中用的目標（房主是 targetId，客機收到的事件另外帶）
  // part＝被打中的區塊（render/hit-parts.js 的 rig.hb 索引，客機照著閃紅）
  popDamage(pos, val, onPlayer, stag, melee, combo, targetId, impact, key, part) {
    this.pushPopup(pos, val, onPlayer, stag, melee, combo, targetId !== undefined ? targetId : key);
    if (targetId !== undefined)
      this.netEv({
        t: 'pop',
        p: [+pos.x.toFixed(1), +pos.y.toFixed(1), +pos.z.toFixed(1)],
        v: val,
        s: !!stag,
        m: !!melee,
        c: combo || 0,
        i: targetId,
        im: impact || 0,
        pc: part >= 0 ? part : undefined,
      });
  },

  // ---------- HUD ----------
  renderWeaponHud(force) {
    const p = this.player;
    const el = document.getElementById('weapons');
    const keys = this.padActive
        ? {
            rarm: this.padLabel(this.padmap.fireR),
            larm: this.padLabel(this.padmap.fireL),
            rback: this.padLabel(this.padmap.backR),
            lback: this.padLabel(this.padmap.backL),
          }
        : {
            rarm: this.keyLabel(this.keymap.fireR),
            larm: this.keyLabel(this.keymap.fireL),
            rback: this.keyLabel(this.keymap.backR),
            lback: this.keyLabel(this.keymap.backL),
          },
      labels = { rarm: '右手', larm: '左手', rback: '右背', lback: '左背' };
    const slim = document.body.dataset.hud !== 'full'; // 精簡：只留彈數與裝填條，文字用短的
    if (force || !el.children.length) {
      el.innerHTML =
        ['larm', 'rarm', 'lback', 'rback']
          .map(
            (s) =>
              `<div class="wslot" id="ws_${s}"><b>${labels[s]}</b><em>—</em><span class="k">${keys[s]}</span><div class="rl"></div><div class="ar"></div><div class="pw"></div></div>`,
          )
          .join('') +
        ['c1', 'c2']
          .map(
            (s, i) =>
              `<div class="wslot cs" id="ws_${s}"><b>消耗品</b><em>—</em><span class="k">${this.keyLabel(this.keymap[s === 'c1' ? 'cs1' : 'cs2'])}</span><div class="rl"></div></div>`,
          )
          .join('');
    }
    for (const s of ['larm', 'rarm', 'lback', 'rback']) {
      const w = p.weapons[s];
      const d = document.getElementById('ws_' + s);
      if (!d) continue;
      d.classList.toggle('empty', w.def.type === 'none');
      let txt;
      if (w.def.type === 'none') txt = '—';
      else if (w.def.type === 'melee')
        txt =
          p.melee.active && p.melee.slot === s
            ? meleeChainPos(w.def, p.melee.stage) >= 0
              ? `連擊 ${p.melee.stage + 1}/${w.def.combo.length}`
              : (meleeMove(w.def, p.melee.stage) || {}).name || '連擊'
            : `${w.def.combo.length} 段連擊`;
      else if (w.def.type === 'shield') txt = '盾 (被動)';
      else if (w.def.type === 'emp') txt = w.cd > 0 ? `冷卻 ${Math.ceil(w.cd)}s` : '就緒';
      else if (w.def.type === 'empbeam')
        txt = p.empLock ? '過載 (等 EN 回滿)' : w.firing ? '發射中' : 'EN 供能';
      else if (!usesAmmo(w.def))
        txt = w.charging ? '蓄力 ' + Math.round(clamp(w.charge / w.def.chargeT, 0, 1) * 100) + '%' : '∞';
      else txt = (w.reloadT > 0 ? '裝填中' : w.mag) + ' / ' + w.ammo;
      // 蓄力射擊：充能（連射累積）或按住蓄力的進度；充滿時發光並標出強力彈的名稱
      const pk = p.pwKind && p.pwKind(w.def);
      const pv = !pk || pk === 'fin' ? 0 : p.pwMode === 'hold' ? (w.pwCh || 0) / PW.CH_T : w.pwc || 0;
      const full = !!pk && pk !== 'fin' && (pv >= 1 || w.pwReady || w.pwFlashT > 0);
      d.classList.toggle('pwFull', full);
      const pwEl = d.querySelector('.pw');
      if (pwEl) pwEl.style.height = clamp(pv, 0, 1) * 100 + '%';
      if (full && pk) txt += '　' + PW_FX[pk].name;
      if (w.pwFlashT > 0) w.pwFlashT -= 1 / 30;
      // 主動裝填（data/feel.js）：換彈中顯示亮區，結果顯示一下
      const arOk = w.reloadT > 0 && p.arOn !== false && (w.def.reload || 0) >= FEEL.AR_MIN && !w.arTried;
      const arEl = d.querySelector('.ar');
      if (arEl) {
        arEl.style.display = arOk ? 'block' : 'none';
        if (arOk) {
          arEl.style.left = FEEL.AR_A * 100 + '%';
          arEl.style.width = (FEEL.AR_B - FEEL.AR_A) * 100 + '%';
        }
      }
      if (arOk) txt = '裝填中 ▸ 開火鍵';
      if (w.arFxT && w.arFxT.t > 0) {
        w.arFxT.t -= 1 / 30;
        txt = w.arFxT.ok ? '完美裝填' : '卡彈';
      } else if (w.arN > 0) txt += '　強化彈';
      d.classList.toggle('arGood', !!(w.arFxT && w.arFxT.t > 0 && w.arFxT.ok));
      if (slim) {
        // 精簡的文字：彈數、裝填、冷卻；強力彈與強化彈看卡片的邊框與直條
        const t = w.def.type;
        if (t === 'none') txt = '—';
        else if (w.arFxT && w.arFxT.t > 0) txt = w.arFxT.ok ? '完美' : '卡彈';
        else if (arOk) txt = '▸開火';
        else if (t === 'melee')
          txt = p.melee.active && p.melee.slot === s ? `連 ${p.melee.stage + 1}` : '近戰';
        else if (t === 'shield') txt = '盾';
        else if (t === 'emp') txt = w.cd > 0 ? Math.ceil(w.cd) + 's' : '就緒';
        else if (t === 'empbeam') txt = p.empLock ? '過載' : w.firing ? '發射' : 'EN';
        else if (!usesAmmo(w.def))
          txt = w.charging ? Math.round(clamp(w.charge / w.def.chargeT, 0, 1) * 100) + '%' : '∞';
        else txt = w.reloadT > 0 ? '裝填' : w.mag + '/' + w.ammo;
        setText(d.querySelector('b'), labels[s]);
        setText(d.querySelector('em'), txt);
        d.querySelector('.rl').style.width =
          (w.reloadT > 0
            ? (1 - w.reloadT / w.def.reload) * 100
            : w.cd > 0
              ? (1 - w.cd / w.def.rof) * 100
              : 0) + '%';
        continue;
      }
      setText(d.querySelector('b'), labels[s] + ' ' + w.def.name.split(' ')[0]);
      setText(d.querySelector('em'), txt);
      d.querySelector('.rl').style.width =
        (w.reloadT > 0 ? (1 - w.reloadT / w.def.reload) * 100 : w.cd > 0 ? (1 - w.cd / w.def.rof) * 100 : 0) +
        '%';
    }
    for (const s of ['c1', 'c2']) {
      const d = document.getElementById('ws_' + s);
      if (!d) continue;
      const id = this.save.asm[s];
      const def = CONSUMABLES.find((c) => c.id === id);
      const n = (this.save.items && this.save.items[id]) || 0;
      d.classList.toggle('empty', !def || id === 'cs_none' || n <= 0);
      setText(
        d.querySelector('b'),
        slim
          ? this.keyLabel(this.keymap[s === 'c1' ? 'cs1' : 'cs2'])
          : def && id !== 'cs_none'
            ? def.name.split(' ')[0]
            : '消耗品',
      );
      setText(d.querySelector('em'), def && id !== 'cs_none' ? '×' + n : '—');
      const cd = (this.csCd && this.csCd[s]) || 0;
      d.querySelector('.rl').style.width = (cd > 0 ? (cd / 4) * 100 : 0) + '%';
    }
  },
  proj(v) {
    const p = v.clone().project(this.camera);
    return {
      x: ((p.x + 1) / 2) * innerWidth,
      y: ((-p.y + 1) / 2) * innerHeight,
      in: p.z < 1 && p.z > -1,
      behind: p.z > 1,
    };
  },
  // 靠近作戰區域的邊界（ZONE_WARN 內）：朝邊界那一側的畫面邊緣發橘光、標出距離（取代以前的警示光幕；
  // 地面上另有邊界線 World.updateBoundary）。同時靠近兩條邊（角落）時兩側都畫
  zoneEdgeHud(c, p, W, H, dt) {
    const w = this.world;
    const show = w && w.zone && w.fenced && !p.dead && !this.spectator && !this.cine; // 無邊界的地圖沒有邊界
    const Z = show ? w.zone : null;
    const E = Z
      ? [
          [p.pos.x - Z[0], -1, 0],
          [Z[1] - p.pos.x, 1, 0],
          [p.pos.z - Z[2], 0, -1],
          [Z[3] - p.pos.z, 0, 1],
        ]
      : [];
    const R = ZONE_WARN * DS;
    let near = 0;
    const a = p.pos.clone().project(this.camera);
    for (const [d, nx, nz] of E) {
      if (d >= R) continue;
      const t = 1 - d / R;
      near = Math.max(near, t);
      // 邊界方向換成畫面上的方向
      const b = p.pos
        .clone()
        .add(new THREE.Vector3(nx, 0, nz).multiplyScalar(10 * DS))
        .project(this.camera);
      let dx = (b.x - a.x) * W,
        dy = -(b.y - a.y) * H;
      const L = Math.hypot(dx, dy);
      if (!(L > 1e-3)) continue; // 也擋掉 NaN（鏡頭還沒更新）
      dx /= L;
      dy /= L;
      // 從畫面中央往這個方向，碰到畫面邊緣的點
      const k = Math.min(dx ? W / 2 / Math.abs(dx) : 1e9, dy ? H / 2 / Math.abs(dy) : 1e9);
      if (!Number.isFinite(k)) continue;
      const ex = W / 2 + dx * k,
        ey = H / 2 + dy * k;
      const r = Math.min(W, H) * (0.3 + 0.15 * t);
      const al = 0.12 + 0.4 * t * t;
      const g = c.createRadialGradient(ex, ey, 0, ex, ey, r);
      g.addColorStop(0, `rgba(255,110,40,${al.toFixed(3)})`);
      g.addColorStop(1, 'rgba(255,110,40,0)');
      c.fillStyle = g;
      c.fillRect(ex - r, ey - r, r * 2, r * 2);
      if (t > 0.35) {
        const ix = W / 2 + dx * (k - 70),
          iy = H / 2 + dy * (k - 46);
        c.save();
        c.font = '700 13px sans-serif';
        c.textAlign = 'center';
        c.fillStyle = `rgba(255,200,160,${Math.min(1, (t - 0.35) * 3).toFixed(2)})`;
        c.shadowColor = 'rgba(0,0,0,0.7)';
        c.shadowBlur = 4;
        c.fillText(`作戰區域邊界 ${Math.max(0, d).toFixed(0)} m`, ix, iy);
        c.restore();
      }
    }
    this.zoneNear = near; // 冒煙測試看它
    if (near > 0.3) SFX.loopAt('zoneEdge', '@zone_edge_warn', near * 0.3, 1, p.pos); // 靠近邊界（AI 音效）
  },
  // 虛空地圖（洋上都市、高空軌道）：掉出平台（虛空上方、比街區低）或站在下層平台上時，
  // 畫面中央上方顯示提示、機體旁的箭頭指向最近的平台（2026-11-07）
  voidHud(c, p, W, H, dt) {
    const w = this.world;
    this.voidWarn = 0; // 冒煙測試看它：1＝墜落中、2＝在下層平台
    if (!w || !w.theme.void || !w.islands || p.dead || this.spectator || this.cine || p.flying) return;
    const top = w.islands.h;
    const ledge = p.grounded && w.onLedge(p.pos.x, p.pos.z, p.pos.y);
    // 橋下方「上面有橋面」不算虛空，所以另外看下面的地形
    const fall =
      !p.grounded &&
      p.pos.y < top - 1 &&
      (w.isVoid(p.pos.x, p.pos.z) || w.terrainHeight(p.pos.x, p.pos.z) < w.theme.void.y);
    if (!ledge && !fall) {
      this.voidTo = null;
      return;
    }
    this.voidWarn = fall ? 1 : 2;
    this.voidToT = (this.voidToT || 0) - dt;
    if (!this.voidTo || this.voidToT <= 0) {
      const [x, z] = w.nearSolid(p.pos.x, p.pos.z, true);
      this.voidTo = new THREE.Vector3(x, top, z);
      this.voidToT = 0.25;
    }
    const a = p.pos.clone().project(this.camera),
      b = this.voidTo.clone().project(this.camera);
    const ax = ((a.x + 1) / 2) * W,
      ay = ((1 - a.y) / 2) * H;
    let dx = (b.x - a.x) * W,
      dy = -(b.y - a.y) * H;
    const L = Math.hypot(dx, dy);
    const blink = 0.65 + 0.35 * Math.sin(performance.now() / 120);
    c.save();
    c.textAlign = 'center';
    c.shadowColor = 'rgba(0,0,0,0.75)';
    c.shadowBlur = 5;
    c.font = '700 17px sans-serif';
    c.fillStyle = fall ? `rgba(255,120,90,${blink.toFixed(2)})` : 'rgba(160,220,255,0.95)';
    c.fillText(fall ? '下方是虛空 — 空中跳／懸浮返回平台' : '下層平台 — 跳躍返回上層', W / 2, H * 0.22);
    if (L > 1e-3 && Number.isFinite(L)) {
      dx /= L;
      dy /= L;
      const r = Math.min(W, H) * 0.12,
        ex = ax + dx * r,
        ey = ay + dy * r;
      c.translate(ex, ey);
      c.rotate(Math.atan2(dy, dx));
      c.fillStyle = fall ? 'rgba(255,140,90,0.95)' : 'rgba(160,220,255,0.95)';
      c.beginPath();
      c.moveTo(18, 0);
      c.lineTo(-10, -12);
      c.lineTo(-4, 0);
      c.lineTo(-10, 12);
      c.closePath();
      c.fill();
      c.rotate(-Math.atan2(dy, dx));
      c.font = '700 13px sans-serif';
      const d = Math.hypot(this.voidTo.x - p.pos.x, this.voidTo.z - p.pos.z);
      c.fillText(`平台 ${d.toFixed(0)} m`, dx * 34, dy * 34 + 5);
    }
    c.restore();
  },
  drawHud(dt) {
    const p = this.player,
      c = this.hctx,
      W = innerWidth,
      H = innerHeight;
    c.clearRect(0, 0, W, H);
    // bars
    document.getElementById('hpBar').style.width = clamp((p.hp / p.maxHp) * 100, 0, 100) + '%';
    setText(document.getElementById('hpTxt'), `${Math.max(0, Math.round(p.hp))} / ${p.maxHp}`);
    // 結構損傷：AP 條右邊的灰色段（補不回來的部分）
    const sc = document.getElementById('hpScar');
    if (sc) sc.style.width = clamp(((p.scar || 0) / p.maxHp) * 100, 0, 100) + '%';
    document.getElementById('enBar').style.width = clamp((p.en / p.enMax) * 100, 0, 100) + '%';
    const acsBar = document.getElementById('acsBar');
    acsBar.style.width = clamp((p.acs / p.acsMax) * 100, 0, 100) + '%';
    acsBar.classList.toggle('guard', p.stagGuardT > 0); // 失衡後保護中
    // 離開作戰區域：警告（機體會被推回場內）
    const oob = this.world ? this.world.zoneExcess(p.pos.x, p.pos.z) : 0;
    const ob = document.getElementById('oob');
    if (ob) ob.classList.toggle('on', oob > 0 && !p.dead);
    // 離開作戰區域：警示音的循環（AI 音效；靠近邊界時小聲、出去了大聲）
    if (oob > 0 && !p.dead) SFX.loopAt('zoneEdge', '@zone_edge_warn', 0.5, 1.1, p.pos);
    if (!oob) this.zoneEdgeHud(c, p, W, H, dt); // 靠近邊界：朝邊界那一側的畫面邊緣發光
    this.voidHud(c, p, W, H, dt); // 虛空地圖：掉出平台時指向最近的平台
    this.rbHud(c, p, W, H, dt); // 邊閃邊打：反擊時間、繞射（game/ranged.js）
    this.wpHud(c, p, W, H); // 鎖定目標的弱點、追尾／第一人稱的改瞄（game/weak.js）
    this.rxHud(c, p, W, H); // 鎖定目標的屬性反應（game/ranged.js）
    this.hitMarkHud(c, W, H, dt); // 命中標記（game/feel.js）
    this.syHud(c, p, W, H, dt); // 風格評價（game/style-meter.js）
    this.tierHud(c, p, W, H); // Boss 改版：打斷量表、破綻、破甲充能、風格加成（game/boss-tier.js）
    this.statusHud(dt); // 狀態效果：狀態列、倒數、掙脫提示、畫面邊緣（status-hud.js）
    if (this.tut) this.tutHud(c); // 近戰訓練的方向箭頭（tutorial.js）
    setHtml(
      document.getElementById('kits'),
      `修復套件 <b>${'▮'.repeat(p.kits)}${'▯'.repeat(Math.max(0, (p.kitsMax || 3) - p.kits))}</b>　<span class="dim">[R]</span>`,
    );
    const alive = this.isClient
      ? this.clientAlive || 0
      : this.enemies.filter((e) => !e.dead && !e.guardOf && !e.decoy).length + this.encPendN(); // 還沒生成的遠處敵群也算
    const wavesLeft = this.isClient ? this.clientWaves || 0 : this.waves.length;
    let top = this.camp
      ? this.campHudTop(alive, wavesLeft)
      : this.lv
        ? `<b>${this.lv.test ? '試玩' : '自訂關卡'}</b> ｜ <span class="hudX">${escHtml(this.levelName)}</span><div id="objective">殘存敵軍 ${alive} ｜ ${this.missionT.toFixed(0)}s</div>${this.lv.hudHtml || ''}`
        : this.campC && this.campC.view
          ? this.campHudHtml(this.campC.view)
          : `<b>${this.isBossLevel ? '決戰任務' : '任務'} ${String(this.save.level).padStart(2, '0')}</b> ｜ <span class="hudX">${escHtml(this.levelName)}</span><div id="objective">${this.extract > 0 ? `撤離倒數 ${Math.ceil(this.extract)} 秒（回收補給箱）` : `殘存敵軍 ${alive}${wavesLeft ? ' （尚有增援）' : ''}`} ｜ ${this.missionT.toFixed(0)}s</div><div class="hudX" style="color:var(--acc)">SP ${this.save.coam.toLocaleString()} <span class="dim">（本次 +${(this.missionEarned || 0).toLocaleString()}）</span></div>`;
    if (this.goalCur) top += this.goalHudHtml();
    if (PACE.on && !PACE.lab && PACE.name)
      top += `<div class="goalLine"><span>節奏</span>${escHtml(PACE.name)}</div>`; // 節奏設定組
    setHtml(document.getElementById('hudTop'), top);
    if ((this.frames & 15) === 0) {
      const ht = document.getElementById('hudTop'),
        hb = document.getElementById('hudBottom');
      const vp = document.body.classList.contains('vpad');
      // 絕區零式 HUD（docs/zzz-ui-design.md B5）：視角寫在 body[data-view]，CSS 依它排位置；
      // 電腦：狀態欄在左上、任務資訊接在它下面；觸控：任務資訊在上、狀態欄接在下面（照舊）
      const view = this.airMode ? 'air' : this.chase ? 'chase' : this.fp ? 'fp' : 'top';
      if (document.body.dataset.view !== view) document.body.dataset.view = view;
      // 角落的面板在畫面上的範圍（NDC，外擴一點）：鏡頭框住鎖定目標時避開（camera.js 的 fitsAt）
      this.hudRects = ['hudBottom', 'hudTop', 'weapons', 'bossBar']
        .map((id) => document.getElementById(id))
        .filter((el) => el && el.offsetParent)
        .map((el) => {
          const r = el.getBoundingClientRect(),
            m = 14;
          return [
            ((r.left - m) / innerWidth) * 2 - 1,
            1 - ((r.bottom + m) / innerHeight) * 2,
            ((r.right + m) / innerWidth) * 2 - 1,
            1 - ((r.top - m) / innerHeight) * 2,
          ];
        });
      document.body.toggleAttribute('data-hudbody', this.hudBodyOn()); // 機體周邊的 HUD：角落的狀態欄與武器卡片收起
      hb.style.top = vp ? ht.offsetTop + ht.offsetHeight + 4 + 'px' : '';
      ht.style.top = vp ? '' : hb.offsetParent ? hb.offsetTop + hb.offsetHeight + 8 + 'px' : '14px';
      const tp = document.getElementById('tutPanel');
      if (tp) tp.style.top = vp ? '' : ht.offsetTop + ht.offsetHeight + 10 + 'px';
      // 靶場面板接在狀態欄下面
      const rp = document.getElementById('rangePanel');
      if (rp) rp.style.top = vp && this.range ? hb.offsetTop + hb.offsetHeight + 6 + 'px' : '';
    }
    if (this.camp || this.campC) this.campDrawHud(c);
    this.goalTick(dt); // 過關條件（goals.js）
    if (this.bountyPops.length) {
      c.textAlign = 'left';
      c.font = (innerHeight < 540 ? 'bold 11px' : 'bold 16px') + ' Rubik, Noto Sans TC';
      for (let i = this.bountyPops.length - 1; i >= 0; i--) {
        const q = this.bountyPops[i];
        q.life -= dt;
        if (q.life <= 0) {
          this.bountyPops.splice(i, 1);
          continue;
        }
        c.globalAlpha = clamp(q.life, 0, 1);
        c.lineWidth = 3;
        c.strokeStyle = 'rgba(0,0,0,.7)';
        // 觸控：接在左上狀態欄（#hudBottom）下面，不疊在它的下緣
        let by = 110;
        if (document.body.classList.contains('vpad')) {
          const hb = document.getElementById('hudBottom');
          const b = hb && hb.offsetParent ? hb.getBoundingClientRect().bottom : 0;
          by = b ? b + 40 : innerHeight < 540 ? 150 : 200;
        }
        c.strokeText(q.txt, 18, by + i * 20 - (2.2 - q.life) * 10);
        c.fillStyle = '#ffb020';
        c.fillText(q.txt, 18, by + i * 20 - (2.2 - q.life) * 10);
      }
      c.globalAlpha = 1;
    }
    if (this.padActive !== this.padActiveHud) {
      this.padActiveHud = this.padActive;
      this.renderWeaponHud(true);
    }
    this.renderWeaponHud(false);
    for (const v of this.vehicles) {
      if (v.dead) continue;
      const s = this.proj(v.center());
      if (!s.in) continue;
      c.fillStyle = 'rgba(0,0,0,.5)';
      c.fillRect(s.x - 30, s.y - 44, 60, 6);
      c.fillStyle = '#ffd070';
      c.fillRect(s.x - 30, s.y - 44, 60 * clamp(v.hp / v.maxHp, 0, 1), 6);
      c.font = 'bold 11px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      c.fillStyle = '#ffd070';
      c.fillText(v.name + ' — 擊破可獲補給', s.x, s.y - 50);
    }
    for (const pk of this.pickups) {
      if (pk.dead) continue;
      const s = this.proj(pk.pos);
      if (!s.in) continue;
      const d = PICKUP_DEFS[pk.kind];
      c.font = 'bold 11px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      c.fillStyle = '#' + d.color.toString(16).padStart(6, '0');
      c.fillText(d.name + (pk.life < 10 ? ` ${Math.ceil(pk.life)}s` : ''), s.x, s.y - 26);
    }
    this.gearDropsHud(c); // 地上的裝備（gear-loot.js）
    if (this.bosses && this.bosses.length) {
      const hp = this.bosses.reduce((a, b) => a + Math.max(0, b.hp), 0),
        mx = this.bosses.reduce((a, b) => a + b.maxHp, 0);
      document.getElementById('bossHp').style.width = clamp((hp / mx) * 100, 0, 100) + '%';
      this.bossAfHud(); // Boss 的詞綴（game/affix.js）
      this.bossBodyHud(); // 身體部位破壞（game/boss-tier.js）
    }
    // 隊友列表與方位箭頭
    if (this.net && this.net.role && this.players && this.players.length > 1) {
      let y = document.body.classList.contains('vpad') ? (innerHeight < 540 ? 170 : 250) : 170;
      c.font = 'bold 12px Rubik, Noto Sans TC';
      c.textAlign = 'left';
      for (const q of this.players) {
        if (q === p) continue;
        const col = this.net.slotColor(q.slot);
        c.fillStyle = 'rgba(8,12,18,.55)';
        c.fillRect(16, y - 12, 180, 30);
        c.fillStyle = col;
        c.fillText(
          q.name +
            (q.dead
              ? '  ✖ 退場'
              : q.downed
                ? '  倒地 ' + Math.ceil(q.downT) + 's'
                : q.aiControlled
                  ? '  (AI)'
                  : ''),
          22,
          y,
        );
        c.fillStyle = 'rgba(0,0,0,.5)';
        c.fillRect(22, y + 5, 160, 6);
        c.fillStyle = q.downed ? '#ff4d4d' : col;
        c.fillRect(22, y + 5, 160 * clamp(q.hp / q.maxHp, 0, 1), 6);
        y += 36;
        const s = this.proj(q.center());
        if (!q.dead && (!s.in || s.x < 0 || s.x > W || s.y < 0 || s.y > H)) {
          const cx = W / 2,
            cy = H / 2;
          let dx = s.x - cx,
            dy = s.y - cy;
          if (!s.in) {
            dx = -dx;
            dy = -dy;
          }
          const ang = Math.atan2(dy, dx);
          const m = 44;
          const k = Math.min(
            Math.abs((W / 2 - m) / (Math.cos(ang) || 1e-6)),
            Math.abs((H / 2 - m - 60) / (Math.sin(ang) || 1e-6)),
          );
          const ax = cx + Math.cos(ang) * k,
            ay = cy + Math.sin(ang) * k;
          c.save();
          c.translate(ax, ay);
          c.rotate(ang);
          c.fillStyle = col;
          c.strokeStyle = 'rgba(0,0,0,.7)';
          c.lineWidth = 3;
          c.beginPath();
          c.moveTo(14, 0);
          c.lineTo(-8, -9);
          c.lineTo(-3, 0);
          c.lineTo(-8, 9);
          c.closePath();
          c.stroke();
          c.fill();
          c.restore();
          c.font = 'bold 11px Rubik, Noto Sans TC';
          c.textAlign = 'center';
          c.fillStyle = col;
          c.fillText(
            q.name + ' ' + Math.round(q.pos.distanceTo(p.pos)) + 'm',
            clamp(ax, 60, W - 60),
            ay + (ay < H / 2 ? 30 : -20),
          );
        }
        if (q.downed && !q.dead) {
          const rr = this.reviveR(q); // 空中倒地的圈比較大（mp-host.js）
          const pts = [];
          for (let i = 0; i <= 40; i++) {
            const a2 = (i / 40) * Math.PI * 2;
            pts.push(
              this.proj(
                new THREE.Vector3(
                  q.pos.x + Math.cos(a2) * rr,
                  q.pos.y + 0.1 * MS,
                  q.pos.z + Math.sin(a2) * rr,
                ),
              ),
            );
          }
          const inR = !p.dead && !p.downed && q.pos.distanceTo(p.pos) < rr;
          c.strokeStyle = inR ? '#7ee081' : 'rgba(126,224,129,.45)';
          c.lineWidth = inR ? 3 : 2;
          c.setLineDash([8, 6]);
          c.beginPath();
          pts.forEach((s3, i) => (i ? c.lineTo(s3.x, s3.y) : c.moveTo(s3.x, s3.y)));
          c.stroke();
          c.setLineDash([]);
          const s2 = this.proj(q.center());
          c.font = 'bold 14px Rubik, Noto Sans TC';
          c.textAlign = 'center';
          c.fillStyle = inR ? '#7ee081' : 'rgba(126,224,129,.7)';
          c.fillText(
            inR
              ? `按 ${this.keyLabel(this.keymap.kit)} 救援`
              : `進入圓圈按 ${this.keyLabel(this.keymap.kit)} 救援`,
            s2.x,
            s2.y - 40,
          );
        }
      }
      if (p.downed) {
        c.font = 'bold 22px Rubik, Noto Sans TC';
        c.textAlign = 'center';
        c.fillStyle = '#ff4d4d';
        c.fillText(`倒地 — 等待救援 ${Math.ceil(p.downT)}s`, W / 2, H * 0.3);
      }
    }
    {
      let hTxt = '';
      if (p.lock) {
        const dy = p.center().y - p.lock.center().y;
        hTxt =
          dy > 1.5
            ? `　▲ 高度優勢 +${Math.round(Math.min(45, dy * 7))}%`
            : dy < -1.5
              ? `　▼ 高度劣勢 −${Math.round(Math.min(45, -dy * 7))}%`
              : '';
      }
      // 弱點、詞綴、鏡頭的說明包在 .lhX：精簡模式在鎖定 LH_FULL 秒之後收起（CSS 的 #lockHint.brief），只留名稱、距離、導彈鎖定、高度
      const lh = document.getElementById('lockHint');
      if (this.lhLock !== p.lock) {
        this.lhLock = p.lock;
        this.lhT = this.time || 0;
      }
      lh.classList.toggle('brief', !p.lock || (this.time || 0) - this.lhT > LH_FULL);
      lh.classList.toggle('none', !p.lock);
      const cam =
        this.camMode === 'wide'
          ? `　⤢ ${this.camZoom.toFixed(1)}×`
          : this.camMode === 'melee'
            ? '　⤡ 近戰視角'
            : '';
      setHtml(
        lh,
        p.lock
          ? `LOCK ▸ ${escHtml(p.lock.name)}  ${Math.round(p.lock.pos.distanceTo(p.pos))}m<span class="lhX">${escHtml((p.lock.res || p.lock.laserK !== 1 ? '　' + weakText(p.lock.res, p.lock.laserK) : '') + this.wpHint(p.lock) + this.afHint(p.lock))}</span>${escHtml(this.hudMissileLock(p) + hTxt)}<span class="lhX">${cam}</span>`
          : '無鎖定目標',
      );
      lh.style.color = hTxt.includes('▲') ? '#7ee081' : hTxt.includes('▼') ? '#ff8a8a' : '';
    }
    if (p.melee.active) {
      const d = p.weapons[p.melee.slot].def;
      c.font = 'bold 22px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      c.lineWidth = 4;
      c.strokeStyle = 'rgba(0,0,0,.7)';
      const mst = meleeMove(d, p.melee.stage);
      const txt = !mst
        ? ''
        : meleeChainPos(d, p.melee.stage) >= 0
          ? `${mst.name}  ${p.melee.stage + 1}/${d.combo.length}`
          : mst.name;
      c.strokeText(txt, W / 2, H * 0.68);
      c.fillStyle = '#ff7a30';
      c.fillText(txt, W / 2, H * 0.68);
    }
    this.drawCacheMarks(c, W, H, p);
    this.drawDevMarks(c, W, H, p); // 地圖互動裝置與互動提示（devices.js）
    this.gazeHud(c, W, H, p); // 眼動追蹤：停留中的目標、注視點、狀態（game/gaze.js）
    this.drawWaveMarks(c, W, H, p, dt);
    this.drawEncMarks(c, W, H, p, dt); // 遠處的敵群（encounters.js）
    this.bodyHud(c, p, W, H); // 顯示模式「機體周邊」：AP／EN／BAL 的弧線與彈數（hud-body.js）
    // reticle at mouse
    if (this.pvp) this.drawPvpHud(c, W, H, p);
    if (this.chase) {
      this.drawChaseHud(c, W, H, p);
      if (this.airMode) this.drawAirHud(c, W, H, p); // 空域的飛行 HUD（game/air.js）
    } else if (this.fp) {
      this.drawFpHud(c, W, H, p);
    } else if (this.topAim() && !p.dead) {
      this.drawTopAimHud(c, W, H, p); // 俯視的面向游標：跟著準星的鎖定框（top-aim.js）
    } else {
      let rx = this.mouse.x,
        ry = this.mouse.y;
      if (this.padActive) {
        const s = this.proj(this.mouseWorld);
        rx = s.x;
        ry = s.y;
      }
      c.strokeStyle = 'rgba(255,255,255,.75)';
      c.lineWidth = 1.5;
      c.beginPath();
      c.arc(rx, ry, 10, 0, Math.PI * 2);
      c.stroke();
      c.beginPath();
      c.moveTo(rx - 16, ry);
      c.lineTo(rx - 6, ry);
      c.moveTo(rx + 6, ry);
      c.lineTo(rx + 16, ry);
      c.stroke();
    }
    // player ring shadow
    // enemies: hp+acs arcs above head (like reference), lock box
    for (const a of this.allies) {
      if (a.dead) continue;
      const top = a.center();
      top.y = a.pos.y + a.model.height + 0.6;
      const s = this.proj(top);
      if (!s.in) continue;
      const R = 20;
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(0,0,0,.45)';
      c.beginPath();
      c.arc(s.x, s.y + R, R, -Math.PI * 0.85, -Math.PI * 0.15);
      c.stroke();
      c.strokeStyle = '#80ffb0';
      c.beginPath();
      c.arc(s.x, s.y + R, R, -Math.PI * 0.85, -Math.PI * 0.85 + Math.PI * 0.7 * clamp(a.hp / a.maxHp, 0, 1));
      c.stroke();
      c.fillStyle = '#80ffb0';
      c.font = '11px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      // 友軍 AC 顯示剩下的秒數；防衛目標（allyT 極大）只顯示名字
      const left = a.allyT < 1e6 ? ' ' + Math.max(0, Math.ceil(a.allyT)) + 's' : '';
      c.fillText(a.name + left, s.x, s.y - 4);
    }
    p.lockT = (p.lockT || 0) + dt;
    const tt = this.time;
    const rich = !!(this.fx && this.fx.rich);
    for (const e of this.hostilesOfEnt(p)) {
      if (e.dead || e.noLock) continue; // 迷彩中、分離中、在隧道裡的 Boss 不顯示名牌與畫面外指示
      const top = e.center();
      top.y = e.pos.y + e.model.height + 0.6;
      const s = this.proj(top);
      const isLock = e === p.lock;
      if (!s.in || s.x < 0 || s.x > W || s.y < 0 || s.y > H) {
        // off-screen: edge arrow with name+distance
        const cx = W / 2,
          cy = H / 2;
        let dx = s.x - cx,
          dy = s.y - cy;
        if (!s.in) {
          dx = -dx;
          dy = -dy;
        }
        const ang = Math.atan2(dy, dx);
        const m = 44;
        const tx = clamp(cx + Math.cos(ang) * 9999, m, W - m),
          ty = clamp(cy + Math.sin(ang) * 9999, m + 30, H - m - 90);
        const k = Math.min((tx - cx) / (Math.cos(ang) || 1e-6), (ty - cy) / (Math.sin(ang) || 1e-6));
        const ax = cx + Math.cos(ang) * Math.abs(k),
          ay = cy + Math.sin(ang) * Math.abs(k);
        // Boss：加強的畫面外指示（攻擊距離內變色、快速接近時預告與邊緣發光；bossEdgeHud）
        if (e.isBoss) {
          this.bossEdgeHud(c, e, p, ax, ay, ang, W, H, isLock, dt);
          continue;
        }
        // Boss 的部位：本體還在、看得到時由本體的指示代表（同一個方向，不疊兩個標籤）
        if (!isLock && e.opts && e.opts.parent !== undefined && e.opts.parent !== null && e.parentEnt) {
          const par = e.parentEnt();
          if (par && !par.dead && !par.noLock) continue;
        }
        const main = (e.sn ? e.senseAw() : e.aw || 0) & 8; // 主攻（攻擊權杖，ai-director.js）
        // 邊緣進場的地圖：遠處的敵人由敵群的標示代表（encounters.js），只留鎖定的、Boss、主攻
        if (
          this.encMarks &&
          !isLock &&
          !e.isBoss &&
          !main &&
          Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z) >= ENC_MARK_MIN
        )
          continue;
        const col = isLock ? '#ffb020' : e.isBoss || main ? '#ff4d4d' : '#ffffff';
        const sz = isLock ? 18 : 12;
        c.save();
        c.translate(ax, ay);
        c.rotate(ang);
        c.fillStyle = col;
        c.strokeStyle = 'rgba(0,0,0,.7)';
        c.lineWidth = 3;
        c.beginPath();
        c.moveTo(sz, 0);
        c.lineTo(-sz * 0.6, -sz * 0.7);
        c.lineTo(-sz * 0.25, 0);
        c.lineTo(-sz * 0.6, sz * 0.7);
        c.closePath();
        c.stroke();
        c.fill();
        c.restore();
        if (isLock) {
          // 鎖定的目標：脈動的外圈（和一般的畫面外箭頭分得出來）
          const pu = 0.5 + 0.5 * Math.sin(tt * 6);
          c.save();
          c.strokeStyle = col;
          c.globalAlpha = 0.4 + 0.45 * pu;
          c.lineWidth = 2;
          c.beginPath();
          c.arc(ax, ay, sz + 6 + 3 * pu, 0, Math.PI * 2);
          c.stroke();
          c.restore();
        }
        {
          const dist = Math.round(e.pos.distanceTo(p.pos));
          const label = `${isLock ? '◎ ' : ''}${e.name} ${dist}m`;
          c.font = 'bold 12px Rubik, Noto Sans TC';
          c.textAlign = 'center';
          const lx = clamp(ax, 70, W - 70),
            ly = ay + (ay < H / 2 ? (isLock ? 40 : 32) : isLock ? -46 : -22);
          c.fillStyle = 'rgba(0,0,0,.6)';
          c.fillRect(lx - 58, ly - 12, 116, 17);
          c.fillStyle = col;
          c.fillText(label, lx, ly);
          // 鎖定的目標在畫面外：AP／BAL 小條（名牌看不到，資訊搬到箭頭旁邊）
          if (isLock) {
            const bw = 116,
              bx = lx - bw / 2,
              by = ly + 6;
            c.fillStyle = 'rgba(0,0,0,.6)';
            c.fillRect(bx, by, bw, 9);
            c.fillStyle = e.staggerT > 0 ? '#ffd21a' : '#ff5a4d';
            c.fillRect(bx + 2, by + 1, (bw - 4) * clamp(e.hp / e.maxHp, 0, 1), 4);
            c.fillStyle = '#ffd21a';
            c.fillRect(bx + 2, by + 6, (bw - 4) * clamp(e.acs / (e.acsMax || 1), 0, 1), 2);
          }
        }
        continue;
      }
      const R = e.isBoss ? 34 : 22;
      const hp = clamp(e.hp / e.maxHp, 0, 1),
        acs = clamp(e.acs / e.acsMax, 0, 1);
      c.lineWidth = 3;
      c.strokeStyle = 'rgba(0,0,0,.45)';
      c.beginPath();
      c.arc(s.x, s.y + R, R, -Math.PI * 0.85, -Math.PI * 0.15);
      c.stroke();
      c.strokeStyle = e.isBoss ? '#ff5a5a' : '#ffffff';
      c.beginPath();
      c.arc(s.x, s.y + R, R, -Math.PI * 0.85, -Math.PI * 0.85 + Math.PI * 0.7 * hp);
      c.stroke();
      c.lineWidth = 4;
      c.strokeStyle = 'rgba(0,0,0,.45)';
      c.beginPath();
      c.arc(s.x, s.y + R, R + 7, -Math.PI * 0.8, -Math.PI * 0.2);
      c.stroke();
      c.strokeStyle = e.staggerT > 0 ? '#ff2a2a' : '#ffb020';
      c.beginPath();
      c.arc(s.x, s.y + R, R + 7, -Math.PI * 0.8, -Math.PI * 0.8 + Math.PI * 0.6 * (e.staggerT > 0 ? 1 : acs));
      c.stroke();
      if (e.staggerT > 0) {
        c.fillStyle = '#ff2a2a';
        c.font = 'bold 11px Rubik, Noto Sans TC';
        c.textAlign = 'center';
        c.fillText('STAGGER', s.x, s.y - 4);
      }
      this.drawAwareMark(c, e, s); // 警戒標示與主攻（ai-director.js）
      this.afDrawTag(c, e, s, R); // 詞綴（affix.js）
      // 砲火特效「華麗」：攻擊距離內、還沒鎖定的敵人身上一個橘色菱形（參考 Oh! Robot 的鎖定標記）
      if (rich && !isLock && e.pos.distanceTo(p.pos) < (p.stats.lockRange || 0)) {
        const cs = this.proj(e.center());
        const r = 8 + 1.5 * Math.sin(tt * 5 + e.id);
        c.save();
        c.strokeStyle = 'rgba(255,140,40,.9)';
        c.lineWidth = 2;
        c.shadowColor = 'rgba(0,0,0,.7)';
        c.shadowBlur = 3;
        c.beginPath();
        c.moveTo(cs.x, cs.y - r);
        c.lineTo(cs.x + r, cs.y);
        c.lineTo(cs.x, cs.y + r);
        c.lineTo(cs.x - r, cs.y);
        c.closePath();
        c.stroke();
        c.restore();
      }
      if (isLock) {
        const cs = this.proj(e.center());
        const base = (e.isBoss ? 56 : 34) * Math.min(1.6, e.scale || 1);
        const bx = base * (1 + Math.max(0, 0.5 - p.lockT) * 1.2) * (1 - 0.35 * p.rbOrbK()); // 繞射：框縮小
        const L = bx * 0.45; // animated shrink-in lock box
        c.save();
        c.shadowColor = 'rgba(0,0,0,.8)';
        c.shadowBlur = 4;
        c.strokeStyle = '#ffb020';
        c.lineWidth = 3.5;
        c.beginPath();
        for (const [sx, sy] of [
          [-1, -1],
          [1, -1],
          [-1, 1],
          [1, 1],
        ]) {
          c.moveTo(cs.x + sx * bx, cs.y + sy * bx - sy * L);
          c.lineTo(cs.x + sx * bx, cs.y + sy * bx);
          c.lineTo(cs.x + sx * bx - sx * L, cs.y + sy * bx);
        }
        c.stroke();
        c.lineWidth = 1.5;
        c.strokeStyle = 'rgba(255,176,32,.55)';
        c.beginPath();
        c.arc(cs.x, cs.y, bx * 1.25, tt * 2, tt * 2 + Math.PI * 0.5);
        c.stroke();
        c.beginPath();
        c.arc(cs.x, cs.y, bx * 1.25, tt * 2 + Math.PI, tt * 2 + Math.PI * 1.5);
        c.stroke();
        if (rich) {
          // 華麗：旋轉的黃色方框（鎖上時從大縮進來）＋反方向轉的淡框
          const q = bx * 1.05;
          c.lineWidth = 2.5;
          c.strokeStyle = '#ffd23a';
          c.save();
          c.translate(cs.x, cs.y);
          c.rotate(Math.PI / 4 + tt * 1.6);
          c.strokeRect(-q, -q, q * 2, q * 2);
          c.rotate(-tt * 3.2);
          c.strokeStyle = 'rgba(255,210,58,.35)';
          c.lineWidth = 1.5;
          c.strokeRect(-q * 0.72, -q * 0.72, q * 1.44, q * 1.44);
          c.restore();
        }
        c.fillStyle = '#ffb020';
        c.font = 'bold 13px Rubik, Noto Sans TC';
        c.textAlign = 'left';
        c.fillText(e.name + '  ' + Math.round(e.pos.distanceTo(p.pos)) + 'm', cs.x + bx + 8, cs.y - bx + 12);
        // 零件品級：身上最高的品級（gear-loot.js）
        const gq = this.gearMaxQ(e);
        if (gq) {
          c.fillStyle = GRADES[gq].c;
          c.font = 'bold 11px Rubik, Noto Sans TC';
          c.fillText('◆ ' + GRADES[gq].n + '裝備', cs.x + bx + 8, cs.y - bx + 27);
        }
        c.restore();
      }
    }
    this.drawShotHud(c, p); // 可以打掉的投射物的血條與鎖定框（hazards2.js）
    // lock direction pointer around player when lock is off-screen
    if (p.lock) {
      const ls = this.proj(p.lock.center());
      if (!ls.in || ls.x < 0 || ls.x > W || ls.y < 0 || ls.y > H) {
        const ps = this.proj(p.center());
        const d = p.lock.pos.clone().sub(p.pos);
        const sp = this.proj(p.center().add(d.normalize().multiplyScalar(5)));
        const ang = Math.atan2(sp.y - ps.y, sp.x - ps.x);
        c.save();
        c.translate(ps.x + Math.cos(ang) * 70, ps.y + Math.sin(ang) * 70);
        c.rotate(ang);
        c.fillStyle = '#ffb020';
        c.strokeStyle = 'rgba(0,0,0,.7)';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(14, 0);
        c.lineTo(-8, -9);
        c.lineTo(-3, 0);
        c.lineTo(-8, 9);
        c.closePath();
        c.stroke();
        c.fill();
        c.restore();
      }
    }
    this.drawPopups(c); // 傷害數字（game/juice.js）
    if (this.meleeHitFlash > 0) {
      this.meleeHitFlash -= dt;
      c.fillStyle = 'rgba(255,140,60,' + this.meleeHitFlash * 1.2 + ')';
      c.fillRect(0, 0, W, H);
    }
    this.drawJuice(c, W, H, p, dt); // 速度線、受擊閃光、低 AP 邊框、連殺、橫幅（game/juice.js）
    // player stagger warning
    if (p.staggerT > 0) {
      c.fillStyle = 'rgba(255,40,40,.12)';
      c.fillRect(0, 0, W, H);
    }
  }, // Boss 的畫面外指示（2026-11-16 使用者回報高速飛行的 Boss 很難找、很難鎖定；所有 Boss 共用）：
  // 比一般敵人大的箭頭與脈動的外圈；攻擊距離內＝警戒黃「可鎖定」，外面＝紅色；快速接近時寫「接近中 n 秒」，
  // 那一側的畫面邊緣發紅光（像 VIPER 俯衝進場）。(ax, ay)＝箭頭在畫面邊緣的位置、ang＝方向
  bossEdgeHud(c, e, p, ax, ay, ang, W, H, isLock, dt) {
    const d = e.pos.distanceTo(p.pos);
    // 接近的速度（m/s，平滑）：用距離的變化算，所有 Boss 一樣（不靠各自的速度欄位）
    const h = (e.hudEdge = e.hudEdge || { d, v: 0 });
    if (dt > 0) h.v += ((h.d - d) / dt - h.v) * Math.min(1, dt * 6);
    h.d = d;
    const reach = this.lockReach(p);
    const inR = d <= reach;
    const eta = h.v > 12 * DS ? (d - reach * 0.5) / h.v : 99;
    const rush = eta < 2.5 && d < 140 * DS;
    const t = this.time || 0;
    const pulse = 0.5 + 0.5 * Math.sin(t * (rush ? 14 : 5));
    const col = isLock ? '#ffb020' : inR ? '#ffd21a' : '#ff4d4d';
    // 快速接近：那一側的畫面邊緣發紅光
    if (rush) {
      const ex = Math.cos(ang),
        ey = Math.sin(ang);
      const vert = Math.abs(ex) * H > Math.abs(ey) * W; // 左右邊
      const L = 70;
      c.save();
      let gr;
      if (vert) {
        const x0 = ex > 0 ? W : 0;
        gr = c.createLinearGradient(x0, 0, x0 - Math.sign(ex) * L, 0);
      } else {
        const y0 = ey > 0 ? H : 0;
        gr = c.createLinearGradient(0, y0, 0, y0 - Math.sign(ey) * L);
      }
      gr.addColorStop(0, `rgba(255,50,40,${0.35 + 0.3 * pulse})`);
      gr.addColorStop(1, 'rgba(255,50,40,0)');
      c.fillStyle = gr;
      if (vert) c.fillRect(ex > 0 ? W - L : 0, 0, L, H);
      else c.fillRect(0, ey > 0 ? H - L : 0, W, L);
      c.restore();
    }
    // 箭頭與外圈
    const sz = isLock ? 24 : 21;
    c.save();
    c.translate(ax, ay);
    c.strokeStyle = col;
    c.globalAlpha = 0.35 + 0.45 * pulse;
    c.lineWidth = 2;
    c.beginPath();
    c.arc(0, 0, sz + 6 + 4 * pulse, 0, Math.PI * 2);
    c.stroke();
    c.globalAlpha = 1;
    c.rotate(ang);
    c.fillStyle = col;
    c.strokeStyle = 'rgba(0,0,0,.8)';
    c.lineWidth = 3;
    c.beginPath();
    c.moveTo(sz, 0);
    c.lineTo(-sz * 0.6, -sz * 0.75);
    c.lineTo(-sz * 0.2, 0);
    c.lineTo(-sz * 0.6, sz * 0.75);
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();
    // 標籤：BOSS 名稱／距離與狀態
    const st = rush ? `接近中 ${Math.max(0, eta).toFixed(1)}s` : inR ? '可鎖定' : '';
    const l1 = e.name,
      l2 = `${Math.round(d)} m${st ? '　' + st : ''}`;
    c.save();
    c.font = 'bold 12px Rubik, Noto Sans TC';
    const w = Math.max(c.measureText(l1).width, c.measureText(l2).width) + 18;
    const lx = clamp(ax, w / 2 + 8, W - w / 2 - 8),
      ly = clamp(ay + (ay < H / 2 ? 34 : -50), 8, H - 44);
    c.fillStyle = 'rgba(0,0,0,.72)';
    c.fillRect(lx - w / 2, ly, w, 36);
    c.fillStyle = col;
    c.fillRect(lx - w / 2, ly, 3, 36);
    c.textAlign = 'center';
    c.fillText(l1, lx, ly + 14);
    c.fillStyle = rush ? '#ff6a5a' : inR ? '#ffd21a' : '#e8e6df';
    c.font = 'bold 11px Rubik, Noto Sans TC';
    c.fillText(l2, lx, ly + 29);
    c.restore();
  },
});
