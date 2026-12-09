// 三足的機體（外殼 trike，2026-12-09 使用者提供的整台 GLB：前面兩隻大腳＋後面一隻帶雙輪的腳、方盒形的頭、高 5 m）：
// 各地圖專屬的步行機與作業機共用的外觀（docs/glb-to-proc.md 第 10 節）。類型、AI、行為、數值都不變，只換外觀。
// 配件裝在身體左右與上方：
//   r／l＝身體左右拿的武器（零件的 id：真的手上武器，掛在頭的兩側、朝正前方）
//   sides＝{ r, l }：那一側換成的設備（render/proc/index.js 的 PROC_SHELLS.trike.sides 的鍵；只有外觀）
//   top／top2＝上方（後面艙體的頂上）的肩上武器（零件的 id；會開火，傷害以 slotDmg 壓低：強度和換外觀以前差不多）
// 骨架借四足的零件；數值照原本的零件組合算（MechEntity 的 opts.statAsm）
export const TRIKE_SCALE = 0.5; // × 建模尺寸 10 m ＝ 5 m
const TRIKE_BODY = { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' };
const TOP_DMG = 0.3; // 上方多出來的武器的傷害倍率
export const trike = (
  stat,
  { r = 'w_none', l = 'w_none', top = 'bw_none', top2 = 'bw_none', sides } = {},
) => ({
  scale: TRIKE_SCALE,
  radius: 1.9,
  shell: 'trike',
  shellSide: sides,
  statAsm: { head: stat.head, core: stat.core, arms: stat.arms, legs: stat.legs },
  ...(top !== 'bw_none' || top2 !== 'bw_none' ? { slotDmg: { rback: TOP_DMG, lback: TOP_DMG } } : {}),
  gen: () => ({ ...stat, ...TRIKE_BODY, rarm: r, larm: l, rback: top, lback: top2 }),
});
