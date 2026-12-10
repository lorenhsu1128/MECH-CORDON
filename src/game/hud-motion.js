// ============================================================
//  HUD MOTION — HUD 的動態（docs/cockpit-hud-design.md）：把機體的運動換成幾組彈簧，
//  第一人稱的駕駛艙（game/cockpit.js）與追尾視角的 HUD（game/chase.js）共用。只是畫面，不影響瞄準與判定。
//  強度＝設定「HUD 的動態」ctrl.hudDyn（off 0／low 0.5／std 1／high 1.6）
// ============================================================
import { clamp, lerp } from '../core/math.js';
import { Game } from './game.js';

const SLOTS = ['larm', 'rarm', 'lback', 'rback'];
// 開火的後座（依武器種類）
const KICK = {
  shotgun: 0.9,
  shell: 1.3,
  grenade: 1.1,
  laser: 0.35,
  missile: 0.45,
  bullet: 0.26,
  emp: 0.5,
  empbeam: 0.1,
};
// 二階彈簧：o[k] 往 to（速度存在 o[k + 'V']）
function sp(o, k, to, w, z, dt) {
  let x = o[k],
    v = o[k + 'V'] || 0;
  if (!Number.isFinite(x) || !Number.isFinite(v)) ((x = to), (v = 0));
  const n = Math.max(1, Math.ceil(dt * 120)),
    h = dt / n;
  for (let i = 0; i < n; i++) {
    v += (w * w * (to - x) - 2 * z * w * v) * h;
    x += v * h;
  }
  o[k] = x;
  o[k + 'V'] = v;
}
const wrapPi = (a) => ((((a + Math.PI) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)) - Math.PI;

Object.assign(Game.prototype, {
  hmK() {
    const v = this.ctrl && this.ctrl.hudDyn;
    return v === 'off' ? 0 : v === 'low' ? 0.5 : v === 'high' ? 1.6 : 1;
  },
  hmReset() {
    this.hm = null;
  },
  // 每格（鏡頭那裡呼叫）：p＝操作的機體、yaw／pitch＝瞄準方向。回傳狀態：
  //  gy／gp＝落後的瞄準方向（座艙的方向）、ox／oy／oz＝座艙相對眼睛的位移（公尺，座艙座標）、
  //  roll＝側傾、pk＝後座的上揚、glitch＝受擊的雜訊 0～1、ar／af／au＝加速度（右／前／上）、yr＝轉向的角速度
  hmTick(p, dt, yaw, pitch) {
    let m = this.hm;
    if (!m || m.ent !== p) {
      m = this.hm = {
        ent: p,
        py: yaw,
        yawU: yaw,
        gy: yaw,
        gp: pitch,
        ox: 0,
        oy: 0,
        oz: 0,
        roll: 0,
        pk: 0,
        glitch: 0,
        ar: 0,
        af: 0,
        au: 0,
        yr: 0,
        vx: p.vel.x,
        vy: p.vel.y,
        vz: p.vel.z,
        gr: p.grounded,
        cd: {},
        t: 0,
      };
    }
    const K = (m.K = this.hmK());
    dt = Math.min(dt, 0.05);
    if (!(dt > 0)) return m;
    m.t += dt;
    const dy = wrapPi(yaw - m.py);
    m.py = yaw;
    m.yawU += dy;
    m.yr = lerp(m.yr, dy / dt, Math.min(1, dt * 12));
    // 加速度（瞄準方向的座標）
    const ax = (p.vel.x - m.vx) / dt,
      ay = (p.vel.y - m.vy) / dt,
      az = (p.vel.z - m.vz) / dt;
    const landV = !m.gr && p.grounded ? m.vy : 0;
    m.vx = p.vel.x;
    m.vy = p.vel.y;
    m.vz = p.vel.z;
    m.gr = p.grounded;
    const c = Math.cos(yaw),
      s = Math.sin(yaw);
    const kk = Math.min(1, dt * 9);
    m.ar = lerp(m.ar, clamp(ax * c - az * s, -120, 120), kk);
    m.af = lerp(m.af, clamp(-ax * s - az * c, -120, 120), kk);
    m.au = lerp(m.au, clamp(ay, -120, 120), kk);
    // 座艙的方向落後瞄準（轉得越快落後越多，上限 9°／7°）
    sp(m, 'gy', m.yawU, 26, 1, dt);
    sp(m, 'gp', pitch, 26, 1, dt);
    m.gy = clamp(m.gy, m.yawU - 0.16 * K, m.yawU + 0.16 * K);
    m.gp = clamp(m.gp, pitch - 0.12 * K, pitch + 0.12 * K);
    // 步伐的起伏（著地、不是滑行）
    let bx = 0,
      by = 0,
      br = 0;
    const an = p.model && p.model.an;
    if (p.grounded && p.moving && !(an && an.glide) && !(p.qbT > 0)) {
      const sf = clamp(Math.hypot(p.vel.x, p.vel.z) / Math.max(1, (p.stats && p.stats.speed) || 30), 0, 1.2);
      const ph = p.gaitPh || 0;
      by = Math.sin(ph * 2) * 0.05 * sf;
      bx = Math.sin(ph) * 0.03 * sf;
      br = Math.sin(ph) * 0.009 * sf;
    }
    // 失衡：整個歪斜、晃動
    let sr = 0;
    if (p.staggerT > 0) {
      sr = Math.sin(m.t * 5.2) * 0.07 + 0.05;
      m.glitch = Math.max(m.glitch, 0.45);
    }
    sp(m, 'ox', (clamp(m.ar * 0.0042, -0.34, 0.34) + bx) * K, 13, 0.5, dt);
    sp(m, 'oy', (clamp(m.au * 0.0032, -0.3, 0.3) + by) * K, 13, 0.5, dt);
    sp(m, 'oz', clamp(-m.af * 0.004, -0.32, 0.32) * K, 13, 0.55, dt);
    sp(m, 'roll', (clamp(-m.ar * 0.0009 + m.yr * 0.018, -0.075, 0.075) + br + sr) * K, 9, 0.6, dt);
    sp(m, 'pk', 0, 17, 0.45, dt);
    // 落地：往下沉
    if (landV < -4) m.oyV -= clamp(-landV, 0, 70) * 0.035 * K;
    // 開火的後座：往後、微微上揚，左右手的武器往各自的另一側推
    if (p.weapons)
      for (const sl of SLOTS) {
        const w = p.weapons[sl];
        if (!w || !w.def) continue;
        const cd = w.cd || 0;
        if (cd > (m.cd[sl] || 0) + 0.02) {
          const k = (KICK[w.def.type] || 0.3) * K;
          m.ozV += k * 1.5;
          m.pkV += k * 0.3;
          m.oxV += (sl[0] === 'l' ? 1 : -1) * k * 0.5;
          m.rollV += (sl[0] === 'l' ? -1 : 1) * k * 0.12;
        }
        m.cd[sl] = cd;
      }
    m.glitch = Math.max(0, m.glitch - dt * 2.4);
    return m;
  },
  // 受擊（MechEntity.hitAnim）：lx／lz＝打過來的方向（機體的座標）、k＝強度
  hmOnHit(ent, lx, lz, k) {
    const m = this.hm;
    if (!m || m.ent !== ent) return;
    const K = m.K === undefined ? 1 : m.K,
      a = clamp(k || 0.5, 0.15, 1.6) * K;
    m.oxV += lx * a * 1.6;
    m.ozV += -lz * a * 1.2;
    m.rollV += lx * a * 0.5;
    m.glitch = Math.min(1, m.glitch + a * 0.55);
  },
});
