// 拼刀僵持與情境處決（docs/mech-flair-design.md 第 3b 期）：MechEntity 的擴充（mixin，不 export）
//   拼刀：玩家和敵對機甲（具名 AC、精英、機甲型的 Boss）同時出刀、刀打到對方時定格互推（clash），
//     玩家連按近戰把量表推滿＝贏（對方失衡、被推開），被推到底＝輸（自己被彈開、受傷），時間到＝兩邊彈開。
//   情境處決（sx）：處決的長按時依位置換成 背後（從背後抓住刺穿）、空中（踩在對方身上）、靠牆（按在牆上打），
//     不看武器；一般的處決照舊（5 種依武器）。
//   判定只在房主／單機；房主送 clsh／clshE／sxs 事件，動作各端照片段播，位置照快照。
import { clamp } from '../core/math.js';
import { meleeMove, EXEC_ACE_K, EXEC_HEAL } from '../data/melee.js';
import { SFX } from '../audio/audio.js';
import { MechEntity } from './mech-entity.js';

// T＝最長秒數、press＝每按一下推多少、drain＝對方每秒推回多少（Boss 另外 ×boss）、gap＝兩台的距離（倍 dk）
const CL = { T: 2.6, press: 0.085, drain: 0.3, boss: 1.3, gap: 2.6, cd: 5, spark: 0.18 };
// 情境處決：秒數與出手的時間點（比例；最後一個＝最後一擊）
const SX = {
  back: { T: 1.15, hits: [0.33, 0.78], name: '背後' },
  air: { T: 1.0, hits: [0.3, 0.68], name: '踩踏' },
  wall: { T: 1.15, hits: [0.38, 0.8], name: '壁咚' },
};
const _v = new THREE.Vector3();

Object.assign(MechEntity.prototype, {
  // ================= 拼刀僵持 =================
  // 拼得起來的敵人：機甲（人形）的具名 AC、精英、敵對 AC、機甲型 Boss
  clashOk(e) {
    if (!e || e.dead || e.opts.modelKind || e.isProp || e.ai === 'part') return false;
    const m = e.model;
    if (!m || m.vehicle || !(m.type === 'biped' || m.type === 'reverse')) return false;
    return !!(e.ace || e.ai === 'ac' || e.isElite || e.isBoss);
  },
  // 近戰打到 t 的那一刻（updateMelee，房主／單機）：t 也正在對我出刀＝拼刀
  clashTry(t) {
    const g = this.game;
    if (!this.flairOn || !this.flairOn() || g.pvp || (g.tut && !g.tut.L.flair) || this.clash || t.clash)
      return false;
    const P = this.pilotEnt() ? this : t.pilotEnt() ? t : null;
    const E = P === this ? t : this;
    if (!P || P.pilotEnt() === E.pilotEnt() || !this.clashOk(E)) return false;
    if ((P.clashCd || 0) > P.t) return false;
    const tm = t.melee;
    if (!tm || !tm.active || tm.exec || (tm.target && tm.target !== this)) return false;
    const td = t.weapons[tm.slot] && t.weapons[tm.slot].def;
    if (!td || td.type !== 'melee') return false;
    // 對方的這一刀還沒揮完（同時出刀）
    const st = meleeMove(td, tm.stage);
    if (tm.t / Math.max(st.dur, 0.05) > 0.85) return false;
    this.clashStart(P, E);
    return true;
  },
  clashStart(P, E) {
    const g = this.game;
    const C = { a: P, b: E, t: 0, k: 0.5, sp: 0, T: CL.T };
    for (const x of [P, E]) {
      x.meleeEnd();
      x.meleeResume = null;
      x.kick = null;
      x.clash = C;
      x.vel.set(0, 0, 0);
    }
    P.clashCd = P.t + CL.cd;
    // 面對面、隔開一點
    const d = _v.set(E.pos.x - P.pos.x, 0, E.pos.z - P.pos.z);
    if (d.lengthSq() < 1e-4) d.set(-Math.sin(P.yaw), 0, -Math.cos(P.yaw));
    d.normalize();
    C.dir = d.clone();
    C.mid = P.pos.clone().lerp(E.pos, 0.5);
    P.yaw = P.aimYaw = Math.atan2(-d.x, -d.z);
    E.yaw = E.aimYaw = Math.atan2(d.x, d.z);
    P.iFrames = Math.max(P.iFrames || 0, CL.T + 0.3);
    E.hitStunT = Math.max(E.hitStunT || 0, 0.2);
    for (const x of [P, E]) x.clashShow();
    P.tutE('clash', { tgt: E });
    if (P.isPlayer) g.flashMsg('拼刀 — 連按近戰！', 0xffd040, 1.4);
    SFX.clash && SFX.clash(P.isPlayer ? null : C.mid.clone());
    g.fx.meleeHit(C.mid.clone().setY(P.center().y), 0xffe0a0, true, d.clone());
    if (g.net && g.net.role === 'host') g.netEv({ t: 'clsh', a: P.id, b: E.id });
  },
  // 拼刀的動作（各端）
  clashShow() {
    if (this.fla) this.flairClip(this.fla, 'clashLock', false);
    const g = this.game;
    if (this.remote || (g.net && g.net.role === 'client')) this.grabLockT = CL.T + 0.2;
  },
  // 長按近戰的那一邊（meleeHeld）：按下的那一格＝推一下
  clashPress() {
    const C = this.clash;
    if (!C || C.a !== this) return;
    C.k += CL.press;
    C.sp = 0.06; // 往前推的動畫
    if (this.isPlayer && this.game.rumble) this.game.rumble(0.25, 0.2, 40);
  },
  // 每格（move，兩台都會呼叫；只有玩家那一邊推進量表）
  clashTick(dt, target) {
    const C = this.clash;
    target.set(0, 0, 0);
    this.vel.x = this.vel.z = 0;
    const P = C.a,
      E = C.b;
    if (P.dead || E.dead || P.clash !== C || E.clash !== C) {
      if (this === P) return this.clashEnd(0);
      return void (this.clash = null); // 對方那邊（敵人）只清掉自己的
    }
    if (this === E) {
      E.hitStunT = Math.max(E.hitStunT || 0, 0.15); // 不跑自己的攻擊
      return;
    }
    const g = this.game;
    C.t += dt;
    C.k -= dt * CL.drain * (E.isBoss ? CL.boss : 1) * (E.ace || E.isBoss ? 1.1 : 1);
    if (C.sp > 0) C.sp -= dt;
    // 位置：量表決定交鋒點往哪邊偏
    const gap = CL.gap * this.dk;
    const off = (C.k - 0.5) * 1.2 * this.dk;
    const mid = _v.copy(C.mid).addScaledVector(C.dir, off);
    P.pos.x = mid.x - C.dir.x * gap * 0.5;
    P.pos.z = mid.z - C.dir.z * gap * 0.5;
    E.pos.x = mid.x + C.dir.x * gap * 0.5;
    E.pos.z = mid.z + C.dir.z * gap * 0.5;
    E.vel.set(0, 0, 0);
    // 火花
    C.fx = (C.fx || 0) - dt;
    if (C.fx <= 0) {
      C.fx = CL.spark;
      g.fx.sparks && g.fx.sparks(mid.clone().setY(P.center().y + 0.2 * this.dk), 6);
      SFX.meleeHit(false, P.isPlayer ? null : mid.clone(), 'n', 'blade', 0);
    }
    if (P === g.player) this.clashHud(C); // 本機操作的機體（實驗室的展示 isPlayer 不一定是 true）
    if (C.k >= 1) this.clashEnd(1);
    else if (C.k <= 0) this.clashEnd(-1);
    else if (C.t >= C.T) this.clashEnd(0);
  },
  // 結束：w＝1 玩家贏、−1 輸、0 時間到（兩邊彈開）
  clashEnd(w) {
    const C = this.clash;
    if (!C) return;
    const g = this.game,
      P = C.a,
      E = C.b,
      dk = this.dk;
    P.clash = E.clash = null;
    P.iFrames = Math.min(P.iFrames || 0, 0.3);
    const d = C.dir;
    if (!P.dead && !E.dead) {
      if (w > 0) {
        E.takeDamage(600, 0, P, E.center(), d.clone(), { kb: 14, react: 'blow' }, undefined, 'kin');
        E.staggerT = Math.max(E.staggerT || 0, 1.6);
        E.acs = 0;
        P.iFrames = Math.max(P.iFrames || 0, 0.5);
        if (P.isPlayer) g.flashMsg('拼刀 — 勝', 0xffd040, 1);
        g.popDamage(E.center(), 'BREAK', false, true, false, 0, E.id);
      } else if (w < 0) {
        const ed = E.weapons[E.melee.slot || 'rarm'];
        const dm = ed && ed.def.type === 'melee' ? meleeMove(ed.def, 0).dmg * 0.6 : 800;
        P.iFrames = 0;
        P.takeDamage(dm, 900, E, P.center(), d.clone().negate(), { kb: 12, react: 'blow' }, undefined, 'kin');
        if (P.isPlayer) g.flashMsg('拼刀 — 敗', 0xff6040, 1);
      } else {
        P.vel.addScaledVector(d, -10 * dk);
        E.vel.addScaledVector(d, 10 * dk);
      }
    }
    P.clashShowEnd(w > 0 ? 'win' : w < 0 ? 'lose' : 'even');
    E.clashShowEnd(w > 0 ? 'lose' : w < 0 ? 'win' : 'even');
    g.fx.meleeHit(P.center().lerp(E.center(), 0.5), 0xffe0a0, true, d.clone());
    if (P.isPlayer) g.camShake = Math.max(g.camShake || 0, 0.25);
    const el = document.getElementById('clashBar');
    if (el) el.remove();
    P.tutE('clashEnd', { w });
    if (g.net && g.net.role === 'host') g.netEv({ t: 'clshE', a: P.id, b: E.id, w });
  },
  // 結束的動作（各端）：贏＝往前推出去、輸＝被彈回、平手＝往後退
  clashShowEnd(r) {
    this.grabLockT = 0;
    if (this.fla) {
      if (r === 'win') this.flairClip(this.fla, 'clashPush', false);
      else this.flairClip(this.fla, 'kickRecoil', false);
    }
  },
  // 量表（玩家）：畫面下方中央
  clashHud(C) {
    let el = document.getElementById('clashBar');
    if (!el) {
      el = document.createElement('div');
      el.id = 'clashBar';
      el.innerHTML = '<b>拼刀</b><i><span></span></i><em>連按近戰</em>';
      const ui = document.getElementById('ui') || document.body;
      ui.appendChild(el);
    }
    const s = el.querySelector('span');
    if (s) s.style.width = Math.round(clamp(C.k, 0, 1) * 100) + '%';
  },

  // ================= 情境處決 =================
  // 處決的長按（meleeHeld）：依位置挑情境處決；回傳 true＝做了
  sxTry(slot, tg) {
    const g = this.game;
    if (
      (g.tut && !g.tut.L.flair) ||
      !this.flairOn ||
      !this.flairOn() ||
      !this.kickOk ||
      !this.kickOk() ||
      !this.model.arms
    )
      return false;
    const k = this.sxKind(tg);
    if (!k) return false;
    this.sxStart(slot, tg, k);
    return true;
  },
  sxKind(tg) {
    const W = this.game.world,
      dk = this.dk;
    // 空中：自己在目標上方
    if (!this.grounded && this.pos.y - tg.pos.y > 1.5 * dk) return 'air';
    if (!this.grounded && this.sxAirY != null && this.sxAirY - tg.pos.y > 1.5 * dk) return 'air'; // 開始長按時在上方
    const dx = tg.pos.x - this.pos.x,
      dz = tg.pos.z - this.pos.z,
      L = Math.hypot(dx, dz) || 1;
    // 背後：目標面向的反方向
    const fx = -Math.sin(tg.yaw),
      fz = -Math.cos(tg.yaw);
    if ((dx * fx + dz * fz) / L > 0.5) return 'back';
    // 靠牆：目標後面（從我看過去）有牆
    if (W && W.hitsWorld) {
      const c = tg.center(),
        r = tg.radius || 1.5 * dk;
      for (const s of [1.2, 2.2, 3.2]) {
        if (W.hitsWorld(_v.set(c.x + (dx / L) * (r + s * dk), c.y, c.z + (dz / L) * (r + s * dk)))) {
          this.sxWallD = r + s * dk;
          return 'wall';
        }
      }
    }
    return null;
  },
  sxStart(slot, tg, k) {
    const g = this.game,
      S = SX[k];
    this.meleeEnd();
    this.plunge = null; // 落下攻擊中長按＝改成這個
    this.vault = null;
    this.meleeResume = null;
    this.kick = null;
    this.vel.set(0, 0, 0);
    tg.vel.set(0, 0, 0);
    const dx = tg.pos.x - this.pos.x,
      dz = tg.pos.z - this.pos.z,
      L = Math.hypot(dx, dz) || 1;
    const dir = new THREE.Vector3(dx / L, 0, dz / L);
    this.sxe = { k, tg, slot, t: 0, T: S.T, n: 0, dir, p0: tg.pos.clone(), wd: this.sxWallD || 0 };
    tg.grabbedBy = this;
    tg.grabNoPush = tg.noPush;
    tg.noPush = true;
    tg.staggerT = Math.max(tg.staggerT, S.T + 0.4);
    tg.execBy = this.id;
    tg.reactSet('held', S.T + 0.3, 0);
    this.iFrames = Math.max(this.iFrames, S.T + 0.2);
    this.yaw = this.aimYaw = Math.atan2(-dir.x, -dir.z);
    if (k === 'back')
      tg.yaw = tg.aimYaw = this.yaw; // 背對著我
    else tg.yaw = tg.aimYaw = this.yaw + Math.PI;
    this.sxShow(k);
    this.tutE('exec', { sx: k });
    this.hitStopLocal(0.08, tg);
    if (this.isPlayer) g.flashMsg('處決 — ' + S.name, 0xffd040, 1.2);
    SFX.stagger(this.isPlayer ? null : this.center());
    if (g.net && g.net.role === 'host') g.netEv({ t: 'sxs', i: this.id, k });
  },
  sxShow(k) {
    if (this.fla) this.flairClip(this.fla, 'sx_' + k, false);
    const g = this.game;
    if (this.remote || (g.net && g.net.role === 'client')) this.grabLockT = SX[k].T;
  },
  // 每格（move，房主／單機）：位置、出手
  sxTick(dt, target) {
    const X = this.sxe,
      tg = X.tg,
      dk = this.dk;
    target.set(0, 0, 0);
    this.vel.x = this.vel.z = 0;
    if (!tg || tg.dead || tg.grabbedBy !== this) return this.sxEnd();
    X.t += dt;
    const ph = X.t / X.T,
      d = X.dir;
    const r = (this.radius || 1.5 * dk) + (tg.radius || 1.5 * dk);
    if (X.k === 'back') {
      // 貼在背後
      tg.pos.x = X.p0.x;
      tg.pos.z = X.p0.z;
      this.pos.x = tg.pos.x - d.x * r * 0.55;
      this.pos.z = tg.pos.z - d.z * r * 0.55;
    } else if (X.k === 'wall') {
      // 把目標推到牆上
      const k = clamp(ph / 0.25, 0, 1);
      const wd = Math.max(0, X.wd - (tg.radius || 1.5 * dk));
      tg.pos.x = X.p0.x + d.x * wd * k;
      tg.pos.z = X.p0.z + d.z * wd * k;
      this.pos.x = tg.pos.x - d.x * r * 0.6;
      this.pos.z = tg.pos.z - d.z * r * 0.6;
    } else {
      // 空中：站在目標身上，最後一擊之後蹬開
      tg.pos.x = X.p0.x;
      tg.pos.z = X.p0.z;
      if (X.n < SX.air.hits.length) {
        const th = (tg.model && tg.model.height) || 3 * dk;
        const k = clamp(ph / 0.2, 0, 1);
        this.pos.x += (tg.pos.x - this.pos.x) * k;
        this.pos.z += (tg.pos.z - this.pos.z) * k;
        this.pos.y += (tg.pos.y + th * 0.85 - this.pos.y) * Math.min(1, k * 2);
        this.vel.y = 0;
        this.grounded = false;
      }
    }
    tg.vel.set(0, 0, 0);
    if (tg.model && tg.model.group) tg.model.group.position.copy(tg.pos);
    const hits = SX[X.k].hits;
    while (X.n < hits.length && ph >= hits[X.n]) {
      X.n++;
      this.sxHit(X.n === hits.length);
      if (!this.sxe) return;
    }
    if (X.t >= X.T) this.sxEnd();
  },
  sxHit(last) {
    const g = this.game,
      X = this.sxe,
      tg = X.tg;
    const d = this.weapons[X.slot] && this.weapons[X.slot].def;
    const hp = tg.center().lerp(this.center(), 0.3);
    const ace = tg.ace || tg.ai === 'ac' || tg.isElite;
    const dmg = last ? (ace ? tg.maxHp * EXEC_ACE_K : tg.hp + tg.maxHp) : tg.maxHp * 0.04;
    tg.takeDamage(
      dmg,
      0,
      this,
      hp,
      X.dir.clone(),
      {
        kb: 0,
        lift: 0,
        exec: true,
        finisher: last,
        react: last ? (X.k === 'air' ? 'down' : 'blow') : 'light',
        sd: 1,
      },
      d ? d.id : undefined,
      'none',
    );
    g.fx.meleeHit(hp, (d && d.color) || 0xffd090, last, X.dir.clone(), {
      sw: last ? 'v' : 't',
      s: last ? 0.12 : 0.05,
    });
    if (last) g.fx.star(hp, 2.2, (d && d.color) || 0xffd090);
    if (X.k === 'wall' && last) {
      // 牆一起受損
      for (const p of g.destructiblesF('player')) {
        if (!p.isProp || p.dead) continue;
        if (p.pos && p.pos.distanceTo(tg.pos) < (tg.radius || 1.5 * this.dk) + 4 * this.dk)
          g.damageProp(p, 1500, 1500, hp.clone(), this, 'kin');
      }
      g.fx.dust(tg.center(), (2.4 * (this.scale || 1)) / g.fx.k, 12);
    }
    this.hitStopLocal(last ? 0.12 : 0.05, tg);
    if (this.isPlayer) {
      g.camShake = Math.max(g.camShake || 0, last ? 0.34 : 0.16);
      if (g.rumble) g.rumble(last ? 1 : 0.6, last ? 0.9 : 0.4, last ? 360 : 120);
    }
    SFX.meleeHit(last, this.isPlayer ? null : hp, 'e', 'fist', last ? 3 : 1);
    if (!last) return;
    this.tutE('execKill', { kill: tg.dead, sx: X.k });
    if (!tg.dead) tg.staggerT = Math.max(tg.staggerT, 0.6);
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * EXEC_HEAL);
    this.en = this.enMax;
    if (g.spawnPickup && g.world && !g.pvp && !g.lab) {
      const [x, z] = g.world.nearSolid ? g.world.nearSolid(tg.pos.x, tg.pos.z) : [tg.pos.x, tg.pos.z];
      g.spawnPickup('ammo', new THREE.Vector3(x, g.world.groundAt(x, z, tg.pos.y + 1) + 0.6, z));
    }
    if (X.k === 'air') {
      // 蹬開
      this.vel.y = 14 * this.dk;
      this.vel.x = -X.dir.x * 6 * this.dk;
      this.vel.z = -X.dir.z * 6 * this.dk;
    }
    if (this.team === 'player' && !g.pvp && this.flairFinish && X.k !== 'air') this.flairFinish('exec');
  },
  sxEnd() {
    const X = this.sxe;
    this.sxe = null;
    if (X && X.tg && X.tg.grabbedBy === this) {
      X.tg.grabbedBy = null;
      X.tg.noPush = X.tg.grabNoPush;
    }
  },
});
