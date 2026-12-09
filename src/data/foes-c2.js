// 地圖專屬敵人擴充（C2 組）：舊宇宙港、洋上都市、高空軌道各兩種（欄位同 data/foes.js 的 FOES）
// 行為在 entities/mech-foe-c2.js，模型在 render/foe-models-c2.js。res＝[實彈, 爆發, 能量] 的額外減傷（−0.25＝弱點）。
// laserK＝雷射類（type 'laser'）打它的傷害倍率（共用的受傷處理套用）。

import { mixfoe } from './foe-mix.js';
import { qdrone } from './foe-drone.js';
import { cart } from './foe-cart.js';

const LIGHT = {
  head: 'h_lt',
  core: 'c_lt',
  arms: 'a_lt',
  legs: 'l_bp2',
  booster: 'b_hi',
  generator: 'g_fast',
  fcs: 'f_near',
  rarm: 'w_none',
  larm: 'w_none',
  rback: 'bw_none',
  lback: 'bw_none',
};
const HEAVY = {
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

// 行為的 ai 名稱（房主與客機都用來判斷是不是這一組的敵人）
export const FOE_AI_C2 = ['fueler', 'missilerack', 'netter', 'boomer', 'mirror', 'focus'];

export const FOES_C2 = {
  // ---- 舊宇宙港 ----
  fueler: {
    theme: 'spaceport',
    foe: 'fueler',
    cost: 2,
    name: '燃料洩漏車',
    pal: 'qk_fuel',
    hpMul: 0.55,
    dmgMul: 0.7,
    stabMul: 1.1,
    ai: 'fueler',
    wantDist: 9,
    speedMul: 1.05,
    turnRate: 2.5,
    res: [-0.25, 0, 0],
    explodeOnDeath: { dmg: 520, impact: 900, splash: 8 },
    intro:
      '燃料洩漏車：在你附近灑燃料，幾秒後點火變成燃燒地面——看到油漬就離開；打爆它會整片燒起來，別在近處擊破',
    // 四足的砲車：主砲換成燃料的噴嘴（燃料從砲口灑出去；原本的機槍也從這裡打）
    ...cart(HEAVY, { main: 'w_mg', head: 'fuel' }),
  },
  missilerack: {
    theme: 'spaceport',
    foe: 'missilerack',
    cost: 3,
    max: 2,
    name: '誘導飛彈架',
    pal: 'mx_rack',
    hpMul: 0.9,
    dmgMul: 0.8,
    stabMul: 3,
    ai: 'missilerack',
    wantDist: 0,
    speedMul: 0.2,
    turnRate: 1.2,
    res: [0, -0.25, 0],
    intro: '誘導飛彈架：發射慢速的大型追蹤飛彈，一發很痛——把飛彈打下來，或繞到障礙物後面讓它撞上去',
    // 組合機體（data/foe-mix.js）：六足砲車，主砲換成重導彈架
    ...mixfoe({ ...HEAVY }, { legs: 'hexcart', core: 'hexcart', arms: 'none', headAlt: 'rack' }),
  },
  // ---- 洋上都市 ----
  netter: {
    theme: 'xylem',
    foe: 'netter',
    cost: 1.5,
    name: '拋網無人機',
    pal: 'qd_net',
    hpMul: 0.3,
    dmgMul: 0.55,
    stabMul: 0.6,
    ai: 'netter',
    flying: true,
    hoverH: 4,
    wantDist: 16,
    group: 2,
    speedMul: 1.1,
    turnRate: 4,
    res: [-0.25, 0, 0],
    intro: '拋網無人機：白色預警線之後射出捕獲網，被網住會變慢、不能跳——橫移躲開預警線，被網住就用近戰割開',
    // 四足的小型機：兩側是拋網筒
    ...qdrone({ ...LIGHT }, { sides: { r: 'net', l: 'net' } }),
  },
  boomer: {
    theme: 'xylem',
    foe: 'boomer',
    cost: 1.5,
    name: '迴旋刃無人機',
    pal: 'qd_blade',
    hpMul: 0.32,
    dmgMul: 0.6,
    stabMul: 0.6,
    ai: 'boomer',
    flying: true,
    hoverH: 3,
    wantDist: 18,
    group: 2,
    speedMul: 1.15,
    turnRate: 4,
    res: [0, 0, -0.25],
    intro: '迴旋刃無人機：丟出的迴旋刃會飛回來，去程躲開之後還要注意回程——刃丟出去時本體沒有武器',
    // 四足的小型機：兩側是迴旋刃
    ...qdrone({ ...LIGHT }, { sides: { r: 'blade', l: 'blade' } }),
  },
  // ---- 高空軌道 ----
  mirror: {
    theme: 'orbit',
    foe: 'mirror',
    cost: 2,
    name: '反射鏡衛星',
    pal: 'mx_mirror',
    hpMul: 0.45,
    dmgMul: 0.55,
    stabMul: 0.6,
    ai: 'mirror',
    flying: true,
    hoverH: 9,
    wantDist: 26,
    speedMul: 0.9,
    turnRate: 3,
    laserK: 0.3,
    res: [-0.25, 0, 0],
    intro: '反射鏡衛星：鏡面讓雷射只有 30% 的效果，改用實彈或爆發武器；它會聚光射出光束，看到黃線就移動',
    // 組合機體（data/foe-mix.js）：四足小型機，兩側是鏡面；照舊懸浮
    ...mixfoe({ ...LIGHT }, { legs: 'quaddrone', core: 'quaddrone', sides: { r: 'shield', l: 'shield' } }),
  },
  focus: {
    theme: 'orbit',
    foe: 'focus',
    cost: 2.5,
    max: 2,
    name: '聚光鏡陣列',
    pal: 'mx_focus',
    hpMul: 0.8,
    dmgMul: 0.7,
    stabMul: 3,
    ai: 'focus',
    wantDist: 0,
    speedMul: 0.2,
    turnRate: 1,
    res: [0, -0.25, 0],
    intro: '聚光鏡陣列：追蹤光束照越久越痛（黃色 → 紅色）——躲到掩體後面切斷光束',
    // 組合機體（data/foe-mix.js）：六足砲車，主砲換成雷射砲、兩側是鏡面
    ...mixfoe(
      { ...HEAVY },
      {
        legs: 'hexcart',
        core: 'hexcart',
        arms: 'quaddrone',
        headAlt: 'laser',
        sides: { r: 'shield', l: 'shield' },
      },
    ),
  },
};
