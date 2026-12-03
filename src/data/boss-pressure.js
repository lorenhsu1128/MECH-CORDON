// Boss 的火力校正（docs/boss-pressure-design.md 的「校正紀錄」）：不閃的坦克多久倒（scripts/boss-pressure.js 的 tank）
// 比目標慢太多的 Boss，本體與部位的火力（dmgMul）再乘這個倍率。比目標快的人形 Boss 不動（使用者定案：靠收緊閃避，不減傷害）；
// 其他改版之後快到目標六成以下的（前幾章對新手太重）拉回到目標的八成左右（倍率 < 1）。
// 鍵＝BOSS_DEFS／BEAST_DEFS 的 kind（沒有 kind 的大型 Boss 用名稱開頭）。大招照 AP 比例扣，不受影響。
export const PRESS_DMG = {
  rampart: 6,
  train: 2.6,
  furnace: 1.3,
  interceptor: 3,
  deckgun: 2,
  beast_scorpion: 5,
  beast_tiger: 1.5,
  beast_bear: 1.2,
  // 拉回（改版之後太重）
  // 2026-12-03 新招式與機動之後再拉回（docs/boss-moves-design.md）
  artillery: 0.33,
  worm: 0.75,
  heli: 0.55,
  beast_raptor: 0.7,
  beast_gorilla: 0.6,
  beast_mantis: 0.75,
};
export function pressDmgK(bd) {
  if (!bd) return 1;
  if (bd.kind && PRESS_DMG[bd.kind]) return PRESS_DMG[bd.kind];
  const n = String(bd.name || '');
  const k = Object.keys(PRESS_DMG).find((x) => /^[A-Z]/.test(x) && n.startsWith(x));
  return k ? PRESS_DMG[k] : 1;
}
