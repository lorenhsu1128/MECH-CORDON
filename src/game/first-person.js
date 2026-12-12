// ============================================================
//  FIRST PERSON — 第一人稱視角（玩家／觀戰）、指標鎖定、視錐自動鎖定、雷達與羅盤
// ============================================================
import { rnd } from '../core/math.js';
import { DS, MS } from '../core/scale.js';
import { FP_CONE } from './constants.js';
import { Game } from './game.js';

Object.assign(Game.prototype, {
  // 追尾與第一人稱鎖住滑鼠；選單（模組三選一、抉擇說明卡、確認視窗、靶場設定…）打開時要放開，
  // 否則看不到游標、要先按 Esc 才能點（多人的三選一不暫停，state 仍是 play，所以也看疊加視窗）
  // 觸控的第一人稱：雷達接在右上的武器欄下面（矮一點的平板上，放在畫面中間會疊到跳躍／肩部鍵）
  fpRadarY(H, R) {
    const w = document.getElementById('weapons');
    const b = w && w.offsetParent ? w.getBoundingClientRect().bottom : 0;
    return b ? Math.min(H / 2, b + R + 14) : H / 2;
  },
  fpMenuOpen() {
    const on = (id) => {
      const el = document.getElementById(id);
      return !!(el && el.classList.contains('on'));
    };
    return on('modPick') || on('uiModal');
  },
  fpCanLock() {
    return (
      this.camAim() &&
      !this.plocked &&
      this.state === 'play' &&
      !this.spectator &&
      !this.touchActive &&
      !this.fpMenuOpen()
    );
  },
  fpMenuUnlock() {
    if (!this.plocked || (this.state === 'play' && !this.fpMenuOpen())) return;
    try {
      document.exitPointerLock();
    } catch (e) {}
    this.plocked = false;
  },
  // 選單關掉、回到任務時重新鎖住滑鼠（要在點擊的處理函式裡呼叫，瀏覽器才允許）
  fpRelock() {
    if (!this.fpCanLock()) return;
    try {
      this.canvas.requestPointerLock();
    } catch (e) {}
  },
  fpInit() {
    this.fp = false;
    this.fpYaw = 0;
    this.fpPitch = 0;
    this.fpHidden = null;
    const c = this.canvas;
    document.addEventListener('pointerlockchange', () => {
      this.plocked = document.pointerLockElement === c;
    });
    addEventListener('mousemove', (e) => {
      if (this.camAim() && this.plocked && this.state === 'play' && !this.spectator) {
        this.camTurn(e.movementX, e.movementY, (this.ctrl.sens || 1) * 0.0022);
      }
    });
    c.addEventListener('mousedown', () => {
      if (this.fpCanLock()) {
        try {
          c.requestPointerLock();
        } catch (e) {}
      }
    });
    // 觸控：右半邊拖曳轉視角
    let tid = null,
      tx = 0,
      ty = 0;
    c.addEventListener(
      'touchstart',
      (e) => {
        if (!this.camAim() || this.state !== 'play') return;
        const t = e.changedTouches[0];
        if (t.clientX > innerWidth * 0.45) {
          const el = document.elementFromPoint(t.clientX, t.clientY);
          if (el && el.closest && el.closest('#vpad')) return;
          tid = t.identifier;
          tx = t.clientX;
          ty = t.clientY;
        }
      },
      { passive: true },
    );
    c.addEventListener(
      'touchmove',
      (e) => {
        if (tid === null) return;
        for (const t of e.changedTouches)
          if (t.identifier === tid) {
            this.camTurn(t.clientX - tx, t.clientY - ty, (this.ctrl.sens || 1) * 0.006);
            tx = t.clientX;
            ty = t.clientY;
          }
      },
      { passive: true },
    );
    const end = (e) => {
      for (const t of e.changedTouches) if (t.identifier === tid) tid = null;
    };
    c.addEventListener('touchend', end);
    c.addEventListener('touchcancel', end);
  },
  // 第一人稱的開關（視角切換在 chase.js 的 setView）
  setFp(on) {
    if (this.fp === on) return;
    this.setView(on ? 'fp' : 'top');
  },
  fpLookDir(yaw, pitch) {
    return new THREE.Vector3(
      -Math.sin(yaw) * Math.cos(pitch),
      Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch),
    );
  },
  fpHide(e) {
    if (this.fpHidden === e) return;
    this.fpShow();
    if (!e || !e.model) return;
    const m = e.model;
    this.fpHidden = e;
    this._fpVis = [];
    const hide = (o) => {
      this._fpVis.push([o, o.visible]);
      o.visible = false;
    };
    if (m.legsG) hide(m.legsG);
    if (m.head && m.head !== m.torso) hide(m.head);
    if (m.torso) {
      // 第一人稱只留雙臂（肩部連接點以下），核心、頭、背包、肩上武器都隱藏
      const keep = m.arms ? [m.arms.l.mount, m.arms.r.mount].filter(Boolean) : [];
      for (const ch of m.torso.children) if (!keep.includes(ch)) hide(ch);
      // 駕駛艙的 HUD：手臂平常也收起來（手上的武器與槍口會擋住視野），近戰時才顯示（cockpit.js 的 fpArmsTick）
      this._fpArms = e === this.player && this.ckOn() ? keep : null;
      if (this._fpArms) for (const a of keep) this._fpVis.push([a, a.visible]);
    }
    if (e.glare) for (const g of e.glare) hide(g);
  },
  fpShow() {
    if (this._fpVis) {
      for (const [o, v] of this._fpVis) o.visible = v;
    }
    this._fpVis = null;
    this._fpArms = null;
    this.fpHidden = null;
    this.ckOff();
  },
  fpEye(p) {
    const fwd = new THREE.Vector3(-Math.sin(this.fpYaw), 0, -Math.cos(this.fpYaw));
    return p.pos
      .clone()
      .add(new THREE.Vector3(0, p.model.height * 0.86, 0))
      .addScaledVector(fwd, 0.35 * MS);
  },
  // 第一人稱鏡頭（玩家或觀戰對象 ent）
  fpCamera(ent, dt, yaw, pitch) {
    const eye = this.fpEye(ent);
    // 駕駛艙的 HUD（game/cockpit.js）：HUD 的動態、環視（鏡頭的方向可以和瞄準不同）、側傾
    const ck = ent === this.player && this.ckOn();
    let roll = 0;
    if (ck) {
      const o = this.ckAim(ent, dt, yaw, pitch);
      yaw = o.yaw;
      pitch = o.pitch;
      roll = o.roll;
    } else this.ckOff();
    const look = this.fpLookDir(yaw, pitch);
    if (this.camShake > 0) {
      this.camShake -= dt;
      const a = Math.min(1, this.camShake * 4) * 0.35 * MS;
      eye.x += rnd(-0.3, 0.3) * a;
      eye.y += rnd(-0.2, 0.2) * a;
      eye.z += rnd(-0.3, 0.3) * a;
    }
    this.camKickTick(eye, dt, 0.25 * MS); // 近戰命中的鏡頭推動（juice.js）
    this.camera.position.copy(eye);
    this.camera.lookAt(eye.clone().add(look));
    if (roll) this.camera.rotateZ(roll);
    this.camTarget.copy(ent.pos);
    if (this.airMode && ent.air) {
      // 空域：陰影跟著機體（和 airCamera 一樣；高空時 sunFit 的地面範圍不適用）
      const sc = ent.pos.clone().addScaledVector(look, 60);
      this.sun.position.copy(sc).add(this.sunOff);
      this.sun.target.position.copy(sc);
    } else this.sunFit(ent.pos, 70 * DS, 90 * DS); // 陰影範圍貼合畫面（camera.js）：地平線方向的陰影最遠 270 m
    this.fpHide(ent);
    if (ck) this.ckFrame(ent, eye, dt);
    this.rangeRing.visible = false;
  },
  // 雷達與羅盤
  drawFpHud(c, W, H, p, noRet) {
    const yaw = this.fpYaw; // 羅盤
    const vp = document.body.classList.contains('vpad');
    const ck = !noRet && this.ckOn() && this.ck && this.ck.ok; // 駕駛艙的 HUD：方位帶與準星在 drawCockpit
    if (ck) this.drawCockpit(c, W, H, p);
    // 追尾視角的觸控版面：上方是武器欄，羅盤放到下方中央
    const cw = noRet && vp ? Math.min(300, W * 0.36) : Math.min(420, W * 0.5),
      cx = W / 2,
      cy = noRet && vp ? H - 18 : vp ? 52 : 28;
    if (!ck) this.fpCompass(c, p, yaw, cx, cy, cw);
    this.fpRadar(c, W, H, p, yaw, noRet, vp);
    if (noRet || ck) return; // 追尾視角：準星與鎖定框另外畫
    this.fpReticle(c, W, H);
  },
  fpCompass(c, p, yaw, cx, cy, cw) {
    // 絕區零式：黑色膠囊的羅盤、黃綠的中心線
    c.fillStyle = 'rgba(0,0,0,.72)';
    c.beginPath();
    c.roundRect(cx - cw / 2, cy - 11, cw, 22, 11);
    c.fill();
    c.strokeStyle = '#cdeb2a';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(cx, cy - 12);
    c.lineTo(cx, cy + 12);
    c.stroke();
    const names = ['N', 'E', 'S', 'W'];
    for (let k = 0; k < 4; k++) {
      let rel = (-yaw - (k * Math.PI) / 2 + Math.PI) % (Math.PI * 2);
      if (rel < 0) rel += Math.PI * 2;
      rel -= Math.PI;
      const x = cx - (rel / (Math.PI / 2)) * (cw / 2) * 0.5;
      if (Math.abs(x - cx) < cw / 2 - 8) {
        c.fillStyle = '#e6edf3';
        c.font = 'italic 900 11px Rubik';
        c.textAlign = 'center';
        c.fillText(names[k], x, cy + 4);
      }
    }
    for (const e of this.hostilesOfEnt(p)) {
      if (e.dead) continue;
      const d = e.pos.clone().sub(p.pos);
      const a = Math.atan2(-d.x, -d.z);
      let rel = (a - yaw + Math.PI) % (Math.PI * 2);
      if (rel < 0) rel += Math.PI * 2;
      rel -= Math.PI;
      const x = cx - (rel / (Math.PI / 2)) * (cw / 2) * 0.5;
      if (Math.abs(x - cx) < cw / 2 - 4) {
        c.fillStyle = e.isBoss ? '#ff4d4d' : e === p.lock ? '#ffb020' : '#ff8a8a';
        c.fillRect(x - 2, cy - 7, 4, 14);
      }
    }
  },
  fpRadar(c, W, H, p, yaw, noRet, vp) {
    // 雷達（半徑 60 m）；追尾視角的觸控版面放在左側中間（右側是按鈕）
    const R = noRet && vp ? Math.min(48, H * 0.12) : 62,
      rx = vp ? (noRet ? R + 14 : W - 90) : 96,
      ry = vp ? (noRet ? H * 0.47 : this.fpRadarY(H, R)) : H - 330;
    c.fillStyle = 'rgba(8,12,18,.55)';
    c.beginPath();
    c.arc(rx, ry, R, 0, Math.PI * 2);
    c.fill();
    c.strokeStyle = 'rgba(255,255,255,.35)';
    c.lineWidth = 1;
    c.beginPath();
    c.arc(rx, ry, R, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.arc(rx, ry, R / 2, 0, Math.PI * 2);
    c.stroke();
    c.save();
    c.beginPath();
    c.arc(rx, ry, R, 0, Math.PI * 2);
    c.clip();
    c.fillStyle = 'rgba(255,176,32,.12)';
    c.beginPath();
    c.moveTo(rx, ry);
    c.arc(rx, ry, R, -Math.PI / 2 - FP_CONE, -Math.PI / 2 + FP_CONE);
    c.closePath();
    c.fill();
    const dot = (pos, col, r = 3) => {
      const d = pos.clone().sub(p.pos);
      // 轉到機體的座標：前方＝(−sin yaw, −cos yaw)＝雷達的上方、右方＝(cos yaw, −sin yaw)。
      // 以前兩個 sin 的正負號寫反（等於往反方向轉），只有面向正北、正南時是對的，面向東西時前後剛好顛倒
      const dx = d.x * Math.cos(yaw) - d.z * Math.sin(yaw),
        dz = d.x * Math.sin(yaw) + d.z * Math.cos(yaw);
      const k = R / (60 * DS); // 雷達的範圍（m）
      const x = rx + dx * k,
        y = ry + dz * k;
      c.fillStyle = col;
      c.beginPath();
      c.arc(x, y, r, 0, Math.PI * 2);
      c.fill();
    };
    const now = performance.now();
    const hid = (q) => q.uHideUntil > now; // 極致技能「先遣偵察」（PvP）
    for (const e of this.hostilesOfEnt(p)) {
      if (!e.dead && !e.noLock && !hid(e))
        dot(e.pos, e.isBoss ? '#ff4d4d' : e === p.lock ? '#ffb020' : '#ff7070', e.isBoss ? 5 : 3);
    }
    for (const a of this.allies) {
      if (!a.dead) dot(a.pos, '#80ffb0');
    }
    for (const q of this.players || []) {
      if (!q.dead && q !== p && !(hid(q) && this.isHostile(q, p)))
        dot(q.pos, this.net.slotColor(q.slot || 0), 4);
    }
    for (const v of this.vehicles || []) {
      if (!v.dead) dot(v.center(), '#ffd070', 4);
    }
    for (const pk of this.pickups || []) {
      if (!pk.dead) dot(pk.pos, '#e8ff80', 2);
    }
    c.restore();
    c.fillStyle = '#fff';
    c.beginPath();
    c.moveTo(rx, ry - 6);
    c.lineTo(rx - 4, ry + 4);
    c.lineTo(rx + 4, ry + 4);
    c.closePath();
    c.fill();
  },
  fpReticle(c, W, H) {
    // 中央準星
    c.strokeStyle = 'rgba(255,255,255,.85)';
    c.lineWidth = 1.5;
    c.beginPath();
    c.arc(W / 2, H / 2, 12, 0, Math.PI * 2);
    c.stroke();
    c.beginPath();
    c.moveTo(W / 2 - 22, H / 2);
    c.lineTo(W / 2 - 8, H / 2);
    c.moveTo(W / 2 + 8, H / 2);
    c.lineTo(W / 2 + 22, H / 2);
    c.moveTo(W / 2, H / 2 - 22);
    c.lineTo(W / 2, H / 2 - 8);
    c.moveTo(W / 2, H / 2 + 8);
    c.lineTo(W / 2, H / 2 + 22);
    c.stroke();
    if (!this.plocked && !this.touchActive && !this.padActive && !this.spectator) {
      c.font = 'bold 13px Rubik, Noto Sans TC';
      c.textAlign = 'center';
      c.fillStyle = '#ffb020';
      c.fillText('點擊畫面鎖定滑鼠以轉動視角（Esc 釋放）', W / 2, H / 2 + 48);
    }
  },
});
