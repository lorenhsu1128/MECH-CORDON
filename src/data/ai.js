// ---------- 敵人 AI 的感知、警戒、仇恨與攻擊權杖的數值（entities/mech-sense.js、game/ai-director.js、entities/mech-moves.js）----------
import { DS } from '../core/scale.js';
// 感知：一般敵人有視覺距離與視角（360＝全方位），看得到（視線沒被地形與障礙物擋住）時察覺量表上升，滿了才進入交戰；
// 近距離（SENSE_NEAR 以內）不看視角。玩家開火、QB 的聲音讓附近的敵人起疑並前往查看，受到攻擊直接交戰。
export const SENSE = {
  default: { sight: 58 * DS, fov: 130 },
  mt: { sight: 55 * DS, fov: 120 },
  shield: { sight: 50 * DS, fov: 120 },
  commander: { sight: 60 * DS, fov: 140 },
  sniper: { sight: 95 * DS, fov: 70 },
  rain: { sight: 75 * DS, fov: 140 },
  drone: { sight: 70 * DS, fov: 360 },
  turret: { sight: 65 * DS, fov: 360 },
  heli: { sight: 80 * DS, fov: 360 },
  strider: { sight: 75 * DS, fov: 160 },
  flank: { sight: 50 * DS, fov: 130 },
  mt_gren: { sight: 60 * DS, fov: 130 },
  mortar: { sight: 70 * DS, fov: 140 },
  kamikaze: { sight: 45 * DS, fov: 160 },
  swarm: { sight: 60 * DS, fov: 360 },
  minelayer: { sight: 55 * DS, fov: 360 },
};
// 地圖節奏改版（docs/map-pacing-design.md）：視覺與聲音的距離縮短，敵人一群一群地察覺，不會一槍把整張地圖引過來
export const SIGHT_K = 0.72;
export const NOISE_K = 0.7;
for (const k in SENSE) SENSE[k].sight *= SIGHT_K;
export const SENSE_NEAR = 9 * DS; // 這個距離內不看視角（聽得到腳步）
export const SENSE_INSTANT = 6 * DS; // 這個距離內看得到就立刻交戰
export const SENSE_DECAY = 0.45; // 看不到時察覺量表每秒下降
export const SUSPECT_AT = 0.25; // 察覺量表到這裡就起疑（停下來轉向）
export const LOS_DT = 0.25; // 每台敵人多久檢查一次視線
export const SHARE_R = 40 * DS; // 交戰中的友軍在這個距離內看得到目標時，共享目標位置
export const LOST_T = 8; // 整個小隊都看不到目標這麼久就轉成搜索
export const SEARCH_T = 14; // 搜索這麼久找不到就回到待機
export const RADIO_R = 22 * DS; // 發現目標後通知附近友軍的距離（指揮官 MT 在場時 ×2）
export const RADIO_DL = 0.8; // 通知的延遲
export const STALL_T = 30; // 場上沒有交戰中的敵人這麼久，最近的待機小隊開始搜索玩家
// 聲音：開火的武器類型 → 聽得到的距離
export const NOISE = {
  bullet: 45 * DS,
  shotgun: 40 * DS,
  laser: 40 * DS,
  empbeam: 35 * DS,
  shell: 55 * DS,
  missile: 55 * DS,
  grenade: 55 * DS,
  melee: 14 * DS,
  emp: 30 * DS,
};
for (const k in NOISE) NOISE[k] *= NOISE_K;
export const NOISE_QB = 18 * DS * NOISE_K;

// 仇恨：每受到 1% AP 的傷害 +1，每秒衰減；目前的目標要被超過 STICKY 倍才換
export const THREAT_DECAY = 0.15;
export const THREAT_NEAR = 30 * DS; // 距離加成＝THREAT_NEAR／距離
export const THREAT_LOCK = 8; // 玩家正鎖定我
export const STICKY = 1.3;

// 攻擊權杖：每個目標同時最多 TOKEN_MAX 台「主攻」，權重合計不超過預算（節奏導演依壓力在 TOKEN_BUDGET 的範圍裡調整）；
// 敵對 AC 一律主攻（不佔名額，但在場時其他人的預算少 1）。沒拿到權杖的「壓制」：退到外圈、少量且散的射擊、不放招式。
export const TOKEN_MAX = 3;
export const TOKEN_BUDGET = [1.5, 4]; // 壓力最高／最低時
export const TOKEN_HOLD = [4, 7]; // 拿著權杖的秒數
export const TOKEN_REST = [2, 3.5]; // 交出後多久才能再拿
export const TOKEN_W = {
  siege: 2.5,
  qtank: 2,
  patrol3: 1.5,
  mth: 2,
  tank: 2,
  strider: 2,
  heli: 2,
  mt_stomp: 2,
  mt_mortar: 1,
  mt_shield: 1,
  mauler_a: 2,
  mauler_b: 2,
  mauler_c: 2,
  mauler_d: 2,
  mauler_e: 2,
  hoplite_a: 1.5,
  hoplite_b: 1.5,
  hoplite_c: 1.5,
  hoplite_d: 1.5,
  hoplite_e: 1.5,
}; // 其他＝1
export const SUP_FIRE = 0.3; // 壓制時的開火機率倍率
export const SUP_SPREAD = 1.7; // 壓制時的擴散倍率
export const SUP_RING = [34 * DS, 48 * DS]; // 壓制時保持的距離
export const SUP_SPECIAL_DT = 0.4; // 壓制時特殊敵人（迫擊砲、主題專屬敵人）攻擊計時的速度
export const HOLDER_IDLE_FIRE = 0.4; // 主攻但招式冷卻中的一般射擊倍率
// 不參與權杖（一直照原本的方式行動）：支援類、部位、目標物、分身
export const NO_TOKEN = new Set([
  'repair',
  'dome',
  'dropship',
  'part',
  'objective',
  'convoy',
  'holo',
  'laserpost',
]);
// 有預警的招式（主攻時才放，mech-moves.js）：依類型（ENEMY_TYPES 的鍵），沒有的依 ai
// ---- 外殼機體的新招式（2026-12-09，docs/shell-moves-design.md；行為在 entities/mech-moves2.js）----
// need＝要哪種武器（null＝不用）、d＝[最近, 最遠]（舊尺度的公尺，× DS）、pose＝[機身姿勢, 準備, 出手, 收招]（秒；
// 招式照這三個時間跑）、cue＝[打到前幾秒, 之後幾秒]（「!」的提示，data/melee.js 的 CUE_POST 同樣的意思）、
// fly＝飛行的才放、gnd＝在地面上的才放、name＝頭上的小字
export const MOVE_DEF = {
  // 逆足步行機
  stompJump: {
    need: null,
    d: [9, 38],
    gnd: 1,
    pose: ['spring', 0.6, 0.75, 0.8],
    cue: [1.35, 0.3],
    name: '躍擊踏落',
  },
  crouchShot: {
    need: ['bullet'],
    d: [10, 60],
    gnd: 1,
    pose: ['crouch', 0.5, 1.5, 0.4],
    cue: [0.5, 1.5],
    name: '蹲姿架射',
  },
  kick: {
    need: null,
    d: [0, 5.5],
    gnd: 1,
    pose: ['lunge', 0.42, 0.25, 0.6],
    cue: [0.42, 0.25],
    name: '蹴擊',
  },
  // 四足砲擊機
  brace: {
    need: ['shell', 'bullet', 'laser'],
    d: [14, 85],
    gnd: 1,
    pose: ['brace', 0.9, 1.5, 1.2],
    cue: [0.9, 1.5],
    name: '駐鋤齊射',
  },
  creep: {
    need: ['bullet', 'shell'],
    d: [14, 70],
    gnd: 1,
    pose: ['recoil', 0.5, 2.2, 0.6],
    cue: [1.4, 1.8],
    name: '步進砲擊',
  },
  slam: { need: null, d: [0, 8], gnd: 1, pose: ['rear', 0.7, 0.3, 0.9], cue: [0.7, 0.3], name: '踏擊' },
  // 四足砲車
  ram: { need: null, d: [10, 45], gnd: 1, pose: ['lunge', 0.7, 1.2, 1.0], cue: [0.7, 1.2], name: '衝撞' },
  runGun: { need: ['bullet', 'shotgun'], d: [8, 45], gnd: 1, pose: ['lean', 0.3, 2.6, 0.4], name: '奔射' },
  // 六足砲車
  highShot: {
    need: ['shell', 'bullet', 'laser'],
    d: [16, 85],
    gnd: 1,
    pose: ['rise', 0.8, 0.9, 0.7],
    cue: [0.95, 0.6],
    name: '升高俯射',
  },
  trample: {
    need: null,
    d: [4, 18],
    gnd: 1,
    pose: ['rear', 0.5, 1.9, 0.7],
    cue: [0.75, 1.6],
    name: '連踏推進',
  },
  // 四足小型機（飛行）
  dive: {
    need: ['bullet', 'laser', 'shotgun'],
    d: [14, 60],
    fly: 1,
    pose: ['nod', 0.8, 1.6, 0.6],
    cue: [0.9, 1.5],
    name: '俯衝掠襲',
  },
  deploy: {
    need: ['bullet', 'laser', 'missile', 'shell'],
    d: [12, 50],
    fly: 1,
    pose: ['brace', 0.9, 3.4, 0.8],
    name: '著陸砲台化',
  },
  pass: {
    need: null,
    d: [10, 50],
    fly: 1,
    pose: ['lunge', 0.7, 1.1, 0.5],
    cue: [0.7, 1.1],
    name: '輪流突擊',
  },
  // 四足小型機的專屬敵人（2026-12-12：電鰻、拋網、迴旋刃各一招，衝撞／觀測用上面的機型招式，熔岩潛行貼地所以用蹲姿架射）
  shockDive: {
    need: null,
    d: [6, 30],
    fly: 1,
    pose: ['spring', 0.9, 0.55, 0.6],
    cue: [1.15, 0.3],
    name: '躍水電擊',
  },
  netRain: {
    need: null,
    d: [8, 45],
    fly: 1,
    pose: ['hail', 1.2, 0.3, 0.6],
    cue: [1.2, 0.3],
    name: '撒網壓制',
  },
  bladeSpin: {
    need: null,
    d: [8, 45],
    fly: 1,
    pose: ['wind', 0.75, 1.1, 0.5],
    cue: [0.75, 1.1],
    name: '迴旋刃衝刺',
  },
  // 三足機
  spinSweep: {
    need: null,
    d: [0, 8.5],
    gnd: 1,
    pose: ['wind', 0.7, 0.45, 0.9],
    cue: [0.7, 0.3],
    name: '迴旋掃擊',
  },
  // 六種新敵人的招牌招式
  saturate: {
    need: ['shell', 'bullet'],
    d: [16, 90],
    gnd: 1,
    pose: ['brace', 1.4, 2.2, 2.0],
    cue: [1.4, 2.2],
    name: '飽和砲擊',
  },
  suppress: { need: ['bullet'], d: [10, 60], gnd: 1, pose: ['crouch', 0.4, 3.0, 0.5], name: '壓制推進' },
  mark: { need: null, d: [10, 70], pose: ['hail', 0.3, 2.0, 0.4], name: '標定' },
  jturn: { need: ['bullet'], d: [8, 50], gnd: 1, pose: ['lean', 0.35, 1.3, 0.5], name: '甩尾反向' },
  pounce: {
    need: null,
    d: [3.5, 10],
    gnd: 1,
    pose: ['spring', 0.35, 0.55, 0.3],
    cue: [0.85, 0.3],
    name: '跳撲',
  },
  rally: { need: null, d: [0, 90], pose: ['hail', 1.2, 0.4, 0.8], name: '號令齊射' },
  // 人形（步兵機甲 HOPLITE、重裝機甲 MAULER）
  toss: { need: null, d: [10, 40], gnd: 1, pose: ['lunge', 0.6, 0.3, 0.6], name: '手榴彈' },
  slashRush: {
    need: ['melee'],
    d: [8, 36],
    gnd: 1,
    pose: ['lunge', 0.5, 1.2, 0.5],
    cue: [0.6, 1.2],
    name: '突進連斬',
  },
  bulwark: {
    need: ['bullet', 'shotgun'],
    d: [8, 50],
    gnd: 1,
    pose: ['crouch', 0.4, 3.0, 0.5],
    name: '舉盾推進',
  },
};
// 原本九種招式出手時的機身姿勢（[姿勢, 準備, 出手, 收招]；時間照 mech-moves.js 各招式的）
export const MOVE_POSE = {
  burst: ['nod', 0.45, 0.75, 0.4],
  aimShot: ['recoil', 0.7, 0.2, 0.6],
  volley: ['hail', 0.9, 0.25, 0.7],
  charge: ['shake', 0.8, 0.2, 0.7],
  sweep: ['sway', 0.8, 1.8, 0.6],
  dash: ['lunge', 0.55, 0.9, 0.6],
  lob: ['recoil', 0.55, 0.2, 0.9],
  beep: ['shake', 0.75, 0.3, 0.3],
};
export const MOVES = {
  mt: ['burst', 'crouchShot', 'stompJump'],
  mth: ['aimShot', 'volley', 'stompJump'],
  turret: ['sweep', 'volley'],
  drone: ['charge', 'dive', 'deploy', 'pass'],
  tank: ['aimShot', 'sweep', 'highShot', 'trample'],
  // 步行砲台（四足的砲擊機）：頭頂的主砲架砲、手臂的雙管砲點放；右肩的武器依外觀（雷射蓄力／導彈齊射／榴彈），沒有那種武器的招式自動略過
  strider: ['aimShot', 'brace', 'charge', 'volley', 'creep', 'lob', 'burst', 'slam'],
  // 組合機體的新敵人
  siege: ['aimShot', 'saturate', 'volley', 'slam', 'burst'],
  qtank: ['aimShot', 'suppress', 'sweep', 'ram'],
  scout: ['burst', 'mark', 'kick'],
  patrol3: ['burst', 'jturn', 'ram'],
  crawlmine: ['beep', 'pounce'],
  cmdcar: ['volley', 'rally'],
  mt_shot: ['dash', 'kick'],
  mt_gren: ['lob', 'crouchShot'],
  mt_mortar: ['kick'],
  mt_stomp: ['stompJump', 'kick'],
  kami: ['beep'],
  swarm: ['beep'],
  heli: ['strafeRun', 'aimShot'],
  mt_shield: ['burst', 'kick'],
  mt_cmd: ['burst', 'crouchShot'],
  // 重裝機甲 MAULER（格鬥型 mauler_c 沒有預警招式：衝過來近戰）
  mauler_a: ['burst', 'dash', 'bulwark'],
  mauler_b: ['aimShot', 'lob', 'ram'],
  mauler_c: ['slashRush', 'slam'],
  mauler_d: ['charge', 'ram'],
  mauler_e: ['volley', 'burst', 'slam'],
  // 步兵機甲 HOPLITE
  hoplite_a: ['burst', 'crouchShot', 'toss'],
  hoplite_b: ['sweep', 'burst', 'toss'],
  hoplite_c: ['dash', 'slashRush'],
  hoplite_d: ['burst', 'toss'],
  hoplite_e: ['volley', 'aimShot'],
  // 各地圖專屬敵人裡用砲車／三足機／小型機外殼的：機型的招式（各自的專屬攻擊照舊）
  skater: ['ram', 'runGun'],
  smoker: ['ram'],
  fueler: ['ram'],
  patrol: ['highShot', 'trample'],
  watercannon: ['trample'],
  harpoon: ['trample'],
  scav: ['spinSweep', 'ram'],
  forklift: ['spinSweep'],
  sprayer: ['spinSweep'],
  spacemt: ['spinSweep'],
  riveter: ['spinSweep', 'ram'],
  welder: ['spinSweep', 'ram'],
  heatguard: ['spinSweep'],
  vacuum: ['spinSweep'],
  jammer: ['dive', 'pass'],
  crystal: ['dive', 'pass'],
  // 四足小型機的專屬敵人（各自的專屬攻擊照舊；招式只在自己的攻擊沒在進行時放，mech-moves2.js 的 mvOwnBusy）
  eel: ['shockDive', 'pass'],
  netter: ['netRain', 'pass'],
  boomer: ['bladeSpin'],
  rammer: ['pass'],
  spotter: ['mark', 'pass'],
  magmadrone: ['crouchShot'], // 貼地潛行的機型（不是飛的）：浮出之後蹲姿架射
};
// 節奏導演：最近 STRESS_T 秒受到的傷害（AP 比例）與目前 AP 決定壓力 0～1
export const STRESS_T = 6;
// 一直照原本方式行動的支援類（壓制時不放慢）
export const SUPPORT_AI = new Set(['repair', 'dome', 'dropship', 'commander']);
// 看不到目標時移動去找射線的（其他的照自己的移動方式）
export const SEEK_AI = new Set([
  'mt',
  'ac',
  'sniper',
  'rain',
  'bastion',
  'duelist',
  'rusher',
  'flank',
  'strider',
  'drone',
  'heli',
  'shield',
  'commander',
  'stomper',
]);
// 壓制時不衝過來、改在外圈繞的
export const CHARGE_AI = new Set(['rusher', 'kamikaze', 'swarm', 'flank', 'stomper']);
