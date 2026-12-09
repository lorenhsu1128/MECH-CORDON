// 四足小型機的輕量版（外殼 qdlite）：同一個來源、同樣的切法，每個區塊的三角形數約三分之一——
// 給一次出現很多隻的小型敵人用（實驗體、寄生纏附體、漂流水雷浮標、爬行雷群；2026-12-09 的規劃）
export * from './cfg.mjs';
import { PIECES as P0 } from './cfg.mjs';
export const OUT = 'pieces_lite';
export const JOINTS_JS = ['src/render/proc/tmp_qdlite_joints.js', 'TMP_QDLITE_JOINTS'];
export const PIECES = Object.fromEntries(
  Object.entries(P0).map(([k, v]) => [
    k,
    v.tris ? { ...v, tris: Math.max(90, Math.round(v.tris * 0.3)) } : v,
  ]),
);
