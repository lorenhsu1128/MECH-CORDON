// 地圖專屬敵人（E2 組）：移動要塞「方舟」（主線第 8 章；docs/campaign-expansion-design.md 第 10 節）。欄位同 data/foes.js 的 FOES。
// 行為在 entities/mech-foe-e2.js，模型在 render/foe-models-e2.js。res＝[實彈, 爆發, 能量] 的額外減傷（−0.25＝弱點）。

import { mixfoe } from './foe-mix.js';
import { qdrone } from './foe-drone.js';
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
const MID = {
  head: 'h_std',
  core: 'c_std',
  arms: 'a_std',
  legs: 'l_bp',
  booster: 'b_std',
  generator: 'g_std',
  fcs: 'f_std',
  rarm: 'w_none',
  larm: 'w_none',
  rback: 'bw_none',
  lback: 'bw_none',
};

// 行為的 ai 名稱（房主與客機都用來判斷是不是這一組的敵人）
export const FOE_AI_E2 = ['popturret', 'boarder', 'railgunner', 'spotter'];

export const FOES_E2 = {
  popturret: {
    theme: 'ark',
    foe: 'popturret',
    cost: 1.5,
    max: 4,
    name: '甲板升降砲塔',
    pal: 'mx_pop',
    hpMul: 0.5,
    dmgMul: 0.7,
    stabMul: 1.5,
    ai: 'popturret',
    wantDist: 40,
    speedMul: 0,
    turnRate: 2.5,
    res: [0, -0.25, 0],
    intro:
      '甲板升降砲塔：降在甲板下時打不到，井框的燈亮起就會升起來射一輪——升起的那幾秒打它，爆發武器特別有效',
    // 組合機體（data/foe-mix.js）：小型機的腳（矮）＋六足砲車的砲塔與砲管
    ...mixfoe({ ...HEAVY }, { legs: 'quaddrone', core: 'hexcart', arms: 'none' }),
  },
  boarder: {
    theme: 'ark',
    foe: 'boarder',
    cost: 2,
    max: 3,
    name: '登艦突擊兵',
    pal: 'mt',
    scale: 0.95,
    hpMul: 0.6,
    dmgMul: 0.8,
    stabMul: 0.9,
    ai: 'boarder',
    radius: 1.4,
    wantDist: 20,
    speedMul: 1.15,
    res: [-0.25, 0, 0.2],
    intro: '登艦突擊兵：腳下出現紅圈之後會撲過來砸地——看到圈就橫移離開，它落地之後會停一下',
    gen: () => ({ ...MID, legs: 'l_rj', rarm: 'w_sg' }),
  },
  railgunner: {
    theme: 'ark',
    foe: 'railgunner',
    cost: 2.5,
    max: 2,
    name: '甲板軌道砲兵',
    pal: 'mt',
    scale: 1.05,
    hpMul: 0.7,
    dmgMul: 0.8,
    stabMul: 1.4,
    ai: 'railgunner',
    radius: 1.6,
    wantDist: 55,
    speedMul: 0.7,
    res: [0.2, 0, -0.25],
    intro:
      '甲板軌道砲兵：藍色的瞄準線跟著你充能，線停住之後就發射——線停住的那一下橫移或 QB；發射後散熱，這時打它最痛',
    gen: () => ({ ...MID, legs: 'l_hv', rarm: 'w_lr' }),
  },
  spotter: {
    theme: 'ark',
    foe: 'spotter',
    cost: 1.5,
    max: 2,
    name: '艦橋觀測無人機',
    pal: 'qd_ark',
    hpMul: 0.35,
    dmgMul: 0.7,
    stabMul: 0.6,
    ai: 'spotter',
    flying: true,
    hoverH: 6,
    wantDist: 30,
    speedMul: 1,
    turnRate: 3,
    res: [-0.25, 0, 0],
    intro: '艦橋觀測無人機：探照燈照到你就會引導砲擊落在你身邊——離開光圈，或先把它打下來',
    // 四足的小型機：右側是標定器、左側是感測器
    ...qdrone({ ...MID, legs: 'l_bp2' }, { sides: { r: 'eye', l: 'repair' } }),
  },
};
