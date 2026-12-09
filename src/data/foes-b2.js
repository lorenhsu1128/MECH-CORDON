// 地圖專屬敵人擴充（B2 組）：第 2 章的集散場、階梯水壩、汙染淹沒城區各 2 種
// 欄位同 data/foes.js 的 FOES（由 FOES 尾端展開登記）；行為在 entities/mech-foe-b2.js，模型在 render/foe-models-b2.js。
// res＝[實彈, 爆發, 能量] 的額外減傷（−0.25 弱點、＋0.2 抗性，data/attrs.js）。

import { mixfoe } from './foe-mix.js';
import { trike } from './foe-trike.js';
import { qdrone } from './foe-drone.js';
import { cart } from './foe-cart.js';

const BASE = {
  head: 'h_hv',
  core: 'c_hv',
  arms: 'a_hv',
  legs: 'l_tk',
  booster: 'b_std',
  generator: 'g_std',
  fcs: 'f_std',
  rarm: 'w_none',
  larm: 'w_none',
  rback: 'bw_none',
  lback: 'bw_none',
};

export const FOES_b2 = {
  // ---- 貨運集散場 ----
  riveter: {
    theme: 'industrial',
    foe: 'riveter',
    cost: 1.5,
    name: '鉚釘槍步行機',
    pal: 'tk_rivet',
    hpMul: 0.45,
    dmgMul: 0.6,
    stabMul: 1,
    ai: 'riveter',
    wantDist: 18,
    group: 2,
    speedMul: 0.9,
    turnRate: 3,
    res: [0.2, 0, -0.25],
    intro:
      '鉚釘槍步行機：槍口亮橘光後射出黏性鉚釘，黏上 3 秒後爆炸——看到瞄準線就 QB 閃開，黏上了連按兩次 QB 甩掉',
    // 三足的機體：兩側是鉚釘槍
    ...trike({ ...BASE }, { sides: { r: 'rivet', l: 'rivet' } }),
  },
  welder: {
    theme: 'industrial',
    foe: 'welder',
    cost: 1.5,
    name: '電焊步行機',
    pal: 'tk_weld',
    hpMul: 0.5,
    dmgMul: 0.6,
    stabMul: 0.9,
    ai: 'welder',
    wantDist: 6,
    group: 2,
    speedMul: 1.15,
    turnRate: 4,
    res: [0, -0.25, 0.2],
    intro: '電焊步行機：貼近後焊槍亮起藍光，電弧連上就會吸走 EN——拉開 12 m 以上電弧就斷，爆發武器特別有效',
    // 三足的機體：兩側是電焊的焊槍
    ...trike({ ...BASE }, { sides: { r: 'weld', l: 'weld' } }),
  },
  // ---- 階梯水壩 ----
  watercannon: {
    theme: 'dam',
    foe: 'watercannon',
    cost: 2.5,
    max: 2,
    name: '高壓水砲車',
    pal: 'hk_water',
    hpMul: 0.8,
    dmgMul: 0.7,
    stabMul: 1.8,
    ai: 'watercannon',
    wantDist: 26,
    speedMul: 0.7,
    turnRate: 1.8,
    res: [0.2, 0, -0.25],
    intro: '高壓水砲車：砲口冒出白霧後噴出水柱，傷害不高但衝擊極大、容易失衡——白霧出現就橫移躲開',
    // 六足的砲車（大台的輪式敵人）：主砲換成水砲管（水柱是它自己的行為，從砲口噴出來）
    ...cart(BASE, { head: 'water', hex: true }),
  },
  turbine: {
    theme: 'dam',
    foe: 'turbine',
    cost: 2.5,
    max: 2,
    name: '渦輪吸入機',
    pal: 'mx_turb',
    hpMul: 1,
    dmgMul: 0.7,
    stabMul: 3,
    ai: 'turbine',
    wantDist: 0,
    speedMul: 0.2,
    turnRate: 1.2,
    res: [0.2, -0.25, 0],
    intro: '渦輪吸入機：打開前蓋後把周圍 18 m 的機體吸向葉片——往外 QB 脫離，前蓋打開時從正面打渦輪傷害 ×1.6',
    // 組合機體（data/foe-mix.js）：六足的腳＋小型機的圓頂，右側機槍、左側吸入口
    ...mixfoe(
      { ...BASE },
      { legs: 'hexcart', core: 'quaddrone', k: 1.15, r: 'w_mg', sides: { l: 'intake' } },
    ),
  },
  // ---- 汙染淹沒城區 ----
  eel: {
    theme: 'flooded',
    foe: 'eel',
    cost: 1.5,
    name: '電鰻無人機',
    pal: 'qd_eel',
    hpMul: 0.35,
    dmgMul: 0.6,
    stabMul: 0.6,
    ai: 'eel',
    flying: true,
    hoverH: 0.5,
    wantDist: 12,
    group: 2,
    speedMul: 1.25,
    turnRate: 3,
    res: [-0.25, 0, 0.2],
    intro: '電鰻無人機：貼著水面游，水面出現電流紋後放電，範圍內泡在水裡的機體持續受傷——離開水面或跳起來',
    // 四足的小型機：兩側是放電器
    ...qdrone({ ...BASE }, { sides: { r: 'shock', l: 'shock' } }),
  },
  buoy: {
    theme: 'flooded',
    foe: 'buoy',
    cost: 1,
    max: 2,
    name: '漂流水雷浮標',
    pal: 'mx_buoy',
    hpMul: 0.03,
    dmgMul: 0.6,
    stabMul: 0.3,
    ai: 'buoy',
    flying: true,
    hoverH: 0.3,
    wantDist: 0,
    group: 3,
    speedMul: 0.35,
    turnRate: 1,
    res: [0, 0, 0],
    explodeOnDeath: { dmg: 600, impact: 1100, splash: 6 },
    intro: '漂流水雷浮標：成群漂過來，靠近 4 m 就爆炸——遠遠射爆它，爆炸也會炸到旁邊的敵人',
    // 組合機體（data/foe-mix.js）：四足小型機＋三足機的方頭（引信），兩側是水雷
    ...mixfoe(
      { ...BASE },
      { legs: 'qdlite', core: 'qdlite', head: 'trike', k: 0.7, sides: { r: 'msl', l: 'msl' } },
    ),
  },
};
