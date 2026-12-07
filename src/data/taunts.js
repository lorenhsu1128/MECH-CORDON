// 敵人的垃圾話（docs/boss-pilot-design.md 第 4.3、5 節）：事件的規則、頻率設定，以及四份台詞合起來
// TAUNTS[說話者][事件]＝句子陣列；grunt＝一般敵兵（三個聲音都唸）、nem＝宿敵系統升格的敵人（敵兵的聲音）
// TRIAD（CERBERUS）的三句依序是 α 狂暴／β 冷靜／γ 溫和的語氣
import { TAUNTS_AC } from './taunts-ac.js';
import { TAUNTS_ACE } from './taunts-ace.js';
import { TAUNTS_BOSS_A } from './taunts-boss-a.js';
import { TAUNTS_BOSS_B } from './taunts-boss-b.js';
import { TAUNTS_EXT } from './taunts-ext.js';

export const TAUNTS = { ...TAUNTS_BOSS_A, ...TAUNTS_BOSS_B, ...TAUNTS_ACE, ...TAUNTS_AC, ...TAUNTS_EXT };

// 事件：cd＝同一個說話者這個事件的冷卻（秒）；pri＝優先事件（可以插隊、「少」也講）；
// tgt＝針對被打的玩家（多人時只在那位玩家的畫面）；shout＝喊的（語音的語氣）
export const TAUNT_EV = {
  open: { cd: 999, pri: 0 },
  hitP: { cd: 14, tgt: 1, shout: 1 },
  pLow: { cd: 30, tgt: 1 },
  pStag: { cd: 12, pri: 1, tgt: 1, shout: 1 },
  dodge: { cd: 14, pri: 1, tgt: 1 },
  hurt: { cd: 14 },
  stag: { cd: 12, pri: 1 },
  low: { cd: 999 },
  allyDown: { cd: 18 },
  melee: { cd: 14, tgt: 1 },
  far: { cd: 30 },
  miss: { cd: 30 },
  kill: { cd: 5, pri: 1, tgt: 1, shout: 1 },
  down: { cd: 0, pri: 1 },
};
export const TAUNT_EVS = Object.keys(TAUNT_EV);
// 頻率（設定「敵人的垃圾話」ctrl.taunt）：all＝全場的間隔、one＝同一個說話者的間隔（秒）；few＝只有優先事件
export const TAUNT_FREQ = {
  many: { all: 4, one: 10 },
  mid: { all: 8, one: 15 },
  few: { all: 8, one: 20, priOnly: true },
};
// 一般敵兵的事件（原本的喊話 BARKS 以外的）
export const GRUNT_TAUNT_EVS = ['hitP', 'pLow', 'pStag', 'dodge', 'melee', 'kill', 'down'];
// 字幕條的小頭像的表情（data/line-expr.js 的表情鍵；沒有這個表情的角色照預設）
export const TAUNT_EXPR = {
  open: 'smile',
  hitP: 'smile',
  pLow: 'smile',
  pStag: 'laugh',
  dodge: 'surprised',
  hurt: 'angry',
  stag: 'panic',
  low: 'panic',
  allyDown: 'angry',
  melee: 'angry',
  far: 'think',
  miss: 'angry',
  kill: 'laugh',
  down: 'sad',
};
// 語音的鍵（voice-lines.js 與遊戲共用）：t_<事件><編號>；宿敵系統的 n_<事件><編號>（收在敵兵的聲音裡）
export const tauntKey = (sp, ev, n) => (sp === 'nem' ? 'n_' : 't_') + ev + n;
