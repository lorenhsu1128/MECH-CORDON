// ============================================================
//  COCKPIT — 第一人稱的全周天螢幕駕駛艙（docs/cockpit-hud-design.md，參考《空戰奇兵8》的駕駛艙視角）
//  HUD 分成幾層，各自釘在不同的東西上，所以轉向、加速、開火、受擊時層與層之間有相對運動：
//   螢幕層（雷達、DOM 的面板）不動／座艙層（六角框、刻度帶、量表、讀數；落後瞄準、跟著彈簧位移）／
//   世界層（地平線、俯仰刻度、方位帶）／機體層（地板上的機體全像，照下半身的朝向）／實體（面板、操縱桿、手）。
//  線條投影到 HUD 的畫布（不經過後處理，線是銳利的）；實體是場景裡的網格（render/cockpit-rig.js）。
//  環視（動作 look，按住）：鏡頭自由轉，瞄準與機身不跟；放開彈回。
// ============================================================
import { clamp } from '../core/math.js';
import { usesAmmo } from '../data/parts.js';
import { buildCockpitLines, ckDir, CK_R } from '../render/cockpit-geo.js';
import { buildCockpitRig, drawMainScreen, drawSideScreen } from '../render/cockpit-rig.js';
import { Game } from './game.js';

const R2D = 180 / Math.PI;
const INK = '226,236,246';
const ACC = '#cdeb2a',
  AMBER = '#ffb020',
  RED = '#ff5a5a';
const CARD = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const _m = new THREE.Matrix4(),
  _q = new THREE.Quaternion(),
  _e = new THREE.Euler(0, 0, 0, 'YXZ'),
  _v = new THREE.Vector3(),
  _one = new THREE.Vector3(1, 1, 1);
const _p = { x: 0, y: 0 },
  _p2 = { x: 0, y: 0 };

Object.assign(Game.prototype, {
  // 第一人稱用駕駛艙的 HUD（設定「第一人稱的 HUD」ctrl.fpHud：cockpit 駕駛艙（預設）／classic 舊的）
  ckOn() {
    return !!(this.fp && !this.spectator && !this.cine && this.ctrl.fpHud !== 'classic');
  },
  ckInit() {
    if (this.ck) return this.ck;
    const rig = buildCockpitRig();
    rig.root.visible = false;
    this.scene.add(rig.root);
    this.ck = {
      geo: buildCockpitLines(),
      rig,
      look: { yaw: 0, pitch: 0, yawV: 0, pitchV: 0, on: false },
      VP: new THREE.Matrix4(),
      Mf: new THREE.Matrix4(),
      Mb: new THREE.Matrix4(),
      Mw: new THREE.Matrix4(),
      ok: false,
      scrT: 0,
      eye: new THREE.Vector3(),
    };
    return this.ck;
  },
  // 環視的輸入（滑鼠、右搖桿的增量，弧度）：按住環視鍵時吃掉轉向、改成轉頭。回傳 true＝吃掉了
  ckLookTurn(ax, ay) {
    if (!this.fp || !this.ck || !this.ckOn() || !this.act('look')) return false;
    const L = this.ck.look;
    L.yaw = clamp(L.yaw - ax, -2.2, 2.2);
    L.pitch = clamp(L.pitch - ay, -1.35, 1.25);
    L.yawV = L.pitchV = 0;
    return true;
  },
  ckLookOn() {
    return !!(this.ck && this.ck.look.on && this.fp);
  },
  // fpCamera 開頭：算 HUD 的動態與環視，回傳鏡頭實際的方向與側傾
  ckAim(ent, dt, yaw, pitch) {
    const ck = this.ckInit();
    const m = this.hmTick(ent, dt, yaw, pitch);
    const L = ck.look;
    const held = this.act('look') && !ent.dead;
    if (!held) {
      // 放開：彈回正前方
      const k = Math.min(1, dt * 11);
      L.yaw += (0 - L.yaw) * k;
      L.pitch += (0 - L.pitch) * k;
      if (Math.abs(L.yaw) + Math.abs(L.pitch) < 0.004) L.yaw = L.pitch = 0;
    }
    L.on = held || Math.abs(L.yaw) + Math.abs(L.pitch) > 0.02;
    return { yaw: yaw + L.yaw, pitch: clamp(pitch + L.pitch, -1.5, 1.5), roll: m.roll * 0.5 };
  },
  // fpCamera 結尾（鏡頭已經擺好）：算各層的投影矩陣、擺實體、決定手臂顯不顯示
  ckFrame(ent, eye, dt) {
    const ck = this.ck,
      m = this.hm,
      cam = this.camera;
    cam.updateMatrixWorld();
    _m.copy(cam.matrixWorld).invert();
    ck.VP.multiplyMatrices(cam.projectionMatrix, _m);
    ck.eye.copy(eye);
    // 座艙：方向＝落後的瞄準方向＋後座的上揚＋側傾；位置＝眼睛＋彈簧的位移
    _e.set(m.gp + m.pk * 0.06, m.gy, m.roll, 'YXZ');
    _q.setFromEuler(_e);
    _v.set(m.ox, m.oy, m.oz).applyQuaternion(_q).add(eye);
    _m.compose(_v, _q, _one);
    ck.Mf.multiplyMatrices(ck.VP, _m);
    const rig = ck.rig;
    if (rig.root.parent !== this.scene) this.scene.add(rig.root);
    rig.root.position.copy(_v);
    rig.root.quaternion.copy(_q);
    rig.root.visible = true;
    // 機體的全像：水平、照下半身的朝向
    const md = ent.model;
    const ly = ent.yaw + (md && md.legsG ? md.legsG.rotation.y : 0);
    _e.set(0, ly, 0, 'YXZ');
    _q.setFromEuler(_e);
    _v.set(m.ox * 0.5, m.oy * 0.5, m.oz * 0.5).add(eye);
    _m.compose(_v, _q, _one);
    ck.Mb.multiplyMatrices(ck.VP, _m);
    _m.makeTranslation(eye.x, eye.y, eye.z);
    ck.Mw.multiplyMatrices(ck.VP, _m);
    ck.ok = true;
    // 操縱桿：左手＝移動、右手＝瞄準的轉向
    const K = m.K;
    const sl = rig.sticks.l.pivot,
      sr = rig.sticks.r.pivot;
    const kk = Math.min(1, dt * 10);
    sl.rotation.z += (clamp(-m.ar * 0.003, -0.18, 0.18) * K - sl.rotation.z) * kk;
    sl.rotation.x += (clamp(-m.af * 0.003, -0.18, 0.18) * K - sl.rotation.x) * kk;
    sr.rotation.z += (clamp(m.yr * 0.06, -0.18, 0.18) - sr.rotation.z) * kk;
    sr.rotation.x += (clamp((m.gp - this.fpPitch) * 2, -0.18, 0.18) - sr.rotation.x) * kk;
    // 面板的畫面：每秒 5 次
    ck.scrT -= dt;
    if (ck.scrT <= 0) {
      ck.scrT = 0.2;
      this.ckScreens(ent);
    }
    // 自己的槍口火焰與彈殼縮小（fx/effects.js 的 muzzle／casing 看 fpNear）
    if (this.fx) {
      this.fx.fpNear = ck.eye;
      this.fx.fpNearR = ((md && md.height) || 9.7) * 1.25; // 槍口在眼睛前方 7 m 左右
    }
    this.fpArmsTick(ent);
  },
  ckOff() {
    if (this.ck) {
      this.ck.rig.root.visible = false;
      this.ck.ok = false;
      this.ck.look.yaw = this.ck.look.pitch = 0;
      this.ck.look.on = false;
    }
    if (this.fx) this.fx.fpNear = null;
  },
  // 第一人稱的手臂（設定「第一人稱的手臂」ctrl.fpArms：melee 只在近戰時（預設）／on 一直顯示／off 不顯示）：
  // 手上的武器與槍口會擋住視野，平常收起來，近戰與舉盾時才顯示
  fpArmsTick(ent) {
    const a = this._fpArms;
    if (!a || !a.length) return;
    const mode = this.ctrl.fpArms || 'melee';
    const now = performance.now();
    if (ent.melee && ent.melee.active) this._fpArmT = now + 450;
    const on = mode === 'on' || (mode !== 'off' && now < (this._fpArmT || 0));
    for (const o of a) o.visible = on;
  },
  ckSlot(wp) {
    if (!wp || !wp.def || wp.def.type === 'none') return null;
    const d = wp.def;
    const ammo = usesAmmo(d);
    let txt;
    if (d.type === 'melee') txt = 'MELEE';
    else if (d.type === 'shield') txt = 'SHIELD';
    else if (!ammo)
      txt = wp.charging
        ? Math.round(clamp(wp.charge / (d.chargeT || 1), 0, 1) * 100) + '%'
        : wp.cd > 0
          ? '…'
          : 'READY';
    else txt = wp.reloadT > 0 ? 'RELOAD' : String(wp.mag);
    const low = ammo && wp.ammo <= 0 && wp.mag <= 0;
    const k = wp.reloadT > 0 ? 1 - wp.reloadT / (d.reload || 1) : wp.cd > 0 && d.rof ? 1 - wp.cd / d.rof : 1;
    return {
      txt,
      name: d.name.split(' ')[0],
      sub: ammo ? '×' + wp.ammo : '',
      col: low ? RED : wp.reloadT > 0 ? AMBER : null,
      k: clamp(k, 0, 1),
    };
  },
  ckScreens(p) {
    const rig = this.ck.rig;
    const ap = clamp(p.hp / (p.maxHp || 1), 0, 1);
    drawMainScreen(rig.main.s, {
      ap,
      apN: Math.max(0, Math.round(p.hp)),
      en: clamp(p.en / (p.enMax || 1), 0, 1),
      bal: clamp(p.acs / (p.acsMax || 1), 0, 1),
      warn: p.staggerT > 0 ? 'STAGGER' : ap < 0.3 ? 'ARMOR CRITICAL' : '',
      t: performance.now() / 1000,
    });
    for (const sd of ['l', 'r']) {
      const rows = [sd + 'back', sd + 'arm']
        .map((s) => this.ckSlot(p.weapons && p.weapons[s]))
        .filter(Boolean);
      drawSideScreen(rig.side[sd].s, sd === 'l' ? 'LEFT ARMS' : 'RIGHT ARMS', rows);
    }
    const low = ap < 0.3 && Math.floor(performance.now() / 300) % 2;
    rig.M.red.color.setHex(low ? 0xffffff : 0xff3b30);
  },
  // ---------- 繪製（HUD 的畫布） ----------
  // 座艙座標的點 → 畫面；回傳 false＝在鏡頭後面
  ckPrj(M, x, y, z, W, H, o) {
    const e = M.elements;
    const w = e[3] * x + e[7] * y + e[11] * z + e[15];
    if (w < 0.08) return false;
    o.x = ((e[0] * x + e[4] * y + e[8] * z + e[12]) / w + 1) * 0.5 * W;
    o.y = (1 - (e[1] * x + e[5] * y + e[9] * z + e[13]) / w) * 0.5 * H;
    return true;
  },
  ckPath(c, M, a, W, H) {
    for (let i = 0; i < a.length; i += 6) {
      if (!this.ckPrj(M, a[i], a[i + 1], a[i + 2], W, H, _p)) continue;
      if (!this.ckPrj(M, a[i + 3], a[i + 4], a[i + 5], W, H, _p2)) continue;
      if ((_p.x < -40 && _p2.x < -40) || (_p.x > W + 40 && _p2.x > W + 40)) continue;
      if ((_p.y < -40 && _p2.y < -40) || (_p.y > H + 40 && _p2.y > H + 40)) continue;
      c.moveTo(_p.x, _p.y);
      c.lineTo(_p2.x, _p2.y);
    }
  },
  ckStroke(c, M, a, W, H, col, lw) {
    if (!a) return;
    c.beginPath();
    this.ckPath(c, M, a, W, H);
    c.strokeStyle = col;
    c.lineWidth = lw;
    c.stroke();
  },
  ckFill(c, M, polys, W, H, col) {
    if (!polys) return;
    c.fillStyle = col;
    c.beginPath();
    for (const a of polys) {
      let ok = true;
      for (let i = 0; i < a.length && ok; i += 3) ok = this.ckPrj(M, a[i], a[i + 1], a[i + 2], W, H, _p);
      if (!ok) continue;
      for (let i = 0; i < a.length; i += 3) {
        this.ckPrj(M, a[i], a[i + 1], a[i + 2], W, H, _p);
        if (i) c.lineTo(_p.x, _p.y);
        else c.moveTo(_p.x, _p.y);
      }
      c.closePath();
    }
    c.fill();
  },
  ckText(c, M, a, txt, W, H, dx = 0, dy = 0) {
    if (!this.ckPrj(M, a[0], a[1], a[2], W, H, _p)) return;
    c.fillText(txt, _p.x + dx, _p.y + dy);
  },
  drawCockpit(c, W, H, p) {
    const ck = this.ck,
      m = this.hm;
    if (!ck || !ck.ok || !m) return;
    const g = ck.geo,
      Mf = ck.Mf,
      Mw = ck.Mw;
    const S = clamp(Math.min(W / 1500, H / 850), 0.5, 1.7);
    const L = ck.look;
    const lookK = clamp((Math.abs(L.pitch) + Math.abs(L.yaw) * 0.6) / 0.45, 0, 1);
    c.save();
    c.lineCap = 'butt';
    // 受擊的雜訊：整個座艙層閃爍、左右錯位
    let gA = 1;
    if (m.glitch > 0.02) {
      gA = 1 - m.glitch * 0.55 * Math.random();
      c.translate((Math.random() - 0.5) * 14 * m.glitch * S, 0);
    }
    const ink = (a) => `rgba(${INK},${(a * gA).toFixed(3)})`;
    // ---- 座艙層 ----
    this.ckFill(c, Mf, g.base.fills.tile, W, H, ink(0.11));
    this.ckFill(c, Mf, g.base.fills.plate, W, H, ink(0.2));
    this.ckStroke(c, Mf, g.base.sets.grid, W, H, ink(0.17), 1.2 * S);
    this.ckStroke(c, Mf, g.base.sets.dim, W, H, ink(0.3), 1 * S);
    this.ckStroke(c, Mf, g.base.sets.line, W, H, ink(0.52), 1.25 * S);
    // 主要的線先墊一層深色（亮的天空上才看得清楚），再疊一層寬的光暈
    this.ckStroke(c, Mf, g.base.sets.hex, W, H, `rgba(6,12,20,${(0.3 * gA).toFixed(3)})`, 3.6 * S);
    this.ckStroke(c, Mf, g.base.sets.hex, W, H, ink(0.1), 6 * S);
    this.ckStroke(c, Mf, g.base.sets.hex, W, H, ink(0.8), 1.5 * S);
    this.ckStroke(c, Mf, g.base.sets.acc, W, H, ACC, 2.2 * S);
    // ---- 機體層（低頭、環視時才明顯）----
    c.globalAlpha = 0.28 + 0.72 * lookK;
    this.ckFill(c, ck.Mb, g.body.fills.tile, W, H, ink(0.2));
    this.ckStroke(c, ck.Mb, g.body.sets.dim, W, H, ink(0.4), 1 * S);
    this.ckStroke(c, ck.Mb, g.body.sets.line, W, H, ink(0.7), 1.4 * S);
    c.globalAlpha = 1;
    // ---- 世界層：地平線、俯仰刻度（只畫在正前方的六角格裡）、方位帶 ----
    const hg = -m.gy * R2D; // 座艙的方位（北＝0、順時針）
    const hc = -(this.fpYaw + L.yaw) * R2D;
    c.beginPath();
    for (let h = Math.floor((hc - 110) / 4) * 4; h < hc + 110; h += 4) {
      const d = Math.abs(((((h + 2 - hg + 540) % 360) + 360) % 360) - 180);
      if (d < 3.4) continue; // 準星兩側留空
      const a = ckDir(h, 0, 300),
        b = ckDir(h + 4, 0, 300);
      if (this.ckPrj(Mw, a[0], a[1], a[2], W, H, _p) && this.ckPrj(Mw, b[0], b[1], b[2], W, H, _p2)) {
        c.moveTo(_p.x, _p.y);
        c.lineTo(_p2.x, _p2.y);
      }
    }
    c.strokeStyle = ink(0.42);
    c.lineWidth = 1.2 * S;
    c.stroke();
    // 地平線上的斜紋（世界的方位每 2° 一條，轉向時會流動；只畫在六角格的左右外側）
    c.beginPath();
    for (let h = Math.ceil((hg - 78) / 2) * 2; h <= hg + 78; h += 2) {
      const d = h - hg;
      if (Math.abs(d) < 37.5) continue;
      const sg = d < 0 ? -1 : 1;
      const a = ckDir(h, -0.25, 300),
        b = ckDir(h + sg * 0.9, -1.9, 300);
      if (this.ckPrj(Mw, a[0], a[1], a[2], W, H, _p) && this.ckPrj(Mw, b[0], b[1], b[2], W, H, _p2)) {
        c.moveTo(_p.x, _p.y);
        c.lineTo(_p2.x, _p2.y);
      }
    }
    c.strokeStyle = ink(0.4);
    c.lineWidth = 1.6 * S;
    c.stroke();
    // 俯仰刻度
    c.save();
    c.beginPath();
    let clipOK = true;
    for (let i = 0; i < 6 && clipOK; i++) {
      const q = g.hex[i];
      clipOK = this.ckPrj(Mf, q[0] * 0.97, q[1] * 0.97, q[2], W, H, _p);
      if (i) c.lineTo(_p.x, _p.y);
      else c.moveTo(_p.x, _p.y);
    }
    if (clipOK) {
      c.closePath();
      c.clip();
      c.beginPath();
      c.font = `600 ${Math.round(10 * S)}px Rubik, sans-serif`;
      c.fillStyle = ink(0.5);
      c.textBaseline = 'middle';
      const pc = (this.fpPitch + L.pitch) * R2D;
      for (let P = Math.ceil((pc - 34) / 5) * 5; P <= pc + 34; P += 5) {
        if (!P || Math.abs(P) > 85) continue;
        const big = P % 10 === 0;
        for (const sx of [-1, 1]) {
          const a = ckDir(hg + sx * (big ? 7.2 : 8.6), P, 300),
            b = ckDir(hg + sx * 12.4, P, 300);
          if (this.ckPrj(Mw, a[0], a[1], a[2], W, H, _p) && this.ckPrj(Mw, b[0], b[1], b[2], W, H, _p2)) {
            c.moveTo(_p.x, _p.y);
            c.lineTo(_p2.x, _p2.y);
            if (big) {
              c.textAlign = sx < 0 ? 'right' : 'left';
              c.fillText(String(P), _p2.x + sx * 5 * S, _p2.y);
            }
          }
        }
      }
      c.strokeStyle = ink(0.5);
      c.lineWidth = 1.2 * S;
      c.stroke();
    }
    c.restore();
    // 方位帶（座艙層的高度、世界的方位，壓縮成 1/4）：每 5° 一格、八方位的字、敵人的方位
    {
      const cp = 18.4,
        kz = 0.25;
      c.beginPath();
      for (let h = Math.ceil((hg - 50) / 5) * 5; h <= hg + 50; h += 5) {
        const x = (h - hg) * kz,
          hh = ((h % 360) + 360) % 360;
        if (hh % 45 === 0) continue;
        const a = ckDir(x, cp, CK_R),
          b = ckDir(x, cp + (hh % 15 === 0 ? 0.8 : 0.42), CK_R);
        if (this.ckPrj(Mf, a[0], a[1], a[2], W, H, _p) && this.ckPrj(Mf, b[0], b[1], b[2], W, H, _p2)) {
          c.moveTo(_p.x, _p.y);
          c.lineTo(_p2.x, _p2.y);
        }
      }
      c.strokeStyle = ink(0.65);
      c.lineWidth = 1.2 * S;
      c.stroke();
      c.shadowColor = 'rgba(0,8,16,.85)'; // 字才加深色的暈
      c.shadowBlur = 4 * S;
      c.font = `italic 800 ${Math.round(13 * S)}px Rubik, sans-serif`;
      c.textAlign = 'center';
      c.textBaseline = 'alphabetic';
      c.fillStyle = ink(0.9);
      for (let h = Math.ceil((hg - 50) / 45) * 45; h <= hg + 50; h += 45)
        this.ckText(c, Mf, ckDir((h - hg) * kz, cp - 0.25, CK_R), CARD[(((h % 360) + 360) % 360) / 45], W, H);
      // 目前的方位
      c.font = `700 ${Math.round(12 * S)}px Rubik, sans-serif`;
      c.fillStyle = ACC;
      const hn = Math.round((((-this.fpYaw * R2D) % 360) + 360) % 360);
      this.ckText(c, Mf, ckDir(0, cp - 2.1, CK_R), String(hn).padStart(3, '0'), W, H);
      // 敵人的方位
      for (const e of this.hostilesOfEnt(p)) {
        if (e.dead || e.noLock) continue;
        const he = Math.atan2(e.pos.x - p.pos.x, -(e.pos.z - p.pos.z)) * R2D;
        const d = ((((he - hg + 180) % 360) + 360) % 360) - 180;
        if (Math.abs(d) > 50) continue;
        const a = ckDir(d * kz, cp + 1.25, CK_R);
        if (!this.ckPrj(Mf, a[0], a[1], a[2], W, H, _p)) continue;
        c.fillStyle = e.isBoss ? '#ff4d4d' : e === p.lock ? AMBER : '#ff8a8a';
        c.fillRect(_p.x - 1.5 * S, _p.y - 5 * S, 3 * S, 9 * S);
      }
      c.shadowBlur = 0;
    }
    // ---- 座艙層的量表與讀數 ----
    const cells = (arr, k, col) => {
      const n = Math.round(clamp(k, 0, 1) * arr.length);
      c.beginPath();
      for (let i = n; i < arr.length; i++) this.ckPath(c, Mf, arr[i], W, H);
      c.strokeStyle = ink(0.16);
      c.lineWidth = 2.4 * S;
      c.stroke();
      c.beginPath();
      for (let i = 0; i < n; i++) this.ckPath(c, Mf, arr[i], W, H);
      c.strokeStyle = col;
      c.stroke();
    };
    const en = clamp(p.en / (p.enMax || 1), 0, 1),
      bal = clamp(p.acs / (p.acsMax || 1), 0, 1),
      ap = clamp(p.hp / (p.maxHp || 1), 0, 1);
    const blink = Math.floor(performance.now() / 180) % 2;
    cells(g.gauges.en, en, en < 0.25 ? RED : '#7fd4ff');
    cells(
      g.gauges.bal,
      p.staggerT > 0 ? 1 : bal,
      p.staggerT > 0 ? (blink ? RED : '#ffe36a') : bal > 0.75 ? '#ff7a3a' : AMBER,
    );
    cells(g.gauges.ap, ap, ap < 0.3 ? RED : ink(0.88));
    const A = g.anchors;
    c.shadowColor = 'rgba(0,8,16,.85)'; // 讀數的字：深色的暈，亮的背景上才看得清楚
    c.shadowBlur = 4 * S;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `700 ${Math.round(15 * S)}px Rubik, sans-serif`;
    c.fillStyle = ink(0.95);
    const kmh = Math.round(Math.hypot(p.vel.x, p.vel.z) * 3.6);
    const alt = Math.max(
      0,
      Math.round(p.pos.y - (this.world ? this.world.terrainHeight(p.pos.x, p.pos.z) : 0)),
    );
    this.ckText(c, Mf, A.spd, String(kmh), W, H);
    this.ckText(c, Mf, A.alt, String(alt), W, H);
    this.ckText(c, Mf, A.ap, String(Math.max(0, Math.round(p.hp))), W, H);
    c.font = `600 ${Math.round(10 * S)}px Rubik, sans-serif`;
    c.fillStyle = ink(0.6);
    this.ckText(c, Mf, A.spdL, 'SPEED', W, H);
    this.ckText(c, Mf, A.altL, 'ALT', W, H);
    this.ckText(c, Mf, A.en, 'EN', W, H);
    this.ckText(c, Mf, A.bal, 'BAL', W, H);
    this.ckText(c, Mf, A.ap, 'AP', W, H, -34 * S, 0);
    // 四把武器
    const vpad = document.body.classList.contains('vpad'); // 觸控：武器在上方的武器欄，這裡不再畫一次
    for (const sl of vpad ? [] : ['larm', 'rarm', 'lback', 'rback']) {
      const s = this.ckSlot(p.weapons && p.weapons[sl]);
      if (!s || !this.ckPrj(Mf, A[sl][0], A[sl][1], A[sl][2], W, H, _p)) continue;
      const x = _p.x,
        y = _p.y,
        left = sl[0] === 'l';
      c.textAlign = left ? 'right' : 'left';
      c.font = `700 ${Math.round(15 * S)}px Rubik, "Noto Sans TC", sans-serif`;
      c.fillStyle = s.col || ink(0.95);
      c.fillText(s.txt, x, y);
      c.font = `500 ${Math.round(10 * S)}px Rubik, "Noto Sans TC", sans-serif`;
      c.fillStyle = ink(0.6);
      c.fillText(s.name + (s.sub ? '  ' + s.sub : ''), x, y + 14 * S);
      if (s.k < 1) {
        const bw = 54 * S,
          x0 = left ? x - bw : x;
        c.fillStyle = ink(0.18);
        c.fillRect(x0, y + 22 * S, bw, 3 * S);
        c.fillStyle = AMBER;
        c.fillRect(x0, y + 22 * S, bw * s.k, 3 * S);
      }
    }
    // 鎖定目標：名稱、距離、AP、BAL（六角格的上緣內側）
    const lk = p.lock && !p.lock.dead ? p.lock : null;
    if (lk && this.ckPrj(Mf, A.tgt[0], A.tgt[1], A.tgt[2], W, H, _p)) {
      const x = _p.x,
        y = _p.y,
        tw = 190 * S;
      c.textAlign = 'center';
      c.font = `700 ${Math.round(12 * S)}px Rubik, "Noto Sans TC", sans-serif`;
      c.fillStyle = AMBER;
      c.fillText(`${lk.name || ''}  ${Math.round(lk.pos.distanceTo(p.pos))} m`, x, y);
      c.fillStyle = 'rgba(8,12,18,.55)';
      c.fillRect(x - tw / 2, y + 9 * S, tw, 5 * S);
      c.fillStyle = RED;
      c.fillRect(x - tw / 2, y + 9 * S, tw * clamp(lk.hp / (lk.maxHp || 1), 0, 1), 5 * S);
      c.fillStyle = 'rgba(8,12,18,.55)';
      c.fillRect(x - tw / 2, y + 16 * S, tw, 3 * S);
      c.fillStyle = lk.staggerT > 0 ? '#ffe36a' : '#ffa040';
      c.fillRect(
        x - tw / 2,
        y + 16 * S,
        tw * (lk.staggerT > 0 ? 1 : clamp(lk.acs / (lk.acsMax || 1), 0, 1)),
        3 * S,
      );
    }
    // 警告
    const warn = p.staggerT > 0 ? 'STAGGER' : en < 0.08 ? 'EN EMPTY' : ap < 0.3 ? 'ARMOR CRITICAL' : '';
    if (warn && blink) {
      c.textAlign = 'center';
      c.font = `italic 900 ${Math.round(20 * S)}px Rubik, sans-serif`;
      c.fillStyle = RED;
      this.ckText(c, Mf, A.warn, warn, W, H);
    }
    c.shadowBlur = 0;
    c.restore();
    // ---- 準星：瞄準方向（環視時不在畫面中央）----
    const lookV = this.fpLookDir(this.fpYaw, this.fpPitch);
    let rx = W / 2,
      ry = H / 2,
      vis = true;
    if (L.on) {
      vis = this.ckPrj(Mw, lookV.x * 100, lookV.y * 100, lookV.z * 100, W, H, _p);
      rx = _p.x;
      ry = _p.y;
      if (vis && (rx < 0 || rx > W || ry < 0 || ry > H)) vis = false;
    }
    c.strokeStyle = 'rgba(255,255,255,.9)';
    c.lineWidth = 1.5;
    if (vis) {
      c.beginPath();
      c.arc(rx, ry, 11, 0, Math.PI * 2);
      c.moveTo(rx - 22, ry);
      c.lineTo(rx - 8, ry);
      c.moveTo(rx + 8, ry);
      c.lineTo(rx + 22, ry);
      c.moveTo(rx, ry - 22);
      c.lineTo(rx, ry - 8);
      c.moveTo(rx, ry + 8);
      c.lineTo(rx, ry + 22);
      c.stroke();
      c.fillStyle = ACC;
      c.fillRect(rx - 1, ry - 1, 2, 2);
    }
    if (L.on) {
      // 環視中：提示，準星在畫面外時在邊緣畫箭頭指回去
      c.textAlign = 'center';
      c.font = `italic 800 ${Math.round(12 * S)}px Rubik, sans-serif`;
      c.fillStyle = ACC;
      c.fillText('FREE LOOK', W / 2, H * 0.5 + 60 * S);
      if (!vis) {
        const a = Math.atan2(L.pitch, L.yaw); // 準星在鏡頭的哪一邊（畫面座標：右＝0、下＝正）
        const ex = W / 2 + Math.cos(a) * W * 0.4,
          ey = H / 2 + Math.sin(a) * H * 0.38;
        c.save();
        c.translate(ex, ey);
        c.rotate(a);
        c.beginPath();
        c.moveTo(14 * S, 0);
        c.lineTo(-6 * S, -9 * S);
        c.lineTo(-6 * S, 9 * S);
        c.closePath();
        c.fill();
        c.restore();
      }
    }
    if (!this.plocked && !this.touchActive && !this.padActive && !this.spectator) {
      c.font = 'bold 13px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      c.fillStyle = AMBER;
      c.fillText('點擊畫面鎖定滑鼠以轉動視角（Esc 釋放）', W / 2, H / 2 + 48);
    }
  },
});
