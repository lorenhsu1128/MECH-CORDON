// ============================================================
//  Boss 的新招式與機動（docs/boss-moves-design.md；招式與參數在 data/boss-moves.js）
//  - 招式：每隻 Boss 兩招，攻勢節奏（mech-boss-rhythm.js）的壓迫期間定期放。蓄力（整台往後拉、地面預警、「!」）→
//    出手（位移＋攻擊）→ 收招。招式進行中 Boss 原本的 AI 暫停（updateAI 在 aiSpecialMove 之前接手），位置由這裡直接算
//    （衝刺、跳躍、後躍、側移、繞到側面；撞牆就停），顯示照 bossTick（人形另外帶推進與跳躍的動作狀態）。
//  - 整台的動作（POSES）：只在算繪前套到模型上、算完還原（Game.bmvPoseAll），不影響判定；房主以 bmv 事件告訴客機，
//    各端照自己的時間算。機獸另外把片段的索引放進 bossVis（mech-beast.js 的 beastFx 播）。
//  - 機動：移動與轉向的倍率、壓迫／換位時的側閃（QB）、換位時推進繞到側面（bmvAgile，updateAI 在 Boss 自己的移動之後）。
//  只在房主／單機、有刁鑽度的 Boss（tierOn）。招式的傷害 ×Boss 的火力，但不含 data/boss-pressure.js 的校正。
//  mixin：不能 export。
// ============================================================
import { SFX } from '../audio/audio.js';
import { clamp, rnd } from '../core/math.js';
import { DS, MS } from '../core/scale.js';
import { pressDmgK } from '../data/boss-pressure.js';
import { BAGILE, BMOVES, POSES } from '../data/boss-moves.js';
import { MechEntity } from './mech-entity.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const TAU = Math.PI * 2;
const MV_FIRST = 2.5; // 開打後第一招
const MV_CD = [
  [3.4, 5],
  [2.8, 4],
  [2.2, 3.2],
]; // 招式之間（依型態）
const SNAP = 0.14; // 出手的姿勢在這麼多秒內到位（越快越有力道）
const HUMAN = new Set(['biped', 'reverse', 'quad', 'tank']);
// 原本的 AI 在做這些事的時候不插招（各 Boss 的狀態機）
const OK = {
  worm: (s) => s.wm === 'up',
  salamander: (s) => !s.under && s.ph === 'up',
  interceptor: (s) => s.vm === 'loiter',
  rampart: (s) => s.rm === 'walk',
  ibis: (s) => !s.pa,
  train: (s, b) => s.st === 'run' && !(b.bossVis & 1),
  trinity: (s) => !s.split,
  phantom: (s, b) => !(b.bossVis & 1),
};
const ACT = new Set(['furnace', 'anvil', 'gantry', 'deckgun', 'reactor', 'sovereign']); // s.act＝出招中
const eOut = (u) => 1 - (1 - u) * (1 - u);
const eIn = (u) => u * u;
const sm = (u) => u * u * (3 - 2 * u);
const KEYS = ['x', 'y', 'z', 'py', 'pz'];
const _pose = { x: 0, y: 0, z: 0, py: 0, pz: 0 };

// 整台的動作在時間 t 的偏移（P＝{ k, w, a, r, s }）
function poseAt(P, t, out) {
  const D = POSES[P.k];
  for (const k of KEYS) out[k] = 0;
  if (!D) return out;
  const W = D.W,
    A = D.A;
  const sg = (k) => (D.s && (k === 'z' || k === 'y') ? P.s : 1);
  if (t < P.w) {
    const u = eOut(clamp(t / Math.max(0.01, P.w), 0, 1));
    for (const k of KEYS) out[k] = (W[k] || 0) * sg(k) * u;
    if (W.jit) {
      const j = W.jit * u;
      out.x += j * Math.sin(t * 57);
      out.z += j * Math.sin(t * 43 + 1.3);
    }
  } else if (t < P.w + P.a) {
    const ta = t - P.w;
    const u = eIn(clamp(ta / Math.min(SNAP, P.a * 0.5), 0, 1));
    for (const k of KEYS) {
      const w0 = (W[k] || 0) * sg(k),
        a0 = (A[k] || 0) * sg(k);
      out[k] = D.spin === k ? w0 + (a0 - w0) * sm(clamp(ta / P.a, 0, 1)) : w0 + (a0 - w0) * u;
    }
  } else {
    const u = sm(clamp((t - P.w - P.a) / Math.max(0.01, P.r), 0, 1));
    for (const k of KEYS) out[k] = D.spin === k ? 0 : (A[k] || 0) * sg(k) * (1 - u); // 轉一圈＝回到原位
  }
  return out;
}

Object.assign(MechEntity.prototype, {
  bmvKey() {
    if (this.bmvK === undefined) this.bmvK = this.boss3Key ? this.boss3Key() : null;
    return this.bmvK;
  },
  bmvOn() {
    // g.bmvOff：自動化測試（testBeast 測每一招近戰與武器時不插招）
    const g = this.game;
    return !!(
      this.isBoss &&
      !this.remote &&
      !g.airMode &&
      !g.bmvOff &&
      this.tierOn() &&
      BMOVES[this.bmvKey()]
    );
  },
  // 招式的傷害倍率：Boss 的火力，扣掉每隻的校正（data/boss-pressure.js）
  bmvDm() {
    if (this.bmvPk === undefined) this.bmvPk = pressDmgK({ kind: this.opts.bossKind, name: this.name }) || 1;
    return (this.dmgMul / this.bmvPk) * this.agK('dk'); // dk＝這一隻的招式傷害倍率（data/boss-moves.js 的 BAGILE）
  },
  // 用招式的傷害倍率呼叫共用的攻擊零件（b3Dm 看 bmvScale）
  bmvWith(fn) {
    this.bmvScale = this.agK('dk') / (this.bmvPk || 1);
    try {
      fn();
    } finally {
      this.bmvScale = 0;
    }
  },
  bmvHuman() {
    return !!(this.model && !this.model.beast && HUMAN.has(this.model.type));
  },
  // 機動的倍率（機獸的轉向與速度在 mech-beast.js 乘上）
  agK(k) {
    return (this.agile && this.agile[k]) || 1;
  },
  bmvAgileInit() {
    if (this.agile !== undefined) return;
    const A = (this.agile = BAGILE[this.bmvKey()] || null);
    if (!A || this.ai === 'beast') return;
    this.speedMul *= A.spd;
    if (this.yawRate) this.yawRate *= A.turn;
    if (this.turnRate) this.turnRate *= A.turn;
  },
  // 現在可以插招嗎（原本的 AI 沒有在出招、沒有失衡、沒有藏起來）
  bmvFree() {
    if (this.dead || !this.canAct() || this.staggerT > 0 || this.noLock) return false;
    if (this.bt && this.bt.ch) return false; // 大招蓄力中
    if (this.melee && this.melee.active) return false;
    if (this.dg && this.dg.act) return false; // 閃避中
    const s = this.aiState,
      k = this.bmvKey();
    if (OK[k] && !OK[k](s, this)) return false;
    if (ACT.has(k) && s.act) return false;
    if (this.ai === 'beast' && (s.clip || s.leap || s.gun || s.carried)) return false;
    if (!this.opts.bossKind && this.ai !== 'beast') {
      if (s.rushT > 0) return false;
      for (const sl in this.weapons) if (this.weapons[sl].charging) return false;
    }
    return true;
  },
  // updateAI 每格（房主，dt 已乘節奏）：招式進行中回傳 true（Boss 原本的 AI 這一格不跑）
  bmvTick(dt, d, dir, perp, pl) {
    this.bmvAgileInit();
    if (this.bmv) return this.bmvRun(dt);
    if (!pl || pl.dead) return false;
    const s = this.aiState;
    if (s.mvCd === undefined) s.mvCd = MV_FIRST;
    if (this.prOn() && !this.prIs('press')) return false; // 只在壓迫的時候
    s.mvCd -= dt;
    if (s.mvCd > 0) return false;
    if (!this.bmvFree()) {
      s.mvCd = 0.3;
      return false;
    }
    const dd = d / DS;
    const B = this.ai === 'beast' ? this.beastInfo() : null;
    const cand = BMOVES[this.bmvKey()].filter(
      (m) => dd >= m.d[0] && dd <= m.d[1] && (!B || !m.clip || B.clips.includes(m.clip)),
    );
    if (!cand.length) {
      s.mvCd = 0.6;
      return false;
    }
    let mv = cand[Math.floor(Math.random() * cand.length)];
    if (cand.length > 1 && mv.id === s.mvLast) mv = cand.find((m) => m.id !== s.mvLast);
    s.mvLast = mv.id;
    const ph = this.prPhase() - 1;
    s.mvCd = rnd(MV_CD[ph][0], MV_CD[ph][1]);
    this.bmvStart(mv, pl, perp);
    return this.bmvRun(0);
  },
  // 開始一招（房主）：算位移的終點、畫預警、告訴客機
  bmvStart(mv, pl, perp) {
    const g = this.game,
      w = g.world,
      s = this.aiState;
    const side = Math.random() < 0.5 ? 1 : -1;
    const fly = !!(this.flying || (this.ai === 'beast' && s.air));
    const gy0 = w.groundAt(this.pos.x, this.pos.z, this.pos.y + 1 * MS);
    const M = (this.bmv = {
      mv,
      t: 0,
      side,
      fly,
      tgt: pl,
      done: new Set(),
      hit: new Set(),
      p0: this.pos.clone(),
      h0: this.pos.y - gy0, // 飛行的：維持離地的高度
      trail: 0,
      pts: [],
    });
    const m = mv.mot || { k: 'none' };
    const tp = pl.pos.clone().add(
      pl.vel
        .clone()
        .setY(0)
        .multiplyScalar(Math.min(0.5, mv.w * 0.6)),
    );
    const to = tp.clone().sub(this.pos).setY(0);
    const dT = to.length() || 1;
    const dirT = to.divideScalar(dT);
    const far = (m.far || 30) * DS;
    let end = null;
    switch (m.k) {
      case 'dash':
        end = this.pos
          .clone()
          .addScaledVector(
            dirT,
            Math.min(far, m.through ? dT + 10 * DS : Math.max(0, dT - this.radius * 0.7)),
          );
        break;
      case 'hop':
        end = this.pos.clone().addScaledVector(dirT, Math.min(far, Math.max(0, dT - this.radius * 0.5)));
        break;
      case 'back':
        end = this.pos.clone().addScaledVector(dirT, -far);
        break;
      case 'side':
        end = this.pos.clone().addScaledVector(V(-dirT.z, 0, dirT.x).multiplyScalar(side), far);
        break;
      case 'circle': {
        // 繞到側面、同時收進近身（rEnd：最後離目標多遠）
        M.ctr = tp.clone();
        M.r = Math.max(dT, 8 * DS);
        M.r1 = Math.min(M.r, (m.rEnd ?? 6) * DS + this.radius * 0.7 + (pl.radius || 0));
        M.a0 = Math.atan2(this.pos.z - tp.z, this.pos.x - tp.x);
        M.arc = (m.arc || 1) * side;
        end = V(tp.x + Math.cos(M.a0 + M.arc) * M.r1, this.pos.y, tp.z + Math.sin(M.a0 + M.arc) * M.r1);
        break;
      }
    }
    if (end) {
      end.x = w.clampX(end.x, 3 * MS);
      end.z = w.clampZ(end.z, 3 * MS);
      const [cx, cz] = w.collide(end.x, end.z, this.pos.y, this.radius * 0.8);
      if (!fly && w.isVoid && w.isVoid(cx, cz))
        end = null; // 終點是虛空：原地放
      else end.set(cx, w.groundAt(cx, cz, this.pos.y + 2 * MS) + (fly ? M.h0 : 0), cz);
    }
    M.end = end;
    M.mk = end ? m.k : 'none';
    M.dirT = dirT;
    // 地面的預警：衝撞的路線、砸下的範圍（從蓄力開始長滿＝打到）
    let first = 1e9;
    const warnC = [];
    if (M.mk === 'dash' && m.hit) {
      g.fx.warnPath(this.pos.clone(), end.clone(), this.radius * 2 + 2 * MS, mv.w + mv.a * 0.4);
      first = Math.min(first, mv.w + 0.05);
    }
    mv.at.forEach((e, i) => {
      if (e[1] !== 'slam') return;
      const P = e[2];
      let pt;
      if (P.at === 'self') pt = (M.mk === 'circle' || M.mk === 'none' ? end || this.pos : this.pos).clone();
      else if (P.at === 'land') pt = (end || this.pos).clone();
      else if (P.at === 'front') pt = (end || this.pos).clone().addScaledVector(dirT, (P.f || 6) * DS);
      else pt = tp.clone();
      pt.y = w.groundAt(pt.x, pt.z, pt.y + 2 * MS);
      M.pts[i] = pt;
      const dl = mv.w + e[0];
      warnC.push([pt, P.R * MS, dl]);
      first = Math.min(first, dl);
    });
    for (const [p, R, dl] of warnC) {
      g.fx.warnCircle(p.clone(), R, dl);
      g.netEv({ t: 'warn', p: p.toArray().map((x) => +x.toFixed(2)), R, dl });
    }
    if (first < 1e8 && this.atkCue) this.atkCue(pl, first, 0.3); // 直接的攻擊：「!」與完美 QB 的提示
    // 整台的動作（各端）
    // 招式的時間照 Boss 的節奏跑（updateAI 的 dt 乘了 bossTempo）：整台動作的秒數照開始時的節奏換算
    const tk = Math.max(0.4, (this.bossTempo && this.bossTempo()) || 1);
    const pw = +(mv.w / tk).toFixed(3),
      pa = +(mv.a / tk).toFixed(3),
      pr = +(mv.r / tk).toFixed(3);
    const pk = (this.agile && this.agile.pk) || 1; // 巨大的動作幅度小一點
    this.bmvPoseGo(mv.pose, pw, pa, pr, side, pk);
    if (g.net && g.net.role === 'host')
      g.netEv({ t: 'bmv', i: this.id, k: mv.pose, w: pw, a: pa, r: pr, s: side, m: pk });
    // 招式名稱（頭上的小字）與蓄力的聲音
    const c = this.center();
    if (g.popDamage) {
      const h = (this.model && this.model.height) || 3 * MS;
      g.popDamage(c.clone().setY(this.pos.y + h + 1.5 * MS), mv.name, false, false, false, 0, this.id);
    }
    // 蓄力的聲音：這隻 Boss 這一招自己的（<前綴>_mv_<招式>_wind，docs/sfx-handoff-2026-12-03.md），沒有素材時照舊共用的
    if (!this.bossSnd(this.bmvSndEv(mv) + '_wind', 0.95, c, 0.2))
      SFX.play('charge', 0.55, 0.8 + Math.random() * 0.15, 0.04, 0.25, c);
    this.bmvN = (this.bmvN || 0) + 1; // 測試用
    this.bmvLastId = mv.id;
  },
  // 招式進行中（房主每格）
  bmvRun(dt) {
    const M = this.bmv,
      mv = M.mv,
      g = this.game,
      w = g.world;
    if (this.dead || this.staggerT > 0 || !this.canAct()) {
      this.bmvEnd(true); // 失衡、擊破：中斷
      return false;
    }
    const ta0 = M.t - mv.w;
    M.t += dt;
    const ta = M.t - mv.w;
    // 出手的聲音（蓄力結束的那一格）：這一招自己的 _go（沒有素材時不出聲，攻擊本身照舊有聲音）
    if (ta0 < 0 && ta >= 0) this.bossSnd(this.bmvSndEv(mv) + '_go', 1, this.center(), 0.2);
    const pl = M.tgt && !M.tgt.dead ? M.tgt : null;
    // 攻擊
    mv.at.forEach((e, i) => {
      if (M.done.has(i) || ta < e[0]) return;
      M.done.add(i);
      this.bmvAct(e[1], e[2], M, i, pl);
    });
    // 位移（出手期間）
    const px = this.pos.x,
      pz = this.pos.z;
    const m = mv.mot || {};
    let air = false,
      moving = false;
    if (M.mk !== 'none' && ta >= 0 && ta <= mv.a + dt) {
      const u = clamp(ta / mv.a, 0, 1);
      let nx, nz;
      if (M.mk === 'circle') {
        const a = M.a0 + M.arc * sm(u),
          rr = M.r + (M.r1 - M.r) * sm(u);
        nx = M.ctr.x + Math.cos(a) * rr;
        nz = M.ctr.z + Math.sin(a) * rr;
      } else {
        const e = M.mk === 'dash' ? u : sm(u);
        nx = M.p0.x + (M.end.x - M.p0.x) * e;
        nz = M.p0.z + (M.end.z - M.p0.z) * e;
      }
      const [cx, cz] = w.collide(nx, nz, this.pos.y, this.radius * 0.8);
      // 撞牆＝往要去的方向幾乎沒有前進（沿著牆滑開的照常）；不進虛空
      const want = Math.hypot(nx - px, nz - pz);
      const got = want > 1e-4 ? ((cx - px) * (nx - px) + (cz - pz) * (nz - pz)) / want : want;
      const blocked = (want > 0.05 * MS && got < want * 0.3) || (!M.fly && w.isVoid && w.isVoid(cx, cz));
      if (blocked && M.mk === 'dash') {
        M.mk = 'none'; // 撞牆：停下
        g.camShake = Math.max(g.camShake || 0, 0.15);
        g.fx.dust(this.pos.clone(), 3, 4);
      } else if (!blocked) {
        this.pos.x = cx;
        this.pos.z = cz;
        moving = true;
      }
      const gy = w.groundAt(this.pos.x, this.pos.z, this.pos.y + 2 * MS);
      const hh = (m.h || 0) * DS;
      this.pos.y = (M.fly ? gy + M.h0 : gy) + 4 * hh * u * (1 - u);
      air = hh > 0 && u > 0.04 && u < 0.96;
      if (M.mk === 'dash' && m.hit) this.bmvContact(M, m.hit);
      if (m.trail) this.bmvTrail(M, m.trail, Math.hypot(this.pos.x - px, this.pos.z - pz));
    } else if (!M.fly && !this.flying) {
      const gy = w.groundAt(this.pos.x, this.pos.z, this.pos.y + 2 * MS);
      if (this.pos.y > gy) this.pos.y = Math.max(gy, this.pos.y - 30 * DS * dt);
    }
    // 面向目標（繞圈與衝刺中也一直看著目標）
    if (pl) {
      const ty = Math.atan2(-(pl.pos.x - this.pos.x), -(pl.pos.z - this.pos.z));
      let dy = ty - this.yaw;
      dy = Math.atan2(Math.sin(dy), Math.cos(dy));
      this.yaw += clamp(dy, -1, 1) * Math.min(1, dt * (M.t < mv.w ? 6 : 10));
      this.aimYaw = this.yaw;
    }
    // 顯示：bossTick（人形帶推進與跳躍的動作狀態）
    const dash = moving && (M.mk === 'dash' || M.mk === 'circle' || M.mk === 'side' || M.mk === 'back');
    if (this.ai === 'beast') {
      const B = this.beastInfo();
      const ci = mv.clip && B ? B.clips.indexOf(mv.clip) + 1 : 0;
      this.bossVis = ((this.bossVis || 0) & ~31) | (ci > 0 ? ci : 0);
    }
    const hum = this.bmvHuman();
    this.boost = hum && dash;
    this.hover = hum && air;
    this.bossTick(
      dt,
      hum
        ? { moving, grounded: !air, hover: air, boost: dash, qb: dash && ta < 0.2, fwd: dash ? 1 : 0 }
        : null,
    );
    this.grounded = !air && !M.fly;
    if (dt > 0) this.vel.set((this.pos.x - px) / dt, 0, (this.pos.z - pz) / dt);
    if (hum && dash && this.thrusterFx) this.thrusterFx(dt, 0xffb070, 0xffb060, true);
    if (this.cueTick) this.cueTick();
    if (M.t >= mv.w + mv.a + mv.r) this.bmvEnd(false);
    return true;
  },
  bmvEnd(cut) {
    const M = this.bmv;
    if (!M) return;
    this.bmv = null;
    this.boost = false;
    this.hover = false;
    const g = this.game;
    if (this.ai === 'beast') {
      this.bossVis = (this.bossVis || 0) & ~31;
      const s = this.aiState;
      s.bCd = Math.min(s.bCd || 0, 0.4);
      if (!cut) this.prMoveDone(); // 機獸的壓迫照招數（mech-boss-rhythm.js）
    }
    if (cut) {
      this.bmvP = null;
      if (g.net && g.net.role === 'host') g.netEv({ t: 'bmv', i: this.id, k: null });
    }
  },
  // 撞到（衝刺中每格）：每個目標一次，直接的攻擊（完美 QB 的時間窗比較短）
  bmvContact(M, H) {
    const g = this.game,
      dm = this.bmvDm();
    const reach = this.radius + 1.2 * MS;
    const c = this.center();
    for (const t of g.hostilesOfEnt(this)) {
      if (t.dead || t.isProp || M.hit.has(t) || !t.pos) continue;
      if (Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z) > reach + (t.radius || 0)) continue;
      if (Math.abs(t.center().y - c.y) > ((this.model && this.model.height) || 3 * MS) * 0.8 + 2 * MS)
        continue;
      M.hit.add(t);
      this.hitKind = 'hit';
      try {
        t.takeDamage(H.dmg * dm, H.im * dm, this, t.center(), M.dirT.clone(), null, undefined, 'kin');
      } finally {
        this.hitKind = null;
      }
      if (t.vel && !t.dead) t.vel.addScaledVector(M.dirT, (H.kb || 14) * DS);
      g.camShake = Math.max(g.camShake || 0, 0.3);
      g.fx.spark(t.center(), 0xffc060);
      SFX.play('heavy', 0.9, 0.8, 0.05, 0.05, t.center());
    }
  },
  // 衝刺時沿路留下燃燒地面或地雷
  bmvTrail(M, T, step) {
    M.trail += step;
    if (M.trail < (T.every || 10) * DS) return;
    M.trail = 0;
    const g = this.game,
      dm = this.bmvDm();
    const p = this.pos.clone();
    p.y = g.world.groundAt(p.x, p.z, p.y + 2 * MS);
    if (T.k === 'mine') g.layMine(this, p, { dmg: 320 * dm, im: 600 * dm, R: 4 * MS, life: 10, quiet: true });
    else g.addPool(this, p, 4, 6, 110 * dm);
  },
  // 音效的事件名稱：mv_<招式 id 小寫>（boss-moves.js 的 id）
  bmvSndEv(mv) {
    return 'mv_' + String(mv.id).toLowerCase();
  },
  // 踏擊、衝擊波、能量環的落點：這隻 Boss 自己的（<前綴>_slam 等）→ 共用的 boss_common_<種類>；回傳有沒有播。
  // 沒有素材時：踏擊（原本沒聲音）播小爆炸；衝擊波（擴散時本來就有爆炸聲）、能量環（pulseRing 的 laserBig）照舊
  bmvCue(type, pt) {
    const p = pt.clone();
    if (this.bossSnd(type, 1, p, 0.15)) return true;
    if (SFX.aiPlay('boss_common_' + type, 1, 1, 0.04, 0.15, p, null, 0, { pr: 2, send: 0.5 })) return true;
    if (type === 'slam') SFX.explode(false, p);
    return false;
  },
  // 攻擊（出手後 at 的時間點）
  bmvAct(type, P, M, i, pl) {
    const g = this.game,
      dm = this.bmvDm();
    // 落點的聲音（能量環播了新素材時，pulseRing 不再播共用的 laserBig）
    const cued =
      type === 'slam' || type === 'shock' || type === 'ring'
        ? this.bmvCue(type, M.pts[i] || this.pos.clone())
        : false;
    if (type === 'slam') {
      const pt = M.pts[i] || this.pos.clone();
      g.blastTeam(pt.clone().setY(pt.y + 1 * MS), P.dmg * dm, P.im * dm, P.R * MS, this.team, this);
      g.fx.ring(pt.clone().setY(pt.y + 0.3 * MS), P.R * MS, 0xffb060);
      g.fx.dust(pt.clone(), P.R * 0.8, 6);
      g.camShake = Math.max(g.camShake || 0, 0.35);
      return;
    }
    if (type === 'shock') {
      const gy = g.world.groundAt(this.pos.x, this.pos.z, this.pos.y + 1 * MS);
      g.shockStart(this, {
        at: V(this.pos.x, gy, this.pos.z),
        R: P.R,
        sp: 26,
        dl: P.dl ?? 0.35,
        dmg: 340 * dm,
        im: 1000 * dm,
      });
      return;
    }
    if (type === 'ring') {
      g.pulseRing(this, { R: P.R, sp: 24, band: 1.8, dmg: 340 * dm, im: 800 * dm, mute: cued });
      return;
    }
    if (!pl) return;
    this.bmvWith(() => {
      switch (type) {
        case 'rain':
          this.b3Rain(pl, P.n, P.R, P.gap);
          break;
        case 'line':
          this.b3Line(pl, P.n, P.step, P.gap);
          break;
        case 'fan':
          this.b3Fan(pl, P.n, P.step);
          break;
        case 'volley':
          this.b3Volley(pl, P.n, P.gap);
          break;
        case 'mines':
          this.b3Mines(pl, P.n, P.R, !!P.air);
          break;
        case 'erupt':
          this.b3Erupt(pl, P.n, P.R);
          break;
        case 'pools':
          this.b3Pools(pl, P.n, P.R);
          break;
        case 'lead':
          this.b3Lead(pl, P.n);
          break;
        case 'pillars':
          this.b3Pillars(pl, P.n, P.R);
          break;
        case 'cage':
          this.b3Cage(pl, P.n, P.R);
          break;
        case 'sweep': {
          // 掃射：從一側往另一側依序的光束（預警線一條一條出來）
          const from = this.center();
          const d0 = pl.center().sub(from);
          const yaw = Math.atan2(d0.x, d0.z);
          const pitch = Math.atan2(d0.y, Math.hypot(d0.x, d0.z) || 1); // 高的 Boss 往下掃
          const sg = M.side;
          for (let k = 0; k < P.n; k++) {
            const y = yaw + (k / Math.max(1, P.n - 1) - 0.5) * P.arc * sg;
            const d = V(Math.sin(y) * Math.cos(pitch), Math.sin(pitch), Math.cos(y) * Math.cos(pitch));
            g.later(k * P.gap, () => {
              if (this.dead) return;
              // 從機體外緣發出（不被自己的平台、底座擋住）
              const f0 = this.center().addScaledVector(V(d.x, 0, d.z).normalize(), this.radius * 0.9);
              this.bmvWith(() => this.b3Beam(f0, d, P.dl || 0.5, { range: 110, dmg: 480 }));
            });
          }
          break;
        }
      }
    });
  },
  // ---------- 整台的動作（各端）----------
  bmvPoseGo(k, w, a, r, s, m = 1) {
    const g = this.game;
    if (!k) {
      this.bmvP = null;
      return;
    }
    this.bmvP = { k, w, a, r, s: s || 1, m: m || 1, t0: g.time || 0 };
    if (!g.bmvPosed) g.bmvPosed = new Set();
    g.bmvPosed.add(this);
  },
  // 算繪前套上（on）、算完還原；回傳 false＝這一招的動作結束了
  bmvPose(on) {
    const m = this.mesh;
    if (!m) return false;
    if (!on) {
      const o = this.bmvOff;
      if (!o) return true;
      m.rotation.x -= o.x;
      m.rotation.y -= o.y;
      m.rotation.z -= o.z;
      m.position.x -= o.px;
      m.position.y -= o.py;
      m.position.z -= o.pz;
      this.bmvOff = null;
      return true;
    }
    const P = this.bmvP;
    if (!P || this.dead) return false;
    const t = (this.game.time || 0) - P.t0;
    if (t >= P.w + P.a + P.r) {
      this.bmvP = null;
      return false;
    }
    const q = poseAt(P, t, _pose);
    const D = POSES[P.k];
    if (P.m !== 1) for (const k of KEYS) if (!(D && D.spin === k)) q[k] *= P.m; // 轉一圈的不縮
    const h = (this.model && this.model.height) || 3 * MS;
    const yaw = this.yaw || 0;
    // 前後（pz：正＝往後）照機體的朝向（前方＝−Z）
    const bx = Math.sin(yaw) * q.pz * h,
      bz = Math.cos(yaw) * q.pz * h;
    const o = (this.bmvOff = { x: q.x, y: q.y, z: q.z, px: bx, py: q.py * h, pz: bz });
    m.rotation.x += o.x;
    m.rotation.y += o.y;
    m.rotation.z += o.z;
    m.position.x += o.px;
    m.position.y += o.py;
    m.position.z += o.pz;
    return true;
  },
  // 機動（updateAI：Boss 自己的移動之後）：壓迫與換位時的側閃、換位時推進繞到側面；回傳 { qb, ab }
  bmvAgile(dt, d, dir, perp, wish, pl) {
    const A = this.agile;
    if (!A || !pl || this.bmv || !this.canAct() || this.ai === 'beast') return null;
    const press = this.prIs('press'),
      reset = this.prIs('reset');
    if (!press && !reset) return null;
    if (!this.bmvFree()) return null;
    const s = this.aiState;
    let qb = false,
      ab = false;
    if (A.step > 0) {
      s.agT = (s.agT === undefined ? rnd(0.8, 1.6) : s.agT) - dt;
      if (s.agT <= 0) {
        s.agT = rnd(0.9, 1.6);
        if (Math.random() < A.step * 2) {
          qb = true;
          const sd = Math.random() < 0.5 ? 1 : -1;
          wish.copy(perp).multiplyScalar(sd).addScaledVector(dir, rnd(-0.35, 0.35)).normalize();
          this.agN = (this.agN || 0) + 1; // 測試用
        }
      }
    }
    if (reset && A.orbit && !qb && d > 6 * DS) {
      const want = (this.opts.wantDist || 20) * DS;
      wish
        .copy(perp)
        .addScaledVector(dir, d > want ? 0.35 : -0.35)
        .normalize();
      ab = true;
    }
    return qb || ab ? { qb, ab } : null;
  },
});
