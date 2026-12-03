// 空域的作戰設定（2026-12-03，docs/air-combat-design.md 的 E／F）：只在自由出擊的空域（單人，主線的空戰區段不套用）。
// 機甲庫選了「空域」地圖時多一列：任務、難度、僚機；設定與最高分存在 localStorage mech_cordon_air_ops。Game 端在 game/air-ops.js。

// F：難度——敵機的 AP／火力、同時開火的名額（原本 AIR.TOK_N 2）、脫離戰鬥回復的速度、分數倍率
export const AIR_DIFF = {
  easy: { name: '簡單', hp: 0.7, dmg: 0.6, tok: 1, regen: 1.6, score: 0.7 },
  normal: { name: '普通', hp: 1, dmg: 1, tok: 2, regen: 1, score: 1 },
  hard: { name: '困難', hp: 1.3, dmg: 1.35, tok: 3, regen: 0.6, score: 1.4 },
  ace: { name: '王牌', hp: 1.6, dmg: 1.7, tok: 4, regen: 0.3, score: 2 },
};
// E：任務種類
export const AIR_MIS = {
  defend: { name: '防衛雷達站', desc: '擊墜所有敵機；友軍雷達站被摧毀＝失敗（原本的空域）' },
  intercept: { name: '攔截轟炸機', desc: '擊落全部轟炸機（護航機跟著撤退）；轟炸機炸毀雷達站＝失敗' },
  score: { name: '限時計分', desc: '5 分鐘內盡量擊墜，敵機一直飛來；沒有雷達站' },
};
export const AIR_SCORE_T = 300; // 限時計分的秒數
export const AIR_WING_MAX = 2; // 僚機最多幾台
// E：分數——每種目標的分數；4 秒內連續擊墜的連擊倍率（每多一架 +0.25、最多 ×3）
export const AIR_PTS = {
  drone: 100,
  kami: 80,
  heli: 200,
  bomber: 400,
  ace: 1000,
  flak: 150,
  part: 300,
  boss: 5000,
};
export const AIR_COMBO_T = 4;
export const AIR_COMBO_MAX = 3;
// 評價：分數 ÷ 出現過的敵機的基本分（×難度的倍率）
export const AIR_RANKS = [
  ['S', 1.3],
  ['A', 1.0],
  ['B', 0.7],
  ['C', 0],
];
export const AIR_OPS_KEY = 'mech_cordon_air_ops';
export function airOpsDefault() {
  return { mis: 'defend', diff: 'normal', wing: 0, best: {} };
}
export function airOpsSanitize(o) {
  const d = airOpsDefault();
  if (!o || typeof o !== 'object') return d;
  return {
    mis: AIR_MIS[o.mis] ? o.mis : d.mis,
    diff: AIR_DIFF[o.diff] ? o.diff : d.diff,
    wing: Math.max(0, Math.min(AIR_WING_MAX, Math.round(+o.wing || 0))),
    best: o.best && typeof o.best === 'object' ? o.best : {},
  };
}
// 敵人 → 分數的種類
export function airPtsKind(e) {
  if (e.isBoss) return 'boss';
  if (e.ai === 'part') return 'part';
  if (e.ai === 'flak') return 'flak';
  if (e.ai === 'heli') return 'heli';
  return e.airRole && AIR_PTS[e.airRole] ? e.airRole : 'drone';
}
export function airRank(ratio) {
  for (const [r, k] of AIR_RANKS) if (ratio >= k) return r;
  return 'C';
}
