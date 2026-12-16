// 人形機甲的情境姿勢（docs/mech-flair-design.md）：機型的個性、空中的姿勢控制、地面材質的步態、靠牆、
// 警戒掃視、低 AP 的跛行…疊在 animateMech 算的目標上。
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
  tw: 0, // 上身扭轉
  th: [0, 0], // 大腿（正＝往前抬）
  kn: [0, 0], // 膝（負＝彎）
  abd: [0, 0],
  aUp: [0, 0], // 上臂（正＝往前抬）
  aAbd: [0, 0],
  aFore: [0, 0], // 前臂（正＝彎）
  wr: [0, 0], // 刀劍的手腕（mech-model.js 的 bladeWrist／BLADE_REST 之外再加）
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
  tw: 0,
  th: [0, 0],
  kn: [0, 0],
  abd: [0, 0],
  aUp: [0, 0],
  aAbd: [0, 0],
  aFore: [0, 0],
  wr: [0, 0],
});
// 這隻腳在步伐裡抬起來的量（0～1，和 animateMech 的抬腳同一個式子）與踩著地的量；i：0＝左、1＝右
const legLift = (st, gp, i) => {
  const ph = gp + (i === 1 ? 0 : Math.PI);
  return Math.max(0, st.amp !== undefined ? Math.cos(ph) : -Math.sin(ph + 0.4));
};
const legSup = (st, gp, i) => {
  const ph = gp + (i === 1 ? 0 : Math.PI);
  return Math.max(0, st.amp !== undefined ? -Math.cos(ph) : Math.sin(ph + 0.4));
};

// K：animateMech 已經算好的量 { t, grounded, moving, idle, vr, fwdV, strafe, gp, runK, vy, busy（近戰、失衡、片段、翻轉中）}
export function flairPose(m, an, st, dt, K) {
  const P = st.fl;
  F.crouch = F.rx = F.rz = F.tx = F.tz = F.hx = F.hy = F.ly = F.tw = 0;
  ZERO(F.th);
  ZERO(F.kn);
  ZERO(F.abd);
  ZERO(F.aUp);
  ZERO(F.aAbd);
  ZERO(F.aFore);
  ZERO(F.wr);
  const A =
    an.fl ||
    (an.fl = {
      w: 0,
      aw: 0,
      stepK: 0,
      thud: 0,
      relax: 0,
      qb0: false,
      sw: 0, // 涉水
      si: 0, // 冰面
      sd: 0, // 深雪／沙
      wl: [0, 0], // 槍口頂到牆：舉槍
      ln: 0, // 靠牆
      sc: 0, // 警戒掃視
      lo: 0, // 低 AP
      rA: [0, 0], // 各手臂的瞄準放鬆（mech-ik.js）
      sh: [0, 0], // 刀劍收著
      sl: 0, // 下坡滑降的權重
      slA: 0, // 滑的方向（機體座標）
      slS: 1, // 下半身轉到哪一邊（1＝左腳在前）
    });
  const ek = (r) => Math.min(1, dt * r);
  const rec = st.recoil,
    fireA = [!!(rec && rec.l > 0.03), !!(rec && rec.r > 0.03)],
    firing = fireA[0] || fireA[1];
  const rA = A.rA;
  rA[0] = rA[1] = 0;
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

  // ===== 地面材質的步態：涉水高抬腿、冰面張手平衡、深雪／沙深踩 =====
  const S = P && P.surf,
    on = grounded && !K.busy ? 1 : 0;
  A.sw = lerp(A.sw, S ? S.w * on : 0, ek(3));
  A.si = lerp(A.si, S ? S.ice * on : 0, ek(3));
  A.sd = lerp(A.sd, S ? S.deep * on : 0, ek(3));
  const gk = 1 - (an.gW || 0); // 滑行時不踏步
  if (A.sw > 0.01) {
    const k = A.sw;
    if (moving) {
      for (let i = 0; i < 2; i++) {
        const lf = legLift(st, gp, i) * gk;
        F.th[i] += 0.42 * k * lf; // 把腳從水裡拔起來
        F.kn[i] -= 0.75 * k * lf;
        F.aAbd[i] += 0.22 * k;
      }
      F.tx -= 0.07 * k; // 往前推著水走
      F.crouch += 0.03 * k;
    } else F.tz += Math.sin(t * 0.9) * 0.03 * k; // 站在水裡被推著晃
  }
  if (A.si > 0.01) {
    // 冰面：走動、煞車、轉向時晃，兩手張開保持平衡
    const k = A.si,
      wob = k * clamp((moving ? 0.35 : 0) + (an.bW || 0) * 1.4 + Math.abs(A.w) / 3, 0, 1);
    F.tz += wob * (Math.sin(t * 6.1) * 0.06 + Math.sin(t * 9.7) * 0.035);
    F.tx += wob * Math.sin(t * 4.3) * 0.04;
    for (let i = 0; i < 2; i++) {
      F.aAbd[i] += 0.5 * wob + 0.12 * k;
      F.aFore[i] -= 0.35 * wob;
      F.aUp[i] += 0.15 * wob;
      F.abd[i] += 0.07 * k;
    }
    F.crouch += 0.04 * k;
    relax = Math.max(relax, 0.6 * wob);
  }
  if (A.sd > 0.01) {
    const k = A.sd;
    F.crouch += 0.05 * k; // 陷進去
    if (moving)
      for (let i = 0; i < 2; i++) {
        const lf = legLift(st, gp, i) * gk;
        F.th[i] += 0.3 * k * lf;
        F.kn[i] -= 0.5 * k * lf;
      }
    if (moving) F.tx -= 0.04 * k;
  }

  // ===== 下坡滑降：下半身轉成側面（像滑雪板）、壓低、往上坡那一側傾、上坡那一側的手往下扶著坡面 =====
  const SLd = P && P.sl;
  A.sl = lerp(A.sl, SLd && grounded ? SLd[0] : 0, ek(SLd ? 6 : 4));
  if (SLd) {
    A.slA = SLd[1];
    // 下半身轉 90°（轉到比較近的那一邊：上身扭回來的量少）
    const want = A.slA > 0 ? 1 : -1;
    if (A.sl < 0.05) A.slS = want;
  }
  if (A.sl > 0.01) {
    const k = A.sl,
      sg = A.slS; // 1：滑的方向在左邊 → 下半身往左轉、右腳在前
    const ly = clamp(A.slA - sg * (Math.PI / 2), -1.45, 1.45);
    F.ly += ly * k;
    F.tw -= ly * 0.85 * k; // 上身轉回來朝準星
    F.crouch += 0.3 * k;
    F.rx -= 0.04 * k;
    F.tz += sg * 0.16 * k; // 往上坡那一側傾（坡在滑的方向的反側）
    const up = sg > 0 ? 1 : 0; // 上坡那一側的手（右）
    for (let i = 0; i < 2; i++) {
      F.abd[i] += 0.16 * k;
      F.kn[i] -= 0.35 * k;
      F.th[i] += 0.18 * k;
    }
    if (!fireA[up]) {
      F.aUp[up] -= 0.15 * k;
      F.aAbd[up] += 0.75 * k;
      F.aFore[up] -= 0.4 * k;
      rA[up] = Math.max(rA[up], 1.1 * k);
    }
    F.aAbd[1 - up] += 0.25 * k; // 另一手張開保持平衡
    relax = Math.max(relax, 0.4 * k);
  }

  // ===== 槍口頂到牆：把槍舉起來（槍口朝上），開火時照樣瞄準 =====
  const W = P && P.wall;
  for (let i = 0; i < 2; i++) {
    const want = W && W[i] && !fireA[i] && !K.busy ? 1 : 0;
    A.wl[i] = lerp(A.wl[i], want, ek(want ? 7 : 4));
    const k = A.wl[i];
    if (k > 0.01) {
      F.aUp[i] -= 0.3 * k;
      F.aFore[i] += 1.05 * k;
      F.aAbd[i] -= 0.12 * k;
      rA[i] = Math.max(rA[i], 1.25 * k);
    }
  }

  // ===== 靠牆：待機時旁邊有牆，側身貼過去、頭轉向另一側 =====
  A.ln = lerp(A.ln, P && idle && !K.busy ? P.lean || 0 : 0, ek(2.5));
  if (Math.abs(A.ln) > 0.01) {
    const k = A.ln, // 正＝牆在右邊
      wi = k > 0 ? 1 : 0;
    F.tz -= 0.2 * k; // 往牆那一側靠（z 正＝往左傾）
    F.rz -= 0.06 * k;
    F.hy += 0.35 * k; // 看另一側
    F.crouch += 0.05 * Math.abs(k);
    F.aAbd[wi] -= 0.2 * Math.abs(k); // 靠牆那一側的手收起來
    F.abd[1 - wi] += 0.06 * Math.abs(k);
  }

  // ===== 戰鬥待機的警戒掃視：頭與上身左右看、停一下再換邊 =====
  A.sc = lerp(A.sc, P && P.scan && idle && !K.busy ? 1 : 0, ek(2));
  if (A.sc > 0.01) {
    const s = Math.sin(t * 0.95),
      look = Math.sign(s) * Math.min(1, Math.abs(s) * 2.2);
    F.hy += 0.65 * look * A.sc;
    F.tw += 0.3 * look * A.sc;
    F.crouch += 0.04 * A.sc; // 戰鬥的站姿：膝蓋放軟
    F.tx -= 0.03 * A.sc;
  }

  // ===== 低 AP：受傷那一側的腳拖著走、手垂下來；另一隻手空著時扶著 =====
  A.lo = lerp(A.lo, P ? P.low || 0 : 0, ek(2));
  if (A.lo > 0.01) {
    const k = A.lo * calm,
      h = P && P.lowS > 0 ? 1 : 0, // 受傷的那一側（1＝右）
      o = 1 - h,
      sg = h ? -1 : 1; // 往受傷那一側傾的 z 方向
    F.tx -= 0.08 * k;
    F.hx -= 0.1 * k;
    F.crouch += 0.03 * k;
    if (grounded && moving && K.loco) {
      // 動作工坊的跛行片段在播（mech-flair.js 的 flairLoops）：腳照片段，這裡只留上身的
    } else if (grounded && moving) {
      const lf = legLift(st, gp, h) * gk,
        sp = legSup(st, gp, h) * gk;
      F.kn[h] += 0.35 * k * lf; // 傷腳抬不起來
      F.th[h] -= 0.14 * k * lf;
      F.crouch += 0.08 * k * sp; // 踩到傷腳時往下一沉、身體歪過去
      F.tz += sg * 0.08 * k * sp;
    } else if (grounded) {
      F.rz -= sg * 0.03 * k; // 重心放在好的那隻腳
      F.th[h] += 0.08 * k;
      F.kn[h] -= 0.15 * k;
    }
    if (!fireA[h]) {
      F.aUp[h] -= 0.3 * k;
      F.aFore[h] -= 0.6 * k;
      rA[h] = Math.max(rA[h], 0.7 * k);
    }
    if (P && P.hold && !fireA[o]) {
      F.aUp[o] += 0.95 * k;
      F.aAbd[o] -= 0.75 * k;
      F.aFore[o] += 0.85 * k;
      rA[o] = Math.max(rA[o], 1.25 * k);
    }
  }

  // ===== 刀劍收著：手垂在身側、刀尖往後下方（光刃照舊亮著：刀柄與刀刃是同一個網格）=====
  const SH = P && P.sh;
  for (let i = 0; i < 2; i++) {
    A.sh[i] = lerp(A.sh[i], SH && SH[i] ? 1 : 0, ek(SH && SH[i] ? 5 : 14));
    const k = A.sh[i];
    if (k > 0.01) {
      F.aUp[i] -= 0.5 * k;
      F.aFore[i] -= 0.75 * k;
      F.aAbd[i] -= 0.1 * k;
      F.wr[i] += 2.6 * k;
    }
  }

  // 頭的注視（IK）放開：警戒掃視、靠牆轉頭時頭照這裡轉
  const hr = Math.max(A.sc, 0.8 * Math.abs(A.ln));
  if (hr > 0.01) an.rh = Math.max(an.rh || 0, hr);
  A.relax = firing ? 0 : relax; // 手臂瞄準 IK 放鬆（mech-ik.js）；開火時照樣瞄準
  return F;
}
