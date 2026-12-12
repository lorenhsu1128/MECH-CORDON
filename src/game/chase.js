// ============================================================
//  CHASE VIEW — 追尾視角（機戰傭兵6）：鏡頭在機體後上方、自由轉動；機體依速度在畫面上偏移（鏡頭落後）；
//  畫面中央的鎖定框自動鎖定、目標輔助（鏡頭跟著目標、甩動換目標）、準星周圍的 HUD
//  視角：this.fp（第一人稱）、this.chase（追尾），兩者都不是＝俯視。鏡頭方向共用 fpYaw／fpPitch。
// ============================================================
import { SFX } from '../audio/audio.js';
import { angLerp, clamp, lerp, rnd } from '../core/math.js';
import { DS, MS } from '../core/scale.js';
import { CHASE_FOV, FP_FOV, TP_FOV } from './constants.js';
import { Game } from './game.js';

const VIEWS = ['top', 'chase', 'fp'];
const VIEW_NAME = { top: '俯視視角', chase: '追尾視角', fp: '第一人稱視角' };
const PITCH_MIN = -0.85,
  PITCH_MAX = 0.75;
const LOST_T = 0.35; // 鎖定的目標離開鎖定框多久後換目標

Object.assign(Game.prototype, {
  // 鏡頭決定瞄準方向（第一人稱與追尾）
  camAim() {
    return !!(this.fp || this.chase);
  },
  viewName() {
    return this.fp ? 'fp' : this.chase ? 'chase' : 'top';
  },
  // 切換視角（quiet：不顯示訊息）
  setView(v, quiet) {
    if (!VIEWS.includes(v)) v = 'top';
    const cur = this.viewName();
    if (cur === v) return;
    if (!quiet) {
      this.viewTrStart(cur, v); // 運鏡與 HUD 的交叉淡化（view-tr.js），要在換旗標之前記下舊鏡頭
      // 主線：同一次出擊換區段時沿用玩家切的視角（viewReset）
      const so = this.camp || this.campC;
      if (so) so.view = v;
    }
    const p = this.player;
    if (cur === 'top' && p) {
      this.fpYaw = p.aimYaw !== undefined ? p.aimYaw : p.yaw;
      this.fpPitch = 0;
    }
    if (v === 'chase') this.fpPitch = clamp(this.fpPitch || 0, PITCH_MIN, PITCH_MAX);
    this.gazeHeadReset();
    this.fp = v === 'fp';
    this.chase = v === 'chase';
    this.lookReset(); // 環視歸零（look.js）
    this.camera.fov = this.fp ? FP_FOV : this.chase ? this.chaseFov() : this.tpFov();
    this.camera.updateProjectionMatrix();
    if (this.camScratch) {
      this.camScratch.fov = this.tpFov();
      this.camScratch.updateProjectionMatrix();
    }
    if (!this.fp) this.fpShow();
    this.chLag = null;
    this.chDist = null;
    this.topAimReset(); // 俯視的面向游標（top-aim.js）
    this.lockLostT = 0;
    if (v !== 'chase') this.assist = false;
    document.body.classList.toggle('chaseView', this.chase);
    if (v !== 'top') {
      if (!this.spectator && !this.touchActive) {
        try {
          // 不是使用者的操作觸發時（遠程訓練的追尾視角那一步）會被拒絕：Promise 的拒絕也接住
          const r = this.canvas.requestPointerLock();
          if (r && r.catch) r.catch(() => {});
        } catch (e) {}
      }
    } else if (document.pointerLockElement) {
      try {
        document.exitPointerLock();
      } catch (e) {}
    }
    if (!quiet) this.flashMsg(VIEW_NAME[v] + `（${this.viewKeyLabel()} 切換）`, 0xffb020, 1.2);
  },
  // 切換視角的按鍵（依目前的裝置與改過的按鍵）
  viewKeyLabel() {
    if (this.touchActive) return '「視角」';
    if (this.padActive && this.padConnected) return this.padLabel(this.padmap.view) || '—';
    return this.keyLabel(this.keymap.view) || '—';
  },
  // V：俯視 → 追尾 → 第一人稱 → 俯視
  cycleView() {
    // 空域：追尾 ↔ 第一人稱（沒有俯視）
    if (this.airMode) return this.setView(this.fp ? 'chase' : 'fp');
    const i = VIEWS.indexOf(this.viewName());
    this.setView(VIEWS[(i + 1) % VIEWS.length]);
  },
  // 出擊時：回到設定的預設視角；主線的同一次出擊換區段時沿用玩家切的視角（setView 記在 camp／campC 的 view）
  viewReset() {
    this.viewTr = null;
    this.gazeHeadReset();
    this.topAimReset();
    this.fp = false;
    this.chase = false;
    this.assist = false;
    this.lookReset();
    this.fpShow();
    this.camera.fov = this.tpFov();
    this.camera.updateProjectionMatrix();
    document.body.classList.remove('chaseView');
    const so = this.camp || this.campC;
    const keep = so && VIEWS.includes(so.view) ? so.view : null;
    const v = this.airMode
      ? keep === 'fp' || (!keep && this.ctrl.airView === 'fp')
        ? 'fp'
        : 'chase' // 空域：追尾或第一人稱（設定「空域的視角」ctrl.airView）
      : keep
        ? keep
        : this.ctrl.view === 'fps'
          ? 'fp'
          : this.ctrl.view === 'chase'
            ? 'chase'
            : 'top';
    if (v !== 'top') this.setView(v, true);
  },
  chaseFov() {
    return this.ctrl.chaseFov || CHASE_FOV;
  },
  // 目標輔助：鏡頭自動跟著鎖定的目標（觸控一律開啟）
  assistOn() {
    // 觸控：推右搖桿（或空域的射擊鍵）轉向時讓出優先權，放開 0.8 秒後恢復（input.js 的 touchSteering）
    // 空域：手把的右搖桿推著時也讓開（右搖桿直接控制機首）
    if (this.airMode && this.padAim && this.padAim.lengthSq() > 0.09) return false;
    return !!(this.chase && (this.assist || (this.touchActive && !this.touchSteering())));
  },
  toggleAssist() {
    if (!this.chase || this.spectator) return;
    this.assist = !this.assist;
    if (!SFX.aiPlay('assist_toggle', 0.5, this.assist ? 1.1 : 0.9, 0.02, 0.05, null, 'ui')) SFX.ui();
    this.flashMsg(this.assist ? '目標輔助 ON' : '目標輔助 OFF', 0xffb020, 0.9, {
      k: 'sys',
      m: this.assist ? 'TARGET ASSIST' : 'ASSIST OFF',
    });
  },
  // 鏡頭轉動（滑鼠、觸控拖曳、右搖桿的增量，像素／每格的量）；目標輔助中改成甩動換目標
  camTurn(dx, dy, s) {
    const p = this.player;
    if (this.lookTurn(dx * s, dy * s * (this.ctrl.invY ? -1 : 1))) return; // 環視（look.js：第一人稱與追尾）
    if (this.assistOn() && p && p.lock && !p.lock.dead) {
      const now = performance.now();
      if (!this.flickT || now - this.flickT > 250) {
        this.flickT = now;
        this.flickX = 0;
      }
      this.flickX += dx;
      if (Math.abs(this.flickX) > 90) {
        this.chaseFlick(Math.sign(this.flickX));
        this.flickX = 0;
        this.flickT = now + 200; // 甩一次換一個
      }
      return;
    }
    const inv = this.ctrl.invY ? -1 : 1;
    this.fpYaw -= dx * s;
    const al = this.airPitchLim(),
      lo = al ? -al : this.chase ? PITCH_MIN : -1.1,
      hi = al || (this.chase ? PITCH_MAX : 0.9);
    this.fpPitch = clamp(this.fpPitch - dy * s * inv, lo, hi);
  },
  // 每格的瞄準輸入（第一人稱／追尾；單機 updatePlayer 與客機 buildLocalInput 共用）
  camAimInput(p, dt) {
    const pa = this.padAim && this.padAim.lengthSq() > 0.09 ? this.padAim : null;
    const air = this.airMode && p.air;
    this.airStickG = false;
    if (pa) {
      if (
        this.lookTurn(
          pa.x * dt * 2.6 * (this.ctrl.sens || 1),
          pa.z * dt * 1.8 * (this.ctrl.sens || 1) * (this.ctrl.invY ? -1 : 1),
        )
      ) {
        // 環視（look.js）：右搖桿轉頭（空域也一樣，機首不動）
      } else if (air)
        this.airStickTurn(p, pa.x, pa.z, dt); // 空域：右搖桿直接控制機首（game/air.js）
      else if (this.assistOn() && p.lock && !p.lock.dead) {
        if (Math.abs(pa.x) > 0.75) {
          if (!this.padFlick) this.chaseFlick(Math.sign(pa.x));
          this.padFlick = true;
        } else this.padFlick = false;
      } else {
        const sn = this.ctrl.sens || 1;
        const inv = this.ctrl.invY ? -1 : 1;
        this.fpYaw -= pa.x * dt * 2.6 * sn;
        const al = this.airPitchLim(),
          lo = al ? -al : this.chase ? PITCH_MIN : -1.1,
          hi = al || (this.chase ? PITCH_MAX : 0.9);
        this.fpPitch = clamp(this.fpPitch - pa.z * dt * 1.8 * sn * inv, lo, hi);
      }
    } else this.padFlick = false;
    if (this.rsHoldT > 0) this.rsHoldT -= dt;
    // 觸控的右搖桿：推的幅度用指數曲線（小推微調、推到底快轉）
    const ta = !pa && this.touchAimVec();
    const tl =
      ta &&
      this.lookHeld() &&
      this.lookTurn(
        ta.x * dt * 2.6 * (this.ctrl.sens || 1),
        ta.z * dt * 1.8 * (this.ctrl.sens || 1) * (this.ctrl.invY ? -1 : 1),
      ); // 觸控的「環視」鍵開著：右搖桿轉頭（look.js）
    if (tl) {
      // 已經轉頭
    } else if (ta && air) this.airStickTurn(p, ta.x, ta.z, dt);
    else if (ta) {
      const m = ta.length(),
        k = Math.pow(m, 1.7) / Math.max(m, 1e-3);
      const sn = this.ctrl.sens || 1;
      const inv = this.ctrl.invY ? -1 : 1;
      this.fpYaw -= ta.x * k * dt * 2.6 * sn;
      const al = this.airPitchLim(),
        lo = al ? -al : this.chase ? PITCH_MIN : -1.1,
        hi = al || (this.chase ? PITCH_MAX : 0.9);
      this.fpPitch = clamp(this.fpPitch - ta.z * k * dt * 1.8 * sn * inv, lo, hi);
    }
    // 頭部延伸視角（game/gaze.js）：偏移模式＝頭轉幾度鏡頭多看幾度、速度模式＝頭偏著鏡頭就一直轉（空域除外）
    this.gazeHeadApply(p, dt, this.chase ? PITCH_MIN : -1.1, this.chase ? PITCH_MAX : 0.9, air);
    if (this.fp && !air) {
      const look = this.fpLookDir(this.fpYaw, this.fpPitch);
      this.mouseWorld.copy(this.fpEye(p)).addScaledVector(look, 40 * this.camK());
    } else this.mouseWorld.copy(this.chaseReticle(p)); // 空域的第一人稱也用 airReticle
    this.autoLock(p);
  },
  // 鏡頭繞著的點（機體頭部附近）
  chasePivot(ent) {
    const h = (ent.model && ent.model.height) || 4.5;
    return ent.pos.clone().add(new THREE.Vector3(0, h * 0.95, 0));
  },
  // 追尾鏡頭：ent＝跟著的機體；yaw／pitch＝鏡頭方向
  chaseCamera(ent, dt, yaw, pitch) {
    const me = ent === this.player && !this.spectator;
    if (me) this.hmTick(ent, dt, yaw, pitch); // HUD 的動態（hud-motion.js）
    // 環視（look.js）：鏡頭的方向＝瞄準＋環視的偏移；瞄準的射線另外記在 chAimO／chAimD（chaseReticle 用）
    const aimDir = this.fpLookDir(yaw, pitch);
    if (me) {
      const o = this.lookTick(dt);
      if (o.yaw || o.pitch) {
        yaw += o.yaw;
        pitch = this.lookChasePitch(pitch + o.pitch);
      }
    }
    if (this.airMode && ent.air) {
      this.airCamera(ent, dt, yaw, pitch); // 空域（game/air.js）
      this.chaseAimSet(aimDir, yaw, pitch);
      return;
    }
    const w = this.world;
    const h = (ent.model && ent.model.height) || 4.5;
    const look = this.fpLookDir(yaw, pitch);
    const fwd = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw));
    const right = new THREE.Vector3(-fwd.z, 0, fwd.x);
    // 速度偏移：鏡頭落後機體，所以往右移動時機體往畫面右邊、往上時往上、往前衝時變遠
    const sw = this.ctrl.chaseSway === undefined ? 1 : this.ctrl.chaseSway;
    const v = ent.vel || new THREE.Vector3();
    const qk = ent.qbT > 0 ? 1.25 : 1;
    // 速度與機體都放大了（DS、MS），係數不變、上限乘 MS
    const tR = clamp(v.dot(right) * 0.11 * qk, -3 * MS, 3 * MS) * sw,
      tU = clamp(v.y * 0.09, -1.8 * MS, 1.8 * MS) * sw,
      tF = clamp(v.dot(fwd) * 0.12 * qk, -2.5 * MS, 5 * MS) * sw;
    const L = this.chLag || (this.chLag = { r: tR, u: tU, f: tF });
    const kk = Math.min(1, dt * 4.5);
    L.r = lerp(L.r, tR, kk);
    L.u = lerp(L.u, tU, kk);
    L.f = lerp(L.f, tF, kk);
    const pivot = this.chasePivot(ent)
      .addScaledVector(right, -L.r)
      .add(new THREE.Vector3(0, -L.u, 0))
      .addScaledVector(fwd, -L.f);
    // 距離：機體身高的 2.4 倍；大型目標近時拉遠
    let dist = Math.max(8 * MS, h * 2.4) * (this.ctrl.chaseDist || 1) * (this.chaseUser || 1);
    const lk = ent.lock && !ent.lock.dead ? ent.lock : null;
    if (lk && lk.model && (lk.model.height || 0) > h * 1.8 && lk.pos.distanceTo(ent.pos) < 40 * this.camK())
      dist *= 1.3;
    const up = h * 0.32;
    // 撞牆拉近：從機體往鏡頭的方向步進，碰到地形或物件就停在前面
    const from = pivot.clone().add(new THREE.Vector3(0, up * 0.5, 0));
    const back = look.clone().multiplyScalar(-1);
    const near = w.obstacles.filter(
      (o) => Math.abs(o.x - from.x) < dist + 12 * MS && Math.abs(o.z - from.z) < dist + 12 * MS,
    );
    const hit = (q) => {
      if (q.y < w.terrainHeight(q.x, q.z) + 0.4 * MS) return true;
      for (const o of near) {
        if (o.kind === 'box') {
          if (
            Math.abs(q.x - o.x) < o.w / 2 + 0.3 * MS &&
            Math.abs(q.z - o.z) < o.d / 2 + 0.3 * MS &&
            q.y < o.top &&
            q.y > o.y
          )
            return true;
        } else if (
          o.r > 1 &&
          Math.hypot(q.x - o.x, q.z - o.z) < o.r &&
          q.y < w.terrainHeight(o.x, o.z) + o.r * 2
        )
          return true;
      }
      return false;
    };
    let dWant = dist;
    for (let s = 1.5 * MS; s <= dist; s += 0.5 * MS) {
      const q = from
        .clone()
        .addScaledVector(back, s)
        .add(new THREE.Vector3(0, (up * 0.5 * s) / dist, 0));
      if (hit(q)) {
        dWant = Math.max(2.2 * MS, s - 0.6 * MS);
        break;
      }
    }
    const cur = this.chDist || dWant;
    this.chDist = lerp(cur, dWant, Math.min(1, dt * (dWant < cur ? 18 : 3)));
    const pos = pivot
      .clone()
      .addScaledVector(look, -this.chDist)
      .add(new THREE.Vector3(0, up, 0));
    const fl = w.terrainHeight(pos.x, pos.z) + 0.6 * MS;
    if (pos.y < fl) pos.y = fl;
    // 速度感：高速時視角加寬
    const spd = Math.hypot(v.x, v.z);
    const fov = this.chaseFov() + clamp((spd / this.camK() - 14) * 0.3, 0, 9) * Math.min(1, sw + 0.3);
    this.chFov = lerp(this.chFov || fov, fov, Math.min(1, dt * 4));
    if (Math.abs(this.camera.fov - this.chFov) > 0.05) {
      this.camera.fov = this.chFov;
      this.camera.updateProjectionMatrix();
    }
    if (this.camShake > 0) {
      this.camShake -= dt;
      const a = Math.min(1, this.camShake * 4) * 0.5 * MS;
      pos.x += rnd(-0.4, 0.4) * a;
      pos.y += rnd(-0.25, 0.25) * a;
      pos.z += rnd(-0.4, 0.4) * a;
    }
    this.camKickTick(pos, dt, 0.5 * MS); // 近戰命中的鏡頭推動（juice.js）
    this.camera.position.copy(pos);
    this.camera.lookAt(pos.clone().add(look));
    this.camera.updateMatrixWorld();
    this.chaseAimSet(aimDir, yaw, pitch);
    this.camTarget.copy(ent.pos);
    this.camExtra = 14 * this.camK(); // 霧往外推（看得比俯視遠）
    const sc = ent.pos.clone().addScaledVector(fwd, 22 * this.camK());
    sc.y = ent.pos.y;
    this.sunFit(sc, 80 * this.camK(), 90 * this.camK()); // 陰影範圍貼合畫面（camera.js）：地平線方向的陰影最遠 270 m（再近的話遠處大甲板底下會亮一條）
    const c = ent.center();
    const pts = [c, c.clone().setY(ent.pos.y + h * 0.95), c.clone().setY(ent.pos.y + 0.4 * MS)];
    // 擋住的物件淡出；鏡頭離機體很近，不顯示透視輪廓（機體自己的零件互相遮住也會變成輪廓）
    const occ = w.updateOcclusion(pos, c, dt, pts);
    const fade = w.fadeMeshes(pos, pts, dt, this.occEvery());
    this.camXray(ent, false, dt);
    this.camCut(ent, (occ || fade) && !ent.dead, dt);
    this.rangeRing.visible = false;
  },
  // 瞄準的射線（環視時和鏡頭不同）：鏡頭位置＝繞著機體的點－方向×距離，所以沒有環視時的位置＝
  // 鏡頭位置＋(鏡頭方向－瞄準方向)×距離
  chaseAimSet(aimDir, yaw, pitch) {
    const cam = this.camera;
    if (!this.chAimO) {
      this.chAimO = new THREE.Vector3();
      this.chAimD = new THREE.Vector3();
    }
    this.chAimD.copy(aimDir);
    const camDir = this.fpLookDir(yaw, pitch);
    this.chAimO.copy(cam.position).addScaledVector(camDir.sub(aimDir), this.chDist || 0);
  },
  // 鏡頭自動轉向：近戰中的對象，或目標輔助的鎖定目標
  chaseAssistTick(p, dt) {
    let foe = null;
    if (p.melee.active && p.melee.target && !p.melee.target.dead) foe = p.melee.target;
    const lk = p.lock && !p.lock.dead ? p.lock : null;
    const tgt = foe || (this.assistOn() ? lk : null);
    if (!tgt) return;
    const d = tgt.center().sub(this.camera.position);
    const wy = Math.atan2(-d.x, -d.z);
    const al = this.airPitchLim();
    const wp = clamp(Math.atan2(d.y, Math.hypot(d.x, d.z)), al ? -al : PITCH_MIN, al || PITCH_MAX);
    const k = Math.min(1, dt * (foe ? 6 : 5));
    this.fpYaw = angLerp(this.fpYaw, wy, k);
    this.fpPitch = lerp(this.fpPitch, wp, k);
  },
  // 準星所指的世界點：從鏡頭沿畫面中央往前，略過機體前方，碰到地形或物件就停；沒碰到取 480 m
  chaseReticle() {
    if (this.airMode) return this.airReticle(); // 空域（game/air.js）
    const w = this.world;
    const o = new THREE.Vector3(),
      dir = new THREE.Vector3();
    this.aimRay(o, dir); // 環視時照瞄準方向，不是鏡頭（look.js）
    const s0 = (this.chDist || 10 * MS) + 2 * MS;
    let prev = o.clone().addScaledVector(dir, s0);
    for (let s = s0; s <= 160 * this.camK(); s += 1.5 * MS) {
      const q = o.clone().addScaledVector(dir, s);
      if (q.y < w.terrainHeight(q.x, q.z) || w.hitsWorld(q)) return prev;
      prev = q;
    }
    return prev;
  },
  // 目標在不在鎖定框裡（觸控的自動攻擊，input.js）
  inLockBox(p, e) {
    const v = e.center().project(this.camera);
    if (v.z > 1) return false;
    const b = this.lockBox(p);
    const o = this.lockBoxCenter();
    return (
      Math.abs(v.x * innerWidth * 0.5 - (o.x - innerWidth / 2)) < b.hw &&
      Math.abs(v.y * innerHeight * 0.5 - (innerHeight / 2 - o.y)) < b.hh
    );
  },
  // 鎖定框（畫面中央；火控的中距離輔助越高框越大）：回傳像素的半寬、半高
  lockBox(p) {
    const fcs = p && p.stats && p.stats.parts && p.stats.parts.fcs;
    const a = fcs && fcs.assist ? fcs.assist[1] : 0.6;
    const H = innerHeight;
    const hw = H * (0.17 + 0.1 * a);
    return { hw, hh: hw * 0.78 };
  },
  // 鎖定框裡的敵人，依離準星的遠近（框的中心：追尾＝畫面中央，俯視的面向游標＝準星，lockBoxCenter）
  chaseLockCands(p, reach) {
    const bx = this.lockBox(p);
    const o = this.lockBoxCenter(),
      ox = o.x - innerWidth / 2,
      oy = innerHeight / 2 - o.y;
    const out = [];
    for (const e of this.lockPool(p)) {
      if (e.dead || e.noLock) continue;
      if (e.pos.distanceTo(p.pos) > reach) continue;
      const v = e.center().project(this.camera);
      if (v.z <= -1 || v.z >= 1) continue;
      const dx = ((v.x * innerWidth) / 2 - ox) / bx.hw,
        dy = ((v.y * innerHeight) / 2 - oy) / bx.hh;
      if (Math.abs(dx) > 1 || Math.abs(dy) > 1) continue;
      out.push({ e, k: Math.hypot(dx, dy) });
    }
    return out;
  },
  // 追尾的自動鎖定：框裡沒有鎖定中的目標一段時間就換（目標輔助中保持）
  chaseAutoLock(p) {
    const now = performance.now();
    const all = this.lockCands(p);
    const c = all.filter((e) => !e.isTrap); // 陷阱的弱點只用切換鎖定或點選（devices-traps.js）
    // Boss 離開鎖定框：旁邊沒有別的目標時照樣鎖著（攻擊距離的 1.5 倍內，player.js 的 autoLock）
    const keepBoss = p.lock && p.lock.isBoss && !c.some((e) => e !== p.lock);
    // 追尾的環視中（look.js）：鏡頭轉開了，鎖定的目標離開框也不換
    const lookHold = this.chase && this.lookOn();
    if (p.lock && !all.includes(p.lock) && !this.assistOn() && !this.gazeHolds(p) && !keepBoss && !lookHold) {
      if (!this.lockLostT) this.lockLostT = now;
      if (now - this.lockLostT > LOST_T * 1000) {
        p.lock = c[0] || null;
        this.lockLostT = 0;
      }
    } else this.lockLostT = 0;
    if (!p.lock) p.lock = c[0] || null;
  },
  // 目標輔助中甩動：換到畫面上往那個方向最近的目標（攻擊距離內、鏡頭前方）
  chaseFlick(dir) {
    const p = this.player;
    if (!p || !p.lock) return;
    const reach = this.lockReach(p);
    const x0 = p.lock.center().project(this.camera).x;
    let best = null,
      bd = 1e9;
    for (const e of this.lockPool(p)) {
      if (e.dead || e.noLock || e === p.lock || e.pos.distanceTo(p.pos) > reach) continue;
      const v = e.center().project(this.camera);
      if (v.z >= 1) continue;
      const dx = (v.x - x0) * dir;
      if (dx <= 0.02) continue;
      if (dx < bd) {
        bd = dx;
        best = e;
      }
    }
    if (best) {
      p.lock = best;
      p.lockT = 0;
      if (!SFX.aiPlay('lock_switch', 0.5, 1, 0.03, 0.05, null, 'ui')) SFX.ui();
    }
  },
  // ---------- HUD：準星、鎖定框、四把武器、EN／ACS、目標資訊 ----------
});
