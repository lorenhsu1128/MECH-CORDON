// Game：玩家機體操作與鎖定
import { SFX } from '../audio/audio.js';
import { clamp } from '../core/math.js';
import { DS } from '../core/scale.js';
import { AIR } from '../data/air.js';
import { Game } from './game.js';

// 已鎖住的 Boss 要離開攻擊距離的幾倍才解除（2026-11-16：高速飛行的 Boss 一下就飛出去，鎖定一直斷）
const BOSS_LOCK_KEEP = 1.5;
const RET_DWELL = 0.15; // 準星停在另一個敵人身上多久後改鎖它（第一人稱、追尾）
const _rd = new THREE.Vector3(),
  _ro = new THREE.Vector3();
const OFF_K = 1e6; // 俯視的傳統操作：畫面外的候選排在畫面內的後面（加在排序用的距離上）

Object.assign(Game.prototype, {
  // 鎖定的有效距離：裝備的武器（不含近戰）最遠的射程，上限是火控的鎖定距離；只有近戰武器時用鎖定距離
  lockReach(p) {
    if (p.air) return AIR.AAM_R; // 空域：鎖定距離＝內建空戰導彈的射程（game/air.js）
    let r = 0;
    for (const k in p.weapons) {
      const d = p.weapons[k].def;
      if (d && d.range > 0 && d.type !== 'melee' && d.type !== 'shield' && d.type !== 'none')
        r = Math.max(r, d.range);
    }
    const base = r ? Math.min(p.stats.lockRange, r) : p.stats.lockRange;
    // 沙暴干擾機（data/foes.js）75 m 內：鎖定距離減半
    const jam = (this.enemies || []).some(
      (e) =>
        !e.dead &&
        e.opts &&
        (e.opts.vehKey === 'jammer' || e.opts.foe === 'jammer') && // 沙暴干擾機（換成四足的小型機之後沒有 vehKey）
        e.pos.distanceTo(p.pos) < 25 * DS,
    );
    return (jam ? base * 0.5 : base) * (this.bfLockK ? this.bfLockK(p) : 1); // Boss 改版：煙霧、全場變暗
  },
  // 在畫面內（鏡頭前方、投影在視窗範圍裡）
  onScreen(e) {
    const v = e.center().project(this.camera);
    return v.z > -1 && v.z < 1 && Math.abs(v.x) <= 1 && Math.abs(v.y) <= 1;
  },
  // 可以鎖定的敵人（依鎖定順序）：有效距離內；
  // 第一人稱：畫面內、依離準星的角度；追尾：畫面中央的鎖定框裡、依離準星的遠近（chase.js）；俯視：機甲面向的正面 180° 內、畫面內的優先（畫面外的排在後面），各自由近到遠，背後的完全不鎖定
  lockCands(p) {
    const reach = this.lockReach(p);
    const out = [];
    if (this.fp) {
      const look = this.fpLookDir(this.fpYaw, this.fpPitch);
      const eye = this.fpEye(p);
      for (const e of this.lockPool(p)) {
        if (e.dead || e.noLock) continue;
        const d = e.center().sub(eye);
        const dist = d.length();
        if (dist > reach || dist < 0.5 * p.dk) continue;
        const k = Math.acos(clamp(d.normalize().dot(look), -1, 1));
        // 環視中（cockpit.js）鏡頭不是瞄準方向：改看離準星的角度
        if (this.ckLookOn() ? k > 0.95 : !this.onScreen(e)) continue;
        out.push({ e, k });
      }
    } else if (this.chase || this.topAim()) {
      out.push(...this.chaseLockCands(p, reach)); // 俯視的面向游標：框跟著準星（top-aim.js）
    } else if (this.topD4()) {
      // 暗黑式（top-d4.js）：只有畫面內的，由近到遠（不看機體的面向）
      for (const e of this.lockPool(p)) {
        if (e.dead || e.noLock || !this.onScreen(e)) continue;
        const dist = e.pos.distanceTo(p.pos);
        if (dist <= reach) out.push({ e, k: dist });
      }
    } else {
      const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      for (const e of this.lockPool(p)) {
        if (e.dead || e.noLock) continue;
        const dist = e.pos.distanceTo(p.pos);
        if (dist > reach) continue;
        const rel = e.pos.clone().sub(p.pos).setY(0);
        // Boss 不受正面 180° 的限制（2026-11-16：高速飛行的 Boss 常在背後，轉過去之前就鎖不到）
        if (!e.isBoss && rel.lengthSq() > 0.01 && rel.normalize().dot(fwd) < 0) continue;
        // 畫面內優先（2026-11-24 使用者定案）：畫面裡有敵人就不去鎖畫面外的；畫面外的排在後面、照樣由近到遠
        out.push({ e, k: dist + (this.onScreen(e) ? 0 : OFF_K) });
      }
    }
    // 可以打掉的投射物排在敵人後面（hazards2.js 的 lockPool）
    return out.sort((a, b) => (a.e.isProp ? 1 : 0) - (b.e.isProp ? 1 : 0) || a.k - b.k).map((c) => c.e); // 投射物與陷阱的弱點排在敵人後面
  },
  // 每格：目標被擊破、不能鎖定（含被煙霧擋住）或移到攻擊距離外就解除，沒有目標時鎖定第一順位
  autoLock(p) {
    if (
      p.lock &&
      (p.lock.dead ||
        p.lock.noLock ||
        p.lock.pos.distanceTo(p.pos) > this.lockReach(p) * (p.lock.isBoss ? BOSS_LOCK_KEEP : 1.05) ||
        this.smokeHides(p, p.lock))
    )
      p.lock = null;
    this.gazeLockTick(p); // 看哪鎖哪（game/gaze.js）
    if (this.fp || this.chase)
      this.retLockSwitch(p); // 準星指到別的敵人：改鎖它
    else if (!this.topAim()) this.hoverLockSwitch(p); // 俯視的傳統操作：游標停在敵人身上就鎖它
    if (this.chase || this.topAim()) return this.chaseAutoLock(p);
    if (!p.lock) {
      p.lock = this.lockCands(p).find((e) => !e.isTrap) || null; // 陷阱的弱點只用切換鎖定或點選
      if (p.lock && p === this.player) SFX.aiPlay('lock_acquire', 0.35, 1, 0.03, 0.15, null, 'ui');
    }
  },
  // 準星改鎖（2026-12-10 使用者回報：第一人稱與追尾把準星移到新的敵人身上不會換鎖定——第一人稱只在沒有目標時才鎖、
  // 追尾要等原本的目標離開鎖定框）：準星的射線落在另一個可以鎖定的敵人的輪廓裡、停留 RET_DWELL 秒就改鎖它；
  // 準星還在原本的目標上時不換。目標輔助（鏡頭自己跟著目標）與眼動鎖定中不作用；陷阱的弱點照舊只用切換鍵
  retLockSwitch(p) {
    if (!p.lock || p.dead || this.spectator || this.assistOn() || this.gazeHolds(p)) {
      this.retSw = null;
      return;
    }
    let o, d;
    if (this.fp) {
      o = this.fpEye(p);
      d = this.fpLookDir(this.fpYaw, this.fpPitch); // 瞄準方向（環視時鏡頭不是瞄準方向）
    } else {
      o = _ro;
      d = _rd;
      this.aimRay(o, d); // 追尾：環視時照瞄準方向（look.js）
    }
    // 射線到目標中心的距離在輪廓內：回傳沿射線的距離，不在回傳 −1。遠的目標放寬一點（約 0.7°）
    const under = (e) => {
      const v = e.center().sub(o);
      const t = v.dot(d);
      if (t <= 0) return -1;
      const miss = Math.sqrt(Math.max(0, v.lengthSq() - t * t));
      const r = Math.max(e.radius || 0, ((e.model && e.model.height) || 0) * 0.5) * 0.9 + t * 0.012;
      return miss <= r ? t : -1;
    };
    if (under(p.lock) >= 0) {
      this.retSw = null;
      return;
    }
    const reach = this.lockReach(p);
    let best = null,
      bt = Infinity;
    for (const e of this.lockPool(p)) {
      if (e.dead || e.noLock || e.isTrap || e === p.lock || e.pos.distanceTo(p.pos) > reach) continue;
      if (this.smokeHides(p, e)) continue;
      const t = under(e);
      if (t >= 0 && t < bt) {
        bt = t;
        best = e;
      }
    }
    if (!best) {
      this.retSw = null;
      return;
    }
    const now = performance.now();
    if (!this.retSw || this.retSw.e !== best) this.retSw = { e: best, t: now };
    else if (now - this.retSw.t >= RET_DWELL * 1000) {
      p.lock = best;
      p.lockT = 0;
      this.lockLostT = 0;
      this.retSw = null;
      if (p === this.player && !SFX.aiPlay('lock_switch', 0.5, 1, 0.03, 0.05, null, 'ui')) SFX.ui();
    }
  },
  // 俯視的傳統操作（2026-12-10 使用者定案）：滑鼠游標停在敵人身上 RET_DWELL 秒就鎖它（不必點擊），背後的也可以——
  // 鎖上之後機體照有目標時的規則轉身面向它（MechEntity.move 的 faceAim）。游標還在原本的目標上時不換；
  // 用手把、觸控時沒有游標，不作用；攻擊距離外的不鎖（鎖了也會馬上被 autoLock 放掉）
  hoverLockSwitch(p) {
    if (
      p !== this.player ||
      p.dead ||
      this.spectator ||
      this.padActive ||
      this.touchActive ||
      this.gazeHolds(p)
    ) {
      this.retSw = null;
      return;
    }
    const mx = this.mouse.x,
      my = this.mouse.y;
    // 游標在敵人的畫面範圍裡（外框四周放寬 10 px、小的目標至少 ±22 px）：回傳離範圍中心的距離，不在回傳 −1
    const under = (e) => {
      const sb = this.hudScreenBox(e);
      if (!sb) return -1;
      const hw = Math.max(22, (sb.x1 - sb.x0) / 2 + 10),
        hh = Math.max(22, (sb.y1 - sb.y0) / 2 + 10);
      const dx = mx - sb.cx,
        dy = my - sb.cy;
      return Math.abs(dx) <= hw && Math.abs(dy) <= hh ? Math.hypot(dx, dy) : -1;
    };
    if (p.lock && !p.lock.dead && under(p.lock) >= 0) {
      this.retSw = null;
      return;
    }
    const reach = this.lockReach(p);
    let best = null,
      bd = Infinity;
    for (const e of this.lockPool(p)) {
      if (e.dead || e.noLock || e.isTrap || e === p.lock || e.pos.distanceTo(p.pos) > reach) continue;
      if (this.smokeHides(p, e)) continue;
      const d = under(e);
      if (d >= 0 && d < bd) {
        bd = d;
        best = e;
      }
    }
    if (!best) {
      this.retSw = null;
      return;
    }
    const now = performance.now();
    if (!this.retSw || this.retSw.e !== best) this.retSw = { e: best, t: now };
    else if (now - this.retSw.t >= RET_DWELL * 1000) {
      p.lock = best;
      p.lockT = 0;
      this.retSw = null;
      if (!SFX.aiPlay('lock_switch', 0.5, 1, 0.03, 0.05, null, 'ui')) SFX.ui();
    }
  },
  // 切換鍵：依 lockCands 的順序換下一個
  cycleLock() {
    if (this.spectator) {
      const L = this.fp ? this.spectateList() : this.players.filter((x) => !x.dead);
      this.spectateIdx = (this.spectateIdx + 1) % Math.max(1, L.length);
      return;
    }
    if (this.player && this.player.dead && this.players && this.players.length > 1) {
      this.spectateIdx = (this.spectateIdx + 1) % this.players.length;
      return;
    }
    const p = this.player;
    if (!p || p.dead) return;
    if (this.topAim()) this.topSnapRelease(); // 切換鎖定時放開游標吸附
    let list = this.lockCands(p);
    // 面向游標：框裡的候選依離游標排序，而游標跟著目標走——照這個順序換只會在最近的兩台之間來回，改成依離機體的遠近
    if (this.topAim())
      list = list
        .map((e) => [e, (e.isProp ? 1e9 : 0) + e.pos.distanceTo(p.pos)])
        .sort((a, b) => a[1] - b[1])
        .map((a) => a[0]);
    if (!list.length) {
      p.lock = null;
      return;
    }
    const i = list.indexOf(p.lock);
    p.lock = list[(i + 1) % list.length];
    p.lockT = 0;
    if (this.topD4()) this.d4Cycle(p); // 暗黑式：換到的目標留著，直到擊破或離開畫面
    if (!SFX.aiPlay('lock_switch', 0.5, 1, 0.03, 0.05, null, 'ui')) SFX.ui();
  },

  // 俯視的傳統操作：游標離機體太近時方向會瞬間翻轉（上半身跟著甩），這時維持原本的瞄準方向
  cursorDead(p) {
    const dx = this.mouseWorld.x - p.pos.x,
      dz = this.mouseWorld.z - p.pos.z,
      R = p.model.height * 0.3;
    if (dx * dx + dz * dz >= R * R) return;
    this.mouseWorld.x = p.pos.x - Math.sin(p.aimYaw) * R;
    this.mouseWorld.z = p.pos.z - Math.cos(p.aimYaw) * R;
  },

  // ---------- player control ----------
  updatePlayer(dt) {
    const p = this.player,
      k = this.keys;
    p.mAssist = this.tut ? 'easy' : this.ctrl.meleeAssist || 'easy'; // 近戰輸入輔助（近戰訓練一律寬鬆）
    this.applySmartAttack(p, dt);
    if (p.dead) {
      p.move(dt, new THREE.Vector3(), false, false, false, null);
      return;
    }
    // mouse → world at player's height
    const d4 = this.topD4(); // 俯視的暗黑式（top-d4.js）：左鍵移動與交戰、鎖定只限畫面內
    if (!d4) this.d4Act = null;
    const byCam = this.camAim() || this.topAim(); // 瞄準點由鏡頭或俯視的游標決定（不做舊的自動瞄準）
    if (d4) {
      this.d4Input(p, dt);
    } else if (this.camAim()) {
      this.camAimInput(p, dt);
    } else if (this.topAim()) {
      this.topAimInput(p, dt); // 俯視的面向游標：游標、吸附、面向、鎖定（top-aim.js）
    } else {
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2((this.mouse.x / innerWidth) * 2 - 1, -(this.mouse.y / innerHeight) * 2 + 1),
        this.camera,
      );
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(p.pos.y + p.model.height * 0.5));
      ray.ray.intersectPlane(plane, this.mouseWorld) || this.mouseWorld.set(p.pos.x, p.pos.y, p.pos.z - 10);
      this.cursorDead(p);
      // lock-on
      this.autoLock(p);
    }
    // 俯視的傳統操作：瞄準點來自滑鼠游標或右搖桿時，上半身一律面向它、下半身照移動方向（2026-12-10）
    let cur = d4 ? this.d4Face : !byCam;
    if (d4) {
      // 暗黑式：游標、鎖定、移動都在 d4Input
    } else if (this.touchActive && byCam) this.padActive = true;
    else if (this.touchActive) {
      this.padActive = true;
      cur = false;
      if (!p.lock) {
        const dir =
          this.touchMove && this.touchMove.lengthSq() > 0.02
            ? this.touchMove.clone().normalize()
            : new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
        this.mouseWorld.copy(p.center()).addScaledVector(dir, 20);
      }
    } // 觸控：全自動瞄準（鎖定目標，否則移動方向）
    else if (byCam) {
      // 第一人稱／追尾：右搖桿轉鏡頭（camAimInput），瞄準點就是準星；俯視的面向游標：右搖桿＝游標（topAimInput）
    } else if (this.padAim && this.padAim.lengthSq() > 0.09) {
      this.mouseWorld.copy(p.center()).addScaledVector(this.padAim.clone().normalize(), 24);
      this.padAimT = 0.4;
    } // 右搖桿瞄準
    else if (this.padAimT > 0) {
      this.padAimT -= dt;
    } else if (this.padActive && !this.mouseMovedT && !p.lock) {
      const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      this.mouseWorld.copy(p.center()).addScaledVector(fwd, 20);
      cur = false; // 手把沒推右搖桿：沒有游標，照舊跑動時面向移動方向
    }
    if (this.ctrl.aim === 'auto' && !p.lock && !byCam && !d4) {
      const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      this.mouseWorld.copy(p.center()).addScaledVector(fwd, 20);
      cur = false;
    } // 自動瞄準：無鎖定時朝機體前方
    let aimPos0 = this.mouseWorld.clone();
    let aimEnt0 = null;
    if (p.lock) {
      const d = p.lock.pos.distanceTo(p.pos);
      const inRange = d < (p.air ? AIR.AAM_R : p.stats.lockRange);
      if (inRange) {
        // aim toward lock but let mouse steer slightly
        const lead = clamp(d / 95, 0, 0.9);
        aimPos0 = p.lock.center().addScaledVector(p.lock.vel, lead);
        aimEnt0 = p.lock;
      }
    }
    p.setAim(aimPos0);
    // movement (world axes; camera has fixed yaw)
    let wish = new THREE.Vector3(
      (this.act('right') ? 1 : 0) - (this.act('left') ? 1 : 0),
      0,
      (this.act('down') ? 1 : 0) - (this.act('up') ? 1 : 0),
    );
    if (wish.lengthSq() > 0) wish.normalize();
    if (this.padMove && this.padMove.lengthSq() > 0.04) {
      wish.copy(this.padMove);
      if (wish.length() > 1) wish.normalize();
    }
    if (this.touchMove && this.touchMove.lengthSq() > 0.02) {
      wish.copy(this.touchMove);
      if (wish.length() > 1) wish.normalize();
    }
    // 方向派生看按鍵本身的方向（上＝前、下＝後、左右＝側；近戰訓練的示範從世界方向換回按鍵）
    if (this.tutVirt && this.tutVirt.wish && this.tutVirt.wish.lengthSq() > 0.01) {
      const [ax, az] = this.tutAxes(this.tutVirt.wish.clone().normalize());
      p.inKey = this.meleeInKey(ax, az);
    } else if (d4) {
      p.inKey = this.d4InKey; // 暗黑式：WASD 只給方向派生
      wish.copy(this.d4Wish);
    } else p.inKey = this.meleeInKey(wish.x, wish.z);
    if (p.air) this.airInput(p, wish); // 空域：推力與橫移照按鍵本身（game/air.js）
    if (!d4 && this.moveRelOn() && wish.lengthSq() > 0) {
      const yy = this.moveYaw(p); // 追尾＝鏡頭、俯視的面向游標＝往游標（top-aim.js）
      const fwd = new THREE.Vector3(-Math.sin(yy), 0, -Math.cos(yy)),
        right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      wish = fwd.multiplyScalar(-wish.z).add(right.multiplyScalar(wish.x)).normalize();
    } // 機體相對方向
    if (this.tutVirt && this.tutVirt.wish) wish = this.tutVirt.wish.clone(); // 近戰訓練的示範（game/tutorial.js）
    const qb = this.act('qb');
    if (qb && !d4) {
      this.down[this.keymap.qb] = false; // 暗黑式的 QB 模式是按住（d4Act 給脈衝）
    }
    if (this.fp) {
      p.fpFace = true;
      p.aimYaw = this.fpYaw;
      p.aimPitch = this.fpPitch;
    } else p.fpFace = this.chase || this.topAim() || !!p.air || cur; // 追尾、俯視：機體面向準星／游標（瞄準方向由 setAim 決定）
    if (this.kickEdge()) p.kickQ = true; // 踢擊（entities/mech-kick.js）
    // 空域：右搖桿推到底＝急轉彎（game/air.js 的 airStickTurn）
    p.move(dt, wish, this.act('jump') || !!(p.air && this.airStickG), qb, this.act('ab'), p.lock);
    // weapons
    const aimR = this.chase ? this.mouseWorld.clone() : this.reticlePoint(p);
    this.aimRet = aimR;
    p.pwMode = this.ctrl.chargeMode === 'hold' ? 'hold' : 'auto'; // 蓄力射擊的方式（data/charge.js）
    p.arOn = this.ctrl.activeReload !== 'off'; // 主動裝填（data/feel.js）
    const fireSlot = (slot, held) => {
      const w = p.weapons[slot];
      const isBeam = w.def.type === 'laser' || w.def.type === 'empbeam';
      let aimPos = aimPos0,
        aimEnt = aimEnt0;
      if (isBeam) {
        if (this.camAim() && !(this.chase && p.lock && !p.lock.dead)) {
          aimPos = aimR;
          aimEnt = null;
        } else if (p.lock && !p.lock.dead && p.lock.pos.distanceTo(p.pos) < p.stats.lockRange) {
          aimPos = p.lock.center();
          aimEnt = p.lock;
        } else {
          aimPos = aimR;
          aimEnt = null;
        }
      }
      p.arInput(slot, held); // 主動裝填：換彈中按開火鍵（mech-feel.js）
      if (p.pwInput(slot, held, dt, aimPos, aimEnt)) return; // 蓄力射擊的按住蓄力（mech-charge.js）
      if (w.def.type === 'laser' && w.def.chargeT > 0 && held && !w.charging && w.cd <= 0) SFX.charge(null);
      if (
        !this.ctrl.holdFire &&
        w.def.type !== 'melee' &&
        w.def.type !== 'empbeam' &&
        !(w.def.type === 'laser' && w.def.chargeT > 0)
      ) {
        const key = 'press_' + slot;
        if (held && !this[key]) {
          this[key] = true;
          if (p.fire(slot, aimPos, aimEnt)) this.playerFiredAt = 0.3;
        }
        if (!held) this[key] = false;
        return;
      }
      if (w.def.type === 'melee') {
        const key = 'press_' + slot;
        if (held && !this[key]) {
          this[key] = true;
          if (p.fire(slot, aimPos, aimEnt)) this.playerFiredAt = 0.3;
        }
        if (!held) this[key] = false;
        p.meleeHeld(slot, held, dt, !!this.tut || this.ctrl.exec !== 'off'); // 長按＝處決（docs/melee-combo-design.md）
        return;
      }
      if (w.def.type === 'laser' && w.def.chargeT > 0) {
        if (held) {
          if (w.cd <= 0) {
            w.charging = true;
            w.charge += dt;
            if (w.charge >= w.def.chargeT + 0.05) {
              /* hold at full */ w.charge = w.def.chargeT + 0.05;
            }
          }
        } else if (w.charging) {
          p.fire(slot, aimPos, aimEnt);
          this.playerFiredAt = 0.3;
        }
        return;
      }
      if (held) {
        if (p.fire(slot, aimPos, aimEnt)) this.playerFiredAt = 0.3;
      }
    };
    fireSlot('rarm', this.act('fireR'));
    fireSlot('larm', this.act('fireL'));
    fireSlot('lback', this.act('backL'));
    fireSlot('rback', this.act('backR'));
    if (p.air) this.airPlayerTick(p, dt); // 空域：內建的空戰導彈、導彈警報（game/air.js）
    if (this.playerFiredAt > 0) this.playerFiredAt -= dt;
  },
});
