// 四足的小型機（外殼 quaddrone，2026-12-09 使用者提供的整台 GLB：四足、圓頂的機身、高 4 m）：無人機共用的外觀
// （docs/glb-to-proc.md 第 10 節）。無人機照舊在空中飛（flying／hoverH 不變：腳收起來、靠推進器懸浮），
// 類型、AI、行為、數值都不變，只換外觀；機身兩側依類型換上專屬的武器或設備：
//   r／l＝那一側拿的武器（零件的 id：真的手上武器，掛在莢艙的位置、照常開火）
//   sides＝{ r, l }：那一側換成的設備（render/proc/index.js 的 PROC_SHELLS.quaddrone.sides 的鍵；只有外觀），
//          'none'＝拆下來；沒給而且沒拿武器＝原本的莢艙
// 骨架借四足的零件；數值照原本的零件組合算（MechEntity 的 opts.statAsm）
export const DRONE_SCALE = 0.4; // × 建模尺寸 10 m ＝ 4 m
const DRONE_BODY = { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' };
export const qdrone = (stat, { r = 'w_none', l = 'w_none', sides } = {}) => ({
  scale: DRONE_SCALE,
  radius: 1.6,
  shell: 'quaddrone',
  shellSide: sides,
  statAsm: { head: stat.head, core: stat.core, arms: stat.arms, legs: stat.legs },
  gen: () => ({ ...stat, ...DRONE_BODY, rarm: r, larm: l, rback: 'bw_none', lback: 'bw_none' }),
});
