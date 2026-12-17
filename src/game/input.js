// Game：鍵盤／滑鼠、手把、觸控虛擬搖桿與震動
import { SFX } from '../audio/audio.js';
import { clamp } from '../core/math.js';
import { LUNGE_K, meleeKeyDir } from '../data/melee.js';
import { MEM_N } from '../data/story.js';
import { StyleStore } from '../render/style/store.js';
import { Game } from './game.js';

const SWIPE_PX = 26; // 攻擊鍵上滑動多遠算方向派生（px）
const SWIPE_N = 4; // 滑動當成幾格的方向鍵（只給方向派生，不移動）

const RS_HOLD = 0.8; // 右搖桿放開後多久目標輔助才恢復（秒）

const LS_TAP = 250; // 手把：目標輔助與環視同一顆時，按住多久算環視（毫秒；look.js）
Object.assign(Game.prototype, {
  // ---------- 自訂按鍵 ----------
  defaultKeys() {
    return {
      up: 'KeyW',
      down: 'KeyS',
      left: 'KeyA',
      right: 'KeyD',
      qb: 'ShiftLeft',
      jump: 'Space',
      ab: 'KeyF',
      // 左鍵＝左手、右鍵＝右手（2026-12-10 使用者回報左右相反；和手把的 LT／RT 一致。以前是左鍵＝右手）
      fireR: 'Mouse2',
      fireL: 'Mouse0',
      backL: 'KeyQ',
      backR: 'KeyE',
      lock: 'Tab',
      assist: 'Mouse1',
      kit: 'KeyR',
      cs1: 'Digit1',
      cs2: 'Digit2',
      aam: 'KeyC',
      interact: 'KeyX',
      wing: 'KeyZ', // 僚機的指令（game/wing.js）
      view: 'KeyV', // 切換視角（以前寫死 V，2026-11-16 加進按鍵設定）
      look: 'AltLeft', // 環視（第一人稱與追尾，按住；game/look.js）
      kick: 'KeyB', // 踢擊（docs/mech-flair-design.md 第 2a 期）
      pause: 'Escape',
      gzCenter: 'KeyG',
      gzPause: '',
    };
  },
  loadKeys() {
    try {
      const k = JSON.parse(localStorage.getItem('mech_cordon_keys') || 'null');
      const o = JSON.parse(localStorage.getItem('mech_cordon_ctrl') || 'null');
      this.keymap = Object.assign(this.defaultKeys(), k || {});
      // 暗黑式（俯視的點擊移動）的按鍵另存一組（top-d4.js 的 keymapSync 依場合把 this.keymap 指過去）
      const k4 = JSON.parse(localStorage.getItem('mech_cordon_keys_d4') || 'null');
      this.keymapD4 = Object.assign(this.defaultKeysD4(), k4 || {});
      this.ctrl = Object.assign(
        {
          aim: 'mouse',
          moveRel: 'screen',
          modelSrc: 'proc', // 模型的來源：proc 預設程式模型／set 伺服器模型組（local-lib.js 的 procOnly）
          topCtl: 'classic', // 俯視的操作：classic 傳統（預設）／aim 面向游標（top-aim.js）
          topSnap: true, // 游標吸附
          holdFire: true,
          rumble: true,
          touch: 'auto',
          autoFire: false,
          view: 'tps',
          sens: 1,
          pace: 0.75,
        },
        o || {},
      );
      // 遊戲節奏改成四段（2026-11-05：慢 65／標準 75／快 85／超快 100%）：舊的預設 85% 換成新的預設、舊的慢 70% 換成 65%
      if (!this.ctrl.paceV) {
        if (this.ctrl.pace === 0.85) this.ctrl.pace = 0.75;
        else if (this.ctrl.pace === 0.7) this.ctrl.pace = 0.65;
        this.ctrl.paceV = 2;
      }
      // 滑鼠左右鍵對調（2026-12-10）：存下來的還是舊的預設（左鍵＝右手、右鍵＝左手）時跟著換；自己改過的不動
      if (!this.ctrl.mouseV) {
        if (k && k.fireR === 'Mouse0' && k.fireL === 'Mouse2') {
          this.keymap.fireR = 'Mouse2';
          this.keymap.fireL = 'Mouse0';
        }
        this.ctrl.mouseV = 1;
      }
      // 俯視的操作的預設改回傳統（2026-11-06：面向游標當過幾小時的預設，存下來的 aim 不是使用者自己選的）
      if (!this.ctrl.topV) {
        this.ctrl.topCtl = 'classic';
        this.ctrl.topV = 1;
      }
      const pm = JSON.parse(localStorage.getItem('mech_cordon_pad') || 'null');
      this.padmap = Object.assign(this.defaultPad(), pm || {});
      this.keymapStd = this.keymap;
      SFX.setVol(this.ctrl.vol); // 音量（設定的「聲音」）
    } catch (e) {
      this.keymap = this.keymapStd = this.defaultKeys();
      this.keymapD4 = this.defaultKeysD4();
      this.padmap = this.defaultPad();
      this.ctrl = { aim: 'mouse', moveRel: 'screen', holdFire: true, rumble: true, touch: 'auto' };
    }
  },
  // 介面動畫（docs/zzz-ui-design.md）：body[data-uifx]＝full／simple／off，CSS 與轉場依它決定
  applyUiFx() {
    const v = ['simple', 'off'].includes(this.ctrl.uiFx) ? this.ctrl.uiFx : 'full';
    document.body.dataset.uifx = v;
  },
  uiFx() {
    return document.body.dataset.uifx || 'full';
  },
  // HUD 的顯示模式、底色、透明度（docs/zzz-ui-design.md 的「HUD 精簡」）：ctrl.hudMode＝slim 精簡（預設）／body 機體周邊／full 完整 → body[data-hud]＝slim／full，
  // body[data-hudbg]＝half 半透明（預設）／solid 實心／none 無，--hudOp＝面板的不透明度；CSS 依它們排版
  hudMode() {
    return ['full', 'body'].includes(this.ctrl.hudMode) ? this.ctrl.hudMode : 'slim';
  },
  applyHud() {
    const b = document.body;
    // body 機體周邊：版面照精簡的，俯視時另外加 body[data-hudbody]（hud.js 每 16 格更新；game/hud-body.js）
    b.dataset.hud = this.hudMode() === 'full' ? 'full' : 'slim';
    if (this.hudMode() !== 'body') b.removeAttribute('data-hudbody');
    b.dataset.hudbg = ['solid', 'none'].includes(this.ctrl.hudBg) ? this.ctrl.hudBg : 'half';
    const op = +this.ctrl.hudOp;
    b.style.setProperty('--hudOp', op === 0.75 || op === 0.5 ? String(op) : '1');
    const w = document.getElementById('weapons');
    if (w) w.innerHTML = ''; // 武器欄照新的模式重建（renderWeaponHud）
  },
  saveKeys() {
    try {
      localStorage.setItem('mech_cordon_keys', JSON.stringify(this.keymapStd || this.keymap));
      if (this.keymapD4) localStorage.setItem('mech_cordon_keys_d4', JSON.stringify(this.keymapD4));
      localStorage.setItem('mech_cordon_ctrl', JSON.stringify(this.ctrl));
      localStorage.setItem('mech_cordon_pad', JSON.stringify(this.padmap));
    } catch (e) {}
  },
  act(name) {
    if (this.tutVirt) return !!this.tutVirt[name]; // 近戰訓練的示範：照腳本的虛擬輸入（game/tutorial.js）
    const o = this.d4Act; // 暗黑式的覆寫（top-d4.js：移動鍵不移動、左鍵的交戰開火、QB 模式、自動跳）
    if (o && name in o) return o[name];
    return (
      !!this.down[this.keymap[name]] ||
      !!this.down[this.padmap[name]] ||
      !!(this.touchmap && this.down[this.touchmap[name]]) ||
      (name === 'fireR' && !!this.down['Touch_meleeR']) ||
      (name === 'fireL' && !!this.down['Touch_meleeL'])
    );
  },
  // ---------- Xbox 360 / 標準手把（Gamepad API） ----------
  defaultPad() {
    return {
      qb: 'Pad1',
      jump: 'Pad0',
      ab: 'Pad3',
      fireR: 'Pad7',
      fireL: 'Pad6',
      backR: 'Pad5',
      backL: 'Pad4',
      lock: 'Pad11',
      assist: 'Pad10',
      kit: 'Pad2',
      cs1: 'Pad12',
      cs2: 'Pad13',
      aam: 'Pad8',
      interact: 'Pad15',
      wing: 'Pad14', // 十字鍵左：僚機的指令（多人時是信號，沒有僚機）
      view: 'Pad8', // Back：切換視角（空域只有追尾視角，那裡 Back 是空戰導彈；VIEW_SHARE）
      kick: 'Pad1+Pad0', // B＋A 同時按：踢擊（手把的鍵都用掉了，2026-12-12 使用者選的；padChord）
      look: 'Pad10', // LS 按住：環視（第一人稱與追尾；追尾時 LS 按一下仍是目標輔助，按住超過 0.25 秒才是環視）
      pause: 'Pad9',
      gzCenter: '',
      gzPause: '',
    };
  },
  padLabel(code) {
    const n = {
      Pad0: 'A',
      Pad1: 'B',
      Pad2: 'X',
      Pad3: 'Y',
      Pad4: 'LB',
      Pad5: 'RB',
      Pad6: 'LT',
      Pad7: 'RT',
      Pad8: 'Back',
      Pad9: 'Start',
      Pad10: 'LS 按下',
      Pad11: 'RS 按下',
      Pad12: '十字鍵上',
      Pad13: '十字鍵下',
      Pad14: '十字鍵左',
      Pad15: '十字鍵右',
    };
    if (code && code.includes('+'))
      return code
        .split('+')
        .map((c) => n[c] || c)
        .join('＋');
    return n[code] || code || '—';
  },
  // 踢擊鍵按下的那一格（鍵盤、觸控、手把的單鍵或同時按）
  kickEdge() {
    const held = this.act('kick') || !!this.padKick;
    const e = held && !this._kickPrev;
    this._kickPrev = held;
    return e;
  },
  // ---------- 震動回饋（Chrome/Edge: vibrationActuator；Firefox: hapticActuators） ----------
  rumble(strong, weak, ms) {
    if (!this.ctrl.rumble) return;
    if (this.touchActive || (this.touchAvailable() && !this.padConnected)) {
      const s = Math.max(strong, weak * 0.6);
      if (s > 0.12) this.vibrate(Math.round(clamp(ms * s, 15, 400)));
      if (!this.padConnected) return;
    }
    if (!this.padConnected) return;
    const gps = navigator.getGamepads ? navigator.getGamepads() : null;
    if (!gps) return;
    let gp = null;
    for (const g of gps) {
      if (g && g.connected) {
        gp = g;
        break;
      }
    }
    if (!gp) return;
    const now = performance.now();
    if (this.rumbleUntil > now && this.rumbleStrong > strong + 0.15) return; // 正在播放更強的回饋就不打斷
    this.rumbleUntil = now + ms;
    this.rumbleStrong = strong;
    const s = clamp(strong, 0, 1),
      w = clamp(weak, 0, 1);
    try {
      if (gp.vibrationActuator && gp.vibrationActuator.playEffect) {
        gp.vibrationActuator.playEffect('dual-rumble', {
          startDelay: 0,
          duration: ms,
          strongMagnitude: s,
          weakMagnitude: w,
        });
      } else if (gp.hapticActuators && gp.hapticActuators[0] && gp.hapticActuators[0].pulse) {
        gp.hapticActuators[0].pulse(Math.max(s, w), ms);
      }
    } catch (e) {}
  },
  // 依距離衰減的爆炸震動
  rumbleAt(pos, strong, weak, ms, radius = 30) {
    if (!this.player) return;
    const d = this.player.center().distanceTo(pos);
    if (d > radius) return;
    const k = 1 - d / radius;
    this.rumble(strong * k, weak * k, ms);
  },
  // ---------- 觸控虛擬手把 ----------
  touchAvailable() {
    return 'ontouchstart' in window || (navigator.maxTouchPoints || 0) > 0;
  },
  vpadWanted() {
    const m = this.ctrl.touch || 'auto';
    return m === 'on' || (m === 'auto' && this.touchAvailable() && !this.padConnected);
  },
  setupTouch() {
    const vp = document.getElementById('vpad');
    this.vpadEl = vp;
    this.touchMove = new THREE.Vector3();
    this.touchAim = new THREE.Vector3();
    const stick = (el, vec) => {
      let id = null;
      const knob = el.querySelector('.knob');
      const R = 55;
      const upd = (t) => {
        const r = el.getBoundingClientRect();
        const dx = t.clientX - (r.left + r.width / 2),
          dy = t.clientY - (r.top + r.height / 2);
        const L = Math.hypot(dx, dy) || 1;
        const k = Math.min(1, L / R);
        const nx = (dx / L) * k,
          ny = (dy / L) * k;
        vec.set(Math.abs(nx) < 0.12 ? 0 : nx, 0, Math.abs(ny) < 0.12 ? 0 : ny);
        knob.style.transform = `translate(${nx * R}px,${ny * R}px)`;
      };
      el.addEventListener(
        'touchstart',
        (e) => {
          e.preventDefault();
          SFX.init();
          this.touchActive = true;
          const t = e.changedTouches[0];
          id = t.identifier;
          upd(t);
        },
        { passive: false },
      );
      el.addEventListener(
        'touchmove',
        (e) => {
          e.preventDefault();
          for (const t of e.changedTouches) if (t.identifier === id) upd(t);
        },
        { passive: false },
      );
      const end = (e) => {
        for (const t of e.changedTouches)
          if (t.identifier === id) {
            id = null;
            vec.set(0, 0, 0);
            knob.style.transform = '';
          }
      };
      el.addEventListener('touchend', end);
      el.addEventListener('touchcancel', end);
    };
    stick(document.getElementById('vsL'), this.touchMove);
    this.setupRStick();
    const one = ['lock', 'kit', 'cs1', 'cs2', 'pause', 'view', 'look'];
    for (const b of vp.querySelectorAll('.vbtn')) {
      const a = b.dataset.a;
      const code = 'Touch_' + a;
      if (a === 'qbab') {
        let t0 = 0;
        b.addEventListener(
          'touchstart',
          (e) => {
            e.preventDefault();
            SFX.init();
            this.touchActive = true;
            b.classList.add('act');
            t0 = performance.now();
            this.down['Touch_qbHold'] = true;
            this.vibrate(8);
          },
          { passive: false },
        );
        const rel = (e) => {
          e.preventDefault();
          b.classList.remove('act');
          this.down['Touch_qbHold'] = false;
          this.down['Touch_ab'] = false;
          if (performance.now() - t0 < 400) {
            this.qbPulse = 2;
          }
        };
        b.addEventListener('touchend', rel);
        b.addEventListener('touchcancel', rel);
        continue;
      }
      const press = (e) => {
        e.preventDefault();
        SFX.init();
        this.touchActive = true;
        b.classList.add('act');
        if (one.includes(a)) {
          if (a === 'pause') {
            if (this.state === 'play') {
              this.state = 'pause';
              this.showScreen('pause');
            } else if (this.state === 'pause') this.resume();
          } else if (this.state === 'play') {
            if (a === 'lock') this.cycleLock();
            if (a === 'view') this.cycleView();
            if (a === 'look') this.lookLatchToggle(); // 環視：點一下開始、再點一下彈回（look.js）
            if (a === 'kit') this.useKit();
            if (a === 'cs1') this.useConsumable('c1');
            if (a === 'cs2') this.useConsumable('c2');
          }
          this.vibrate(15);
        } else {
          this.down[code] = true;
          this.vibrate(8);
        }
      };
      const rel = (e) => {
        e.preventDefault();
        b.classList.remove('act');
        this.down[code] = false;
      };
      b.addEventListener('touchstart', press, { passive: false });
      b.addEventListener('touchend', rel);
      b.addEventListener('touchcancel', rel);
      // 空域：按住射擊鍵往外滑＝轉向（射擊兼搖桿，一隻拇指同時射擊與轉向）
      if (a === 'attack') {
        let fid = null,
          fx = 0,
          fy = 0;
        b.addEventListener('touchstart', (e) => {
          const t = e.changedTouches[0];
          fid = t.identifier;
          fx = t.clientX;
          fy = t.clientY;
        });
        b.addEventListener('touchmove', (e) => {
          if (!this.airMode) return;
          for (const t of e.changedTouches)
            if (t.identifier === fid) this.rsSet(this.touchAimF, t.clientX - fx, t.clientY - fy, 55);
        });
        const fe = (e) => {
          for (const t of e.changedTouches)
            if (t.identifier === fid) {
              fid = null;
              if (this.touchAimF.lengthSq() > 0) this.rsHoldT = RS_HOLD;
              this.touchAimF.set(0, 0, 0);
            }
        };
        b.addEventListener('touchend', fe);
        b.addEventListener('touchcancel', fe);
      }
      // 攻擊鍵上滑一下＝方向派生（上＝前、下＝後、左右＝側；docs/melee-combo-design.md 的起手方向）
      if (a === 'attack') {
        let sx = 0,
          sy = 0,
          sid = null,
          done = false;
        b.addEventListener('touchstart', (e) => {
          const t = e.changedTouches[0];
          sid = t.identifier;
          sx = t.clientX;
          sy = t.clientY;
          done = false;
        });
        b.addEventListener(
          'touchmove',
          (e) => {
            e.preventDefault();
            for (const t of e.changedTouches) {
              if (t.identifier !== sid || done || this.airMode) continue; // 空域的射擊鍵是搖桿
              const dx = t.clientX - sx,
                dy = t.clientY - sy;
              if (Math.hypot(dx, dy) < SWIPE_PX) continue;
              done = true;
              if (Math.abs(dy) >= Math.abs(dx)) this.touchSwipe(dy < 0 ? 'f' : 'b', 0);
              else this.touchSwipe('s', dx > 0 ? 1 : -1);
            }
          },
          { passive: false },
        );
      }
    }
    this.touchmap = {
      qb: 'Touch_qb',
      jump: 'Touch_jump',
      ab: 'Touch_ab',
      fireR: 'Touch_fireR',
      fireL: 'Touch_fireL',
      backR: 'Touch_backR',
      backL: 'Touch_backL',
      aam: 'Touch_aam',
      interact: 'Touch_use',
      kick: 'Touch_kick',
    };
    const tapLock = (e) => {
      if (!this.vpadWanted() || this.state !== 'play') return;
      const t = e.changedTouches[0];
      if (!t) return;
      const el = document.elementFromPoint(t.clientX, t.clientY);
      if (el && el.closest && el.closest('#vpad')) return;
      this.touchActive = true;
      this.tryClickLock(t.clientX, t.clientY, 60);
    };
    document.getElementById('gl').addEventListener('touchstart', tapLock, { passive: true });
    document.getElementById('hud').addEventListener('touchstart', tapLock, { passive: true });
  },
  // 右搖桿（浮動）：追尾、第一人稱、空域時右下角的區域（body.rstick），按下的地方就是中心；
  // 推的方向與幅度＝鏡頭的轉向速度（camAimInput，和手把的右搖桿相同）。短而快地推到左右邊＝換鎖定目標（甩動）。
  // 地面的追尾視角（body.rsfire）：搖桿兼攻擊鍵——按住＝攻擊（Touch_attack，applySmartAttack 照樣切射擊／斬擊）；
  // 按下時是斬擊的話，這一次按住不轉鏡頭，滑一下＝方向派生（和攻擊鍵上的滑動相同）
  setupRStick() {
    const zone = document.getElementById('vsRZone'),
      rs = document.getElementById('vsR'),
      knob = rs.querySelector('.knob');
    this.touchAimF = new THREE.Vector3(); // 空域：射擊鍵兼搖桿
    this.rsHoldT = 0;
    let id = null,
      cx = 0,
      cy = 0,
      t0 = 0,
      mx = 0,
      fire = false, // 這一次按住兼攻擊
      sw = 0; // 0＝轉鏡頭、1＝斬擊的滑動、2＝已經滑過
    const R = () => rs.offsetWidth * 0.42 || 50;
    zone.addEventListener(
      'touchstart',
      (e) => {
        e.preventDefault();
        SFX.init();
        this.touchActive = true;
        if (id !== null) return;
        const t = e.changedTouches[0];
        id = t.identifier;
        // 固定的搖桿（2026-10-31 使用者定案）：中心＝搖桿的中心，按下的位置就已經是推的方向
        const rr = rs.getBoundingClientRect();
        cx = rr.left + rr.width / 2;
        cy = rr.top + rr.height / 2;
        t0 = performance.now();
        mx = 0;
        rs.classList.add('act');
        fire = document.body.classList.contains('rsfire') && !this.lookLatch; // 環視中右搖桿只轉頭
        sw = fire && this.smartMode === 'melee' ? 1 : 0;
        if (fire) {
          this.down['Touch_attack'] = true;
          this.vibrate(8);
        }
        if (sw) {
          cx = t.clientX; // 滑動從按下的地方算
          cy = t.clientY;
          return;
        }
        this.rsSet(this.touchAim, t.clientX - cx, t.clientY - cy, R());
        this.rsAct = true;
      },
      { passive: false },
    );
    zone.addEventListener(
      'touchmove',
      (e) => {
        e.preventDefault();
        for (const t of e.changedTouches)
          if (t.identifier === id) {
            const r = R();
            if (sw) {
              const dx = t.clientX - cx,
                dy = t.clientY - cy;
              if (sw === 1 && Math.hypot(dx, dy) >= SWIPE_PX) {
                sw = 2;
                if (Math.abs(dy) >= Math.abs(dx)) this.touchSwipe(dy < 0 ? 'f' : 'b', 0);
                else this.touchSwipe('s', dx > 0 ? 1 : -1);
              }
              const k = Math.min(1, Math.hypot(dx, dy) / r),
                a = Math.atan2(dy, dx);
              knob.style.transform = `translate(${Math.cos(a) * k * r}px,${Math.sin(a) * k * r}px)`;
              continue;
            }
            this.rsSet(this.touchAim, t.clientX - cx, t.clientY - cy, r);
            if (Math.abs(this.touchAim.x) > Math.abs(mx)) mx = this.touchAim.x;
            const k = Math.min(1, Math.hypot(t.clientX - cx, t.clientY - cy) / r);
            const a = Math.atan2(t.clientY - cy, t.clientX - cx);
            knob.style.transform = `translate(${Math.cos(a) * k * r}px,${Math.sin(a) * k * r}px)`;
          }
      },
      { passive: false },
    );
    const end = (e) => {
      for (const t of e.changedTouches)
        if (t.identifier === id) {
          id = null;
          if (fire) this.down['Touch_attack'] = false;
          fire = false;
          const swiped = sw;
          sw = 0;
          this.rsAct = false;
          if (!swiped) this.rsHoldT = RS_HOLD;
          this.touchAim.set(0, 0, 0);
          knob.style.transform = '';
          rs.classList.remove('act');
          // 甩動換目標：0.3 秒內推到左右邊就放開（有鎖定目標時；空域裡推到底是急轉，不換目標）
          const p = this.player;
          if (
            !swiped &&
            performance.now() - t0 < 300 &&
            Math.abs(mx) > 0.85 &&
            p &&
            p.lock &&
            !p.lock.dead &&
            this.chase &&
            !this.airMode
          )
            this.chaseFlick(Math.sign(mx));
        }
    };
    zone.addEventListener('touchend', end);
    zone.addEventListener('touchcancel', end);
  },
  // 觸控搖桿的位移 → 向量（x＝右、z＝下，長度 0～1，中心的死區 0.1）
  rsSet(v, dx, dy, r) {
    const L = Math.hypot(dx, dy) || 1,
      k = Math.min(1, L / r);
    if (k < 0.1) return v.set(0, 0, 0);
    return v.set((dx / L) * k, 0, (dy / L) * k);
  },
  // 觸控的右搖桿（或空域的射擊鍵）正在轉向：放開後 RS_HOLD 秒內也算（目標輔助讓出優先權；遊戲時間，camAimInput 倒數）
  touchSteering() {
    return !!(this.rsAct || (this.touchAimF && this.touchAimF.lengthSq() > 0) || this.rsHoldT > 0);
  },
  // 觸控的轉向輸入：右搖桿優先，再來空域的射擊鍵
  touchAimVec() {
    if (this.rsAct && this.touchAim.lengthSq() > 0) return this.touchAim;
    if (this.touchAimF && this.touchAimF.lengthSq() > 0) return this.touchAimF;
    return null;
  },
  // 智慧攻擊鍵：射擊 ↔ 近戰 自動切換；肩部鍵＝雙背齊射；QB 長按＝突擊；自動攻擊
  // 攻擊鍵上的滑動 → SWIPE_N 格的方向鍵（swipePulse；只給方向派生，機體不移動）
  touchSwipe(k, side) {
    if (!this.player || this.player.dead) return;
    this.swipePulse = { k, side, n: SWIPE_N };
  },
  // 方向派生的方向（data/melee.js 的 meleeKeyDir）：這一格的移動輸入在換成世界方向之前（輸入軸 x＝右、z＝下）；
  // 觸控滑動的那幾格換成滑動的方向（sw：按下攻擊之後才滑完，MechEntity.meleeSwipeDir 改成派生）
  meleeInKey(x, z) {
    const S = this.swipePulse;
    if (S && S.n > 0) {
      S.n--;
      return { k: S.k, side: S.k === 's' ? S.side : 0, sw: true };
    }
    return meleeKeyDir(x, z);
  },
  applySmartAttack(p, dt) {
    const d = this.down;
    if (!this.vpadWanted() && !this.padActive) return;
    const lock = p.lock && !p.lock.dead ? p.lock : null;
    const dist = lock ? lock.pos.distanceTo(p.pos) : 1e9;
    let meleeSlot = null;
    for (const s of ['rarm', 'larm']) {
      const w = p.weapons[s];
      // 遠程訓練：空的手（拳擊）不要把攻擊鍵切成近戰（失衡的目標會被衝上去處決）
      if (w.def.type === 'melee' && !(w.def.id === 'w_fist' && this.tutRanged())) {
        const st = w.def.combo[0];
        // 失衡中的目標：突進追擊的距離（射擊 → 近戰的連接，data/melee.js 的 LUNGE_K）
        const rng = (st.dash || 0) * (lock && lock.staggerT > 0 ? LUNGE_K : 1) + (st.reach || 3) + 2;
        // 脈衝盾剛擋下攻擊（shieldHitT）：盾擊只能用近戰鍵，遠處也改成近戰（docs/melee-combo-design.md 第 4 期）
        const bash = p.shield && p.shieldHitT > 0;
        if (dist <= rng || bash || (p.melee.active && p.melee.slot === s)) {
          meleeSlot = s;
          break;
        }
      }
    }
    const held = !!d['Touch_attack'];
    const auto = !!this.ctrl.autoFire;
    const ranged = ['rarm', 'larm'].filter((s) => {
      const t = p.weapons[s].def.type;
      return t !== 'none' && t !== 'melee';
    });
    // 追尾、第一人稱、空域：目標要在鎖定框內（不會對著背後的目標一直開火）
    const inRange =
      lock &&
      ranged.some((s) => dist <= p.weapons[s].def.range + 4) &&
      (!(this.camAim() || this.topAim()) || this.inLockBox(p, lock));
    d['Touch_fireR'] = d['Touch_fireL'] = false;
    d['Touch_meleeR'] = d['Touch_meleeL'] = false;
    if (meleeSlot) {
      // 按下的那一格開始近戰；同一次按住期間一直按著（長按＝處決，docs/melee-combo-design.md）
      if (held && !this._atkPrev) this._meleeHold = meleeSlot;
      if (!held) this._meleeHold = null;
      if (held && this._meleeHold === meleeSlot)
        d[meleeSlot === 'rarm' ? 'Touch_meleeR' : 'Touch_meleeL'] = true;
    } else if (held || (auto && inRange)) {
      for (const s of ranged) d[s === 'rarm' ? 'Touch_fireR' : 'Touch_fireL'] = true;
    }
    this._atkPrev = held;
    this.smartMode = meleeSlot ? 'melee' : 'fire';
    this.meleeSlotNow = meleeSlot;
    d['Touch_backR'] = d['Touch_backL'] = !!d['Touch_shoulder'];
    if (d['Touch_qbHold']) {
      this.qbHoldT = (this.qbHoldT || 0) + dt;
      if (this.qbHoldT >= 0.4) d['Touch_ab'] = true;
    } else this.qbHoldT = 0;
    d['Touch_qb'] = false;
    if (this.qbPulse > 0) {
      this.qbPulse--;
      d['Touch_qb'] = true;
    }
    const btn = document.getElementById('vbAttack');
    if (btn) {
      const txt = meleeSlot ? '斬擊' : auto ? '近戰' : '射擊';
      if (btn.firstChild.nodeValue !== txt) {
        btn.firstChild.nodeValue = txt;
      }
      btn.classList.toggle('melee', !!meleeSlot);
      btn.classList.toggle('dim', auto && !meleeSlot);
      // 右搖桿兼攻擊鍵（追尾視角）：鈕上的字與顏色跟著攻擊鍵
      const lb = document.getElementById('vsRLbl');
      if (lb && lb.textContent !== txt) lb.textContent = txt;
      const rs = document.getElementById('vsR');
      if (rs) rs.classList.toggle('melee', !!meleeSlot);
    }
    const sb = document.getElementById('vbShoulder');
    if (sb)
      sb.style.display =
        p.weapons.rback.def.type === 'none' && p.weapons.lback.def.type === 'none' ? 'none' : '';
  },
  vibrate(ms) {
    if (!this.ctrl.rumble || !navigator.vibrate) return;
    if (!this.touchActive && !this.touchAvailable()) return;
    try {
      const ok = navigator.vibrate([Math.max(10, Math.round(ms))]);
      this.lastVib = ok;
    } catch (e) {}
  },
  updateVpad() {
    // 渲染風格實驗室的觀看模式不操作機體：不顯示虛擬按鈕
    const on =
      this.vpadWanted() &&
      this.state === 'play' &&
      !(this.lab && this.lab.mode === 'watch') &&
      !(this.mapv && !this.mapv.game);
    document.body.classList.toggle('touchDev', this.touchAvailable());
    if (this.vpadEl) this.vpadEl.classList.toggle('on', on);
    document.body.classList.toggle('vpad', on);
    // 右搖桿（setupRStick）：追尾、第一人稱轉鏡頭，俯視的面向游標＝游標的方向（top-aim.js）
    document.body.classList.toggle('rstick', on && (this.camAim() || this.topAim()) && !this.spectator);
    // 地面的追尾視角：右搖桿兼攻擊鍵（第一人稱、空域照舊有射擊鍵）
    document.body.classList.toggle('rsfire', on && this.chase && !this.airMode && !this.spectator);
  },
  pollGamepad(dt) {
    this.menuAmbTick(); // 選單畫面的氣氛音（feedback.js；主迴圈每格都會經過這裡）
    const gps = navigator.getGamepads ? navigator.getGamepads() : null;
    if (!gps) return;
    let gp = null;
    for (const g of gps) {
      if (g && g.connected) {
        gp = g;
        break;
      }
    }
    if (!gp) {
      if (this.padConnected) {
        this.padConnected = false;
        for (let i = 0; i < 16; i++) this.down['Pad' + i] = false;
      }
      return;
    }
    if (!this.padConnected) {
      this.padConnected = true;
      this.flashMsg('已偵測到手把：' + (gp.id || '').slice(0, 28), 0x7ee081, 1.6);
    }
    const dz = (v) => (Math.abs(v) < 0.2 ? 0 : v);
    this.padMove = new THREE.Vector3(dz(gp.axes[0] || 0), 0, dz(gp.axes[1] || 0));
    this.padAim = new THREE.Vector3(dz(gp.axes[2] || 0), 0, dz(gp.axes[3] || 0));
    if (this.padMove.length() > 0.01 || this.padAim.length() > 0.01) this.padActive = true;
    const prev = this.padPrev || {};
    const one = ['lock', 'assist', 'kit', 'cs1', 'cs2', 'pause', 'gzCenter', 'gzPause', 'view'];
    for (let i = 0; i < gp.buttons.length && i < 16; i++) {
      const b = gp.buttons[i];
      const pressed = b.pressed || b.value > 0.5;
      const code = 'Pad' + i;
      const edge = pressed && !prev[code];
      const up = !pressed && prev[code];
      prev[code] = pressed;
      // 目標輔助與環視同一顆（預設 LS）：追尾時按一下＝目標輔助、按住＝環視（look.js 的 lookPadShared）
      if (code === this.padmap.assist && this.lookPadShared()) {
        if (edge) this.lsDownT = performance.now();
        if (up && this.lsDownT && performance.now() - this.lsDownT < LS_TAP && this.state === 'play')
          this.toggleAssist();
        if (!pressed) this.lsDownT = 0;
      }
      if (this.state === 'settings') {
        if (edge && this.rebinding) this.captureBinding(code);
        continue;
      }
      this.down[code] = pressed;
      if (pressed) this.padActive = true;
      if (edge && this.net && this.net.role && this.state === 'play') {
        if (code === 'Pad14') this.net.signal(0);
        if (code === 'Pad15' && !this.devNear) this.net.signal(1); // 靠近裝置時十字鍵右是互動鍵
      }
      if (edge) {
        for (const nm of one) {
          if (this.padmap[nm] === code) {
            if (nm === 'pause') {
              if (this.state === 'play') {
                this.state = 'pause';
                this.showScreen('pause');
              } else if (this.state === 'pause') this.resume();
            } else if (this.state === 'play') {
              if (nm === 'lock') this.cycleLock();
              if (nm === 'view' && !this.airMode) this.cycleView(); // 空域：同一顆是空戰導彈
              if (nm === 'assist' && !this.lookPadShared()) this.toggleAssist();
              if (nm === 'kit') this.useKit();
              if (nm === 'cs1') this.useConsumable('c1');
              if (nm === 'cs2') this.useConsumable('c2');
              if (nm === 'gzCenter') this.gazeCenter();
              if (nm === 'gzPause') this.gazePauseToggle();
            }
          }
        }
      }
    }
    this.padPrev = prev;
    this.padChord(prev);
    this.padUiPoll(gp, dt); // 選單畫面的手把操作（pad-ui.js）
  },
  // 手把的同時按（踢擊的預設 B＋A）：兩顆的按下相差 0.15 秒以內＝按下，放開任一顆＝放開
  padChord(prev) {
    const m = this.padmap.kick;
    if (!m || !m.includes('+')) {
      this.padKick = false;
      return;
    }
    const [a, b] = m.split('+');
    const T = this.padChordT || (this.padChordT = {});
    const now = performance.now();
    for (const c of [a, b]) {
      if (prev[c] && !T[c]) T[c] = now;
      if (!prev[c]) T[c] = 0;
    }
    if (!T[a] || !T[b]) this.padKick = false;
    else if (!this.padKick && Math.abs(T[a] - T[b]) < 150 && !this.padKickUsed) {
      this.padKick = true;
      this.padKickUsed = true;
    }
    if (!T[a] && !T[b]) this.padKickUsed = false;
  },
  keyLabel(code) {
    if (!code) return '—';
    if (code === 'Mouse0') return '滑鼠左鍵';
    if (code === 'Mouse1') return '滑鼠中鍵';
    if (code === 'Mouse2') return '滑鼠右鍵';
    return code
      .replace(/^Key/, '')
      .replace(/^Digit/, '')
      .replace('ShiftLeft', '左 Shift')
      .replace('ShiftRight', '右 Shift')
      .replace('ControlLeft', '左 Ctrl')
      .replace('AltLeft', '左 Alt')
      .replace('AltRight', '右 Alt')
      .replace('Space', '空白鍵')
      .replace('Escape', 'Esc')
      .replace('Arrow', '方向鍵 ');
  },
  bindInput() {
    this.down = {};
    this.loadKeys();
    this.applyUiFx();
    this.applyHud();
    this.setupTouch();
    this.setupFullscreen();
    // 標題的操作說明（絕區零式的標題：說明改成按鈕打開的面板）
    document.getElementById('btnTitleHelp').onclick = () =>
      document.getElementById('titleHelp').classList.add('on');
    document.getElementById('btnTitleHelpClose').onclick = () =>
      document.getElementById('titleHelp').classList.remove('on');
    // 工具與其他（docs/nav-design.md）：面板裡的按鈕照舊各自開啟；開了別的畫面再回標題時面板收起
    document.getElementById('btnTitleTools').onclick = () =>
      document.getElementById('titleTools').classList.add('on');
    document.getElementById('btnTitleToolsClose').onclick = () =>
      document.getElementById('titleTools').classList.remove('on');
    document.getElementById('btnSettings').onclick = () => {
      SFX.init();
      this.openSettings('title');
    };
    // 模型庫：伺服器上是 /model-library.html，直接開檔時是同資料夾的 model-library.html
    document.getElementById('btnLibrary').onclick = () => window.open('model-library.html', '_blank');
    // 文字動畫 APNG 產生器：原生 ES Modules，只有從伺服器開啟時才能用（/apng/）
    const apng = document.getElementById('btnApng');
    if (window.MECH_CORDON_SERVER) apng.style.display = '';
    apng.onclick = () => window.open('/apng/', '_blank');
    // 立繪工房（docs/portrait-studio-design.md）：原生 ES Modules＋伺服器的 /api/comfy、/api/studio，只有從伺服器開啟時才能用
    const cg = document.getElementById('btnStudio');
    if (window.MECH_CORDON_SERVER) cg.style.display = '';
    cg.onclick = () => window.open('/studio/', '_blank');
    // 機甲設計圖（tools/mechsheet/README.md）：伺服器的 /mechsheet/ 與 /api/mechsheet（server-mechsheet.js，開發模式），新分頁開啟
    const ms = document.getElementById('btnMechSheet');
    if (window.MECH_CORDON_SERVER) ms.style.display = '';
    ms.onclick = () => window.open('/mechsheet/', 'mech-cordon-mechsheet');
    // 模型工坊（docs/model-forge-design.md）：伺服器的 /forge/ 與 /api/forge（server-forge.js，開發模式），新分頁開啟
    const fg = document.getElementById('btnForge');
    if (window.MECH_CORDON_SERVER) fg.style.display = '';
    fg.onclick = () => window.open('/forge/', 'mech-cordon-forge');
    // 動作工坊（docs/motion-workshop-design.md）：伺服器的 /motion/ 與 /api/motion（server-motion.js，開發模式），新分頁開啟
    const mo = document.getElementById('btnMotion');
    if (window.MECH_CORDON_SERVER) mo.style.display = '';
    mo.onclick = () => window.open('/motion/', 'mech-cordon-motion');
    // 貼圖繪製（Mech Cordon Paint）：一般 script，直接開檔也能用（同資料夾的 paint/）
    document.getElementById('btnPaint').onclick = () =>
      window.open(window.MECH_CORDON_SERVER ? '/paint/' : 'paint/index.html', '_blank');
    document.getElementById('btnLmReload').onclick = () => this.lmRefresh(true);
    document.getElementById('btnStyleLab').onclick = () => this.openLab();
    document.getElementById('btnPaceLab').onclick = () => this.openPace(); // 節奏調整室（game/pace-lab.js）
    document.getElementById('btnMapView').onclick = () => this.openMapView();
    document.getElementById('btnCineLib').onclick = () => this.openCineLib();
    document.getElementById('btnVoiceLab').onclick = () => this.openVoiceLab();
    document.getElementById('btnPeopleLab').onclick = () => this.openPeopleLab();
    document.getElementById('btnBgmLab').onclick = () => this.openBgmLab();
    document.getElementById('btnBgmAi').onclick = () => this.openBgmLab(true);
    // 配樂產生器（game/bgm-gen-ui.js）：伺服器的 /api/bgm，只有從伺服器開啟時才顯示
    const bg = document.getElementById('btnBgmGen');
    if (window.MECH_CORDON_SERVER) bg.style.display = '';
    bg.onclick = () => this.openBgmGen();
    // 自製音效的試做試聽頁（伺服器的 /sfx-trial/，開發模式；docs/sfx-gen-design.md）：新分頁開啟
    const st = document.getElementById('btnSfxTrial');
    if (window.MECH_CORDON_SERVER) st.style.display = '';
    st.onclick = () => window.open('/sfx-trial/', 'mech-cordon-sfx-trial');
    this.prfInitUi(); // 效能紀錄（game/perf-rec.js）
    // 從模型庫回來（分頁重新取得焦點）：停在標題或車庫時重新讀取本地模型（沒變動就不解析）
    const back = () => {
      if (document.hidden || (this.net && this.net.role)) return;
      if (this.state === 'title') this.lmRefresh().catch(() => {});
      else if (this.state === 'garage')
        this.lmRefresh()
          .then((st) => st && st.on && this.state === 'garage' && this.renderGarage())
          .catch(() => {});
    };
    addEventListener('focus', back);
    document.addEventListener('visibilitychange', back);
    document.getElementById('btnStyleLab2').onclick = () => {
      this.closeSettings();
      if (this.state === 'title') this.openLab();
    };
    document.getElementById('styleSel').onchange = (e) => {
      const [k, ...rest] = e.target.value.split(':');
      StyleStore.select(k, rest.join(':'));
      this.styleRefresh();
    };
    document.getElementById('styleMetal').onchange = (e) => {
      StyleStore.setMetal(e.target.checked);
      this.styleRefresh();
    };
    document.getElementById('styleRes').onchange = (e) => {
      StyleStore.setRes(Number(e.target.value) || 1);
      this.applyRes();
      this.resize();
    };
    document.getElementById('styleDyn').onchange = (e) => {
      StyleStore.setDyn(Number(e.target.value) || 0);
      this.dynResReset(); // 關掉時立刻回到設定的解析度
    };
    document.getElementById('styleMenuLo').onchange = (e) => {
      StyleStore.setMenuLo(e.target.value === '1');
    };
    for (const [id, k] of [
      ['styleShadow', 'shadow'],
      ['styleAo', 'ao'],
      ['styleHudDpr', 'hudDpr'],
    ])
      document.getElementById(id).onchange = (e) => {
        StyleStore.setGfx(k, Number(e.target.value));
        this.gfxApply();
        if (k === 'hudDpr') this.resize();
      };
    document.getElementById('styleDynMin').onchange = (e) => {
      StyleStore.setDyn(undefined, Number(e.target.value) || 0.6);
      this.dynResReset();
    };
    document.getElementById('btnSettingsP').onclick = () => this.openSettings('pause');
    document.getElementById('btnSettingsBack').onclick = () => this.closeSettings();
    // 「恢復這一頁的預設」在 settings.js 的 settingsReset（只重設目前的分頁）
    document.getElementById('ctrlAim').onchange = (e) => {
      this.ctrl.aim = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlMove').onchange = (e) => {
      this.ctrl.moveRel = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlTopCtl').onchange = (e) => {
      this.ctrl.topCtl = e.target.value;
      this.saveKeys();
      this.topAimReset();
      this.setTopRows();
      if (this.state === 'settings') this.renderSettings(); // 暗黑式的按鍵（按鍵分頁）
      this.updateVpad();
    };
    document.getElementById('ctrlTopSnap').onchange = (e) => {
      this.ctrl.topSnap = e.target.checked;
      this.saveKeys();
      if (!e.target.checked) this.topSnap = null;
    };
    document.getElementById('ctrlHold').onchange = (e) => {
      this.ctrl.holdFire = e.target.checked;
      this.saveKeys();
    };
    document.getElementById('ctrlRumble').onchange = (e) => {
      this.ctrl.rumble = e.target.checked;
      this.saveKeys();
      if (e.target.checked) {
        this.rumble(0.6, 0.6, 200);
        this.vibrate(120);
      }
    };
    document.getElementById('btnVibTest').onclick = () => {
      let msg = 'navigator.vibrate ' + (navigator.vibrate ? '可用' : '不支援');
      if (navigator.vibrate) {
        try {
          const ok = navigator.vibrate([200, 100, 300]);
          msg +=
            ' → 呼叫結果 ' +
            ok +
            '（若手機沒震：檢查系統「觸覺回饋／震動」設定、靜音模式，或此瀏覽器不支援）';
        } catch (err) {
          msg += ' 錯誤 ' + err;
        }
      }
      document.getElementById('vibMsg').textContent = msg;
    };
    document.getElementById('ctrlTouch').onchange = (e) => {
      this.ctrl.touch = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlAuto').onchange = (e) => {
      this.ctrl.autoFire = e.target.checked;
      this.saveKeys();
    };
    document.getElementById('ctrlView').onchange = (e) => {
      this.ctrl.view = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlAirView').onchange = (e) => {
      this.ctrl.airView = e.target.value; // 空域的視角（chase.js 的 viewReset）
      this.saveKeys();
    };
    document.getElementById('ctrlViewTr').onchange = (e) => {
      this.ctrl.viewTr = e.target.value; // 視角切換的運鏡（view-tr.js）
      this.saveKeys();
    };
    for (const [id, key] of [
      ['ctrlHudDyn', 'hudDyn'], // HUD 的動態（hud-motion.js）
      ['ctrlFpHud', 'fpHud'], // 第一人稱的 HUD（cockpit.js）
      ['ctrlFpArms', 'fpArms'], // 第一人稱的手臂
    ])
      document.getElementById(id).onchange = (e) => {
        this.ctrl[key] = e.target.value;
        this.saveKeys();
        if (key !== 'hudDyn') this.fpShow(); // 下一格照新的設定重新隱藏機體
      };
    document.getElementById('ctrlSway').onchange = (e) => {
      this.ctrl.chaseSway = clamp(parseFloat(e.target.value), 0, 2);
      this.saveKeys();
    };
    document.getElementById('ctrlChaseDist').onchange = (e) => {
      this.ctrl.chaseDist = clamp(parseFloat(e.target.value) || 1, 0.6, 1.6);
      this.saveKeys();
    };
    document.getElementById('ctrlChaseFov').onchange = (e) => {
      this.ctrl.chaseFov = clamp(parseFloat(e.target.value) || 62, 45, 80);
      if (this.chase) {
        this.camera.fov = this.ctrl.chaseFov;
        this.camera.updateProjectionMatrix();
      }
      this.saveKeys();
    };
    document.getElementById('ctrlInvY').onchange = (e) => {
      this.ctrl.invY = e.target.checked;
      this.saveKeys();
    };
    document.getElementById('ctrlSens').onchange = (e) => {
      this.ctrl.sens = clamp(parseFloat(e.target.value) || 1, 0.2, 4);
      this.saveKeys();
    };
    document.getElementById('ctrlCamMax').onchange = (e) => {
      this.ctrl.camMax = parseFloat(e.target.value) || 1.8;
      this.camUser = Math.min(this.camUser || 1, this.ctrl.camMax / this.camBase());
      this.saveKeys();
    };
    document.getElementById('ctrlCamDist').onchange = (e) => {
      this.ctrl.camDist = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlCamAngle').onchange = (e) => {
      this.ctrl.camAngle = e.target.value; // 俯視的視角與俯角（camera.js 的 tpFov／camPitchStd，下一格就生效）
      this.saveKeys();
    };
    document.getElementById('ctrlMechFx').onchange = (e) => {
      this.ctrl.mechFx = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlMbAnim').onchange = (e) => {
      this.ctrl.mbAnim = e.target.value; // 動作的版本（entities/mech-flair.js 的 mbAnimOn，下一個動作就生效）
      this.saveKeys();
    };
    document.getElementById('ctrlFxLv').onchange = (e) => {
      this.ctrl.fxLv = e.target.value; // 砲火特效（fx.rich，下一顆子彈、下一個爆炸就生效）
      this.saveKeys();
    };
    // 畫面模式與色彩管理（docs/perf-threejs-upgrade.md 第 4 期）：存在 mech_cordon_render，頁面載入時由 lib/three/three.js 讀取
    const renderOpt = (k, v) => {
      let o = {};
      try {
        o = JSON.parse(localStorage.getItem('mech_cordon_render') || '{}') || {};
      } catch (err) {}
      o[k] = v;
      try {
        localStorage.setItem('mech_cordon_render', JSON.stringify(o));
      } catch (err) {}
      if (navigator.webdriver) return; // 自動化測試不重新整理
      this.uiConfirm(
        '畫面模式與色彩管理要重新整理頁面才會生效（進行中的任務不會保留）。現在重新整理嗎？',
        () => location.reload(),
        '重新整理',
        '稍後',
      );
    };
    document.getElementById('ctrlRenderMode').onchange = (e) => renderOpt('mode', e.target.value);
    document.getElementById('ctrlColorMgmt').onchange = (e) => renderOpt('cm', e.target.value === '1');
    document.getElementById('ctrlWater').onchange = (e) => {
      this.ctrl.water = e.target.value; // 水面品質（game/water.js 每格套用）
      this.saveKeys();
    };
    document.getElementById('ctrlGhost').onchange = (e) => {
      this.ctrl.ghost = e.target.value;
      if (e.target.value === 'off' && this.fx) this.fx.ghosts.clear();
      this.saveKeys();
    };
    document.getElementById('ctrlCamCU').onchange = (e) => {
      this.ctrl.camCU = e.target.value;
      if (e.target.value === 'off') this.camCU = null;
      this.saveKeys();
    };
    document.getElementById('ctrlUiFx').onchange = (e) => {
      this.ctrl.uiFx = e.target.value;
      this.applyUiFx();
      this.saveKeys();
    };
    for (const [id, key] of [
      ['ctrlHudMode', 'hudMode'],
      ['ctrlHudBg', 'hudBg'],
      ['ctrlHudOp', 'hudOp'],
    ])
      document.getElementById(id).onchange = (e) => {
        this.ctrl[key] = key === 'hudOp' ? +e.target.value : e.target.value;
        this.applyHud();
        this.saveKeys();
      };
    document.getElementById('ctrlTfx').onchange = (e) => {
      this.tfxSetMode(e.target.value);
      this.saveKeys();
    };
    document.getElementById('ctrlHangar').onchange = (e) => {
      this.ctrl.hangarFx = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlLockMark').onchange = (e) => {
      this.ctrl.lockMark = e.target.value; // 鎖定標示（hud.js 的 lockMarkMode，下一格就生效）
      this.saveKeys();
    };
    document.getElementById('ctrlDmgNum').onchange = (e) => {
      this.ctrl.dmgNum = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlBlood').onchange = (e) => {
      this.ctrl.blood = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlMapVeh').onchange = (e) => {
      this.ctrl.mapVeh = e.target.value; // 地圖上會動的載具（game/map-veh.js；下次出擊生效）
      this.saveKeys();
    };
    document.getElementById('ctrlDestruct').onchange = (e) => {
      this.ctrl.destruct = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlDodge').onchange = (e) => {
      this.ctrl.dodge = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlPopTag').onchange = (e) => {
      this.ctrl.popTag = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlDmgSelf').onchange = (e) => {
      this.ctrl.dmgSelf = e.target.value !== 'off';
      this.saveKeys();
    };
    document.getElementById('ctrlCine').onchange = (e) => {
      this.ctrl.cine = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlVoiceClear').onchange = (e) => {
      this.ctrl.voiceClear = e.target.value; // 對白的清晰度（game/voice.js 的 voiceMix）
      this.saveKeys();
    };
    document.getElementById('ctrlTips').onchange = (e) => {
      this.ctrl.tips = e.target.value; // 載入提示（game/tips.js）
      this.saveKeys();
    };
    document.getElementById('ctrlCutin').onchange = (e) => {
      this.ctrl.cutin = e.target.value; // 插入畫面（game/portrait-ui.js 的 ptCutIn）
      this.saveKeys();
    };
    document.getElementById('ctrlVoice').onchange = (e) => {
      this.ctrl.voice = e.target.value; // ECHO 的聲音（game/voice.js）：gentle／ai／off
      this.voiceStop();
      this.saveKeys();
      if (e.target.value !== 'off') this.voiceTest(); // 換聲音時試聽一句
    };
    document.getElementById('ctrlSub').onchange = (e) => {
      this.ctrl.sub = e.target.value; // 字幕（game/voice.js 的 subLang）：zh／ja／off
      this.subBarClear();
      this.saveKeys();
    };
    document.getElementById('ctrlSubSize').onchange = (e) => {
      this.ctrl.subSize = e.target.value; // 字幕大小：s／m／l
      this.subApply();
      this.saveKeys();
    };
    this.subApply();
    document.getElementById('ctrlVoiceLang').onchange = (e) => {
      this.ctrl.voiceLang = e.target.value; // 語音的語言（game/voice.js 的 voiceSuf）：zh／ja
      this.voiceStop();
      this.saveKeys();
      if (this.voiceOn()) this.voiceTest(); // 換語言時試聽一句
    };
    document.getElementById('ctrlVoiceCast').onchange = (e) => {
      this.ctrl.voiceCast = e.target.value; // 其他角色的語音（game/voice.js 的 voiceFolder）
      this.voiceStop();
      this.saveKeys();
    };
    document.getElementById('ctrlBarks').onchange = (e) => {
      this.ctrl.barks = e.target.value; // 敵兵的無線電喊話（game/voice.js 的 barkPlay）
      this.saveKeys();
    };
    document.getElementById('ctrlTaunt').onchange = (e) => {
      this.ctrl.taunt = e.target.value; // 敵人的垃圾話（game/taunts.js）
      this.saveKeys();
    };
    document.getElementById('ctrlBgm').onchange = (e) => {
      this.ctrl.bgm = e.target.value; // 戰鬥配樂（game/bgm.js）
      this.saveKeys();
    };
    document.getElementById('ctrlExec').onchange = (e) => {
      this.ctrl.exec = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlCharge').onchange = (e) => {
      this.ctrl.chargeMode = e.target.value; // 蓄力射擊的方式（data/charge.js）
      // 遠程訓練課程這一步暫時換了方式：課程結束時換回剛選的（不是進課前的）
      if (this.tutChargePrev !== undefined) this.tutChargePrev = e.target.value;
      this.saveKeys();
    };
    document.getElementById('ctrlAR').onchange = (e) => {
      this.ctrl.activeReload = e.target.value; // 主動裝填（data/feel.js）
      this.saveKeys();
    };
    document.getElementById('ctrlMeleeAssist').onchange = (e) => {
      this.ctrl.meleeAssist = e.target.value;
      this.saveKeys();
    };
    // 過場動畫：點一下顯示略過提示，觸控長按略過（game/cine.js）
    const cs = document.getElementById('cineScr');
    cs.addEventListener('pointerdown', () => this.cinePointer(true));
    for (const ev of ['pointerup', 'pointercancel', 'pointerleave'])
      cs.addEventListener(ev, () => this.cinePointer(false));
    document.getElementById('ctrlPace').onchange = (e) => {
      this.ctrl.pace = parseFloat(e.target.value) || 0.75;
      this.saveKeys();
    };
    // 節奏設定組（game/pace-lab.js）：單人任務中改了馬上生效，多人下次出擊
    document.getElementById('ctrlPaceSet').onchange = (e) => {
      this.ctrl.paceSet = e.target.value || '';
      this.saveKeys();
      if (!(this.net && this.net.role)) this.paceCapture();
      this.renderPaceSet();
    };
    addEventListener('keydown', (e) => {
      if (e.repeat) return;
      SFX.init();
      if (this.state === 'settings') {
        e.preventDefault();
        if (this.captureBinding(e.code)) return;
        if (e.code === 'Escape') this.closeSettings();
        return;
      }
      if (this.lab && this.labKey(e)) return;
      if (this.paceLab && this.paceKey(e)) return; // 節奏調整室的面板（game/pace-lab.js）
      if (this.mapv && this.state === 'play' && this.mapvKey(e)) return; // 地圖預覽器（map-view.js）
      if (this.range && this.rangeKey(e.code)) return; // 靶場：T 設定、Y 重置
      this.keys[e.code] = true;
      this.down[e.code] = true;
      const km = this.keymap;
      if (e.code === km.move && this.state === 'play' && this.topD4())
        this.d4PressEv(this.mouse.x, this.mouse.y);
      if (this.lab && this.lab.mode === 'watch' && e.code !== km.pause) return; // 實驗室觀看模式：WASD 給自由鏡頭
      if (e.code === km.lock || e.code === 'Tab' || e.code === km.look || e.code.startsWith('Alt'))
        e.preventDefault();
      if (e.code === km.view && this.state === 'play') {
        this.cycleView();
      }
      if (e.code === km.lock && this.state === 'play') {
        this.cycleLock();
      }
      if (e.code === km.assist && this.state === 'play') this.toggleAssist();
      if (this.spectator && this.state === 'play' && e.code === 'KeyD') {
        this.specDetail = !this.specDetail;
      }
      if (this.spectator && this.state === 'play') {
        const modes = ['follow', 'director', 'all', 'free', 'boss'];
        const names = {
          follow: '跟隨玩家',
          director: '導演視角（自動切到最激烈的玩家）',
          all: '全景（納入所有玩家）',
          free: '自由視角（拖曳平移、滾輪縮放）',
          boss: '跟隨魔王',
        };
        let m = null;
        if (e.code === 'KeyC') {
          m = modes[(modes.indexOf(this.specMode || 'follow') + 1) % modes.length];
        }
        const num = { Digit1: 'follow', Digit2: 'director', Digit3: 'all', Digit4: 'free', Digit5: 'boss' }[
          e.code
        ];
        if (num) m = num;
        if (m) {
          if (m === 'boss' && !(this.bosses && this.bosses.some((b) => !b.dead))) {
            this.flashMsg('此關沒有魔王', 0xff8a8a, 1);
          } else {
            if (m === 'free' && this.player) this.specPos = this.player.pos.clone();
            this.specMode = m;
            this.flashMsg('鏡頭：' + names[m], 0xffb020, 1.4);
          }
        }
      }
      if (e.code === km.pause) {
        if (this.net && this.net.role) {
          if (this.state === 'play') {
            this.menuOpen = !this.menuOpen;
            for (const s of document.querySelectorAll('#ui .screen'))
              s.classList.toggle('on', this.menuOpen && s.id === 'pause');
          }
        } else {
          if (this.state === 'play') {
            this.state = 'pause';
            this.showScreen('pause');
          } else if (this.state === 'pause') {
            this.resume();
          }
        }
      }
      if (this.net && this.net.role && this.state === 'play' && /^F[1-6]$/.test(e.code)) {
        e.preventDefault();
        this.net.signal(parseInt(e.code.slice(1)) - 1);
      }
      if (e.code === km.kit && this.state === 'play') this.useKit();
      if (e.code && e.code === km.gzCenter && this.state === 'play') this.gazeCenter(); // 眼動：頭部置中
      if (e.code && e.code === km.gzPause && this.state === 'play') this.gazePauseToggle();
      if (e.code === km.cs1 && this.state === 'play') this.useConsumable('c1');
      if (e.code === km.cs2 && this.state === 'play') this.useConsumable('c2');
    });
    addEventListener('keyup', (e) => {
      if (e.code.startsWith('Alt')) e.preventDefault(); // Alt 放開時瀏覽器會把焦點移到選單列（環視鍵預設是左 Alt）
      if (this.lab) this.labKeyUp(e);
      this.keys[e.code] = false;
      this.down[e.code] = false;
    });
    addEventListener('mousemove', (e) => {
      if (this.touchActive && e.sourceCapabilities && e.sourceCapabilities.firesTouchEvents) return;
      this.mouse.x = e.clientX;
      this.mouse.y = e.clientY;
      this.padActive = false;
      this.touchActive = false;
    });
    addEventListener('mousedown', (e) => {
      SFX.init();
      if (this.state === 'settings') {
        if (this.rebinding) {
          e.preventDefault();
          this.captureBinding('Mouse' + e.button);
        }
        return;
      }
      if (this.state !== 'play') return;
      if (this.lab && this.labPointer('down', e)) return;
      if (this.paceLab && e.target && e.target.closest && e.target.closest('#pacePanel')) return; // 點面板不開火
      if (this.mapv && !this.mapv.game) return; // 地圖預覽器：鏡頭的操作在 canvas 的 pointer events（map-view.js）
      if (this.spectator) {
        if (this.specMode === 'free' && e.button === 0) {
          this.specDrag = { x: e.clientX, y: e.clientY };
          return;
        }
        if (e.button === 0) {
          let best = null,
            bd = 1e9;
          this.players.forEach((q, i) => {
            if (q.dead) return;
            const s = this.proj(q.center());
            const d = Math.hypot(s.x - e.clientX, s.y - e.clientY);
            if (d < 50 && d < bd) {
              bd = d;
              best = i;
            }
          });
          if (best !== null) {
            const alive = this.players.filter((x) => !x.dead);
            this.spectateIdx = alive.indexOf(this.players[best]);
          }
        }
        return;
      }
      const code = 'Mouse' + e.button;
      this.down[code] = true;
      if (code === this.keymap.move && this.topD4()) this.d4PressEv(e.clientX, e.clientY); // 暗黑式：左鍵的指令（top-d4.js）
      if (e.button === 1) e.preventDefault(); // 中鍵：不要自動捲動
      if ((code === this.keymap.fireR || code === this.keymap.fireL) && !this.plocked)
        this.tryClickLock(e.clientX, e.clientY);
      if (code === this.keymap.lock) this.cycleLock();
      if (code === this.keymap.assist) this.toggleAssist();
      if (code === this.keymap.kit) this.useKit();
      if (code === this.keymap.cs1) this.useConsumable('c1');
      if (code === this.keymap.cs2) this.useConsumable('c2');
    });
    addEventListener('mouseup', (e) => {
      if (this.lab) this.labPointer('up', e);
      this.down['Mouse' + e.button] = false;
      this.specDrag = null;
    });
    addEventListener('mousemove', (e) => {
      if (this.lab) this.labPointer('move', e);
      if (this.specDrag && this.specPos) {
        const k = 0.09 * (this.camZoom || 1);
        this.specPos.x -= (e.clientX - this.specDrag.x) * k;
        this.specPos.z -= (e.clientY - this.specDrag.y) * k;
        this.specDrag = { x: e.clientX, y: e.clientY };
      }
    });
    addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.flashMsg('顯示卡記憶體不足，繪圖環境中斷 — 請重新整理頁面', 0xff4d4d, 6);
      console.error('WebGL context lost');
    });
    addEventListener(
      'wheel',
      (e) => {
        if (this.lab && this.state === 'play') this.labPointer('wheel', e);
        if (this.spectator && this.state === 'play') {
          this.specZoom = clamp((this.specZoom || 1) * (e.deltaY > 0 ? 1.12 : 0.9), 0.5, 4);
        } else if (this.mapv && !this.mapv.game) {
          // 地圖預覽器：滾輪在 canvas 上自己處理（map-view.js）
        } else if (this.state === 'play' && !this.lab && this.chase && this.player) {
          // 追尾：滾輪調整鏡頭距離
          this.chaseUser = clamp((this.chaseUser || 1) * (e.deltaY > 0 ? 1.08 : 0.93), 0.7, 1.6);
        } else if (this.state === 'play' && !this.lab && !this.fp && this.player) {
          // 第三人稱：滾輪調整鏡頭距離（上限是設定的「鏡頭最遠距離」）
          // camUser 乘在平時的距離上（camera.js 的 camBase）
          const mx = (this.ctrl.camMax || 1.8) / this.camBase();
          this.camUser = clamp((this.camUser || 1) * (e.deltaY > 0 ? 1.1 : 0.91), 0.6, mx);
        }
      },
      { passive: true },
    );
    addEventListener('gamepadconnected', (e) => {
      SFX.init();
      this.flashMsg('手把已連接：' + (e.gamepad.id || '').slice(0, 28), 0x7ee081, 1.8);
    });
    addEventListener('blur', () => {
      this.keys = {};
      this.down = {};
    });
    const $ = (id) => document.getElementById(id);
    this.bindSaves();
    this.bindLegacy();
    $('btnSortie').onclick = () => {
      // 單機出擊前重新讀取本地模型庫（伺服器預設組還在讀時先顯示進度、讀完再按一次）
      if (this.lmBusy || this.srvGate(() => $('btnSortie').onclick())) return;
      SFX.aiPlay('sortie_go', 0.7, 1, 0.02, 0.3, null, 'ui');
      this.lmBusy = true;
      this.lmRefresh()
        .catch((e) => console.warn('本地模型庫讀取失敗', e))
        .then(() => {
          this.lmBusy = false;
          // 出擊演出（hangar.js）播完才出擊
          if (this.state === 'garage') this.hangarLaunch(() => this.state === 'garage' && this.freeGo()); // 作戰設定（free-ops.js）
        });
    };
    // 主線任務模式（game/campaign.js）
    // 自由出擊的機甲庫 →「前往作戰室」：作戰室的返回改成回機甲庫（nav.js）
    $('btnCamp').onclick = () => {
      if (this.state !== 'garage') return;
      this.navSet('hub', 'freeGarage');
      this.openHub();
    };
    $('btnStory').onclick = () => {
      SFX.init();
      SFX.aiPlay('title_start', 0.7, 1, 0.02, 0.3, null, 'ui');
      this.useSlot(this.saveSlot);
      this.navSet('hub', 'title');
      this.openHub();
    };
    // 機庫據點與簡報（game/hub.js）
    $('btnHubResume').onclick = () => this.campResume();
    $('btnHubDrop').onclick = () => this.campDrop();
    $('btnHubGarage').onclick = () => this.hubGarage();
    $('btnHubPilot').onclick = () => {
      this.navSet('pilot', 'hub');
      this.openPilot();
    };
    $('btnHubLog').onclick = () => this.hubLog(true);
    $('btnHubSim').onclick = () => this.openSim();
    $('btnHubRecord').onclick = () => this.openRecord();
    $('btnSimBack').onclick = () => this.openHub();
    $('btnRecBack').onclick = () => this.openHub();
    $('btnEpNext').onclick = () => this.campNextCycle();
    $('btnEpHub').onclick = () => this.epilogueBack();
    $('btnRecGo').onclick = () => this.recordGo();
    $('btnHubLogClose').onclick = () => this.hubLog(false);
    $('btnHubFac').onclick = () => this.hubFactions(true); // 委託方面板：獨立委託（board.js）＋委託方與模組（guide.js）
    for (const b of document.querySelectorAll('#hubFacTabs button'))
      b.onclick = () => {
        SFX.ui();
        this.hubFacTab(b.dataset.ft);
      };
    $('btnHubEcho').onclick = () => this.hubEcho(true);
    $('btnHubNem').onclick = () => this.hubNem(true); // 宿敵一覽（nemesis.js）
    $('btnHubNemClose').onclick = () => this.hubNem(false);
    $('btnHubStory').onclick = () => this.hubStory(true);
    $('btnHubStoryClose').onclick = () => this.hubStory(false);
    $('btnStoryNext').onclick = () => this.storyContinue();
    $('stLines').addEventListener('pointerdown', () => this.tfxSkip()); // 點文字：全部顯示
    $('comm').onclick = () => this.commTap();
    // 靶場面板的觸控按鈕（面板會一直重畫，所以在外層接）
    $('rangePanel').addEventListener('pointerdown', (e) => {
      const b = e.target.closest('[data-ra]');
      if (!b || !this.range) return;
      e.preventDefault();
      e.stopPropagation();
      SFX.ui();
      const a = b.dataset.ra;
      if (a === 'cfg') this.rangeKey('KeyT');
      else if (a === 'reset') this.rangeKey('KeyY');
      else this.rangeMini = !this.rangeMini;
      this.rangePanelRender();
    });
    $('btnHubEchoClose').onclick = () => this.hubEcho(false);
    $('btnHubFacClose').onclick = () => this.hubFactions(false);
    $('btnHubSave').onclick = () => this.hubSaves(true);
    $('btnHubSaveClose').onclick = () => this.hubSaves(false);
    $('hubSaveList').onclick = (e) => {
      const b = e.target.closest('button[data-act]');
      const card = b && b.closest('[data-slot]');
      if (card) this.hubSaveAct(card.dataset.slot === 'bk' ? 'bk' : Number(card.dataset.slot), b.dataset.act);
    };
    // 作戰室的返回：照進來的地方（標題或自由出擊的機甲庫；nav.js）
    $('btnHubBack').onclick = () => this.navGo('hub');
    // 作戰室與機甲庫的「設定」：關掉時回到原本的畫面（settings.js 的 closeSettings）
    $('btnHubSettings').onclick = () => {
      SFX.ui();
      this.openSettings('hub');
    };
    $('btnGarageSettings').onclick = () => {
      SFX.ui();
      this.openSettings('garage');
    };
    $('btnBriefGo').onclick = () => this.briefGo();
    $('btnBriefGarage').onclick = () => this.hubGarage(this.briefSid);
    $('btnBriefBack').onclick = () => this.openHub();
    $('mpSkip').onclick = () => this.campClosePick();
    $('btnCampGo').onclick = () => this.campGo();
    $('btnCampGarage').onclick = () => this.campGarage();
    $('btnCampGo2').onclick = () => this.hangarLaunch(() => this.campGarageGo());
    $('btnCampRepair').onclick = () => this.campRepair();
    $('btnCampAmmo').onclick = () => this.campAmmo();
    $('btnCampKits').onclick = () => this.campKits();
    // 介面音：按鈕依種類（返回／確定／一般）換聲音，滑過時輕輕一聲
    const btnKind = (b) =>
      /返回|回標題|取消|關閉|離開|放棄/.test(b.textContent || '')
        ? 'back'
        : b.classList.contains('primary')
          ? 'ok'
          : b.closest('[data-padtabs], #setTabs, #gTabs, #hubFacTabs')
            ? 'tab' // 分頁（AI 音效 ui_tab；沒有時照舊一般按鈕音）
            : 'click';
    document.addEventListener(
      'click',
      (e) => {
        const b = e.target.closest && e.target.closest('button');
        if (b && !b.disabled) SFX.uiBtn(btnKind(b));
      },
      true,
    );
    let hoverB = null;
    document.addEventListener('mouseover', (e) => {
      const b = e.target.closest && e.target.closest('button');
      if (b !== hoverB) {
        hoverB = b;
        if (b && !b.disabled && this.state !== 'play') SFX.ui('hover');
      }
    });
    $('btnCampRetry').onclick = () => this.campRetry(false);
    $('btnCampFailGarage').onclick = () => this.campRetry(true);
    $('btnCampHubKeep').onclick = () => this.campHubKeep();
    $('btnCampQuit').onclick = () => this.campQuitAsk();
    $('btnFoGo').onclick = () => this.freeOpsGo(); // 自由出擊的作戰設定（free-ops.js）
    $('btnFoBack').onclick = () => this.freeOpsBack();
    // 靶場（range.js）
    $('btnRange').onclick = () => this.openRangeMenu();
    $('btnRangeGo').onclick = () => this.rangeMenuGo();
    $('btnRangeBack').onclick = () => this.rangeMenuBack();
    $('btnRangeCfgP').onclick = () => this.openRangeMenu();
    $('btnRangeLog').onclick = () => this.rangeLogOpen(true);
    $('btnRangeLogClose').onclick = () => this.rangeLogOpen(false);
    $('btnRandomAsm').onclick = () => {
      this.randomAsm();
      this.renderGarage();
    };
    // 機甲庫的返回：照進來的地方（nav.js：標題、作戰室、簡報、關卡選單、轉場畫面、失敗畫面）
    $('btnToTitle').onclick = () => this.navGo('garage');
    $('btnResultOk').onclick = () => {
      // 自訂關卡：回關卡選單（多人回大廳）
      if (this.lvResultBack) {
        this.lvResultBack = false;
        const id = this.lvFull && this.lvFull.id;
        this.clearMission();
        if (this.net && this.net.role) return this.mpBackToLobby();
        return this.openLevels(id);
      }
      // 終章完成：先看結局
      if (this.campEnding) {
        const k = this.campEnding;
        this.campEnding = null;
        this.campResultHub = false;
        // 真結局：結局畫面之前先播 ECHO 的雙色調短片（data/cine/memory-anime.js：3D 的地點＋雙色調）
        if (k === 'beyond' && this.cineAllowed() && this.storyAuto() && !this.cine)
          return this.cinePlay('e_beyond', () => this.openEpilogue(k), {
            ctx: { full: this.campMemN() >= MEM_N },
          });
        return this.openEpilogue(k);
      }
      if (this.campResultHub) {
        this.campResultHub = false;
        // 模擬戰、作戰紀錄的重打：回到那個設施的清單（作戰室的場景照常建立）
        const rn = this.resultNav;
        this.resultNav = null;
        if (rn === 'sim' || rn === 'record') {
          this.openHub();
          if (this.state === 'hub') rn === 'sim' ? this.openSim() : this.openRecord();
          return;
        }
        // 整章完成：先播章末（game/story.js）
        if (this.storyOutro) {
          const ch = this.storyOutro;
          this.storyOutro = null;
          return this.storyChapterEnd(ch);
        }
        return this.openHub();
      }
      if (this.net && this.net.role) this.mpBackToLobby();
      else this.openFreeGarage(); // 自由出擊的結果（nav.js：機甲庫的返回＝標題）
    };
    $('btnResume').onclick = () => {
      if (this.net && this.net.role && this.state === 'play') {
        this.menuOpen = false;
        document.getElementById('pause').classList.remove('on');
        this.settingsApplyMission();
      } else this.resume();
    };
    $('optPost').checked = this.post.enabled;
    $('optPost').onchange = (e) => this.setPost(e.target.checked);
    // 近戰訓練（tutorial.js）：暫停選單與面板的按鈕
    $('btnTutDemoP').onclick = () => this.tutDemoAgain();
    $('btnTutSkipP').onclick = () => this.tutSkip();
    // 面板的按鈕：pointerdown 就處理並停止傳遞（滑鼠左鍵是近戰，不能讓遊戲收到）
    const tutBtn = (e) => {
      const b = e.target.closest('button[data-a]');
      if (!b || !this.tut) return;
      e.preventDefault();
      e.stopPropagation();
      if (e.type !== 'pointerdown') return;
      if (b.dataset.a === 'demo') this.tutDemoAgain();
      else if (b.dataset.a === 'skip') this.tutSkip();
    };
    for (const ev of ['pointerdown', 'mousedown', 'touchstart']) $('tutPanel').addEventListener(ev, tutBtn);
    $('btnAbort').onclick = () => {
      if (this.lv) return this.lvAbort(); // 自訂關卡（編輯器的試玩：回編輯器）
      if (this.range) return this.rangeExit();
      if (this.tut) return this.tutExit(); // 近戰訓練：回模擬器
      if (this.lab) return this.exitLab();
      if (this.paceLab) return this.exitPace(); // 節奏調整室
      if (this.mapv) return this.exitMapView(); // 地圖預覽器（map-view.js）
      if (this.camp && !this.campMp()) return this.campRetreat(); // 單人：撤退到紀錄點（不刪紀錄點）
      if (this.camp) return this.campEnd(false, true); // 多人時 campEnd 會通知客機
      if (this.sim) return this.simEnd(false);
      if (this.net && this.net.role === 'client') {
        this.net.leave(true);
        this.clearMission();
        this.state = 'title';
        this.showScreen('title');
        return;
      }
      if (this.net && this.net.role === 'host') {
        // 放棄時沒有任務經驗，但擊破／支援經驗與熟練度照常發給每位玩家
        this.net.tr.broadcast({ t: 'abort', pvp: !!this.pvp, xpBySlot: this.pilotEndXpPve(false, true) });
      }
      this.endMission(false, true);
    };
  },
  tryClickLock(mx, my, rad) {
    const p = this.player;
    if (!p || p.dead) return;
    let best = null,
      bd = 1e9;
    for (const e of this.lockPool(p)) {
      if (e.dead || e.noLock) continue;
      const s = this.proj(e.center());
      if (!s.in) continue;
      const r = (rad || (e.isBoss ? 70 : 40)) * (e.scale || 1);
      const d = Math.hypot(s.x - mx, s.y - my);
      if (d < r && d < bd) {
        bd = d;
        best = e;
      }
    }
    if (best && best !== p.lock) {
      p.lock = best;
      p.lockT = 0;
      SFX.ui();
    }
  },
  resume() {
    this.state = 'play';
    this.showScreen('');
    this.lastT = performance.now();
    this.settingsApplyMission(); // 任務中改的設定（game/settings.js）
  },
});
