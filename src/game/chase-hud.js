// ============================================================
//  CHASE HUD — 追尾視角的 HUD（docs/cockpit-hud-design.md）：分成幾層，各自釘在不同的東西上
//   螢幕層：準星、鎖定框、目標資訊、雷達（不動，瞄準要穩）
//   機體層：圍著鎖定框的環（EN／BAL 的量表、四把武器的讀數；AP 在左上的面板，放在環下方會蓋在機體上）——半跟著機體在畫面上的位置、
//           跟著側傾轉、加速時有位移與回彈（game/hud-motion.js）
//   座艙層：上方的方位帶——落後瞄準
//   世界層：地平線（帶斜紋）與俯仰刻度——照鏡頭的投影，釘在世界上
//  空域的飛行 HUD（game/air.js 的 drawAirHud）用這裡算的座艙層位移 this.hudF
// ============================================================
import { clamp } from '../core/math.js';
import { ckDir } from '../render/cockpit-geo.js';
import { Game } from './game.js';

const R2D = 180 / Math.PI,
  D2R = Math.PI / 180;
const INK = '226,236,246';
const ACC = '#cdeb2a',
  AMBER = '#ffb020',
  RED = '#ff5a5a';
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const _m = new THREE.Matrix4(),
  _vp = new THREE.Matrix4(),
  _mw = new THREE.Matrix4();
const _a = { x: 0, y: 0 },
  _b = { x: 0, y: 0 };

Object.assign(Game.prototype, {
  // 世界層的投影矩陣（鏡頭的位置當原點：方向 × 距離）
  hudWorldM() {
    const cam = this.camera;
    cam.updateMatrixWorld();
    _m.copy(cam.matrixWorld).invert();
    _vp.multiplyMatrices(cam.projectionMatrix, _m);
    _m.makeTranslation(cam.position.x, cam.position.y, cam.position.z);
    return _mw.multiplyMatrices(_vp, _m);
  },
  // 地平線：長線＋世界方位的斜紋（轉向時會流動）；gap＝中央留空的角度（度）
  hudHorizon(c, Mw, W, H, S, hc, gap, a) {
    c.beginPath();
    for (let h = Math.floor((hc - 100) / 4) * 4; h < hc + 100; h += 4) {
      const d = Math.abs(h + 2 - hc);
      if (d < gap) continue;
      const p = ckDir(h, 0, 300),
        q = ckDir(h + 4, 0, 300);
      if (this.ckPrj(Mw, p[0], p[1], p[2], W, H, _a) && this.ckPrj(Mw, q[0], q[1], q[2], W, H, _b)) {
        c.moveTo(_a.x, _a.y);
        c.lineTo(_b.x, _b.y);
      }
    }
    c.strokeStyle = `rgba(6,12,20,${(a * 0.4).toFixed(3)})`;
    c.lineWidth = 3 * S;
    c.stroke();
    c.strokeStyle = `rgba(${INK},${(a * 0.5).toFixed(3)})`;
    c.lineWidth = 1.2 * S;
    c.stroke();
    c.beginPath();
    for (let h = Math.ceil((hc - 90) / 3) * 3; h <= hc + 90; h += 3) {
      const d = h - hc;
      if (Math.abs(d) < gap + 1) continue;
      const sg = d < 0 ? -1 : 1,
        big = ((h % 15) + 15) % 15 === 0;
      const p = ckDir(h, -0.2, 300),
        q = ckDir(h + sg * (big ? 1.2 : 0.7), big ? -2.6 : -1.5, 300);
      if (this.ckPrj(Mw, p[0], p[1], p[2], W, H, _a) && this.ckPrj(Mw, q[0], q[1], q[2], W, H, _b)) {
        c.moveTo(_a.x, _a.y);
        c.lineTo(_b.x, _b.y);
      }
    }
    c.strokeStyle = `rgba(${INK},${(a * 0.45).toFixed(3)})`;
    c.lineWidth = 1.5 * S;
    c.stroke();
  },
  // 方位帶（線條式，取代以前的黑色膠囊）：cx／cy＝中心、cw＝寬
  hudTape(c, p, cx, cy, cw, S, hg) {
    const k = cw / 100; // 一度幾個像素（左右各看得到 50°）
    c.save();
    c.beginPath();
    for (let h = Math.ceil((hg - 50) / 5) * 5; h <= hg + 50; h += 5) {
      const x = cx + (h - hg) * k,
        hh = ((h % 360) + 360) % 360;
      if (hh % 45 === 0) continue;
      c.moveTo(x, cy - (hh % 15 === 0 ? 6 : 3) * S);
      c.lineTo(x, cy + 3 * S);
    }
    c.strokeStyle = 'rgba(6,12,20,.35)';
    c.lineWidth = 3 * S;
    c.stroke();
    c.strokeStyle = `rgba(${INK},.7)`;
    c.lineWidth = 1.2 * S;
    c.stroke();
    c.shadowColor = 'rgba(0,8,16,.85)'; // 字才加深色的暈（線加了會糊成一團）
    c.shadowBlur = 4 * S;
    c.textAlign = 'center';
    c.textBaseline = 'alphabetic';
    c.font = `italic 800 ${Math.round(13 * S)}px Rubik, sans-serif`;
    c.fillStyle = `rgba(${INK},.92)`;
    for (let h = Math.ceil((hg - 50) / 45) * 45; h <= hg + 50; h += 45) {
      c.globalAlpha = clamp((1 - Math.abs(h - hg) / 50) * 2, 0, 1);
      c.fillText(CARD[(((h % 360) + 360) % 360) / 45], cx + (h - hg) * k, cy + 5 * S);
    }
    c.globalAlpha = 1;
    // 中心的標記與目前的方位
    c.fillStyle = ACC;
    c.beginPath();
    c.moveTo(cx, cy - 9 * S);
    c.lineTo(cx - 5 * S, cy - 16 * S);
    c.lineTo(cx + 5 * S, cy - 16 * S);
    c.closePath();
    c.fill();
    c.font = `700 ${Math.round(12 * S)}px Rubik, sans-serif`;
    c.fillText(
      String(Math.round((((-this.fpYaw * R2D) % 360) + 360) % 360)).padStart(3, '0'),
      cx,
      cy + 22 * S,
    );
    // 敵人的方位
    for (const e of this.hostilesOfEnt(p)) {
      if (e.dead || e.noLock) continue;
      const he = Math.atan2(e.pos.x - p.pos.x, -(e.pos.z - p.pos.z)) * R2D;
      const d = ((((he - hg + 180) % 360) + 360) % 360) - 180;
      if (Math.abs(d) > 50) continue;
      c.fillStyle = e.isBoss ? '#ff4d4d' : e === p.lock ? AMBER : '#ff8a8a';
      c.fillRect(cx + d * k - 1.5 * S, cy - 15 * S, 3 * S, 8 * S);
    }
    c.restore();
  },
  drawChaseHud(c, W, H, p) {
    const vp = document.body.classList.contains('vpad');
    this.fpRadar(c, W, H, p, this.fpYaw, true, vp); // 螢幕層：雷達
    // 環視中（look.js）：準星、鎖定框與環移到瞄準方向在畫面上的位置（放不進畫面時貼在邊上、畫箭頭）
    const rp = this.chaseRetPos();
    const cx = (rp.x * W) / innerWidth,
      cy = (rp.y * H) / innerHeight;
    if (rp.off) this.lookEdgeArrow(c, W, H, cx, cy);
    const bx = this.lockBox(p);
    const lk = p.lock && !p.lock.dead ? p.lock : null;
    const S = clamp(Math.min(W / 1500, H / 850), 0.6, 1.6);
    const m = this.hm && this.hm.ent === p ? this.hm : null;
    const air = !!(this.airMode && p.air);
    const cam = this.camera;
    const pxRad = H / 2 / Math.tan((cam.fov * Math.PI) / 360);
    // ---- 座艙層的位移：落後瞄準＋加速的回彈 ----
    let fdx = 0,
      fdy = 0,
      roll = 0,
      zk = 1;
    if (m) {
      fdx = -(m.gy - m.yawU) * pxRad * 0.5 + m.ox * 150 * S;
      fdy = -(m.gp - this.fpPitch) * pxRad * 0.5 - m.oy * 150 * S - m.pk * 8 * S;
      roll = m.roll * 1.3;
      zk = 1 + clamp(m.oz * 0.3, -0.1, 0.1);
    }
    this.hudF = { dx: fdx, dy: fdy, roll };
    // ---- 機體層的位移：半跟著機體在畫面上的位置（相對它平常的位置）----
    let mdx = 0,
      mdy = 0;
    if (m && m.K > 0) {
      const s = this.proj(p.center());
      if (s && !s.behind) {
        const e = this.hudMe || (this.hudMe = { x: s.x, y: s.y, t: performance.now() });
        const now = performance.now(),
          dt = Math.min(0.1, (now - e.t) / 1000);
        e.t = now;
        const kk = Math.min(1, dt / 1.2);
        e.x += (s.x - e.x) * kk;
        e.y += (s.y - e.y) * kk;
        mdx = clamp((s.x - e.x) * 0.45, -H * 0.11, H * 0.11) * Math.min(1, m.K);
        mdy = clamp((s.y - e.y) * 0.45, -H * 0.09, H * 0.09) * Math.min(1, m.K);
      }
    } else this.hudMe = null;
    // ---- 世界層：地平線、俯仰刻度 ----
    const Mw = this.hudWorldM();
    const hc = -this.fpYaw * R2D;
    const rx = bx.hw + 40 * S,
      ry = bx.hh + 36 * S;
    const gap = Math.atan((rx + 20 * S) / pxRad) * R2D;
    this.hudHorizon(c, Mw, W, H, S, hc, gap, 1);
    if (!air) {
      // 俯仰刻度（鎖定框外側的兩排短線）
      const ang = Math.atan((rx + 128 * S) / pxRad) * R2D;
      const pc = this.fpPitch * R2D;
      c.beginPath();
      c.font = `600 ${Math.round(10 * S)}px Rubik, sans-serif`;
      c.fillStyle = `rgba(${INK},.6)`;
      c.textBaseline = 'middle';
      for (let P = Math.ceil((pc - 32) / 5) * 5; P <= pc + 32; P += 5) {
        if (!P || Math.abs(P) > 80) continue;
        const big = P % 10 === 0;
        for (const sx of [-1, 1]) {
          const a = ckDir(hc + sx * ang, P, 300),
            b = ckDir(hc + sx * (ang + (big ? 2.6 : 1.4)), P, 300);
          if (this.ckPrj(Mw, a[0], a[1], a[2], W, H, _a) && this.ckPrj(Mw, b[0], b[1], b[2], W, H, _b)) {
            c.moveTo(_a.x, _a.y);
            c.lineTo(_b.x, _b.y);
            if (big) {
              c.textAlign = sx < 0 ? 'right' : 'left';
              c.fillText(String(P), _b.x + sx * 5 * S, _b.y);
            }
          }
        }
      }
      c.strokeStyle = `rgba(${INK},.5)`;
      c.lineWidth = 1.2 * S;
      c.stroke();
    }
    // ---- 座艙層：方位帶 ----
    {
      const cw = vp ? Math.min(300, W * 0.36) : Math.min(420, W * 0.5);
      const ty = vp ? H - 30 : 34;
      const hg = m ? -m.gy * R2D : hc;
      c.save();
      c.translate(fdx * 0.6, vp ? 0 : fdy * 0.4);
      this.hudTape(c, p, cx, ty, cw, S, hg);
      c.restore();
    }
    // ---- 機體層：圍著鎖定框的環 ----
    c.save();
    c.translate(cx + mdx + fdx * 0.5, cy + mdy + fdy * 0.5);
    c.rotate(-roll);
    c.scale(zk, zk);
    let gA = 1;
    if (m && m.glitch > 0.02) {
      gA = 1 - m.glitch * 0.5 * Math.random();
      c.translate((Math.random() - 0.5) * 12 * m.glitch * S, 0);
    }
    c.globalAlpha = gA;
    const blink = Math.floor(performance.now() / 180) % 2;
    // 量表：沿著橢圓的一排刻度（a0 → a1，畫面座標的角度：右 0°、下 90°）
    const cells = (a0, a1, n, k, col) => {
      const lit = Math.round(clamp(k, 0, 1) * n);
      for (const on of [false, true]) {
        c.beginPath();
        for (let i = on ? 0 : lit; i < (on ? lit : n); i++) {
          const t = (a0 + ((a1 - a0) * (i + 0.5)) / n) * D2R;
          const cs = Math.cos(t),
            sn = Math.sin(t);
          c.moveTo(rx * cs, ry * sn);
          c.lineTo((rx + 12 * S) * cs, (ry + 12 * S) * sn);
        }
        c.strokeStyle = on ? col : `rgba(${INK},.18)`;
        c.lineWidth = 2.6 * S;
        c.stroke();
      }
      // 外側的細弧線
      c.beginPath();
      c.ellipse(0, 0, rx + 17 * S, ry + 17 * S, 0, Math.min(a0, a1) * D2R, Math.max(a0, a1) * D2R);
      c.strokeStyle = `rgba(${INK},.4)`;
      c.lineWidth = 1.2 * S;
      c.stroke();
    };
    const en = clamp(p.en / (p.enMax || 1), 0, 1),
      acs = clamp(p.acs / (p.acsMax || 1), 0, 1),
      ap = clamp(p.hp / (p.maxHp || 1), 0, 1);
    cells(144, 216, 22, en, en < 0.25 ? RED : '#7fd4ff');
    cells(
      36,
      -36,
      22,
      p.staggerT > 0 ? 1 : acs,
      p.staggerT > 0 ? (blink ? RED : '#ffe36a') : acs > 0.75 ? '#ff7a3a' : AMBER,
    );
    c.shadowColor = 'rgba(0,8,16,.85)';
    c.shadowBlur = 4 * S;
    c.textBaseline = 'middle';
    c.font = `600 ${Math.round(10 * S)}px Rubik, sans-serif`;
    c.fillStyle = `rgba(${INK},.65)`;
    c.textAlign = 'center';
    {
      const t = 139 * D2R;
      c.fillText('EN', (rx + 6 * S) * Math.cos(t), (ry + 6 * S) * Math.sin(t) + 8 * S);
      const u = 41 * D2R;
      c.fillText('BAL', (rx + 6 * S) * Math.cos(u), (ry + 6 * S) * Math.sin(u) + 8 * S);
    }
    // 四把武器：左右手在下、背部在上；左右兩組往內折一點（看起來像兩片斜的面板）
    for (const sx of vp ? [] : [-1, 1]) {
      // 觸控：武器在上方的武器欄，這裡不再畫一次
      c.save();
      c.transform(0.95, -sx * 0.09, 0, 1, 0, 0);
      const x = sx * (rx + 30 * S);
      [
        [sx < 0 ? 'lback' : 'rback', -ry * 0.4],
        [sx < 0 ? 'larm' : 'rarm', ry * 0.3],
      ].forEach(([sl, y]) => {
        const s = this.ckSlot(p.weapons && p.weapons[sl]);
        if (!s) return;
        c.textAlign = sx < 0 ? 'right' : 'left';
        c.font = `700 ${Math.round(15 * S)}px Rubik, "Noto Sans TC", sans-serif`;
        c.fillStyle = s.col || `rgba(${INK},.95)`;
        c.fillText(s.txt, x, y);
        c.font = `500 ${Math.round(10 * S)}px Rubik, "Noto Sans TC", sans-serif`;
        c.fillStyle = `rgba(${INK},.65)`;
        c.fillText(s.name + (s.sub ? '  ' + s.sub : ''), x, y + 14 * S);
        if (s.k < 1) {
          const bw = 54 * S,
            x0 = sx < 0 ? x - bw : x;
          c.fillStyle = `rgba(${INK},.18)`;
          c.fillRect(x0, y + 22 * S, bw, 3 * S);
          c.fillStyle = AMBER;
          c.fillRect(x0, y + 22 * S, bw * s.k, 3 * S);
        }
      });
      c.restore();
    }
    const warn = p.staggerT > 0 ? 'STAGGER' : en < 0.08 ? 'EN EMPTY' : ap < 0.3 ? 'ARMOR CRITICAL' : '';
    if (warn && blink) {
      c.textAlign = 'center';
      c.font = `italic 900 ${Math.round(18 * S)}px Rubik, sans-serif`;
      c.fillStyle = RED;
      c.fillText(warn, 0, -ry - 62 * S);
    }
    c.restore();
    // ---- 螢幕層：鎖定框的四個角、準星、目標資訊 ----
    c.strokeStyle = lk ? 'rgba(255,176,32,.9)' : 'rgba(255,255,255,.45)';
    c.lineWidth = 2;
    const cl = Math.min(22, bx.hw * 0.25);
    c.beginPath();
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const x = cx + sx * bx.hw,
        y = cy + sy * bx.hh;
      c.moveTo(x, y - sy * cl);
      c.lineTo(x, y);
      c.lineTo(x - sx * cl, y);
    }
    c.stroke();
    c.strokeStyle = 'rgba(255,255,255,.9)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(cx, cy, 5, 0, Math.PI * 2);
    c.moveTo(cx - 20, cy);
    c.lineTo(cx - 10, cy);
    c.moveTo(cx + 10, cy);
    c.lineTo(cx + 20, cy);
    c.moveTo(cx, cy + 10);
    c.lineTo(cx, cy + 20);
    c.stroke();
    const amber = AMBER;
    if (lk) {
      const ty = cy - bx.hh - 30,
        tw = Math.min(200, bx.hw * 1.4);
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.font = 'bold 12px Rubik, Noto Sans TC';
      c.fillStyle = amber;
      c.fillText(`${lk.name || ''}  ${Math.round(lk.pos.distanceTo(p.pos))} m`, cx, ty);
      const hp = clamp(lk.hp / (lk.maxHp || 1), 0, 1);
      c.fillStyle = 'rgba(8,12,18,.55)';
      c.fillRect(cx - tw / 2, ty + 5, tw, 5);
      c.fillStyle = RED;
      c.fillRect(cx - tw / 2, ty + 5, tw * hp, 5);
      const ta = clamp(lk.acs / (lk.acsMax || 1), 0, 1);
      c.fillStyle = 'rgba(8,12,18,.55)';
      c.fillRect(cx - tw / 2, ty + 12, tw, 3);
      c.fillStyle = lk.staggerT > 0 ? '#ffe36a' : '#ffa040';
      c.fillRect(cx - tw / 2, ty + 12, tw * (lk.staggerT > 0 ? 1 : ta), 3);
    }
    c.textBaseline = 'alphabetic';
    if (this.assistOn()) {
      c.textAlign = 'center';
      c.font = 'bold 11px Rubik, Noto Sans TC';
      c.fillStyle = amber;
      c.fillText('TARGET ASSIST', cx, cy + bx.hh + 22);
    }
    if (!this.plocked && !this.touchActive && !this.padActive && !this.spectator) {
      c.font = 'bold 13px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      c.fillStyle = amber;
      c.fillText('點擊畫面鎖定滑鼠以轉動視角（Esc 釋放）', cx, cy + bx.hh + 58);
    }
  },
});
