// 組合機體（2026-12-09 使用者定案：各機型的部位互相組合成新機體，取代非機甲／載具類的一般敵人；docs/glb-to-proc.md 第 10 節）：
// 每個部位各自指定外殼（render/proc/index.js 的 PROC_SHELLS；buildMech 的 opts.shell＝{ legs, core, head, arms }）。
// 類型、AI、行為、數值都不變，只換外觀。mixfoe(原本的零件組合, 選項) → 類型定義展開的欄位：
//   legs／core／head／arms＝各部位的外殼（head、arms 沒給＝和機身同一台；arms: 'none'＝沒有手臂）
//   k＝整台再乘的倍率（實際的大小＝下半身那一台的倍率 × k）
//   main＝主武器（掛在頭的武器槽：子彈從頭上的砲口出來）、r／l＝兩側（或手上）的武器、top＝上方的肩上武器
//   headAlt＝頭換成的設備（PROC_ALTS 的鍵；'none'＝拆掉）、sides＝{ r, l } 兩側換成的設備（只有外觀）
//   flip＝倒掛（整台上下顛倒；數字＝翻轉的高度，建模尺寸）
// 骨架的腳照下半身那一台；數值照原本的零件組合算（MechEntity 的 opts.statAsm）
export const MIX_SIZE = {
  gunwalker: 0.59,
  quadcannon: 0.8,
  quadcart: 0.6,
  hexcart: 0.6,
  quaddrone: 0.4,
  qdlite: 0.4,
  trike: 0.5,
};
const MIX_R = {
  gunwalker: 1.6,
  quadcannon: 2.6,
  quadcart: 2.2,
  hexcart: 2.6,
  quaddrone: 1.6,
  qdlite: 1.6,
  trike: 1.9,
};
const QUAD = { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' };
const CARRIER = { gunwalker: { head: 'h_scan', core: 'c_nat', arms: 'a_ml', legs: 'l_rj' } };
const car = (k) => CARRIER[k] || QUAD;
export const mixfoe = (stat, o) => {
  const { legs, core, k = 1, main, r = 'w_none', l = 'w_none', top = 'bw_none', headAlt, sides, flip } = o;
  const head = o.head || core,
    arms = o.arms === 'none' ? 'hexcart' : o.arms || core; // 沒有手臂＝借六足砲車的（空的區塊）
  const same = legs === core && core === head && head === arms;
  return {
    scale: +(MIX_SIZE[legs] * k).toFixed(3),
    radius: +(MIX_R[legs] * k).toFixed(2),
    shell: same ? legs : { legs, core, head, arms },
    shellHead: headAlt,
    shellSide: sides,
    shellFlip: flip,
    statAsm: { head: stat.head, core: stat.core, arms: stat.arms, legs: stat.legs },
    ...(main ? { extraWeapons: { lback: main } } : {}),
    gen: () => ({
      ...stat,
      ...car(core),
      legs: car(legs).legs,
      rarm: r,
      larm: l,
      rback: top,
      lback: 'bw_none',
    }),
  };
};
