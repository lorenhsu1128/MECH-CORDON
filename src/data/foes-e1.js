// 地圖專屬敵人（E1 組）：火山熔爐帶（主線第 7 章；docs/campaign-expansion-design.md 第 10 節）。欄位同 data/foes.js 的 FOES。
// 行為在 entities/mech-foe-e1.js，模型在 render/foe-models-e1.js。res＝[實彈, 爆發, 能量] 的額外減傷（−0.25＝弱點）。

import { mixfoe } from './foe-mix.js';
import { trike } from './foe-trike.js';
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
export const FOE_AI_E1 = ['slagger', 'heatguard', 'magmadrone', 'bellows'];

export const FOES_E1 = {
  slagger: {
    theme: 'volcano',
    foe: 'slagger',
    cost: 2,
    name: '熔渣投擲機',
    pal: 'mx_slag',
    hpMul: 0.6,
    dmgMul: 0.75,
    stabMul: 1.2,
    ai: 'slagger',
    wantDist: 34,
    speedMul: 0.8,
    turnRate: 2,
    res: [0, -0.25, 0],
    intro: '熔渣投擲機：把熔渣拋到預警圈裡，落地後燒一陣子——看到地上的圈就離開；靠近它打，它轉身很慢',
    // 組合機體（data/foe-mix.js）：三足機的腳＋砲擊機的砲塔與主砲（拋熔渣）
    ...mixfoe({ ...HEAVY }, { legs: 'trike', core: 'quadcannon', arms: 'none' }),
  },
  heatguard: {
    theme: 'volcano',
    foe: 'heatguard',
    cost: 2.5,
    max: 3,
    name: '耐熱重裝步行機',
    pal: 'tk_heat',
    hpMul: 0.9,
    dmgMul: 0.8,
    stabMul: 1.6,
    ai: 'heatguard',
    wantDist: 10,
    speedMul: 0.85,
    res: [0.2, 0, -0.25],
    intro:
      '耐熱重裝步行機：踩熔岩不會受傷，貼近用火焰噴射器燒你；噴完會過熱一下——這時打它最痛，能量武器特別有效',
    // 三足的機體：右側原本的機槍、左側火焰噴射器、上方加特林
    ...trike({ ...MID }, { r: 'w_mg', sides: { l: 'flame' }, top: 'bw_gat' }),
  },
  magmadrone: {
    theme: 'volcano',
    foe: 'magmadrone',
    cost: 2,
    max: 3,
    name: '熔岩潛行無人機',
    pal: 'qd_magma',
    hpMul: 0.4,
    dmgMul: 0.7,
    stabMul: 0.8,
    ai: 'magmadrone',
    wantDist: 26,
    speedMul: 1.2,
    turnRate: 3,
    res: [-0.25, 0, 0.2],
    intro:
      '熔岩潛行無人機：潛在地下時打不到，浮出來射一輪熔岩彈就再潛下去——看到地面冒火光就準備，浮出的那一下打它',
    // 四足的小型機：右側原本的機槍
    ...qdrone({ ...MID, legs: 'l_bp2' }, { r: 'w_mg' }),
  },
  bellows: {
    theme: 'volcano',
    foe: 'bellows',
    cost: 2,
    max: 2,
    name: '熱風鼓風機',
    pal: 'mx_bellow',
    hpMul: 0.7,
    dmgMul: 0.6,
    stabMul: 2.5,
    ai: 'bellows',
    wantDist: 18,
    speedMul: 0.5,
    turnRate: 1.5,
    res: [0, 0.2, -0.25],
    intro: '熱風鼓風機：蓄氣之後噴出熱風，把附近的機體往外吹（小心被吹進熔岩）——蓄氣時繞到後面，或跳起來躲',
    // 組合機體（data/foe-mix.js）：六足的腳＋砲車的機身（風道），主砲換成大噴口
    ...mixfoe({ ...HEAVY }, { legs: 'hexcart', core: 'quadcart', arms: 'none', headAlt: 'nozzle' }),
  },
};
