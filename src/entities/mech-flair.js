// ============================================================
//  人形機甲的情境動作（docs/mech-flair-design.md）：依機體自己的狀態與周圍的環境決定動作層要演什麼——
//  機型的個性、落地的變化（高速落地接滑行、重落地的三點著地、推進中落地的翻滾）、地面材質的步態、
//  槍口頂到牆時舉槍、靠牆時側身貼著、戰鬥待機的警戒掃視、連射之後甩槍散熱、沒彈時敲槍、低 AP 的跛行、
//  收尾姿勢（區段清除、Boss 擊破、處決結束：房主決定、flp 事件給客機）、刀劍的拔刀與收刀…
//  flairAnim 每格由 animExtra 呼叫（房主的 move 與客機的 remoteUpdate 都會到），回傳 animateMech 的 st.fl／st.pc。
//  只用每一端都有的資料（位置、速度、落地）算，所以不同步；特效一律用不轉送的（emitPreset、crater）。
// ============================================================
import { clamp } from '../core/math.js';
import { usesAmmo } from '../data/parts.js';
import { emitPreset } from '../fx/presets.js';
import { MS } from '../core/scale.js';
import { FLAIR_CLIPS } from '../render/flair-clips.js';
import { MB_CLIPS } from '../render/mb-clips.js';
import { MechEntity } from './mech-entity.js';

const _p = new THREE.Vector3(),
  _s = new THREE.Vector3();
// 自動化測試與截圖工具（scripts/flair-shots.js 的 --set）：直接改片段的數值試姿勢
if (typeof window !== 'undefined' && /[?&]test\b/.test(window.location.search)) {
  window.__flairClips = FLAIR_CLIPS;
  window.__mbClips = MB_CLIPS;
}
// 落地的速度門檻（landV：舊尺度的 m/s；二足從跳躍的最高點落下約 19、逆足約 27）
const ROLL_V = 16, // 推進／QB 中落地：翻滾
  SLIDE_V = 10, // 高速落地：接滑行
  HARD_V = 31, // 幾乎垂直的重落地：三點著地
  ROLL_CD = 2.5, // 翻滾的間隔（秒；連續落地時其餘的接滑行）
  SENSE_DT = 0.15, // 環境的偵測間隔（秒）
  VENT_T = 1.6, // 連射多久之後停手會甩槍散熱（秒）
  VENT_CD = 6, // 甩槍的間隔
  SCAN_R = 150, // 警戒掃視：這個距離（舊尺度的公尺）內有敵人
  LOW_AP = 0.25, // 低 AP 的跛行（AP 比例）
  SHEATH_T = 4.5, // 刀劍停手多久收刀（秒）
  FIN_WAIT = 3, // 收尾姿勢：在空中、還在出招時最多等幾秒
  FADE_IN = 0.2, // 動作工坊的片段（direct）：開頭這麼多秒用彈簧從原本的姿勢接過去，之後才直接套角度
  IDLE_T = 3, // 站著不動多久開始播待機的換重心（秒）
  ROOT_K = 9.72 / 1.75; // 片段的根節點路線（人體尺度的公尺）→ 機甲（9.72 m 高）
// 沒有片段在播，或在播的是待機、轉身、跛行（flairLoops；短動作可以插隊）
const pcFree = (F) => !F.pc || !!F.pc.kind;
// 根節點路線 [[進度, 往前, 往右, 轉向], …] 在進度 ph 的值（線性內插）
function rootAt(path, ph, out) {
  let i = 0;
  while (i < path.length - 2 && path[i + 1][0] < ph) i++;
  const a = path[i],
    b = path[Math.min(path.length - 1, i + 1)];
  const u = b[0] > a[0] ? clamp((ph - a[0]) / (b[0] - a[0]), 0, 1) : 0;
  for (let n = 1; n < 4; n++) out[n - 1] = a[n] + (b[n] - a[n]) * u;
  return out;
}
const _ra = [0, 0, 0],
  _rb = [0, 0, 0];
const ARMS = ['l', 'r'];
// 這把武器是槍（舉槍、甩槍、敲槍用）
const isGun = (w) =>
  !!(w && !w.dropped && w.def && !['none', 'melee', 'shield'].includes(w.def.type) && w.def.id !== 'w_fist');

Object.assign(MechEntity.prototype, {
  // 人形（二足、逆足）的機甲才有
  flairOn() {
    const m = this.model;
    return !!(
      m &&
      !m.vehicle &&
      !this.isProp &&
      !this.opts.modelKind &&
      (m.type === 'biped' || m.type === 'reverse') &&
      m.legs &&
      m.legs.length &&
      m.lift
    );
  },
  // 機型的個性 [輕量, 重裝, 逆足]（0～1）：看腳部零件，其他的看整台的重量；外殼的機體有自己的運動，不套
  flairKind() {
    if (this.opts.shell || this.model.mot) return null;
    const legs = this.asm && this.asm.legs;
    const h = clamp((((this.stats && this.stats.weight) || 26000) - 18000) / 24000, 0, 1);
    const rv = this.model.type === 'reverse' ? 1 : 0;
    // 輕量只看腳部零件（標準的機體本來就不重，照重量會全部變成輕量）；重裝另外看整台的重量
    const lt = legs === 'l_bp2' ? 1 : 0;
    const hv = legs === 'l_hv' ? 1 : rv || lt ? 0 : clamp((h - 0.6) / 0.3, 0, 1) * 0.8;
    return lt || hv || rv ? [lt, hv, rv] : null;
  },
  flairAnim() {
    let F = this.fla;
    if (F === undefined || (F && F.model !== this.model))
      F = this.fla = this.flairOn()
        ? {
            model: this.model,
            t0: this.t,
            land0: this.landT === undefined ? 9 : this.landT, // 換模型時不把上一次的落地再算一次
            n: 0,
            rollT: 9,
            skT: 0,
            skE: 0,
            pc: null,
            fl: {
              pk: this.flairKind(),
              skid: null,
              surf: { w: 0, ice: 0, deep: 0 }, // 地面材質：涉水的深度（0～1）、冰面、深雪／沙
              wall: [0, 0], // 槍口頂到牆（[左, 右]）
              lean: 0, // 待機時旁邊的牆（-1 左、1 右）
              scan: 0, // 戰鬥待機的警戒掃視
              low: 0, // 低 AP（0～1）
              lowS: (this.id || 0) % 2 ? 1 : -1, // 受傷的那一側（和 mech-damage.js 垂下的手同一側）
              hold: false, // 另一隻手空著：扶著受傷的手臂
              sh: [0, 0], // 刀劍收著（[左, 右]）
              sl: null, // 下坡滑降：[權重, 滑的方向和機體正面的夾角]（mech-terrain.js 的 slideLook）
            },
            bd: { l: false, r: false }, // 刀劍拔出來了
            bdT: { l: 0, r: 0 }, // 刀劍停手多久
            fin: null, // 等著播的收尾姿勢
            pt: Math.random() * SENSE_DT, // 偵測的計時（錯開）
            fa: { l: 0, r: 0 }, // 連續開火的時間
            gap: { l: 9, r: 9 }, // 停火多久
            ventT: 9,
            em: { l: this.flairDry('larm'), r: this.flairDry('rarm') }, // 沒彈（換模型時不重演）
            calmT: 0, // 沒開火、沒移動多久
            pcO: { clip: null, ph: 0, mirror: false, w: 1, mask: null, base: null, kind: null, y0: 0 },
            res: { fl: null, pc: null },
          }
        : null;
    if (!F) return null;
    const dt = clamp(this.t - F.t0, 0, 0.1);
    F.t0 = this.t;
    F.fl.skid = null;
    F.rollT += dt;
    // 落地的那一格（landT 歸零）
    const lt = this.landT === undefined ? 9 : this.landT;
    if (lt < F.land0 - 1e-6 && this.grounded) this.flairLand(F);
    F.land0 = lt;
    // 接滑行：腳下的塵土與火花
    if (F.skT > 0) {
      F.skT -= dt;
      F.skE -= dt;
      if (this.grounded && F.skE <= 0 && this.mvSurf) {
        F.skE = 0.05;
        this.mvSurf(_p.copy(this.pos), 0.5, 0.7);
      }
    }
    // 動作片段的進度
    const R = this.recoil,
      firing = !!(R && (R.l > 0.05 || R.r > 0.05));
    const P = F.pc;
    if (P) {
      P.t += dt * (P.spd || 1);
      const body = !P.clip.arms; // 只寫手臂的片段（甩槍、敲槍）：走路、跳起來照播，開火就中斷
      if (
        this.melee.active ||
        this.staggerT > 0 ||
        this.downed ||
        (body ? (!this.grounded || this.qbT > 0) && !P.clip.air : firing) // clip.air：空中、QB 中也照播（被彈回、翻越、蹬牆）
      )
        this.flairStop(F);
      else {
        if (body && this.moving && !P.clip.direct && P.t > P.T * 0.3) P.t += dt * 1.5; // 過了最低點之後有移動：加快站起來（動捕片段照原速）
        if (P.cut !== undefined && P.t > P.T * P.cut && this.wishIn)
          this.flairStop(F); // 過了 cut 之後要移動：交回操作（彈簧接回程式算的姿勢）
        else if (P.kind && this.flairLoopEnd(F, P, firing))
          this.flairStop(F); // 待機、轉身、跛行的結束條件
        else if (P.t >= P.T) {
          const nx = P.clip.next && this.flairClipOf(P.clip.next);
          if (P.clip.loop)
            P.t %= P.T; // 循環
          else if (nx)
            F.pc = { ...P, clip: nx, key: P.clip.next, t: P.t - P.T, T: nx.T || 1, fade: false }; // 動作串的下一段
          else F.pc = null;
        }
      }
    }
    F.calmT = firing || this.moving || !this.grounded ? 0 : F.calmT + dt;
    // 環境的偵測（離鏡頭遠、在畫面外的略過：lodIk）
    F.pt -= dt;
    if (F.pt <= 0) {
      F.pt = SENSE_DT;
      this.flairSense(F);
    }
    // 動作展示（game/lab-demo.js）：假裝站在某種地面、附近有敵人
    const FF = this.flairForce;
    if (FF) {
      const S = F.fl.surf;
      if (FF.surf) {
        S.w = FF.surf === 'water' ? 0.8 : 0;
        S.ice = FF.surf === 'ice' ? 1 : 0;
        S.deep = FF.surf === 'snow' ? 1 : 0;
      }
      if (FF.scan) F.fl.scan = F.calmT > 1.2 ? 1 : 0;
    }
    this.flairLoops(F, firing);
    this.flairArms(F, dt);
    this.flairBlades(F, dt);
    // 收尾姿勢：落地、出完招才播
    if (F.fin) {
      F.fin.t -= dt;
      if (F.fin.t <= 0) F.fin = null;
      else if (
        this.grounded &&
        !this.melee.active &&
        !this.staggerT &&
        !this.downed &&
        (pcFree(F) || F.pc.clip.arms)
      )
        this.flairFinGo(F);
    }
    F.res.fl = F.fl;
    F.res.pc = null;
    // 踢擊（mech-kick.js）：片段的進度照踢的時間，蓋過其他片段；客機照 kick 事件自己算時間
    const KK = this.kick;
    if (KK && KK.remote && (KK.t += dt) >= KK.T) this.kick = null;
    else if (KK && KK.clip && FLAIR_CLIPS[KK.clip]) {
      F.pc = null;
      F.pcO.clip = FLAIR_CLIPS[KK.clip];
      F.pcO.ph = clamp(KK.t / KK.T, 0, 1);
      F.pcO.mirror = false;
      F.pcO.w = 1;
      F.pcO.mask = F.pcO.base = F.pcO.kind = null;
      F.res.pc = F.pcO;
      return F.res;
    }
    // 落下攻擊（mech-terrain.js）：落下的姿勢（劍舉過頭）停在最後一格，落地之後換 plungeLand
    const PG = this.plunge;
    if (PG && PG.remote && this.remote && (PG.t += dt) > 4)
      this.plunge = null; // 沒收到落地的事件
    else if (PG) {
      F.pc = null;
      F.pcO.clip = FLAIR_CLIPS.plungeFall;
      F.pcO.ph = clamp(PG.t / FLAIR_CLIPS.plungeFall.T, 0, 1);
      F.pcO.mirror = !!PG.mirror;
      F.pcO.w = 1;
      F.pcO.mask = F.pcO.base = F.pcO.kind = null;
      F.res.pc = F.pcO;
      return F.res;
    }
    if (F.pc) {
      F.pcO.clip = F.pc.clip;
      F.pcO.ph = clamp(F.pc.t / F.pc.T, 0, 1);
      F.pcO.mirror = F.pc.mirror;
      F.pcO.w = F.pc.fade ? clamp(F.pc.t / FADE_IN, 0, 1) : 1;
      F.pcO.mask = F.pc.mask || F.pc.clip.mask || null;
      F.pcO.base =
        F.pc.clip.direct && FLAIR_CLIPS[F.pc.key] !== F.pc.clip ? FLAIR_CLIPS[F.pc.key] || null : null;
      F.pcO.kind = F.pc.kind || null;
      F.pcO.y0 = F.pc.y0 || 0;
      // 跛行：進度跟著步伐的相位（實體的 gaitPh，右腳＝gp、往前踩在 π/2；鏡像＝左腳受傷，差半個步伐），腳才不會滑
      if (F.pc.kind === 'loco')
        F.pcO.ph = ((((this.gaitPh - Math.PI / 2) / (Math.PI * 2) + (F.pc.mirror ? 0.5 : 0)) % 1) + 1) % 1;
      F.res.pc = F.pcO;
    }
    return F.res;
  },
  // 這把武器的彈藥全部用完（實彈武器）
  flairDry(slot) {
    const w = this.weapons && this.weapons[slot];
    return !!(isGun(w) && usesAmmo(w.def) && w.ammo <= 0 && w.mag <= 0);
  },
  // 環境：地面材質、槍口前的牆、旁邊的牆、警戒、低 AP（每 SENSE_DT 秒）
  flairSense(F) {
    const g = this.game,
      W = g && g.world,
      fl = F.fl;
    const S = fl.surf;
    S.w = S.ice = S.deep = 0;
    fl.wall[0] = fl.wall[1] = 0;
    fl.lean = 0;
    fl.scan = 0;
    fl.sl = W && !this.lodIk && this.slideLook ? this.slideLook() : null; // 下坡滑降（mech-terrain.js）
    const frac = this.maxHp > 0 ? this.hp / this.maxHp : 1;
    fl.low = !this.dead && frac <= LOW_AP ? (frac <= 0.1 ? 1 : 0.6) : 0;
    // 受傷的那一側：只有一隻手空著時是拿武器的那一側（空著的手扶著它），否則依編號（和 mech-damage.js 垂下的手同一側）
    const er = this.flairEmpty('rarm'),
      el = this.flairEmpty('larm');
    fl.lowS = er !== el ? (er ? -1 : 1) : (this.id || 0) % 2 ? 1 : -1;
    fl.hold = fl.low > 0 && er !== el;
    if (!W || this.lodIk) return;
    const dk = this.dk || 1,
      x = this.pos.x,
      z = this.pos.z;
    // 地面材質（腳步聲與機甲特效共用的 surfAt）
    if (this.grounded && g.surfAt) {
      const sf = g.surfAt(x, z, this.pos.y);
      if (sf === 'water') S.w = clamp((W.waterDepth(x, z) - 0.3 * MS) / (1.4 * MS), 0.25, 1);
      else if (sf === 'ice') S.ice = 1;
      else if (sf === 'snow') S.deep = 1;
      else if (sf === 'sand') S.deep = 0.5;
    }
    if (!W.hitsWorld) return;
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    // 槍口頂到牆：從肩膀沿瞄準的水平方向往前探（和姿勢無關，舉起來之後不會又放下）
    const ay = this.aimYaw !== undefined ? this.aimYaw : this.yaw,
      ax = -Math.sin(ay),
      az = -Math.cos(ay);
    const arms = this.model.arms;
    for (let i = 0; i < 2; i++) {
      const k = ARMS[i];
      if (!arms || !arms[k] || !isGun(this.weapons[k + 'arm'])) continue;
      arms[k].up.getWorldPosition(_s);
      for (const d of [1.1, 1.7, 2.3]) {
        _p.set(_s.x + ax * d * dk, _s.y, _s.z + az * d * dk);
        if (W.hitsWorld(_p)) {
          fl.wall[i] = 1;
          break;
        }
      }
    }
    // 待機時旁邊的牆：胸口與腰的高度往左右探
    if (F.calmT > 0.6) {
      const c = this.center();
      const side = (sg) => {
        for (const h of [0.2, 0.9]) {
          _p.set(c.x + fz * -sg * 1.9 * dk, c.y + h * dk, c.z + fx * sg * 1.9 * dk);
          if (W.hitsWorld(_p)) return true;
        }
        return false;
      };
      const r = side(1),
        l = side(-1);
      fl.lean = r && !l ? 1 : l && !r ? -1 : 0;
    }
    // 戰鬥待機的警戒掃視：附近有敵人（敵方：感知系統已經起疑或交戰）
    if (F.calmT > 1.2) {
      if (this.team === 'enemy') fl.scan = (this.sn ? this.senseAw() : this.aw || 0) % 8 >= 2 ? 1 : 0;
      else {
        const R2 = (SCAN_R * dk) ** 2;
        for (const e of g.enemies || [])
          if (!e.dead && !e.decoy && e.pos.distanceToSquared(this.pos) < R2) {
            fl.scan = 1;
            break;
          }
      }
    }
  },
  // 手臂的小動作：連射之後停手甩槍散熱、彈藥用完敲槍
  flairArms(F, dt) {
    const R = this.recoil;
    for (const k of ARMS) {
      const slot = k + 'arm',
        w = this.weapons[slot];
      const r = (R && R[k]) || 0;
      if (r > 0.03) {
        F.fa[k] += dt + F.gap[k] * (F.gap[k] < 0.35 ? 1 : 0); // 連射的間隔也算在連續開火裡
        F.gap[k] = 0;
      } else if ((F.gap[k] += dt) > 0.35) {
        if (F.fa[k] > VENT_T && F.ventT > VENT_CD && pcFree(F) && isGun(w) && w.def.rof && w.def.rof <= 0.2) {
          // 連射之後：把槍往外一甩、槍口冒煙
          this.flairClip(F, 'vent', k === 'l');
          F.ventT = 0;
          const g = this.game;
          if (g && g.fx && g.fx.g && !this.lodIk)
            emitPreset(g.fx.g, 'steam', this.muzzle(slot), { S: (this.scale || 1) * 1.3 });
        }
        F.fa[k] = 0;
      }
      // 彈藥用完的那一刻：把槍拿到面前看、敲一敲
      const em = this.flairDry(slot);
      if (em && !F.em[k] && pcFree(F) && !this.melee.active)
        this.flairClip(F, this.flairEmpty(k === 'l' ? 'rarm' : 'larm') ? 'tap2' : 'tap', k === 'l');
      F.em[k] = em;
    }
    F.ventT += dt;
  },
  // 刀劍的拔刀與收刀：出刀＝拔出來；停手 SHEATH_T 秒、沒在開火就甩一下收起來（收著的姿勢在 mech-flair-pose.js）
  flairBlades(F, dt) {
    const arms = this.model.arms;
    const R = this.recoil;
    for (let i = 0; i < 2; i++) {
      const k = ARMS[i],
        a = arms && arms[k];
      if (!a || !a.grip) {
        F.fl.sh[i] = 0;
        continue;
      }
      if (this.melee.active && this.melee.slot === k + 'arm') {
        F.bd[k] = true;
        F.bdT[k] = 0;
      } else if (
        F.bd[k] &&
        (F.bdT[k] += dt) > SHEATH_T &&
        this.grounded &&
        pcFree(F) &&
        !(R && R[k] > 0.03)
      ) {
        F.bd[k] = false;
        this.flairClip(F, 'sheath', k === 'l');
      }
      F.fl.sh[i] = F.bd[k] || (F.pc && F.pc.key === 'sheath' && F.pc.mirror === (k === 'l')) ? 0 : 1;
    }
  },
  // 收尾姿勢（房主／單機決定，flp 事件給客機）：依手上的武器挑一種；在空中或出招中時等到落地
  flairFinish(why) {
    const F = this.fla === undefined ? (this.flairAnim(), this.fla) : this.fla;
    if (!F || this.dead) return;
    const arms = this.model.arms;
    const blade = ARMS.find((k) => arms && arms[k] && arms[k].grip && !this.flairEmpty(k + 'arm'));
    const gr = isGun(this.weapons.rarm),
      gl = isGun(this.weapons.larm);
    let key, mirror;
    if (blade) ((key = 'finBlade'), (mirror = blade === 'l'));
    else if (gr !== gl) ((key = 'finGun'), (mirror = gl));
    else ((key = 'finDual'), (mirror = false));
    F.fin = { key, mirror, why, t: FIN_WAIT };
  },
  flairFinGo(F) {
    const fin = F.fin;
    F.fin = null;
    this.flairClip(F, fin.key, fin.mirror);
    const g = this.game;
    if (!g) return;
    if (g.netEv) g.netEv({ t: 'flp', i: this.id, k: fin.key, m: fin.mirror ? 1 : 0 });
    if (this === g.player && g.camCloseup) g.camCloseup(null, 1.6); // 俯視：低角度的特寫
  },
  // 這隻手是空的（沒有武器、武器丟掉了）
  flairEmpty(slot) {
    const w = this.weapons && this.weapons[slot];
    return !w || w.dropped || !w.def || w.def.type === 'none' || w.def.id === 'w_fist';
  },
  // 動作的版本（設定「動作的版本」ctrl.mbAnim）：新＝動作工坊的片段優先（docs/motion-workshop-design.md 第 10 節）
  mbAnimOn() {
    const g = this.game;
    return !(g && g.ctrl && g.ctrl.mbAnim === 'old');
  },
  // 片段：動作工坊的（MB_CLIPS，同一個鍵）優先，沒有或設定成舊的時用手寫的 FLAIR_CLIPS
  flairClipOf(key) {
    return (this.mbAnimOn() && MB_CLIPS[key]) || FLAIR_CLIPS[key] || null;
  },
  // 播一個動作片段（FLAIR_CLIPS／MB_CLIPS 的鍵）。o：{ spd 播放的倍率, mask 不播的群組（armR／armL／head／torso／legs）,
  // cut 進度過了這個比例之後要移動就交回操作, mb: false＝只用手寫的 }
  flairClip(F, key, mirror, o = {}) {
    const clip = o.mb === false ? FLAIR_CLIPS[key] : this.flairClipOf(key);
    if (!clip) return null;
    F.pc = {
      clip,
      key,
      t: 0,
      T: clip.T || 1,
      mirror: !!mirror,
      fade: !!clip.direct, // 動作工坊的片段：開頭淡入（FADE_IN）
      spd: o.spd || 1,
      mask: o.mask || null,
      cut: o.cut,
    };
    return F.pc;
  },
  // 第 3 期（docs/motion-workshop-design.md 10.7）：待機的換重心、原地轉身、低 AP 的跛行（動作工坊的片段；設定成舊的時照程式算的）
  flairLoops(F, firing) {
    if (F.pc || !this.mbAnimOn() || !this.grounded || this.loopBusy()) return;
    const fl = F.fl,
      MAIN = ['armR', 'armL']; // 遮掉：手臂照持握
    // 跛行：低 AP、往前走（不是倒退）、有步伐的相位
    if (fl.low > 0 && this.moving) {
      if (this.gaitPh === undefined || !MB_CLIPS.limpWalk) return;
      const v = Math.hypot(this.vel.x, this.vel.z),
        f = -(this.vel.x * Math.sin(this.yaw) + this.vel.z * Math.cos(this.yaw));
      if (f > -0.3 * v && this.flairClip(F, 'limpWalk', fl.lowS < 0, { mask: [...MAIN, 'head'] }))
        F.pc.kind = 'loco';
      return;
    }
    if (this.moving || firing) return;
    // 原地轉身：上下半身差太多（animateMech 的 an.align：原本是兩腳交替踏步）
    const an = this.model.an,
      y0 = this.model.legsG ? this.model.legsG.rotation.y : 0;
    if (an && an.align && Math.abs(y0) > 0.3) {
      const key = Math.abs(y0) > 1.6 ? 'turn180' : 'turn90';
      // 片段是往左轉；下半身在右邊（y0 < 0）時要往左轉回來＝照原樣，在左邊（y0 > 0）時鏡像
      if (MB_CLIPS[key] && this.flairClip(F, key, y0 > 0, { mask: [...MAIN, 'head', 'torso'] })) {
        F.pc.kind = 'turn';
        F.pc.y0 = y0;
        an.align = false;
      }
      return;
    }
    // 待機：沒有敵人在附近（警戒掃視）、沒靠牆、沒受傷，站著不動一陣子
    if (F.calmT > IDLE_T && !fl.scan && !fl.lean && !(fl.low > 0) && MB_CLIPS.idleShift) {
      if (this.flairClip(F, 'idleShift', (this.id || 0) % 2 === 1, { mask: MAIN })) F.pc.kind = 'idle';
    }
  },
  // 其他動作進行中（近戰、失衡、倒地、踢擊、閃避、滑降、翻越、落下攻擊、受擊反應、QB）：待機、轉身、跛行不播
  loopBusy() {
    return !!(
      this.melee.active ||
      this.staggerT > 0 ||
      this.downed ||
      this.kick ||
      this.evK ||
      this.slide ||
      this.vault ||
      this.plunge ||
      this.react ||
      this.hrs ||
      this.qbT > 0 ||
      this.cine
    );
  },
  flairLoopEnd(F, P, firing) {
    if (this.loopBusy() || !this.grounded) return true;
    if (P.kind === 'loco') return !this.moving || !(F.fl.low > 0) || !this.grounded || this.qbT > 0;
    if (P.kind === 'idle') return this.moving || firing || !this.grounded || F.fl.scan || F.fl.lean;
    if (P.kind === 'turn') return this.moving || !this.grounded || this.qbT > 0;
    return false;
  },
  // 停掉播放中的片段（彈簧接回程式算的姿勢）；它帶的根節點位移一起停
  flairStop(F) {
    const P = F.pc;
    F.pc = null;
    if (P && this.rmo && this.rmo.key === P.key) this.rmo = null;
  },
  // 根節點的位移（房主／單機；片段的 rootPath，人體尺度 → 機甲）：key＝MB_CLIPS 的鍵，move 每格的 rootMoTick 把速度交給 target。
  // 只是位移、和畫面上播哪一版的動作無關（設定成舊的動作也一樣移動，多人各端的設定不同時判定一致）
  rootMoStart(key, mirror) {
    const c = MB_CLIPS[key];
    if (!c || !c.rootPath || this.remote) return false;
    this.rmo = { key, path: c.rootPath, T: c.T || 1, t: 0, m: mirror ? -1 : 1, k: ROOT_K * (this.dk / 3) };
    return true;
  },
  rootMoTick(dt, target) {
    const R = this.rmo;
    if (
      this.qbT > 0 ||
      this.melee.active ||
      this.staggerT > 0 ||
      this.kick ||
      this.grab ||
      this.thrown ||
      this.dead
    ) {
      this.rmo = null;
      return false;
    }
    const p0 = R.t / R.T;
    R.t += dt;
    const p1 = Math.min(1, R.t / R.T);
    rootAt(R.path, p0, _ra);
    rootAt(R.path, p1, _rb);
    const k = R.k / Math.max(dt, 1e-4),
      vf = (_rb[0] - _ra[0]) * k,
      vr = (_rb[1] - _ra[1]) * k * R.m;
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw); // 機體的正面；右＝(fz, -fx)
    target.set(fx * vf + fz * vr, target.y, fz * vf - fx * vr);
    if (p1 >= 1) this.rmo = null;
    return true;
  },
  // 落地的變化：依落下的速度與水平速度
  flairLand(F) {
    const v = this.landV || 0,
      sp = Math.max(1, this.stats.speed),
      hv = Math.hypot(this.vel.x, this.vel.z),
      hs = hv / sp;
    if (
      this.melee.active ||
      this.staggerT > 0 ||
      this.downed ||
      (this.sts && this.sts.carry) ||
      this.react ||
      this.evK || // 閃避的動作還在演（mech-dodge.js）
      this.kick || // 踢擊中（mech-kick.js）
      this.plunge ||
      this.vault || // 落下攻擊、翻越（mech-terrain.js）
      (F.pc && !F.pc.kind && !F.pc.clip.arms && (F.pc.t < 0.05 || F.pc.key === 'plungeLand')) || // 落下攻擊的落地正在播
      this.air ||
      this.cine
    )
      return;
    if (F.pc && F.pc.kind) this.flairStop(F); // 落地：待機、轉身、跛行讓給落地的變化
    const R = this.recoil,
      firing = !!(R && (R.l > 0.02 || R.r > 0.02));
    // 機體座標的移動方向（前、右）
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    const f = hv > 0.01 ? (this.vel.x * fx + this.vel.z * fz) / hv : 1,
      s = hv > 0.01 ? (this.vel.x * fz - this.vel.z * fx) / hv : 0;
    F.n++;
    if (v > HARD_V && hs < 0.5) {
      // 重落地：空著的那隻手撐地（三點著地）；兩手都拿著武器時不撐地、兩手往外張開。地面的裂痕、震動
      const er = this.flairEmpty('rarm'),
        el = this.flairEmpty('larm');
      if (er || el) this.flairClip(F, 'land3', er && el ? F.n & 1 : !er);
      else this.flairClip(F, 'land3w', F.n & 1);
      const g = this.game;
      if (g && g.fx && g.fx.crater) g.fx.crater(this.pos.x, this.pos.y, this.pos.z, 2.2 * (this.scale || 1));
      if (this.mvSurf) this.mvSurf(_p.copy(this.pos), 1.6, 1.5);
      if (this.isPlayer && g) {
        g.camShake = Math.max(g.camShake || 0, 0.14);
        if (g.rumble) g.rumble(0.6, 0.3, 160);
      }
      return;
    }
    if (
      v > ROLL_V &&
      hs > 0.7 &&
      (this.qbT > 0 || this.boost || hs > 1.15) &&
      !firing &&
      !this.evQ &&
      F.rollT > ROLL_CD
    ) {
      // 推進中落地：往移動的方向翻滾（借用閃避動作的通道，animExtra 馬上取走）
      this.evQ = { k: 'roll', f, s };
      F.rollT = 0;
      if (this.mvSurf) this.mvSurf(_p.copy(this.pos), 1, 1);
      return;
    }
    if (v > SLIDE_V && hs > 0.8) {
      // 高速落地：接滑行
      F.fl.skid = { f, s };
      F.skT = 0.4;
      F.skE = 0;
    }
  },
});
