// ============================================================
//  人形機甲的動作強化第 2a 期（docs/mech-flair-design.md）：踢擊、受身、撞牆。改玩法，判定只在房主／單機。
//  - 踢擊（踢擊鍵：鍵盤 B、手把 B＋A 同時按、觸控「踢」）：突擊推進／QB 中或在空中＝推進踢（飛踢，衝向鎖定的目標），
//    站著＝前踢（短）。四足、戰車腳＝整台撞上去。被踢中的往後飛（kbT：空中控制很弱），撞到牆或地圖物件＝撞牆。
//  - 受身：失衡快結束、被打飛在空中時按 QB，翻正落地（玩家操作的機體）。
//  - 撞牆：被擊退的機體撞上障礙物，多一段傷害與硬直，撞到的地圖物件跟著受損。
//  開始踢與受身的那一刻房主送 kick／ukm 事件給客機（只是動作，位置照快照）。
// ============================================================
import { clamp } from '../core/math.js';
import { DS } from '../core/scale.js';
import { STAG_GUARD } from '../data/parts.js';
import { targetDist } from '../world/prop-hit.js';
import { SFX } from '../audio/audio.js';
import { MechEntity } from './mech-entity.js';

// 踢的種類：T 全長、a0～a1 有判定的時間、reach 腳伸出去多遠（舊尺度的公尺）、dmg／imp 傷害與衝擊、
// kb 擊退（舊尺度的 m/s）、en QB 耗能的倍率、spd 衝出去的速度（QB 速度的倍率）、rng 會衝向鎖定目標的距離（舊尺度的公尺）
const KICK = {
  fly: { T: 0.62, a0: 0.1, a1: 0.42, reach: 1.7, dmg: 900, imp: 1500, kb: 15, en: 1, spd: 1.15, rng: 30 },
  front: { T: 0.5, a0: 0.14, a1: 0.3, reach: 1.4, dmg: 520, imp: 950, kb: 10, en: 0.5, spd: 0.45, rng: 9 },
};
// 依被踢的對象的反應（kickClass）：
//  tgt＝被踢的一方（受擊反應 rx、擊退的倍率 kb、往上 lift／往下 drop（舊尺度的 m/s）、硬直 stun、傷害 dmg／衝擊 imp 的倍率、往後滑 slide）
//  me＝踢的一方：'' 照常收招、'pass' 踢穿繼續衝（可以連踢）、'recoil' 被彈回來踉蹌、'vault' 踩著蹬上去後空翻、
//       'push' 蹬開後空翻拉開距離、'hop' 往上彈一下（踢落空中的）
const KICK_REACT = {
  mech: { rx: 'blow', kb: 1, stun: 1, slide: true, me: '' }, // 一般的人形機甲：往後飛
  small: { rx: 'launch', kb: 1.6, lift: 9, stun: 1, slide: true, me: 'pass' }, // 小型（無人機、小型機、步兵）：踢飛翻滾
  heavy: { rx: 'light', kb: 0.2, stun: 0.4, dmg: 0.85, imp: 1.3, me: 'recoil' }, // 重裝、大型：踢不動，自己被彈回
  wall: { rx: 'light', kb: 0, stun: 0, dmg: 0.8, imp: 1.2, me: 'push' }, // Boss、部位：蹬開
  cart: { rx: 'blow', kb: 0.7, lift: 4, stun: 1, slide: true, me: 'vault' }, // 砲車、多足、載具：前輪翹起往後推，自己踩著蹬上去
  down: { rx: 'down', kb: 0.6, stun: 1.6, dmg: 1.2, slide: true, me: '' }, // 失衡中：踢倒在地
  air: { rx: 'slam', kb: 0.6, drop: 14, stun: 1, me: 'hop' }, // 空中的：踢落
};
const KICK_CD = 0.7, // 收招之後多久才能再踢（秒）
  KB_T = 0.5, // 被踢飛：這段時間空中控制很弱（往後滑）
  SLAM_V = 5, // 撞牆的速度門檻（舊尺度的 m/s）
  SLAM_STUN = 0.8, // 撞牆的硬直（秒；一般敵人）
  UKEMI_WIN = 0.9, // 受身：失衡剩下這麼多秒以內
  UKEMI_IF = 0.3, // 受身的無敵（秒）
  UKEMI_CUT = 0.6, // 受身之後撐起的片段：過了這個進度（已經落地）要移動就交回操作
  UKEMI_MASK = ['armR', 'armL']; // 手臂照武器的持握（繼續瞄準）
const _v = new THREE.Vector3();

Object.assign(MechEntity.prototype, {
  // 能不能踢（人形、四足、戰車腳的機甲；載具、專屬敵人、Boss 的程式模型不行）
  kickOk() {
    const m = this.model;
    return !!(m && !m.vehicle && !this.isProp && !this.opts.modelKind && m.legs && m.legs.length);
  },
  // 開始踢（move 裡、房主／單機；客機的自身預測也跑，判定只在房主）
  kickStart(targetEnt) {
    const g = this.game;
    if (
      !this.kickOk() ||
      this.kick ||
      this.dead ||
      this.downed ||
      this.air ||
      this.melee.active ||
      this.staggerT > 0 ||
      this.hitStunT > 0 ||
      this.kickCd > 0 ||
      (this.sts && this.sts.carry)
    )
      return false;
    const kind = this.abT > 0 || this.qbT > 0 || !this.grounded ? 'fly' : 'front';
    const K = KICK[kind];
    if (!this.useEn(this.stats.parts.booster.qbCost * K.en)) return false;
    const dk = this.dk;
    // 方向：鎖定的目標在距離內就衝向它，否則照機體的正面
    let dx = -Math.sin(this.yaw),
      dz = -Math.cos(this.yaw),
      tgt = null;
    if (targetEnt && !targetEnt.dead) {
      const tx = targetEnt.pos.x - this.pos.x,
        tz = targetEnt.pos.z - this.pos.z,
        d = Math.hypot(tx, tz);
      if (d < K.rng * dk + (targetEnt.radius || 0) && d > 0.01) {
        dx = tx / d;
        dz = tz / d;
        tgt = targetEnt;
      }
    }
    const humanoid = this.model.type === 'biped' || this.model.type === 'reverse';
    this.kick = {
      kind,
      t: 0,
      T: K.T,
      dx,
      dz,
      yaw: Math.atan2(-dx, -dz),
      tgt,
      hit: new Set(),
      done: false,
      clip: humanoid ? (kind === 'fly' ? 'kickFly' : 'kickFront') : null,
    };
    this.qbT = 0;
    this.abT = 0;
    this.melee.active = false;
    this.tutE('kick', { kind });
    SFX.qb(this.isPlayer ? null : this.center());
    if (kind === 'fly') {
      g.fx.chevrons(this.pos.clone(), _v.set(-dx, 0, -dz).clone(), 0xffd090);
      if (this.isPlayer) {
        g.camShake = Math.max(g.camShake || 0, 0.05);
        if (g.rumble) g.rumble(0.25, 0.35, 90);
      }
    }
    if (g.net && g.net.role === 'host')
      g.netEv({ t: 'kick', i: this.id, k: kind, y: +this.kick.yaw.toFixed(3) });
    return true;
  },
  // 客機：kick 事件（動作照片段播，位置照快照）
  kickShow(kind, yaw) {
    if (this.kick && !this.kick.remote) return; // 自己按的已經在預測了
    const humanoid = this.model && (this.model.type === 'biped' || this.model.type === 'reverse');
    this.kick = {
      kind,
      t: 0,
      T: KICK[kind].T,
      yaw,
      remote: true,
      clip: humanoid ? (kind === 'fly' ? 'kickFly' : 'kickFront') : null,
    };
  },
  // 每格（move）：踢的時候的目標速度、判定
  kickTick(dt, target) {
    const k = this.kick;
    const K = KICK[k.kind];
    k.t += dt;
    if (k.t >= k.T) {
      this.kick = null;
      this.kickCd = KICK_CD;
      return;
    }
    const dk = this.dk,
      P = this.stats.parts;
    // 衝出去：判定結束（或踢中）之前照方向衝，之後慢慢停
    const qbSpd = (P.booster.qb * dk) / DS; // 和 move 的 QB 速度同一個算法
    if (k.tgt && !k.tgt.dead && !k.done) {
      // 追著目標轉一點（不會繞到背後）
      const tx = k.tgt.pos.x - this.pos.x,
        tz = k.tgt.pos.z - this.pos.z,
        d = Math.hypot(tx, tz);
      if (d > 0.01 && (tx * k.dx + tz * k.dz) / d > 0.5) {
        const a = Math.min(1, dt * 6);
        k.dx += (tx / d - k.dx) * a;
        k.dz += (tz / d - k.dz) * a;
        const n = Math.hypot(k.dx, k.dz) || 1;
        k.dx /= n;
        k.dz /= n;
        k.yaw = Math.atan2(-k.dx, -k.dz);
      }
    }
    const go = k.done ? 0 : k.t < K.a1 ? 1 : Math.max(0, 1 - (k.t - K.a1) / (k.T - K.a1)) * 0.25;
    const sp = qbSpd * K.spd * go * (k.t < K.a0 ? 0.6 : 1);
    target.set(k.dx * sp, 0, k.dz * sp);
    // 推進踢在空中：往目標的高度飛（不受重力往下掉太多）
    if (k.kind === 'fly' && !this.grounded && k.t < K.a1) {
      const ty = k.tgt && !k.tgt.dead ? k.tgt.pos.y : this.pos.y;
      this.vel.y = clamp((ty - this.pos.y) * 4, -10 * dk, 6 * dk);
    }
    this.boost = true;
    // 判定（房主／單機）
    const g = this.game;
    if (k.done || k.t < K.a0 || k.t > K.a1 || (g.net && g.net.role === 'client')) return;
    const reach = K.reach * dk;
    for (const h of g.hostilesOfEnt(this)) {
      if (h.dead || k.hit.has(h) || h.noLock) continue;
      const hx = h.pos.x - this.pos.x,
        hz = h.pos.z - this.pos.z,
        d = Math.hypot(hx, hz);
      if (d > this.radius + (h.radius || 1.5 * dk) + reach || Math.abs(h.pos.y - this.pos.y) > 4 * dk)
        continue;
      if (d > 0.01 && (hx * k.dx + hz * k.dz) / d < 0.3) continue; // 只踢前方
      this.kickHit(h, K);
    }
    // 地圖物件：腳尖碰到的
    _v.set(
      this.pos.x + k.dx * (this.radius + reach),
      this.pos.y + 1.2 * dk,
      this.pos.z + k.dz * (this.radius + reach),
    );
    for (const p of g.destructiblesF(this.team)) {
      if (!p.isProp || p.dead || k.hit.has(p)) continue;
      if (targetDist(p, _v) < 0.6 * dk) {
        k.hit.add(p);
        g.damageProp(p, K.dmg, K.imp, _v.clone(), this, 'kin');
        g.fx.meleeHit(_v.clone(), 0xffd090, false, new THREE.Vector3(k.dx, 0, k.dz));
        k.done = true;
      }
    }
  },
  // 被踢的對象是哪一類（KICK_REACT 的鍵）
  kickClass(h) {
    if (h.isBoss || h.ai === 'part') return 'wall';
    const dk = this.dk,
      W = this.game.world;
    if (h.flying || (!h.grounded && W && h.pos.y - W.groundAt(h.pos.x, h.pos.z, h.pos.y) > 3 * dk))
      return 'air';
    if (h.staggerT > 0 || h.downed) return 'down';
    const m = h.model || {};
    const hh = m.height || (h.radius || 1.5 * dk) * 2,
      mh = (this.model && this.model.height) || hh;
    const r = hh / mh;
    const heavy =
      String(h.etype || '').startsWith('mauler') ||
      (h.stats && this.stats && h.stats.weight > this.stats.weight * 1.6);
    if (r > 1.35 || heavy) return 'heavy';
    const human = !m.vehicle && (m.type === 'biped' || m.type === 'reverse');
    if (!human) return r < 0.4 ? 'small' : 'cart'; // 砲車、多足、載具（很小的自走雷之類才算小型）
    if (r < 0.7) return 'small'; // 步行機這類小一號的人形
    return 'mech';
  },
  // 踢中一台：依對象分類，被踢的與踢的各有自己的反應
  kickHit(h, K) {
    const k = this.kick,
      g = this.game,
      dk = this.dk;
    k.hit.add(h);
    const cls = this.kickClass(h);
    const R = KICK_REACT[cls];
    if (R.me !== 'pass') k.done = true; // 踢中就停（小型的踢穿繼續衝）
    const dir = new THREE.Vector3(k.dx, 0, k.dz);
    const at = h.center().lerp(this.center(), 0.35);
    const stun = (k.kind === 'fly' ? 0.7 : 0.45) * R.stun;
    h.takeDamage(
      K.dmg * (R.dmg || 1),
      K.imp * (R.imp || 1),
      this,
      at,
      dir.clone(),
      {
        kb: K.kb * dk * R.kb,
        lift: (R.lift || 0) * dk,
        down: (R.drop || 0) * dk,
        stun,
        react: R.rx,
        sd: 0,
        kick: true,
      },
      undefined,
      'kin',
    );
    if (R.slide && !h.isBoss && !h.isProp && h.ai !== 'part') {
      h.kbT = KB_T;
      h.kbFrom = this;
    }
    if (cls === 'down' && !h.dead && !h.pilotEnt()) h.hitStunT = Math.max(h.hitStunT || 0, stun);
    const big = k.kind === 'fly' || cls === 'heavy' || cls === 'wall';
    g.fx.meleeHit(at, 0xffd090, big, dir);
    SFX.meleeHit(big, this.isPlayer || h.isPlayer ? null : at, 'b', 'fist', big ? 2 : 1);
    this.hitStopLocal(cls === 'down' || cls === 'heavy' ? 0.13 : big ? 0.1 : 0.07, h);
    if (this.isPlayer || h.isPlayer) {
      g.camShake = Math.max(g.camShake || 0, big ? 0.22 : 0.12);
      if (g.rumble) g.rumble(0.6, 0.5, big ? 160 : 100);
    }
    // 踢的一方的反應（物理在這裡，動作各端照 kickReactShow）
    if (R.me === '' || R.me === 'pass') {
      if (R.me === '') {
        this.vel.x = -k.dx * 3 * dk;
        this.vel.z = -k.dz * 3 * dk;
      }
    } else {
      if (R.me === 'recoil') {
        this.vel.set(-k.dx * 9 * dk, this.grounded ? 0 : 2 * dk, -k.dz * 9 * dk);
        this.kick = null;
        this.kickCd = KICK_CD + 0.3; // 被彈回來：多一點空檔
      } else if (R.me === 'push' || R.me === 'vault') {
        const back = R.me === 'push' ? 10 : 4;
        this.vel.set(-k.dx * back * dk, (R.me === 'push' ? 8 : 10) * dk, -k.dz * back * dk);
        this.grounded = false;
        this.kick = null;
        this.kickCd = KICK_CD;
      } else if (R.me === 'hop') this.vel.y = Math.max(this.vel.y, 5 * dk);
      this.kickReactShow(R.me);
      if (g.net && g.net.role === 'host') g.netEv({ t: 'kickR', i: this.id, r: R.me });
    }
    this.tutE('kickHit', { tgt: h, kind: k.kind, cls });
  },
  // 踢的一方的反應動作（房主在 kickHit、客機收到 kickR 事件）
  kickReactShow(r) {
    const F = this.fla;
    if (r === 'recoil') {
      this.kick = null;
      if (F) this.flairClip(F, 'kickRecoil', false);
    } else if (r === 'push' || r === 'vault') {
      this.kick = null;
      if (this.flairOn && this.flairOn()) this.evQ = { k: 'bflip', f: 0, s: 0 };
    }
  },
  // 被擊退中撞到障礙物（move 的碰撞之後；房主／單機）：push＝碰撞把機體推回來的距離
  kbWallCheck(dt, push) {
    this.kbT -= dt;
    const dk = this.dk;
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (push < 0.02 * dk || sp < SLAM_V * dk) return;
    const g = this.game;
    if (g.net && g.net.role === 'client') return;
    this.kbT = 0;
    const from = this.kbFrom && !this.kbFrom.dead ? this.kbFrom : null;
    this.kbFrom = null;
    const c = this.center();
    const k = clamp(sp / (12 * dk), 0.6, 1.4);
    // 撞到的地圖物件跟著受損（docs/destruction-design.md）
    for (const p of g.destructiblesF('player')) {
      if (!p.isProp || p.dead) continue;
      if (targetDist(p, c) < this.radius + 1.2 * dk) g.damageProp(p, 900 * k, 900, c.clone(), from, 'kin');
    }
    this.takeDamage(320 * k, 700 * k, from, c.clone(), null, null, undefined, 'kin');
    if (this.dead) return;
    if (!this.pilotEnt() && !this.isBoss) this.hitStunT = Math.max(this.hitStunT || 0, SLAM_STUN);
    // 彈回來一點
    this.vel.x *= -0.25;
    this.vel.z *= -0.25;
    g.fx.dust(c.clone(), (2.2 * (this.scale || 1)) / g.fx.k, 10);
    g.fx.meleeHit(c.clone(), 0xffb060, true, null);
    SFX.land(this.isPlayer ? null : c, 1);
    if (this.isPlayer || (from && from.isPlayer)) {
      g.camShake = Math.max(g.camShake || 0, 0.2);
      if (g.rumble) g.rumble(0.7, 0.4, 140);
    }
    g.popDamage(c.clone(), '撞牆', this.isPlayer, true, false, 0, this.id);
    if (from && from.tutE) from.tutE('slam', { tgt: this });
  },
  // 受身（move 的失衡處理之前；玩家操作的機體）：失衡快結束、被打飛在空中時按 QB
  ukemiTry() {
    const R = this.react;
    const air = !this.grounded && R && (R.k === 'blow' || R.k === 'launch' || R.k === 'slam');
    if (!(this.staggerT > 0 && this.staggerT < UKEMI_WIN) && !air) return false;
    if (!this.useEn(this.stats.parts.booster.qbCost)) return false;
    this.ukemiGo(air);
    const g = this.game;
    if (g.net && g.net.role === 'host') g.netEv({ t: 'ukm', i: this.id, a: air ? 1 : 0 });
    return true;
  },
  // 受身的效果（房主／單機）與動作（各端）
  ukemiGo(air) {
    const g = this.game;
    if (!this.remote) {
      if (this.staggerT > 0) {
        this.staggerT = 0;
        this.acs = 0;
        this.comboHits = 0;
        this.stagGuardT = STAG_GUARD;
      }
      this.hitStunT = 0;
      this.react = null;
      this.kbT = 0;
      this.iFrames = Math.max(this.iFrames || 0, UKEMI_IF);
      if (air) this.vel.y = Math.max(this.vel.y, 4 * this.dk);
      this.tutE('ukemi', { air });
      g.popDamage(this.center(), '受身', true, false, false, 0, this.id);
    } else if (!air) this.staggerT = 0; // 客機看到的別人：快照還沒更新前不要讓失衡中斷片段
    // 地上：撐地往後蹬起（動作工坊的 ukemiUp，docs/motion-workshop-design.md 第 10 節；往後的位移照它的根節點路線，
    // 不看設定，所以各端判定一致）；設定「動作的版本」是舊的、或不是人形時照舊後翻滾
    const mir = (this.id || 0) % 2 === 1;
    if (!air) this.rootMoStart('ukemiUp', mir);
    const F =
      !air && this.mbAnimOn() && this.flairOn && this.flairOn()
        ? this.fla || (this.flairAnim(), this.fla)
        : null;
    if (F && this.flairClip(F, 'ukemiUp', mir, { cut: UKEMI_CUT, mask: UKEMI_MASK })) this.evQ = null;
    else this.evQ = air ? { k: 'bflip', f: 0, s: 0 } : { k: 'roll', f: -1, s: 0 };
    g.fx.chevrons(this.pos.clone(), _v.set(0, 1, 0).clone(), 0xffffff);
    if (this.isPlayer) {
      if (g.rumble) g.rumble(0.2, 0.3, 80);
    }
    SFX.qb(this.isPlayer ? null : this.center());
  },
});
