// ---------- MechEntity 擴充：外殼機體的新招式（docs/shell-moves-design.md；定義 data/ai.js 的 MOVE_DEF）----------
// 逆足步行機、四足砲擊機、四足／六足砲車、四足小型機、三足機、六種新敵人與人形兩台各自的招式。
// 流程照 mech-moves.js：ms_<招式>（開始：預警、路線；回傳 false＝這次不能放）→ mv_<招式>（每格：wind 準備 → act 出手 →
// rec 收招 → end）。三段的秒數照 MOVE_DEF 的 pose（機身姿勢同一組時間，mech-act.js）。只在房主／單機執行；
// 預警用會轉送給客機的 fx（落點圈另送 warn 事件）、衝擊波用 shockStart、砲彈用 mortarShot，所以不用改協定。
import { SFX } from '../audio/audio.js';
import { clamp, rnd } from '../core/math.js';
import { MOVE_DEF } from '../data/ai.js';
import { DS, MS } from '../core/scale.js';
import { MechEntity } from './mech-entity.js';

const SLOTS = ['rarm', 'larm', 'rback', 'lback'];
const GUN = ['shell', 'bullet', 'laser'];
const V = (x, y, z) => new THREE.Vector3(x, y, z);
const T = (mv) => MOVE_DEF[mv.k].pose; // [姿勢, 準備, 出手, 收招]
// 四足小型機的專屬敵人：自己的專屬攻擊在進行中（預警、衝撞、網、刃飛出去、潛行…）時不開始招式；
// 招式進行中自己的攻擊計時幾乎停住（mech-entity.js 的 sdt），兩邊不會搶著控制機體
const QD_BUSY = {
  rammer: (s) => s.ph,
  eel: (s) => s.el,
  netter: (s) => s.c2 && s.c2.ph,
  boomer: (s) => s.c2 && s.c2.ph,
  // 熔岩潛行：浮出、熔岩彈射完之後才接招式（招式期間計時放慢＝多留在地面上一陣子）
  magmadrone: (s) => s.e1 && (s.e1.under || s.e1.ph !== 2 || s.e1.n > 0),
  spotter: (s) => s.e2 && s.e2.ph,
};
const NET_HIT = { kb: 6 * DS };
// 招式自己的 AI 音效（docs/sfx-inventory/enemies.md 第 14 節，共用的素材包）；還沒載入時退回舊的借用聲音
function mv2Snd(k, alt, ...a) {
  return SFX.aiPlay(k, ...a) || SFX.aiPlay(alt, ...a);
}
const KICK_HIT = { kb: 16 * DS },
  RAM2_HIT = { kb: 22 * DS },
  SWEEP_HIT = { kb: 18 * DS };
// 階段的推進：wind → act → rec → end（回傳現在的階段）
function phase(mv) {
  const p = T(mv);
  if (mv.ph === 'wind' && mv.t > p[1]) Object.assign(mv, { ph: 'act', t: 0, go: true });
  else if (mv.ph === 'act' && mv.t > (mv.A !== undefined ? mv.A : p[2]))
    Object.assign(mv, { ph: 'rec', t: 0, done: true });
  else if (mv.ph === 'rec' && mv.t > (mv.R !== undefined ? mv.R : p[3])) mv.ph = 'end';
  return mv.ph;
}

Object.assign(MechEntity.prototype, {
  // 自己的專屬攻擊進行中（mech-moves.js 的 movesTick 開始招式前問）
  mvOwnBusy() {
    const f = QD_BUSY[this.ai];
    return !!(f && f(this.aiState || {}));
  },
  // 招式進行中把自己的攻擊計時放慢（updateAI 的 sdt）
  mvOwnFreeze() {
    return !!(QD_BUSY[this.ai] && this.sn && this.sn.mv);
  },
  // 招式名稱（頭上的小字；會轉送給客機的 pop）
  mv2Name(name) {
    const g = this.game;
    if (!name || !g.popDamage) return;
    const h = ((this.model && this.model.height) || 3 * MS) * (this.scale || 1);
    g.popDamage(this.pos.clone().setY(this.pos.y + h + 1.2 * MS), name, false, false, false, 0, this.id);
  },
  // 符合類型、還能開火的全部武器槽
  mv2Slots(types) {
    return SLOTS.filter((s) => {
      const w = this.weapons[s];
      return w && !w.dropped && types.includes(w.def.type);
    });
  },
  // 馬上開火（不等冷卻）
  mv2Fire(slot, at, tgt) {
    const w = this.weapons[slot];
    if (!w) return;
    w.cd = 0;
    this.fire(slot, at, tgt);
  },
  // 近身的打擊（踢、撞、掃）：半徑 reach 內、cone＝正前方的範圍（−1＝整圈）的敵對機體各打一次
  mv2Strike(mv, dmg, imp, reach, cone, hit, color = 0xff6030, attr = 'kin') {
    const g = this.game;
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    let n = 0;
    mv.hit = mv.hit || new Set();
    for (const t of g.hostilesOfEnt(this)) {
      if (!t || t.dead || t.isProp || mv.hit.has(t)) continue;
      const dx = t.pos.x - this.pos.x,
        dz = t.pos.z - this.pos.z,
        dl = Math.hypot(dx, dz) || 1;
      if (dl > reach + (t.radius || 0) || Math.abs(t.pos.y - this.pos.y) > 6 * MS) continue;
      if (cone > -1 && (dx * fx + dz * fz) / dl < cone) continue;
      mv.hit.add(t);
      const dir = V(dx / dl, 0, dz / dl);
      t.takeDamage(dmg * this.dmgMul, imp * this.dmgMul, this, t.center(), dir, hit, undefined, attr);
      g.fx.meleeHit(t.center(), color, true, dir.clone());
      mv2Snd('mv2_hit', 'foe_rammer_hit', 0.9, 1, 0.06, 0.1, t.center());
      n++;
    }
    return n;
  },
  // 目標腳下＋一點預判的地面點（最多 lead 公尺）
  mv2Point(pl, k = 0.5, lead = 6) {
    const g = this.game;
    const v = pl.vel.clone().setY(0).multiplyScalar(k);
    if (v.length() > lead * DS) v.setLength(lead * DS);
    const p = pl.pos.clone().add(v);
    p.y = g.world.groundAt(p.x, p.z, pl.pos.y + 2 * MS);
    return p;
  },
  // 落點圈（客機另送 warn 事件）
  mv2Circle(p, R, dl, color = 0xff7020) {
    const g = this.game;
    g.fx.warnCircle(p.clone(), R, dl, color);
    g.netEv({ t: 'warn', p: p.toArray().map((x) => +x.toFixed(2)), R, dl, c: color });
  },
  // 跳躍的位移（出手期間每格）：照拋物線設速度，交給 move 走（碰撞照常）。u＝0～1
  mv2Leap(mv, u, A, wish) {
    const dx = mv.p.x - mv.p0.x,
      dz = mv.p.z - mv.p0.z;
    if (wish) wish.set(dx, 0, dz).normalize(); // move 的減速不要把水平速度吃掉
    this.vel.x = dx / A;
    this.vel.z = dz / A;
    this.vel.y = (4 * mv.h * (1 - 2 * u) + (mv.p.y - mv.p0.y)) / A;
    this.grounded = false;
  },
  // 舉盾推進中（guardT）：正面來的傷害與衝擊減半
  mv2Guard(dmg, impact, from, at) {
    const src = from && from.pos && from !== this ? from.pos : at;
    if (!src) return [dmg, impact];
    const dx = src.x - this.pos.x,
      dz = src.z - this.pos.z,
      dl = Math.hypot(dx, dz) || 1;
    if ((dx * -Math.sin(this.yaw) + dz * -Math.cos(this.yaw)) / dl < 0.25) return [dmg, impact];
    if (at && Math.random() < 0.5) this.game.fx.spark(at, 0x9fd8ff);
    return [dmg * 0.5, impact * 0.5];
  },

  // ===================== 逆足步行機 =====================
  // 躍擊踏落：蹲低 → 跳到目標頭上 → 踩下（落點圈；落地的衝擊波貼地才打得到，之後硬直）
  ms_stompJump(mv, pl) {
    const g = this.game,
      w = g.world;
    const p = this.mv2Point(pl, 0.6, 7);
    const [cx, cz] = w.collide(p.x, p.z, this.pos.y, this.radius * 0.8);
    if (w.isVoid && w.isVoid(cx, cz)) return false;
    p.set(cx, w.groundAt(cx, cz, this.pos.y + 3 * MS), cz);
    if (Math.abs(p.y - this.pos.y) > 6 * MS) return false; // 高低差太大
    mv.p = p;
    mv.p0 = this.pos.clone();
    mv.h = clamp(p.distanceTo(this.pos) * 0.3, 5 * DS, 11 * DS);
    this.mv2Circle(p, 5.5 * MS, T(mv)[1] + T(mv)[2]);
    mv2Snd('mv2_leap', 'foe_rammer_warn', 0.8, 0.9, 0.05, 0.1, this.center());
  },
  mv_stompJump(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const A = T(mv)[2];
    const ph = phase(mv);
    if (mv.go) {
      mv.go = false;
      mv.p0.copy(this.pos);
      this.game.fx.dust(this.pos.clone(), 3, 5);
    }
    if (ph === 'act') this.mv2Leap(mv, clamp(mv.t / A, 0, 1), A, wish);
    else if (mv.done) {
      mv.done = false;
      const g = this.game;
      this.vel.set(0, Math.min(this.vel.y, 0), 0);
      g.shockStart(this, { R: 8, sp: 22, dl: 0.02, dmg: 300 * this.dmgMul, im: 850 * this.dmgMul });
      this.mv2Strike(mv, 220, 600, this.radius + 2.5 * MS, -1, KICK_HIT);
      g.fx.dust(this.pos.clone(), 5, 8);
      g.camShake = Math.max(g.camShake || 0, 0.2);
      this.sn.vuln = T(mv)[3];
    }
  },
  // 蹲姿架射：壓低機身、擴散變小、三連點放（蹲著不能移動）
  mv_crouchShot(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const ph = phase(mv);
    if (ph === 'wind') this.mvGlow(mv, mv.slot, 0xffd060);
    else if (ph === 'act') {
      this.buffT = Math.max(this.buffT || 0, 0.2); // 擴散 ×0.6（和指揮官的強化同一個）
      if (mv.t % 0.5 < 0.32) this.fire(mv.slot, pl.center(), pl);
    }
  },
  // 蹴擊：被貼身時逆足前踢，把人踢開
  ms_kick() {
    mv2Snd('mv2_kick', 'foe_rammer_warn', 0.6, 1.3, 0.05, 0.1, this.center());
  },
  mv_kick(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const ph = phase(mv);
    if (ph === 'wind') {
      if (mv.fxT <= 0) {
        mv.fxT = 0.14;
        this.game.fx.flash(this.pos.clone().setY(this.pos.y + 1 * MS), 0.5 / this.game.fx.k, 0xff6030, 0.1);
      }
    } else if (ph === 'act') this.mv2Strike(mv, 230, 750, this.radius + 4 * MS, 0.3, KICK_HIT);
  },

  // ===================== 四足砲擊機 =====================
  // 駐鋤齊射：四腳張開壓低釘在地上 → 全部的砲三連（瞄準線預警）→ 收腳的破綻
  // 飽和砲擊（重型砲擊平台）：同一個做法，連導彈一起、時間更長、破綻更大
  ms_brace(mv) {
    mv.slots = this.mv2Slots(GUN);
    mv.n = 0;
    if (!SFX.aiPlay('mv2_brace', 0.9, 1, 0.05, 0.2, this.center()))
      SFX.play('charge', 0.4, 0.7, 0.04, 0.2, this.center());
  },
  mv_brace(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const p = T(mv),
      all = mv.k === 'saturate';
    const ph = phase(mv);
    if (ph === 'wind') {
      // 每把砲各一條瞄準線（輪流畫）
      if (mv.fxT <= 0 && mv.slots.length) {
        mv.fxT = 0.12;
        mv.li = ((mv.li || 0) + 1) % mv.slots.length;
        this.game.fx.warnLine(this.muzzle(mv.slots[mv.li]), pl.center(), 0.3, 0xff3020, 0.04);
      }
    } else if (ph === 'act') {
      const N = all ? 5 : 3,
        gap = (p[2] - 0.2) / N;
      if (mv.n < N && mv.t >= 0.1 + mv.n * gap) {
        mv.n++;
        const at = pl.center();
        for (const s of mv.slots) this.mv2Fire(s, at, pl);
        if (all && mv.n === 2) {
          // 導彈：準備期間就是鎖定時間，一次射滿
          const ms = this.moveSlot(['missile']);
          if (ms) {
            this.lkT0 = this.t - 10;
            this.mv2Fire(ms, at, pl);
          }
        }
        this.game.camShake = Math.max(this.game.camShake || 0, 0.06);
      }
    } else if (mv.done) {
      mv.done = false;
      this.sn.vuln = p[3];
    } else if (ph === 'rec' && mv.fxT <= 0) {
      mv.fxT = 0.3;
      if (mv.slots[0]) this.game.fx.spark(this.muzzle(mv.slots[0]), 0xffa040);
    }
  },
  ms_saturate(mv) {
    this.ms_brace(mv);
  },
  mv_saturate(mv, dt, d, dir, pl, wish) {
    this.mv_brace(mv, dt, d, dir, pl, wish);
  },
  // 步進砲擊：左右砲臂交替開火，落點圈一個一個往目標推進（最後一發在目標的位置）
  ms_creep(mv, pl) {
    const g = this.game;
    const N = 4;
    const a = this.pos.clone(),
      b = this.mv2Point(pl, 0.9, 9);
    const L = a.distanceTo(b);
    if (L < 10 * DS) return false;
    mv.pts = [];
    for (let i = 0; i < N; i++) {
      const p = a.clone().lerp(b, 0.4 + (0.6 * i) / (N - 1));
      p.y = g.world.groundAt(p.x, p.z, p.y + 4 * MS);
      mv.pts.push(p);
    }
    mv.n = 0;
    mv.arms = this.mv2Slots(['bullet', 'shell']);
  },
  mv_creep(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const g = this.game;
    const ph = phase(mv);
    if (ph === 'wind') this.mvGlow(mv, mv.slot, 0xff8040);
    else if (ph === 'act' && mv.n < mv.pts.length && mv.t >= mv.n * 0.5) {
      const p = mv.pts[mv.n],
        s = mv.arms[mv.n % mv.arms.length] || mv.slot;
      mv.n++;
      const dl = 0.9;
      this.mv2Circle(p, 4.2 * MS, dl);
      // 砲口的火光與後座（外觀）；砲彈在預警圈長滿時落下
      const mz = this.muzzle(s);
      g.fx.muzzle(mz, V(-Math.sin(this.yaw), 0.5, -Math.cos(this.yaw)).normalize(), 0xff8040, 2.4);
      SFX.shot('grenade', undefined, mz, this);
      const sd = this.weapons[s] && this.weapons[s].side > 0 ? 'r' : 'l';
      this.recoil[sd] = Math.max(this.recoil[sd] || 0, 1);
      g.later(dl, () => {
        if (g.world) g.explodeAt(p, 260 * this.dmgMul, 520 * this.dmgMul, 4.2 * MS, this, false);
      });
    }
  },
  // 踏擊：被貼身時前腳抬起砸下，小範圍的衝擊波（跳起來躲）
  ms_slam(mv) {
    this.game.shockStart(this, {
      R: 12,
      sp: 20,
      dl: T(mv)[1],
      dmg: 320 * this.dmgMul,
      im: 850 * this.dmgMul,
    });
    if (this.shockSfx) this.shockSfx(T(mv)[1]);
  },
  mv_slam(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    phase(mv);
    if (mv.go) {
      mv.go = false;
      const g = this.game;
      g.fx.dust(
        this.pos.clone().addScaledVector(V(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)), 3 * MS),
        5,
        8,
      );
      g.camShake = Math.max(g.camShake || 0, 0.22);
      this.mv2Strike(mv, 180, 500, this.radius + 3 * MS, 0.2, KICK_HIT);
    }
  },

  // ===================== 四足砲車／三足機：衝撞 =====================
  // 路線預警 → 直線高速衝過去（撞到人：傷害＋擊退；撞到牆：硬直）
  ms_ram(mv, pl, d, dir) {
    const g = this.game;
    mv.dv = dir.clone().setY(0).normalize();
    const L = Math.min(d + 12 * DS, 46 * DS);
    mv.end = this.pos.clone().addScaledVector(mv.dv, L);
    mv.L = L;
    mv.p0 = this.pos.clone();
    g.fx.warnPath(this.pos.clone(), mv.end.clone(), this.radius * 2 + 1 * MS, T(mv)[1], 0xff6020);
    mv2Snd('mv2_ram_warn', 'foe_rammer_warn', 0.9, 0.85, 0.05, 0.1, this.center());
  },
  mv_ram(mv, dt, d, dir, pl, wish, r) {
    const g = this.game;
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      return;
    }
    if (mv.go) {
      mv.go = false;
      mv.lp = this.pos.clone();
      mv2Snd('mv2_ram_go', 'foe_rammer_charge', 0.9, 0.9, 0.05, 0.1, this.center());
    }
    if (ph === 'act') {
      const sp = Math.max(30 * DS, this.stats.speed * (this.speedMul || 1) * 2.6);
      this.vel.x = mv.dv.x * sp;
      this.vel.z = mv.dv.z * sp;
      wish.copy(mv.dv);
      r.ab = true;
      if (this.mv2Strike(mv, 280, 950, this.radius + 1.4 * MS, 0.1, RAM2_HIT, 0xff8030)) mv.A = mv.t + 0.12;
      // 撞牆：這一格幾乎沒有前進
      const moved = this.pos.distanceTo(mv.lp);
      mv.lp.copy(this.pos);
      if (mv.t > 0.15 && dt > 0 && moved < sp * dt * 0.25) {
        mv.A = mv.t;
        mv.R = 1.6;
        this.sn.vuln = 1.6;
        g.fx.dust(this.pos.clone(), 4, 6);
        g.camShake = Math.max(g.camShake || 0, 0.15);
      }
      if (this.pos.distanceTo(mv.p0) > mv.L) mv.A = mv.t;
    } else wish.set(0, 0, 0);
  },
  // 奔射：繞著目標跑、邊跑邊點放
  mv_runGun(mv, dt, d, dir, pl, wish, r) {
    const ph = phase(mv);
    if (ph === 'wind') this.mvGlow(mv, mv.slot, 0xffd060);
    if (ph === 'act' || ph === 'wind') {
      const want = (this.opts.wantDist || 24) * DS * 0.8;
      wish
        .set(-dir.z * mv.side, 0, dir.x * mv.side)
        .addScaledVector(dir, clamp((d - want) / (8 * DS), -0.6, 0.6))
        .normalize();
      this.buffT = Math.max(this.buffT || 0, 0.2); // 速度 ×1.15
      if (ph === 'act') {
        r.ab = mv.t % 1.3 < 0.5;
        if (mv.t % 0.65 < 0.4) this.fire(mv.slot, pl.center(), pl);
      }
    }
  },

  // ===================== 六足砲車 =====================
  // 升高俯射：六足撐高，主砲越過掩體往下打（瞄準線預警；撐高之後槍口真的比較高）
  mv_highShot(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const ph = phase(mv);
    if (ph === 'wind') this.mvLine(mv, mv.slot, pl.center(), 0xff3020);
    else if (ph === 'act') {
      mv.n = mv.n || 0;
      if (mv.n < 2 && mv.t >= 0.18 + mv.n * 0.42) {
        mv.n++;
        this.mv2Fire(mv.slot, pl.center(), pl);
        this.game.camShake = Math.max(this.game.camShake || 0, 0.05);
      } else this.mvLine(mv, mv.slot, pl.center(), 0xff3020, 0.15, 0.03);
    }
  },
  // 連踏推進：前腳連續踩踏往前壓（每一下前方一個小的衝擊波）
  ms_trample(mv) {
    mv.n = 0;
  },
  mv_trample(mv, dt, d, dir, pl, wish) {
    const g = this.game;
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      return;
    }
    if (ph !== 'act') {
      wish.set(0, 0, 0);
      return;
    }
    wish.copy(dir).multiplyScalar(0.8);
    if (mv.n < 3 && mv.t >= mv.n * 0.6) {
      mv.n++;
      const at = this.pos.clone().addScaledVector(dir.clone().setY(0).normalize(), this.radius + 2 * MS);
      at.y = g.world.groundAt(at.x, at.z, at.y + 2 * MS);
      g.shockStart(this, { R: 7, sp: 18, dl: 0.3, dmg: 200 * this.dmgMul, im: 600 * this.dmgMul, at });
      g.later(0.3, () => {
        if (this.dead || !g.world) return;
        g.fx.dust(at.clone(), 4, 6);
        g.camShake = Math.max(g.camShake || 0, 0.12);
      });
      // 每一下各自的抬腳砸下
      if (mv.n > 1) this.actGo('rear', 0.28, 0.12, 0.2);
    }
  },

  // ===================== 四足小型機（飛行） =====================
  // 俯衝掠襲：爬升 → 沿地面的航線俯衝掃射 → 拉起
  ms_dive(mv, pl) {
    const g = this.game;
    const a = this.pos.clone().setY(0),
      b = pl.pos.clone().setY(0);
    const dv = b.clone().sub(a);
    if (dv.lengthSq() < 1) dv.set(0, 0, 1);
    dv.normalize();
    mv.dv = dv;
    mv.end = b.clone().addScaledVector(dv, 16 * DS);
    const L = a.distanceTo(mv.end),
      c = a.clone().lerp(mv.end, 0.5);
    c.y = g.world.terrainHeight(c.x, c.z);
    g.fx.warnRect(c, Math.atan2(-dv.x, -dv.z), 4 * MS, L, T(mv)[1], 0xff4020);
    mv.h0 = this.hoverH;
    mv.off = () => (this.hoverH = mv.h0);
    this.hoverH = mv.h0 + 4 * this.dk;
  },
  mv_dive(mv, dt, d, dir, pl, wish, r) {
    const ph = phase(mv);
    if (ph === 'wind') wish.multiplyScalar(0.2);
    else if (ph === 'act') {
      this.hoverH = 2.6 * this.dk;
      wish.copy(mv.dv);
      r.ab = true;
      const ahead = this.center().addScaledVector(mv.dv, 9 * DS);
      ahead.y = this.game.world.terrainHeight(ahead.x, ahead.z) + 0.8 * MS;
      this.fire(mv.slot, ahead, null);
      if (mv.end.clone().sub(this.pos).setY(0).dot(mv.dv) < 0) mv.A = mv.t;
    } else this.hoverH = mv.h0;
  },
  // 著陸砲台化：落地張開腳、火力提高，但不能閃也飛不走（最好打的時機）
  ms_deploy(mv) {
    mv.h0 = this.hoverH;
    mv.off = () => {
      this.flying = true;
      this.hoverH = mv.h0;
    };
  },
  mv_deploy(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const p = T(mv);
    const ph = phase(mv);
    if (ph === 'wind') this.hoverH = Math.max(0.4 * this.dk, mv.h0 * (1 - mv.t / p[1]));
    else if (ph === 'act') {
      this.flying = false; // 落在地上（衝擊波打得到、腳踩著地）
      this.sn.vuln = 0.3;
      this.buffT = Math.max(this.buffT || 0, 0.2);
      const w = this.weapons[mv.slot];
      if (w && w.cd > 0) w.cd -= dt * 0.8; // 射速提高
      this.fire(mv.slot, pl.center(), pl);
    } else {
      this.flying = true;
      this.hoverH = mv.h0;
    }
  },
  // 輪流突擊：沿路線高速擦過目標（撞到有傷害）；附近同型的小型機跟著依序衝過來
  ms_pass(mv, pl, d, dir) {
    const g = this.game;
    mv.dv = dir.clone().setY(0).normalize();
    mv.L = d + 14 * DS;
    mv.p0 = this.pos.clone();
    const a = this.pos.clone(),
      b = pl.pos.clone().addScaledVector(mv.dv, 14 * DS);
    a.y = b.y = pl.pos.y;
    g.fx.warnPath(a, b, this.radius * 2 + 1 * MS, T(mv)[1], 0x60c8ff);
    mv.h0 = this.hoverH;
    mv.off = () => (this.hoverH = mv.h0);
    mv2Snd('mv2_pass_warn', 'foe_rammer_warn', 0.8, 1.1, 0.05, 0.1, this.center());
    if (!mv.free && !mv.solo) {
      // 叫附近同型、沒有在放招式的一起上：每台晚 0.55 秒
      let i = 0;
      for (const f of this.friendsOf()) {
        if (f === this || f.dead || f.etype !== this.etype || !f.sn || f.sn.mv || !f.flying) continue;
        if (f.pos.distanceTo(this.pos) > 45 * DS || ++i > 3) continue;
        f.sn.mvForce = 'pass';
        f.sn.mvCd = 0.55 * i;
      }
    }
  },
  mv_pass(mv, dt, d, dir, pl, wish, r) {
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      return;
    }
    if (ph === 'act') {
      const sp = Math.max(34 * DS, this.stats.speed * (this.speedMul || 1) * 2.4);
      this.hoverH = clamp(
        pl.center().y - this.game.world.groundAt(this.pos.x, this.pos.z, 999),
        1 * this.dk,
        mv.h0,
      );
      this.vel.x = mv.dv.x * sp;
      this.vel.z = mv.dv.z * sp;
      wish.copy(mv.dv);
      r.ab = true;
      this.mv2Strike(mv, 170, 520, mv.sr || this.radius + 1.4 * MS, -1, RAM2_HIT, mv.sc || 0x60c8ff);
      if (this.pos.distanceTo(mv.p0) > mv.L) mv.A = mv.t;
    } else {
      this.hoverH = mv.h0;
      wish.multiplyScalar(0.3);
    }
  },

  // ===================== 四足小型機的專屬敵人 =====================
  // 躍水電擊（電鰻）：跳出水面爬高 → 俯衝到目標腳下 → 落點放電（圓形預警；在水裡的另外留一圈短暫的電流）
  ms_shockDive(mv, pl) {
    const p = this.mv2Point(pl, 0.5, 5);
    mv.p = p;
    mv.rad = 5.5 * MS;
    mv.h0 = this.hoverH;
    mv.off = () => (this.hoverH = mv.h0);
    this.mv2Circle(p, mv.rad, T(mv)[1] + T(mv)[2], 0x60e8ff);
    this.game.fx.streaks(this.center(), 8, 0x9ff4ff, 6, 0.4, 5);
    SFX.aiPlay('foe_eel_charge', 0.8, 1.2, 0.05, 0.05, this.center());
  },
  mv_shockDive(mv, dt, d, dir, pl, wish, r) {
    const g = this.game;
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      this.hoverH = mv.h0 + 5 * this.dk * Math.min(1, mv.t / T(mv)[1]);
    } else if (ph === 'act' && !mv.zap) {
      // 往落點俯衝（水平照剩下的時間算速度，高度往下壓）
      const dv = mv.p.clone().sub(this.pos).setY(0);
      const left = Math.max(0.08, T(mv)[2] - mv.t);
      this.hoverH = 0.5 * this.dk;
      this.vel.x = dv.x / left;
      this.vel.z = dv.z / left;
      wish.copy(dv).normalize();
      r.ab = true;
      if (dv.length() < 1.2 * MS || mv.t > T(mv)[2] - 0.05) {
        mv.zap = true;
        const c = this.pos.clone();
        c.y = g.world.groundAt(c.x, c.z, this.pos.y + 1);
        this.mv2Strike(mv, 200, 450, mv.rad, -1, NET_HIT, 0x60e8ff, 'en');
        g.fx.shockwave(c, mv.rad / MS, 0x60e8ff, 0.4);
        g.fx.flash(this.center(), 3, 0x9ff4ff, 0.2);
        if (g.world.theme.water && g.world.waterDepth(c.x, c.z) > 0.3 * MS)
          g.addZone?.('electro', c, mv.rad, 1.6, { dps: 90 * this.dmgMul, src: this.id, team: this.team });
        if (!SFX.aiPlay('foe_eel_discharge', 1, 1.1, 0.05, 0.05, this.center()))
          SFX.play('laser2', 1, 0.7, 0.05, 0.05, this.center());
        mv.A = mv.t;
      }
    } else if (ph !== 'act') {
      this.hoverH = mv.h0;
      wish.multiplyScalar(0.3);
    }
  },
  // 撒網壓制（拋網）：升高 → 目標周圍一圈預警 → 一次撒下好幾張網，圈裡的被網住（變慢、不能跳）
  ms_netRain(mv, pl) {
    mv.p = this.mv2Point(pl, 0.6, 6);
    mv.rad = 6 * MS;
    mv.h0 = this.hoverH;
    mv.off = () => (this.hoverH = mv.h0);
    this.mv2Circle(mv.p, mv.rad, T(mv)[1], 0xe8f4ff);
  },
  mv_netRain(mv, dt, d, dir, pl, wish) {
    const g = this.game;
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.multiplyScalar(0.15);
      this.hoverH = mv.h0 + 3 * this.dk * Math.min(1, mv.t / T(mv)[1]);
    }
    if (mv.go) {
      mv.go = false;
      for (const t of g.hostilesOfEnt(this)) {
        if (!t || t.dead || t.isProp) continue;
        if (Math.hypot(t.pos.x - mv.p.x, t.pos.z - mv.p.z) > mv.rad + (t.radius || 0)) continue;
        if (t.pos.y - mv.p.y > 6 * MS) continue; // 飛得夠高的躲得掉
        t.takeDamage(90 * this.dmgMul, 260 * this.dmgMul, this, t.center(), null, NET_HIT, undefined, 'kin');
        if (t.addStatus) t.addStatus('net', 3, { src: this.id });
        this.netN = (this.netN || 0) + 1; // 測試用
      }
      for (let i = 0; i < 5; i++) {
        const a = (i / 5) * Math.PI * 2;
        const q = mv.p.clone().add(V(Math.cos(a) * mv.rad * 0.55, 0.3 * MS, Math.sin(a) * mv.rad * 0.55));
        g.fx.ring(q, mv.rad * 0.35, 0xe8f4ff);
      }
      g.fx.flash(mv.p.clone().setY(mv.p.y + 1 * MS), 2, 0xe8f4ff, 0.2);
      if (!mv2Snd('mv2_netrain', 'foe_netter_fire', 1, 1, 0.05, 0.05, this.center()))
        SFX.play('heavy', 0.7, 1.4, 0.05, 0.05, this.center());
    }
    if (ph === 'rec') this.hoverH = mv.h0;
  },
  // 迴旋刃衝刺（迴旋刃）：整台打轉、兩側的刃張開，沿路線衝過目標（輪流突擊的變化，不叫同伴）
  ms_bladeSpin(mv, pl, d, dir) {
    mv.solo = true;
    mv.sr = this.radius + 2.6 * MS; // 刃張開，打得比較寬
    mv.sc = 0xffa040;
    this.ms_pass(mv, pl, d, dir);
  },
  mv_bladeSpin(mv, dt, d, dir, pl, wish, r) {
    const g = this.game;
    if (mv.ph === 'wind' && mv.t + dt > T(mv)[1] && !mv.spun) {
      mv.spun = true;
      const a = T(mv)[2];
      this.bmvPoseGo('spin', 0, a, 0.1, mv.side, 2);
      if (g.net && g.net.role === 'host')
        g.netEv({ t: 'bmv', i: this.id, k: 'spin', w: 0, a, r: 0.1, s: mv.side, m: 2 });
      mv2Snd('mv2_bladespin', 'foe_rammer_charge', 0.9, 1.1, 0.05, 0.1, this.center());
    }
    this.mv_pass(mv, dt, d, dir, pl, wish, r);
  },

  // ===================== 三足機 =====================
  // 迴旋掃擊：扭身蓄力 → 原地轉一圈，兩側的工具掃一圈（圓形預警）
  ms_spinSweep(mv) {
    mv.rad = this.radius + 4.5 * MS;
    this.mv2Circle(this.pos.clone(), mv.rad, T(mv)[1], 0xff5020);
    mv2Snd('mv2_spin_warn', 'foe_rammer_warn', 0.8, 1, 0.05, 0.1, this.center());
  },
  mv_spinSweep(mv, dt, d, dir, pl, wish) {
    wish.set(0, 0, 0);
    const g = this.game;
    const p = T(mv);
    const ph = phase(mv);
    if (mv.go) {
      mv.go = false;
      // 整台轉一圈（Boss 招式的整台動作：只在算繪時套上，mech-boss-moves.js）
      this.bmvPoseGo('spin', 0, p[2], 0.1, mv.side, 1);
      if (g.net && g.net.role === 'host')
        g.netEv({ t: 'bmv', i: this.id, k: 'spin', w: 0, a: p[2], r: 0.1, s: mv.side, m: 1 });
      g.fx.dust(this.pos.clone(), 4, 7);
      mv2Snd('mv2_spin_go', 'foe_rammer_charge', 0.9, 1.2, 0.05, 0.1, this.center());
    }
    if (ph === 'act') this.mv2Strike(mv, 260, 800, mv.rad, -1, SWEEP_HIT);
    else if (mv.done) {
      mv.done = false;
      this.sn.vuln = p[3];
    }
  },

  // ===================== 六種新敵人的招牌招式 =====================
  // 壓制推進（四足戰車）：加特林壓著打、邊走邊發射火箭彈
  ms_suppress(mv) {
    mv.heavy = this.moveSlot(['shell']);
    mv.n = 0;
  },
  mv_suppress(mv, dt, d, dir, pl, wish) {
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      this.mvGlow(mv, mv.slot, 0xffd060);
    } else if (ph === 'act') {
      wish.copy(dir).multiplyScalar(d > 14 * DS ? 0.65 : 0);
      this.fire(mv.slot, pl.center(), pl);
      if (mv.heavy && mv.t >= 0.5 + mv.n * 1.0) {
        mv.n++;
        this.mv2Fire(mv.heavy, pl.center(), pl);
      }
    } else wish.multiplyScalar(0.3);
  },
  // 標定（高腳偵察機）：光束照著目標 2 秒，全場敵人知道位置（狀態 spotted）；躲到掩體後面就中斷
  mv_mark(mv, dt, d, dir, pl, wish) {
    const g = this.game;
    const ph = phase(mv);
    wish.multiplyScalar(0.25);
    if (ph === 'act') {
      if (mv.fxT <= 0) {
        mv.fxT = 0.1;
        const from =
          this.model && this.model.head ? this.model.head.getWorldPosition(V(0, 0, 0)) : this.center();
        g.fx.warnLine(from, pl.center(), 0.14, 0x60e0ff, 0.035);
      }
      if (this.sn.los) mv.seen = (mv.seen || 0) + dt;
      else if ((mv.lost = (mv.lost || 0) + dt) > 0.4) mv.A = mv.t; // 視線斷了：失敗
    } else if (mv.done) {
      mv.done = false;
      if (mv.seen > T(mv)[2] * 0.75 && pl.addStatus) {
        pl.addStatus('spotted', 4, { src: this.id });
        g.fx.flash(pl.center(), 1.6 / g.fx.k, 0x60e0ff, 0.25);
        this.markN = (this.markN || 0) + 1; // 測試用
      }
    }
  },
  // 甩尾反向（三足哨戒機）：繞圈中急轉反向＋側面連射
  ms_jturn() {
    const s = this.aiState;
    s.skDir = -(s.skDir || 1);
    this.game.fx.dust(this.pos.clone(), 3, 5);
  },
  mv_jturn(mv, dt, d, dir, pl, wish, r) {
    const ph = phase(mv);
    if (ph === 'wind') r.ab = true;
    else if (ph === 'act' && mv.t % 0.45 < 0.3) this.fire(mv.slot, pl.center(), pl);
    // 移動照原本繞圈的 AI（方向已經反過來）
  },
  // 跳撲（爬行雷）：最後幾公尺跳起來撲上（空中打得掉）；貼上之後照自爆型的 AI 爆炸
  ms_pounce(mv, pl) {
    const p = this.mv2Point(pl, 0.4, 4);
    mv.p = p.setY(p.y + 0.6 * MS);
    mv.p0 = this.pos.clone();
    mv.h = 3.2 * DS;
    this.mv2Circle(p, 3 * MS, T(mv)[1] + T(mv)[2], 0xff3020);
  },
  mv_pounce(mv, dt, d, dir, pl, wish, r) {
    const A = T(mv)[2];
    const ph = phase(mv);
    if (ph === 'wind') wish.set(0, 0, 0);
    if (mv.go) {
      mv.go = false;
      mv.p0.copy(this.pos);
      // 起跳時重新對準（目標跑開了一點也追得上）
      const p = this.mv2Point(pl, 0.3, 3);
      if (p.distanceTo(mv.p) < 6 * MS) mv.p.copy(p).setY(p.y + 0.6 * MS);
    }
    if (ph === 'act') this.mv2Leap(mv, clamp(mv.t / A, 0, 1), A, wish);
    else if (ph === 'rec') {
      wish.copy(dir);
      r.ab = true;
    }
  },
  // 號令齊射（前線指揮車）：預警後附近的友軍同時開火一輪（先打掉、打出失衡就取消）
  mv_rally(mv, dt, d, dir, pl, wish) {
    wish.multiplyScalar(0.2);
    const g = this.game;
    const R = 34 * DS;
    const ph = phase(mv);
    if (ph === 'wind') {
      if (mv.fxT <= 0) {
        mv.fxT = 0.3;
        const c = this.center();
        g.fx.flash(c.clone().setY(c.y + 2 * MS), 1.2 / g.fx.k, 0xffc840, 0.2);
        for (const f of this.friendsOf())
          if (f !== this && !f.dead && f.sn && f.pos.distanceTo(this.pos) < R)
            g.fx.warnLine(c, f.center(), 0.32, 0xffc840, 0.025);
      }
    } else if (mv.go) {
      mv.go = false;
      let n = 0;
      for (const f of this.friendsOf()) {
        if (f === this || f.dead || !f.weapons || f.pos.distanceTo(this.pos) > R) continue;
        f.buffT = Math.max(f.buffT || 0, 3);
        f.rallyT = 2.5;
        for (const s of SLOTS) if (f.weapons[s] && f.weapons[s].cd > 0.15) f.weapons[s].cd = rnd(0, 0.15);
        g.fx.flash(f.center(), 1 / g.fx.k, 0xffc840, 0.2);
        n++;
      }
      this.rallyN = n; // 測試用
      if (!SFX.aiPlay('mv2_rally', 0.8, 1, 0.03, 0.2, this.center()))
        SFX.play('bell', 0.5, 0.7, 0, 0, this.center());
    }
  },

  // ===================== 人形（步兵機甲 HOPLITE、重裝機甲 MAULER） =====================
  // 手榴彈：往目標腳下丟（落點圈；飛行時間 1.6～2.8 秒）
  mv_toss(mv, dt, d, dir, pl, wish) {
    wish.multiplyScalar(0.2);
    phase(mv);
    if (mv.go) {
      mv.go = false;
      this.game.mortarShot(this, this.mv2Point(pl, 0.7, 6), {
        dmg: 240 * this.dmgMul,
        im: 520 * this.dmgMul,
        R: 4.5 * MS,
      });
    }
  },
  // 突進連斬：路線預警 → 推進衝到面前 → 出刀（之後照近戰的連段）
  ms_slashRush(mv, pl) {
    this.game.fx.warnPath(this.pos.clone(), pl.pos.clone(), 3 * MS, T(mv)[1], 0xff6020);
  },
  mv_slashRush(mv, dt, d, dir, pl, wish, r) {
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      return;
    }
    if (ph === 'act') {
      wish.copy(dir);
      r.ab = true;
      if (d < this.radius + (pl.radius || 0) + 3.5 * MS) {
        if (!this.melee.active) this.fire(mv.slot, pl.center(), pl);
        mv.A = mv.t;
      }
    } else {
      // 收招的期間接著砍（連段）
      wish.copy(dir).multiplyScalar(0.5);
      if (!this.melee.active && d < this.radius + (pl.radius || 0) + 4 * MS)
        this.fire(mv.slot, pl.center(), pl);
    }
  },
  // 舉盾推進：壓低往前走、邊走邊打，正面來的傷害減半（繞到側面或背後）
  mv_bulwark(mv, dt, d, dir, pl, wish) {
    const ph = phase(mv);
    if (ph === 'wind') {
      wish.set(0, 0, 0);
      this.mvGlow(mv, mv.slot, 0x9fd8ff, 0.12, 0.7);
    } else if (ph === 'act') {
      this.guardT = 0.25;
      wish.copy(dir).multiplyScalar(d > 9 * DS ? 0.7 : 0);
      if (mv.t % 0.7 < 0.45) this.fire(mv.slot, pl.center(), pl);
      if (mv.fxT <= 0) {
        mv.fxT = 0.25;
        const c = this.center().addScaledVector(V(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)), this.radius);
        this.game.fx.flash(c, 0.9 / this.game.fx.k, 0x9fd8ff, 0.18);
      }
    }
  },
});
