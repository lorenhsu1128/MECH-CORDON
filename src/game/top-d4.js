// ============================================================
//  俯視的「暗黑式」操作（設定 ctrl.topCtl＝'d4'；docs/topdown-d4-design.md）
//  左鍵：點地面＝走到落點、按住＝跟著游標走；點敵人＝交戰（射程外先走過去、按住自動攻擊）；點地圖裝置＝走過去互動
//  右鍵：雙手武器（不打斷移動）；Alt：原地站定（左鍵＝原地朝游標開火）；按住 Shift：移動時連續 QB；Space：跳躍
//  WASD 不移動，只給近戰的方向派生。鎖定只限畫面內（游標下、左鍵點的、Tab 換的），鏡頭永遠置中（camera.js）
//  d4Input 算出移動方向 d4Wish 與動作的覆寫 d4Act（act() 先看它），之後照原本的流程走——多人的客機照原本的輸入送出
// ============================================================
import { clamp } from '../core/math.js';
import { DS } from '../core/scale.js';
import { LUNGE_K } from '../data/melee.js';
import { Game } from './game.js';

const CLICK_T = 0.25, // 左鍵按這麼久以內放開＝點一下（走到落點）；更久＝按住跟著走，放開就停
  ARRIVE = 1.6 * DS, // 到達落點的距離
  CUR_DEAD = 2.2 * DS, // 按住跟著走：游標離機體這麼近時不動（方向會亂跳）
  LOCK_GRACE = 1.2, // 游標離開目標之後鎖定保留的秒數（導彈的鎖定時間、手抖不會一直斷）
  QB_GAP = 0.32, // QB 模式：兩次 QB 的間隔（秒）
  QB_PULSE = 0.05, // QB 的按下維持幾秒（客機的輸入一格可能漏掉，房主看按下的邊緣）
  MELEE_PULSE = 0.16, // 近戰交戰：每隔幾秒按一下（接連段）
  STUCK_V = 2.5 * DS, // 要移動但水平速度低於這個（m/s）
  STUCK_T = 0.4, // 持續這麼久算卡住
  SIDE_ANG = (70 * Math.PI) / 180, // 卡住時偏多少角度繞
  SIDE_T = 0.6, // 偏著走幾秒
  JUMP_T = 0.7, // 卡住時自動跳（按住＝爬升）幾秒
  LOS_DT = 0.3, // 交戰：檢查視線的間隔
  DEV_PX = 48, // 點地圖裝置：畫面上離裝置中心這麼近
  DEV_TIMEOUT = 10; // 走過去互動最多幾秒

const _v = new THREE.Vector3(),
  _ray = new THREE.Raycaster(),
  _ndc = new THREE.Vector2(),
  _pl = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

Object.assign(Game.prototype, {
  // 俯視而且設定是暗黑式（鏡頭與按鍵的切換：手把、觸控也照這個鏡頭）；空域、觀戰不算
  topD4Cam() {
    return !!(
      this.ctrl &&
      this.ctrl.topCtl === 'd4' &&
      !this.fp &&
      !this.chase &&
      !this.airMode &&
      !this.spectator
    );
  },
  // 暗黑式的輸入（鍵鼠才有：手把、觸控照傳統的操作）；訓練課程的示範（tutVirt）照腳本的虛擬輸入
  topD4() {
    return this.topD4Cam() && !this.padActive && !this.touchActive && !this.tutVirt;
  },
  // 暗黑式的按鍵（另存一組 keymapD4；settings.js 的按鍵分頁也列出）
  defaultKeysD4() {
    return {
      move: 'Mouse0',
      fire: 'Mouse2',
      stand: 'AltLeft',
      qb: 'ShiftLeft',
      jump: 'Space',
      backL: 'Digit1',
      backR: 'Digit2',
      kick: 'Digit3',
      ab: 'Digit4',
      kit: 'KeyQ',
      cs1: 'KeyR',
      cs2: 'KeyT',
      interact: 'KeyF',
      lock: 'Tab',
      up: 'KeyW',
      down: 'KeyS',
      left: 'KeyA',
      right: 'KeyD',
      wing: 'KeyZ',
      view: 'KeyV',
      aam: 'KeyC',
      pause: 'Escape',
      gzCenter: 'KeyG',
      gzPause: '',
      fireR: '',
      fireL: '',
      assist: '',
      look: '',
    };
  },
  // 主迴圈每格：this.keymap 指到這個場合的那一組；換組時重建武器欄（上面寫按鍵）
  keymapSync() {
    if (!this.keymapStd) return;
    const d4 = this.state === 'play' || this.state === 'pause' ? this.topD4Cam() : false;
    const km = d4 ? this.keymapD4 : this.keymapStd;
    if (this.keymap !== km) {
      this.keymap = km;
      if (this.player && this.renderWeaponHud) this.renderWeaponHud(true);
    }
    if (!d4 || !this.topD4()) {
      this.d4Act = null;
      if (this.d4 && this.d4.cmd) this.d4.cmd = null;
    }
  },
  // 不經過覆寫的按鍵狀態（暗黑式自己讀按鍵用）
  rawAct(name) {
    return (
      !!this.down[this.keymap[name]] ||
      !!this.down[this.padmap[name]] ||
      !!(this.touchmap && this.down[this.touchmap[name]])
    );
  },
  // 左鍵按下（input.js 的 mousedown／keydown 呼叫）：記下來，下一格處理（按下與放開在同一格之間也不會漏）
  d4PressEv(x, y) {
    this.d4Q = (this.d4Q || 0) + 1;
    this.d4QAt = { x, y };
  },
  d4Reset() {
    this.d4 = null;
    this.d4Act = null;
    this.d4Hov = null;
    this.d4Q = 0;
  },
  // 游標的地面點：先打在機體腳下的平面，再依那裡的地面高度修正幾次
  d4Ground(sx, sy, p, out) {
    _ndc.set((sx / innerWidth) * 2 - 1, -(sy / innerHeight) * 2 + 1);
    _ray.setFromCamera(_ndc, this.camera);
    let y = p.pos.y;
    for (let i = 0; i < 3; i++) {
      _pl.constant = -y;
      if (!_ray.ray.intersectPlane(_pl, out)) return out.set(p.pos.x, p.pos.y, p.pos.z);
      y = this.world.groundAt(out.x, out.z, p.pos.y + 2 * DS);
    }
    out.y = y;
    return out;
  },
  // 游標下的敵人（畫面上的外框四周放寬；小的目標至少 ±20 px），多台時取離游標最近的；陷阱的弱點排在後面
  d4HoverAt(p, sx, sy) {
    let best = null,
      bd = Infinity;
    for (const e of this.lockPool(p)) {
      if (!e || e.dead || e.noLock || e.isProp) continue;
      const sb = this.hudScreenBox(e);
      e._hsb = null; // 鏡頭還沒更新：不要把這一格的快取留給 HUD（lock-mark.js）
      if (!sb) continue;
      const hw = Math.max(20, (sb.x1 - sb.x0) / 2 + 8),
        hh = Math.max(20, (sb.y1 - sb.y0) / 2 + 8);
      const dx = sx - sb.cx,
        dy = sy - sb.cy;
      if (Math.abs(dx) > hw || Math.abs(dy) > hh) continue;
      if (!this.onScreen(e)) continue;
      const d = Math.hypot(dx, dy) + (e.isTrap ? 1e5 : 0);
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    return best;
  },
  // 游標下的地圖裝置（可以用的：回復站、砲台、重武器、控制台）
  d4DevAt(sx, sy) {
    let best = null,
      bd = DEV_PX;
    for (const d of this.devs || []) {
      if (!this.devUsable(d)) continue;
      const s = this.proj(_v.copy(d.pos).setY(d.pos.y + 1.5 * DS));
      if (!s.in) continue;
      const k = Math.hypot(s.x - sx, s.y - sy);
      if (k < bd) {
        bd = k;
        best = d;
      }
    }
    return best;
  },
  // 交戰的距離：近戰（手上的近戰武器打得到的距離，含突進）／遠程（理想射程，上限是攻擊距離）
  d4Reach(p, e) {
    let melee = null,
      mR = 0,
      R = 0;
    for (const s of ['rarm', 'larm']) {
      const d = p.weapons[s].def;
      if (d.type === 'melee') {
        const st = d.combo[0];
        const r = (st.dash || 0) * (e && e.staggerT > 0 ? LUNGE_K : 1) + (st.reach || 3) + 2;
        if (r > mR) {
          mR = r;
          melee = s;
        }
      } else if (d.type !== 'none' && d.type !== 'shield' && d.range > 0) {
        R = Math.max(R, d.ideal || d.range * 0.8);
      }
    }
    if (!R)
      for (const s of ['lback', 'rback']) {
        const d = p.weapons[s].def;
        if (d.type !== 'none' && d.type !== 'shield' && d.range > 0) R = Math.max(R, d.range * 0.8);
      }
    R = Math.min(R, this.lockReach(p));
    return { melee, mR, R };
  },
  // 目標還能不能留著（擊破、不能鎖定、離開畫面、攻擊距離外）
  d4Valid(p, e, keepFar) {
    if (!e || e.dead || e.noLock) return false;
    if (!this.lockPool(p).includes(e)) return false;
    if (!this.onScreen(e)) return false;
    if (!keepFar && e.pos.distanceTo(p.pos) > this.lockReach(p) * 1.05) return false;
    return true;
  },
  // 每格的輸入（單機 updatePlayer 與客機 buildLocalInput 共用）
  d4Input(p, dt) {
    const D =
      this.d4 ||
      (this.d4 = {
        cmd: null,
        pressT: 0,
        lockT: 0,
        manual: null,
        stuckT: 0,
        sideT: 0,
        side: 1,
        jumpT: 0,
        qbGap: 0,
        qbT: 0,
        mPulse: 0,
        losT: 0,
        los: true,
        mark: null,
        gp: new THREE.Vector3(),
      });
    const sx = this.mouse.x,
      sy = this.mouse.y;
    // 瞄準點：機體中段高度的平面（和傳統相同）；地面點：移動的落點
    _ndc.set((sx / innerWidth) * 2 - 1, -(sy / innerHeight) * 2 + 1);
    _ray.setFromCamera(_ndc, this.camera);
    _pl.constant = -(p.pos.y + p.model.height * 0.5);
    _ray.ray.intersectPlane(_pl, this.mouseWorld) || this.mouseWorld.set(p.pos.x, p.pos.y, p.pos.z - 10);
    this.cursorDead(p);
    const gp = this.d4Ground(sx, sy, p, D.gp);
    const hov = p.dead ? null : this.d4HoverAt(p, sx, sy);
    this.d4Hov = hov;
    const stand = this.rawAct('stand'),
      mv = this.rawAct('move'),
      fireK = this.rawAct('fire'),
      shift = this.rawAct('qb');
    // 方向派生：WASD 本身（上＝前、下＝後、左右＝側）
    const rx = (this.rawAct('right') ? 1 : 0) - (this.rawAct('left') ? 1 : 0),
      rz = (this.rawAct('down') ? 1 : 0) - (this.rawAct('up') ? 1 : 0);
    this.d4InKey = this.meleeInKey(rx, rz);
    // ---- 左鍵按下：決定這一次的指令 ----
    if (this.d4Q > 0) {
      this.d4Q = 0;
      const q = this.d4QAt || { x: sx, y: sy };
      D.pressT = 0;
      const he = this.d4HoverAt(p, q.x, q.y);
      let dv;
      if (stand) D.cmd = null;
      else if (he) {
        D.cmd = { k: 'eng', e: he, held: true };
        D.manual = null;
        D.losT = 0;
      } else if ((dv = this.d4DevAt(q.x, q.y))) D.cmd = { k: 'dev', d: dv, held: true, t: 0 };
      else {
        D.cmd = { k: 'move', pt: this.d4Ground(q.x, q.y, p, new THREE.Vector3()), held: true };
        D.mark = { pos: D.cmd.pt.clone(), t: 0 };
      }
    }
    const cmd = D.cmd;
    if (mv) D.pressT += dt;
    if (cmd && cmd.held && !mv) {
      cmd.held = false;
      if (cmd.k === 'move' && D.pressT > CLICK_T) D.cmd = null; // 按住跟著走：放開就停
    }
    if (cmd && cmd.k === 'move' && cmd.held) cmd.pt.copy(gp); // 按住：落點跟著游標
    // ---- 鎖定：交戰中的目標＞游標下的＞Tab 換的＞剛離開游標的（寬限） ----
    let lock = null;
    if (D.cmd && D.cmd.k === 'eng') {
      if (this.d4Valid(p, D.cmd.e, true)) lock = D.cmd.e;
      else D.cmd = null; // 擊破、離開畫面：交戰結束、停下
    }
    // Tab 換過的目標：游標還停在換之前的那個敵人上時以 Tab 的為準（游標移到別的敵人才改回游標下的）
    if (D.manual && hov !== D.manualHov) D.manualHov = undefined;
    const tabFirst = D.manual && D.manualHov !== undefined;
    if (!lock && tabFirst) {
      if (this.d4Valid(p, D.manual)) lock = D.manual;
      else D.manual = null;
    }
    if (!lock && hov && hov.pos.distanceTo(p.pos) <= this.lockReach(p)) {
      lock = hov;
      D.lockT = LOCK_GRACE;
      if (D.manual && D.manual !== hov) D.manual = null;
    }
    if (!lock && D.manual) {
      if (this.d4Valid(p, D.manual)) lock = D.manual;
      else D.manual = null;
    }
    if (!lock && p.lock && D.lockT > 0) {
      D.lockT -= dt;
      if (this.d4Valid(p, p.lock)) lock = p.lock;
    }
    if (lock !== p.lock) {
      p.lock = lock;
      p.lockT = 0;
    }
    // ---- 移動與攻擊 ----
    const wish = this.d4Wish || (this.d4Wish = new THREE.Vector3());
    wish.set(0, 0, 0);
    // 右鍵：近戰距離內用近戰、否則用遠程武器（同觸控的攻擊鍵）；暗黑式也指定了左右手的按鍵時直接照它
    const sm = this.d4Smart(p, fireK || (stand && mv), D); // 站定＋左鍵＝原地開火
    let fR = sm.r || this.rawAct('fireR'),
      fL = sm.l || this.rawAct('fireL'),
      interact = this.rawAct('interact');
    let tgt = null,
      arrive = ARRIVE;
    const c = D.cmd;
    if (stand) {
      // 站定：不移動（左鍵的開火在上面的 d4Smart）
    } else if (c && c.k === 'move') {
      tgt = c.pt;
      if (c.held) arrive = CUR_DEAD;
    } else if (c && c.k === 'dev') {
      c.t += dt;
      if (!this.devUsable(c.d) || c.t > DEV_TIMEOUT) D.cmd = null;
      else if (this.devIn(c.d, p)) interact = true;
      else tgt = c.d.usePos || c.d.pos;
    } else if (c && c.k === 'eng') {
      const e = c.e;
      const { melee, mR, R } = this.d4Reach(p, e);
      const dist = Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z);
      // 視線（地形、障礙物）：被擋住就繼續走過去
      D.losT -= dt;
      if (D.losT <= 0) {
        D.losT = LOS_DT;
        D.los = !this.world.losBlocked(p.center(), e.center());
      }
      const useMelee = !!melee && (!R || dist <= mR);
      const reach = useMelee ? mR : R;
      if (dist > reach || (!useMelee && !D.los)) {
        tgt = e.pos;
        arrive = 0;
      } else if (!c.held) D.cmd = null; // 點一下：走到射程內就停
      if (c.held && dist <= reach * 1.15) {
        if (useMelee) {
          // 近戰：每隔一下按一次接連段；目標失衡時一直按著（長按＝處決）
          D.mPulse += dt;
          const hold = e.staggerT > 0 && this.ctrl.exec !== 'off';
          const on = hold || D.mPulse % MELEE_PULSE < MELEE_PULSE * 0.55;
          if (melee === 'rarm') fR = fR || on;
          else fL = fL || on;
        } else {
          D.mPulse = 0;
          for (const s of ['rarm', 'larm']) {
            const t = p.weapons[s].def.type;
            if (t === 'none' || t === 'melee' || t === 'shield') continue;
            if (s === 'rarm') fR = true;
            else fL = true;
          }
        }
      }
    }
    if (tgt) {
      const dx = tgt.x - p.pos.x,
        dz = tgt.z - p.pos.z;
      const d = Math.hypot(dx, dz);
      if (d > arrive && d > 1e-3) wish.set(dx / d, 0, dz / d);
      else if (c && c.k === 'move' && !c.held) D.cmd = null;
    }
    // ---- 卡住：輪流往左右偏著走＋自動跳 ----
    if (wish.lengthSq() > 0 && !p.melee.active && !(p.qbT > 0) && !p.dead) {
      const v = Math.hypot(p.vel.x, p.vel.z);
      if (v < STUCK_V) D.stuckT += dt;
      else D.stuckT = Math.max(0, D.stuckT - dt * 2);
      if (D.stuckT > STUCK_T) {
        D.stuckT = 0;
        D.side = -D.side;
        D.sideT = SIDE_T;
        D.jumpT = JUMP_T;
      }
    } else D.stuckT = 0;
    if (D.sideT > 0) {
      D.sideT -= dt;
      if (wish.lengthSq() > 0) wish.applyAxisAngle(THREE.Object3D.DEFAULT_UP, SIDE_ANG * D.side);
    }
    if (D.jumpT > 0) D.jumpT -= dt;
    // ---- QB 模式：按住 Shift＋移動中＝連續 QB；沒在移動時按一下 Shift＝往游標 QB 一次 ----
    D.qbGap -= dt;
    D.qbT -= dt;
    const qbEdge = shift && !D.shiftPrev;
    D.shiftPrev = shift;
    if (shift && wish.lengthSq() > 0 && D.qbGap <= 0 && !(p.qbT > 0)) {
      D.qbT = QB_PULSE;
      D.qbGap = QB_GAP;
      D.qbW = null;
    } else if (qbEdge && wish.lengthSq() === 0 && !(p.qbT > 0)) {
      _v.set(gp.x - p.pos.x, 0, gp.z - p.pos.z);
      if (_v.lengthSq() < 1e-4) _v.set(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      D.qbW = _v.normalize().clone();
      D.qbT = QB_PULSE;
      D.qbGap = QB_GAP;
    }
    if (D.qbW) {
      if (D.qbT > 0) wish.copy(D.qbW);
      else D.qbW = null;
    }
    // 面向：開火、交戰、站定、有目標時上半身面向目標／游標；只是移動時整台面向移動方向
    this.d4Face = !!(fR || fL || stand || p.lock || this.rawAct('backL') || this.rawAct('backR'));
    this.d4Act = {
      up: false,
      down: false,
      left: false,
      right: false,
      fireR: fR,
      fireL: fL,
      qb: D.qbT > 0,
      jump: this.rawAct('jump') || (D.jumpT > 0 ? 2 : false),
      interact,
    };
    if (D.mark) {
      D.mark.t += dt;
      if (D.mark.t > 0.6) D.mark = null;
    }
  },
  // 右鍵（雙手武器）：鎖定的目標在近戰距離內（含失衡時的突進距離）、盾擊、近戰中＝那隻近戰的手；
  // 否則遠程的手（沒有遠程武器時近戰的手）。同一次按住期間近戰的手一直按著（長按＝處決）
  d4Smart(p, held, D) {
    const out = { r: false, l: false };
    const lock = p.lock && !p.lock.dead ? p.lock : null;
    const dist = lock ? lock.pos.distanceTo(p.pos) : 1e9;
    let ms = null;
    for (const s of ['rarm', 'larm']) {
      const def = p.weapons[s].def;
      if (def.type !== 'melee' || (def.id === 'w_fist' && this.tutRanged && this.tutRanged())) continue;
      const st = def.combo[0];
      const rng = (st.dash || 0) * (lock && lock.staggerT > 0 ? LUNGE_K : 1) + (st.reach || 3) + 2;
      // 突擊推進中有鎖定＝衝刺斬（遠處也是近戰）
      const dash = p.abT > 0 && lock && def.dashMove !== undefined;
      if (dist <= rng || dash || (p.shield && p.shieldHitT > 0) || (p.melee.active && p.melee.slot === s)) {
        ms = s;
        break;
      }
    }
    if (held && !D.fPrev) D.fHold = ms;
    if (!held) D.fHold = null;
    D.fPrev = held;
    if (!held) return out;
    const key = (s) => (s === 'rarm' ? 'r' : 'l');
    if (ms) {
      if (D.fHold === ms) out[key(ms)] = true;
      return out;
    }
    let any = false;
    for (const s of ['rarm', 'larm']) {
      const t = p.weapons[s].def.type;
      if (t === 'none' || t === 'melee' || t === 'shield') continue;
      out[key(s)] = any = true;
    }
    if (!any) for (const s of ['rarm', 'larm']) if (p.weapons[s].def.type === 'melee') out[key(s)] = true;
    return out;
  },
  // 暗黑式的左右手要分開按嗎（沒有另外指定左右手的按鍵時，右鍵一次只用一種：左右手交替、近戰接射擊做不到）
  d4OneFire() {
    const K = this.keymapD4 || {};
    return !(K.fireR && K.fireL);
  },
  // Tab：畫面內的目標由近到遠換（player.js 的 lockCands 在暗黑式只列畫面內）
  d4Cycle(p) {
    const D = this.d4;
    if (!D) return;
    D.manual = p.lock;
    D.manualHov = this.d4Hov; // 游標還在這個敵人上時以 Tab 的為準
    if (D.cmd && D.cmd.k === 'eng') D.cmd = null;
  },
  // ---------- 畫面 ----------
  // 游標的小圈（指著敵人時紅色）、地上的落點標記、交戰目標的框角、懸停目標的資訊條
  drawD4Hud(c, W, H, p) {
    const D = this.d4;
    const hov = this.d4Hov;
    const mx = this.mouse.x,
      my = this.mouse.y;
    // 落點標記：地上的圓圈往內縮
    if (D && D.mark) {
      const k = D.mark.t / 0.6;
      const r = (2.4 - 1.6 * k) * DS;
      c.save();
      c.strokeStyle = `rgba(120,220,255,${(1 - k) * 0.9})`;
      c.lineWidth = 2;
      c.beginPath();
      for (let i = 0; i <= 24; i++) {
        const a = (i / 24) * Math.PI * 2;
        const s = this.proj(
          _v.set(D.mark.pos.x + Math.cos(a) * r, D.mark.pos.y + 0.2, D.mark.pos.z + Math.sin(a) * r),
        );
        if (i) c.lineTo(s.x, s.y);
        else c.moveTo(s.x, s.y);
      }
      c.stroke();
      c.restore();
    }
    // 游標
    c.save();
    c.strokeStyle = hov ? 'rgba(255,70,60,.95)' : 'rgba(255,255,255,.8)';
    c.lineWidth = hov ? 2 : 1.5;
    c.beginPath();
    c.arc(mx, my, hov ? 9 : 7, 0, Math.PI * 2);
    c.stroke();
    c.fillStyle = c.strokeStyle;
    c.beginPath();
    c.arc(mx, my, 1.6, 0, Math.PI * 2);
    c.fill();
    c.restore();
    // 懸停目標的資訊條（畫面上方）：名字、AP、BAL
    const e = hov || (D && D.cmd && D.cmd.k === 'eng' ? D.cmd.e : null);
    if (e && !e.dead) {
      const w = Math.min(360, W * 0.34),
        x = W / 2 - w / 2;
      let y = 64;
      const bb = document.getElementById('bossBar');
      if (bb && bb.offsetParent) y = Math.max(y, bb.getBoundingClientRect().bottom + 22);
      // 開場的過關條件卡片（goals.js）還在時排到它下面
      const gc = document.getElementById('goalCard');
      if (gc && gc.classList.contains('on')) y = Math.max(y, gc.getBoundingClientRect().bottom + 26);
      c.save();
      c.textAlign = 'center';
      c.font = 'bold 15px Rubik, Noto Sans TC';
      c.fillStyle = 'rgba(0,0,0,.6)';
      c.fillRect(x - 6, y - 20, w + 12, 40);
      c.fillStyle = '#ff6a5a';
      c.fillText(e.name || '', W / 2, y - 4);
      const hp = clamp(e.hp / Math.max(1, e.maxHp), 0, 1);
      c.fillStyle = 'rgba(255,255,255,.15)';
      c.fillRect(x, y + 2, w, 7);
      c.fillStyle = '#e8463a';
      c.fillRect(x, y + 2, w * hp, 7);
      if (e.acsMax > 0) {
        const b = clamp(e.acs / e.acsMax, 0, 1);
        c.fillStyle = 'rgba(255,255,255,.12)';
        c.fillRect(x, y + 11, w, 3);
        c.fillStyle = e.staggerT > 0 ? '#ffd23a' : '#ffb020';
        c.fillRect(x, y + 11, w * b, 3);
      }
      c.restore();
    }
  },
});
