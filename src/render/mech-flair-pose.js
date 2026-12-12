// 人形機甲的情境姿勢（docs/mech-flair-design.md）：機型的個性、空中的姿勢控制…疊在 animateMech 算的目標上。
// flairPose 回傳各部位目標的增量（共用同一個物件，呼叫端馬上用掉）；之後照原本的彈簧接過去，
// 所以近戰與動作片段寫到的關節照舊優先。只是外觀：每一端用自己看到的速度、轉向算，不同步。
import { clamp, lerp } from '../core/math.js';
import { kick } from './mech-spring.js';

// 增量：腿與手臂的陣列是 [左, 右]；abd、aAbd 正值＝往外張
const F = {
  crouch: 0, // 壓低（舊尺度的公尺）
  rx: 0, // 全身傾斜（正＝後仰）
  rz: 0,
  tx: 0, // 上身（正＝後仰）
  tz: 0,
  hx: 0, // 頭
  hy: 0,
  ly: 0, // 下半身的偏航
  th: [0, 0], // 大腿（正＝往前抬）
  kn: [0, 0], // 膝（負＝彎）
  abd: [0, 0],
  aUp: [0, 0], // 上臂（正＝往前抬）
  aAbd: [0, 0],
  aFore: [0, 0], // 前臂（正＝彎）
};
const ZERO = (a) => ((a[0] = 0), (a[1] = 0));
export const FLAIR0 = Object.freeze({
  crouch: 0,
  rx: 0,
  rz: 0,
  tx: 0,
  tz: 0,
  hx: 0,
  hy: 0,
  ly: 0,
  th: [0, 0],
  kn: [0, 0],
  abd: [0, 0],
  aUp: [0, 0],
  aAbd: [0, 0],
  aFore: [0, 0],
});

// K：animateMech 已經算好的量 { t, grounded, moving, idle, vr, fwdV, strafe, gp, runK, vy, busy（近戰、失衡、片段、翻轉中）}
export function flairPose(m, an, st, dt, K) {
  const P = st.fl;
  F.crouch = F.rx = F.rz = F.tx = F.tz = F.hx = F.hy = F.ly = 0;
  ZERO(F.th);
  ZERO(F.kn);
  ZERO(F.abd);
  ZERO(F.aUp);
  ZERO(F.aAbd);
  ZERO(F.aFore);
  const A = an.fl || (an.fl = { w: 0, aw: 0, stepK: 0, thud: 0, relax: 0, qb0: false });
  const ek = (r) => Math.min(1, dt * r);
  const rec = st.recoil,
    firing = !!(rec && (rec.l > 0.03 || rec.r > 0.03));
  const { t, grounded, moving, idle, vr, fwdV, strafe, gp, runK, vy } = K;
  const calm = K.busy ? 0 : 1;

  // ===== 機型的個性（輕量／重裝／逆足；外殼的機體有自己的運動 m.mot，不套）=====
  const pk = P && P.pk;
  if (pk && !m.mot) {
    const lt = pk[0] * calm,
      hv = pk[1] * calm,
      rv = pk[2] * calm;
    const gW = an.gW || 0,
      mv = grounded && moving ? clamp(vr, 0, 1.2) : 0,
      dF = Math.abs(fwdV) + Math.abs(strafe) > 0.05 ? fwdV / Math.hypot(fwdV, strafe) : 0;
    if (lt > 0) {
      // 輕量機：站姿低、上身前探、手肘收著；跑起來整台更往前壓、兩手往後掠
      F.crouch += lt * (grounded ? 0.05 + 0.05 * runK + 0.04 * gW : 0);
      F.tx -= lt * (0.05 + 0.1 * runK);
      F.rx -= lt * 0.07 * gW * mv * dF;
      for (let i = 0; i < 2; i++) {
        F.aAbd[i] -= lt * 0.1;
        F.aFore[i] += lt * (0.18 + 0.1 * runK);
        if (!firing) F.aUp[i] -= lt * (0.3 * runK + 0.25 * gW * Math.max(0, dF));
      }
      if (idle) F.hy += lt * Math.sin(t * 1.9) * 0.08; // 待機時頭轉得勤
    }
    if (hv > 0) {
      // 重裝機：兩腳站開、挺胸、手臂撐開；走路左右移重心、每一步往下一沉；滑行時不怎麼前傾
      for (let i = 0; i < 2; i++) {
        F.abd[i] += hv * (grounded ? 0.07 : 0);
        F.aAbd[i] += hv * 0.2;
        F.aFore[i] -= hv * 0.1;
      }
      F.tx += hv * (0.04 + 0.05 * runK);
      F.rx += hv * 0.09 * gW * mv * dF;
      if (grounded && moving) F.tz += hv * Math.sin(gp) * 0.045 * (1 - gW);
      F.crouch += hv * 0.03;
    }
    if (rv > 0) {
      // 逆足：待機時像鳥一樣一頓一頓地轉頭、身體小幅起伏；跑起來一彈一彈
      if (idle) {
        F.crouch += rv * (0.03 + Math.sin(t * 2.1) * 0.02);
        const s = Math.sin(t * 0.8),
          q = Math.sin(t * 0.8 + 1.3);
        F.hy += rv * 0.22 * Math.sign(s) * Math.min(1, Math.abs(s) * 4);
        F.hx += rv * 0.06 * Math.sign(q) * Math.min(1, Math.abs(q) * 4);
      } else if (grounded && moving) {
        F.crouch += rv * (0.02 + 0.07 * Math.abs(Math.sin(gp)) * (1 - gW));
        F.tx -= rv * 0.05;
        F.hx += rv * Math.sin(gp * 2) * 0.05 * (1 - gW);
      }
      for (let i = 0; i < 2; i++) F.aFore[i] += rv * 0.15;
    }
    // 每一步的下沉（重裝最明顯）：腳落地的那一格給一個往下的量，再彈回
    if (grounded && moving && !an.glide) {
      const sk = Math.floor(gp / Math.PI);
      if (sk !== A.stepK) {
        A.stepK = sk;
        A.thud = Math.max(A.thud, 0.035 + 0.07 * hv + 0.03 * rv);
      }
    }
    A.thud = Math.max(0, A.thud - dt * 0.45);
    F.crouch += A.thud;
  }

  // ===== 空中的姿勢控制：轉向時四肢往反方向甩（AMBAC）、QB 的甩動、快速下落時張開手腳 =====
  const air = !grounded && !K.busy && !st.airStand ? (st.hover ? 0.6 : 1) : 0; // 懸浮時幅度小一點
  A.aw = lerp(A.aw, air, ek(air ? 9 : 14));
  const yr = dt > 1e-4 ? clamp((st.dyaw || 0) / dt, -7, 7) : 0;
  A.w = lerp(A.w, yr, ek(9));
  let relax = 0;
  if (A.aw > 0.01) {
    const s = Math.sign(A.w), // 正＝往左轉
      k = clamp(Math.abs(A.w) / 3.5, 0, 1) * A.aw;
    if (k > 0.01) {
      const o = s > 0 ? 1 : 0, // 外側（往左轉＝右邊）
        n = 1 - o;
      F.ly -= s * 0.42 * k; // 下半身晚一點跟上
      F.aUp[o] += 0.55 * k; // 外側的手往前甩出去
      F.aAbd[o] += 0.6 * k;
      F.aFore[o] -= 0.5 * k;
      F.aUp[n] -= 0.45 * k; // 內側的手往後收
      F.aFore[n] += 0.3 * k;
      F.abd[o] += 0.38 * k; // 外側的腳踢出去、內側的腳收起來
      F.th[o] -= 0.2 * k;
      F.kn[o] += 0.25 * k;
      F.th[n] += 0.3 * k;
      F.kn[n] -= 0.45 * k;
      F.tz -= s * 0.1 * k;
      relax = Math.max(relax, k * 0.8);
    }
    // 快速下落：兩手張開、兩腳分開，準備落地
    const fk = clamp((-vy - 9) / 14, 0, 1) * A.aw;
    if (fk > 0.01) {
      for (let i = 0; i < 2; i++) {
        F.aAbd[i] += 0.5 * fk;
        F.aUp[i] += 0.15 * fk;
        F.aFore[i] -= 0.35 * fk;
        F.abd[i] += 0.12 * fk;
      }
      F.tx -= 0.08 * fk;
      relax = Math.max(relax, fk * 0.55);
    }
  }
  // 空中的 QB：一開始四肢留在原地（往反方向甩），再被拉回來
  if (st.qb && !A.qb0 && !grounded && !K.busy && m.legs) {
    const sp = Math.hypot(fwdV, strafe),
      qf = sp > 0.05 ? fwdV / sp : 1,
      qs = sp > 0.05 ? strafe / sp : 0;
    for (const L of m.legs) {
      kick(L.thigh.rotation, 'x', -5 * qf);
      kick(L.thigh.rotation, 'z', -4 * qs + L.side * 1.5);
      kick(L.knee.rotation, 'x', -3);
    }
    kick(m.arms.r.up.rotation, 'x', -4 * qf);
    kick(m.arms.l.up.rotation, 'x', -4 * qf);
    kick(m.torso.rotation, 'z', 2.5 * qs);
  }
  A.qb0 = !!st.qb;
  A.relax = firing ? 0 : relax; // 手臂瞄準 IK 放鬆（mech-ik.js）；開火時照樣瞄準
  return F;
}
