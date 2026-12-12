// 抓取與投擲（docs/mech-flair-design.md 第 3a 期）：MechEntity 的擴充（mixin，不 export）
//   長按近戰（處決的長按）時按著方向鍵＝抓起失衡的中小型敵人（grabStart），舉起來之後往按著的方向丟出去
//   （附近那個方向有別的敵人就往它丟）；丟出去的（thrown）撞到別的敵人兩台都受傷、打飛，
//   撞到牆或地圖物件＝撞牆（mech-kick.js 的 kbWallCheck），落地＝摔倒。沒按方向鍵照舊是處決。
//   判定只在房主／單機；動作：抓的一方播片段（grabLift → grabThrow），房主送 grb／thr 事件，
//   被抓的那台的位置照快照（客機）。
import { clamp } from '../core/math.js';
import { meleeMove } from '../data/melee.js';
import { SFX } from '../audio/audio.js';
import { MechEntity } from './mech-entity.js';

// lift＝舉起來的秒數、v／up＝丟出去的水平／往上速度（舊尺度 m/s）、dmg＝撞到別的敵人時的傷害（武器第一招的倍率）、
// hitR＝撞到的判定距離（加在兩台的半徑上）、home＝往附近的敵人丟的角度（cos）與距離、kbT＝丟出去之後空中控制很弱的秒數
const GR = {
  lift: 0.45,
  v: 34,
  up: 6,
  dmg: 1.1,
  land: 0.5,
  hitR: 0.8,
  homeCos: 0.64,
  homeR: 45,
  kbT: 0.9,
  size: 1.1,
};
const _v = new THREE.Vector3(),
  _w = new THREE.Vector3();

Object.assign(MechEntity.prototype, {
  // 移動輸入的方向（move 開頭記下；長按近戰時用來決定要不要抓、往哪裡丟）
  grabWishRec(wish) {
    if (wish.x * wish.x + wish.z * wish.z > 0.09) {
      if (!this.lastWish) this.lastWish = new THREE.Vector3();
      this.lastWish.set(wish.x, 0, wish.z).normalize();
      this.lastWishT = this.t;
    }
  },
  // 現在按著方向鍵嗎（最近 0.1 秒內有移動輸入）
  grabDirHeld() {
    return !!this.lastWish && this.t - (this.lastWishT ?? -9) < 0.1;
  },
  // 抓得起來的對象：中小型（身高不超過自己的 1.1 倍、不是重裝），Boss、部位、目標物、物件不行
  grabOk(t) {
    if (!t || t.dead || t.isBoss || t.isProp || t.decoy || t.grabbedBy || t.thrown) return false;
    if (['part', 'objective', 'convoy', 'holo', 'bld'].includes(t.ai)) return false;
    const m = t.model || {},
      mh = (this.model && this.model.height) || 3.2 * this.dk;
    const hh = m.height || (t.radius || 1.5 * this.dk) * 2;
    if (hh > mh * GR.size) return false;
    if (String(t.etype || '').startsWith('mauler')) return false;
    if (t.stats && this.stats && t.stats.weight > this.stats.weight * 1.6) return false;
    return true;
  },
  // 長按近戰（meleeHeld）：按著方向鍵而且抓得起來＝抓；回傳 true＝抓了（不處決）
  grabTry(slot, tg) {
    const g = this.game;
    if (
      (g.tut && !g.tut.L.flair) ||
      !this.flairOn ||
      !this.flairOn() ||
      !this.grabDirHeld() ||
      !this.grabOk(tg)
    )
      return false;
    if (!this.kickOk || !this.kickOk() || !this.model.arms) return false;
    this.grabStart(slot, tg);
    return true;
  },
  grabStart(slot, tg) {
    const g = this.game;
    this.meleeEnd();
    this.plunge = null; // 落下攻擊中長按＝改成這個
    this.vault = null;
    this.meleeResume = null;
    this.kick = null;
    this.vel.set(0, 0, 0);
    // 面向目標
    const dx = tg.pos.x - this.pos.x,
      dz = tg.pos.z - this.pos.z;
    if (dx * dx + dz * dz > 1e-4) this.yaw = this.aimYaw = Math.atan2(-dx, -dz);
    const mirror = slot === 'larm';
    this.grab = { tg, slot, t: 0, y0: tg.pos.clone(), mirror };
    tg.grabbedBy = this;
    tg.grabNoPush = tg.noPush; // 舉著的時候不和抓的一方互相推擠（separateMechs）
    tg.noPush = true;
    tg.vel.set(0, 0, 0);
    tg.staggerT = Math.max(tg.staggerT, GR.lift + 1.2);
    tg.reactSet('held', GR.lift + 0.3, 0);
    this.iFrames = Math.max(this.iFrames, GR.lift + 0.1);
    this.grabShow(mirror);
    this.tutE('grab', {});
    this.hitStopLocal(0.06, tg);
    if (this.isPlayer) g.flashMsg('抓取', 0xffd040, 0.8);
    SFX.stagger(this.isPlayer ? null : this.center());
    if (g.net && g.net.role === 'host') g.netEv({ t: 'grb', i: this.id, k: tg.id, m: mirror ? 1 : 0 });
  },
  // 抓的動作（各端；客機的自己的機體也鎖住移動）
  grabShow(mirror) {
    if (this.fla) this.flairClip(this.fla, 'grabLift', !!mirror);
    if (this.remote || (this.game.net && this.game.net.role === 'client')) this.grabLockT = GR.lift;
  },
  // 舉起的地方（目標的腳底）：頭頂上方、稍微往前
  grabHoldPos(out, tg, k) {
    const h = (this.model && this.model.height) || 3.2 * this.dk;
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    const th = (tg.model && tg.model.height) || h * 0.6;
    out.set(
      this.pos.x + fx * this.radius * 0.7,
      this.pos.y + h * 0.95 - th * 0.35,
      this.pos.z + fz * this.radius * 0.7,
    );
    return k < 1 ? out.lerp(_w.copy(this.grab.y0), 1 - k) : out;
  },
  // 每格（move，房主／單機）：不移動、舉起來、轉向要丟的方向，時間到就丟
  grabTick(dt, target) {
    const G = this.grab,
      tg = G.tg;
    target.set(0, 0, 0);
    this.vel.x = this.vel.z = 0;
    if (!tg || tg.dead || tg.grabbedBy !== this || this.staggerT > 0 || this.dead) return this.grabDrop();
    G.t += dt;
    // 丟的方向：按著的方向鍵（沒按＝正前方）；那附近有別的敵人就往它丟
    const dir = this.grabDir(_v);
    // 舉起來的時候慢慢轉向丟的方向（往後丟＝甩一圈）
    const want = Math.atan2(-dir.x, -dir.z);
    let dy = want - this.yaw;
    dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    const k = clamp(G.t / (GR.lift * 0.6), 0, 1);
    if (k >= 1) this.yaw += dy * Math.min(1, dt * 10);
    this.aimYaw = this.yaw;
    this.grabHoldPos(tg.pos, tg, k);
    tg.vel.set(0, 0, 0);
    tg.yaw = this.yaw + Math.PI;
    if (tg.model && tg.model.group) tg.model.group.position.copy(tg.pos);
    if (G.t >= GR.lift) this.grabThrow(dir);
  },
  grabDir(out) {
    const g = this.game,
      G = this.grab;
    // 抓著的期間最後按的方向（放開方向鍵之後照舊；一開始就是抓的時候按著的方向）
    if (this.grabDirHeld()) G.wd = (G.wd || new THREE.Vector3()).copy(this.lastWish);
    if (G.wd) out.copy(G.wd);
    else out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw));
    // 往附近那個方向的敵人丟
    let best = null,
      bs = GR.homeCos;
    for (const h of g.hostilesOfEnt(this)) {
      if (h === G.tg || h.dead || h.isProp || h.decoy) continue;
      const dx = h.pos.x - this.pos.x,
        dz = h.pos.z - this.pos.z,
        d = Math.hypot(dx, dz);
      if (d < 2 * this.dk || d > GR.homeR * this.dk) continue;
      const c = (dx * out.x + dz * out.z) / d - (d / (GR.homeR * this.dk)) * 0.1;
      if (c > bs) ((bs = c), (best = h));
    }
    if (best) out.set(best.pos.x - this.pos.x, 0, best.pos.z - this.pos.z).normalize();
    G.aim = best;
    return out;
  },
  // 丟出去（房主／單機）
  grabThrow(dir) {
    const g = this.game,
      G = this.grab,
      tg = G.tg,
      dk = this.dk;
    this.grab = null;
    tg.grabbedBy = null;
    tg.noPush = tg.grabNoPush;
    const d = this.weapons[G.slot] && this.weapons[G.slot].def;
    const st = d && d.type === 'melee' ? meleeMove(d, 0) : { dmg: 600 };
    const base = (st.dmg || 600) * GR.dmg;
    tg.thrown = { by: this, t: 0, dmg: base, hit: [], wid: d ? d.id : null };
    tg.takeDamage(
      base * 0.3,
      400,
      this,
      tg.center(),
      dir.clone(),
      { kb: 0, react: 'launch', sd: 1 },
      d ? d.id : undefined,
      'kin',
    );
    if (tg.dead) return void (tg.thrown = null);
    tg.vel.set(dir.x * GR.v * dk, GR.up * dk, dir.z * GR.v * dk);
    tg.grounded = false;
    tg.kbT = GR.kbT;
    tg.kbFrom = this;
    tg.staggerT = Math.max(tg.staggerT, 1.2);
    this.grabThrowShow(G.mirror);
    this.tutE('throw', { tgt: tg, aim: G.aim || null });
    this.hitStopLocal(0.05, tg);
    if (this.isPlayer) {
      g.camShake = Math.max(g.camShake || 0, 0.12);
      if (g.rumble) g.rumble(0.5, 0.4, 100);
    }
    if (g.net && g.net.role === 'host') g.netEv({ t: 'thr', i: this.id, m: G.mirror ? 1 : 0 });
  },
  grabThrowShow(mirror) {
    if (this.fla) this.flairClip(this.fla, 'grabThrow', !!mirror);
    this.grabLockT = 0;
    SFX.meleeSwing('fist', 'h', null, this.isPlayer ? null : this.center());
    this.game.fx.dust(this.pos.clone(), (1.6 * (this.scale || 1)) / this.game.fx.k, 6);
  },
  // 抓到一半被打斷（失衡、目標不見了）：放下來
  grabDrop() {
    const G = this.grab;
    this.grab = null;
    if (G && G.tg && G.tg.grabbedBy === this) {
      G.tg.grabbedBy = null;
      G.tg.noPush = G.tg.grabNoPush;
      G.tg.vel.set(0, 0, 0);
    }
    if (this.fla && this.fla.pc && this.fla.pc.key === 'grabLift') this.fla.pc = null;
  },
  // 被抓住的一方（move 的開頭）：位置由抓的一方決定，自己不移動；回傳 true＝這一格只更新姿勢
  heldTick() {
    const b = this.grabbedBy;
    if (!b || b.dead || !((b.grab && b.grab.tg === this) || (b.sxe && b.sxe.tg === this))) {
      this.grabbedBy = null;
      this.noPush = this.grabNoPush;
      return false;
    }
    this.vel.set(0, 0, 0);
    this.grounded = false;
    return true;
  },
  // 被丟出去的一方（move 的碰撞之後；房主／單機）：撞到別的敵人、落地
  thrownTick(dt) {
    const T = this.thrown,
      g = this.game;
    T.t += dt;
    if (g.net && g.net.role === 'client') return;
    const by = T.by && !T.by.dead ? T.by : null;
    const sp = Math.hypot(this.vel.x, this.vel.z);
    if (by && sp > 6 * this.dk) {
      const c = this.center();
      for (const h of g.hostilesOfEnt(by)) {
        if (h === this || h.dead || h.isProp || T.hit.includes(h)) continue;
        const r = (this.radius || 1.5 * this.dk) + (h.radius || 1.5 * this.dk) + GR.hitR * this.dk;
        const hc = h.center();
        if (Math.hypot(hc.x - c.x, hc.z - c.z) > r || Math.abs(hc.y - c.y) > r * 1.2) continue;
        T.hit.push(h);
        const dir = _v.set(this.vel.x, 0, this.vel.z).normalize().clone();
        const k = clamp(sp / (GR.v * this.dk), 0.5, 1.2);
        h.takeDamage(
          T.dmg * k,
          900 * k,
          by,
          hc.clone(),
          dir,
          { kb: 14, lift: 0.5, react: 'blow' },
          T.wid ?? undefined,
          'kin',
        );
        this.takeDamage(
          T.dmg * 0.6 * k,
          300,
          by,
          c.clone(),
          dir.clone().negate(),
          { kb: 0, react: 'blow' },
          T.wid ?? undefined,
          'kin',
        );
        this.vel.x *= 0.35;
        this.vel.z *= 0.35;
        g.fx.meleeHit(c.clone().lerp(hc, 0.5), 0xffb060, true, dir);
        g.popDamage(hc.clone(), '撞擊', false, true, false, 0, h.id);
        SFX.land(c, 1);
        if (by.isPlayer) {
          g.camShake = Math.max(g.camShake || 0, 0.22);
          if (g.rumble) g.rumble(0.8, 0.5, 160);
        }
        if (by.tutE) by.tutE('throwHit', { tgt: h });
        if (this.dead) return void (this.thrown = null);
      }
    }
    // 落地：摔一下
    if (this.grounded && T.t > 0.15) {
      this.thrown = null;
      if (!this.dead && by) {
        this.takeDamage(
          T.dmg * GR.land * 0.4,
          200,
          by,
          this.center(),
          null,
          { kb: 0, react: 'down' },
          T.wid ?? undefined,
          'kin',
        );
        this.hitStunT = Math.max(this.hitStunT || 0, 0.6);
      }
      g.fx.dust(this.pos.clone(), (2 * (this.scale || 1)) / g.fx.k, 10);
      SFX.land(this.isPlayer ? null : this.center(), 1);
    } else if (T.t > 2) this.thrown = null;
  },
});
