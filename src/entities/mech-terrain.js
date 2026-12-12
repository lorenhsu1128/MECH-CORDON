// ============================================================
//  人形機甲的動作強化第 2b 期（docs/mech-flair-design.md）：和地形互動、改玩法的動作。
//  - 蹬牆跳：空中貼著牆按跳躍，腳踩牆面蹬出去（不用掉空中跳、回補一次；連續蹬牆一次比一次低）。
//  - 翻越：朝中等高度的障礙 QB／突擊推進時單手一撐翻過去（QB 不會被擋下來）。
//  - 落下攻擊：離地夠高時按近戰＝往下劈落，落地的衝擊波依落下的高度加強（判定只在房主／單機）。
//  - 下坡滑降：夠陡的下坡往下跑時改成側身滑降，越滑越快、貼著坡面（玩家操作的機體；動作各端依坡度自己算）。
//  開始的那一刻房主送 wk／vlt／plg 事件給客機（只是動作，位置照快照；客機自己的機體照預測）。
// ============================================================
import { clamp } from '../core/math.js';
import { airRise } from '../data/parts.js';
import { meleeMove } from '../data/melee.js';
import { targetDist } from '../world/prop-hit.js';
import { SFX } from '../audio/audio.js';
import { MechEntity } from './mech-entity.js';

// 蹬牆跳：探測的距離（機體半徑之外，舊尺度的公尺）、蹬出去的速度（舊尺度的 m/s）、連續蹬牆的高度遞減、耗能（QB 的倍率）、間隔
const WK = {
  reach: 1.6,
  push: 12,
  keep: 0.6,
  decay: 0.82,
  min: 0.45,
  en: 0.3,
  cd: 0.28,
  iF: 0.08,
  keepT: 0.35,
};
// keepT：蹬出去之後這段時間空中控制很弱（保留蹬出去的速度）
// 翻越：障礙的高度（機體身高的比例）、往前探的距離（機體半徑之外，舊尺度的公尺）、翻越的秒數、越過頂端多高
const VT = { lo: 0.2, hi: 0.72, near: 0.5, far: 3.2, T: 0.55, rise: 0.2, clear: 0.6, deep: 6 };
// 落下攻擊：最低的離地高度（舊尺度的公尺）、往下的速度、預備的秒數、傷害倍率（第一招的傷害）、
// 高度的基準（舊尺度的公尺；倍率 0.6～2.2）、衝擊波的半徑（舊尺度的公尺）
const PL = { minH: 4, v: 42, wind: 0.14, dmgK: 1.5, hRef: 7, kMin: 0.6, kMax: 2.2, r0: 4, r1: 3, land: 0.75 };
// 下坡滑降：開始／維持的坡度（tan）、往下的速度（機體速度的倍率）、最高速度、貼著坡面的最大落差（舊尺度的公尺）
const SL = { on: 0.42, off: 0.28, acc: 0.75, max: 1.65, glue: 2.4 };
const _v = new THREE.Vector3(),
  _d = new THREE.Vector3();

Object.assign(MechEntity.prototype, {
  // ================= 蹬牆跳 =================
  // 空中按跳躍（jumpMove）：旁邊有牆就蹬出去；回傳 true＝這一次按下用掉了
  wallKickTry(J) {
    if (!this.flairOn() || this.grounded || (this.wkCd > this.t && !this.remote)) return false;
    const g = this.game,
      W = g.world,
      dk = this.dk,
      P = this.stats.parts;
    const n = this.wallNormal(W);
    if (!n) return false;
    const cost = P.booster.qbCost * WK.en;
    if (this.en < cost) return false;
    this.en -= cost;
    this.enDelay = Math.max(this.enDelay, P.generator.delay * 0.5);
    this.wkN = (this.wkN || 0) + 1;
    this.wkCd = this.t + WK.cd;
    this.wkT = WK.keepT;
    // 速度：離開牆面＋保留一部分沿著牆的速度；往上照第一次空中跳，連續蹬牆遞減
    const vn = this.vel.x * n.x + this.vel.z * n.z;
    const tx = this.vel.x - vn * n.x,
      tz = this.vel.z - vn * n.z;
    this.vel.x = n.x * WK.push * dk + tx * WK.keep;
    this.vel.z = n.z * WK.push * dk + tz * WK.keep;
    const R = airRise(J, 1);
    const f = Math.max(WK.min, Math.pow(WK.decay, this.wkN - 1));
    this.riseStart(R.v * f, R.T);
    this.jumpT = 0.4;
    this.jumpHold = true;
    this.hoverMode = 0;
    this.airJumps = Math.min(J.air, (this.airJumps || 0) + 1); // 回補一次空中跳
    this.iFrames = Math.max(this.iFrames || 0, WK.iF);
    this.tutE('wallKick', { n: this.wkN });
    this.wallKickShow(n);
    if (g.net && g.net.role === 'host')
      g.netEv({ t: 'wk', i: this.id, x: +n.x.toFixed(3), z: +n.z.toFixed(3) });
    return true;
  },
  // 旁邊的牆：胸口與腰的高度往 8 個方向探；有好幾個方向碰到時取「正在往那裡移動」的那一面。回傳離開牆面的方向（水平、單位長）
  wallNormal(W) {
    if (!W || !W.hitsWorld) return null;
    const c = this.center(),
      h = (this.model && this.model.height) || 3.2 * this.dk;
    const r0 = this.radius || 1.5 * this.dk;
    const hv = Math.hypot(this.vel.x, this.vel.z);
    let best = null,
      bs = -9;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2,
        dx = Math.sin(a),
        dz = Math.cos(a);
      // 由近到遠探三個距離（薄牆：太遠的探測點會落在牆的另一邊）；胸口與腰都碰到才算牆（低矮的東西、斜坡的腳下不算）
      let near = -1;
      for (let j = 0; j < 3 && near < 0; j++) {
        const r = r0 + WK.reach * this.dk * (j + 1) * 0.34;
        let hit = 0;
        for (const y of [0.1, -0.22]) if (W.hitsWorld(_v.set(c.x + dx * r, c.y + y * h, c.z + dz * r))) hit++;
        if (hit === 2) near = j;
      }
      if (near < 0) continue;
      // 近的牆優先，同樣近時取正在往那裡移動的那一面
      const s = (hv > 0.5 ? (this.vel.x * dx + this.vel.z * dz) / hv : 0) - near;
      if (s > bs) {
        bs = s;
        best = i;
      }
    }
    if (best === null) return null;
    const a = (best / 8) * Math.PI * 2;
    return _d.set(-Math.sin(a), 0, -Math.cos(a));
  },
  // 蹬牆的動作（房主、單機、客機自己的預測與 wk 事件）：牆在機體的哪一邊
  wallKickShow(n) {
    const F = this.fla;
    if (!F) return;
    // 牆的方向（機體座標）：前＝牆在前面（蹬開後空翻）、後＝往後蹬（片段）、左右＝側面蹬（片段，鏡像）
    const wx = -n.x,
      wz = -n.z;
    const fx = -Math.sin(this.yaw),
      fz = -Math.cos(this.yaw);
    const f = wx * fx + wz * fz,
      s = wx * -fz + wz * fx; // 正＝牆在右邊
    if (f > 0.7) this.evQ = { k: 'bflip', f: 0, s: 0 };
    else if (f < -0.7) this.flairClip(F, 'wallKickB', (this.wkN || 0) % 2 === 0);
    else this.flairClip(F, 'wallKickS', s < 0);
    const g = this.game;
    const foot = this.pos.clone().addScaledVector(_v.set(wx, 0, wz), this.radius || 1.5 * this.dk);
    foot.y += 0.8 * this.dk;
    if (g && g.fx && !this.remote) {
      g.fx.chevrons(foot.clone(), _v.set(-wx, 0.4, -wz).normalize().clone(), 0xffffff);
      g.fx.dust(foot.clone(), (1.6 * (this.scale || 1)) / g.fx.k, 6);
    }
    SFX.qb(this.isPlayer ? null : this.center());
    if (this.isPlayer && g.rumble) g.rumble(0.25, 0.3, 80);
  },

  // ================= 翻越 =================
  // QB／突擊推進中（move）：往移動的方向探中等高度的障礙；一次 QB 只檢查到翻一次
  vaultTry() {
    if (this.vault || !this.grounded || !this.flairOn() || this.kick || this.melee.active) return false;
    const hv = Math.hypot(this.vel.x, this.vel.z);
    let dx, dz;
    if (this.qbT > 0 && this.qbDir.lengthSq() > 0.1) ((dx = this.qbDir.x), (dz = this.qbDir.z));
    else if (hv > 1) ((dx = this.vel.x / hv), (dz = this.vel.z / hv));
    else return false;
    const n = Math.hypot(dx, dz);
    dx /= n;
    dz /= n;
    const O = this.vaultTop(dx, dz);
    if (!O) return false;
    this.vaultGo(dx, dz, O);
    return true;
  },
  // 前方的障礙：{ top 頂端高度（絕對）, far 要往前移動多遠才完全越過（太厚的＝站上去）}；在中等高度的範圍才回傳，否則 null
  vaultTop(dx, dz) {
    const W = this.game.world,
      dk = this.dk;
    const h = (this.model && this.model.height) || 3.2 * dk;
    const r = this.radius || 1.5 * dk;
    const y0 = this.pos.y;
    for (const d of [VT.near, (VT.near + VT.far) / 2, VT.far]) {
      const px = this.pos.x + dx * (r + d * dk),
        pz = this.pos.z + dz * (r + d * dk);
      const t = this.obsTopAt(W, px, pz, y0);
      if (t === null) continue;
      const dh = t - y0;
      if (dh < VT.lo * h || dh > VT.hi * h) return null; // 太矮（走得過去）或太高（是牆：蹬牆跳）
      // 障礙的厚度：往前每 0.5 m 探到沒有障礙為止（最多 VT.deep）
      let e = d;
      while (
        e < d + VT.deep &&
        this.obsTopAt(W, this.pos.x + dx * (r + e * dk), this.pos.z + dz * (r + e * dk), y0) !== null
      )
        e += 0.5;
      const thick = e - d >= VT.deep;
      return { top: t, far: thick ? (e - VT.deep * 0.5) * dk : (r + e) * dk + r * 0.9 };
    }
    return null;
  },
  // (x, z) 上擋住機體的障礙物的頂端（方塊與有頂的圓柱；腳下 y 以上才算）
  obsTopAt(W, x, z, y) {
    let top = null;
    for (const o of W.obsAt(x, z, 0)) {
      if (o.deck) continue;
      if (o.kind === 'box') {
        if (Math.abs(x - o.x) > o.w / 2 || Math.abs(z - o.z) > o.d / 2) continue;
      } else if (o.top === undefined || Math.hypot(x - o.x, z - o.z) > o.r) continue;
      if (o.top <= y + 0.05 * this.dk) continue;
      if (top === null || o.top > top) top = o.top;
    }
    return top;
  },
  vaultGo(dx, dz, O) {
    const g = this.game,
      top = O.top;
    // 水平速度：在動作時間內越過去（太厚的站上去）；不比現在慢、不超過機體速度的 2.6 倍
    const hv = Math.max(Math.hypot(this.vel.x, this.vel.z), O.far / (VT.T * 0.8));
    // 撐地的手：右邊比較空就用左手（翻過去時身體往右甩）；交替
    this.vtN = (this.vtN || 0) + 1;
    const mirror = this.vtN % 2 === 0;
    this.vault = {
      t: 0,
      T: VT.T,
      dx,
      dz,
      top,
      sp: clamp(hv, this.stats.speed * 1.15, this.stats.speed * 2.6),
      mirror,
    };
    this.grounded = false;
    if (this.fla) this.flairClip(this.fla, 'vault', mirror);
    this.tutE('vault', {});
    SFX.qb(this.isPlayer ? null : this.center());
    if (g.net && g.net.role === 'host') g.netEv({ t: 'vlt', i: this.id, m: mirror ? 1 : 0 });
  },
  // 客機：vlt 事件（別人的機體只播動作）
  vaultShow(mirror) {
    if (this.vault && !this.vault.remote) return;
    if (this.fla) this.flairClip(this.fla, 'vault', !!mirror);
  },
  // 每格（move）：越過頂端、照方向往前
  vaultTick(dt, target) {
    const V = this.vault;
    V.t += dt;
    if (V.t >= V.T) {
      this.vault = null;
      this.vtEndT = this.t;
      return;
    }
    const dk = this.dk;
    target.set(V.dx * V.sp, 0, V.dz * V.sp);
    // 上去：VT.rise 秒內到頂端之上
    if (V.t < VT.rise) {
      const want = V.top + VT.clear * dk - this.pos.y;
      if (want > 0) this.vel.y = Math.max(this.vel.y, want / Math.max(VT.rise - V.t, 0.05));
      this.grounded = false;
      this.riseDur = 0;
    }
    this.boost = true;
  },

  // ================= 落下攻擊 =================
  // 近戰鍵（fire 的近戰起手，玩家）：離地夠高、附近沒有在空中的目標（那是空中連段）
  plungeOk(targetEnt) {
    if (!this.flairOn() || this.grounded || this.plunge || this.kick || this.vault) return false;
    const W = this.game.world;
    const gy = W.groundAt(this.pos.x, this.pos.z, this.pos.y);
    if (this.pos.y - gy < PL.minH * this.dk) return false;
    if (targetEnt && !targetEnt.dead && targetEnt.pos) {
      const t = targetEnt;
      const tAir = t.flying || (!t.grounded && t.pos.y - W.groundAt(t.pos.x, t.pos.z, t.pos.y) > 2 * this.dk);
      const d = Math.hypot(t.pos.x - this.pos.x, t.pos.z - this.pos.z);
      if (tAir && d < 9 * this.dk && Math.abs(t.pos.y - this.pos.y) < 5 * this.dk) return false;
    }
    return true;
  },
  plungeStart(slot, targetEnt) {
    const g = this.game;
    let tgt = null;
    // 鎖定的目標在下方（水平距離不超過高度的 1.3 倍）就往它落下去
    if (targetEnt && !targetEnt.dead && targetEnt.pos) {
      const dy = this.pos.y - targetEnt.pos.y,
        d = Math.hypot(targetEnt.pos.x - this.pos.x, targetEnt.pos.z - this.pos.z);
      if (dy > 0 && d < Math.max(dy * 1.3, 6 * this.dk)) tgt = targetEnt;
    }
    this.plunge = { slot, t: 0, y0: this.pos.y, tgt, mirror: slot === 'larm' };
    this.hoverMode = 0;
    this.riseDur = 0;
    this.melee.active = false;
    this.tutE('plunge', {});
    const w = this.weapons[slot];
    SFX.meleeSwing(
      w && w.def && w.def.id === 'w_fist' ? 'fist' : 'blade',
      'd',
      null,
      this.isPlayer ? null : this.center(),
    );
    if (g.net && g.net.role === 'host') g.netEv({ t: 'plg', i: this.id, s: slot === 'larm' ? 1 : 0 });
  },
  // 客機：plg 事件（開始；落地是 plgL）
  plungeShow(left) {
    if (this.plunge && !this.plunge.remote) return;
    this.plunge = { slot: left ? 'larm' : 'rarm', t: 0, y0: this.pos.y, mirror: !!left, remote: true };
  },
  // 水平：往目標落下去，沒有目標時慢慢停
  plungeTick(dt, target) {
    const P = this.plunge;
    P.t += dt;
    const dk = this.dk;
    if (P.tgt && !P.tgt.dead) {
      const tx = P.tgt.pos.x - this.pos.x,
        tz = P.tgt.pos.z - this.pos.z;
      const d = Math.hypot(tx, tz);
      const left = Math.max(0.15, (this.pos.y - P.tgt.pos.y) / (PL.v * dk)); // 還要落多久
      const sp = Math.min(d / left, 30 * dk);
      if (d > 0.01) target.set((tx / d) * sp, 0, (tz / d) * sp);
    } else target.set(this.vel.x * 0.4, 0, this.vel.z * 0.4);
    this.boost = true;
  },
  // 垂直（move 的重力之後）：預備時停在空中，之後往下衝
  plungeVert() {
    const P = this.plunge;
    this.hoverMode = 0;
    this.vel.y = P.t < PL.wind ? 1.5 * this.dk : -PL.v * this.dk;
  },
  // 落地（move 的落地之後）：衝擊波（房主／單機）、動作與特效（各端）
  plungeLand() {
    const P = this.plunge;
    this.plunge = null;
    this.plgDone = this.t;
    const g = this.game,
      dk = this.dk;
    const H = Math.max(0, P.y0 - this.pos.y);
    const k = clamp(H / (PL.hRef * dk), PL.kMin, PL.kMax);
    this.plungeLandShow(k, P.mirror);
    if (P.remote || (g.net && g.net.role === 'client')) return;
    if (g.net && g.net.role === 'host')
      g.netEv({ t: 'plgL', i: this.id, k: +k.toFixed(2), m: P.mirror ? 1 : 0 });
    // 衝擊波：半徑與傷害依高度；中心附近的被砸倒、外圈的被震開
    const w = this.weapons[P.slot];
    const d = w && w.def;
    const mv = d && d.combo ? meleeMove(d, 0) : null;
    const base = ((mv && mv.dmg) || 600) * PL.dmgK * k,
      imp = ((mv && mv.impact) || 600) * 1.6 * k;
    const R = (PL.r0 + PL.r1 * k) * dk;
    const c = this.pos.clone();
    let n = 0;
    for (const h of g.hostilesOfEnt(this)) {
      if (h.dead || h.noLock) continue;
      const dx = h.pos.x - c.x,
        dz = h.pos.z - c.z,
        dd = Math.hypot(dx, dz);
      if (dd > R + (h.radius || 1.5 * dk) || Math.abs(h.pos.y - c.y) > 5 * dk) continue;
      const fo = clamp(1 - dd / (R + (h.radius || 0)), 0.35, 1);
      const dir = dd > 0.01 ? new THREE.Vector3(dx / dd, 0, dz / dd) : new THREE.Vector3(0, 0, 1);
      const inner = dd < R * 0.45;
      h.takeDamage(
        base * fo,
        imp * fo,
        this,
        h.center(),
        dir,
        {
          kb: (inner ? 4 : 11) * dk * fo,
          lift: (inner ? 3 : 6) * dk * fo,
          stun: 0.5 + 0.3 * k,
          react: inner ? 'down' : 'blow',
          sd: 0,
          plunge: true,
        },
        d && d.id,
        d && d.attr ? d.attr : 'kin',
      );
      n++;
    }
    for (const p of g.destructiblesF(this.team)) {
      if (!p.isProp || p.dead) continue;
      if (targetDist(p, c) < R * 0.7) g.damageProp(p, base, imp, c.clone(), this, 'kin');
    }
    if (n) this.hitStopLocal(0.08 + 0.03 * k, null);
    g.fx.shockwave(c.clone().setY(c.y + 0.3 * dk), R / dk, 0xffc080, 0.45);
    this.tutE('plungeHit', { n, k });
  },
  // 落地的動作與特效（各端；plgL 事件）
  plungeLandShow(k, mirror) {
    const g = this.game;
    if (this.fla) this.flairClip(this.fla, 'plungeLand', !!mirror);
    if (!g || !g.fx) return;
    const s = this.scale || 1;
    if (g.fx.crater) g.fx.crater(this.pos.x, this.pos.y, this.pos.z, (1.6 + 1.1 * k) * s);
    if (this.mvSurf) this.mvSurf(_v.copy(this.pos), 1.2 + 0.6 * k, 1.5);
    SFX.land(this.isPlayer ? null : this.center(), 1);
    if (this.isPlayer || (g.player && this.pos.distanceTo(g.player.pos) < 30 * this.dk)) {
      g.camShake = Math.max(g.camShake || 0, 0.12 + 0.08 * k);
      if (this.isPlayer && g.rumble) g.rumble(0.8, 0.6, 180);
    }
  },
  // 客機：plgL 事件
  plungeLandEv(k, mirror) {
    if (!this.remote && this.t - (this.plgDone ?? -9) < 1.5) return; // 自己的預測已經落地、演過了
    this.plunge = null;
    this.plungeLandShow(k, mirror);
  },

  // ================= 下坡滑降 =================
  // (x, z) 的坡度：地形與坡道（不看方塊的頂端：走下方塊的邊緣不算坡）。回傳 [往下的方向 x, z, 坡度(tan)]
  slopeAt(x, z, y) {
    const W = this.game.world;
    const s = 1.2 * this.dk;
    const H = (px, pz) => Math.max(W.terrainHeight(px, pz), W.rampHeight(px, pz, y));
    const gx = (H(x + s, z) - H(x - s, z)) / (2 * s),
      gz = (H(x, z + s) - H(x, z - s)) / (2 * s);
    const m = Math.hypot(gx, gz);
    return m > 1e-4 ? [-gx / m, -gz / m, m] : [0, 0, 0];
  },
  // 每格（move，玩家操作的機體）：要不要滑；回傳往下的方向與坡度（不滑時 null）
  slideCheck(wish) {
    if (!this.flairOn() || this.vault || this.plunge || this.kick || this.melee.active) return null;
    const W = this.game.world,
      dk = this.dk;
    const surf = Math.max(
      W.terrainHeight(this.pos.x, this.pos.z),
      W.rampHeight(this.pos.x, this.pos.z, this.pos.y),
    );
    if (this.pos.y - surf > SL.glue * dk || this.jumpT > 0 || this.vel.y > 2 * dk) return null;
    const [dx, dz, m] = this.slopeAt(this.pos.x, this.pos.z, this.pos.y);
    if (m < (this.slide ? SL.off : SL.on)) return null;
    const hv = Math.hypot(this.vel.x, this.vel.z);
    const sp = this.stats.speed;
    // 往下坡移動（速度與輸入）：開始時要夠快
    const along = hv > 0.01 ? (this.vel.x * dx + this.vel.z * dz) / hv : 0;
    const wa = wish.lengthSq() > 0.05 ? (wish.x * dx + wish.z * dz) / wish.length() : 0;
    if (wa < -0.2) return null; // 往上坡推＝不滑
    if (!this.slide && (along < 0.6 || hv < sp * 0.55)) return null;
    if (this.slide && along < 0.2) return null;
    return [dx, dz, m, surf];
  },
  // 目標速度：往下坡加速（地面的一般移動之後）
  slideTick(S, target) {
    const sp = this.stats.speed;
    const k = clamp(S[2], 0, 1.2) * SL.acc;
    target.x += S[0] * sp * k;
    target.z += S[1] * sp * k;
    const t = Math.hypot(target.x, target.z),
      mx = sp * SL.max;
    if (t > mx) target.multiplyScalar(mx / t);
    if (!this.slide) {
      this.slide = true;
      this.tutE('slide', {});
    }
  },
  // 動作（flairSense，各端）：依坡度與速度決定滑降的姿勢；回傳 [權重 0～1, 滑的方向和機體正面的夾角（rad，正＝往左）]
  slideLook() {
    if (!this.grounded && !(this.slide && !this.remote)) return null;
    const hv = Math.hypot(this.vel.x, this.vel.z);
    if (hv < this.stats.speed * 0.6) return null;
    const [dx, dz, m] = this.slopeAt(this.pos.x, this.pos.z, this.pos.y);
    if (m < SL.off + 0.04) return null;
    if ((this.vel.x * dx + this.vel.z * dz) / hv < 0.55) return null;
    const a = Math.atan2(-this.vel.x, -this.vel.z) - this.yaw;
    return [clamp((m - SL.off) / 0.2, 0, 1), Math.atan2(Math.sin(a), Math.cos(a))];
  },
});
