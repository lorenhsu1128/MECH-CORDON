// ============================================================
//  LOOK — 環視（第一人稱與追尾共用；docs/cockpit-hud-design.md 第 8 節）
//  鏡頭的方向＝瞄準方向（fpYaw／fpPitch）＋環視的偏移；瞄準、瞄準點、開火都不跟著環視。
//  來源：按住環視鍵（鍵盤左 Alt、手把 LS）時的滑鼠／右搖桿、觸控的「環視」鍵（點一下切換，lookLatch）、
//  眼動追蹤的頭部延伸視角（偏移模式且設定「頭轉動時」＝環視：gaze.js 寫 hy／hp）。
//  放開環視鍵（或觸控再點一下）彈回；眼動的部分跟著頭擺正回來。
// ============================================================
import { clamp } from '../core/math.js';
import { Game } from './game.js';

// 第一人稱：照全周天螢幕的範圍（左右 ±126°、上 72°、下 77°）
const FP_LIM = { y: 2.2, up: 1.25, dn: 1.35 };
// 追尾：繞著機體轉，左右到 ±170°（看得到機體正面）、上下照鏡頭總俯仰的上限
const CH_LIM = { y: 2.97, up: 1.2, dn: 1.25 };
const CH_PITCH = [-1.25, 1.2]; // 追尾鏡頭總俯仰（瞄準＋環視）的範圍

Object.assign(Game.prototype, {
  lookState() {
    return this.lk || (this.lk = { yaw: 0, pitch: 0, hy: 0, hp: 0, on: false });
  },
  // 這一格可以環視嗎：第一人稱（駕駛艙的 HUD）或追尾、玩家自己操作、活著
  lookAvail() {
    if (this.spectator || this.cine || this.state !== 'play') return false;
    const p = this.player;
    if (!p || p.dead) return false;
    return this.fp ? this.ckOn() : !!this.chase;
  },
  lookHeld() {
    if (!this.lookAvail()) return false;
    if (this.lookLatch) return true;
    if (!this.act('look')) return false;
    // 手把的目標輔助與環視同一顆：追尾時按住超過 0.25 秒才算環視（按一下是目標輔助，input.js）
    if (this.lookPadShared() && this.down[this.padmap.look] && !this.down[this.keymap.look]) {
      return !!this.lsDownT && performance.now() - this.lsDownT >= 250;
    }
    return true;
  },
  // 手把的環視鍵和目標輔助是同一顆，而且現在是追尾（目標輔助只有追尾用）
  lookPadShared() {
    return !!(this.chase && this.padmap && this.padmap.look && this.padmap.look === this.padmap.assist);
  },
  // 滑鼠、右搖桿、觸控的增量（弧度）：環視中吃掉轉向、改成轉頭。回傳 true＝吃掉了
  lookTurn(ax, ay) {
    if (!this.lookHeld()) return false;
    const L = this.lookState();
    const lim = this.fp ? FP_LIM : CH_LIM;
    L.yaw = clamp(L.yaw - ax, -lim.y, lim.y);
    L.pitch = clamp(L.pitch - ay, -lim.dn, lim.up);
    return true;
  },
  // 每格（fpCamera 的 ckAim、chaseCamera 開頭）：放開時彈回，回傳鏡頭要加的偏移
  lookTick(dt) {
    const L = this.lookState();
    const held = this.lookHeld();
    if (!held) {
      const k = Math.min(1, dt * 11);
      L.yaw += (0 - L.yaw) * k;
      L.pitch += (0 - L.pitch) * k;
      if (Math.abs(L.yaw) + Math.abs(L.pitch) < 0.004) L.yaw = L.pitch = 0;
    }
    if (!this.lookAvail()) L.hy = L.hp = 0;
    const y = L.yaw + L.hy,
      pt = L.pitch + L.hp;
    L.on = held || Math.abs(y) + Math.abs(pt) > 0.02;
    return { yaw: y, pitch: pt };
  },
  lookOn() {
    return !!(this.lk && this.lk.on && (this.fp || this.chase));
  },
  // 追尾鏡頭實際的俯仰（瞄準＋環視）
  lookChasePitch(p) {
    return clamp(p, CH_PITCH[0], CH_PITCH[1]);
  },
  // 視角切換、出擊時歸零
  lookReset() {
    const L = this.lookState();
    L.yaw = L.pitch = L.hy = L.hp = 0;
    L.on = false;
    this.lookLatchSet(false);
    document.body.classList.toggle('lookOk', !!(this.fp || this.chase));
  },
  // 觸控的「環視」鍵：點一下開始環視（右搖桿與右半邊拖曳改成轉頭、右搖桿不攻擊），再點一下彈回
  lookLatchSet(on) {
    this.lookLatch = !!on;
    const b = document.getElementById('vbLook');
    if (b) b.classList.toggle('on', this.lookLatch);
  },
  lookLatchToggle() {
    if (!this.lookAvail()) return this.lookLatchSet(false);
    this.lookLatchSet(!this.lookLatch);
  },
  // 瞄準的射線（準星所指的方向，不含環視）：第一人稱＝眼睛＋瞄準方向；追尾＝環視前的鏡頭位置與方向
  aimRay(o, d) {
    const cam = this.camera;
    if (this.fp) {
      o.copy(cam.position);
      d.copy(this.fpLookDir(this.fpYaw, this.fpPitch));
    } else if (this.chase && this.lookOn() && this.chAimO) {
      o.copy(this.chAimO);
      d.copy(this.chAimD);
    } else {
      o.copy(cam.position);
      cam.getWorldDirection(d);
    }
  },
  // 準星在畫面外：邊上畫指向它的箭頭（x、y＝貼在邊上的位置）
  lookEdgeArrow(c, W, H, x, y) {
    const a = Math.atan2(y - H / 2, x - W / 2);
    const S = Math.max(0.7, Math.min(W / 1500, H / 850));
    c.save();
    c.translate(x, y);
    c.rotate(a);
    c.fillStyle = 'rgba(205,235,42,.9)';
    c.strokeStyle = 'rgba(6,12,20,.6)';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(18 * S, 0);
    c.lineTo(-8 * S, -12 * S);
    c.lineTo(-3 * S, 0);
    c.lineTo(-8 * S, 12 * S);
    c.closePath();
    c.stroke();
    c.fill();
    c.restore();
  },
  // 追尾環視中準星在畫面上的位置（innerWidth 座標；放不進畫面時貼在邊上 off＝true）
  chaseRetPos() {
    const W = innerWidth,
      H = innerHeight;
    if (!this.chase || !this.lookOn() || !this.chAimO) return { x: W / 2, y: H / 2, off: false };
    const q = this.chAimO.clone().addScaledVector(this.chAimD, 400).project(this.camera);
    let x = q.x,
      y = q.y;
    const behind = q.z > 1;
    if (behind) {
      x = -x;
      y = -y;
    }
    let sx = (x + 1) * 0.5 * W,
      sy = (1 - y) * 0.5 * H;
    const m = H * 0.1;
    let off = behind;
    if (behind || sx < m || sx > W - m || sy < m || sy > H - m) {
      // 從中央沿方向推到邊上
      const dx = sx - W / 2,
        dy = sy - H / 2;
      const k = Math.min(
        (W / 2 - m) / Math.max(1e-3, Math.abs(dx)),
        (H / 2 - m) / Math.max(1e-3, Math.abs(dy)),
      );
      if (behind || k < 1) {
        sx = W / 2 + dx * k;
        sy = H / 2 + dy * k;
        off = true;
      }
    }
    return { x: sx, y: sy, off };
  },
});
