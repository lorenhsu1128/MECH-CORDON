// ============================================================
//  Game 擴充：垂直主題的深層的環境事件（2026-12-03，world/deep.js 的 hz）
//  主線（含自由出擊的作戰設定）深層的區段：每隔一陣子在玩家附近（偏向他移動的方向）出現預警圈，
//  時間到依主題落石／蒸氣噴發／漏電／海水倒灌／燃料起火——圈裡的機體（敵我都算，敵人被打倒算環境擊殺）受傷。
//  越深越頻繁、第 2 層以後一次兩處。Boss、補給、空戰、大型兵器的區段不發生。
//  只在房主／單機判定；預警圈以 warn 事件、特效以會轉送的 fx 給客機。
// ============================================================
import { SFX } from '../audio/audio.js';
import { clamp } from '../core/math.js';
import { MS } from '../core/scale.js';
import { DEEP_HZ, DEEP_MAX, DEEP_NO_HZ } from '../world/deep.js';
import { targetDist } from '../world/prop-hit.js';
import { Game } from './game.js';

const GAP = [15, 22]; // 第 1 層的間隔（秒），越深越短

const rr = (a, b) => a + Math.random() * (b - a);

Object.assign(Game.prototype, {
  // 這一段有沒有深層的環境事件（房主／單機）
  deepHzOn() {
    const w = this.world;
    if (!w || !w.deep || !this.camp || this.state !== 'play') return null;
    if (this.net && this.net.role === 'client') return null;
    if (DEEP_NO_HZ.has(this.campSegType())) return null;
    return DEEP_HZ[w.deep.hz] || null;
  },
  // 主迴圈（任務中）每格
  deepTick(dt) {
    const H = this.deepHzOn();
    if (!H) {
      this.deepT = undefined;
      return;
    }
    const n = Math.min(this.world.depth, DEEP_MAX);
    if (this.deepT === undefined) this.deepT = rr(8, 12); // 開場先等一下
    this.deepT -= dt;
    if (this.deepT > 0) return;
    this.deepT = rr(GAP[0], GAP[1]) / (1 + 0.3 * (n - 1));
    const pl = (this.players && this.players.length ? this.players : [this.player]).filter(
      (p) => p && !p.dead,
    );
    if (!pl.length) return;
    const cnt = n >= 2 ? 2 : 1;
    for (let i = 0; i < cnt; i++) {
      const t = pl[Math.floor(Math.random() * pl.length)];
      // 落在他移動的前方附近（站著不動就在身邊）：看到預警圈要閃
      const a = Math.random() * Math.PI * 2,
        d = rr(i ? 10 : 0, i ? 22 : 9) * MS;
      const p = t.pos.clone().addScaledVector(t.vel, H.lead * 0.5);
      p.x += Math.cos(a) * d;
      p.z += Math.sin(a) * d;
      this.deepEvent(H, p);
    }
  },
  // 一次事件：預警 → H.lead 秒後發生（測試也直接呼叫）
  deepEvent(H, p0) {
    const w = this.world;
    if (w.isVoid && w.isVoid(p0.x, p0.z)) return false;
    const p = p0.clone();
    p.y = w.groundAt(p.x, p.z, p.y + 3 * MS);
    const R = H.R * MS;
    this.fx.warnCircle(p, R, H.lead, H.color);
    this.netEv({ t: 'warn', p: p.toArray().map((x) => +x.toFixed(2)), R, dl: H.lead });
    this.deepPre(H, p, R);
    this.later(H.lead, () => this.deepHit(H, p, R));
    this.deepN = (this.deepN || 0) + 1;
    return true;
  },
  // 預警中的徵兆（會轉送的特效）
  deepPre(H, p, R) {
    const fx = this.fx,
      top = p.clone();
    top.y += 3 * MS;
    if (H === DEEP_HZ.rock)
      fx.streaks(top.setY(p.y + 14 * MS), 10, 0xb0a090, 6, 0.8, 4); // 頭上掉下來的碎石
    else if (H === DEEP_HZ.steam) fx.smoke(p.clone(), 0.8, 0xdfe6ee, 1.2, 2);
    else if (H === DEEP_HZ.spark) fx.arc(top, 1.2, H.color);
    else if (H === DEEP_HZ.surge) fx.streaks(p.clone().setY(p.y + 0.5 * MS), 8, H.color, 8, 0.5, 20);
    else if (H === DEEP_HZ.fuel) fx.smoke(p.clone(), 0.9, 0x4a3a30, 1.4, 1.5);
  },
  // 發生：特效與音效（會轉送）、圈裡的機體受傷（房主）
  deepHit(H, p, R) {
    if (!this.world || this.state !== 'play') return;
    const fx = this.fx,
      K = fx.k,
      c = p.clone();
    c.y += 1 * MS;
    if (H === DEEP_HZ.rock) {
      fx.explosion(c, (R * 0.5) / K, 0xc8a070, false);
      fx.dust(p.clone(), R / K / 2, 10, 0x9a8a78);
      fx.streaks(c, 16, 0x8a7a68, 14, 0.5, 18);
    } else if (H === DEEP_HZ.steam) {
      fx.pillarStrike(p.clone(), R / K, 0xeaf6ff);
      for (let i = 0; i < 3; i++) fx.smoke(c.clone().setY(c.y + i * 3 * MS), 2.2, 0xe6edf4, 1.6, 6);
    } else if (H === DEEP_HZ.spark) {
      fx.bolt(c.clone().setY(c.y + 26 * MS), c, H.color, 0.35, 's');
      fx.arc(c, R / K / 2, H.color);
      fx.flash(c, R / K / 3, 0xcfefff, 0.15);
    } else if (H === DEEP_HZ.surge) {
      fx.shockwave(p.clone(), R / K, H.color, 0.6);
      fx.dust(p.clone(), R / K / 2, 12, 0xe8f6ff);
      fx.streaks(c, 18, 0xdff8ff, 18, 0.6, 26);
    } else if (H === DEEP_HZ.fuel) {
      fx.explosion(c, (R * 0.45) / K, 0xff8030, false);
      this.addPool(null, p, H.R * 0.8, H.pool, H.dps); // 燃燒地面（離地 1.2 m 以下每 0.25 秒受傷；沒有來源＝只燒玩家這一方）
    }
    SFX.explode(false, p);
    this.camShakeAt && this.camShakeAt(p, 0.25);
    // 圈裡的機體（敵我都算）
    const L = (this.players && this.players.length ? this.players : [this.player]).concat(
      this.enemies || [],
      this.allies || [],
    );
    for (const t of L) {
      if (!t || t.dead || t.isProp) continue;
      const d = targetDist(t, p);
      if (d > R) continue;
      // 漏電：離地的打不到；其他離地 3 m 以上的打不到（跳起來躲得掉）
      const air = t.pos.y - this.world.groundAt(t.pos.x, t.pos.z, t.pos.y + 1) > 3 * MS;
      if (air) continue;
      const k = clamp(1 - (d / R) * 0.4, 0.6, 1);
      this.devHurt(t, H.frac * k, H.imp * k, null, p, H.attr);
      if (H.push && t.vel && !t.isBoss && !t.noPush) {
        const v = t.pos.clone().sub(p).setY(0);
        if (v.lengthSq() < 1e-4) v.set(1, 0, 0);
        v.normalize().multiplyScalar(H.push * MS);
        t.vel.x += v.x;
        t.vel.z += v.z;
      }
    }
  },
});
