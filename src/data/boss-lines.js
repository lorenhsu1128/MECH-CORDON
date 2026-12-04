// Boss 駕駛員的對白（docs/boss-pilot-design.md 第 4.2、5 節）：兩份資料合起來，依出擊、抉擇、周目挑句子
import { BOSS_LINES_A } from './boss-lines-a.js';
import { BOSS_LINES_B } from './boss-lines-b.js';

export const BOSS_LINES = { ...BOSS_LINES_A, ...BOSS_LINES_B };
// 事件：intro 登場、half 剩一半、p3 最後型態、big 第一次放大招、stag 第一次失衡、down 擊破、win 擊倒玩家
export const BOSS_TALK_EV = ['intro', 'half', 'p3', 'big', 'stag', 'down', 'win'];

// 這個事件的句子：[[說話者, 台詞], …]（沒有＝空陣列）
// ctx：{ free 自由出擊, sid 出擊, picks { c2, c4 } 這一周目的抉擇, echo 殘響的 Boss }
// 優先：殘響版 echo ＞ 依抉擇 route ＞ 出擊 sid ＞ 自由出擊 free ＞ 基本
export function bossLines(kind, ev, ctx = {}) {
  const B = BOSS_LINES[kind];
  if (!B) return [];
  let L = null;
  if (ctx.echo && B.echo && B.echo[ev]) L = B.echo[ev];
  if (!L && B.route && ctx.picks)
    for (const c of Object.keys(B.route)) {
      const r = B.route[c][ctx.picks[c]];
      if (r && r[ev] && (!ctx.sid || !B.sid || !B.sid[ctx.sid])) L = r[ev];
    }
  if (!L && ctx.sid && B.sid && B.sid[ctx.sid]) L = B.sid[ctx.sid][ev];
  if (!L && ctx.free && B.free) L = B.free[ev];
  if (!L) L = B[ev];
  return (L || []).map((x) => (Array.isArray(x) ? x : [B.pilot, x]));
}
