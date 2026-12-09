// 地圖專屬敵人擴充 B1：第 1 章三個主題（荒野、沙丘、礦坑）的新敵人（欄位同 data/foes.js 的 FOES）。
// 行為在 entities/mech-foe-b1.js，模型在 render/foe-models-b1.js；res＝[實彈, 爆發, 能量] 的額外減傷（負的＝弱點）。
// 招式的狀態以 bossVis 同步給客機（各型的位元意義寫在 mech-foe-b1.js 的檔頭），移動的物件（旋風、瞄準點、探照方向）用 bx。

import { mixfoe } from './foe-mix.js';
import { cart } from './foe-cart.js';

const LIGHT = {
  head: 'h_lt',
  core: 'c_lt',
  arms: 'a_lt',
  legs: 'l_bp2',
  booster: 'b_hi',
  generator: 'g_fast',
  fcs: 'f_near',
  rarm: 'w_mg',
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

export const FOES_b1 = {
  // ---- 荒涼工業荒野 ----
  harpoon: {
    theme: 'wasteland',
    foe: 'harpoon',
    cost: 2,
    max: 2,
    name: '魚叉拖車',
    pal: 'hk_rust',
    hpMul: 0.6,
    dmgMul: 0.55,
    stabMul: 1.3,
    ai: 'harpoon',
    wantDist: 22,
    speedMul: 0.8,
    turnRate: 2,
    res: [0, -0.25, 0], // 怕爆發
    intro: '魚叉拖車：鉤頭發紅光就是要射鋼索了，被鉤住會被拖過去——用 QB 掙脫，或打它讓鋼索斷掉',
    // 六足的砲車（大台的輪式敵人）：主砲換成魚叉發射器（鋼索從砲口射出；原本的機槍也從這裡打）
    ...cart(HEAVY, { main: 'w_mg', head: 'harpoon', hex: true }),
  },
  smoker: {
    theme: 'wasteland',
    foe: 'smoker',
    cost: 1.5,
    max: 2,
    name: '煙幕投射車',
    pal: 'qk_ash',
    hpMul: 0.45,
    dmgMul: 0.5,
    stabMul: 1,
    ai: 'smoker',
    wantDist: 34,
    speedMul: 0.85,
    turnRate: 2.2,
    res: [-0.25, 0, 0], // 怕實彈
    intro: '煙幕投射車：灰色圈是煙幕彈的落點，煙裡不能鎖定也看不到外面——離開煙幕，優先擊破它',
    // 四足的砲車：主砲換成煙幕彈的發射筒（原本的機槍也從這裡打）
    ...cart(HEAVY, { main: 'w_mg', head: 'smoke' }),
  },
  // ---- 沙丘地帶 ----
  ridgesniper: {
    theme: 'dunes',
    foe: 'ridgesniper',
    cost: 2,
    max: 2,
    name: '沙脊狙擊機',
    pal: 'mx_dune',
    hpMul: 0.4,
    dmgMul: 0.7,
    stabMul: 0.8,
    ai: 'ridgesniper',
    wantDist: 60,
    speedMul: 0.7,
    turnRate: 1.6,
    res: [0, 0, -0.25], // 怕能量
    intro: '沙脊狙擊機：趴在沙丘稜線上，藍色瞄準線亮起 1.5 秒後一擊很重——躲到沙丘後面擋住射線',
    // 組合機體（data/foe-mix.js）：逆足的腳＋小型機的圓頂＋六足砲車的長砲管
    ...mixfoe({ ...LIGHT }, { legs: 'gunwalker', core: 'quaddrone', head: 'hexcart', arms: 'none' }),
  },
  twister: {
    theme: 'dunes',
    foe: 'twister',
    cost: 2.5,
    max: 1,
    name: '旋風產生機',
    pal: 'mx_twist',
    hpMul: 0.75,
    dmgMul: 0.6,
    stabMul: 2,
    ai: 'twister',
    wantDist: 30,
    speedMul: 0.35,
    turnRate: 1.2,
    res: [0, -0.25, 0], // 怕爆發
    intro: '旋風產生機：放出會追著你的沙塵旋風，捲進去會受傷並被帶著走——擊破產生機旋風就會消失',
    // 組合機體（data/foe-mix.js）：六足的腳＋小型機的圓頂，兩側是旋風的產生器
    ...mixfoe({ ...HEAVY }, { legs: 'hexcart', core: 'quaddrone', sides: { r: 'intake', l: 'intake' } }),
  },
  // ---- 礦坑遺跡 ----
  blaster: {
    theme: 'desert',
    foe: 'blaster',
    cost: 2,
    max: 2,
    name: '坍方爆破手',
    pal: 'mx_blast',
    hpMul: 0.5,
    dmgMul: 0.65,
    stabMul: 1,
    ai: 'blaster',
    wantDist: 26,
    speedMul: 0.95,
    turnRate: 2.6,
    res: [-0.25, 0, 0], // 怕實彈
    intro: '坍方爆破手：頭頂閃燈、地上出現裂紋圈就是要坍方了，快離開——落下的岩塊會留下來當掩體',
    // 組合機體（data/foe-mix.js）：逆足步行機，兩側換成炸藥莢艙
    ...mixfoe(
      { ...LIGHT },
      {
        legs: 'gunwalker',
        core: 'gunwalker',
        arms: 'quaddrone',
        main: 'w_hg',
        sides: { r: 'msl', l: 'msl' },
      },
    ),
  },
  lamp: {
    theme: 'desert',
    foe: 'lamp',
    cost: 1.5,
    max: 2,
    name: '礦燈哨兵',
    pal: 'mx_lamp',
    hpMul: 0.55,
    dmgMul: 0.5,
    stabMul: 1.1,
    ai: 'lamp',
    wantDist: 30,
    speedMul: 0.5,
    turnRate: 1.5,
    res: [-0.25, 0, 0], // 怕實彈
    intro: '礦燈哨兵：被探照燈照到，全場的敵人都會知道你的位置——從上方打燈頭，傷害加重並讓燈熄 8 秒',
    // 組合機體（data/foe-mix.js）：四足小型機＋三足機的方頭（探照燈），右側機槍
    ...mixfoe({ ...HEAVY }, { legs: 'quaddrone', core: 'quaddrone', head: 'trike', r: 'w_mg' }),
  },
};
