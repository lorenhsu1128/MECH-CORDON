import { ATTRS, ATTR_KEYS, LINK_K, directOf, isLaserWeapon, weaponAttr } from '../data/attrs.js';
// ============================================================
//  MECH ENTITY
// ============================================================
import { SFX } from '../audio/audio.js';
import { DS, MB, MS } from '../core/scale.js';
import { angLerp, clamp, lerp, rnd } from '../core/math.js';
import {
  AIR_DECAY,
  FIST_DEF,
  GRAVITY,
  JUMP_EN,
  STAG_GUARD,
  STAG_GUARD_CAP,
  STAG_GUARD_K,
  PVE_IMP_K,
  PVE_ACS_DELAY,
  FOE_STAG_T,
  asmStats,
  jumpSpec,
  airRise,
  RISE_P,
  partById,
  usesAmmo,
} from '../data/parts.js';
import { assistSpread, fcsAssist, leadOf, lockSpeedOf, trackRate, weaponById } from '../data/parts.js';
import { BOSS_STAG_GUARD } from '../data/enemies.js';
import {
  DIVE_V,
  EXEC_ACE_K,
  EXEC_HEAL,
  EXEC_HOLD,
  EXEC_R,
  LINK_SHOT_AT,
  PARRY_STUN,
  PARRY_STUN_BOSS,
  PARRY_T,
  PQB_BUFF,
  PQB_IMP,
  PQB_LUNGE,
  PQB_SLOW,
  PQB_WIN,
  CUE_LEAD,
  SHIELD_BASH_T,
  LINK_SHOT_K,
  LINK_SHOT_R,
  LUNGE_K,
  QB_RESUME_MAX,
  QUEUE_AT,
  RESUME_T,
  STUN_ACE,
  SIDE_ANG,
  SWAP_MAX,
  comboDecay,
  meleeAssist,
  meleeIdx,
  meleeMove,
  meleeNext,
  meleeStun,
  meleeCat,
  meleeWeight,
  HITSTOP,
  HITSTOP_K,
  CHAIN_AFTER,
  CHAIN_MIN,
  STRIKE_PRE,
  meleeReactOf,
  REACT_T,
  DOWN_STUN,
} from '../data/melee.js';
import {
  CHARGE_AI,
  HOLDER_IDLE_FIRE,
  NOISE_QB,
  SEEK_AI,
  SUPPORT_AI,
  SUP_FIRE,
  SUP_SPECIAL_DT,
  SUP_SPREAD,
} from '../data/ai.js';
import { applyPilotStats, pilotWeaponDef } from '../data/pilot.js';
import { MeleeAnim } from '../render/melee-anim.js';
import { animateMech, buildMech } from '../render/mech-model.js';
import { rigMuzzle } from '../render/muzzle.js';
import { PACE, PART_BIAS, paceDef, pk, pv, strictFor } from '../data/pace.js';
import { applyIK, ikMeasure, ikOn, ikRestore } from '../render/mech-ik.js';
import { hrBodyRestore } from '../render/hit-react-pose.js';
import { dmgOn } from '../render/foe-damage.js';
import { fireClass } from '../render/mech-fire.js';
import { mergeRig, rigRefs } from '../render/mesh-merge.js';
import {
  HP,
  hitRay,
  measureBodyBoxes,
  measureHitBoxes,
  nearestSurface,
  nearestPiece,
  partFlash,
  partPoint,
  pieceSurface,
} from '../render/hit-parts.js';
import { nozzleWorld } from '../fx/thruster.js';
import { measureBlades } from '../fx/trail.js';
import { buildDrone, buildHeli, buildVehicle } from '../render/vehicle-models.js';
import { buildBossModel } from '../render/boss-models.js';
import { tagTeam } from '../render/style/shader.js';
import { RIVAL_PALS } from '../render/materials.js';
import { Projectile } from './projectile.js';
import { RB_TYPES } from '../data/ranged.js';
import { WP } from '../data/weak.js';
import { PW_FX } from '../data/charge.js';
import { FEEL } from '../data/feel.js';
import { PROP_PAD, targetDist, targetNear } from '../world/prop-hit.js';
import { AIR } from '../data/air.js';

let MECH_ID = 0;

// 射擊動作的武器槽位：[武器槽, 動作的鍵, 肩上武器]
export const FLUNG_T = 1.6; // 被甩出去之後空中控制變弱的最長秒數（落地就結束）
const ANIM_SLOTS = [
  ['rarm', 'r', false],
  ['larm', 'l', false],
  ['rback', 'br', true],
  ['lback', 'bl', true],
];
const NO_KEY = { k: '', side: 0 };
const MSL_GAP = 0.07; // 多連導彈：每個發射管之間的間隔（秒）

// 近戰武器的音色（audio.js 的 meleeSwing／meleeHit）
const MELEE_FAM = { w_blade: 'blade', w_saber: 'saber', w_claw: 'claw', w_pile: 'pile', w_fist: 'fist' };
const meleeFam = (d) => MELEE_FAM[d.id] || 'blade';
// 揮的方向（刀痕、鏡頭的推動）：'t' 突刺、's' 迴旋、'v' 往下砸、'u' 往上挑、'h' 橫斬、'hm' 反手的橫斬
function meleeSwingOf(st) {
  if (st.spin) return 's';
  if (st.slam || st.dive) return 'v';
  if (st.launch) return 'u';
  if (st.thrust || st.dashSlash) return 't';
  return st.mirror ? 'hm' : 'h';
}
const _ptA = new THREE.Vector3(),
  _ptF = new THREE.Vector3(),
  _ptR = new THREE.Vector3();
const _hsS = new THREE.Vector3(),
  _hsD = new THREE.Vector3(),
  _hsP = new THREE.Vector3(),
  _hsN = new THREE.Vector3(),
  _hsT = new THREE.Vector3();
const _dgZero = new THREE.Vector3(); // 不用移動的閃避（防禦）
const PVE_HIT_MAX = 0.5; // PvE 時玩家一下最多扣 AP 上限的幾成（Boss 的大招除外；takeDamage）
// 沒有自己的擊破聲的敵人類型借用的音效（MechEntity.dieSfx）
const DIE_ALT = {
  siege: 'e_strider_die',
  qtank: 'e_tank_die',
  scout: 'e_drone_die',
  patrol3: 'foe_patrol_die',
  cmdcar: 'e_mtcmd_die',
  mauler: 'e_mth_die',
  hoplite: 'e_mt_die',
};
export class MechEntity {
  constructor(game, asm, pal, opts = {}) {
    this.game = game;
    this.id = MECH_ID++;
    this.asm = asm;
    this.pal = pal;
    this.pm = opts.pilot || null; // 駕駛員技能加成（computePilotMods 的結果），敵人與友軍為 null
    let st0 = asmStats(asm);
    // opts.statAsm：數值照另一組身體零件算（外觀換成整台外殼的敵人：骨架的零件換了，AP、穩定、速度、防禦照原本的零件，
    // 強度不變）；腳的零件（類型、跳躍、腳步聲）照骨架的
    if (opts.statAsm) {
      const b = asmStats({ ...asm, ...opts.statAsm });
      st0 = { ...b, parts: { ...b.parts, legs: st0.parts.legs } };
    }
    this.stats = applyPilotStats(st0, this.pm);
    this.opts = opts;
    this.res = opts.res || null; // 弱點：[實彈, 爆發, 能量] 的額外減傷
    this.laserK = opts.laserK || 1; // 雷射類武器打它的傷害倍率（地圖專屬敵人的 laserK，例如 0.3）
    this.palKey = opts.palKey || null;
    this.slot = opts.slot;
    this.downed = false;
    this.downT = 0;
    this.team = opts.team || 'enemy';
    this.isPlayer = this.team === 'player';
    // 機甲三倍高改版：所有實體放大 MS 倍
    this.scale = (opts.scale || 1) * MS;
    this.isBoss = !!opts.isBoss;
    this.name = opts.name || 'MECH';
    this.model =
      opts.modelKind === 'vehicle'
        ? buildVehicle(pal, this.scale)
        : opts.modelKind === 'heli'
          ? buildHeli(pal, this.scale, this.isBoss ? 'boss_helios' : opts.vehKey || 'heli')
          : opts.modelKind === 'drone'
            ? buildDrone(pal, this.scale, opts.vehKey || 'swarm')
            : opts.modelKind === 'boss' || opts.modelKind === 'part'
              ? buildBossModel(opts.vehKey, pal, this.scale) // 新 Boss 與附屬部位（render/boss-models.js）
              : this.buildRig();
    if (opts.modelKind) this.mergeModel(this.model);
    this.mesh = this.model.group;
    if (this.team === 'enemy' && !RIVAL_PALS.has(this.pal)) tagTeam(this.mesh); // 敵人的配色（渲染風格的敵人配色，render/style/shader.js）
    game.scene.add(this.mesh);
    // 任務中才建立的機體（增援、友軍 AC、Boss 的部位、換模型）：材質與半透明版在背景編譯（render-setup.js）
    if (game.warmLate) game.warmLate(this.mesh);
    this.pos = new THREE.Vector3();
    this.vel = new THREE.Vector3();
    this.yaw = 0;
    this.aimYaw = 0;
    this.aimPitch = 0;
    this.maxHp = Math.round(this.stats.ap * (opts.hpMul || 1));
    this.hp = this.maxHp;
    this.dmgMul = opts.dmgMul || 1;
    this.enMax = this.stats.enCap;
    this.en = this.enMax;
    this.enDelay = 0;
    this.acsMax = this.stats.stab * (opts.stabMul || 1);
    this.acs = 0;
    this.staggerT = 0;
    this.acsDecayDelay = 0;
    this.radius = (opts.radius || 1.3) * this.scale;
    this.aiSkill = opts.aiSkill || 1;
    this.etype = opts.etype || null; // ENEMY_TYPES 的鍵（攻擊權杖的權重與招式，data/ai.js）
    this.ace = !!opts.ace; // 敵對 AC：一律主攻、不會跟丟目標
    this.af = opts.af || 0; // 詞綴（data/affix.js、mech-affix.js）
    this.afs = 0;
    this.sq = opts.sq || 0; // 編隊編號（無線電）
    this.themeFoe = !!opts.themeFoe;
    this.pvpAi = !!opts.pvpAi;
    this.pvpTeam = opts.pvpTeam !== undefined ? opts.pvpTeam : opts.team === 'enemy' ? -1 : 0;
    this.dk = DS; // 距離與尺寸的倍率（程式裡的數字照舊尺度寫再乘它）
    this.hoverH = (opts.hoverH || 7) * this.dk;
    this.turnRate = opts.turnRate || 14;
    this.explodeOnDeath = opts.explodeOnDeath || null;
    this.grounded = true;
    this.hover = false;
    this.boost = false;
    this.qbT = 0;
    this.qbDir = new THREE.Vector3();
    this.abT = 0;
    this.dead = false;
    this.flying = !!opts.flying;
    this.t = Math.random() * 10;
    this.moving = false;
    this.speedMul = opts.speedMul || 1;
    this.kitsMax = 3 + this.pmv('kits');
    this.kits = this.kitsMax;
    this.kitHeal = 0.4 + this.pmv('kitHeal');
    this.gearSetup(); // 零件品級的詞條（mech-gear.js）
    this.dmgTaken = 0;
    this.smokeT = 0;
    this.iFrames = 0;
    this.weapons = {};
    this.initWeapons();
    this.allyT = opts.allyDur || 0;
    this.departing = false;
    this.recoil = { l: 0, r: 0, bl: 0, br: 0 };
    this.swing = { l: 0, r: 0 };
    this.melee = {
      active: false,
      stage: 0,
      t: 0,
      queued: -1, // 排入的下一招（段號；−1＝沒有）
      hit: new Set(),
      dir: new THREE.Vector3(0, 0, -1),
      target: null,
    };
    this.comboHits = 0;
    this.comboT = 0;
    this.lock = null;
    this.ai = opts.ai || null;
    this.aiState = {
      strafe: Math.random() < 0.5 ? 1 : -1,
      timer: 0,
      qbT: 0,
      jumpT: 0,
      want: (opts.wantDist || 22) * DS,
      fireT: 0,
      pattern: 0,
      patT: 0,
      phase: 1,
      stuck: 0,
    };
    this.specialInit(); // 特殊敵人的附加模型與狀態（mech-special.js）
    this.sfxNeed();
  }
  // 這台機體自己的 AI 音效群組（lib/sfx3/<群組>.js）：生成時載入（audio.js 的 needGroup，沒有這個群組就略過）
  sfxNeed() {
    if (this.isPlayer || !this.game) return;
    const t = this.etype;
    if (t) {
      SFX.needGroup('e_' + (t === 'mt_dome' ? 'dome' : t.replace(/_/g, '')));
      SFX.needGroup('foe_' + t);
    }
    const n = (this.name || '').toLowerCase().match(/[a-z]+/);
    if (n) {
      SFX.needGroup('ace_' + n[0]);
      SFX.needGroup('ac_' + n[0]);
    }
    if (this.ai) SFX.needGroup('ac_' + this.ai);
    // Boss 與機獸：boss3Key 要等 Boss 的資料設定好（下一格再看）
    if (this.isBoss || this.opts.bossKind || this.opts.parent)
      setTimeout(() => {
        const pre = this.bossSndPre && this.bossSndPre();
        if (pre) SFX.needGroup(pre);
      }, 0);
  }
  // 整台機體的前後傾（leanX 正值＝往前加速）：機甲與載具的正面都是 −Z，前傾是負的 x 旋轉；
  // 人形機甲幅度減小（上身的前傾在 animateMech）；坦克相反：加速時車頭微微抬起、煞車時往前點頭
  // 動作層（animateMech）要的移動資訊：水平速度÷機體速度、垂直速度、這次更新之間的轉向、落地速度、重量（0 輕～1 重）
  animExtra() {
    const FA = this.flairAnim(); // 情境動作（mech-flair.js）：要在取閃避動作之前（落地的翻滾借用同一個通道）
    const y0 = this.animYaw0 === undefined ? this.yaw : this.animYaw0;
    this.animYaw0 = this.yaw;
    const dyaw = ((((this.yaw - y0 + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    if (this.animHeavy === undefined)
      this.animHeavy = clamp((((this.stats && this.stats.weight) || 26000) - 18000) / 24000, 0, 1);
    return {
      vr: Math.hypot(this.vel.x, this.vel.z) / Math.max(1, this.stats.speed),
      vy: this.vel.y / this.dk, // 動作層照舊尺度的 m/s
      dyaw,
      landV: this.landV || 14,
      aj: this.remote ? undefined : this.airJumps, // 空中跳的次數（減少＝空中跳，動作的翻轉）
      flipGo: this.airFlipTake(), // 空域的機動：翻的方向（mech-air.js）
      evade: this.evQ ? this.evadeTake() : null, // 敵人的閃避動作（mech-dodge.js）
      airStand: !!this.air, // 空域：站立微蹲的姿勢
      heavy: this.animHeavy,
      hits: this.takeHits(),
      react: this.react
        ? {
            k: this.react.k,
            ph: clamp(this.react.t / this.react.T, 0, 1),
            sd: this.react.sd,
            w: this.react.w,
            n: this.react.n,
            v: this.react.v,
            T: this.react.T,
          }
        : null,
      hr: this.hrState(), // 依武器的受擊反應（mech-hit-react.js）
      knockF: this.knockF,
      knockX: this.knockX,
      grab: !!(this.sts && this.sts.carry), // 被抓住（螳螂的捕捉、猛禽的抓投）：掙扎的動作
      persona: this.animPersonaOf(),
      gest: this.cineGest || null, // 過場的小動作（game/cine.js 的 cineDo：垂下武器、舉槍檢查）
      bp: this.actP ? this.actNow() : null, // 招式的機身姿勢（mech-act.js）
      // 還沒察覺（待機）：砲塔左右掃視（房主看感知的狀態、客機看快照的 aw）
      calm: this.team === 'enemy' && (this.sn ? this.sn.st === 0 : ((this.aw || 0) & 7) === 1),
      fl: FA ? FA.fl : null,
      pc: FA ? FA.pc : null,
      ...this.animWeapons(),
    };
  }
  // 射擊動作要的武器狀態：各槽位的動作種類（render/mech-fire.js）、蓄力進度、換彈（0→1→0）
  takeHits() {
    const h = this.animHits;
    this.animHits = null;
    return h;
  }
  animWeapons() {
    const wk = {},
      ch = { l: 0, r: 0 },
      rl = { l: 0, r: 0 };
    for (const [slot, k, back] of ANIM_SLOTS) {
      const w = this.weapons[slot];
      if (!w || w.dropped || !w.def) continue;
      wk[k] = fireClass(w.def, back);
      if (back) continue;
      if (w.def.chargeT > 0 && w.charge > 0) ch[k] = clamp(w.charge / w.def.chargeT, 0, 1);
      if (w.reloadT > 0 && w.def.reload > 0)
        rl[k] = Math.sin(Math.PI * clamp(1 - w.reloadT / w.def.reload, 0, 1));
    }
    return { wk, ch, rl };
  }
  // 擊破時先跪倒崩落的機體：人形（二足、逆關節）的機甲，不是過場動畫
  canCollapse() {
    const m = this.model;
    return !!(
      m &&
      !m.vehicle &&
      !this.isProp &&
      !this.opts.modelKind &&
      (m.type === 'biped' || m.type === 'reverse') &&
      m.legs &&
      m.legs.length &&
      !this.cine
    );
  }
  // 受擊反應（animateMech 的 st.react）：k＝種類（data/melee.js 的 meleeReactOf），T＝秒數，sd＝往機體的哪一側推
  // （+1＝機體的 +x 右側）；房主送 rx 事件給客機。Boss 與敵對 AC 幅度小（霸體）
  // v＝這一招的受擊變化（'武器 id:段號'，data/hit-react.js 的 MELEE_HR）
  reactSet(k, T, sd, net = true, v = null) {
    // 人形、四足、戰車腳的機甲與載具（第 3 期）；專屬敵人與 Boss 的程式模型（modelKind 'boss'）之後的期數
    if (!this.model || this.isProp || (this.opts.modelKind === 'boss' && this.model.cls !== 'foe')) return;
    const w = this.isBoss ? 0.3 : this.ace || this.ai === 'ac' || this.isElite ? 0.5 : 1;
    this.react = {
      k,
      t: 0,
      T: Math.max(0.1, T),
      sd: sd || 0,
      w,
      n: ((this.react && this.react.n) || 0) + 1,
      hold: 0,
      v,
    };
    if (k === 'down' && !this.pilotEnt() && !this.isBoss && w >= 1 && !this.model.vehicle)
      this.hitStunT = Math.max(this.hitStunT || 0, DOWN_STUN); // 被打倒：一般敵人爬起來之前不能行動
    const g = this.game;
    if (net && g.net && g.net.role === 'host')
      g.netEv({
        t: 'rx',
        i: this.id,
        k,
        T: +this.react.T.toFixed(2),
        s: Math.sign(sd || 0),
        v: v || undefined,
      });
  }
  // 每格（move／remoteUpdate）：被挑飛、往下砸的在空中維持姿勢，落地時換成落地／倒地（房主判斷落地，客機等 rx 事件）
  reactTick(dt) {
    const R = this.react;
    if (!R) return;
    R.t += dt;
    if (R.k === 'launch' || R.k === 'slam') {
      if (!this.remote) {
        if (this.grounded && R.t > 0.12) {
          this.reactSet(R.k === 'slam' ? 'down' : 'land', REACT_T[R.k === 'slam' ? 'down' : 'land'], R.sd);
          if (R.k === 'slam') this.game.fx.dust(this.pos.clone(), 2.4, 10); // 砸在地上
          return;
        }
        if (!this.grounded && R.t > R.T * 0.5 && (R.hold += dt) < 3) R.t = R.T * 0.5; // 空中維持
      } else if (R.t > R.T * 0.5 && (R.hold += dt) < 2.5) R.t = R.T * 0.5;
    }
    // 被打飛：往後滑時腳下揚塵（房主，dust 會轉送給客機）
    if (R.k === 'blow' && !this.remote && this.grounded && R.t < R.T * 0.75) {
      const v = Math.hypot(this.vel.x, this.vel.z);
      if (v > 5 * this.dk && (this.reactDust = (this.reactDust || 0) - dt) <= 0) {
        this.reactDust = 0.06;
        this.game.fx.dust(this.pos.clone(), 1.3, 3);
      }
    }
    if (R.t >= R.T) {
      this.react = null;
      // 被處決中：每一下的反應結束後回到撐住的姿勢
      if (
        R.k !== 'held' &&
        !this.remote &&
        this.execBy !== null &&
        this.execBy !== undefined &&
        this.staggerT > 0.15
      )
        this.reactSet('held', this.staggerT, 0);
    }
  }
  meleeReactOfStage(d, i) {
    return meleeReactOf(meleeMove(d, i)); // 測試用
  }
  meleeClipOf(d, i) {
    return MeleeAnim.clipFor(d, i); // 測試用
  }
  meleeCatOf(d, i) {
    return meleeCat(d, i); // 測試用
  }
  // 近戰把目標往它自己的哪一側推（+1＝目標的 +x）：右手的橫斬往攻擊者的左邊掃、反手往右，左手武器相反
  meleePushSide(t, st) {
    const m = this.melee,
      f = m.dir;
    let s = st.mirror ? 1 : -1; // +1＝往攻擊者的右邊
    if (m.slot === 'larm') s = -s;
    const px = -f.z * s,
      pz = f.x * s; // 攻擊者的右邊＝(−z, x)
    const c = Math.cos(t.yaw || 0),
      sn = Math.sin(t.yaw || 0);
    const lx = px * c - pz * sn;
    return lx >= 0 ? 1 : -1;
  }
  // 頓格：自己（與 other）在 sec 秒內時間放慢到 HITSTOP_K（move／remoteUpdate）；全場不變慢
  hitStopLocal(sec, other) {
    sec *= pk(this, 'pStop'); // 節奏調整室的頓格
    if (!(sec > 0)) return;
    this.hsT = Math.max(this.hsT || 0, sec);
    if (other && other !== this && !other.dead && other.hitStopLocal)
      other.hsT = Math.max(other.hsT || 0, sec);
  }
  // 受擊的動作（animateMech 的 st.hits）：d＝打過來的方向（世界，攻擊者 → 自己），k＝強度；也記下失衡的倒向
  hitAnim(d, k) {
    if (!d || !this.model || this.model.vehicle) return;
    const c = Math.cos(this.yaw),
      s = Math.sin(this.yaw);
    const lx = d.x * c - d.z * s,
      lz = d.x * s + d.z * c,
      l = Math.hypot(lx, lz);
    if (l < 1e-4) return;
    const F = this.fla;
    if (F && F.pc && F.pc.kind && F.pc.kind !== 'loco') this.flairStop(F); // 被打：待機、原地轉身的片段讓給受擊反應（mech-flair.js）
    if (F) F.calmT = 0;
    const h = this.animHits || (this.animHits = []);
    h.push({ x: lx / l, z: lz / l, k });
    if (this.game && this.game.hmOnHit) this.game.hmOnHit(this, lx / l, lz / l, k); // HUD 的動態（game/hud-motion.js）
    if (h.length > 4) h.shift();
    this.knockF = lz / l;
    this.knockX = lx / l;
  }
  // 個性（電腦的機體，依名稱固定）：前傾、待機的晃動、轉頭
  animPersonaOf() {
    if (this.animPersona !== undefined) return this.animPersona;
    if (this.isPlayer || !this.name || this.team === 'player') return (this.animPersona = null);
    let h = 2166136261;
    for (const ch of this.name) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    const r = (n) => ((h >>> (n * 8)) & 255) / 255;
    return (this.animPersona = { lean: -0.1 + 0.16 * r(0), sway: 0.5 + r(1), look: 0.5 + 1.1 * r(2) });
  }
  leanTilt() {
    const l = this.leanX || 0;
    if (this.model.cls === 'vehicle') return l * 0.5;
    return this.model.vehicle ? -l : -l * 0.35;
  }
  // 機甲模型：模型組由遊戲決定（伺服器模式依玩家／敵人選伺服器預設組或玩家上傳的模型組，見 game/local-lib.js）
  // noMerge：先不合併網格（swapModel 要先拿掉已丟出的武器）
  buildRig(noMerge) {
    const g = this.game;
    this.modelSrc = g.mechSource ? g.mechSource(this.opts) : null;
    // 整台的外殼（opts.shell：重裝機甲 MAULER）不看模型來源：asm 的零件只是骨架
    const rig = buildMech(
      this.asm,
      this.pal,
      this.scale / MB, // 機甲的建模尺寸已經是新尺度
      this.opts.shell
        ? {
            shell: this.opts.shell,
            shellHead: this.opts.shellHead,
            shellSide: this.opts.shellSide,
            shellFlip: this.opts.shellFlip,
          } // shellHead：頭換成別的武器（四足的砲車）、shellSide：兩側換成別的設備（四足的小型機）
        : { source: this.modelSrc },
    );
    return noMerge ? rig : this.mergeModel(rig);
  }
  // 網格依材質合併（render/mesh-merge.js，降低 draw call）：只在遊戲實體做，模型庫、機甲庫的展示台不合併。
  // 動作 IK 要量腳底的網格，所以機甲先量好（ikMeasure）再合併。opts.noMerge 時不合併
  mergeModel(rig) {
    if (!rig.vehicle)
      measureHitBoxes(rig); // 部位判定的外框（render/hit-parts.js）：合併網格之前量
    else if (!rig.merged) measureBodyBoxes(rig, rigRefs(rig, rig.dmg)); // 載具、Boss、機獸：體素化的外框（專屬敵人在 foe-merge.js 量）
    if (this.opts.noMerge) return rig;
    if (!rig.vehicle && rig.legs) ikMeasure(rig);
    if (!rig.vehicle) measureBlades(rig); // 刀光用的刀尖（entities/mech-trails.js）
    if (!rig.vehicle) measureBlades(rig); // 刀光用的刀尖（entities/mech-trails.js）
    return mergeRig(rig);
  }
  // 換成新的模型（客機下載完玩家的模型組後）：保留位置、可見度與已丟出的武器，只換外觀
  swapModel() {
    if (this.opts.modelKind) return;
    const g = this.game;
    const old = this.mesh;
    const vis = old.visible;
    g.scene.remove(old);
    if (this.glare) {
      this.glare.forEach((m) => g.scene.remove(m));
      this.glare = null;
    }
    this.model = this.buildRig(true);
    this.mesh = this.model.group;
    if (this.team === 'enemy' && !RIVAL_PALS.has(this.pal)) tagTeam(this.mesh);
    this.mesh.position.copy(old.position);
    this.mesh.rotation.copy(old.rotation);
    this.mesh.visible = vis;
    for (const k of ['rarm', 'larm']) {
      const w = this.weapons[k];
      if (w && w.dropped) {
        const wm = this.model.arms[w.side > 0 ? 'r' : 'l'].weapon;
        for (const c of [...wm.children]) wm.remove(c);
      }
    }
    this.mergeModel(this.model); // 拿掉丟出的武器之後才合併
    g.scene.add(this.mesh);
    if (g.warmLate) g.warmLate(this.mesh);
  }
  // 駕駛員加成值（沒有時為 0）
  pmv(k) {
    return (this.pm && this.pm[k]) || 0;
  }
  // 依組裝建立武器狀態；武器定義套用駕駛員技能與熟練度（複製的副本，不動共用資料）
  initWeapons() {
    for (const s of ['rarm', 'larm', 'rback', 'lback']) {
      let def = partById(s.endsWith('arm') ? 'arm' : 'back', this.asm[s]);
      const fist =
        s.endsWith('arm') &&
        def.type === 'none' &&
        !this.model.vehicle &&
        !(this.model.arms && this.model.arms.r && (this.model.arms.r.noArms || this.model.arms.r.sideMount)); // 沒有手臂、兩側是掛點的外殼不出拳
      if (fist) def = FIST_DEF; // 空手 → 拳擊
      def = pilotWeaponDef(def, this.pm, s);
      this.weapons[s] = {
        def,
        ammo: def.ammo || 0,
        mag: def.mag || 0,
        cd: 0,
        reloadT: 0,
        charge: 0,
        charging: false,
        side: s[0] === 'r' ? 1 : -1,
        slot: s,
        dropped: fist,
        ownerId: this.id,
      };
    }
    this.shield =
      this.weapons.rback.def.type === 'shield' || this.weapons.lback.def.type === 'shield'
        ? Math.max(this.weapons.rback.def.absorb || 0, this.weapons.lback.def.absorb || 0)
        : 0;
  }
  // 近戰訓練的判定事件（game/tutorial.js 的 tutEv）：只有教學中的玩家機體
  tutE(k, o) {
    const g = this.game;
    if (this.gx) this.gearEv(k, o); // 零件品級的詞條（mech-gear.js）
    if (g.tut && this === g.player) g.tutEv(k, o);
    if (this.pm) this.lgEv(k, o); // 傳說模組（mech-legend.js）
    if (this.syEv) this.syEv(k, o); // 風格評價也用這些事件（mech-style.js）
  }
  // 玩家操作的機體（單機與多人的玩家，不含友軍、敵人與 PvP 電腦）：失衡後保護只給它們
  // 暗殺的條件（takeDamage）：攻擊者是玩家操作的機體、在我背後 ±60°；Boss、部位、敵對 AC、目標物不行
  backstabBy(from) {
    if (!from || !from.pilotEnt || !from.pilotEnt() || this.isBoss || this.ace || this.opts.ace) return false;
    if (['part', 'objective', 'convoy', 'ac', 'holo'].includes(this.ai) || this.opts.parent !== undefined)
      return false;
    const dx = from.pos.x - this.pos.x,
      dz = from.pos.z - this.pos.z;
    const d = Math.hypot(dx, dz) || 1;
    // 面向＝(−sin yaw, −cos yaw)；攻擊者在背後＝和面向的夾角大於 120°
    return (-Math.sin(this.yaw) * dx - Math.cos(this.yaw) * dz) / d < -0.5;
  }
  pilotEnt() {
    return this.team === 'player' && typeof this.slot === 'number' && !this.pvpAi;
  }
  // 超出作戰區域（±lim）：往場內推回；最外到 limOut（collide 的 soft）。oob＝超出的距離
  oobPush(w, dt) {
    if (!w.fenced) {
      this.oob = 0; // 相接的地圖沒有作戰區域的邊（Boss 把區域縮小之後才有）
      return;
    }
    let ex = 0;
    const Z = w.zone;
    for (const a of ['x', 'z']) {
      const p = this.pos[a],
        lo = Z[a === 'x' ? 0 : 2],
        hi = Z[a === 'x' ? 1 : 3];
      const e = p > hi ? p - hi : p < lo ? lo - p : 0;
      if (e <= 0) continue;
      ex = Math.max(ex, e);
      // 往外的速度上限越外面越低，超出 4 m 後只能往內；另外一直往內加速（放開按鍵也會慢慢回到場內）
      const sg = p > hi ? 1 : -1;
      const v = Math.min(this.vel[a] * sg, 16 * (1 - e / 4)) - (16 + e * 3) * dt;
      this.vel[a] = sg * v;
    }
    this.oob = ex;
  }
  center() {
    const m = this.model;
    // 中心是空的模型（多足要塞、起重要塞…）：改用外框上靠近重心的點（render/hit-parts.js 的 rig.hbC，模型座標），
    // 瞄準、爆炸、特效才會落在機體上
    if (m.hbC) {
      const G = m.group;
      return new THREE.Vector3().copy(m.hbC).multiply(G.scale).applyEuler(G.rotation).add(this.pos);
    }
    return new THREE.Vector3(this.pos.x, this.pos.y + m.height * 0.5, this.pos.z);
  }
  // 槍口（render/muzzle.js：buildMech 量模型掛的節點；2026-11-18 以前一律是手腕／肩上武器座）。
  // part：'rear' 尾端（火箭筒的後焰、莢艙的煙）、'mid' 機匣（彈殼）。沒有節點的（步行機、載具、Boss 的模型）照舊用手與武器座
  muzzle(slot, part) {
    const w = this.weapons[slot];
    const A = this.model.arms && this.model.arms[w && w.side > 0 ? 'r' : 'l'];
    const arm = slot.endsWith('arm');
    const v = new THREE.Vector3();
    if (!A) return this.center();
    // 沒有手臂的外殼（四足的砲車）：手上武器的槍口＝頭上的主砲（專屬敵人的行為照舊問 muzzle('rarm')）
    if (arm && A.noArms) {
      const H = this.model.arms.l;
      if (H.bmz) return (part === 'rear' ? H.bmzRear : part === 'mid' ? H.bmzMid : H.bmz).getWorldPosition(v);
    }
    this.rigMz(A);
    const pre = arm ? 'mz' : 'bmz';
    const n = A[pre + (part === 'rear' ? 'Rear' : part === 'mid' ? 'Mid' : '')] || (arm ? A.hand : A.back);
    n.getWorldPosition(v);
    return v;
  }
  // 載具、專屬敵人、Boss 的模型：第一次用到時量手／武器座底下的網格（render/muzzle.js 的 rigMuzzle）
  rigMz(A) {
    if (A.aim || A.mzDone) return;
    A.mzDone = true;
    rigMuzzle(A);
  }
  // 槍口被牆擋住（貼著掩體開火，槍管穿進牆裡）：從手／武器座往槍口找第一個碰到的位置，退回那裡發射（不會隔牆打人）
  muzzleSafe(slot, mz) {
    const w = this.weapons[slot];
    const A = this.model.arms && this.model.arms[w && w.side > 0 ? 'r' : 'l'];
    const W = this.game.world;
    if (A) this.rigMz(A);
    if (!A || !A.mz || !W || !W.hitsWorld) return mz;
    const base = (slot.endsWith('arm') ? A.hand : A.back).getWorldPosition(new THREE.Vector3());
    const p = new THREE.Vector3();
    let last = base;
    for (let i = 1; i <= 6; i++) {
      p.copy(base).lerp(mz, i / 6);
      if (W.hitsWorld(p)) return last.clone();
      last = p.clone();
    }
    return mz;
  }
  // 排隊中的導彈（依序從各發射管射出，房主／單機）
  mslTick() {
    const q = this.mslQ;
    while (q.length && this.t >= q[0].at) q.shift().go();
    if (this.dead) q.length = 0;
  }
  // 導彈的發射管 i（世界座標）與發射方向（莢艙的朝向往上抬）；沒有發射管時是槍口＋往上
  tubeAt(slot, i) {
    const w = this.weapons[slot];
    const A = this.model.arms && this.model.arms[w && w.side > 0 ? 'r' : 'l'];
    if (A) this.rigMz(A);
    if (!A || !A.tubes || !A.tubes.length) return null;
    const t = A.tubes[i % A.tubes.length];
    const pos = t.getWorldPosition(new THREE.Vector3());
    const q = A.back.getWorldQuaternion(new THREE.Quaternion());
    return { pos, dir: A.tubeDir.clone().applyQuaternion(q).normalize(), n: A.tubes.length };
  }
  aimDirTo(target) {
    const from = this.center();
    const to = target.clone();
    return to.sub(from).normalize();
  }
  canAct() {
    return !this.dead && !this.downed && this.staggerT <= 0 && !(this.hitStunT > 0);
  }
  useEn(v) {
    if (this.en < v) return false;
    this.en -= v;
    this.enDelay = this.stats.parts.generator.delay;
    if (this.pm && v > 0) this.lgEnCheck(); // 傳說模組「過載核心」：EN 用完（mech-legend.js）
    return true;
  }

  fire(slot, targetPos, targetEnt) {
    const w = this.weapons[slot],
      d = paceDef(this, w.def), // 節奏調整室的倍率（data/pace.js；調整室以外原樣）
      g = this.game;
    if (d.type === 'none' || d.type === 'shield') return false;
    if (this.devMount) return false; // 在固定砲台上：自己的武器不能用（game/devices-guns.js）
    if (this.clash || this.sxe || this.grab) return false; // 拼刀、情境處決、抓著敵人（mech-clash.js、mech-grab.js）
    if (w.tierOff) return false; // Boss 改版：負責這把武器的部位被打壞了
    if (w.bodyOff) return false; // 身體區域壞了，這把武器暫時停火（mech-boss.js 的指揮艦）
    // 傳說模組「殘影誘餌」：被騙的敵人改打殘影（mech-legend.js）
    if (targetEnt && targetEnt.lgDecoy && this.lgFooled && this.lgFooled === targetEnt.lgDecoy.id) {
      if (targetEnt.lgDecoy.t > 0) {
        if (targetEnt.rsBaitShot) targetEnt.rsBaitShot(this); // 共鳴「誘餌砲擊」（mech-legend.js）
        targetPos = targetEnt.lgDecoy.pos.clone();
        targetEnt = null;
      } else this.lgFooled = 0;
    }
    if (!this.canAct()) return false;
    if (this.rxJamT > 0) return false; // 屬性反應的 EMP 干擾：不能開火（mech-react.js）
    if (g.camp && this.pilotEnt() && g.campRuleBlocks(d)) return false; // 委託板的規則：禁用的武器（game/board.js）
    if (g.crowd && w.cd <= 0 && this.t - (this.crowdFireT || -9) > 0.4) {
      this.crowdFireT = this.t;
      g.crowdScare(this.pos, 45); // 開火聲：附近的小人受驚（crowd.js）
    }
    if (d.type === 'melee' && this.pilotEnt()) this.cueArmSet('p'); // 提示中按近戰＝彈刀（meleeClash）
    if (this.melee.active && d.type !== 'melee') {
      // 近戰 → 射擊（docs/melee-combo-design.md 第 1 期）：玩家的近戰打中過、過了 LINK_SHOT_AT 時，
      // 另一隻手或肩上的射擊武器可以中斷近戰立刻開火；目標在附近時這一發是零距離射擊（傷害加成）
      const m = this.melee,
        cur = meleeMove(this.weapons[m.slot].def, m.stage);
      if (!(this.pilotEnt() && m.hitAny && cur && slot !== m.slot && m.t > cur.dur * LINK_SHOT_AT))
        return false;
      if (w.cd > 0 || w.reloadT > 0 || (usesAmmo(d) && w.mag <= 0)) return false;
      const near = m.target && !m.target.dead && m.target.pos.distanceTo(this.pos) < LINK_SHOT_R * this.dk;
      this.meleeEnd();
      this.tutE('link', { near });
      if (!near) return this.fire(slot, targetPos, targetEnt);
      const k0 = this.dmgMul;
      this.dmgMul *= LINK_SHOT_K;
      try {
        return this.fire(slot, targetPos, targetEnt || m.target);
      } finally {
        this.dmgMul = k0;
      }
    }
    // 收招的冷卻：寬限中的近戰不受它擋（接下一招）
    const graceOk =
      d.type === 'melee' && !this.melee.active && this.meleeGrace && this.meleeGrace.slot === slot;
    if ((w.cd > 0 && !graceOk) || w.reloadT > 0) return false;
    if (usesAmmo(d) && w.mag <= 0) {
      if (w.ammo <= 0) {
        if (this.isPlayer && !w.emptyCue) {
          // 彈藥用完：空扳機＋ECHO 提醒（docs/audio-design.md 第 4 期）
          w.emptyCue = true;
          SFX.empty();
          g.voiceCue('ammoOut');
        }
        if (slot.endsWith('arm') && !w.dropped) this.dropWeapon(slot);
        return false;
      }
      w.reloadT = d.reload * this.gearRldK(slot); // 速裝（mech-gear.js）
      if (this.isPlayer) SFX.reloadStart(d.type === 'missile' || d.type === 'shell' || d.type === 'grenade');
      return false;
    }
    const muzzle = this.muzzleSafe(slot, this.muzzle(slot)); // 槍口（貼牆時退回牆前）
    if (g.paceLab && g.paceLab.stats && this.pilotEnt() && d.type !== 'melee')
      g.paceLab.stats.shots += d.type === 'shotgun' ? d.pellets || 1 : d.type === 'missile' ? 0 : 1; // 節奏調整室的命中率
    const from = this.center();
    if (this.pilotEnt()) g.aiFireNoise(this, d.type); // 開火的聲音（敵人起疑，game/ai-director.js）
    if (this.pm) this.lgFired(d, targetEnt); // 傳說模組「浮游砲『回聲』」（mech-legend.js）
    if (this.af) this.afShowT = this.t; // 詞綴的隱形：開火時現形（mech-affix.js）
    const SP = this.isPlayer ? null : muzzle;
    // 火控的距離輔助：依距離決定預判準度與集彈（data/parts.js 的 fcsAssist）
    const tgtOk = targetEnt && !targetEnt.dead && targetEnt.center;
    const distT = (tgtOk ? targetEnt.center() : targetPos).distanceTo(muzzle);
    const assist = this.fcsAssist(distT);
    // 空域：敵人打飛行中的目標（mech-air.js）：雷射先拉預警線、子彈越遠越散、曳光放大
    const airFoe = !!(g.airMode && tgtOk && targetEnt.air && !this.pilotEnt());
    // 電腦瞄準人形機甲的部位（aimPartOff）：攔截點從目標中心移到那個部位
    const aoff = tgtOk ? this.aimPartOff(targetEnt, d, w) : null;
    if (tgtOk && (d.type === 'bullet' || d.type === 'shotgun' || d.type === 'shell')) {
      targetPos = this.leadPoint(targetEnt, d.speed, muzzle); // 依彈速算攔截點
      if (aoff) targetPos.add(aoff);
    } else if (tgtOk && (d.type === 'laser' || d.type === 'empbeam')) {
      targetPos = targetEnt.center(); // 即時命中：不預判
      if (aoff) targetPos.add(aoff);
    }
    if (airFoe && (d.type === 'laser' || d.type === 'empbeam')) {
      const at = this.airBeamGate(w, d, muzzle, targetEnt);
      if (!at) return false;
      targetPos = at;
    }
    const airSp = airFoe ? this.airAimK(targetEnt, distT)[1] : 1;
    // 高度優勢：射手比目標高 → 擴散縮小；比目標低 → 擴散放大（每 3 m 高度差 ±7%，上限 ±45%）
    let hmul = 1;
    if (targetEnt && !targetEnt.dead) {
      const dy = this.center().y - targetEnt.center().y;
      hmul = clamp(1 - (dy / this.dk) * 0.07, 0.55, 1.45);
    }
    this.heightMul = hmul;
    const steady = (this.hoverMode === 1 ? 0.5 : 1) * (this.buffT > 0 ? 0.6 : 1); // 懸浮（定高）時瞄準穩定；指揮官 MT 強化
    // 持續射擊的時間（機槍越打越準、加特林的轉速）：間隔太久就重新起算
    const gap = this.t - (w.lastShot === undefined ? -99 : w.lastShot);
    w.streak = gap > Math.max(0.3, d.rof * 1.6) ? 0 : (w.streak || 0) + gap;
    w.lastShot = this.t;
    const conv = d.conv ? 1.15 - 0.7 * clamp(w.streak / d.conv, 0, 1) : 1;
    // 霰彈：理想射程以內越近越集中
    const near = d.near ? clamp(distT / (d.ideal || 14 * this.dk), 0.45, 1) : 1;
    // 邊閃邊打（data/ranged.js、mech-ranged.js）：QB、完美 QB 反擊、最高點、落地、繞射的加成，只給玩家操作的機體
    const noBonus = !!g.paceLab; // 節奏調整室：沒有任何加成（邊閃邊打、蓄力的強力彈）
    const rb = this.pilotEnt() && RB_TYPES.has(d.type) && !noBonus ? this.rbShot() : null;
    if (rb && this.game.tut) this.tutE('rbFire', { tags: rb.tags, slot }); // 遠程訓練（tutorial-ranged.js）：開火時的加成
    // 蓄力射擊（data/charge.js、mech-charge.js）：這一發是不是強力彈
    if (this.pilotEnt()) this.pwLast = { e: tgtOk ? targetEnt : null, p: targetPos.clone() };
    const pwfx = this.pilotEnt() && !noBonus ? this.pwShot(slot, w, d) : null;
    const pwK = pwfx ? (this.pwFollow ? this.pwFollow.k : this.pwKind(d)) : null;
    const spread =
      (d.spread || 0) *
        (slot.endsWith('arm') ? 1.3 - this.stats.parts.arms.aim * 0.6 : 0.55) *
        hmul *
        steady *
        (this.supK || 1) * // 壓制射擊（沒拿到攻擊權杖）的擴散
        assistSpread(assist) *
        conv *
        near *
        (rb ? rb.spread : 1) *
        (pwfx ? pwfx.spread : 1) *
        (this.wpOff && this.wpOff.sen ? WP.SEN_SPREAD : 1) * // 感測器被打壞（mech-weak.js）
        (this.body ? this.bodyK('spread') : 1) * // Boss 的身體區域壞了（mech-body.js）
        (this.gx ? this.gearSpreadK(distT, slot) : 1) * // 零件品級的詞條（mech-gear.js）
        airSp +
      (hmul > 1 ? 0.015 * (hmul - 1) * 4 : 0);
    // 彈道方向：從實際槍口指向瞄準點（不是從機體中心），手部與肩部武器落點都對準準星
    const dir = targetPos.clone().sub(muzzle).normalize();
    // 玩家操作的機體用武器的數值；電腦（敵人、友軍）乘 npcK，武器調強時敵人的威脅不跟著變
    const pilot = this.pilotEnt();
    // opts.slotDmg＝{ 武器槽: 倍率 }：這個武器槽的傷害另外乘（逆足步行機多出來的副武器：手上的第二把與頭頂的機槍壓低，總火力不變）
    const dk = pilot ? 1 : (d.npcK || 1) * ((this.opts.slotDmg && this.opts.slotDmg[slot]) || 1);
    const pwN = pwK === 'slug' ? d.pellets || 1 : 1; // 獨頭彈＝所有彈丸合成一發
    const arK = pilot && w.arN > 0 && !noBonus ? FEEL.AR_DMG : 1; // 主動裝填成功的彈匣（mech-feel.js）
    const lgK = this.pm ? this.lgShotK(d, w) : 1; // 模組「補給回收」、極致技能「終彈」（mech-legend.js）
    const gk = this.gx ? this.gearShotK(slot, w, d, distT, rb, tgtOk ? targetEnt : null) : null; // 零件品級的詞條（mech-gear.js）
    const dmg =
        d.dmg *
        this.dmgMul *
        dk *
        (rb ? rb.dmg : 1) *
        (pwfx ? pwfx.dmg * pwN : 1) *
        arK *
        lgK *
        (gk ? gk.d : 1),
      imp =
        d.impact *
        this.dmgMul *
        (rb ? rb.imp : 1) *
        (pwfx ? pwfx.imp * pwN : 1) *
        (gk ? gk.i : 1) *
        (this.pm ? this.lgShotImpK(d, w) : 1);
    const rbT = rb && rb.tags ? { rb: rb.tags } : null; // 投射物打中時顯示提示（projectile.js 的 rbHit）
    // 追尾視角／第一人稱的準星壓在鎖定目標的弱點上（game/weak.js 的 wpAimTick）：這一發算打在那個弱點
    const wpk = pilot && tgtOk && this.wpAim && this.wpAim.e === targetEnt ? this.wpAim.k : null;
    // 敵人的導彈、火箭彈、榴彈可以打掉（hazards2.js 的 shotInit）：擊落時在原地爆炸
    const foeShot = !pilot && this.team === 'enemy' && !g.pvp;
    // 蓄力射擊：充能用的射擊編號（一次射擊只算一次）、強力彈的外觀與命中判定
    const pwX = {};
    // 手感（mech-feel.js）：投射物記下武器種類，打中時依種類做受擊反應
    if (pilot) Object.assign(pwX, { wty: d.type, mg: !!(d.conv || d.spin) });
    if (pilot && this.pwKind(d)) {
      if (!pwfx) Object.assign(pwX, { pwSlot: slot, pwGrp: (this.pwSeq = (this.pwSeq || 0) + 1) });
      else {
        pwX.pwk = pwK;
        pwX.scale = pwfx.scale;
        if (pwfx.hitR) pwX.hitR = pwfx.hitR * this.dk; // 加在彈道修正的 hitR 上（aimX 之後）
      }
    }
    // 彈道修正與命中判定（只給玩家操作的機體）：子彈差一點擦過時往鎖定的目標偏轉，判定半徑加大
    const aimX =
      pilot && tgtOk && (d.bend || d.hitR || rb)
        ? {
            target: targetEnt,
            bend: (d.bend || 0) * (0.5 + assist) * (rb ? rb.bend : 1),
            hitR: (d.hitR || 0) + (rb ? rb.hitR : 0),
          }
        : null;
    if (pwX.hitR && aimX) pwX.hitR += aimX.hitR;
    const shoot = (dirv, kind, extra) => {
      if (g.range && this === g.player) g.rangeShot(d.id); // 靶場的命中率
      g.projectiles.push(
        new Projectile(
          g,
          Object.assign(
            {
              pos: muzzle.clone(),
              vel: dirv.clone().multiplyScalar(d.speed),
              kind,
              dmg,
              impactV: imp,
              team: this.team,
              owner: this,
              color: d.color,
              life: d.range / d.speed + 0.3,
              wid: d.id,
              fall: d.ideal ? [d.ideal, d.range] : null, // 實彈的距離衰減（projectile.js）
            },
            aimX || {},
            rbT || {},
            wpk ? { wpk } : {},
            pwX,
            airFoe && kind === 'bullet' ? { scale: 2.2 } : {}, // 空域：敵人的曳光放大（看得出從哪裡打來）
            this.pm ? this.lgShotX(kind) || {} : {}, // 傳說模組：貫穿彈、分裂彈頭（mech-legend.js）
            gk && gk.pierce && kind === 'bullet' ? { pierce: true } : {}, // 零件品級的穿甲彈（mech-gear-gold.js）
            extra || {},
          ),
        ),
      );
    };
    const jitter = (v) => {
      const r = new THREE.Vector3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(spread);
      return v.clone().add(r).normalize();
    };
    switch (d.type) {
      case 'bullet':
        shoot(jitter(dir), 'bullet');
        g.fx.muzzle(muzzle, dir, d.color || 0xffd080, slot.endsWith('back') ? 1.1 : 0.9);
        g.fx.casing(this.muzzle(slot, 'mid'), w.side, dir); // 彈殼從機匣彈出
        SFX.shot('bullet', d.id, muzzle, this, slot);
        SFX.casing(muzzle, !!d.spin && slot.endsWith('back'));
        w.cd = d.rof * (d.spin ? 2.5 - 1.5 * clamp(w.streak / d.spin, 0, 1) : 1); // 加特林：轉速慢慢提升
        this.recoil[w.side > 0 ? 'r' : 'l'] = 0.35;
        if (slot.endsWith('back')) this.recoil[w.side > 0 ? 'br' : 'bl'] = 0.35; // 肩上武器的轉管
        if (this.isPlayer) {
          g.rumble(
            d.id === 'w_mg' || d.id === 'bw_gat' ? 0.15 : 0.25,
            0.5,
            d.id === 'w_mg' || d.id === 'bw_gat' ? 40 : 70,
          );
          // 武器的鏡頭後座：機槍細碎、步槍明顯一點
          g.camShake = Math.max(g.camShake, d.id === 'w_mg' || d.id === 'bw_gat' ? 0.012 : 0.03);
        }
        break;
      case 'shotgun':
        if (d.enShot && !this.useEn(d.enShot * (1 - this.pmv('enWpn')) * this.lgEnK())) return false; // 能量霰彈：每發耗 EN
        for (let i = 0; i < (pwK === 'slug' ? 1 : d.pellets); i++) shoot(jitter(dir), 'bullet');
        g.fx.muzzle(muzzle, dir, 0xffa050, 1.8, 'sg'); // 霰彈槍：前方扇形的煙
        g.fx.casing(this.muzzle(slot, 'mid'), w.side, dir);
        SFX.shot('shotgun', d.id, muzzle, this, slot);
        if (!d.enShot) SFX.casing(muzzle, true);
        w.cd = d.rof;
        this.recoil[w.side > 0 ? 'r' : 'l'] = 0.9;
        if (this.isPlayer) {
          g.camShake = Math.max(g.camShake, 0.08);
          g.rumble(0.7, 0.4, 120);
        }
        break;
      case 'shell':
        shoot(
          jitter(dir),
          'shell',
          Object.assign(
            { splash: d.splash * (pwfx && pwfx.splash ? pwfx.splash : 1) },
            foeShot ? this.foeShotOpt(dmg, 'shell') : {},
          ),
        );
        {
          // 火箭筒：筒口的火光＋筒尾的後焰與煙
          const rear = this.muzzle(slot, 'rear');
          g.fx.muzzle(muzzle, dir, 0xff8040, 2.4, 'bz', rear);
          g.fx.smoke(rear, 1.2, 0x9a9ea6, 0.8, 2);
        }
        SFX.shot('shell', d.id, muzzle, this, slot);
        w.cd = d.rof;
        this.vel.addScaledVector(dir, -5);
        this.recoil[w.side > 0 ? 'r' : 'l'] = 1.2;
        if (this.isPlayer) {
          g.camShake = Math.max(g.camShake, 0.14);
          g.rumble(1.0, 0.5, 200);
        }
        break;
      case 'grenade':
        {
          let tp = targetPos.clone();
          if (targetEnt && !targetEnt.dead) {
            // 依榴彈自身飛行時間預判（追蹤的速度、火控的預判準度）
            const V = this.trackVel(targetEnt),
              k = this.leadK(distT);
            let tt0 =
              Math.min(d.range, Math.max(8 * this.dk, targetEnt.center().sub(muzzle).setY(0).length())) /
              d.speed;
            tp = targetEnt.center().addScaledVector(V, tt0 * k);
            tt0 = Math.min(d.range, Math.max(8 * this.dk, tp.clone().sub(muzzle).setY(0).length())) / d.speed;
            tp = targetEnt.center().addScaledVector(V, tt0 * k);
          }
          const hd = tp.clone().sub(muzzle);
          hd.y = 0;
          const dist = Math.min(d.range, Math.max(8 * this.dk, hd.length()));
          hd.normalize();
          const tt = dist / d.speed;
          const v = hd.multiplyScalar(d.speed);
          v.y = 13 * tt + (tp.y - muzzle.y) / tt;
          g.projectiles.push(
            new Projectile(g, {
              pos: muzzle.clone(),
              vel: v,
              kind: 'grenade',
              dmg,
              impactV: imp,
              team: this.team,
              owner: this,
              color: d.color,
              life: tt + 1.5,
              splash: d.splash * (pwfx && pwfx.splash ? pwfx.splash : 1),
              gravity: 26,
              wid: d.id,
              rb: rbT ? rbT.rb : 0,
              wpk,
              ...pwX,
              ...(foeShot ? this.foeShotOpt(dmg, 'grenade') : {}),
            }),
          );
          g.fx.muzzle(muzzle, dir, 0xff8040, 1.8); // 榴彈：槍口的火光與煙（沒有後焰）
          g.fx.smoke(muzzle, 0.9, 0x9a9ea6, 0.7, 1.6);
          SFX.shot('grenade', d.id, muzzle, this, slot);
          w.cd = d.rof;
          this.recoil[w.side > 0 ? 'r' : 'l'] = 1;
          if (slot.endsWith('back')) this.recoil[w.side > 0 ? 'br' : 'bl'] = 1;
          if (this.isPlayer) {
            g.camShake = Math.max(g.camShake, 0.12);
            g.rumble(0.8, 0.4, 180);
          }
        }
        break;
      case 'missile':
        {
          // 空域的 MS-4／MS-8（mech-air.js 的 airMlTargets）：鎖定的最多 4 台分著打、沿機首射出、追得上飛機
          const ml = this.airMlTargets(d);
          const n = ml ? d.count || 1 : this.missileN(d, targetEnt); // 多連導彈：鎖定時間不夠時發射數量較少
          this.lkT0 = this.t; // 發射後重新鎖定
          const af = ml ? this.airDirNow() : null;
          // 2026-11-18（使用者定案）：每發從莢艙的一個發射管（紅色彈頭的位置）輪流射出、間隔 MSL_GAP 秒，
          // 先沿莢艙的朝向（往上抬）飛出去再轉向目標。沒有發射管的（步行機等）照舊從槍口往上
          const mk = (i, pos, dir0) => {
            const up = dir0
              ? dir0
                  .clone()
                  .add(new THREE.Vector3(rnd(-0.08, 0.08), rnd(-0.04, 0.08), rnd(-0.08, 0.08)))
                  .normalize()
              : new THREE.Vector3(rnd(-0.6, 0.6), 1.2, rnd(-0.6, 0.6)).normalize();
            const v = ml
              ? af
                  .clone()
                  .add(new THREE.Vector3(rnd(-0.25, 0.25), rnd(0, 0.3), rnd(-0.25, 0.25)))
                  .normalize()
                  .multiplyScalar(AIR.ML_V)
              : up.multiplyScalar(d.speed);
            const mlx = ml
              ? {
                  dmg: dmg * AIR.ML_DMG,
                  target: ml.length ? ml[i % ml.length] : targetEnt,
                  turn: AIR.ML_TURN,
                  life: AIR.ML_R / AIR.ML_V + 1.5,
                  aam: true,
                }
              : null;
            const tgt = targetEnt && !targetEnt.dead ? targetEnt : null;
            g.projectiles.push(
              new Projectile(g, {
                pos: dir0
                  ? pos.clone()
                  : pos.clone().add(new THREE.Vector3(rnd(-0.3, 0.3), 0.3, rnd(-0.3, 0.3))),
                vel: v,
                kind: 'missile',
                dmg,
                impactV: imp,
                team: this.team,
                owner: this,
                color: 0xffb3b3,
                life: d.range / d.speed + 1.5,
                target: tgt,
                turn: (d.turn * 1.4 * (this.stats.parts.fcs.id === 'f_near' ? 1.5 : 1)) / hmul,
                splash: d.splash,
                wid: d.id,
                rb: rbT ? rbT.rb : 0,
                wpk,
                ...(foeShot ? this.foeShotOpt(dmg, 'missile') : {}),
                ...(mlx || {}),
              }),
            );
          };
          const tube0 = this.tubeAt(slot, 0);
          if (!tube0) for (let i = 0; i < n; i++) mk(i, muzzle, null);
          else {
            w.tubeI = w.tubeI || 0;
            for (let i = 0; i < n; i++) {
              const ti = w.tubeI++;
              const go = () => {
                if (this.dead) return;
                const T = this.tubeAt(slot, ti);
                const p = this.muzzleSafe(slot, T.pos);
                mk(i, p, T.dir);
                g.fx.muzzle(p, T.dir, 0xffc0a0, 0.8, 'ms'); // 發射管口的小閃光與往後的煙
                if (i > 0) SFX.mslTube(p, this); // 每個發射管各一聲小的「噗」（第一發是完整的發射聲；槍聲改良）
              };
              if (i === 0) go();
              else (this.mslQ || (this.mslQ = [])).push({ at: this.t + i * MSL_GAP, go });
            }
          }
          if (ml) this.airMLFired = this.t;
          if (!tube0) g.fx.muzzle(muzzle, dir, 0xffc0a0, 1.2, 'ms'); // 導彈莢艙：發射口的小閃光與往後的煙
          const smk = tube0 ? this.muzzle(slot, 'rear') : muzzle; // 莢艙的尾端冒煙
          for (let i = 0; i < 3; i++)
            g.fx.smoke(
              smk.clone().add(new THREE.Vector3(rnd(-0.4, 0.4), 0.2, rnd(-0.4, 0.4))),
              0.8,
              0xc0c4ca,
              0.8,
              2.5,
            );
          SFX.shot('missile', d.id, muzzle, this, slot);
          w.cd = ml ? Math.max(d.rof, AIR.ML_CD * Math.sqrt((d.count || 4) / 4)) : d.rof;
          if (this.isPlayer) g.rumble(0.2, 0.7, 160);
        }
        break;
      case 'emp':
        {
          if (w.cd > 0) return false;
          const nh = g.empPulse(this, d.radius, d.stun, d.color, d.id);
          w.cd = d.rof;
          if (this.gx) this.gearEmp(slot, nh); // 連鎖脈衝、後撤脈衝（mech-gear.js）
          this.recoil.l = this.recoil.r = 0.5;
        }
        break;
      case 'empbeam':
        {
          const dtb = g.lastDt || 0.016;
          if (this.empLock) {
            if (this.en >= this.enMax - 1) {
              this.empLock = false;
              if (this.isPlayer) g.flashMsg('電磁槍冷卻完成', 0x80c8ff, 1);
            } else return false;
          }
          if (!this.useEn(d.enPerSec * dtb)) {
            this.en = 0;
            this.empLock = true;
            w.firing = false;
            if (this.isPlayer) {
              g.flashAlert('電磁槍過載 — EN 回滿前無法發射');
              if (!SFX.aiPlay('emp_overload', 0.8)) SFX.play('overload', 0.8, 1.0);
            }
            return false;
          }
          w.firing = true;
          w.firingT = 0.1;
          const bdir = targetPos.clone().sub(muzzle).normalize();
          let stop = d.range;
          for (let s2 = 1; s2 < stop; s2 += 1) {
            const p = muzzle.clone().addScaledVector(bdir, s2);
            if (p.y < g.world.terrainHeight(p.x, p.z) - 0.2 || g.world.hitsWorld(p)) {
              stop = s2;
              break;
            }
          }
          if (stop < d.range) g.tempWallHitAt(muzzle.clone().addScaledVector(bdir, stop), dmg * dtb); // 臨時障礙物
          stop = g.beamStop(this, muzzle, bdir, stop, dmg * dtb, 0, d.id, true); // 護盾擋住光束
          // 可破壞物件：光束停在第一個物件的命中形狀上（world/prop-hit.js）
          const pf = g.world.propFirst(muzzle, bdir.clone().multiplyScalar(stop), PROP_PAD);
          if (pf) {
            stop *= pf[1];
            const pt = muzzle.clone().addScaledVector(bdir, stop);
            g.damageProp(pf[0], dmg * dtb, imp * dtb, pt, this, undefined, d.id);
            if (Math.random() < dtb * 4) g.fx.spark(pt, d.color, bdir);
          }
          const targets = g.hostilesOf(this.team, this).concat(g.destructibles(this.team));
          for (const t of targets) {
            if (t.dead || t.shape) continue;
            const c = t.center();
            const ap = c.clone().sub(muzzle);
            const proj = ap.dot(bdir);
            if (proj < 0 || proj > stop) continue;
            const perp = ap.clone().sub(bdir.clone().multiplyScalar(proj)).length();
            let pr = proj,
              ok = perp < t.radius + 0.8;
            if (strictFor(t)) {
              // 打不打得中只看外框（光束加寬 0.5 m）
              ok = false;
              if (perp < Math.max(t.radius, t.model.hbR || 0) + 0.8) {
                const h = hitRay(t.model, muzzle, bdir.clone().multiplyScalar(stop), 0.5);
                if (h) {
                  ok = true;
                  pr = h.t * stop;
                }
              }
            }
            if (ok) {
              const pt = muzzle.clone().addScaledVector(bdir, pr);
              if (t.isProp) g.damageProp(t, dmg * dtb, imp * dtb, pt, this, undefined, d.id);
              else {
                t.empTickT = (t.empTickT || 0) + dtb;
                if (t.empTickT >= 0.2) {
                  t.takeDamage(dmg * 0.2, imp * 0.2, this, pt, bdir.clone(), undefined, d.id);
                  t.empTickT = 0;
                }
              }
              if (Math.random() < dtb * 4) g.fx.spark(pt, d.color, bdir);
            }
          }
          const end = muzzle.clone().addScaledVector(bdir, stop);
          g.fx.empBeam(w, muzzle, end, d.color);
          // 電磁光束的持續照射：AI 音效的循環（每格續命，停止照射由 loopsAtTick 淡出）；沒有時照舊每 0.12 秒重播
          if (SFX.aiVar('emp_beam_loop').length && SFX.lpos)
            SFX.loopAt('emp' + this.id, '@emp_beam_loop', 0.5, 1, SP || this.center());
          else if (!w.sndT || w.sndT <= 0) {
            SFX.play('laser2', 0.35, 0.6, 0.1, 0.05, SP);
            SFX.play('~empS', 0.3, 1.2, 0.1, 0.2, SP);
            w.sndT = 0.12;
          }
          w.sndT -= dtb;
          this.recoil[w.side > 0 ? 'r' : 'l'] = 0.25;
          w.cd = 0;
        }
        break;
      case 'laser':
        {
          const charged = w.charge >= d.chargeT && d.chargeT > 0;
          const ldmg = charged
            ? d.chargeDmg * this.dmgMul * dk * (rb ? rb.dmg : 1) * (gk ? gk.d * gk.c : 1)
            : dmg;
          const limp = charged ? imp * 2.2 : imp;
          w.charge = 0;
          w.charging = false;
          // 雷射：從槍口射向瞄準點的直線，貫穿彈道上所有敵人；只有地形／障礙物能阻斷
          const bdir = targetPos.clone().sub(muzzle).normalize();
          const targets = g.hostilesOfEnt(this).concat(g.destructibles(this.team));
          let stop = d.range;
          for (let s2 = 1; s2 < stop; s2 += 1) {
            const p = muzzle.clone().addScaledVector(bdir, s2);
            if (p.y < g.world.terrainHeight(p.x, p.z) - 0.2 || g.world.hitsWorld(p)) {
              stop = s2;
              break;
            }
          }
          if (stop < d.range) g.tempWallHitAt(muzzle.clone().addScaledVector(bdir, stop), ldmg); // 臨時障礙物
          stop = g.beamStop(this, muzzle, bdir, stop, ldmg, limp, d.id); // 護盾、盾牌擋住雷射
          const hits = [];
          // 可破壞物件：雷射停在第一個物件的命中形狀上（world/prop-hit.js，不是外接球）
          const pf = g.world.propFirst(muzzle, bdir.clone().multiplyScalar(stop), PROP_PAD);
          if (pf) {
            stop *= pf[1];
            hits.push({ t: pf[0], proj: stop });
          }
          const lpad = 0.3 + (charged ? 0.6 : 0);
          for (const t of targets) {
            if (t.dead || t.shape) continue;
            const c = t.center();
            const ap = c.clone().sub(muzzle);
            const proj = ap.dot(bdir);
            if (proj < 0 || proj > stop) continue;
            const perp = ap.clone().sub(bdir.clone().multiplyScalar(proj)).length();
            const hb = t.model && t.model.hb;
            const strict = strictFor(t); // 打不打得中只看外框
            const rc = strict ? Math.max(t.radius, t.model.hbR || t.model.height * 0.62) : t.radius;
            if (perp >= rc + 0.6 + (charged ? 0.6 : 0)) continue;
            if (hb) {
              // 人形機甲：打中哪一塊、表面的位置（render/hit-parts.js）；擦過不算時沒碰到外框就穿過去
              const h = hitRay(t.model, muzzle, bdir.clone().multiplyScalar(stop), strict ? lpad : 0);
              if (h) {
                hits.push({ t, proj: h.t * stop, pi: h.i, n: h.n.clone() });
                continue;
              }
              if (strict) continue;
            }
            hits.push({ t, proj });
          }
          const hk = (h) => h.proj - (h.t.ai === 'part' ? PART_BIAS : 0); // 掛在 Boss 身上的部位優先
          hits.sort((a, b) => hk(a) - hk(b));
          let n = 0;
          for (const h of hits) {
            const pt = muzzle.clone().addScaledVector(bdir, h.proj);
            const fall = Math.max(0.55, 1 - n * 0.15);
            if (h.t.isProp) g.damageProp(h.t, ldmg * fall, limp * fall, pt, this, undefined, d.id);
            else {
              h.t.rbGold = !!rbT; // 有加成的命中：金色的傷害數字
              h.t.wpAimK = wpk;
              if (h.pi !== undefined) {
                h.t.hitPart = h.pi; // 打中的區塊閃紅
                g.fx.mechChips(pt, h.n);
                g.hitFxOff = true; // 碎片已經從真正的命中點噴了（hitSparks 不再噴）
              }
              h.t.takeDamage(ldmg * fall, limp * fall, this, pt, bdir.clone(), undefined, d.id);
              g.hitFxOff = false;
              h.t.rbGold = false;
              h.t.wpAimK = null;
              this.feelHit(h.t, 'laser', bdir, limp * fall); // 手感（mech-feel.js）
              if (rbT && !n) this.rbHit(h.t, rbT.rb);
            }
            g.fx.spark(pt, d.color, bdir);
            SFX.hit(h.t.isPlayer ? null : pt, h.t);
            n++;
          }
          const end = muzzle.clone().addScaledVector(bdir, stop);
          if (stop < d.range && !hits.length) g.fx.spark(end, 0xffffff);
          g.fx.beam(muzzle, end, d.color, charged ? 0.4 : 0.13, this.team); // team：華麗時敵人的雷射換成洋紅
          if (charged) {
            g.fx.shockwave(
              hits.length ? muzzle.clone().addScaledVector(bdir, hits[0].proj) : end,
              3,
              d.color,
              0.4,
            );
            if (this.isPlayer) g.camShake = Math.max(g.camShake, 0.14);
          }
          SFX.shot(charged ? 'laserCharged' : 'laser', d.id, muzzle, this, slot);
          if (this.pm) this.lgLaserHits(hits, ldmg, limp, d, charged); // 傳說模組：折射雷射、蓄力共鳴
          if (g.range && this === g.player) g.rangeShot(d.id);
          w.cd = d.rof * (charged ? 1.6 : 1);
          this.recoil[w.side > 0 ? 'r' : 'l'] = charged ? 1 : 0.4;
          if (this.isPlayer) g.rumble(charged ? 0.9 : 0.1, charged ? 0.6 : 0.6, charged ? 260 : 70);
          this.useEn((charged ? 250 : 60) * (1 - this.pmv('enWpn')) * this.lgEnK());
        }
        break;
      case 'melee':
        {
          const m = this.melee;
          // 敵人對玩家的近戰：先停 CUE_LEAD 秒並出「!」（meleeCueTick 時間到再出手）
          if (m.cue) return true;
          if (
            !this.pilotEnt() &&
            !m.active &&
            !g.pvp &&
            !(this.cueUntil > this.t) &&
            targetEnt &&
            targetEnt.pilotEnt &&
            targetEnt.pilotEnt()
          ) {
            const lead = this.cueLead(targetEnt);
            const st0 = meleeMove(d, 0) || { dur: 0.4 };
            const sOff = MeleeAnim.strikeFor(d, 0) * st0.dur; // 出招到揮下去（判定開始）的秒數
            const pre = Math.max(0.05, lead - sOff);
            m.cue = { slot, t: pre, te: targetEnt, fx: 0 };
            this.atkCue(targetEnt, pre + sOff, st0.dur + 0.15);
            return true;
          }
          if (m.active && m.slot === slot) {
            // 排入下一招：依按下這一格的方向（方向派生，data/melee.js）
            const cur = meleeMove(d, m.stage);
            const A = this.meleeA();
            if (cur && m.t > cur.dur * (A ? A.buf : QUEUE_AT)) {
              // 方向派生只給玩家操作的機體（電腦追著目標跑時不該變成「前＋近戰」）；玩家可以先行輸入（A.buf）
              const k = A ? this.meleeDirKey(m.dir).k : '';
              const nx = meleeNext(d, m.stage, k);
              if (nx >= 0) {
                m.queued = nx;
                m.qDir = k; // 按下時沒推方向：觸控之後的滑動還能改成派生（meleeSwipeDir）
              }
              this.tutE('press', { queue: true });
            } else this.tutE('early', { st: cur });
            return true;
          }
          if (m.active) {
            // 左右手交替：一隻手的近戰過了一半，另一隻手的近戰武器接它的第一招（玩家；次數有上限）
            const cur = meleeMove(this.weapons[m.slot].def, m.stage);
            if (this.pilotEnt() && cur && !cur.exec && m.t > cur.dur * 0.5 && (m.swapN || 0) < SWAP_MAX) {
              m.queued = this.meleeStartIdx(d, slot);
              m.qSlot = slot;
              this.tutE('press', { queue: true });
              return true;
            }
            return false;
          }
          // 收招後的寬限（玩家）：上一招收招後 grace 秒內按近戰＝接下一招，不從第一招重來
          const G = this.meleeGrace;
          if (G && G.slot === slot && this.pilotEnt()) {
            this.meleeGrace = null;
            const nx = meleeNext(d, G.stage, this.meleeDirKey().k);
            if (nx >= 0 && this.useEn(d.enCost * (0.6 + this.pmv('mChain')))) {
              this.tutE('press', { queue: true });
              this.startMeleeStage(slot, nx, targetPos, targetEnt || G.target, false);
              return true;
            }
            if (w.cd > 0) return false;
          }
          // 落下攻擊（mech-terrain.js）：離地夠高、附近沒有在空中的目標（那是空中連段）
          if (this.pilotEnt() && this.plungeOk(targetEnt)) {
            if (!this.useEn(d.enCost)) return false;
            this.tutE('press', {});
            this.plungeStart(slot, targetEnt);
            w.cd = 0.4;
            return true;
          }
          if (!this.useEn(d.enCost)) return false;
          this.tutE('press', {});
          // QB 取消後接回連段（meleeResume）、突擊推進中的衝刺斬、空中的空中連段、方向派生的起手
          const R = this.meleeResume;
          if (R && R.slot === slot && R.next >= 0 && this.pilotEnt()) {
            this.meleeResume = null;
            this.startMeleeStage(slot, R.next, targetPos, targetEnt || R.target, false);
            this.melee.qbN = R.n;
            this.tutE('resume', {});
          } else this.meleeGo(slot, this.meleeStartIdx(d, slot), targetPos, targetEnt);
        }
        break;
    }
    if (this.wpOff && this.wpOff.rad && d.type !== 'melee') w.cd *= WP.RAD_CD; // 散熱片被打壞（mech-weak.js）
    if (gk && gk.cd !== 1 && d.type !== 'melee') w.cd *= gk.cd; // 零件品級的射速（mech-gear.js）
    if (pwK && (!this.pwFollow || (pwK === 'fin' && this.pwFollow.n === PW_FX.fin.n)))
      this.pwFireFx(pwK, muzzle, dir); // 強力彈的開火演出（第一發）
    if (usesAmmo(d)) {
      w.mag--;
      w.ammo--;
      if (w.arN > 0) w.arN--;
      if (w.mag <= 0 && w.ammo > 0) {
        w.reloadT = d.reload * (this.gx ? this.gearRldK(slot) : 1);
        if (this.isPlayer)
          SFX.reloadStart(d.type === 'missile' || d.type === 'shell' || d.type === 'grenade');
      }
      if (this.isPlayer) {
        // 彈藥剩兩成時提醒一次
        w.amMax = Math.max(w.amMax || 0, w.ammo + 1);
        if (w.ammo === Math.floor(w.amMax * 0.2) && w.amMax >= 10) g.voiceCue('ammoLow');
      }
    }
    return true;
  }
  // 彈藥耗盡：把手上的槍丟出去（變成會掉落彈跳的碎片），該手改為拳擊
  dropWeapon(slot) {
    const w = this.weapons[slot];
    const arm = this.model.arms[w.side > 0 ? 'r' : 'l'];
    const wm = arm.weapon;
    const g = this.game;
    if (wm && wm.children.length) {
      // 合併過的網格先還原（武器的網格回到武器節點底下），拆下之後剩下的再合併（render/mesh-merge.js）
      if (this.model.unmerge) this.model.unmerge();
      wm.updateMatrixWorld(true);
      const piece = new THREE.Group();
      wm.matrixWorld.decompose(piece.position, piece.quaternion, piece.scale);
      for (const c of [...wm.children]) {
        wm.remove(c);
        piece.add(c);
      }
      if (this.model.remerge) this.model.remerge();
      this.xrayFor = null; // 透視輪廓重新掛（game/camera.js 的 camXray）
      g.scene.add(piece);
      const fwd = new THREE.Vector3(-Math.sin(this.aimYaw), 0, -Math.cos(this.aimYaw));
      const v = fwd
        .multiplyScalar(-4)
        .add(new THREE.Vector3(rnd(-1.5, 1.5) + w.side * 3, rnd(4, 6), rnd(-1, 1)));
      const av = new THREE.Vector3(rnd(-6, 6), rnd(-6, 6), rnd(-6, 6));
      let rest = false;
      g.fx.list.push({
        mesh: piece,
        life: 8,
        max: 8,
        fn: (e, t, dt) => {
          if (!rest) {
            v.y -= 34 * dt;
            piece.position.addScaledVector(v, dt);
            piece.rotation.x += av.x * dt;
            piece.rotation.y += av.y * dt;
            piece.rotation.z += av.z * dt;
            const gy = g.world.terrainHeight(piece.position.x, piece.position.z) + 0.25 * this.dk;
            if (piece.position.y < gy) {
              piece.position.y = gy;
              if (Math.abs(v.y) < 3 * this.dk) rest = true;
              else {
                v.y *= -0.35;
                v.x *= 0.5;
                v.z *= 0.5;
                av.multiplyScalar(0.4);
                g.fx.dust(piece.position.clone(), 0.8, 4);
              }
            }
          }
          if (t > 0.85) piece.position.y -= dt * 0.6 * this.dk;
        },
      });
    }
    this.weapons[slot] = {
      def: pilotWeaponDef(FIST_DEF, this.pm),
      ammo: 999,
      mag: 99,
      cd: 0.4,
      reloadT: 0,
      charge: 0,
      charging: false,
      side: w.side,
      slot,
      dropped: true,
      ownerId: this.id,
    };
    if (this.isPlayer) {
      g.flashMsg(
        (w.side > 0 ? '右手' : '左手') + ' 彈藥耗盡 — 丟棄 ' + w.def.name.split(' ')[0] + '，切換拳擊',
        0xffb020,
        2,
      );
      g.renderWeaponHud(true);
    }
    if (!SFX.aiPlay('weapon_drop', 0.7, 1, 0.05, 0.03, this.isPlayer ? null : this.center()))
      SFX.play('hit3', 0.6, 0.7, 0.05, 0.03, this.isPlayer ? null : this.center());
  }
  // 方向派生的方向（玩家）：這一格按著的方向鍵本身（data/melee.js 的 meleeKeyDir；player.js／mp-host.js 設定 inKey）
  meleeDirKey() {
    return (this.pilotEnt() && this.inKey) || NO_KEY;
  }
  // 起手招（玩家）：突擊推進中＝衝刺斬（dashMove）、空中＝空中連段（airMoves）、方向派生的起手（start）；其他＝第 1 招
  // k＝起手的方向（沒給時看這一格的方向）
  meleeStartIdx(d, slot, kOv) {
    if (!this.pilotEnt() || !d.combo) return 0;
    const pick = (ref) => meleeIdx(d, ref);
    if (this.shield && this.shieldHitT > 0 && pick('bash') >= 0) {
      this.shieldHitT = 0;
      return pick('bash');
    }
    if (this.abT > 0 && d.dashMove !== undefined && pick(d.dashMove) >= 0) return pick(d.dashMove);
    if (!this.grounded && d.airMoves !== undefined && pick(d.airMoves) >= 0) return pick(d.airMoves);
    const k = kOv !== undefined ? kOv : this.meleeDirKey().k;
    if (k && d.start && d.start[k] !== undefined && pick(d.start[k]) >= 0) return pick(d.start[k]);
    return 0;
  }
  // 出起手招（記下中立起手：觸控之後的滑動還能改成方向起手，meleeSwipeDir）
  meleeGo(slot, si, targetPos, targetEnt, k = '') {
    this.startMeleeStage(slot, si, targetPos, targetEnt);
    const m = this.melee;
    m.sDir = si === 0 && !k && this.grounded && !(this.abT > 0) ? '' : 'x';
    m.sT = this.t;
    m.sStage = si;
  }
  // 觸控在攻擊鍵上的滑動（inKey.sw，按下攻擊之後才滑完）：排好的下一招還沒出手前改成派生；
  // 中立起手的第一招還沒打中前改成方向起手（start）
  meleeSwipeDir() {
    const m = this.melee,
      K = this.inKey;
    if (!m.active || !K || !K.sw || !K.k || !this.meleeA()) return;
    const d = this.weapons[m.slot].def;
    if (m.queued >= 0 && m.qDir === '' && !m.qSlot) {
      const nx = meleeNext(d, m.stage, K.k);
      if (nx >= 0) {
        m.queued = nx;
        m.qDir = K.k;
      }
    } else if (m.sDir === '' && m.stage === m.sStage && !m.hitAny && d.start) {
      const i = d.start[K.k] !== undefined ? meleeIdx(d, d.start[K.k]) : -1;
      if (i >= 0 && i !== m.stage) {
        m.sDir = K.k;
        const tg = m.target && !m.target.dead ? m.target : null;
        this.startMeleeStage(
          m.slot,
          i,
          tg ? tg.center() : this.center().add(m.dir.clone().multiplyScalar(10)),
          tg,
        );
      }
    }
  }
  // 玩家機體的輸入寬容（data/melee.js 的 MELEE_ASSIST；mAssist＝'easy'｜'std'，由 player.js／mp-host.js 設定）；電腦是 null
  meleeA() {
    return this.pilotEnt() ? meleeAssist(this.mAssist) : null;
  }
  // 中斷近戰（取消、硬直）
  meleeEnd() {
    this.meleeGrace = null;
    const m = this.melee;
    m.cue = null;
    if (m.exec && m.exec.tg) m.exec.tg.execBy = null;
    m.exec = null;
    m.active = false;
    m.queued = -1;
    m.qSlot = null;
    this.swing = { l: 0, r: 0 };
  }
  // ---------- 防禦反擊（docs/melee-combo-design.md 第 4 期、「反擊的提示與放寬」）----------
  // 「!」比打到早幾秒：目標玩家的近戰輸入輔助（寬鬆 0.33、標準 0.28），其他 CUE_LEAD
  cueLead(tgt) {
    const A = tgt && tgt.meleeA && tgt.meleeA();
    return A && A.lead ? A.lead : CUE_LEAD;
  }
  // 出招前的提示（敵人）：T＝現在到出手的秒數、post＝出手後還算的秒數（揮刀、子彈飛行）、o.travel＝出手到打到的秒數
  // （子彈飛行、衝過去）。「!」在打到前 cueLead 秒出現（cueAt，move 每格 cueTick；飛得久的在出手之後），
  // 從那時到這一擊結束前玩家按近戰／QB 就記下這個敵人（cueArmSet），它這一擊打過來時彈刀／完美迴避。
  // o.quiet＝只記狀態（近戰訓練的假人自己畫「!」）
  atkCue(tgt, T, post, o = {}) {
    const hit = T + (o.travel || 0);
    this.cueN = (this.cueN || 0) + 1;
    this.cueTgt = tgt ? tgt.id : -1;
    this.cueAt = this.t + Math.max(0, hit - this.cueLead(tgt));
    this.cueRel = this.t + hit; // 打到
    this.cueUntil = this.t + Math.max(T + post, hit + 0.3);
    this.cueShow = o.quiet ? 0 : 1; // 1＝「!」還沒出
    this.cueTick();
  }
  // 時間到就出「!」
  cueTick() {
    if (this.cueShow !== 1 || this.t < this.cueAt) return;
    this.cueShow = 0;
    const g = this.game,
      c = this.center();
    g.fx.flash(c, (2.2 * (this.scale || 1)) / g.fx.k, 0xff4030, 0.25);
    g.fx.ring(c, 3 * (this.scale || 1), 0xff4030);
    if (g.popDamage)
      g.popDamage(c.clone().add(new THREE.Vector3(0, 2.5 * this.dk, 0)), '!', false, true, false, 0, this.id);
    if (!SFX.aiPlay('atk_cue', 0.55, 1, 0.02, 0.02, c)) SFX.play('alarm', 0.4, 1.15, 0.02, 0.02, c);
  }
  // 招式中斷（失衡、失去權杖）：不出「!」、按了也不算
  cueCancel() {
    this.cueShow = 0;
    this.cueAt = this.cueRel = this.cueUntil = -1;
  }
  // 「!」出現到打到（HUD 的大「!」；快照的 aw 位元 32 給客機）
  cueingNow() {
    return !!this.cueN && this.t >= this.cueAt && this.t <= this.cueRel + 0.1;
  }
  // 敵人近戰的預備（move 每格）：停下來面向目標、紅光閃爍；硬直中暫停，失衡或目標不見就取消；時間到出手
  meleeCueTick(dt, wish) {
    const m = this.melee,
      C = m.cue,
      te = C.te;
    if (this.staggerT > 0 || !te || te.dead) {
      m.cue = null;
      this.cueCancel();
      return wish;
    }
    if (this.hitStunT > 0) {
      // 被打中的硬直期間不算時間
      this.cueAt += dt;
      this.cueRel += dt;
      this.cueUntil += dt;
      return new THREE.Vector3();
    }
    this.aimYaw = Math.atan2(-(te.pos.x - this.pos.x), -(te.pos.z - this.pos.z));
    if ((C.fx -= dt) <= 0) {
      C.fx = 0.14;
      const g = this.game;
      g.fx.flash(this.center(), (1.3 * (this.scale || 1)) / g.fx.k, 0xff4030, 0.1);
    }
    if ((C.t -= dt) <= 0) {
      m.cue = null;
      this.fire(C.slot, te.center(), te);
    }
    return wish.clone().multiplyScalar(0.3);
  }
  // 玩家按近戰（k 'p'）或 QB（'q'）：記下現在對自己提示中的敵人（那一次的提示 cueN）
  cueArmSet(k) {
    const g = this.game;
    if (!g.hostilesOfEnt) return;
    const A = this.cueArm || (this.cueArm = { p: new Map(), q: new Map() });
    for (const e of g.hostilesOfEnt(this))
      if (e.cueN && e.cueTgt === this.id && e.t >= e.cueAt && e.t <= e.cueUntil) A[k].set(e.id, e.cueN);
  }
  // 這個敵人的這一擊是不是提示中、玩家按過了
  cueArmed(k, from) {
    const A = this.cueArm;
    const n = A && from ? A[k].get(from.id) : undefined;
    if (n === undefined) return false;
    if (from.cueN !== n || from.t > from.cueUntil) {
      A[k].delete(from.id);
      return false;
    }
    return true;
  }
  // 彈刀：敵人的近戰打過來時，提示中按過近戰（cueArmed），或自己的近戰出招中（整招）且面向攻擊者（±90°）＝彈開
  meleeClash(from) {
    const m = this.melee;
    if (!this.pilotEnt() || from.team === this.team || !from.melee) return false;
    const armed = this.cueArmed('p', from);
    const st = m.active ? meleeMove(this.weapons[m.slot].def, m.stage) : null;
    if (st && st.exec) return false;
    const to = from.pos.clone().sub(this.pos).setY(0);
    if (to.lengthSq() < 1e-4) to.set(-Math.sin(this.aimYaw), 0, -Math.cos(this.aimYaw));
    to.normalize();
    if (!armed) {
      if (!st) return false;
      const f = m.dir || new THREE.Vector3(-Math.sin(this.aimYaw), 0, -Math.cos(this.aimYaw));
      if (to.dot(f) < 0) return false;
    } else this.cueArm.p.delete(from.id); // 一次提示彈一次
    const g = this.game;
    if (from.melee.active) from.meleeEnd();
    from.hitStunT = Math.max(from.hitStunT || 0, from.isBoss ? PARRY_STUN_BOSS : PARRY_STUN);
    from.vel.addScaledVector(to, 10 * this.dk);
    this.vel.addScaledVector(to, -6 * this.dk);
    this.parryT = PARRY_T;
    const c = this.center().lerp(from.center(), 0.5);
    g.fx.flash(c, 1.6, 0xfff0c0, 0.12);
    g.fx.star(c, 1.4, 0xfff0c0); // 十字星光（docs/vfx-design.md）
    g.fx.streaks(c, 16, 0xffe0a0, 22, 0.3, 22);
    g.fx.shockwave(c, 4, 0xffd070, 0.3);
    this.hitStopLocal(0.12, from);
    if (this === g.player) g.camCloseup(from, 0.7); // 彈刀的特寫
    SFX.play('shield', 1, 0.8, 0.05, 0.03, this.isPlayer ? null : c);
    g.popDamage(c, '彈刀', false, true, false, 0, from.id);
    this.tutE('parry', {});
    if (this.isPlayer) {
      g.camShake = Math.max(g.camShake, 0.2);
      g.rumble(0.9, 0.7, 200);
    }
    return true;
  }
  // 完美 QB 的迴避（takeDamage）：提示中按過 QB 的那個敵人的這一擊（cueArmed），或 QB 開始後 PQB_WIN 秒內（PvP 除外）
  pqbDodge(from, melee, wid) {
    if (!from || from.team === this.team || !this.pilotEnt()) return false;
    // Boss：快打到時才 QB 才算（範圍招／直接的攻擊各自的時間窗；mech-boss-press.js）
    const bw = this.bossPqbWin(from, melee, wid);
    if (bw !== null)
      return (
        this.t - (this.qbStartT === undefined ? -9 : this.qbStartT) <=
        bw * pk(this, 'pPqb') + this.pmv('qbIF')
      );
    if (this.cueArmed('q', from)) return true;
    return (
      !this.game.pvp &&
      this.t - (this.qbStartT === undefined ? -9 : this.qbStartT) <= PQB_WIN * pk(this, 'pPqb')
    );
  }
  // 完美 QB：躲掉敵人的攻擊 → 接下來的第一下近戰加強；單人時畫面短暫變慢（force＝pqbDodge 已經判定過）
  pqbCheck(from, force) {
    if (!this.pilotEnt() || !from || from.team === this.team || this.pqbCD > 0) return;
    if (
      !force &&
      !(this.t - (this.qbStartT === undefined ? -9 : this.qbStartT) <= PQB_WIN * pk(this, 'pPqb'))
    )
      return;
    const g = this.game;
    this.pqbT = PQB_BUFF;
    this.pqbCD = 0.6;
    g.tauntHit(from, 'dodge', this); // 被閃過的敵人講垃圾話（game/taunts.js）
    if (from.tierCounterOn) from.tierCounterOn(this); // Boss 改版的 M：Boss 身上出現反擊點（mech-boss-tier.js）
    if (!g.net) g.fx.hitStop = Math.max(g.fx.hitStop, PQB_SLOW);
    this.tutE('pqb', {});
    if (this.isPlayer) g.pqbFx(this);
    else if (this.slot !== undefined && g.net && g.net.role === 'host')
      g.netEv({ t: 'fb', s: this.slot, k: 'pqb', i: this.id });
  }
  // ---------- 處決（docs/melee-combo-design.md 第 3 期）----------
  // 近戰鍵按住的時間（玩家：player.js、房主處理客機：mp-host.js）；按住 EXEC_HOLD 秒、附近有失衡的敵人＝處決
  meleeHeld(slot, held, dt, allow) {
    // 拼刀中：按下的那一格＝推一下（mech-clash.js）
    const pk0 = slot === 'rarm' ? 'cpR' : 'cpL';
    if (this.clash) {
      if (held && !this[pk0]) this.clashPress();
      this[pk0] = held;
      return;
    }
    this[pk0] = held;
    const k = slot === 'rarm' ? 'mHoldR' : 'mHoldL';
    if (!held) return void (this[k] = 0);
    const t0 = this[k] || 0;
    // 開始長按的那一格在空中：記下離地高度（空中出招會把機體拉回目標的高度，踩踏處決看開始時的，mech-clash.js 的 sxKind）
    if (t0 === 0) this.sxAirY = this.grounded ? null : this.pos.y;
    this[k] = t0 + dt;
    if (!allow || t0 >= EXEC_HOLD || this[k] < EXEC_HOLD || !this.pilotEnt() || !this.canAct()) return;
    const d = this.weapons[slot] && this.weapons[slot].def;
    if (!d || d.type !== 'melee' || meleeIdx(d, d.exec) < 0) return;
    if (this.melee.active && meleeMove(this.weapons[this.melee.slot].def, this.melee.stage).exec) return;
    const tg = this.execTarget(d);
    // 按著方向鍵＝抓取與投擲（mech-grab.js）；背後、空中、靠牆＝情境處決（mech-clash.js）；其他照武器的處決
    if (tg && !this.grabTry(slot, tg) && !this.sxTry(slot, tg)) this.startExec(slot, tg);
  }
  // 可以處決的目標：失衡中、在近戰距離＋EXEC_R 內；Boss、部位、目標物、物件不行；鎖定的優先，其他取最近
  execTarget(d) {
    const st = meleeMove(d, meleeIdx(d, d.exec));
    const R = st.reach * this.scale + EXEC_R * this.dk;
    const ok = (t) =>
      t &&
      !t.dead &&
      t.staggerT > 0 &&
      !t.isBoss &&
      !t.isProp &&
      !t.decoy &&
      !['part', 'objective', 'convoy', 'holo', 'bld'].includes(t.ai) &&
      Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z) < R && // 水平距離（斜坡上的高低差不算）
      Math.abs(t.pos.y - this.pos.y) < R;
    if (ok(this.lock)) return this.lock;
    if (ok(this.melee.target)) return this.melee.target;
    let best = null,
      bd = 1e9;
    for (const t of this.game.hostilesOfEnt(this)) {
      if (!ok(t)) continue;
      const dd = t.pos.distanceTo(this.pos);
      if (dd < bd) ((bd = dd), (best = t));
    }
    return best;
  }
  startExec(slot, tg) {
    const g = this.game,
      d = this.weapons[slot].def,
      idx = meleeIdx(d, d.exec),
      st = meleeMove(d, idx);
    this.meleeEnd();
    this.meleeResume = null;
    // 對位：處決方站到目標的正面、面向它
    const dir = this.pos.clone().sub(tg.pos).setY(0);
    if (dir.lengthSq() < 1e-4) dir.set(-Math.sin(tg.yaw), 0, -Math.cos(tg.yaw));
    dir.normalize();
    const p = tg.pos.clone().addScaledVector(dir, st.reach * this.scale * 0.55);
    p.y = g.world.groundAt(p.x, p.z, tg.pos.y + 4 * this.dk);
    this.pos.copy(p);
    this.vel.set(0, 0, 0);
    tg.vel.set(0, 0, 0);
    tg.yaw = tg.aimYaw = Math.atan2(-dir.x, -dir.z); // 目標面向處決方
    this.startMeleeStage(slot, idx, tg.center(), tg);
    this.melee.exec = { tg, hit: 0 };
    this.iFrames = Math.max(this.iFrames, st.dur + 0.2);
    tg.staggerT = Math.max(tg.staggerT, st.dur + 0.4);
    tg.execBy = this.id;
    tg.reactSet('held', st.dur + 0.3, 0); // 被處決方的配對動作：垂著頭撐住，每一下照招式反應後回到這個姿勢
    this.tutE('exec', {});
    this.hitStopLocal(0.08, tg);
    if (this.isPlayer) g.flashMsg('處決 — ' + st.name.replace(/^處決・/, ''), 0xffd040, 1.2);
    SFX.stagger(this.isPlayer ? null : this.center());
  }
  // 處決的每一下（updateMelee）：最後一下＝一般敵人擊破、AC 與精英 EXEC_ACE_K 的 AP；回復 AP、EN 全滿、掉彈藥箱
  execHit(st, d, last) {
    const g = this.game,
      m = this.melee,
      tg = m.exec && m.exec.tg;
    if (!tg || tg.dead) return;
    const hp = tg.center().lerp(this.center(), 0.3);
    const ace = tg.ace || tg.ai === 'ac' || tg.isElite;
    const dmg = last ? (ace ? tg.maxHp * EXEC_ACE_K : tg.hp + tg.maxHp) : tg.maxHp * 0.04;
    tg.takeDamage(
      dmg,
      0,
      this,
      hp,
      m.dir.clone(),
      {
        kb: 0,
        lift: 0,
        exec: true,
        finisher: last,
        react: last ? 'blow' : meleeReactOf(st),
        sd: m.exec.hit % 2 ? 1 : -1,
        rv: d.id + ':' + m.stage, // 這一招的受擊變化（data/hit-react.js 的 MELEE_HR）
      },
      d.id,
      'none',
    );
    const hs = last ? HITSTOP[3] : HITSTOP[1];
    if (last) g.fx.star(hp, 2.2, d.color); // 處決的最後一擊：十字星光
    if (last && this.team === 'player' && !g.pvp && this.flairFinish) this.flairFinish('exec'); // 處決之後的收尾姿勢（mech-flair.js）
    g.fx.meleeHit(hp, d.color, last, m.dir, {
      sw: last ? 'v' : 't',
      s: hs,
      r: this.pos.distanceTo(hp) + 2 * this.dk,
    });
    this.hitStopLocal(hs, tg);
    if (this.isPlayer) {
      g.camShake = Math.max(g.camShake, last ? 0.34 : 0.16);
      g.rumble(last ? 1 : 0.6, last ? 0.9 : 0.4, last ? 360 : 120);
    }
    SFX.meleeHit(last, this.isPlayer ? null : hp, 'e', meleeFam(d), last ? 3 : 1);
    if (!last) return;
    this.tutE('execKill', { kill: tg.dead });
    if (!tg.dead) tg.staggerT = Math.max(tg.staggerT, 0.6);
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * EXEC_HEAL);
    this.en = this.enMax;
    if (g.spawnPickup && g.world && !g.pvp && !g.lab) {
      const [x, z] = g.world.nearSolid ? g.world.nearSolid(tg.pos.x, tg.pos.z) : [tg.pos.x, tg.pos.z];
      g.spawnPickup('ammo', new THREE.Vector3(x, g.world.groundAt(x, z, tg.pos.y + 1) + 0.6, z));
    }
  }
  // fresh＝新的連段（連段裡的接招、QB 接回時 false：保留取消與換手的次數）
  startMeleeStage(slot, stage, targetPos, targetEnt, fresh = true) {
    const m = this.melee,
      d = this.weapons[slot].def,
      st = meleeMove(d, stage);
    const g = this.game;
    m.active = true;
    m.slot = slot;
    m.stage = stage;
    m.t = 0;
    if (fresh) ((m.qbN = 0), (m.swapN = 0));
    // 提示過的敵人近戰：連段的後面幾招也算在同一次提示裡（按過 QB 的照樣迴避）
    if (!this.pilotEnt() && this.cueUntil >= this.t)
      this.cueUntil = Math.max(this.cueUntil, this.t + st.dur + 0.15);
    m.hitAny = false;
    m.exec = null;
    m.qSlot = null;
    if (this.sts) this.statusMelee(); // 近戰割開捕獲網、纏附（mech-status.js）
    m.queued = -1;
    m.hit = new Set();
    m.target = targetEnt || null;
    m.window = 0;
    m.strike = MeleeAnim.strikeFor(d, stage); // 出手的時間點（比例）：判定從這裡開始
    m.dashGone = 0;
    m.cat = meleeCat(d, stage); // 派生的種類（音效、刀痕）
    let dir = targetPos.clone().sub(this.center());
    dir.y = 0;
    if (m.target && !m.target.dead) {
      dir = m.target.pos.clone().sub(this.pos);
      dir.y = 0;
    }
    if (dir.lengthSq() < 0.01) dir.set(-Math.sin(this.aimYaw), 0, -Math.cos(this.aimYaw));
    m.dir = dir.normalize();
    // 側滑的招式（side）：往目標的左／右繞過去（依按下的方向），出招中不再轉向目標
    m.noTrack = false;
    if (st.side) {
      const sd = this.meleeDirKey().side || (stage % 2 ? -1 : 1);
      const a = SIDE_ANG * sd;
      const ca = Math.cos(a),
        sa = Math.sin(a);
      // 右邊＝(−z, x)：dir·cos + 右·sin
      m.dir.set(m.dir.x * ca - m.dir.z * sa, 0, m.dir.z * ca + m.dir.x * sa).normalize();
      m.noTrack = true;
    }
    this.aimYaw = Math.atan2(-m.dir.x, -m.dir.z);
    // 突進追擊（射擊 → 近戰的連接）：對失衡中的目標，突進距離放寬到 LUNGE_K 倍，從遠處一口氣貼上去
    m.lungeK = 1;
    if (this.pilotEnt() && m.target && !m.target.dead && m.target.staggerT > 0 && st.dash > 0) {
      const need = m.target.pos.distanceTo(this.pos) - st.reach * this.scale;
      m.lungeK = clamp(need / st.dash, 1, LUNGE_K);
    }
    // 完美 QB 之後的第一下：衝擊 ×PQB_IMP、突進距離 ×PQB_LUNGE
    m.impK = 1;
    if (fresh && this.pqbT > 0 && !st.exec) {
      this.pqbT = 0;
      m.impK = PQB_IMP;
      if (m.target && !m.target.dead) m.lungeK = Math.max(m.lungeK, PQB_LUNGE);
    }
    // 衝刺斬：傷害與衝擊依出招時的速度
    m.spdK = 1;
    if (st.dashSlash) {
      const v = Math.hypot(this.vel.x, this.vel.z);
      m.spdK = clamp(1 + (v / (this.stats.speed * this.speedMul * 2.2)) * 0.35, 1, 1.35);
    }
    this.tutE('mv', { slot, stage, st, fresh, lunge: m.lungeK > 1.3, pqb: m.impK > 1 });
    const yaw = this.aimYaw;
    const c = this.center();
    c.y -= 0.3;
    if (st.spin) {
      g.fx.slash(c, yaw, 360, st.reach * 0.95 * this.scale, d.color, false, 0.1, st.dur * 0.9, true);
    } else if (st.thrust) {
      g.fx.chevrons(this.pos.clone(), m.dir, d.color);
      g.fx.slash(
        c.clone().addScaledVector(m.dir, st.reach * 0.4),
        yaw,
        st.arc,
        st.reach * 0.7 * this.scale,
        d.color,
        stage % 2 === 1,
        0.9,
        st.dur * 0.8,
      );
    } else if (st.slam) {
      g.fx.slash(
        c.clone().add(new THREE.Vector3(0, 1.2, 0)),
        yaw,
        st.arc,
        st.reach * 0.95 * this.scale,
        d.color,
        false,
        1.35,
        st.dur * 0.8,
      );
    } else g.fx.slash(c, yaw, st.arc, st.reach * 0.95 * this.scale, d.color, !!st.mirror, 0.35, st.dur * 0.8);
    if (this.grounded) g.fx.dust(this.pos.clone(), 1.6, 6);
    SFX.meleeSwing(meleeFam(d), m.cat, st, this.isPlayer ? null : this.center());
    if (this.isPlayer) g.rumble(0.3, 0.5, 90);
    this.recoil[stage % 2 ? 'l' : 'r'] = 0;
    this.swing = { l: st.mirror ? 1 : -0.3, r: st.mirror ? -0.3 : 1 };
    if (st.spin) this.swing = { l: 1, r: 1 };
  }
  updateMelee(dt) {
    const m = this.melee;
    if (!m.active) return;
    const g = this.game,
      d = this.weapons[m.slot].def,
      st = meleeMove(d, m.stage);
    m.t += dt;
    // 處決：兩台都不動，照招式的 hits 打出每一下（execHit），結束後回到一般狀態
    if (st.exec) {
      const ex = m.exec,
        tg = ex && ex.tg;
      this.vel.x = this.vel.z = 0;
      if (tg && !tg.dead) {
        tg.vel.x = tg.vel.z = 0;
        tg.staggerT = Math.max(tg.staggerT, 0.3);
      }
      const hits = st.hits || [0.8];
      while (ex && ex.hit < hits.length && m.t / st.dur >= hits[ex.hit]) {
        ex.hit++;
        this.execHit(st, d, ex.hit === hits.length);
      }
      if (m.t >= st.dur) {
        this.meleeEnd();
        this.weapons[m.slot].cd = 0.4;
      }
      return;
    }
    // tracking toward target during wind-up
    if (m.target && !m.target.dead && m.t < st.dur * 0.5 && !m.noTrack) {
      const to = m.target.pos.clone().sub(this.pos);
      to.y = 0;
      if (to.length() > 1 * this.dk) m.dir.lerp(to.normalize(), Math.min(1, dt * 8)).normalize();
      this.aimYaw = Math.atan2(-m.dir.x, -m.dir.z);
    }
    const ph = m.t / st.dur;
    // 拳擊：前 30% 瞬間衝刺；其他近戰前 60%；至少衝到出手的時間點（判定從那裡開始）
    const burst = Math.max(d.id === 'w_fist' ? 0.3 : 0.6, (m.strike || 0) + 0.03);
    // 突進的距離照招式（dash × 突進倍率）：每格離散會少衝一截，突進結束的那一格補足（m.dashGone＝已經衝了多少）
    const dashTot = st.dash * (m.lungeK || 1) * pk(this, 'pLunge'),
      gone = m.dashGone || 0;
    let dashSpd = 0;
    if (gone < dashTot && dt > 0)
      dashSpd =
        ph < burst
          ? dashTot / (st.dur * burst)
          : Math.min((dashTot - gone) / dt, (dashTot / (st.dur * burst)) * 2);
    // 貼上目標就停（不穿過去）：判定在揮下去時才開始，衝過頭就打不到；突進追擊停得早一點，側滑不停
    if (m.target && !m.target.dead && (m.lungeK > 1 || !m.noTrack)) {
      const dd = Math.hypot(m.target.pos.x - this.pos.x, m.target.pos.z - this.pos.z);
      if (dd < st.reach * this.scale * (m.lungeK > 1 ? 0.7 : 0.75)) dashSpd = 0;
    }
    if (dashSpd > 0) m.dashGone = gone + dashSpd * dt;
    else if (ph >= burst) m.dashGone = dashTot;
    this.vel.x = m.dir.x * dashSpd;
    this.vel.z = m.dir.z * dashSpd;
    if (st.slam && ph < 0.4) this.vel.y = Math.max(this.vel.y, 3 * this.dk);
    // 空中招式：出招期間滯空、高度往目標靠；下劈（dive）後半往下砸
    if (st.air && !this.grounded) {
      if (st.dive && ph > 0.35) this.vel.y = Math.min(this.vel.y, -DIVE_V * this.dk);
      else {
        const ty = m.target && !m.target.dead ? m.target.pos.y - this.pos.y : 0;
        this.vel.y = clamp(ty * 3, -8, 8) * this.dk;
      }
    }
    if (Math.random() < dt * 30) g.fx.boostFlame(this.center(), m.dir.clone().negate(), d.color);
    // 判定：出手的時間點（動作揮下去）前一點點開始，到 85%
    if (ph > Math.max(0.05, (m.strike !== undefined ? m.strike : 0.1) - STRIKE_PRE) && ph < 0.85) {
      const targets = g.hostilesOfEnt(this).concat(g.destructibles(this.team));
      const c = this.center();
      g.tempWallMelee(
        c,
        st.reach * this.scale + 1.0,
        st.dmg * this.dmgMul * this.stats.parts.arms.melee * pk(this, 'pMelee'),
        m.hit,
      ); // 臨時障礙物
      for (const t of targets) {
        if (t.dead || m.hit.has(t.id)) continue;
        // 物件以外形上最近的點算距離與方向（world/prop-hit.js）；其他以球
        const near = targetNear(t, c);
        const to = near.clone().sub(c);
        if (to.lengthSq() < 1e-4) to.copy(t.center()).sub(c); // 機體中心在物件裡面
        const dist = targetDist(t, c);
        if (dist > st.reach * this.scale + 1.0) continue;
        const ang = st.spin ? 0 : Math.abs(Math.atan2(to.x, to.z) - Math.atan2(m.dir.x, m.dir.z));
        const a2 = st.spin ? 0 : Math.min(ang, Math.PI * 2 - ang);
        if (a2 > THREE.MathUtils.degToRad(st.arc) / 2) continue;
        m.hit.add(t.id);
        if (!t.isProp && this.clashTry(t)) break; // 對方也正在對我出刀＝拼刀（mech-clash.js）
        const hp = t.shape ? near : t.center().lerp(c, 0.3);
        const mk = (m.spdK || 1) * ((this.opts.slotDmg && this.opts.slotDmg[m.slot]) || 1); // 衝刺斬的速度加成 × 武器槽的傷害倍率（opts.slotDmg）
        const wgt = meleeWeight(d, st),
          sw = meleeSwingOf(st);
        if (t.isProp) {
          g.damageProp(
            t,
            st.dmg * mk * this.dmgMul * this.stats.parts.arms.melee * pk(this, 'pMelee'),
            st.impact,
            hp,
            this,
            undefined,
            d.id,
          );
          g.fx.meleeHit(hp, d.color, !!st.finisher, m.dir.clone(), { sw });
          continue;
        }
        m.hitAny = true;
        const stag0 = t.staggerT > 0;
        t.takeDamage(
          st.dmg * mk * this.dmgMul * this.stats.parts.arms.melee * pk(this, 'pMelee'),
          st.impact * mk * (m.impK || 1) * this.dmgMul,
          this,
          hp,
          m.dir.clone(),
          {
            kb: st.kb,
            lift: st.lift,
            down: st.dive ? DIVE_V * this.dk : 0,
            finisher: !!st.finisher,
            stagBonus: st.stagBonus,
            stun: meleeStun(st, ''),
            react: meleeReactOf(st),
            rv: d.id + ':' + m.stage, // 這一招的受擊變化（data/hit-react.js 的 MELEE_HR）
            sd: this.meleePushSide(t, st),
          },
          d.id,
        );
        if (this.pm)
          this.lgMeleeHit(t, st.dmg * mk * this.dmgMul * this.stats.parts.arms.melee * pk(this, 'pMelee'), d); // 極致技能「電弧刃」
        g.fx.meleeHit(hp, d.color, !!st.finisher, m.dir, {
          sw,
          s: HITSTOP[wgt],
          r: this.pos.distanceTo(hp) + 2 * this.dk,
        });
        this.tutE('hit', {
          stage: m.stage,
          st,
          tgt: t,
          air: !t.grounded,
          lunge: m.lungeK > 1.3,
          pqb: m.impK > 1,
        });
        this.hitStopLocal(HITSTOP[wgt], t); // 只有自己與被打的目標停住
        // 特寫鏡頭（camera.js）：終結技、擊破、打出失衡
        if (this === g.player && (st.finisher || t.dead || (!stag0 && t.staggerT > 0)))
          g.camCloseup(t, st.finisher || t.dead ? 0.8 : 0.65);
        if (this.isPlayer) {
          g.camPunch(m.dir, sw, 0.5 + wgt * 0.35);
          g.camShake = Math.max(g.camShake, [0.08, 0.14, 0.24, 0.32][wgt]);
          g.meleeHitFlash = 0.12;
          g.rumble(st.finisher ? 1.0 : 0.7, st.finisher ? 0.8 : 0.3, st.finisher ? 280 : 130);
        }
        if (t.isPlayer) g.rumble(1.0, 0.6, st.finisher ? 320 : 160);
        SFX.meleeHit(!!st.finisher, this.isPlayer || t.isPlayer ? null : hp, m.cat, meleeFam(d), wgt);
      }
    }
    // 玩家：打中了而且已經排好下一招時，過了出手＋CHAIN_AFTER 就切進下一招（不等收招播完）
    const early =
      m.queued >= 0 &&
      m.hitAny &&
      this.pilotEnt() &&
      ph >= Math.max(CHAIN_MIN, (m.strike || 0.3) + CHAIN_AFTER);
    if (m.t >= st.dur || early) {
      if (!m.hitAny) this.tutE('whiff', { st });
      // 接下一招（換手時用另一隻手的武器與它的 EN 消耗）
      const ns = m.qSlot || m.slot,
        nd = this.weapons[ns].def;
      if (m.queued >= 0 && this.useEn(nd.enCost * (0.6 + this.pmv('mChain')))) {
        const swap = ns !== m.slot;
        const n0 = m.swapN || 0;
        this.startMeleeStage(
          ns,
          m.queued,
          this.center().add(m.dir.clone().multiplyScalar(10)),
          m.target,
          false,
        );
        if (swap) {
          m.swapN = n0 + 1;
          this.tutE('swap', {});
        }
      } else {
        // 收招後的寬限（玩家）：這一招之後還接得下去時，grace 秒內按近戰＝接下一招
        const A = this.meleeA(),
          md = this.weapons[m.slot].def;
        if (A && !st.exec && ['', 'f', 's', 'b'].some((k) => meleeNext(md, m.stage, k) >= 0))
          this.meleeGrace = {
            slot: m.slot,
            stage: m.stage,
            t: A.grace * pk(this, 'pChain'),
            target: m.target,
            T: A.grace * pk(this, 'pChain'),
            dur: st.dur,
          };
        m.active = false;
        m.stage = 0;
        this.swing = { l: 0, r: 0 };
        this.weapons[m.slot].cd = st.finisher ? 0.6 : 0.3;
      }
    }
  }
  // 虛空（洋上都市、高空）：AI 不走進虛空；掉下去扣 10% AP（只在房主／單機）、1.5 秒無敵，拉回最後站穩的位置。
  // 2026-11-07：玩家操作的機體掉到 void.fallP（比較深）才拉回，之前可以用空中跳／懸浮飛回去或落在下層平台再跳上來，
  // 拉回時扣 5%、放在掉下去的地方附近的實地；電腦落到下層平台（World.onLedge）就照墜落拉回
  // 電腦機體與下層平台（虛空地圖）：目標在平台上 → wantLow（voidCheck 讓它從街區走下去）；自己在平台上而目標不在 →
  // 朝最近的街區走、按住跳躍爬升（hover 2）跳回上層；不能懸浮的（戰車等）8 秒還在平台上就拉回街區（不扣 AP）。
  // 回傳要覆寫的 hover（null＝照原本的移動）
  ledgeAI(dt, pl, wish) {
    const w = this.game.world;
    const s = this.aiState;
    if (w.voidY === undefined || this.flying || !w.ledgeAt) return null;
    const plOnLedge = !!pl && pl.grounded !== false && w.onLedge(pl.pos.x, pl.pos.z, pl.pos.y);
    this.wantLow = plOnLedge && pl.pos.y < this.pos.y - 3 * this.dk;
    if (plOnLedge) this.ledgeFightT = this.t; // 目標在平台上：留在平台上打（voidCheck 不計時拉回）
    const onL = this.grounded && w.onLedge(this.pos.x, this.pos.z, this.pos.y);
    s.upT = Math.max(0, (s.upT || 0) - dt);
    if (onL && !plOnLedge) s.upT = 1.4;
    if (!s.upT) return null;
    // 往最近的街區（周圍站得住的實地）；比街區的地面低時按住爬升，高過了就放開、往前飛過邊緣落在街區上
    const [bx, bz] = w.nearSolid(this.pos.x, this.pos.z, true);
    wish.set(bx - this.pos.x, 0, bz - this.pos.z);
    if (wish.lengthSq() > 1e-6) wish.normalize();
    return this.pos.y < w.terrainHeight(bx, bz) + 1.2 * this.dk ? 2 : false;
  }
  // 2026-11-18（使用者定案「敵人也能用平台」）：電腦機體只在目標在下層平台上時（ledgeAI 的 wantLow）才從街區走下平台，
  // 站在平台上是正常的地面（不再拉回）、不從平台走進虛空，要回上層時 ledgeAI 讓它跳回去（以前一落到平台就拉回，
  // 拉回的位置又在邊緣的斜坡上，40 秒被拉回幾百次，看起來卡住又抖動）
  voidCheck(w, px, pz) {
    if (this.ai && !this.flying) {
      const x = this.pos.x,
        z = this.pos.z;
      const toVoid = w.isVoid(x, z);
      const ledgeNew = toVoid && w.ledgeAt(x, z);
      const fromLedge = w.ledgeAt(px, pz); // 平台的範圍（站著或在它上方的空中）
      const block =
        (toVoid &&
          !w.isVoid(px, pz) &&
          this.pos.y - w.terrainHeight(px, pz) < 3 * this.dk &&
          !(ledgeNew && this.wantLow)) ||
        (fromLedge && toVoid && !ledgeNew && this.pos.y > w.theme.void.y) || // 平台的外緣：不走（跳）進虛空
        // 街區邊緣的斜坡（已經算虛空）往平台走：目標不在平台上時不下去（以前就是從這裡一直滑下平台）
        (ledgeNew && !this.wantLow && !fromLedge && this.grounded);
      if (block) {
        this.pos.x = px;
        this.pos.z = pz;
        this.vel.x = this.vel.z = 0;
        this.aiState.stuck += 0.05;
      }
    }
    // 站穩的位置只記在平台的高度（2026-11-08 使用者回報：橋下方「上面有橋面」不算虛空，落到深淵底部時會把
    // 底部記成站穩的位置，拉回又回到底部，每格扣 AP 到剩 1 卡在下面）
    if (this.grounded && this.pos.y > w.theme.void.y && !w.isVoid(this.pos.x, this.pos.z)) {
      if (!this.safePos) this.safePos = new THREE.Vector3();
      this.safePos.copy(this.pos);
    }
    if (this.flying) return;
    const pilot = this.pilotEnt();
    // 電腦在下層平台上待太久（不能懸浮跳不回去、閒置中不會走 ledgeAI）：8 秒後拉回街區，不扣 AP；目標在平台上時不計時
    if (this.ai && this.grounded && w.onLedge(this.pos.x, this.pos.z, this.pos.y)) {
      const fight = this.ledgeFightT !== undefined && this.t - this.ledgeFightT < 1;
      this.ledgeT = fight ? 0 : (this.ledgeT || 0) + (this.t - (this.ledgeLastT ?? this.t));
      if (this.ledgeT > 8) {
        this.ledgeGiveUp = true;
        this.ledgeT = 0;
      }
    } else if (this.grounded) this.ledgeT = 0;
    this.ledgeLastT = this.t;
    // 站在下層平台上：不是墜落（高空軌道的平台比 void.fall 低）。電腦在平台上太久回不去（不能懸浮的）時 ledgeAI 設 ledgeGiveUp 拉回
    const giveUp = this.ledgeGiveUp;
    this.ledgeGiveUp = false;
    if (!giveUp && w.onLedge(this.pos.x, this.pos.z, this.pos.y)) return;
    if (!giveUp && this.pos.y >= (pilot ? w.theme.void.fallP : w.voidY)) return;
    // 還沒站穩過（例：運輸機投放在海上）：移到最近的實地，不拉回地圖中心
    let p = this.safePos;
    if (pilot || !p) {
      const [x, z] = w.nearSolid(this.pos.x, this.pos.z, pilot);
      if (!p || w.inZone(x, z)) p = new THREE.Vector3(x, w.theme.void.ref, z);
    }
    // 高度＝平台高度附近的最高表面（橋面或街區），不是下面的地形
    let y = w.groundAt(p.x, p.z, Math.max(p.y, w.theme.void.ref) + 1);
    if (y < w.theme.void.y) {
      p = w.safePoint();
      y = w.groundAt(p.x, p.z, Math.max(p.y, w.theme.void.ref) + 1);
    }
    this.pos.set(p.x, y, p.z);
    this.vel.set(0, 0, 0);
    this.iFrames = Math.max(this.iFrames, 1.5);
    const g = this.game;
    if (!g.isClient) g.invShow(this, 1.5); // 無敵時間的能量層（第 9.2 期）
    // 保險：1 秒內再被拉回不再扣（不會因為一直拉回而把 AP 扣光）
    const again = this.voidAt !== undefined && this.t - this.voidAt < 1;
    this.voidAt = this.t;
    if (!g.isClient && !this.dead && !again && !giveUp)
      this.hp = Math.max(1, this.hp - this.maxHp * (pilot ? 0.05 : 0.1));
    if (this.isPlayer && !giveUp)
      g.flashAlert(pilot ? '墜落 — AP −5%，返回平台' : '墜落 — AP −10%，返回平台');
    g.fx.ring(this.pos.clone().setY(this.pos.y + 0.1), 4, 0x80c8ff);
  }
  // attr＝攻擊屬性（data/attrs.js：kin／exp／en／none）；沒給時依 wid（武器 id）推算，都沒有時算實彈
  // ---------- 命中（火控、手臂的射擊適性） ----------
  fcsAssist(dist) {
    return fcsAssist(this.stats.parts.fcs, dist); // 距離帶是新尺度
  }
  // 預判準度：玩家照火控；電腦另外乘技巧（Boss 稍準、一般敵人保持原本的命中）
  leadK(dist) {
    let k = leadOf(this.fcsAssist(dist));
    if (!this.pilotEnt()) k *= (this.isBoss ? 1.05 : 0.85) * clamp(this.aiSkill || 1, 0.5, 1.25);
    if (this.body) k *= this.bodyK('lead'); // Boss 的身體區域壞了：預判變差（mech-body.js）
    if (this.gx) k = Math.min(1.1, k + this.gearLeadK(dist, this.lock)); // 近距離輔助、追擊預判（mech-gear.js）
    return k;
  }
  // 追蹤的目標速度：手臂的射擊適性越高，目標換方向時跟得越快（QB 能甩開低適性的預判）
  trackVel(t) {
    const now = this.t;
    if (this.trkId !== t.id || !this.trkV) {
      this.trkId = t.id;
      this.trkV = t.vel.clone();
      this.trkT = now;
      return this.trkV;
    }
    const dt = Math.min(1, Math.max(0, now - this.trkT));
    this.trkT = now;
    this.trkV.lerp(t.vel, 1 - Math.exp(-trackRate(this.stats.parts.arms.aim) * pk(this, '', 'eReact') * dt)); // 節奏調整室的敵人反應速度
    return this.trkV;
  }
  // 電腦瞄準人形機甲的部位（2026-11-18 使用者定案，render/hit-parts.js）：回傳「部位－目標中心」的偏移，沒有＝null。
  // 依武器：狙擊與蓄力雷射瞄頭或核心、機槍持續射擊時從腳往上掃、火箭筒打腳邊、霰彈打核心與手臂、其他以核心為主
  aimPartOff(t, d, w) {
    if (this.pilotEnt() || this.game.airMode || !t.model || !t.model.hb || t.model.hbGen) return null;
    const r = Math.random();
    let part;
    if (this.ai === 'sniper' || d.type === 'empbeam' || (d.type === 'laser' && d.chargeT > 0))
      part = r < 0.45 ? HP.head : HP.core;
    else if (d.conv || d.spin) {
      const f = clamp((w.streak || 0) / Math.max(0.6, (d.conv || d.spin) * 1.5), 0, 1);
      part = f < 0.25 ? (r < 0.5 ? HP.legR : HP.legL) : f < 0.5 ? HP.waist : f < 0.85 ? HP.core : HP.head;
    } else if (d.type === 'shell') part = r < 0.7 ? (r < 0.35 ? HP.legR : HP.legL) : HP.waist;
    else if (d.type === 'shotgun') part = r < 0.7 ? HP.core : r < 0.85 ? HP.armR : HP.armL;
    else
      part =
        r < 0.55
          ? HP.core
          : r < 0.63
            ? HP.armR
            : r < 0.71
              ? HP.armL
              : r < 0.79
                ? HP.legR
                : r < 0.87
                  ? HP.legL
                  : r < 0.95
                    ? HP.head
                    : HP.waist;
    const p = new THREE.Vector3();
    if (!partPoint(t.model, part, p)) return null;
    return p.sub(t.center());
  }
  // 攔截點：目標中心＋追蹤速度 × 飛行時間 × 預判準度
  leadPoint(t, speed, muzzle) {
    const c = t.center();
    if (!speed) return c;
    const V = this.trackVel(t);
    let tt = c.distanceTo(muzzle) / speed;
    for (let i = 0; i < 2; i++) tt = c.clone().addScaledVector(V, tt).distanceTo(muzzle) / speed;
    const dist = c.distanceTo(muzzle);
    // 空域：敵人瞄準飛行中的目標照空戰的預判（直線飛越久越準、咬尾才準；mech-air.js 的 airAimK）
    const k = this.game.airMode && t.air && !this.pilotEnt() ? this.airAimK(t, dist)[0] : this.leadK(dist);
    return c.addScaledVector(V, tt * k);
  }
  // 鎖定時間：每格以目前的目標更新（玩家在 move、電腦在 updateAI）
  lockAge(t) {
    if (!t) {
      this.lkId = null;
      return 0;
    }
    if (this.lkId !== t.id) {
      this.lkId = t.id;
      this.lkT0 = this.t;
    }
    return this.t - this.lkT0;
  }
  // 多連導彈的發射數：火控的 lockSpeed 決定鎖滿全部需要的時間（1／lockSpeed 秒）；沒有目標時全部發射
  missileN(d, t) {
    const n = d.count || 1;
    if (!t || t.dead || n <= 1) return n + (this.gx ? this.gearMissileN(d) : 0);
    const full = 1 / lockSpeedOf(this.stats.parts);
    const x = this.gx ? this.gearMissileN(d) : 0; // 多目標（mech-gear.js）
    const la = this.lockAge(t) * (this.gxF ? this.gearLockK(d, t) : 1); // 鎖定時間（mech-gear-fx.js）
    return clamp(Math.ceil(((n + x) * la) / full), 1, n + x);
  }
  // 被打中的火花與小碎片（2026-11-21 使用者定案：取代整台閃白；docs/hit-react-design.md）：從命中點沿表面往外噴。
  // 投射物與雷射知道彈道，自己噴（g.hitFxOff）；這裡是其他的（近戰、爆炸、光束、衝擊波…）。
  // 人形機甲＝被打中的區塊外框上朝攻擊來向最近的點；其他（載具、專屬敵人、Boss）沒有外框，用判定球的 0.75 倍
  hitSparks(at, hpi, from, dir) {
    const g = this.game,
      fx = g && g.fx;
    if (!fx || g.hitFxOff || !this.model) return;
    const now = performance.now();
    if (now - (this.hitFxAt || 0) < 60) return; // 同一台 0.06 秒內只噴一次（持續傷害、多段命中）
    this.hitFxAt = now;
    const c = this.center();
    const src = _hsS.copy(at || (from && from.center ? from.center() : c));
    const hasDir = !!(dir && dir.lengthSq() > 1e-6);
    if (hasDir) _hsD.copy(dir).normalize();
    const P = _hsP,
      N = _hsN;
    let ok = false;
    if (this.model.hbGen) {
      // 載具、專屬敵人、Boss、機獸：全部的外框裡離攻擊來的位置最近的表面
      ok = nearestSurface(this.model, hasDir ? _hsT.copy(src).addScaledVector(_hsD, -20) : src, P, N) >= 0;
      if (ok && N.lengthSq() < 0.5) {
        N.copy(P).sub(c);
        if (N.lengthSq() < 1e-4) N.set(0, 1, 0);
        N.normalize();
      }
    } else if (this.model.hb) {
      if (hpi === undefined) hpi = nearestPiece(this.model, src);
      // 有方向的（光束）：從來的那一側找表面
      if (hpi >= 0)
        ok = pieceSurface(this.model, hpi, hasDir ? _hsT.copy(src).addScaledVector(_hsD, -20) : src, P, N);
      if (ok && N.lengthSq() < 0.5) {
        // 命中點在外框裡：朝攻擊者，沒有就往上
        if (from && from.center && from !== this) N.copy(from.center()).sub(P);
        if (N.lengthSq() < 1e-4) N.set(0, 1, 0);
        N.normalize();
      }
    }
    if (!ok) {
      const R = (this.radius || 1) * 0.75;
      if (hasDir) {
        N.copy(_hsD).negate();
        P.copy(src).addScaledVector(N, Math.sqrt(Math.max(0, R * R - src.distanceToSquared(c))));
      } else {
        N.copy(src).sub(c);
        if (N.lengthSq() < 1e-4 && from && from.center && from !== this) N.copy(from.center()).sub(c);
        const L = N.length();
        if (L < 1e-3) N.set(0, 1, 0);
        else N.multiplyScalar(1 / L);
        P.copy(c).addScaledVector(N, at ? Math.min(R, L) : R);
      }
    }
    fx.spark(P, 0xffe0a0, _hsT.copy(N).negate());
    fx.mechChips(P, N);
  }
  takeDamage(dmg, impact, from, at, dir, melee, wid, attr) {
    if (this.dead) return;
    if (this.ai === 'colossus') return; // 大型兵器的本體打不動：打部位與動力核心（mech-colossus.js）
    if (from && from.name) this.lastHitBy = from.name; // 主線失敗時的通訊用
    if (from && from.team && from !== this) this.lastHitEnt = from; // 宿敵（game/nemesis.js）
    if (from && from.pilotEnt && from.pilotEnt()) this.plHitT = this.t; // 玩家打得到（mech-fly-reach.js）
    if (melee && from && from.pilotEnt && from.pilotEnt() && this.team === 'enemy')
      this.game.tauntHit(this, 'melee', from); // 垃圾話（game/taunts.js）
    // 委託板的「一擊必殺」：玩家打的、打玩家的傷害 ×5（game/board.js）
    if (
      this.game.camp &&
      this.game.campRule('oneShot') &&
      (this.pilotEnt() || (from && from.pilotEnt && from.pilotEnt()))
    )
      dmg *= 5;
    // 彈刀：玩家的近戰在有效期間、面向攻擊者時，敵人的近戰被彈開（出招時的短暫無敵也算）
    if (melee && !melee.exec && from && this.meleeClash(from)) return;
    // 完美 QB：提示中按了 QB、或 QB 剛開始時被打到＝迴避（不受傷）
    if (this.pqbDodge(from, melee, wid)) {
      this.pqbCheck(from, true);
      return;
    }
    // Boss 的直接攻擊：只有 QB 給的無敵時間擋不住（要在完美 QB 的時間窗裡，mech-boss-press.js）
    const qbOnly = this.iFrames > 0 && this.qbOnlyIF() && this.bossPqbWin(from, melee, wid) !== null;
    if (this.iFrames > 0 && !qbOnly) {
      if (this.dg) this.dgAbsorb(from); // 敵人閃避中：「閃避」字（mech-dodge.js）
      this.pqbCheck(from); // 完美 QB：QB 的無敵剛開始時躲掉了敵人的攻擊（docs/melee-combo-design.md 第 4 期）
      return;
    }
    // Boss 的大招（docs/boss-design.md 第 8 節）：依最大 AP 的比例、不看防禦與減傷（mech-boss-tier.js）
    this.bigHitNow = false;
    if (from && from.tierBoss && !melee && this.pilotEnt()) {
      const bb = from.tierBoss();
      const bd = bb ? bb.tierBigDmg(dmg, this, wid) : 0;
      if (bd > 0) {
        dmg = bd;
        attr = 'none';
        this.bigHitNow = true;
      }
    }
    // Boss 打耐打的配裝：依 AP 上限超過標準的比例放大（大招已經照比例，不再乘；mech-boss-press.js）
    if (!this.bigHitNow && this.pressBoss(from))
      dmg = Math.min(dmg * this.bossApK(), this.maxHp * this.bossHitCap()); // 一般的一下最多扣 AP 上限的 3 成
    // 暗殺：玩家從背後（±60°）近戰還沒交戰的一般敵人＝一擊無聲擊破（主線擴充 A2，docs/campaign-expansion-design.md）
    const bs = !!(melee && !melee.exec && this.sn && this.sn.st !== 2 && this.backstabBy(from));
    if (bs) {
      this.game.popDamage(this.center(), '暗殺', false, false, true, 0, this.id);
    } else if (this.sn) this.senseHit(from, dmg); // 仇恨與交戰（mech-sense.js）
    // 固定砲台（game/devices-guns.js）：上砲台時砲台分擔一半；砲台打 Boss（本體與部位）×0.5
    if (this.devMount) dmg = this.game.gunAbsorb(this, dmg);
    if (from && from.devMount && (this.isBoss || this.ai === 'part')) dmg *= this.game.gunBossK();
    // 零件品級的詞條（mech-gear.js）：攻擊者的加成、自己的減傷
    const gA = attr || (wid && weaponById(wid) ? weaponAttr(weaponById(wid)) : melee ? 'kin' : attr);
    if (from && from.gx && from !== this) [dmg, impact] = from.gearOutK(this, dmg, impact, wid, melee, gA);
    if (this.gx) [dmg, impact] = this.gearInK(from, dmg, impact, gA);
    if (this.gEnVulnUntil || this.gKinVulnUntil || this.gMarkUntil) dmg *= this.gearVulnK(gA, from);
    this.tutE('hurt', { melee: !!melee, shield: this.shield > 0 }); // 近戰訓練（game/tutorial.js）
    // DUELIST 格擋：未在連段中、未硬直、面向攻擊者時 55% 擋下近戰第 1 段並反擊
    if (
      melee &&
      this.ai === 'duelist' &&
      !this.melee.active &&
      this.staggerT <= 0 &&
      from &&
      Math.random() < 0.55
    ) {
      const to = from.pos.clone().sub(this.pos);
      to.y = 0;
      const fwd = new THREE.Vector3(-Math.sin(this.aimYaw), 0, -Math.cos(this.aimYaw));
      if (to.normalize().dot(fwd) > 0.2) {
        this.game.fx.flash(at || this.center(), 1.2, 0xd070ff, 0.15);
        this.game.fx.streaks(at || this.center(), 10, 0xe0a0ff, 18, 0.3, 20);
        this.game.fx.shockwave(this.center(), 3, 0xd070ff, 0.3);
        SFX.play('shield', 0.9, 1.2, 0.05, 0.03, this.center());
        this.game.popDamage(at || this.center(), 'PARRY', false, false, false, 0);
        this.aiState.counterT = 0.15;
        return;
      }
    }
    // 護盾產生器的護盾、盾牌 MT 的正面（mech-special.js）：null＝完全擋下
    const dmg0 = dmg;
    const sd = this.specialDefense(dmg, impact, from, at, melee, wid);
    if (!sd) return;
    [dmg, impact] = sd;
    if (this.isBoss && this.bodyDmg) dmg = this.bodyDmg(dmg, at, dir, from); // 身體部位破壞（mech-body.js）
    const W = weaponById(wid);
    // 傳說模組：殘影、反應裝甲、堡壘（mech-legend.js）
    if (this.pm) {
      const ld = this.lgDefense(dmg, impact, from, melee);
      if (!ld) return;
      [dmg, impact] = ld;
    }
    // 詞綴：正面護盾、反射、指揮的減傷（mech-affix.js）
    if (this.af || (this.game.afLeaders && this.game.afLeaders.length)) {
      const ad = this.afDefense(dmg, impact, from, at, melee, attr || (W ? weaponAttr(W) : 'kin'));
      if (!ad) return;
      [dmg, impact] = ad;
    }
    const cls = melee ? 'melee' : W ? W.type : null; // 武器種類（失衡連攜用）
    if (this.markT > 0) dmg *= 1.3; // 被軌道標定衛星標定（mech-foe.js）
    if (this.team === 'enemy' && !this.isBoss && this.game.bosses && this.game.bosses.length)
      dmg *= this.game.bossGuardK(this); // 刁鑽度 7～8：Boss 附近的雜兵減傷（game/boss-tier.js）
    if (this.laserK !== 1 && isLaserWeapon(W)) {
      dmg *= this.laserK; // 雷射類的傷害倍率（laserK）
      if (this.laserK < 1 && this.etype === 'mirror')
        SFX.aiPlay('foe_mirror_deflect', 0.7, 1, 0.05, 0.15, this.center()); // 反射鏡衛星把雷射彈開
    }
    if (this.sn && this.sn.vuln > 0) dmg *= 1.25; // 招式後的破綻（過熱，mech-moves.js）
    if (this.dg) dmg = this.dgHit(dmg, from, melee); // 閃完的破綻：讀招、Boss 的倍率（mech-dodge.js）
    if (this.dg && from && from.pilotEnt && from.pilotEnt() && isLaserWeapon(W))
      this.dgLaserT = this.game.time; // 被雷射打中：之後提前閃
    // 弱點（mech-weak.js）：玩家操作的機體的遠程攻擊打在弱點的那一面、準備中露出的弱點 → CRITICAL
    if (
      !melee &&
      !this.isBoss &&
      from &&
      from !== this &&
      from.pilotEnt &&
      from.pilotEnt() &&
      from.team !== this.team
    )
      [dmg, impact] = this.wpTake(dmg, impact, from, dir);
    // Boss 的時機型弱點（各 Boss 的 bossDefense 倍率 ≥ 1.25：散熱片打開、過熱、失速…）也顯示 CRITICAL
    else if (this.isBoss && !melee && from && from.pilotEnt && from.pilotEnt() && dmg > dmg0 * 1.25)
      this.wpBossCrit(from);
    if (melee) {
      this.comboHits = (this.comboHits || 0) + 1;
      this.comboT = 1.2;
      if (!melee.exec) dmg *= comboDecay(this.comboHits); // 同一個目標連續被打：傷害遞減（data/melee.js）；處決不算
      if (melee.stagBonus && this.staggerT > 0) dmg *= melee.stagBonus;
      // 被打的硬直（電腦的機體；Boss、部位、目標物沒有，敵對 AC 很短）
      if (melee.stun > 0 && !this.pilotEnt() && !this.isBoss && this.ai !== 'part' && !this.isProp) {
        const kind = this.ace || this.ai === 'ac' || this.isElite ? 'ace' : '';
        const s = kind === 'ace' ? Math.min(melee.stun, STUN_ACE) : melee.stun;
        this.hitStunT = Math.max(this.hitStunT || 0, s * pk(this, '', 'eStun'));
      }
      if (dir) {
        const kb = melee.kb * (this.isBoss ? 0.2 : 1);
        this.vel.x += dir.x * kb;
        this.vel.z += dir.z * kb;
      }
      if (melee.lift && !this.isBoss && this.stats.parts.legs.type !== 'tank') {
        this.vel.y = Math.max(this.vel.y, melee.lift);
        this.grounded = false;
      }
      if (melee.down && !this.isBoss && !this.grounded) this.vel.y = Math.min(this.vel.y, -melee.down); // 下劈：砸回地面
      // 受擊反應（依招式）：往下砸時已經在地上的直接倒地；一般敵人照被打的硬直維持姿勢
      if (melee.react) {
        let rk = melee.react;
        if (rk === 'slam' && this.grounded) rk = 'down';
        if (rk === 'launch' && (this.isBoss || this.stats.parts.legs.type === 'tank')) rk = 'blow';
        this.reactSet(
          rk,
          Math.max(REACT_T[rk] || 0.4, melee.stun || 0),
          melee.sd || 0,
          true,
          melee.rv || null,
        );
      }
      const parried = !!(from && from.parryT > 0 && !this.isBoss);
      if (parried) from.parryT = 0;
      if (
        (this.comboHits >= 3 || melee.finisher || parried) &&
        this.staggerT <= 0 &&
        !this.isBoss &&
        !(this.stagGuardT > 0)
      ) {
        this.acs = this.acsMax;
        this.staggerT = melee.finisher ? 2.2 : 1.6;
        this.stagBy = from ? { id: from.id, cls } : null;
        this.knockSide = Math.random() < 0.5 ? -1 : 1;
        if (from && from.tutE) from.tutE('stag', { tgt: this, melee: true, over: impact });
        this.game.fx.ring(this.center(), 4, 0xff6040);
        SFX.stagger(this.isPlayer ? null : this.center());
        this.game.fbBreak(this, from);
      }
      dir = null;
    }
    // 部位判定（render/hit-parts.js）：投射物與雷射已經算好的 hitPart，其他（爆炸、近戰）取離命中點最近的區塊
    let hpi = this.hitPart;
    this.hitPart = undefined;
    if (hpi === undefined && this.model && this.model.hb && !this.model.hbGen)
      hpi = nearestPiece(this.model, at || this.center());
    // 被打中的部位閃紅：敵人與 Boss 不閃（2026-11-21 使用者定案），只有我方的機體
    if (hpi >= 0 && this.team !== 'enemy') partFlash(this.model, hpi);
    if (attr !== 'none' && (at || from)) this.hitSparks(at, hpi, from, dir); // 命中點的火花與碎片（取代整台閃白）
    // 依武器的受擊反應（mech-hit-react.js）：有的時候通用的推一下減半
    const hrk = melee ? null : this.hrFromHit(W, attr, at, dir, from, hpi);
    this.hitAnim(
      dir || (from && from.pos ? this.pos.clone().sub(from.pos) : null),
      clamp(impact / 600, 0.15, 1.6) * (hrk ? 0.5 : 1),
    );
    if (dir) {
      const kb = clamp(impact / 900, 0.05, 1.2) * (this.isBoss ? 0.15 : 1);
      this.vel.x += dir.x * kb * 6;
      this.vel.z += dir.z * kb * 6;
    }
    if (this.isPlayer) {
      if (impact >= 500) this.game.screenHit(clamp(impact / 1500, 0.25, 1)); // 重擊：閃光與色差
      this.game.camShake = Math.max(this.game.camShake, clamp(impact / 1500, 0.06, 0.3));
      this.game.rumble(clamp(impact / 700, 0.2, 1), clamp(impact / 400, 0.3, 1), clamp(impact / 4, 60, 260));
    } else if (impact >= 500) {
      this.game.camShake = Math.max(this.game.camShake, 0.12);
      if (!melee) this.hitStopLocal(0.05); // 近戰的頓格由攻擊者設定（updateMelee）
    }
    let mul = 1;
    const A = attr || (wid && ATTRS[wid] ? wid : W ? weaponAttr(W) : 'kin');
    // 直擊補正（依武器）＋攻擊者的「破甲射擊」＋自己的「不屈」；處決的傷害是固定的，不套用
    if (this.staggerT > 0 && !(melee && melee.exec)) {
      mul = directOf(W) + (from && from.pmv ? from.pmv('stagDmg') : 0) + this.pmv('stagTaken');
      // 失衡連攜：打出失衡的人改用不同種類的武器打 → 直擊補正再 ×LINK_K
      const sb = this.stagBy;
      if (sb && from && from.id === sb.id && cls && cls !== sb.cls && !this.game.paceLab) {
        mul *= LINK_K;
        if (!sb.shown && from.team === 'player') {
          sb.shown = true;
          this.game.popDamage(
            this.center().setY(this.center().y + 2 * this.dk),
            '連攜',
            false,
            true,
            false,
            0,
            this.id,
          );
          this.game.fx.shockwave(this.center(), 3.5, 0x7fd8ff, 0.25);
        }
      }
    }
    mul *= this.rxHit(A, from); // 屬性反應：換屬性打中觸發、過熱裝甲中受傷變重（mech-react.js）
    mul *= 1 - this.defCut(A);
    if (A === 'en' && W && from && from.stats && from.stats.enAdapt) mul *= from.stats.enAdapt; // 能量武器適性
    const g = this.game;
    if (this.shield) {
      if (g.pilotCreditShield) g.pilotCreditShield(this, dmg * mul * this.shield);
      if (this.pm) this.lgAbsorbed(dmg * mul * this.shield); // 傳說模組「護盾轉化」
      mul *= 1 - this.shield;
      if (from && from.team !== this.team) {
        this.shieldHitT = SHIELD_BASH_T; // 盾擊的時機（meleeStartIdx）
        if (from.pos) this.shieldFlareAt(from.pos.clone().sub(this.pos)); // 脈衝盾擋下的閃光（第 9.2 期）
        if (this.isPlayer || (g.player && this.pos.distanceTo(g.player.pos) < 60 * this.dk))
          SFX.aiPlay('shield_absorb', 0.6, 1, 0.05, 0.08, this.isPlayer ? null : this.center());
        this.tutE('shieldHit', {});
      }
    }
    // Boss 改版（mech-boss-tier.js）：風格評價 S 以上的傷害加成、破甲彈的額外傷害
    let tierX = 0;
    if (this.isBoss || this.opts.parent !== undefined) {
      const [lk, ex] = this.tierHitMods(from);
      mul *= lk;
      tierX = ex;
    }
    const real = bs ? Math.ceil(Math.max(0, this.hp)) + 1 : Math.round(dmg * mul + tierX); // 暗殺＝一定擊破
    // 風格評價（mech-style.js）：射擊打中加分（近戰由 tutE 的 hit）、自己被打中掉分
    if (real > 0 && !melee && from && from !== this && from.syHit) from.syHit(this, real, wid);
    if (real > 0 && from && from !== this && from.pm) from.lgDealt(this, real); // 傳說模組：火力支援、火力封鎖
    // 遠程訓練（tutorial-ranged.js）：射擊打中（dist＝射手到目標的水平距離，判斷理想射程）
    if (real > 0 && !melee && from && from !== this && g.tut && from === g.player)
      from.tutE('shot', {
        tgt: this,
        real,
        wid,
        dist: Math.hypot(this.pos.x - from.pos.x, this.pos.z - from.pos.z),
      });
    if (real > 0 && this.sy) this.syHurt(real);
    if (real > 0 && from && this.team === 'enemy' && (this.isBoss || this.ai === 'part'))
      this.bossAggroHit(from, real); // Boss 的仇恨（mech-boss-aggro.js）
    if (g.range) g.rangeHit(this, from, real, real / Math.max(0.05, 1 - this.defCut(A)), impact, wid, A); // 靶場的量測
    const mp = g.net && g.net.role;
    if (mp && this.team === 'player' && this.downed) {
      if (this.downHp === undefined) this.downHp = this.maxHp * (0.3 + this.pmv('downHp'));
      if (g.pilotCreditHit) g.pilotCreditHit(from, this, wid, Math.min(real, Math.max(0, this.downHp)));
      this.downHp -= real;
      this.dmgTaken += real;
      g.popDamage(at || this.center(), real, this.isPlayer, false, !!melee, 0, this.id, impact);
      if (this.downHp <= 0) this.die(from);
      return;
    }
    const hpBefore = Math.max(0, this.hp);
    if (g.pilotCreditHit) g.pilotCreditHit(from, this, wid, Math.min(real, hpBefore));
    let take = this.pm && real > 0 ? this.lgBufTake(real, from) : real; // 傳說模組「緩衝裝甲」：一部分改成慢慢扣
    if (this.isBoss && take > 0) take = this.tierGate(take); // Boss 的型態閘門：傷害不溢出型態門檻（mech-boss-tier.js）
    // PvE 的玩家機體：Boss 的大招以外，一下最多扣 AP 上限的一半（2026-12-14 完整遊玩量測：精英 UNDERTOW 的打樁機、
    // KESTREL 的光束大劍連段在失衡的直擊補正之後一下 1.1～1.2 萬，滿血也一擊被打倒；Boss 的 3 成上限在補正之前）
    if (
      take > 0 &&
      !this.bigHitNow &&
      !g.pvp &&
      from &&
      from !== this &&
      from.team !== this.team &&
      this.pilotEnt()
    )
      take = Math.min(take, this.maxHp * PVE_HIT_MAX);
    this.hp -= take;
    // 節奏調整室的統計（game/pace-lab.js）：玩家受到的傷害、玩家打中的次數
    if (this.game.paceLab && take > 0) {
      const S = this.game.paceLab.stats;
      if (S && this.pilotEnt()) S.taken += take;
      else if (S && from && from.pilotEnt && from.pilotEnt() && !melee) S.hits++;
    }
    if (take > 0 && from && from !== this) {
      if (this.team === 'player')
        this.scarHit(take, from); // 結構損傷（mech-boss-tier.js）
      else if (from.scar > 0 && (this.isBoss || this.opts.parent !== undefined)) this.scarRally(from, take);
    }
    // 傳說模組「量子鏈結」：鏈結中的敵人受到的傷害分給其他鏈結中的敵人（mech-legend.js）
    if (this.lgLinkOwner && !this.lgLinkNo && real > 0 && this.lgLinkUntil > this.t)
      this.lgLinkOwner.lgLinkShare(this, real);
    if (real > 0 && this.air) this.airHurtT = this.t; // 空域：脫離戰鬥的回復（game/air.js）
    if (real > 0 && (this.isBoss || this.opts.parent !== undefined)) this.tierGauge(real, from); // 打斷大招的量表
    // 戰術模組「能量虹吸」：命中回復 EN（近戰多）
    if (from && from !== this && from.pm && real > 0 && from.pmv('hitEn') > 0)
      from.en = Math.min(from.enMax, from.en + from.enMax * from.pmv('hitEn') * (melee ? 0.15 : 0.004));
    // 戰術模組「緊急障壁」：AP 低於 30% 時無敵並回復
    const ls = this.pmv('lastStand');
    if (ls > 0 && this.hp > 0 && this.hp < this.maxHp * 0.3 && !(this.lastStandT > 0)) {
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.15 * ls);
      this.iFrames = Math.max(this.iFrames, 3);
      this.lastStandT = 60 / ls;
      g.fx.shockwave(this.center(), 6, 0x7ee081, 0.5);
      g.invShow(this, 3); // 無敵時間的能量層（第 9.2 期）
      if (this.isPlayer) g.flashMsg('緊急障壁展開', 0x7ee081, 1.6);
    }
    this.dmgTaken += real;
    if (mp && g.mpStats) {
      const eff = Math.min(real, hpBefore); // 不計入超過剩餘 AP 的溢出傷害
      if (from && from.team === 'player' && from.slot !== undefined && g.mpStats[from.slot])
        g.mpStats[from.slot].dmg += eff;
      if (this.team === 'player' && this.slot !== undefined && g.mpStats[this.slot])
        g.mpStats[this.slot].taken += eff;
    }
    // 空域：玩家飛行中不會被打出失衡（docs/air-combat-design.md）
    if (this.staggerT <= 0 && !(this.air && this.pilotEnt())) {
      // 高處優勢：攻擊者比自己高 12 m 以上時衝擊 +25%
      const high =
        from && from !== this && from.center && from.center().y - this.center().y > 4 * this.dk ? 1.25 : 1;
      const guard = this.stagGuardT > 0; // 失衡後保護：累積變少、不會再次過載
      const pve = this.pilotEnt() && !this.game.pvp; // PvE 的玩家：衝擊較小、ACS 較快開始回復
      const impK = pve ? (this.pressBoss(from) ? 1 : PVE_IMP_K) : 1; // Boss 打的不打折（坦克腳也會失衡）
      this.acs += impact * (this.shield ? 0.6 : 1) * high * (guard ? STAG_GUARD_K : 1) * impK;
      if (guard) this.acs = Math.min(this.acs, this.acsMax * STAG_GUARD_CAP);
      this.acsDecayDelay = pve ? PVE_ACS_DELAY : 1.2;
      // Boss 改版的 A：每打出一次失衡，下一次需要的 ACS 變多、失衡時間變短（換型態重置，mech-boss-tier.js）
      if (this.acs >= this.acsMax * this.tierAcsK() * pk(this, '', 'eStab')) {
        const over = this.acs - this.acsMax * this.tierAcsK(); // 超過門檻的衝擊（傳說模組「衝擊傳導」）
        this.acs = this.acsMax;
        // 玩家機體一律 1.4 秒（房主端的遠端玩家 isPlayer 為 false，不能用它判斷）
        this.staggerT =
          (this.isBoss
            ? this.tierStagT(1.5)
            : this.team === 'player'
              ? 1.4
              : this.team === 'enemy'
                ? FOE_STAG_T * pv('eStagT')
                : 2.0) *
          (1 - this.pmv('stagT'));
        this.stagBy = from ? { id: from.id, cls } : null;
        if (from && from.tutE) from.tutE('stag', { tgt: this, melee: !!melee, over }); // 近戰訓練：ACS 過載也算打出失衡
        this.game.fx.ring(this.center(), 4, 0xffb020);
        // 打出敵人的失衡：短暫頓格（文字提示是命中位置的 BREAK，juice.js）
        if (this.team === 'enemy' && from && from.isPlayer) {
          this.hitStopLocal(0.07, from);
          this.game.fx.shockwave(this.center(), 4, 0xffb020, 0.3);
        }
        this.game.fbBreak(this, from);
        SFX.stagger(this.isPlayer ? null : this.center());
        if (this.isPlayer) {
          this.game.flashAlert('BAL 過載 — 姿態崩潰');
          this.game.rumble(1.0, 1.0, 600);
        }
        this.game.netEv({ t: 'stag', i: this.id });
        if (this.game.range) this.game.rangeStag(this, from);
      }
    }
    this.game.popDamage(
      at || this.center(),
      real,
      this.isPlayer,
      this.staggerT > 0 || !!this.rbGold || !!this.wpGold, // 邊閃邊打的加成（mech-ranged.js）、弱點（mech-weak.js）也是金色
      !!melee,
      melee ? this.comboHits : 0,
      this.id,
      impact,
      undefined,
      hpi,
    );
    this.wpGold = false;
    if (this.hp <= 0 && g.range && g.rangeSave(this)) return; // 靶場：目標 AP 無限、自己不會被擊破
    if (this.hp <= 0 && g.tut && g.tutSaveEnt(this)) return; // 近戰訓練：自己不會被擊破、假人照練習的設定
    if (this.hp <= 0) {
      if (mp && this.team === 'player' && !this.downed && !g.pvp) {
        if (g.campMp && g.campMp()) g.nemRecordMp(this); // 宿敵：被擊倒的人自己的（nemesis.js）
        this.enterDowned();
        return;
      }
      if (this.pm && this.lgCheatDeath()) return; // 傳說模組「不死鳥」
      if (this.gxF && this.gearCheatDeath()) return; // 零件品級「最後防線」（mech-gear-gold.js）
      if (this.wing && this.wingDown()) return; // 僚機：倒地等救援（mech-wing.js）
      this.die(from);
    }
  }
  // 對某種屬性的減傷：機體的三種防禦＋敵人的弱點（res）
  defCut(A) {
    if (A === 'none') return 0;
    const D = this.stats.defs;
    const base = D ? D[A] || 0 : this.stats.def || 0;
    const r = this.res ? this.res[ATTR_KEYS.indexOf(A)] || 0 : 0;
    return clamp(base + r, -0.3, 0.6);
  }
  die(from) {
    if (this.dead) return;
    this.dead = true;
    if (this.sts || this.stsV) this.statusClearAll(true);
    const g = this.game;
    const c = this.center();
    if (g.crowd) {
      g.crowdBlast(c, (this.radius || 3) * 1.4, from); // 擊破的爆炸波及附近的小人（crowd.js）
      g.crowdCrew(this); // 乘員逃出、敵對 AC 的駕駛員爬出來
    }
    this.specialDie(from);
    if (this.explodeOnDeath) {
      const E = this.explodeOnDeath;
      g.explodeAt(c, E.dmg, E.impact, E.splash * this.dk, this, true);
    }
    // Boss 有自己的擊破音（boss_<種類>_death，mech-boss3.js 的 bossSnd）時不再疊一般的大爆炸
    const bossAi =
      this.isBoss &&
      this.bossSndPre &&
      this.bossSndPre() &&
      SFX.aiVar(this.bossSndPre() + '_death').length > 0;
    if (!bossAi) {
      SFX.explode(this.isBoss ? 'huge' : true, this.isPlayer ? null : c);
      SFX.wreck(this.isPlayer ? null : c);
    }
    if (this.isPlayer)
      SFX.aiPlay('self_destroyed', 0.9, 1, 0.02, 0.5); // 自機被擊破：駕駛艙警報與系統停止
    else this.dieSfx(c);
    g.rumbleAt(
      c,
      this.isBoss ? 1.0 : 0.8,
      this.isBoss ? 1.0 : 0.5,
      this.isBoss ? 900 : 350,
      this.isBoss ? 80 : 35,
    );
    if (this.isPlayer) g.rumble(1.0, 1.0, 800);
    if (this.glare) {
      this.glare.forEach((m) => g.scene.remove(m));
      this.glare = null;
    }
    // 人形機甲先跪倒崩落（fx.collapse）再碎裂；其他直接碎裂
    const brk = () => {
      g.fx.shatter(this, g.world);
      if (!this.isProp)
        g.fx.killBurst(c, (this.scale || 1) / g.fx.k, !!this.isBoss, g.world.groundAt(c.x, c.z, c.y));
      this.mesh.visible = false;
    };
    if (this.canCollapse()) {
      g.fx.explosion(c, (1.6 * (this.scale || 1)) / g.fx.k, 0xff8030);
      g.fx.collapse(this, brk);
    } else if (this.model && this.model.beast)
      this.beastCollapse(brk); // 機獸：先播擊破的片段（mech-beast.js）
    else brk();
    g.camShake = Math.max(g.camShake, this.isBoss ? 0.5 : 0.2);
    // 最後一個 Boss 擊破：慢動作與橫幅
    if (
      this.isBoss &&
      this.team === 'enemy' &&
      !g.pvp &&
      (g.bosses || []).every((b) => b.dead || b === this)
    ) {
      g.fx.hitStop = Math.max(g.fx.hitStop, 0.5);
      // Boss 改版的 O：擊破速度的評價（boss-tier.js）
      const rk = g.tierBossRank(this);
      const sub = `${this.name} 擊破` + (rk ? ' — ' + g.tierRankTxt(rk) : '');
      g.showBanner('TARGET DESTROYED', sub, '#ffb020', 3, { k: 'kill', m: '擊破', s: sub });
      SFX.stinger(true); // Boss 擊破：長的配樂重音（docs/audio-design.md）
      g.netEv({ t: 'bossDown', n: this.name, r: rk || undefined });
      if (g.flairFinishAll) g.flairFinishAll('boss'); // 收尾姿勢（entities/mech-flair.js）
    }
    // 自己擊破敵人：頓格與衝擊環（擊破的回饋）
    if (this.team === 'enemy' && from && from.isPlayer && !g.pvp) {
      if (this.isBoss) g.fx.hitStop = Math.max(g.fx.hitStop, 0.18);
      else from.hitStopLocal(0.045);
      g.fx.shockwave(c, this.isBoss ? 10 : 5, 0xffa040, this.isBoss ? 0.6 : 0.35);
      g.fx.flash(c, this.isBoss ? 4 : 2, 0xffc080, 0.12);
    }
    if (g.pvp && g.onPvpDeath) {
      g.onPvpDeath(this, from);
    } else if (this.team === 'enemy') {
      g.onEnemyKilled(this, from);
    } else if (this.team === 'player') {
      if (g.net && g.net.role) {
        g.flashMsg(`${this.name} 已被擊破`, 0xff4d4d, 2.5);
        if (this.isPlayer) g.flashMsg('機體已被擊破 — 旁觀模式（Tab 切換隊友）', 0xff4d4d, 3);
      } else if (this.isPlayer) g.onPlayerDead();
    } else g.flashAlert('友軍 機體已被擊破');
  }
  respawnAt(pos) {
    const g = this.game;
    // 駕駛員的極致技能（PvP 版）「先遣偵察」：重生後 5 秒內對手的雷達上看不到（房主與客機各自呼叫 respawnAt）
    this.uHideUntil = this.pmv && this.pmv('uStealth') > 0 ? performance.now() + 5000 : 0;
    this.statusClearAll(true);
    try {
      g.scene.remove(this.mesh);
    } catch (e) {}
    if (this.glare) {
      this.glare.forEach((m) => g.scene.remove(m));
      this.glare = null;
    }
    this.model = this.buildRig();
    this.mesh = this.model.group;
    if (this.team === 'enemy' && !RIVAL_PALS.has(this.pal)) tagTeam(this.mesh);
    g.scene.add(this.mesh);
    if (g.warmLate) g.warmLate(this.mesh);
    this.dead = false;
    this.downed = false;
    this.hp = this.maxHp;
    this.en = this.enMax;
    this.acs = 0;
    this.staggerT = 0;
    this.iFrames = 3 + this.pmv('spawnIF');
    this.melee.active = false;
    this.swing = { l: 0, r: 0 };
    this.vel.set(0, 0, 0);
    this.pos.copy(pos);
    this.mesh.position.copy(pos);
    this.mesh.visible = true;
    this.lock = null;
    this.kits = this.kitsMax;
    this.comboHits = 0;
    this.initWeapons();
    g.fx.ring(this.center(), 6, 0x7ee081);
    if (!SFX.aiPlay('revive_done', 0.8, 1, 0.05, 0.03, this.isPlayer ? null : this.center()))
      SFX.play('door', 0.7, 1.2, 0.05, 0.03, this.isPlayer ? null : this.center());
    if (this.isPlayer) g.renderWeaponHud(true);
  }
  cleanup() {
    for (const k in this.weapons) {
      const w = this.weapons[k];
      if (w.beamMesh) {
        this.game.scene.remove(w.beamMesh);
        w.beamMesh = null;
      }
    }
    this.game.scene.remove(this.mesh);
    if (this.glare) {
      this.glare.forEach((m) => this.game.scene.remove(m));
      this.glare = null;
    }
    this.specialCleanup();
    this.statusVisClear();
    if (this.lgBits) this.lgBitsClear(); // 傳說模組「浮游砲『回聲』」
  }

  // 涉水：站在 0.6 m 以上的水裡移動變慢（兩棲的 MARSH 反而變快）
  waterK() {
    const w = this.game.world;
    if (this.flying || !w.theme.water) return 1;
    if (this.pos.y - w.terrainHeight(this.pos.x, this.pos.z) > 0.6 * this.dk) return 1;
    if (w.waterDepth(this.pos.x, this.pos.z) < 0.6 * this.dk) return 1;
    return this.opts.amphib ? 1.1 : 0.85;
  }
  // ---------- physics ----------
  // 無邊界地圖（game/torus.js）：整台搬 (dx, dz)＝地圖邊長的整數倍；它記著的位置由通用的掃描搬（wrapDeep）
  shiftBy(dx, dz) {
    this.pos.x += dx;
    this.pos.z += dz;
    const g = this.model && this.model.group;
    if (g) {
      g.position.x += dx;
      g.position.z += dz;
    }
  }
  // 不在參考點周圍的那一格（剛生成在原格算出來的位置、走過了切口）就搬過去：每格在 AI 之前，
  // 所以之後記下來的位置（錨點、巡邏點…）一開始就在對的那一份
  wrapSelf() {
    const w = this.game.world;
    if (!w || !w.torus || !w.tile0) return; // 測試的第 0 格不搬（game/torus.js）
    const dx = w.offX(this.pos.x),
      dz = w.offZ(this.pos.z);
    if (dx || dz) {
      this.shiftBy(dx, dz);
      if (this.game.wrapEnt) this.game.wrapEnt(this, w.fx, w.fz); // 它記著的位置跟著搬（game/torus.js）
    }
  }
  move(dt, wish, wantHover, wantQB, wantAB, targetEnt) {
    if (this.mslQ && this.mslQ.length) this.mslTick();
    const g = this.game,
      w = g.world,
      P = this.stats.parts;
    // AI 分批（Game.aiStep）：updateAI 收到的是累積的 dt，移動仍用這一格的 dt；
    // 記下移動輸入，之後只移動的格子（aiCoast）沿用
    if (this.aiFrame) {
      dt = this.aiFrame;
      this.aiLast = { wish: wish.clone(), hover: wantHover, ab: wantAB, tgt: targetEnt };
    }
    if (this.wpOff && this.wpOff.thr) wantQB = wantAB = false; // 推進器被打壞（mech-weak.js）
    if (this.pilotEnt()) this.grabWishRec(wish); // 抓取與投擲的方向（mech-grab.js）
    if (this.dgClass && this.dgOn()) {
      this.dgInMove = true; // 經過 move() 的：閃避在這裡算（mech-dodge.js）
      [wish, wantHover, wantQB] = this.dgMove(dt, wish, wantHover, wantQB);
    }
    // 在固定砲台上（game/devices-guns.js）：不能移動、跳躍、QB
    if (this.devMount) {
      wish = new THREE.Vector3();
      wantHover = wantQB = wantAB = false;
    }
    if (this.rxHotT > 0 || this.rxJamT > 0) this.rxTick(dt); // 屬性反應的效果（mech-react.js）
    if (this.rxJamT > 0) wantQB = wantAB = false; // EMP 干擾
    if (this.flinchT > 0) {
      this.flinchT -= dt; // 被機槍連續打中：移動變慢（mech-feel.js）
      wish = wish.clone().multiplyScalar(FEEL.MG_SLOW);
    }
    // 近戰的頓格（hitStopLocal）：只有攻擊者與被打的目標放慢，其他照常
    if (this.hsT > 0) {
      this.hsT -= dt;
      dt *= HITSTOP_K;
    }
    if (this.buffT > 0) this.buffT -= dt;
    if (this.rallyT > 0) this.rallyT -= dt;
    if (this.guardT > 0) this.guardT -= dt;
    if (this.react) this.reactTick(dt); // 受擊反應
    if (this.hrs || this.hrPress) this.hrTick(dt); // 依武器的受擊反應（mech-hit-react.js）
    if (this.sts) this.statusTick(dt); // 狀態效果（entities/mech-status.js）：倒數、黏附炸彈、纏附、吸取 EN
    // 玩家（含房主端的遠端玩家）：鎖定時間依目前鎖定的目標（導彈的鎖定，missileN）
    if (this.team === 'player' && this.slot !== undefined && 'lock' in this)
      this.lockAge(this.lock && !this.lock.dead ? this.lock : null);
    // 自訂關卡的「守住」：原地轉向、開火，不移動
    if (this.edHold && !this.remote) {
      wish = new THREE.Vector3();
      wantQB = false;
      wantAB = false;
    }
    this.meleeSwipeDir(); // 觸控的滑動派生
    if (this.melee.cue) wish = this.meleeCueTick(dt, wish); // 敵人近戰的預備（提示）
    if (this.cueShow) this.cueTick(); // 打到前 cueLead 秒出「!」
    const spd =
      this.stats.speed *
      this.speedMul *
      (this.buffT > 0 ? 1.15 : 1) *
      this.waterK() *
      (this.sts ? this.stsSpeedK() : 1) * // 指揮官 MT 強化、水中、狀態效果
      (this.gx ? this.gearSpdK() : 1) * // 零件品級的詞條（mech-gear.js）
      pk(this, 'pMove', 'eMove'); // 節奏調整室
    this.t += dt;
    // AI 閃避衝擊波時按住跳躍（Game.updateShocks 設定）
    if (this.aiJumpT > 0) {
      this.aiJumpT -= dt;
      if (!wantHover) wantHover = true;
    }
    // 電磁狩獵機的 EMP：一段時間內不能 QB、突擊推進、跳躍與懸浮
    if (this.empLockT > 0) {
      this.empLockT -= dt;
      wantQB = false;
      wantAB = false;
      wantHover = false;
    }
    // 不能跳躍與懸浮（狀態效果 nojump／net）
    if (this.sts && this.stsNoJump()) wantHover = false;
    // timers
    for (const k in this.weapons) {
      const ww = this.weapons[k];
      if (ww.cd > 0) ww.cd -= dt;
      if (ww.firingT !== undefined) {
        ww.firingT -= dt;
        if (ww.firingT <= 0) ww.firing = false;
      }
      if (ww.beamMesh) {
        ww.beamHideT -= dt;
        if (ww.beamHideT <= 0) ww.beamMesh.visible = false;
      }
      if (ww.reloadT > 0) {
        ww.reloadT -= dt;
        if (ww.reloadT <= 0) {
          ww.mag = Math.min(ww.def.mag, ww.ammo);
          if (this.isPlayer)
            SFX.reloadDone(ww.def.type === 'missile' || ww.def.type === 'shell' || ww.def.type === 'grenade');
          // 主動裝填（mech-feel.js）：成功的話這個彈匣傷害加成；下次換彈重新一次機會
          ww.arN = ww.arBuff ? ww.mag : 0;
          ww.arBuff = false;
          ww.arTried = false;
        }
      }
    }
    if (this.comboT > 0) {
      this.comboT -= dt;
      if (this.comboT <= 0) this.comboHits = 0;
    }
    if (this.downed) {
      wish = new THREE.Vector3();
      wantHover = false;
      wantQB = false;
      wantAB = false;
      if (this.melee.active) {
        this.melee.active = false;
        this.swing = { l: 0, r: 0 };
      }
    }
    if (this.stagGuardT > 0) this.stagGuardT -= dt;
    // 受身（mech-kick.js）：失衡快結束、被打飛在空中時按 QB，翻正落地（玩家操作的機體）
    if (wantQB && !this.air && this.pilotEnt() && this.ukemiTry()) wantQB = false;
    // 被近戰打中的硬直（只有房主／單機的電腦機體，takeDamage 設定）：不移動、不出招
    if (this.hitStunT > 0) {
      this.hitStunT -= dt;
      wish = new THREE.Vector3();
      wantHover = false;
      wantQB = false;
      wantAB = false;
      if (this.melee.active) {
        this.melee.active = false;
        this.swing = { l: 0, r: 0 };
      }
    }
    if (this.staggerT > 0) {
      this.staggerT -= dt;
      this.kick = null;
      this.vault = null;
      this.plunge = null;
      if (this.grab) this.grabDrop();
      if (this.sxe) this.sxEnd();
      if (this.clash && this.clash.a === this) this.clashEnd(-1);
      if (this.staggerT <= 0) {
        this.acs = 0;
        this.comboHits = 0;
        if (this.pilotEnt()) this.stagGuardT = STAG_GUARD;
        else if (this.isBoss) this.stagGuardT = BOSS_STAG_GUARD; // Boss：失衡後保護（不能一直壓著打）
      }
      wish = new THREE.Vector3();
      wantHover = false;
      wantQB = false;
      wantAB = false;
      if (this.melee.active) {
        this.melee.active = false;
        this.swing = { l: 0, r: 0 };
      }
    }
    // 踢擊（mech-kick.js）：踢擊鍵按下的那一格開始；踢的時候不 QB、不跳
    if (this.kickCd > 0) this.kickCd -= dt;
    if (this.kickQ) {
      this.kickQ = false;
      if (!this.air) this.kickStart(targetEnt);
    }
    if (this.grabLockT > 0) this.grabLockT -= dt;
    if (this.kick || this.plunge || this.grab || this.clash || this.sxe || this.grabLockT > 0) {
      wantQB = false;
      wantAB = false;
      wantHover = false;
      wish = new THREE.Vector3();
    }
    if (this.vault) wantHover = false; // 翻越中（mech-terrain.js）
    // 近戰的取消（docs/melee-combo-design.md 第 1 期）：上挑打中後按跳躍＝往目標追上去（接空中連段）；
    // QB 取消（過了一半）；玩家打中過時記下接回點，RESUME_T 秒內再按近戰從下一招接回
    const jumpEdge = !!wantHover && !this.mJumpPrev;
    this.mJumpPrev = !!wantHover;
    if (this.meleeResume && (this.meleeResume.t -= dt) <= 0) this.meleeResume = null;
    if (this.meleeGrace && (this.meleeGrace.t -= dt) <= 0) this.meleeGrace = null;
    for (const k of ['parryT', 'pqbT', 'pqbCD', 'shieldHitT']) if (this[k] > 0) this[k] -= dt;
    if (this.melee.active) {
      const m = this.melee,
        md = this.weapons[m.slot].def,
        mst = meleeMove(md, m.stage);
      const pilot = this.pilotEnt();
      if (pilot && jumpEdge && mst && mst.launch && m.hitAny && m.t > mst.dur * 0.35) {
        const tg = m.target && !m.target.dead ? m.target : null;
        this.meleeEnd();
        this.tutE('jc', {});
        if (tg) {
          const to = tg.pos.clone().sub(this.pos).setY(0);
          if (to.lengthSq() > 1e-4) to.normalize().multiplyScalar(spd * 1.1);
          this.vel.x = to.x;
          this.vel.z = to.z;
        }
      } else if (wantQB && !(mst && mst.exec) && (!mst || m.t > mst.dur * 0.5)) {
        if (pilot && m.hitAny && (m.qbN || 0) < QB_RESUME_MAX)
          this.meleeResume = {
            slot: m.slot,
            next: meleeNext(md, m.stage, ''),
            t: RESUME_T,
            n: (m.qbN || 0) + 1,
            target: m.target,
          };
        this.tutE('qbc', { resume: !!this.meleeResume });
        this.meleeEnd();
      } else {
        if (wantQB && pilot) this.tutE('qbEarly', {});
        wish = new THREE.Vector3();
        wantHover = false;
        wantAB = false;
      }
    } else {
      if (this.acsDecayDelay > 0) this.acsDecayDelay -= dt;
      else
        this.acs = Math.max(
          0,
          this.acs - this.acsMax * 0.45 * (1 + this.pmv('acsDec')) * (this.corrodeT > 0 ? 0.3 : 1) * dt, // 腐蝕區裡回復得慢
        );
      if (this.corrodeT > 0) this.corrodeT -= dt;
      if (this.markT > 0) this.markT -= dt;
    }
    if (this.iFrames > 0) this.iFrames -= dt;
    if (this.pm) this.lgTick(dt); // 傳說模組（mech-legend.js）
    if (this.gx) this.gearTick(dt); // 零件品級的詞條（mech-gear.js）
    if (this.lastStandT > 0) this.lastStandT -= dt;
    if (this.enDelay > 0) this.enDelay -= dt;
    else
      this.en = Math.min(
        this.enMax,
        this.en +
          P.generator.recharge *
            dt *
            (this.grounded ? 1.6 + this.pmv('gnd') : 1) *
            this.gearRchK() *
            (this.pm ? this.lgRchK() : 1) * // 零件品級、電漿灼燒（mech-gear.js）、極致技能「超頻」
            pk(this, 'pEn'),
      );
    // 被抓住（mech-grab.js）：位置由抓的一方決定
    if (this.grabbedBy && this.heldTick()) return this.poseTail(dt);
    // 空域的飛行（entities/mech-air.js）：推力、轉向、機動，姿勢與動作照下面的 poseTail
    if (this.air) {
      this.airMove(dt, wish, wantHover, wantQB, wantAB, targetEnt);
      return this.poseTail(dt);
    }
    // quick boost
    // 被鉤住、黏住、纏住時沒有方向也能 QB（原地甩動掙脫）；緩速時 QB 耗能增加
    const qbAny = wish.lengthSq() > 0.1 || (this.sts && this.stsQbEscape());
    if (wantQB && (g.camp || g.campC) && this.pilotEnt() && g.campRule('noQB')) wantQB = false; // 委託板的「推進器故障」
    if (
      wantQB &&
      this.qbT <= 0 &&
      !(this.qbCdT > 0) &&
      qbAny &&
      this.useEn(
        P.booster.qbCost *
          (this.sts ? this.stsQbK() : 1) *
          (this.pm ? this.lgQbK() : 1) *
          (this.gx ? this.gearQbK() : 1) *
          pk(this, 'pQbCost'),
      )
    ) {
      this.qbT = 0.16;
      this.qbStartT = this.t; // 完美 QB 的判定（pqbDodge）
      if (g.paceLab && g.paceLab.stats && this.pilotEnt()) g.paceLab.stats.qb++; // 節奏調整室的統計
      if (this.pilotEnt()) this.cueArmSet('q'); // 提示中按 QB＝完美迴避
      this.tutE('qb', {});
      if (wish.lengthSq() > 0.1) this.qbDir.copy(wish).normalize();
      else this.qbDir.set(0, 0, 0);
      if (this.pm) this.lgQbStart(targetEnt); // 傳說模組：繞背、殘影誘餌（mech-legend.js）
      if (this.sts) this.statusQB(); // 掙脫（mech-status.js）
      if (this.pilotEnt()) g.aiNoise(this, NOISE_QB); // 敵人聽得到（game/ai-director.js）
      SFX.qb(this.isPlayer ? null : this.center());
      if (this.isPlayer) g.rumble(0.1, 0.35, 80);
      g.fx.chevrons(this.pos.clone(), this.qbDir.clone().negate(), 0xffffff);
      if (this.grounded) g.fx.dust(this.pos.clone(), (2.2 * this.scale) / g.fx.k, 7);
      this.iFrames = (0.14 + this.pmv('qbIF')) * pk(this, 'pQbIF');
      this.qbIfUntil = this.t + this.iFrames; // Boss 的直接攻擊不吃 QB 的無敵（mech-boss-press.js）
      if (this.dg && this.dg.act) this.dgQbStart(); // 閃避的 QB：長一點、無敵也長一點（mech-dodge.js）
      this.qbCdT = PACE.on && this.pilotEnt() ? pv('pQbCd') + 0.16 : 0; // 節奏調整室的 QB 冷卻
      if (this.pmv('qbRam') > 0) {
        this.ramT = 0.35;
        this.ramHit = new Set();
      }
    }
    // 翻越（mech-terrain.js）：QB／突擊推進中朝中等高度的障礙，單手一撐翻過去（一次 QB 只翻一次）
    if ((this.qbT > 0 || this.abT > 0) && this.grounded && !this.vault && (this.pilotEnt() || this.faOn)) {
      const key = this.qbT > 0 ? this.qbStartT : 'ab';
      if ((this.vtKey !== key || this.t - (this.vtEndT ?? -9) > 0.6) && this.vaultTry()) this.vtKey = key;
    }
    // 戰術模組「衝撞推進」：QB 撞上敵人（房主／單機）
    if (this.ramT > 0) {
      this.ramT -= dt;
      if (!(g.net && g.net.role === 'client')) {
        const k = this.pmv('qbRam');
        for (const h of g.hostilesOfEnt(this)) {
          if (
            h.dead ||
            this.ramHit.has(h) ||
            Math.hypot(h.pos.x - this.pos.x, h.pos.z - this.pos.z) >
              this.radius + (h.radius || 1.5 * this.dk) + 1.2 * this.dk ||
            Math.abs(h.pos.y - this.pos.y) > 4 * this.dk
          )
            continue;
          this.ramHit.add(h);
          const dir = h.pos.clone().sub(this.pos).setY(0).normalize();
          h.takeDamage(600 * k, 1100 * k, this, h.center(), dir);
          g.fx.meleeHit(h.center(), 0xffd090);
          this.hitStopLocal(0.06, h);
        }
      }
    }
    // assault boost
    if (wantAB && targetEnt && this.en > 5) {
      if (this.abT <= 0) SFX.ab(this.isPlayer ? null : this.center());
      this.abT = 0.1;
      this.en -= P.booster.qbCost * 1.4 * dt;
      this.enDelay = 0.3;
    }
    let target = new THREE.Vector3();
    if (this.qbCdT > 0) this.qbCdT -= dt;
    if (this.qbT > 0) {
      this.qbT -= dt;
      target
        .copy(this.qbDir)
        .multiplyScalar(
          (P.booster.qb * this.dk * (this.gx ? this.gearQbSpdK() : 1) * pk(this, 'pQbSpd', 'eMove')) / DS,
        );
      if (this.lgArc) this.lgArcSteer(target, dt); // 傳說模組「繞背」：沿弧線繞到目標側後方
      this.boost = true;
    } else if (this.abT > 0 && targetEnt) {
      this.abT -= dt;
      const d = targetEnt.pos.clone().sub(this.pos);
      d.y = 0;
      if (d.length() > 6 * this.dk) {
        target.copy(d.normalize()).multiplyScalar(spd * 2.2 * pk(this, 'pAb'));
      }
      this.boost = true;
    } else {
      // 起跳後一小段時間與上升中維持地面的速度與轉向（跳躍要輕快）；下落與懸浮 0.95
      target.copy(wish).multiplyScalar(spd * (this.grounded || this.jumpT > 0 || this.vel.y > 0 ? 1 : 0.95));
      this.boost = false;
    }
    if (this.kick) this.kickTick(dt, target); // 踢擊：往前衝、判定（mech-kick.js）
    if (this.grab) this.grabTick(dt, target); // 抓取與投擲（mech-grab.js）
    if (this.clash) this.clashTick(dt, target); // 拼刀僵持（mech-clash.js）
    if (this.sxe) this.sxTick(dt, target); // 情境處決
    // 翻越、落下攻擊、下坡滑降（mech-terrain.js）
    if (this.vault) this.vaultTick(dt, target);
    if (this.plunge) this.plungeTick(dt, target);
    // 動作片段的根節點位移（受身之後撐起…，mech-flair.js 的 rootMoStart）：這段期間照片段的路線移動
    this.wishIn = wish.lengthSq() > 0.04;
    const rootMo = !!(this.rmo && this.rootMoTick(dt, target));
    const slideS =
      this.pilotEnt() && !(this.qbT > 0) && !(this.abT > 0) && !this.vault ? this.slideCheck(wish) : null;
    if (slideS) this.slideTick(slideS, target);
    else this.slide = false;
    // 電磁牽引：往牽引源拉（48 m/s；自己往反方向移動或 QB 可以抵銷）
    if (this.pullT > 0) {
      this.pullT -= dt;
      const src = this.pullSrc;
      if (src && !src.dead) {
        const to = src.pos.clone().sub(this.pos).setY(0);
        if (to.length() > 6 * this.dk) target.addScaledVector(to.normalize(), 16 * this.dk);
      }
    }
    // 狀態效果：鉤住時往鉤點拉、不能跳躍時空中往下拉
    if (this.sts) this.statusPull(target, dt);
    // 閘門砲台的開閘水流（game/support.js）：貼地時往下游推（48 m/s；客機的自身預測也一樣算）
    if (
      g.flows &&
      g.flows.length &&
      !this.flying &&
      !this.noPush &&
      this.pos.y - w.terrainHeight(this.pos.x, this.pos.z) < 3 * this.dk
    ) {
      const f = g.flowAt(this);
      if (f) {
        target.x += f.dx * 16 * this.dk;
        target.z += f.dz * 16 * this.dk;
      }
    }
    if (g.zones && g.zones.length) g.zonePull(this, target); // 吸引區域（game/hazards2.js）
    if (g.devs && g.devs.length) g.devPush(this, target); // 地圖裝置的水流、減壓（game/devices-traps.js）
    let acc =
      this.qbT > 0
        ? 60
        : this.kick
          ? 40
          : this.vault || this.plunge || rootMo
            ? 30
            : slideS
              ? 6
              : this.grounded || this.jumpT > 0 || this.vel.y > 0
                ? 18
                : 13;
    if (this.wkT > 0) {
      this.wkT -= dt; // 蹬牆跳之後：保留蹬出去的速度（mech-terrain.js）
      if (!this.grounded) acc = Math.min(acc, 2.5);
    }
    if (this.thrown) acc = Math.min(acc, 0.5); // 被丟出去（mech-grab.js）
    if (this.kbT > 0) acc = Math.min(acc, 2.5); // 被踢飛：往後滑（撞牆的判定在碰撞之後，mech-kick.js）
    // 被甩出去（螳螂的捕捉，mech-status.js 的 statusDrop）：落地前空中控制很弱，照甩出去的速度飛
    if (this.flungT > 0) {
      this.flungT -= dt;
      if (this.grounded && this.flungT < FLUNG_T - 0.15) this.flungT = 0;
      else acc = Math.min(acc, 1.2);
    }
    if (g.bfs && g.bfs.length) acc = g.bfMove(this, target, acc); // Boss 改版的場地：流沙、冰面、坑洞（game/boss-field.js）
    if (!this.melee.active) {
      this.vel.x = lerp(this.vel.x, target.x, Math.min(1, acc * dt));
      this.vel.z = lerp(this.vel.z, target.z, Math.min(1, acc * dt));
    } else this.updateMelee(dt);
    // vertical（高度上限與飛行高度：虛空上方以平台高度為準）
    const ground = w.groundRef(this.pos.x, this.pos.z, this.pos.y);
    let altCap = false;
    {
      const MAXALT = 22 * this.dk;
      const alt = this.pos.y - ground;
      if (!this.flying && alt > MAXALT) {
        if (this.vel.y > 0) this.vel.y = Math.min(this.vel.y, 0);
        altCap = true;
        if (this.isPlayer && !this.altWarnT) {
          this.altWarnT = 1.5;
          g.flashAlert('已達飛行高度上限');
        }
      }
      if (this.altWarnT > 0) this.altWarnT -= dt;
    }
    if (this.flying) {
      // 上下晃動：貼著水面的（電鰻、漂流水雷）只晃一點點，否則會跳出水面（skimH_b2 設 bobK）
      // 空域的飛行敵人（game/air.js 的 airSpawn）：照指定的高度，不看下面的地形
      const ty =
        (this.airAlt !== undefined ? Math.max(this.airAlt, ground + 60) : ground + this.flyHoverH()) +
        Math.sin(this.t * 2) * 0.6 * this.dk * (this.bobK ?? 1);
      this.vel.y = lerp(this.vel.y, (ty - this.pos.y) * 3, 0.2);
      this.grounded = false;
      this.hover = true;
    } else {
      this.jumpMove(dt, wish, wantHover, spd, altCap);
      if (!this.hoverMode) {
        // 跳躍上升中照「先快後慢」的曲線（riseTick），過了最高點一律用 GRAVITY
        if (this.vel.y > 0 && this.riseDur) this.riseTick(dt);
        else this.vel.y -= ((GRAVITY * this.dk) / DS) * dt;
        if (this.vel.y < -36 * this.dk) this.vel.y = -36 * this.dk;
      }
      if (this.plunge) this.plungeVert(); // 落下攻擊：預備後往下衝（mech-terrain.js）
    }
    if (this.pilotEnt()) this.oobPush(w, dt);
    if (this.sts && this.sts.carry) this.statusCarry(dt); // 被猛禽抓著（mech-status.js）：跟著爪子
    // integrate
    const px0 = this.pos.x,
      pz0 = this.pos.z,
      py0 = this.pos.y;
    // 站在地形上（街區邊緣的斜坡也算）：可以照舊沿著地形走上去；站在下層平台上或在空中時，街區的側面才是牆
    const onTerr =
      w.voidY !== undefined && this.grounded && this.pos.y - w.terrainHeight(px0, pz0) < 0.3 * this.dk;
    this.pos.x += this.vel.x * dt;
    this.pos.z += this.vel.z * dt;
    this.pos.y += this.vel.y * dt;
    {
      const ce = w.ceiling(this.pos.x, this.pos.z, this.pos.y, this.model.height);
      if (ce < 1e8) {
        this.pos.y = Math.min(this.pos.y, ce - this.model.height - 0.05 * this.dk);
        if (this.vel.y > 0) this.vel.y = 0;
      }
    }
    // 往下掉得快時一格會掉超過 STEP_H：以這一格開始的高度找落腳的面，才不會穿過薄的平台（洋上都市的下層平台，2026-11-18）
    const g2 = w.groundAt(this.pos.x, this.pos.z, this.vel.y < 0 ? Math.max(this.pos.y, py0) : this.pos.y);
    if (this.pos.y <= g2) {
      if (!this.grounded && this.vel.y < -6 * this.dk)
        ((this.landT = 0),
          (this.landV = -this.vel.y / this.dk),
          this.pm && this.lgLand(this.landV),
          this.gx && this.gearEv('land', { v: this.landV })); // landV：動作用（舊尺度的 m/s）；傳說模組「落雷踐踏」；零件品級（mech-gear-fx.js）
      if (!this.grounded && this.vel.y < -12 * this.dk) {
        g.fx.dust(this.pos.clone().setY(g2 + 0.05), (2.6 * this.scale) / g.fx.k, 9);
        SFX.land(this.isPlayer ? null : this.center(), clamp((-this.vel.y / this.dk - 12) / 18, 0, 1));
        if (this.isPlayer) {
          g.camShake = Math.max(g.camShake, 0.06);
          g.rumble(0.35, 0.2, 110);
        }
      }
      this.pos.y = g2;
      this.vel.y = Math.max(0, this.vel.y);
      this.grounded = true;
    } else if (this.pos.y > g2 + 0.15 * this.dk) this.grounded = false;
    // 下坡滑降：離坡面不遠時貼著坡面（不會一路彈起來）
    if (slideS && !this.grounded && this.vel.y <= 0 && this.pos.y - g2 < 2.4 * this.dk) {
      this.pos.y = g2;
      this.vel.y = 0;
      this.grounded = true;
    }
    if (this.plunge && this.grounded && this.plunge.t > 0.05) this.plungeLand(); // 落下攻擊落地（mech-terrain.js）
    if (this.pilotEnt()) this.rbTick(dt); // 邊閃邊打：落地、最高點、繞射（mech-ranged.js）
    const [nx, nz] = w.collide(this.pos.x, this.pos.z, this.pos.y, this.radius * 0.8, this.pilotEnt());
    this.aiState.stuck =
      Math.abs(nx - this.pos.x) + Math.abs(nz - this.pos.z) > 0.05 * this.dk ? this.aiState.stuck + dt : 0;
    if (this.kbT > 0) this.kbWallCheck(dt, Math.hypot(nx - this.pos.x, nz - this.pos.z)); // 被踢飛撞到牆（mech-kick.js）
    if (this.thrown) this.thrownTick(dt); // 被丟出去：撞到別的敵人、落地（mech-grab.js）
    this.pos.x = nx;
    this.pos.z = nz;
    // slope climb: if terrain rises steeply push up
    let tg = w.terrainHeight(this.pos.x, this.pos.z);
    // 虛空地圖：在街區下方（下層平台、往下掉）時街區的側面是牆，不直接彈上去（2026-11-07）
    if (w.voidY !== undefined && !onTerr && tg - this.pos.y > 2 * this.dk && !this.flying) {
      this.pos.x = px0;
      this.pos.z = pz0;
      this.vel.x = this.vel.z = 0;
      tg = w.terrainHeight(px0, pz0);
    }
    if (this.pos.y < tg) {
      this.pos.y = tg;
    }
    if (w.voidY !== undefined) this.voidCheck(w, px0, pz0);
    this.poseTail(dt);
  }
  // 移動之後：機體的傾斜、朝向、動作（animateMech）、IK、推進器與特效（地面的 move 與空域的 airMove 共用）
  poseTail(dt) {
    const g = this.game;
    // ---- 機體動態：依加速度前傾／後仰／側傾（機體座標系） ----
    if (!this.prevVel) this.prevVel = this.vel.clone();
    // 暫存向量共用（每台機甲每格都跑，docs/perf-campaign-plan.md 第 3 期）
    const accW = _ptA
      .copy(this.vel)
      .sub(this.prevVel)
      .multiplyScalar(1 / Math.max(dt, 1e-3));
    this.prevVel.copy(this.vel);
    if (!this.accS) this.accS = new THREE.Vector3();
    this.accS.lerp(accW, Math.min(1, dt * 6));
    {
      const fwd = _ptF.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)),
        right = _ptR.set(fwd.z, 0, -fwd.x);
      const af = this.accS.dot(fwd),
        ar = this.accS.dot(right);
      const vf = this.vel.dot(fwd);
      this.leanX =
        this.model.cls === 'vehicle'
          ? clamp((af * 0.012) / this.dk, -0.25, 0.25) // 坦克只看加減速（等速時不傾斜）
          : clamp((af * 0.012 + vf * 0.004) / this.dk, -0.35, 0.35) + (this.qbT > 0 ? 0.18 : 0); // 加速前傾、減速後仰、QB 更前傾
      this.leanZ = clamp((-ar * 0.01) / this.dk, -0.28, 0.28); // 側向加速 → 向內側傾
      if (this.flying) {
        this.leanX *= 0.6;
      }
    }
    // yaw（空域的飛行：機首方向由 airMove 決定）
    this.moving = Math.hypot(this.vel.x, this.vel.z) > 1.5 * this.dk;
    if (this.air) this.faceAimNow = true;
    else {
      const firing = this.recoil.l + this.recoil.r > 0.05 || this.melee.active;
      const faceAim = this.lock || firing || !this.moving || this.ai || this.fpFace; // 人形：有目標時整台機體面向目標，側移用側步
      this.faceAimNow = !!faceAim; // 手臂瞄準（armAimPoint）：自由移動時照機體正面持槍
      const targetYaw = this.kick
        ? this.kick.yaw
        : faceAim
          ? this.aimYaw
          : Math.atan2(-this.vel.x, -this.vel.z);
      this.yaw = angLerp(
        this.yaw,
        targetYaw,
        Math.min(1, dt * (this.kick ? 20 : this.yawRate || (faceAim ? 10 : 14))),
      );
    }
    this.dmgRestore(); // 受損姿勢（mech-damage.js）：在 IK 還原之前扣掉
    ikRestore(this.model); // IK 改過的關節回到動作層的結果（animateMech 從那裡平滑）
    hrBodyRestore(this.model); // 載具與飛行的受擊偏移（hit-react-pose.js）在前傾的 lerp 之前扣掉
    if (this.evOff) this.evBodyRestore(); // 閃避的整台轉動（mech-dodge.js）
    this.mesh.position.copy(this.pos);
    if (this.air) this.airOrient(dt);
    else {
      this.mesh.rotation.order = 'YXZ';
      this.mesh.rotation.y = this.yaw;
      if (this.staggerT <= 0 && !this.downed) {
        this.mesh.rotation.x = lerp(this.mesh.rotation.x, this.leanTilt(), Math.min(1, dt * 8));
        this.mesh.rotation.z = lerp(this.mesh.rotation.z, this.leanZ || 0, Math.min(1, dt * 8));
      }
    }
    if (this.evK || this.dgShield) this.evBody(dt); // 閃避：甩尾、傾斜、橫滾、殘影、防禦的護盾（mech-dodge.js）
    {
      // 人形：上半身與下半身同向；只有載具砲塔（vehicle）獨立旋轉
      if (this.model.vehicle) {
        const rel =
          ((((this.aimYaw - this.yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
        this.torsoYawS = angLerp(
          this.torsoYawS === undefined ? rel : this.torsoYawS,
          rel,
          Math.min(1, dt * this.turnRate * pk(this, '', 'eReact')),
        );
        this.model.torso.rotation.y = this.torsoYawS;
      } else this.model.torso.rotation.y = this.model.torsoTwist || 0;
    }
    // stagger tilt
    this.model.torso.rotation.z = lerp(
      this.model.torso.rotation.z,
      this.staggerT > 0 ? Math.sin(this.t * 30) * 0.08 : 0,
      0.3,
    );
    // 飛行載具移動時微微前傾；坦克的砲塔不另外傾斜（車身已隨加減速俯仰）；人形機甲的上身俯仰由 animateMech 處理
    if (this.model.vehicle && this.model.cls !== 'vehicle')
      this.model.torso.rotation.x = lerp(
        this.model.torso.rotation.x,
        this.qbT > 0 ? -0.3 : this.moving ? -0.14 : 0,
        0.25,
      );
    this.recoil.l = Math.max(0, this.recoil.l - dt * 8);
    this.recoil.r = Math.max(0, this.recoil.r - dt * 8);
    this.recoil.bl = Math.max(0, (this.recoil.bl || 0) - dt * 8);
    this.recoil.br = Math.max(0, (this.recoil.br || 0) - dt * 8);
    {
      const fwd = _ptF.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)),
        right = _ptR.set(fwd.z, 0, -fwd.x);
      const spd = Math.max(1, this.stats.speed);
      const strafe = clamp(this.vel.dot(right) / spd, -1, 1);
      const turn = clamp(
        (((this.yaw - (this.prevYaw === undefined ? this.yaw : this.prevYaw) + Math.PI) % (Math.PI * 2)) -
          Math.PI) /
          Math.max(dt, 1e-3) /
          6,
        -1,
        1,
      );
      this.prevYaw = this.yaw;
      this.turnS = lerp(this.turnS || 0, turn, Math.min(1, dt * 8));
      this.landT = this.landT === undefined ? 9 : this.landT + dt;
      const fwdV = clamp(this.vel.dot(fwd) / spd, -1, 1);
      this.ikGait(dt);
      const adt = this.animLod(dt); // 動作的距離分級：這一格不更新＝0（Game.lodTick 的 lodAnim）
      if (adt)
        animateMech(this.model, adt, {
          moving: this.moving,
          grounded: this.grounded,
          hover: this.hover,
          boost: this.boost,
          qb: this.qbT > 0,
          aimPitch: this.aimPitch,
          t: this.t,
          recoil: this.recoil,
          swing: this.swing,
          knock: this.staggerT > 0 || this.downed ? 1 : 0,
          knockSide: this.knockSide || 1,
          strafe,
          fwd: fwdV,
          gait: this.gaitPh,
          amp: this.gaitAmp,
          melee: this.melee.active
            ? (() => {
                const d = this.weapons[this.melee.slot].def,
                  st2 = meleeMove(d, this.melee.stage);
                return {
                  kind: st2.spin ? 'spin' : st2.thrust ? 'thrust' : st2.slam ? 'slam' : 'slash',
                  ph: clamp(this.melee.t / st2.dur, 0, 1),
                  mirror: !!st2.mirror,
                  side: this.melee.slot === 'rarm' ? 1 : -1,
                  clip: MeleeAnim.clipFor(d, this.melee.stage),
                };
              })()
            : null,
          turn: this.turnS,
          landT: this.landT,
          aimRel:
            ((((this.aimYaw - this.yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI,
          leanZ: this.leanZ || 0,
          leanX: this.leanX || 0,
          ...this.animExtra(),
        });
      if (adt && !this.model.vehicle) applyIK(this.model, this.ikCtx(adt));
      if (adt) this.trailsTick(adt);
    }
    // ---- 推進器光暈與噴焰粒子、姿勢控制的噴口 ----
    {
      this.thrusterFx(dt, this.isPlayer ? 0x9fe8ff : 0xffb070, this.isPlayer ? 0x8fe8ff : 0xffb060, true);
      // 側移、急減速、轉向的肩／腰／胸前噴口：mvJets（entities/mech-vfx.js，thrusterFx 呼叫；客機也看得到）
      // 地面高速推進的塵土尾跡
      if (
        this.grounded &&
        (this.boost || Math.hypot(this.vel.x, this.vel.z) > this.stats.speed * 0.8) &&
        Math.random() < dt * 18
      )
        g.fx.smoke(
          this.pos
            .clone()
            .add(new THREE.Vector3(rnd(-0.6, 0.6), 0.2, rnd(-0.6, 0.6)).multiplyScalar(this.scale)),
          0.9 * this.scale,
          0x9a9ea6,
          0.7,
          1.2,
        );
    }
    // 低 AP 的冒煙與失衡的火花改由 mvfxTick（entities/mech-vfx.js）：各端自己產生、不轉送
    this.specialFx(dt);
    this.hrFoeApply(); // 專屬敵人受擊的零件動作（mech-hit-react.js）：在模型自己的動作之後
    this.dmgApply(dt); // 受損姿勢（mech-damage.js）
    if (this.sts || this.stsV) this.statusFx(dt);
  }
  // 跳躍與懸浮（同一個鍵分段）：地面按下＝跳躍；空中按下＝空中跳（還有次數時，向上的 QB，高度依次遞減）；
  // 按住到最高點接懸浮（定高）；懸浮中放開後馬上再按住＝爬升（耗能加倍）。沒有空中跳時空中按住直接懸浮。
  // 戰車能跳不能懸浮。
  // want：按住（AI 傳 2 表示要爬升）。jumpExt（房主處理客機輸入）時按下由 jumpPressQ 給，不從按住推算
  // 上升的曲線（data/parts.js 的 RISE_P）：v(t)＝v0·(1 −(t/T)^p)，前段幾乎全速、接近最高點才急停
  riseStart(v0, T) {
    v0 *= pk(this, 'pJump'); // 節奏調整室的跳躍力
    this.vel.y = v0;
    this.riseV0 = v0;
    this.riseDur = T;
    this.riseT = 0;
  }
  riseTick(dt) {
    const T = this.riseDur,
      t0 = this.riseT,
      t1 = t0 + dt;
    this.riseT = t1;
    const f = (t) => this.riseV0 * (1 - Math.pow(Math.min(t, T) / T, RISE_P));
    // 這一格的減速＝曲線的差；到頂之後（t ≥ T）還有往上的速度（外力）時照 GRAVITY 減
    if (t0 < T) this.vel.y -= f(t0) - f(t1) + (t1 > T ? ((GRAVITY * this.dk) / DS) * (t1 - T) : 0);
    else this.vel.y -= ((GRAVITY * this.dk) / DS) * dt;
  }
  // 到頂還要幾秒（遠程射擊的最高點加成，mech-ranged.js）
  riseLeft() {
    if (this.vel.y <= 0) return 0;
    if (this.riseDur) return Math.max(0, this.riseDur - (this.riseT || 0));
    return this.vel.y / ((GRAVITY * this.dk) / DS);
  }
  jumpMove(dt, wish, want, spd, altCap) {
    const g = this.game,
      P = this.stats.parts,
      J = jumpSpec(P.legs);
    const held = !!want;
    let press = this.jumpExt ? !!this.jumpPressQ : held && !this.jumpPrev;
    this.jumpPressQ = false;
    this.jumpPrev = held;
    if (this.jumpT > 0) this.jumpT -= dt;
    if (this.hoverEndT > 0) this.hoverEndT -= dt;
    if (!held) this.jumpHold = false;
    if (this.grounded || this.vel.y <= 0) this.riseDur = 0;
    if (this.grounded) {
      this.airJumps = J.air;
      this.hoverMode = 0;
      this.wkN = 0; // 連續蹬牆的次數（mech-terrain.js）
    }
    // 傳說模組「蹬牆」：空中碰到牆或大型物件時按跳躍＝蹬牆跳，空中跳次數回滿（mech-legend.js）
    if (press && !this.grounded && this.pm && this.lgWallKick(J)) {
      this.hoverMode = 0;
      this.hoverEndT = 0;
    } else if (
      press &&
      !this.grounded &&
      !this.hoverMode &&
      !(this.hoverEndT > 0) &&
      !this.plunge &&
      this.pilotEnt() &&
      this.wallKickTry(J)
    )
      press = false; // 蹬牆跳（mech-terrain.js）：空中貼著牆按跳躍，不用掉空中跳
    else if (this.aiWkQ && !this.grounded && !this.plunge) this.wallKickTry(J); // 敵人的蹬牆跳（mech-flair-ai.js）
    this.aiWkQ = false;
    if (press) {
      if (this.grounded) {
        const k = this.en >= JUMP_EN ? 1 : 0.7; // 能量不足時跳得比較低
        this.en = Math.max(0, this.en - JUMP_EN);
        this.enDelay = Math.max(this.enDelay, 0.25);
        this.riseStart(J.v * k, J.T);
        this.grounded = false;
        this.jumpT = 0.6;
        this.jumpHold = true;
        // 按著方向起跳：水平速度至少到地面速度的 1.1 倍（從站著起跳也有往前蹬出去的感覺）
        if (wish.lengthSq() > 0.1 && Math.hypot(this.vel.x, this.vel.z) < spd * 1.1) {
          const h = wish
            .clone()
            .setY(0)
            .normalize()
            .multiplyScalar(spd * 1.1);
          this.vel.x = h.x;
          this.vel.z = h.z;
        }
        g.fx.dust(this.pos.clone(), (2.4 * this.scale) / g.fx.k, 8);
        // 起跳的回饋：往下的箭頭、震動（推進器的噴發在 thrusterFx，各端自己產生）
        g.fx.chevrons(this.pos.clone(), new THREE.Vector3(0, -1, 0), 0xffffff);
        SFX.jump(this.isPlayer ? null : this.center());
        if (this.isPlayer) g.rumble(0.12, 0.3, 70);
      } else if (J.canHover && (this.hoverMode || this.hoverEndT > 0)) {
        this.hoverMode = 2;
      } else if (this.airJumps > 0 && this.en >= P.booster.qbCost * 0.7 * (this.gx ? this.gearAirJK() : 1)) {
        this.en -= P.booster.qbCost * 0.7 * (this.gx ? this.gearAirJK() : 1);
        this.enDelay = P.generator.delay;
        const f = AIR_DECAY[Math.min(J.air - this.airJumps, AIR_DECAY.length - 1)];
        this.airJumps--;
        if (this.gx) this.gearEv('airj', {}); // 彈跳（mech-gear-fx.js）
        const R = airRise(J, f);
        if (this.vel.y < R.v) this.riseStart(R.v, R.T);
        if (wish.lengthSq() > 0.1) {
          const h = wish
            .clone()
            .setY(0)
            .normalize()
            .multiplyScalar(spd * 1.35);
          this.vel.x = h.x;
          this.vel.z = h.z;
        }
        this.iFrames = Math.max(this.iFrames, 0.1);
        this.jumpT = 0.45;
        this.jumpHold = true;
        this.hoverMode = 0;
        g.fx.chevrons(this.pos.clone(), new THREE.Vector3(0, -1, 0), 0xffffff);
        SFX.qb(this.isPlayer ? null : this.center());
        if (this.isPlayer) g.rumble(0.1, 0.3, 70);
      } else if (held && J.canHover) this.hoverMode = 1;
    }
    if (this.hoverMode && !held) {
      this.hoverMode = 0;
      this.hoverEndT = 0.25;
    }
    if (!this.hoverMode && held && this.jumpHold && !this.grounded && this.vel.y <= 0) this.hoverMode = 1;
    if (want === 2 && !this.grounded) this.hoverMode = 2;
    if (!J.canHover) this.hoverMode = 0;
    if (this.hoverMode === 2 && (altCap || this.en <= 2)) this.hoverMode = 1;
    if (this.hoverMode === 1 && this.en <= 2 && !J.freeHover) this.hoverMode = 0;
    if (this.hoverMode) {
      this.riseDur = 0;
      const climb = this.hoverMode === 2;
      // 爬升 45 m/s、約 0.08 秒到速（2026-11-06：以前 21 m/s、約 0.2 秒）
      this.vel.y = lerp(this.vel.y, (climb ? 15 : -0.5) * this.dk, Math.min(1, dt * (climb ? 12 : 6)));
      this.en = Math.max(0, this.en - (climb ? J.climb : J.hover) * (1 - this.pmv('hover')) * dt);
      this.enDelay = 0.5;
    }
    this.hover = this.hoverMode > 0;
  }
  // 推進器：噴口光暈（加色球體，隨推力縮放）＋噴焰。機甲的噴焰是粒子特效（沿噴口連接點的 −Y 噴出），
  // 載具（直升機、無人機）維持原本的尾焰
  thrusterFx(dt, glareCol, flameCol, jitter) {
    const g = this.game;
    if (!this.glare) this.glare = this.model.nozzles.map(() => g.fx.glareMesh(glareCol, this)); // this：戰爭迷霧裡看不到時不畫
    let thr = this.boost ? 1.0 : this.hover ? 0.7 : !this.grounded ? 0.45 : this.moving ? 0.28 : 0.06;
    // 依動態變強變弱：往前加速時加大、減速時收小（V.aF＝上一格 mvJets 算的往前加速度，滿格＝1）
    const V = this.mv;
    if (V && V.aF !== undefined && !this.model.vehicle)
      thr = clamp(thr + Math.max(0, V.aF) * 0.6 - Math.max(0, -V.aF) * 0.5 * thr, 0.04, 1);
    this.thrS = lerp(this.thrS || 0, thr, Math.min(1, dt * 10));
    const wp = new THREE.Vector3(),
      dir = new THREE.Vector3();
    const veh = this.model.vehicle;
    this.model.nozzles.forEach((n, i) => {
      nozzleWorld(n, wp, dir);
      if (veh) dir.set(0, -1, 0);
      const m = this.glare[i];
      m.position.copy(wp).addScaledVector(dir, 0.35 * this.scale);
      const ck = this.cine ? 0.45 : 1; // 過場動畫的近拍：推進器的光暈小一點（game/cine.js）
      // 機戰傭兵 6 風（docs/vfx-design.md 第 6 期）：光暈只是噴口的小亮點，噴流交給 fx/jet.js 的戰鬥機式噴流
      // （以前推力大時半徑到 1.55 倍、像一團白球）
      m.scale.setScalar(
        (0.03 + this.thrS * 0.04) * this.scale * ck * (jitter ? 0.9 + Math.random() * 0.2 : 1),
      );
      m.material.opacity = (0.3 + this.thrS * 0.3) * (this.cine ? 0.75 : 1);
    });
    if (!veh) {
      // QB 的一次噴發（boost 由假變真；客機看別人的機體用快照的 boost，所以各端自己產生、不轉送）
      if (this.boost && !this.thrB) g.fx.thruster.burst(this.model, flameCol, this.scale, this.vel);
      this.thrB = this.boost;
      // 起跳與空中跳的一次噴發（離地且往上衝、或往上的速度突然增加；客機看別人也一樣，各端自己產生）
      const vy0 = this.thrVy === undefined ? this.vel.y : this.thrVy;
      if (
        !this.grounded &&
        this.vel.y > 4 * this.dk &&
        (this.thrGr || this.vel.y - vy0 > 8 * this.dk) &&
        !this.air
      )
        g.fx.thruster.burst(this.model, flameCol, this.scale, this.vel);
      this.thrGr = this.grounded;
      this.thrVy = this.vel.y;
      this.model.nzFresh = true; // 噴口的世界矩陣剛算過（fx/thruster.js 的 nozzleWorld 不用再往上更新）
      g.fx.thruster.stream(this.model, this.thrS, flameCol, this.scale, dt, this.vel);
      this.model.nzFresh = false;
      this.mvfxTick(dt, flameCol); // 機甲特效（entities/mech-vfx.js）
      return;
    }
    if (
      (this.boost || this.hover || (!this.grounded && this.moving)) &&
      Math.random() < dt * (this.boost ? 50 : 22)
    )
      for (const n of this.model.nozzles) {
        n.getWorldPosition(wp);
        g.fx.boostFlame(
          wp,
          new THREE.Vector3(this.vel.x, this.vel.y, this.vel.z)
            .multiplyScalar(-0.03)
            .add(new THREE.Vector3(0, -0.6, 0))
            .normalize(),
          flameCol,
        );
      }
    // 直升機、無人機貼近地面時：旋翼的下洗氣流捲起沙塵（只有外觀，各端自己產生）
    if (this.flying && Math.random() < dt * 9) {
      const gy = g.waterSurf(
        this.pos.x,
        this.pos.z,
        this.game.world.groundAt(this.pos.x, this.pos.z, this.pos.y),
      );
      const h = this.pos.y - gy;
      if (h < 9 * this.dk && h > -0.5)
        g.fx.downwash(this.pos.x, gy, this.pos.z, this.scale, 1 - h / (9 * this.dk));
    }
  }
  setAim(targetPos) {
    const c = this.center();
    const dx = targetPos.x - c.x,
      dz = targetPos.z - c.z,
      dy = targetPos.y - c.y;
    this.aimYaw = Math.atan2(-dx, -dz);
    this.aimPitch = Math.atan2(dy, Math.hypot(dx, dz));
    this.aimDist = Math.hypot(dx, dy, dz);
  }
  // ---------- IK（render/mech-ik.js）----------
  // 瞄準點：機體中心沿 aimYaw／aimPitch 的方向；距離用 setAim 記下的（客機上其他機甲沒有，改用鎖定目標或 40 m）
  aimPoint() {
    const c = this.center();
    const lk = this.lock && !this.lock.dead ? this.lock : null;
    const d = this.aimDist || (lk ? Math.max(5, lk.center().distanceTo(c)) : 40);
    const cp = Math.cos(this.aimPitch);
    return c.add(
      new THREE.Vector3(
        -Math.sin(this.aimYaw) * cp,
        Math.sin(this.aimPitch),
        -Math.cos(this.aimYaw) * cp,
      ).multiplyScalar(d),
    );
  }
  // 步伐相位：開「步伐依移動距離」時依實際速度推進（一個循環的距離依腳長與擺幅），否則固定步頻 11 rad/s。
  // 速度太快、步頻到上限時（必然滑步）不做腳步鎖定
  ikGait(dt) {
    let rate = 11;
    this.gaitLockOK = false;
    this.gaitAmp = undefined;
    if (ikOn('stride') && this.grounded && this.moving) {
      // 擺幅依實際速度（10 m/s 擺滿），一個循環的距離＝4 × 腳長 × sin(0.6 × 擺幅)
      const v = Math.hypot(this.vel.x, this.vel.z);
      const fa = clamp(v / (10 * this.scale), 0.35, 1);
      const cyc = Math.max(0.6, 6.5 * Math.sin(0.6 * fa)) * this.scale;
      const r = (Math.PI * 2 * v) / cyc;
      rate = Math.min(20, r);
      this.gaitAmp = fa;
      this.gaitLockOK = r <= 20 && !this.boost && this.qbT <= 0;
    }
    // 滑行（animateMech 的 m.an.glide）：不踏步，相位停住、沒有腳步聲
    if (this.model.an && this.model.an.glide) {
      this.gaitLockOK = false;
      return;
    }
    this.gaitPh = ((this.gaitPh || 0) + rate * dt) % (Math.PI * 200);
    // 腳步聲：每半個步伐（腳落地）一次
    const sk = Math.floor(this.gaitPh / Math.PI);
    if (sk !== this.stepK) {
      this.stepK = sk;
      if (this.grounded && this.moving && this.game && this.game.mechStep) this.game.mechStep(this);
    }
  }
  // 手臂瞄準的點：機體沒有面向準星（自由移動時機體轉向移動方向）時改成機體正面，否則持槍的手會橫過胸前去瞄側面；
  // 偏差 0.35～0.7 rad 之間平滑切換（開火、鎖定時機體轉回準星，手臂也跟著回去）。
  // 本機的機體只在 move 判定不面向準星（faceAimNow）時才這樣（電腦機體轉身時手臂照樣先轉去瞄準）；客機看別人時只看偏差
  armAimPoint(aim) {
    if (this.faceAimNow && !this.remote) return aim;
    const rel =
      ((((this.aimYaw - this.yaw + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;
    const k = clamp((Math.abs(rel) - 0.35) / 0.35, 0, 1);
    if (k <= 0) return aim;
    const c = this.center(),
      d = Math.max(8 * this.dk, aim.distanceTo(c));
    const fwd = c.add(new THREE.Vector3(-Math.sin(this.yaw) * d, 0, -Math.cos(this.yaw) * d));
    return aim.clone().lerp(fwd, k);
  }
  ikCtx(dt) {
    const g = this.game;
    const aim = this.aimPoint();
    const kind = (s) => {
      const w = this.weapons[s];
      if (!w || w.dropped) return 'none';
      const t = w.def.type;
      return t === 'none' || t === 'shield' ? 'none' : t === 'melee' ? 'melee' : 'gun';
    };
    const mt = this.melee.active && this.melee.target && !this.melee.target.dead ? this.melee.target : null;
    return {
      dt,
      world: g.world,
      pos: this.pos,
      scale: this.scale,
      grounded: this.grounded,
      moving: this.moving,
      boost: this.boost || this.qbT > 0,
      knock: this.staggerT > 0 || this.downed || !!(this.sts && this.sts.carry), // 被抓住：IK 不瞄準、不貼地（掙扎的動作）
      melee: this.melee.active,
      meleePt: mt ? mt.center() : null,
      aim,
      armAim: this.armAimPoint(aim),
      headPt: this.cineHead || null, // 過場：頭看的點（和瞄準分開，game/cine.js 的 look／scan）
      guns: { l: kind('larm'), r: kind('rarm') },
      backs: { l: kind('lback') === 'gun', r: kind('rback') === 'gun' },
      recoil: this.recoil,
      gait: this.gaitPh,
      stride: this.gaitAmp !== undefined,
      lockOK: this.gaitLockOK,
      glide: !!(this.model.an && this.model.an.gW > 0.5), // 滑行：兩腳都踩在地面上
      noFeet: !!(this.model.an && this.model.an.roll), // 落地的翻滾：腳不貼地
      near: !g.camera || g.camera.position.distanceToSquared(this.pos) < 160 * 160 * this.dk * this.dk,
      off: !!this.lodIk, // 距離分級（Game.lodTick）：離鏡頭遠或在畫面外時 IK 淡出後略過
    };
  }

  // ---------- 距離分級（Game.lodTick）----------
  // AI 分批時不跑 updateAI 的格子：沿用上次的移動輸入（QB 不重複），移動與動作照常每格
  aiCoast(dt) {
    const c = this.aiLast;
    if (!c) return this.move(dt, new THREE.Vector3(), false, false, false, null);
    const t = c.tgt && !c.tgt.dead ? c.tgt : null;
    this.move(dt, c.wish.clone(), c.hover, false, c.ab && !!t, t);
  }
  // 動作的距離分級（Game.lodTick 設 lodAnim：0＝每格、其他＝更新的間隔秒）：累積到間隔才更新一次，
  // 這一次的時間步最多 1/30 秒（彈簧有子步驟，太大的時間步只是多算；畫面外看不到，慢一點沒關係）
  animLod(dt) {
    const iv = this.lodAnim || 0;
    if (!iv) {
      this.animAcc = 0;
      return dt;
    }
    this.animAcc = (this.animAcc || 0) + dt;
    if (this.animAcc < iv) return 0;
    const a = Math.min(this.animAcc, 1 / 30);
    this.animAcc = 0;
    return a;
  }
  // 能不能分批：一般的敵人與友軍（Boss、部位、目標物、主題專屬敵人、自訂關卡的單位、靶場、離場中、近戰中的照常每格）
  aiBatchable() {
    return !(
      this.isBoss ||
      this.opts.parent ||
      this.opts.partKind ||
      this.themeFoe ||
      this.edu ||
      this.rangeB ||
      this.guardOf ||
      this.decoy ||
      this.departing ||
      this.remote ||
      this.melee.active ||
      this.ai === 'objective' ||
      this.ai === 'convoy'
    );
  }
  // 陰影的距離分級：不記網格參照（模型會換、網格合併會整組換掉）。關掉時把投影中的網格設成不投影並做記號
  // （lodNoShadow），開回來時只還原有記號的。網格合併的 unmerge／remerge（丟武器、碎裂、裝甲板脫落）前先開回來，
  // remerge 後再關，合併出來的新網格才會沿用原本的設定；換了模型（swapModel）就當作重新開始
  setShadowLod(on) {
    if (this.shRoot !== this.mesh) {
      this.shRoot = this.mesh;
      this.shLodOff = false;
    }
    if (on === !this.shLodOff) return;
    if (!on) {
      this.shHook(this.model);
      if (this.model.dmg) this.shHook(this.model.dmg);
      this.mesh.traverse((o) => {
        if (o.castShadow) {
          o.castShadow = false;
          o.lodNoShadow = true;
        }
      });
      this.shLodOff = true;
    } else {
      this.shRestore();
      this.shLodOff = false;
    }
  }
  // 有記號的網格恢復投影（unmerge 拿回來的原本網格也帶著記號）
  shRestore() {
    this.mesh.traverse((o) => {
      if (o.lodNoShadow) {
        o.castShadow = true;
        o.lodNoShadow = false;
      }
    });
  }
  // 包住 rig（或 rig.dmg）的 unmerge／remerge：拆合網格的期間陰影照原本的設定
  shHook(r) {
    if (!r || r.shHooked || (!r.unmerge && !r.remerge)) return;
    r.shHooked = true;
    for (const k of ['unmerge', 'remerge']) {
      const fn = r[k];
      if (!fn) continue;
      r[k] = (...a) => {
        const was = this.shLodOff && this.shRoot === this.mesh;
        if (was) this.setShadowLod(true);
        const ret = fn(...a);
        if (was) {
          this.shRestore();
          if (k === 'remerge') this.setShadowLod(false);
        }
        return ret;
      };
    }
  }

  // ---------- AI ----------
  updateAI(dt) {
    this.wrapSelf(); // 無邊界地圖：先搬到參考點周圍的那一格
    const g = this.game,
      s = this.aiState,
      K = DS; // 距離的倍率（下面的數字照舊尺度）
    if (this.dead) return;
    if (this.rangeB && g.range && g.rangeAI(this, dt)) return; // 靶場的目標：靜止／橫移（game/range.js）
    if (this.tutD && g.tut && g.tutAI(this, dt)) return; // 近戰訓練的假人（game/tutorial.js）
    if (this.isBoss) this.prTick(dt); // 攻勢節奏：壓迫、換位、喘息（mech-boss-rhythm.js）
    dt *= this.bossTempo(); // Boss 與部位：型態越後面、狂暴時節奏越快、攻勢節奏（mech-boss.js）
    if ((this.ai === 'objective' || this.ai === 'convoy') && this.objectiveAI(dt)) return; // 主線的目標物（mech-objective.js）
    if (this.ai === 'colossus' && this.colAI(dt)) return; // 大型兵器的本體（mech-colossus.js）
    // 據點的守衛：還沒出動時守在原地（game/outposts.js）
    if (this.edu && g.lv && g.lvAI(this, dt)) return; // 自訂關卡的單位行為（game/level-play.js）
    if (this.guardOf && g.guardIdle(this)) {
      this.move(dt, new THREE.Vector3(), false, false, false, null);
      return;
    }
    let pl = null;
    const sense = this.senseOn(); // 一般敵人：感知、警戒、仇恨（mech-sense.js）
    if (sense) {
      if (this.senseTick(dt)) return; // 待機、起疑、搜索：自己移動
      pl = this.sn.tgt;
    } else if (
      this.team === 'enemy' &&
      (this.isBoss || this.ai === 'part' || this.ai === 'holo') &&
      this.bossAggroOn()
    ) {
      pl = this.bossTarget(dt); // Boss：玩家優先、友軍約一成（mech-boss-aggro.js）
    } else {
      // pick nearest hostile
      let bd = 1e9;
      for (const h of g.hostilesOfEnt(this)) {
        if (h.dead || h.noLock) continue; // 迷彩中、分離中、在隧道裡的 Boss 不當目標
        const dd = h.pos.distanceToSquared(this.pos);
        if (dd < bd) {
          bd = dd;
          pl = h;
        }
      }
    }
    // 空域：友軍雷達站只有轟炸機去炸，其他的一律追玩家（game/air.js）
    if (g.airMode && pl && pl.ai === 'objective' && this.airRole !== 'bomber' && g.player && !g.player.dead)
      pl = g.player;
    if (this.wing) pl = this.wingTarget(pl); // 僚機：集中攻擊玩家鎖定的目標、跟著我時不追遠的（mech-wing.js）
    this.lockAge(pl); // 導彈的鎖定時間
    if (pl || this.staggerT > 0 || !this.grounded) this.flairAITick(dt, pl); // 敵人的踢擊、抓取、受身、蹬牆（mech-flair-ai.js）
    if (this.flying) this.flyReachTick(dt, pl); // 飛行的敵人：玩家一直打不到就降低、靠近（mech-fly-reach.js）
    // 不經過 move() 的 Boss（鑽地蟲、高速突擊機…）：閃避在這裡算，只有動作、防禦、反制（mech-dodge.js）
    if (this.isBoss && pl && !this.dgInMove && this.ai !== 'beast' && this.dgOn())
      this.dgMove(dt, _dgZero.set(0, 0, 0), false, false);
    // 第三型態的專屬招式（mech-boss3.js）；有刁鑽度時每個型態的大招都先蓄力、可以打斷（mech-boss-tier.js）
    // 空域的空中要塞改用空戰的招式（mech-air.js 的 airFortressTick），不放這兩套
    if (this.isBoss && g.airMode) {
      /* 空域 */
    } else if (this.isBoss && this.tierOn()) this.tierTick(dt, pl);
    else if (this.isBoss && pl) this.boss3Tick(dt, pl);
    if (this.team === 'ally') {
      this.allyT -= dt;
      if (this.allyT <= 0) {
        this.departing = true;
      }
      if (this.departing) {
        this.flying = true;
        this.pos.y += dt * 18 * K;
        this.mesh.position.copy(this.pos);
        this.thrS = 1;
        g.fx.thruster.stream(this.model, 1, 0x9fffc8, this.scale, dt, this.vel);
        if (Math.random() < dt * 40) g.fx.boostFlame(this.center(), new THREE.Vector3(0, -1, 0), 0x9fffc8);
        if (this.pos.y > 60 * K) {
          this.dead = true;
          this.mesh.visible = false;
        }
        return;
      }
    }
    if (this.wing && this.wingMove(dt)) return; // 僚機：倒地、離錨點太遠時先回去（mech-wing.js）
    if (this.air) {
      if (!pl) return this.airAI(dt, null, null); // 空域的空戰 AI（mech-air.js）
    } else if (!pl) {
      this.move(dt, new THREE.Vector3(), false, false, false, null);
      return;
    }
    const to = pl.pos.clone().sub(this.pos);
    to.y = 0;
    const d = to.length();
    const dir = d > 0.01 ? to.clone().normalize() : new THREE.Vector3(0, 0, 1);
    const leadT = clamp(d / (95 * K), 0, 0.9);
    const aimPos = pl
      .center()
      .addScaledVector(pl.vel, leadT * (this.isBoss ? 0.9 : 0.7) * Math.min(1.3, this.aiSkill));
    this.setAim(aimPos);
    if (this.air) return this.airAI(dt, pl, aimPos); // 空域：同一套飛行模型的空戰 AI（mech-air.js）
    let wish = new THREE.Vector3();
    let hover = false,
      qb = false,
      ab = false;
    s.timer -= dt;
    if (s.timer <= 0) {
      s.timer = rnd(1.2, 2.8);
      s.strafe = Math.random() < 0.5 ? 1 : -1;
      s.want = (this.opts.wantDist || 22) * K * rnd(0.75, 1.25);
    }
    const perp = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(s.strafe);
    // 攻擊權杖（game/ai-director.js）：沒拿到的壓制＝退到外圈、少量且散的射擊、特殊攻擊放慢；自己看不到目標時找射線
    const sn = sense ? this.sn : null;
    const sup = !!sn && !sn.tok && !this.ace;
    const blind = !!sn && sn.blind > 1.2;
    if (sup && !this.themeFoe) s.want = Math.max(s.want, sn.ring);
    if (blind && sn.kn) this.setAim(sn.kn.clone().setY(aimPos.y)); // 看不到：朝最後已知位置
    // 主題專屬敵人的計時也管移動（爬柱子、繞圈），不放慢
    // 四足小型機的專屬敵人放機型招式時，自己的攻擊計時幾乎停住（mech-moves2.js 的 mvOwnFreeze）
    const sdt = this.mvOwnFreeze()
      ? dt * 0.02
      : sup && !SUPPORT_AI.has(this.ai) && !this.themeFoe
        ? dt * SUP_SPECIAL_DT
        : dt;
    // 指揮官 MT 被擊破後的混亂：亂走、不開火
    if (this.confuseT > 0) {
      this.confuseT -= dt;
      if (!s.wander || Math.random() < dt * 1.5)
        s.wander = new THREE.Vector3(rnd(-1, 1), 0, rnd(-1, 1)).normalize();
      this.move(dt, s.wander.clone().multiplyScalar(0.6), false, false, false, null);
      return;
    }
    // 反擊：格擋後立即出刀
    if (s.counterT > 0) {
      s.counterT -= dt;
      if (s.counterT <= 0) {
        for (const slot of ['rarm', 'larm'])
          if (this.weapons[slot].def.type === 'melee') {
            this.fire(slot, aimPos, pl);
            break;
          }
      }
    }
    let handled = false;
    if (blind && SEEK_AI.has(this.ai)) {
      hover = this.seekLos(wish, dt);
      handled = true;
    } else if (sup && CHARGE_AI.has(this.ai)) {
      this.supOrbit(wish, d, dir, perp);
      handled = true;
    }
    // Boss 的新招式（mech-boss-moves.js）：進行中這一格由招式移動與顯示，Boss 原本的 AI 不跑
    if (this.isBoss && !handled && this.bmvOn() && this.bmvTick(dt, d, dir, perp, pl)) return;
    const sm = handled ? null : this.aiSpecialMove(sdt, d, dir, perp, wish, pl);
    if (handled) {
      /* 找射線／壓制的外圈 */
    } else if (sm) {
      ({ hover, qb, ab } = sm);
      if (sm.done) return;
    } else if (this.ai === 'turret' || this.ai === 'mt_gren') {
      /* stationary */
    } else if (this.ai === 'sniper') {
      // 保持 165 m 以上；太近就 QB 拉開；有射線遮擋時橫移
      if (d < s.want - 8 * K) {
        wish.copy(dir).negate();
        if (Math.random() < dt * 2.5) qb = true;
      } else if (d > s.want + 10 * K) wish.copy(dir);
      else wish.copy(perp).multiplyScalar(0.6);
      wish.normalize();
      if (s.stuck > 0.4) {
        s.strafe *= -1;
        s.stuck = 0;
      }
    } else if (this.ai === 'flank') {
      // 四台包圍：各自佔據玩家周圍固定方位（緩慢公轉），到位後小幅橫移並射擊
      const ang = (this.opts.flankAngle || 0) + g.time * 0.25;
      const want = (this.opts.wantDist || 9) * K;
      const goal = new THREE.Vector3(pl.pos.x + Math.cos(ang) * want, 0, pl.pos.z + Math.sin(ang) * want);
      const to = goal.clone().sub(this.pos);
      to.y = 0;
      const gd = to.length();
      if (gd > 2.5 * K) {
        wish.copy(to.normalize());
        if (gd > 18 * K && Math.random() < dt * 0.8) qb = true;
      } else wish.copy(perp).multiplyScalar(0.35);
      if (s.stuck > 0.4) {
        s.stuck = 0;
        s.jumpT = 0.5;
        s.climb = true;
      }
      s.jumpT -= dt;
      if (s.jumpT > 0) hover = s.climb ? 2 : true;
    } else if (this.ai === 'rusher' || this.ai === 'kamikaze') {
      wish.copy(dir);
      if (this.ai === 'rusher') {
        if (s.stuck > 0.4) {
          s.stuck = 0;
          s.jumpT = 0.5;
          s.climb = true;
        }
        s.jumpT -= dt;
        if (s.jumpT > 0) hover = s.climb ? 2 : true;
        if (d > 16 * K && Math.random() < dt * 1.2) ab = true;
        else if (d > 8 * K && Math.random() < dt * 0.8) {
          qb = true;
        }
      }
      if (this.ai === 'kamikaze' && d < 3.5 * K + this.radius) {
        this.die(pl);
        return;
      }
    } else if (this.ai === 'rain') {
      if (d < s.want - 4 * K) wish.copy(dir).negate().add(perp.clone().multiplyScalar(0.5));
      else wish.copy(perp);
      wish.normalize();
      s.qbT -= dt;
      // 有新的閃避（mech-dodge.js）時看子彈的軌跡，這裡不再看附近有沒有子彈
      if (
        s.qbT <= 0 &&
        !(this.dgClass() && this.dgOn()) &&
        g.projectiles.some((p) => p.team !== this.team && p.pos.distanceToSquared(this.center()) < 80 * K * K)
      ) {
        qb = true;
        s.qbT = rnd(1.5, 3);
      }
    } else if (this.ai === 'bastion') {
      if (d > s.want + 8 * K) wish.copy(dir);
      else if (d < s.want - 10 * K) wish.copy(dir).negate();
      wish.multiplyScalar(0.8);
    } else if (this.ai === 'duelist') {
      if (d > s.want + 2 * K) wish.copy(dir).add(perp.clone().multiplyScalar(0.4));
      else wish.copy(perp);
      wish.normalize();
      s.qbT -= dt;
      const threat =
        !(this.dgClass() && this.dgOn()) &&
        g.projectiles.some(
          (p) => p.team !== this.team && p.pos.distanceToSquared(this.center()) < 120 * K * K,
        );
      if (s.qbT <= 0 && ((threat && Math.random() < dt * 7) || Math.random() < dt * 0.5)) {
        qb = true;
        s.qbT = rnd(0.7, 1.4);
        wish.copy(perp).normalize();
      }
      if (d > 18 * K && Math.random() < dt * 0.9) ab = true;
    } else if (this.ai === 'strider') {
      // 尋找 135 m 內最近的高台／橋面頂，走上去佔高度
      if (!s.perch || s.perchT <= 0) {
        s.perchT = 6;
        let best = null,
          bd2 = 1e9;
        for (const o of g.world.obstacles) {
          if (o.kind !== 'box') continue;
          const dd = Math.hypot(o.x - this.pos.x, o.z - this.pos.z);
          if (dd < 45 * K && o.top > g.world.terrainHeight(o.x, o.z) + 2.5 * K && dd < bd2) {
            bd2 = dd;
            best = o;
          }
        }
        s.perch = best;
      }
      s.perchT -= dt;
      if (s.perch) {
        const to = new THREE.Vector3(s.perch.x - this.pos.x, 0, s.perch.z - this.pos.z);
        const dd = to.length();
        if (this.pos.y < s.perch.top - 0.5 * K) {
          if (dd > 2 * K) {
            wish.copy(to.normalize());
            if (dd < 8 * K) hover = 2; // 跳起後爬升到台頂
          } else hover = 2;
        } else {
          wish.copy(perp).multiplyScalar(0.3);
        }
      } else {
        if (d > s.want + 6 * K) wish.copy(dir);
        else wish.copy(perp).multiplyScalar(0.5);
      }
    } else if (this.ai === 'heli') {
      // 繞著目標盤旋
      wish.copy(perp).multiplyScalar(1.0);
      if (d > s.want + 5 * K) wish.add(dir.clone().multiplyScalar(0.9));
      else if (d < s.want - 5 * K) wish.sub(dir.clone().multiplyScalar(0.9));
      wish.normalize();
      this.flying = true;
    } else if (this.ai === 'swarm') {
      // 直線俯衝，接觸即爆
      wish.copy(dir);
      this.flying = true;
      const gnd = g.world.terrainHeight(this.pos.x, this.pos.z);
      this.hoverH = d > 14 * K ? 6 * K : clamp(pl.center().y - gnd, 0.6 * K, 8 * K);
      if (pl.center().distanceTo(this.center()) < this.radius + pl.radius + 0.6 * K) {
        this.die(pl);
        return;
      }
    } else if (this.ai === 'drone') {
      wish.copy(perp).multiplyScalar(0.9);
      if (d > s.want + 4 * K) wish.add(dir.clone().multiplyScalar(0.8));
      else if (d < s.want - 6 * K) wish.sub(dir.clone().multiplyScalar(0.8));
      wish.normalize();
    } else {
      if (d > s.want + 6 * K) wish.copy(dir).add(perp.clone().multiplyScalar(0.35));
      else if (d < s.want - 6 * K) wish.copy(dir).negate().add(perp.clone().multiplyScalar(0.5));
      else wish.copy(perp);
      wish.normalize();
      if (s.stuck > 0.4) {
        s.strafe *= -1;
        s.stuck = 0;
        s.jumpT = 0.6;
        s.climb = true;
        wish.copy(dir);
      }
      s.jumpT -= dt;
      if (s.jumpT > 0) hover = s.climb ? 2 : true;
      else if (this.ai === 'ac' && Math.random() < dt * 0.25 && this.grounded) {
        s.jumpT = rnd(0.4, 1.0);
        s.climb = false;
      }
      // dodge: quick boost occasionally / when player fires
      s.qbT -= dt;
      // 敵人看子彈軌跡的閃避在 mech-dodge.js；這裡只剩友軍與沒有新閃避的
      const threat =
        !(this.dgClass() && this.dgOn()) &&
        ((this.team === 'enemy' && g.playerFiredAt > 0) ||
          g.projectiles.some(
            (p) => p.team === 'player' && p.pos.distanceToSquared(this.center()) < 64 * K * K,
          ));
      if (
        this.ai !== 'mt' &&
        s.qbT <= 0 &&
        ((threat && Math.random() < dt * 3.5 * this.aiSkill) || Math.random() < dt * 0.3) &&
        this.team !== 'ally'
      ) {
        qb = true;
        s.qbT = rnd(1.2, 2.6);
        wish
          .copy(perp)
          .add(dir.clone().multiplyScalar(rnd(-0.4, 0.4)))
          .normalize();
      }
      if (this.ai === 'ac' && d > 40 * K && Math.random() < dt * 0.5) ab = true;
    }
    // Boss 的機動：壓迫與換位時的側閃、換位時推進繞到側面（mech-boss-moves.js）
    if (this.isBoss && this.agile) {
      const ag = this.bmvAgile(dt, d, dir, perp, wish, pl);
      if (ag && ag.qb) qb = true;
      if (ag && ag.ab) ab = true;
    }
    const lgH = this.ledgeAI(dt, pl, wish); // 下層平台：跳回上層（虛空地圖）
    if (lgH !== null) hover = lgH;
    const mvr = sn ? this.movesTick(dt, d, dir, pl, wish) : null; // 主攻的預警招式（mech-moves.js）
    if (mvr && mvr.ab) ab = true;
    if (!sup) this.aiShock(dt, d, wish);
    // boss patterns
    if (this.isBoss && this.opts.bossKind === 'heli') this.heliBossAI(dt, d, dir, perp, wish, pl);
    else if (this.isBoss && !this.opts.bossKind) {
      if (this.bossAI(dt, d, dir, perp, wish, pl)) ab = true;
    } else {
      // firing
      s.fireT -= dt;
      if (this.ai === 'kamikaze' || this.ai === 'swarm') {
        this.move(dt, wish, hover, qb, ab, null);
        return;
      }
      // 空域：沒拿到攻擊名額（或還沒察覺）的直升機不開火（game/air.js 的 airDirTick）
      if (g.airMode && (this.airTok === false || this.airIdle) && !this.isBoss && this.ai !== 'part') {
        this.move(dt, wish, hover, qb, ab, null);
        return;
      }
      // 頭頂的機槍（逆足步行機）：不管哪一種 AI 都會開火；壓制時少開、看不到時不開（mech-special.js）
      this.headGunAI(dt, d, aimPos, pl, !sn ? 1 : blind ? 0 : sup ? SUP_FIRE : 1);
      // 特殊敵人自己處理開火（迫擊砲、布雷、修理、護盾、運輸機）
      if (this.aiSpecialFire(sdt, d, aimPos, pl)) {
        this.move(dt, wish, hover, qb, ab, null);
        return;
      }
      if (mvr && mvr.skip) {
        // 招式自己開火
        this.move(dt, wish, hover, qb, ab, ab ? pl : null);
        return;
      }
      // 壓制與看不到時的開火限制
      const hasMv = !!sn && !!this.movesOf() && !this.themeFoe; // 專屬敵人照自己的攻擊方式（招式表只是機型多的幾招）
      const fk =
        (!sn || this.rallyT > 0
          ? 1
          : sup
            ? Math.min(1, SUP_FIRE * pv('eSup'))
            : hasMv
              ? HOLDER_IDLE_FIRE
              : 1) * // rallyT：前線指揮車的號令齊射
        pk(this, '', 'eRof'); // 節奏調整室的開火頻率
      const allow = (type) => {
        if (!sn) return true;
        const ind = type === 'missile' || type === 'grenade';
        if (blind) return ind && !sup;
        if (sup && (ind || type === 'melee')) return false;
        return !(hasMv && ind);
      };
      this.supK = sup ? SUP_SPREAD : 1;
      if (this.ai === 'sniper' && blind) {
        this.move(dt, wish, hover, qb, ab, null);
        return;
      }
      if (this.ai === 'sniper') {
        // 蓄力雷射：先 0.8 s 紅色瞄準線，再射
        const w = this.weapons.rarm;
        if (w.def.type === 'laser') {
          if (!w.charging && w.cd <= 0 && d < w.def.range + 5 * K && Math.random() < dt * 1.2) {
            w.charging = true;
            w.charge = 0;
            s.aimLine = 0.8;
          }
          if (w.charging) {
            w.charge += dt;
            const mz = this.muzzle('rarm');
            g.fx.beam(mz, aimPos, 0xff2020, 0.03);
            if (w.charge >= w.def.chargeT) {
              this.fire('rarm', aimPos, pl);
            }
          }
        }
        const w2 = this.weapons.larm;
        if (w2.def.type !== 'none' && d < w2.def.range && Math.random() < dt * 1.5)
          this.fire('larm', aimPos, pl);
        this.move(dt, wish, hover, qb, ab, null);
        return;
      }
      if (this.ai === 'rain') {
        for (const slot of ['rback', 'lback']) {
          const w = this.weapons[slot];
          if (!allow(w.def.type)) continue;
          if (
            w.def.type === 'missile' &&
            w.cd <= 0 &&
            w.reloadT <= 0 &&
            d < w.def.range &&
            Math.random() < dt * 1.5 * fk
          ) {
            if (this.fire(slot, aimPos, pl)) {
              w.mag = 0;
              w.reloadT = 4.0;
              g.flashAlert('RAIN 導彈齊射！');
            }
          } else if (
            w.def.type !== 'missile' &&
            w.def.type !== 'none' &&
            w.def.type !== 'shield' &&
            d < w.def.range &&
            Math.random() < dt * 1.0
          )
            this.fire(slot, w.def.type === 'laser' ? pl.center() : aimPos, pl);
        }
        for (const slot of ['rarm', 'larm']) {
          const w = this.weapons[slot];
          if (w.def.type !== 'none' && allow(w.def.type) && d < w.def.range && Math.random() < dt * 5 * fk)
            this.fire(slot, aimPos, pl);
        }
        this.move(dt, wish, hover, qb, ab, null);
        return;
      }
      for (const slot of ['rarm', 'larm', 'rback', 'lback']) {
        const w = this.weapons[slot];
        if (w.def.type === 'none' || w.def.type === 'shield' || !allow(w.def.type)) continue;
        if (w.def.headGun) continue; // 頭頂的機槍：上面的 headGunAI 開過了
        const inR = d < w.def.range * (this.isBoss ? 1.2 : 1) + 2 * K;
        if (!inR) continue;
        if (w.def.type === 'emp') {
          if (w.cd <= 0 && d < w.def.radius * 0.75 && Math.random() < dt * 1.5) this.fire(slot, aimPos, pl);
          continue;
        }
        if (w.def.type === 'empbeam') {
          if (!this.empLock && this.en > this.enMax * 0.3) this.fire(slot, pl.center(), pl);
          continue;
        }
        if (w.def.type === 'laser' && w.def.chargeT === 0) {
          if (Math.random() < dt * 2.2 * fk) this.fire(slot, pl.center(), pl);
          continue;
        }
        if (this.ai === 'heli' && w.def.type === 'shell') {
          if (Math.random() < dt * 0.45 * fk) this.fire(slot, aimPos, pl);
          continue;
        }
        // 榴彈型：榴彈照它自己的頻率；其他的武器（手上的）照一般的規則
        if (this.ai === 'mt_gren' && w.def.type === 'grenade') {
          if (Math.random() < dt * 0.8) this.fire(slot, aimPos, pl);
          continue;
        }
        if (w.def.type === 'laser' && w.def.chargeT > 0 && this.ai === 'ac') {
          if (!w.charging && Math.random() < dt * 0.5 && w.cd <= 0) {
            w.charging = true;
            w.charge = 0;
          }
          if (w.charging) {
            w.charge += dt;
            if (w.charge >= w.def.chargeT) {
              this.fire(slot, aimPos, pl);
            }
            continue;
          }
        }
        if (w.def.type === 'melee') {
          if (this.melee.active) {
            if (Math.random() < dt * 12) this.fire(slot, aimPos, pl);
          } else if (d < w.def.range + 4 * K && w.cd <= 0 && Math.random() < dt * 2.5)
            this.fire(slot, aimPos, pl);
          continue;
        }
        if (
          Math.random() <
          dt *
            (w.def.type === 'missile' ? 0.5 : w.def.type === 'bullet' ? 9 : 1.8) *
            (this.ai === 'mt' ? 0.6 : 1) *
            fk *
            this.aiSkill
        )
          this.fire(slot, aimPos, pl);
      }
    }
    this.move(dt, wish, hover, qb, ab, ab ? pl : null);
    if (this.ai === 'drone' || this.ai === 'heli') this.flying = true;
  }
  // Boss（地面型）與重型 AC（bastion）的踏地衝擊波：目標在範圍內且自己貼地時才用，預警期間停下
  // 每種敵人自己的擊破聲（自製 AI 音效，docs/sfx-inventory/enemies.md 的 *_die／自爆類）：疊在一般的爆炸上
  dieSfx(c) {
    const t = this.etype;
    if (!t) return;
    const BLAST = {
      kami: 'e_kami_blast',
      swarm: 'e_swarm_blast',
      cart: 'foe_cart_blast',
      crystal: 'foe_crystal_shatter',
      buoy: 'foe_buoy_blast',
      crawlmine: 'e_kami_blast',
    };
    if (BLAST[t] && SFX.aiPlay(BLAST[t], 1, 1, 0.05, 0.05, c)) return;
    const k = t === 'mt_dome' ? 'e_dome_die' : 'e_' + t.replace(/_/g, '') + '_die';
    if (SFX.aiPlay(k, 0.9, 1, 0.05, 0.05, c) || SFX.aiPlay('foe_' + t + '_die', 0.9, 1, 0.05, 0.05, c))
      return;
    // 沒有自己的擊破聲的類型（2026-12-09 新增的敵人、外殼機體）：借外形相近的
    const t0 = t.replace(/_[a-e]$/, '');
    const alt = DIE_ALT[t0] || DIE_ALT[t] || 'e_mt_die';
    SFX.aiPlay(alt, 0.9, 1, 0.05, 0.05, c);
  }
  // 地面衝擊波的預備與放出的聲音（重踏機甲、bastion 型 AC、專屬 AC）
  shockSfx(dl) {
    const n = (this.name || '').toUpperCase();
    const key =
      this.ai === 'stomper'
        ? 'e_mtstomp'
        : n.includes('VOLKER')
          ? 'ac_volker'
          : n.includes('STEVEDORE')
            ? 'ace_stevedore'
            : n.includes('KEEL')
              ? 'ace_keel'
              : 'ac_bastion';
    const c = this.center();
    SFX.aiPlay(key + '_windup', 0.8, 1, 0.03, 0.3, c) ||
      SFX.aiPlay('ac_bastion_shock_windup', 0.8, 1, 0.03, 0.3, c);
    SFX.aiPlay(key + '_shock', 1, 1, 0.03, 0.3, c, null, dl);
  }
  aiShock(dt, d, wish) {
    const s = this.aiState;
    const boss = this.isBoss && !this.opts.bossKind;
    const stomp = this.ai === 'stomper'; // 重踏機甲：小範圍、短冷卻
    if ((!boss && this.ai !== 'bastion' && !stomp) || this.flying) return;
    if (s.shockT === undefined) s.shockT = rnd(4, 8);
    if (s.stompT > 0) {
      s.stompT -= dt;
      wish.set(0, 0, 0);
      return;
    }
    s.shockT -= dt;
    const R = boss ? 30 : stomp ? 12 : 20;
    if (s.shockT > 0 || !this.grounded || d > R * 0.8 * this.dk || !this.canAct() || this.melee.active)
      return;
    s.shockT = (boss ? rnd(7, 11) : stomp ? rnd(5, 8) : rnd(10, 15)) * (s.phase >= 2 ? 0.7 : 1);
    const dl = boss ? 0.9 : stomp ? 0.7 : 0.8;
    s.stompT = dl;
    if (!boss) this.shockSfx(dl);
    this.game.shockStart(this, {
      R,
      sp: boss ? 24 : stomp ? 16 : 20,
      dl,
      dmg: (boss ? 650 : stomp ? 360 : 380) * this.dmgMul,
      im: (boss ? 1300 : stomp ? 900 : 800) * this.dmgMul,
    });
  }
  heliBossAI(dt, d, dir, perp, wish, pl) {
    const s = this.aiState,
      g = this.game;
    const aimPos = pl.center().addScaledVector(pl.vel, 0.4);
    const hp = this.hp / this.maxHp;
    // 三階段：兩側引擎依序被打爆 → 高度下降 → 最後迫降並週期性硬直
    if (hp < 0.66 && s.phase === 1) {
      s.phase = 2;
      this.hoverH = 6 * this.dk;
      g.flashMsg('HELIOS 左引擎受損 — 高度下降', 0xff8040, 2.2);
      g.fx.explosion(this.center().add(new THREE.Vector3(-4 * this.dk, 0, 0)), 5, 0xff7030, true);
      this.speedMul *= 0.85;
    }
    if (hp < 0.33 && s.phase === 2) {
      s.phase = 3;
      this.hoverH = 2.5 * this.dk;
      g.flashMsg('HELIOS 雙引擎失效 — 迫降！', 0xff4040, 2.5);
      g.fx.explosion(this.center().add(new THREE.Vector3(4 * this.dk, 0, 0)), 5, 0xff7030, true);
      this.speedMul *= 0.7;
      s.landT = 0;
    }
    if (s.phase === 3) {
      s.landT = (s.landT || 0) + dt;
      if (s.landT > 8) {
        s.landT = 0;
        this.acs = this.acsMax;
        this.staggerT = 3;
        g.flashAlert('HELIOS 系統過載');
      }
    }
    s.patT -= dt;
    if (s.patT <= 0) {
      s.pattern = (s.pattern + 1) % 3;
      s.patT = rnd(2.5, 4);
    }
    for (const slot of ['rarm', 'larm', 'rback', 'lback']) {
      const w = this.weapons[slot];
      if (!w || w.def.type === 'none') continue;
      if (s.pattern === 0 && w.def.type === 'bullet') this.fire(slot, aimPos, pl);
      if (s.pattern === 1 && w.def.type === 'missile') this.fire(slot, aimPos, pl);
      if (s.pattern === 2 && (w.def.type === 'shell' || w.def.type === 'bullet') && Math.random() < dt * 3)
        this.fire(slot, aimPos, pl);
    }
    this.flying = true;
  }
  // 一般大型 Boss（MONOLITH、TETRARCH、ARCHON）：依裝備的武器排出攻擊模式輪替（沒有對應武器的模式不排，不會空窗）
  // 0 機槍／霰彈、1 導彈／榴彈／火箭、2 機槍＋導彈齊射、3 突進（突擊推進衝向目標，近身時近戰／霰彈、撞擊）、
  // 4 雷射（第一型態：紅線預警後的蓄力射擊；第二型態：橫掃）。回傳 true 表示這一格要突擊推進
  bossAI(dt, d, dir, perp, wish, pl) {
    const s = this.aiState,
      g = this.game;
    const aimPos = pl.center().addScaledVector(pl.vel, 0.35);
    const ph = this.bossPhase();
    if (ph > (s.phase || 1)) {
      // 第二型態加快移動；第三型態再快一點（換型態的演出與增援在 bosses.js 的 bossPhaseTick）
      this.speedMul *= s.phase === 1 && ph >= 2 ? 1.35 : 1.15;
      s.phase = ph;
    }
    const W = ['rarm', 'larm', 'rback', 'lback']
      .map((k) => this.weapons[k])
      .filter((w) => w.def.type !== 'none');
    if (!s.pats) {
      const has = (...t) => W.some((w) => t.includes(w.def.type));
      s.pats = [];
      if (has('bullet', 'shotgun')) s.pats.push(0);
      if (has('missile', 'grenade', 'shell')) s.pats.push(1);
      if (has('bullet') && has('missile')) s.pats.push(2);
      s.pats.push(3);
      if (has('laser')) s.pats.push(4);
      s.pi = -1;
    }
    s.patT -= dt;
    if (s.patT <= 0) {
      s.pi = (s.pi + 1) % s.pats.length;
      s.pattern = s.pats[s.pi];
      s.patT = rnd(2.2, 3.6);
      if (s.pattern === 3) {
        s.patT = 1.8;
        s.rushT = 1.3;
        s.rammed = false;
        s.rushMiss = false;
      }
      if (s.pattern === 4) {
        s.patT = s.phase >= 2 ? 2.6 : 2.4;
        s.sweepA = this.aimYaw - 0.9;
      }
    }
    const inR = (w) => d < w.def.range * 1.2 + 2 * this.dk;
    let rush = false;
    if (s.pattern === 3 && s.rushT > 0) {
      // 突進：衝向目標，撞上時造成傷害並撞開
      s.rushT -= dt;
      if (s.rushT <= 0 && !s.rammed && !s.rushMiss) {
        s.rushMiss = true;
        this.bossOpen(); // Boss 改版：衝撞撞空的滑停＝破綻
      }
      wish.copy(dir);
      rush = d > 7 * this.dk;
      if (!s.rammed && d < this.radius + pl.radius + 1.5 * this.dk && this.canAct()) {
        s.rammed = true;
        pl.takeDamage(500 * this.dmgMul, 1100 * this.dmgMul, this, pl.center(), dir.clone());
        pl.vel.addScaledVector(dir, 14 * this.dk);
        g.camShake = Math.max(g.camShake, 0.25);
      }
    }
    if (s.pattern === 4 && s.phase === 2) s.sweepA += dt * 0.9; // 橫掃速度與雷射數量無關
    for (const w of W) {
      const slot = w.slot,
        ty = w.def.type;
      switch (s.pattern) {
        case 0:
          if ((ty === 'bullet' || ty === 'shotgun') && inR(w)) this.fire(slot, aimPos, pl);
          break;
        case 1:
          if ((ty === 'missile' || ty === 'grenade' || ty === 'shell') && inR(w)) this.fire(slot, aimPos, pl);
          break;
        case 2:
          if ((ty === 'bullet' || ty === 'missile') && inR(w)) this.fire(slot, aimPos, pl);
          break;
        case 3:
          if (ty === 'melee' && d < 14 * this.dk) this.fire(slot, aimPos, pl);
          else if (ty === 'shotgun' && d < 20 * this.dk) this.fire(slot, aimPos, pl);
          break;
        case 4:
          if (ty === 'laser') {
            if (s.phase === 2) {
              const tp = this.center().add(
                new THREE.Vector3(-Math.sin(s.sweepA), 0, -Math.cos(s.sweepA)).multiplyScalar(60 * this.dk),
              );
              tp.y = pl.center().y;
              this.aimYaw = s.sweepA;
              this.fire(slot, tp, pl);
            } else if (inR(w)) {
              // 第一型態：紅線預警後蓄力射擊（沒有蓄力的雷射直接連射）
              if (w.def.chargeT > 0) {
                if (!w.charging && w.cd <= 0 && this.canAct()) {
                  w.charging = true;
                  w.charge = 0;
                  g.fx.warnLine(this.muzzle(slot), pl.center(), w.def.chargeT, 0xff2020, 0.05);
                }
                if (w.charging) {
                  w.charge += dt;
                  if (w.charge >= w.def.chargeT) this.fire(slot, pl.center(), pl);
                }
              } else if (Math.random() < dt * 1.6) this.fire(slot, pl.center(), pl);
            }
          } else if (ty === 'bullet' && inR(w)) this.fire(slot, aimPos, pl);
          break;
      }
    }
    return rush;
  }
}
