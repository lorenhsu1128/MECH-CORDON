// 機身姿勢（docs/shell-moves-design.md）：外殼的機體（逆足、四足、六足、三足…）的招式姿勢與各機型的運動
// 純資料與純函式。動作層（render/mech-model.js 的 bodyPose）把它套在機身上：四足／六足／三足的腳留在原地（腳踝的目標用
// 沒有套姿勢的機身算），人形（二足、逆足）換成蹲低與上半身的前後傾。
//
// 欄位（都是站姿的差）：y＝機身高低（髖高的比例，負＝壓低）、x＝俯仰（正＝後仰、機頭抬起；正面是 −Z）、z＝側傾、
// pz＝前後（髖高的比例，正＝往後坐）、sp＝腳張開（站姿的比例）、tw＝上半身扭轉、fl＝前腳抬起（髖高的比例）
// W＝準備（蓄力）結束時、A＝出手那一刻；出手之後維持 A，收招時回到站姿。s: 1＝左右對稱的姿勢依 side 鏡射
export const ACT = {
  brace: { W: { y: -0.2, sp: 0.2, x: -0.04 }, A: { y: -0.24, sp: 0.24, x: 0.1, pz: 0.1 } }, // 駐鋤：張腳壓低釘在地上 → 開火往後坐
  crouch: { W: { y: -0.22, x: -0.07 }, A: { y: -0.2, x: 0.03, pz: 0.03 } }, // 蹲低架好
  rise: { W: { y: 0.04, sp: -0.06 }, A: { y: 0.3, sp: -0.2, x: -0.06 } }, // 撐高（越過掩體往下打）
  rear: { W: { y: 0.06, x: 0.3, pz: 0.12, fl: 0.55 }, A: { y: -0.16, x: -0.2, pz: -0.1 } }, // 前腳抬起 → 砸下
  lunge: { W: { y: -0.16, x: 0.1, pz: 0.22 }, A: { y: -0.06, x: -0.2, pz: -0.3 } }, // 往後縮 → 往前撲
  recoil: { W: { x: -0.04, y: -0.03 }, A: { x: 0.16, pz: 0.14, y: -0.05 } }, // 砲擊的後座
  spring: { W: { y: -0.3, x: -0.08, sp: 0.08 }, A: { y: 0.12, x: 0.12, sp: -0.1 } }, // 蹲到底 → 彈起（跳）
  sway: { W: { tw: -0.55, y: -0.08 }, A: { tw: 0.55, y: -0.08 }, s: 1 }, // 上半身往一側扭 → 甩過另一側（掃射）
  lean: { W: { z: 0.2, y: -0.06 }, A: { z: -0.3, y: -0.04 }, s: 1 }, // 往一側傾 → 甩向另一側（甩尾）
  wind: { W: { tw: -0.7, z: 0.1, y: -0.1 }, A: { tw: 0.5, z: -0.08 }, s: 1 }, // 扭身蓄力 → 掃出去（迴旋）
  jab: { W: { pz: 0.14, x: 0.06, y: -0.05 }, A: { pz: -0.2, x: -0.12, y: -0.08 } }, // 工具往前刺
  nod: { W: { x: -0.12, y: -0.06 }, A: { x: 0.08 } }, // 機頭壓低瞄準 → 抬起
  hail: { W: { y: 0.1, x: 0.14, sp: -0.05 }, A: { y: 0.04, x: 0.06, tw: 0.25 }, s: 1 }, // 挺起（號令、標定）
  shake: { W: { y: -0.05, jit: 0.035 }, A: { y: 0.05, x: 0.08 } }, // 蓄能的顫動 → 放出
};
const KEYS = ['y', 'x', 'z', 'pz', 'sp', 'tw', 'fl'];
const MIR = { z: 1, tw: 1 }; // 依 side 鏡射的欄位
const ease = (k) => k * k * (3 - 2 * k);
// P＝{ k, w, a, r, s, m }（姿勢、準備／出手／收招的秒數、左右、幅度），t＝開始後幾秒；寫進 out 並回傳，結束回傳 null
export function actAt(P, t, out) {
  const D = ACT[P.k];
  if (!D || t >= P.w + P.a + P.r) return null;
  const W = D.W || {},
    A = D.A || {};
  let kw = 0,
    ka = 0; // 準備與出手的權重
  if (t < P.w) kw = ease(Math.min(1, t / Math.max(0.05, P.w * 0.85)));
  else if (t < P.w + P.a) {
    ka = ease(Math.min(1, (t - P.w) / Math.min(0.16, Math.max(0.05, P.a))));
    kw = 1 - ka;
  } else ka = 1 - ease((t - P.w - P.a) / Math.max(0.05, P.r));
  const sd = D.s ? P.s || 1 : 1,
    m = P.m || 1;
  for (const k of KEYS) out[k] = ((W[k] || 0) * kw + (A[k] || 0) * ka) * m * (MIR[k] ? sd : 1);
  // 蓄能的顫動（準備時）
  const j = (W.jit || 0) * kw;
  if (j) {
    out.x += Math.sin(t * 61) * j;
    out.z += Math.sin(t * 47 + 1) * j;
  }
  return out;
}
export const actZero = () => ({ y: 0, x: 0, z: 0, pz: 0, sp: 0, tw: 0, fl: 0 });

// 各機型的運動（看下半身是哪一台：buildMech 的 rig.mot）：
// bob 待機的起伏、sway 待機的重心晃動、step 走路時隨步伐的彈跳、low 跑起來壓低（× 速度比例）、
// pitch 加減速的俯仰（起步機頭抬起、急停栽頭）、roll 轉彎的側傾（正＝往內側）、
// kick／kickZ 開火的後座（俯仰／往後坐）、scan 待機時頭（砲塔）左右掃視的倍率、
// wheelie／wheelieLift 推進時機頭抬起、前腳離地（三足的機體靠後輪衝）、
// airSpread／airTuck 空中懸停時腳張開、移動時收起（飛行的小型機）、airPitch 空中往前飛時機頭下壓
export const SHELL_MOT = {
  gunwalker: { kick: 0.05, scan: 2.2 },
  quadcannon: {
    bob: 0.03,
    sway: 0.012,
    step: 0.035,
    pitch: 0.035,
    roll: -0.05,
    kick: 0.07,
    kickZ: 0.07,
    scan: 2.4,
  },
  quadcart: {
    bob: 0.025,
    sway: 0.01,
    step: 0.05,
    low: 0.16,
    pitch: 0.06,
    roll: 0.12,
    kick: 0.05,
    kickZ: 0.05,
    scan: 2.8,
  },
  hexcart: {
    bob: 0.025,
    sway: 0.008,
    step: 0.02,
    low: 0.05,
    pitch: 0.03,
    roll: 0.04,
    kick: 0.06,
    kickZ: 0.06,
    scan: 2.4,
  },
  quaddrone: {
    bob: 0.03,
    sway: 0.015,
    step: 0.05,
    pitch: 0.06,
    roll: 0.14,
    kick: 0.04,
    kickZ: 0.03,
    airSpread: 0.2,
    airTuck: -0.14,
    airPitch: 0.1,
  },
  trike: {
    bob: 0.02,
    sway: 0.008,
    low: 0.06,
    pitch: 0.06,
    roll: 0.2,
    kick: 0.05,
    kickZ: 0.04,
    scan: 1.6,
    wheelie: 0.17,
    wheelieLift: 0.3,
  },
};
SHELL_MOT.qdlite = SHELL_MOT.quaddrone;
