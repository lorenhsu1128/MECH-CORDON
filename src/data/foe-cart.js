// 四足的砲車（外殼 quadcart，2026-12-09 使用者提供的整台 GLB：四足、機身一門主砲、沒有手臂、高 6 m）：
// 各地圖專屬的砲車共用的外觀（docs/glb-to-proc.md 第 10 節）。主砲（頭）可以依地圖換成專屬的武器（shellHead＝
// render/proc/index.js 的 PROC_SHELLS.quadcart.heads 的鍵；沒給＝原本的主砲）。
// cart(原本的零件組合, 選項) → 類型定義展開的欄位：
//   main＝主武器的 id（掛在頭上的武器槽，子彈從主砲的砲口出來；沒有＝這一型的攻擊是自己的行為，例如水砲）
//   head＝換上的頭、rback＝右肩（機身頂）的武器
// 骨架借四足的零件；數值照原本的零件組合算（MechEntity 的 opts.statAsm），強度和換外觀以前一樣
export const CART_SCALE = 0.6; // × 建模尺寸 10 m ＝ 6 m
const CART_BODY = { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' };
// hex＝大台的輪式敵人用六足的砲車（外殼 hexcart，同一天使用者提供的另一台：六足、砲塔與主砲、高 6 m；步態照蠍型機獸）
export const cart = (stat, { main = null, head, rback = 'bw_none', hex = false } = {}) => ({
  scale: CART_SCALE,
  radius: hex ? 2.6 : 2.2,
  shell: hex ? 'hexcart' : 'quadcart',
  shellHead: head,
  statAsm: { head: stat.head, core: stat.core, arms: stat.arms, legs: stat.legs },
  ...(main ? { extraWeapons: { lback: main } } : {}),
  gen: () => ({ ...stat, ...CART_BODY, rarm: 'w_none', larm: 'w_none', rback, lback: 'bw_none' }),
});
