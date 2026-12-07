// 敵方的駕駛員（docs/boss-pilot-design.md）：Boss 駕駛員 27 位、機獸的監控者 CURATOR、具名 AC 10 位的說話者，
// 以及「這台敵人是誰在駕駛」pilotOf。說話者併進 data/story.js 的 SPEAKERS（通訊框、字幕條的名字與顏色）。
import { ACES } from './foes.js';
import { AC_ROSTER } from './enemies.js';

// [id, 名字, 代表色, 縮寫, 說明]
const LIST = [
  ['khan', 'KHAN', '#c08040', 'K', 'MONOLITH 的駕駛員：荒野遊牧集團的首領'],
  ['graves', 'GRAVES', '#b08850', 'G', 'BASTILLE 的駕駛員：舊時代的砲兵長'],
  ['mole', 'MOLE', '#a08060', 'M', 'SANDWORM 的駕駛員：深層的鑽探駕駛員'],
  ['vane', 'VANE', '#60a8ff', 'V', 'HALBERD 的駕駛員：卡斯特隆的長程砲手'],
  ['rook', 'ROOK', '#e0a040', 'R', 'HELIOS 的駕駛員：空中運輸傭兵的艦長'],
  ['trench', 'TRENCH', '#d0c040', 'T', 'BEHEMOTH 的駕駛員：艾瑟立克的工兵隊長'],
  ['dispatch', 'DISPATCH', '#c05030', 'D', 'IRON CITADEL 的駕駛員：卡斯特隆的列車長'],
  ['soot', 'SOOT', '#ff8040', 'S', 'CINDER 的駕駛員：卡斯特隆的清理班長'],
  ['hound', 'HOUND', '#90b0c8', 'H', 'TETRARCH 的駕駛員：研究所的追捕者'],
  ['glass', 'GLASS', '#b090ff', 'G', 'MIRAGE 的駕駛員：研究所的電子戰駕駛員'],
  ['halo', 'HALO', '#f0f0ff', 'H', 'PULSAR 的駕駛員：研究所的高速試驗駕駛員'],
  ['weaver', 'WEAVER', '#c0a030', 'W', 'ARACHNE 的駕駛員：掘骸者的工匠'],
  ['triad', 'TRIAD', '#ff4060', 'T', 'CERBERUS 的駕駛員：一個意識接三台機體'],
  ['snare', 'SNARE', '#40e0c0', 'S', 'NULLIFIER 的駕駛員：守門人的獵手'],
  ['verdict', 'VERDICT', '#ffd040', 'V', 'JUDGEMENT 的駕駛員：維爾威的衛星砲執行官'],
  ['bulwark', 'BULWARK', '#3080d0', 'B', 'AEGIS 的駕駛員：Reefhold 防衛艦隊的艦長'],
  ['overcast', 'OVERCAST', '#a0a8b8', 'O', 'LEVIATHAN 的駕駛員：卡斯特隆空中艦隊的提督'],
  ['fang', 'FANG', '#40ff80', 'F', 'VIPER 的駕駛員：維爾威的王牌突擊駕駛'],
  ['choir', 'CHOIR', '#e8e0ff', 'C', 'SERAPHIM 的駕駛員：軌道站外環的守門人'],
  ['r07b', 'R-07B', '#8090a0', 'R', 'DOPPEL 的駕駛員：複製品'],
  ['sentinel', 'SENTINEL', '#d0b060', 'S', 'ARCHON 的駕駛員：守著空王座的衛兵'],
  ['temper', 'TEMPER', '#ff6020', 'T', 'ANVIL 的駕駛員：卡斯特隆熔爐的鍛造師傅'],
  ['scald', 'SCALD', '#ff4020', 'S', 'SALAMANDER 的駕駛員：艾瑟立克的耐熱試驗駕駛員'],
  ['winch', 'WINCH', '#e0c060', 'W', 'GANTRY 的駕駛員：方舟的船塢長'],
  ['salvo', 'SALVO', '#ff6050', 'S', 'COLOSSUS 的駕駛員：方舟的砲術長'],
  ['stoker', 'STOKER', '#ff9060', 'S', 'HEARTH 的駕駛員：方舟的機關長'],
  ['aldous', 'ALDOUS', '#f0d080', 'A', 'SOVEREIGN 的駕駛員'],
  ['curator', 'CURATOR', '#b0e8d0', 'C', '清掃單位的監控者（遠端）'],
  ['ac_longshot', 'LONGSHOT', '#a0c0e0', 'L', '具名 AC：狙擊型'],
  ['ac_berserker', 'BERSERKER', '#ff3030', 'B', '具名 AC：突擊型'],
  ['ac_rain', 'RAIN', '#7090c0', 'R', '具名 AC：導彈型'],
  ['ac_bastion', 'BASTION', '#8a8a70', 'B', '具名 AC：重裝型'],
  ['ac_gravel', 'GRAVEL', '#b0a080', 'G', '具名 AC：雙霰彈'],
  ['ac_duskward', 'DUSKWARD', '#c080c0', 'D', '具名 AC：三雷射'],
  ['ac_hornet', 'HORNET', '#ffd020', 'H', '具名 AC：高機動騷擾'],
  ['ac_piledriver', 'PILEDRIVER', '#e08030', 'P', '具名 AC：打樁機'],
  ['ac_volker', 'VOLKER', '#6080a0', 'V', '具名 AC：重砲台'],
  ['ac_duelist', 'DUELIST', '#e0e0e0', 'D', '具名 AC：雙刀'],
];
export const PILOT_SPEAKERS = Object.fromEntries(
  LIST.map(([id, name, color, mark, note]) => [id, { name, color, mark, note }]),
);
export const PILOT_IDS = LIST.map((x) => x[0]);

// Boss 的種類（MechEntity.boss3Key：kind，沒有 kind 的用名稱開頭）→ 駕駛員；機獸一律 CURATOR
export const BOSS_PILOT = {
  MONOLITH: 'khan',
  artillery: 'graves',
  worm: 'mole',
  railgun: 'vane',
  heli: 'rook',
  rampart: 'trench',
  train: 'dispatch',
  furnace: 'soot',
  TETRARCH: 'hound',
  phantom: 'glass',
  ibis: 'halo',
  spider: 'weaver',
  trinity: 'triad',
  hunter: 'snare',
  orbital: 'verdict',
  flagship: 'bulwark',
  fortress: 'overcast',
  interceptor: 'fang',
  funnel: 'choir',
  mirror: 'r07b',
  ARCHON: 'sentinel',
  anvil: 'temper',
  salamander: 'scald',
  gantry: 'winch',
  deckgun: 'salvo',
  reactor: 'stoker',
  sovereign: 'aldous',
};
// 宿敵（data/foes.js 的 ACES）：鍵就是說話者 id（rust＝OXIDE…）；具名 AC：ac_<鍵>；雙機小隊依名稱
const BY_NAME = {};
for (const k of Object.keys(ACES)) BY_NAME[ACES[k].name] = k;
for (const k of Object.keys(AC_ROSTER)) BY_NAME[AC_ROSTER[k].name] = 'ac_' + k;
BY_NAME.KESTREL = 'iguazu';
BY_NAME.BRANT = 'volta';
BY_NAME.INSTRUCTOR = 'instructor'; // 模擬器的考核（data/taunts-ext.js）

// Boss 的種類鍵（部位看本體）；不是 Boss＝null
export function bossKindOf(e) {
  let b = e;
  if (b && !b.opts.bossKind && b.opts.parent && b.parentEnt) b = b.parentEnt() || b;
  return (b && b.isBoss && b.boss3Key && b.boss3Key()) || null;
}
// 這台敵人的駕駛員：說話者 id、'nem'（宿敵系統升格的敵人，用敵兵的聲音）、'grunt'（一般敵兵）或 null（無人的：
// 無人機、砲塔、飛行的雜兵、支援類、Boss 的部位以外的附屬物）
export function pilotOf(e) {
  if (!e || e.team !== 'enemy' || e.decoy) return null;
  const nm = String(e.name || '').replace(/^ECHO-/, '');
  if (BY_NAME[nm]) return BY_NAME[nm];
  const k = bossKindOf(e);
  if (k) return /^beast_/.test(k) ? 'curator' : BOSS_PILOT[k] || null;
  if (e.ai === 'part' || e.ai === 'holo') return null;
  if (e.nemId) return 'nem';
  if (e.flying || !(e.stats && e.stats.parts && e.stats.parts.legs)) return null; // 有腳的機體（MT、AC）才有駕駛員
  return 'grunt';
}
