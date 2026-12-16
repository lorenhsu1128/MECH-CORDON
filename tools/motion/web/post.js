// 動作工坊：生成之後的修整（機甲骨架）——遮罩（每個部位用生成的／手寫的／混合）、關節上下限的檢查與夾回。
// 都是純函式：輸入生成的片段（每格一個關鍵影格，度數）與手寫的片段（關鍵影格的內插），輸出最後的片段。

// 部位 → 關節（片段的鍵）
export const GROUPS = {
  torso: { name: '上身與骨盆', j: ['torso', 'twist', 'hip', 'drop'] },
  head: { name: '頭', j: ['head'] },
  armR: { name: '右手', j: ['upR', 'foreR', 'wpnR'] },
  armL: { name: '左手', j: ['upL', 'foreL', 'wpnL'] },
  legs: { name: '雙腳', j: ['thighR', 'kneeR', 'footR', 'thighL', 'kneeL', 'footL'] },
};
const GROUP_OF = Object.fromEntries(Object.entries(GROUPS).flatMap(([g, o]) => o.j.map((j) => [j, g])));
export const groupOf = (j) => GROUP_OF[j];

// 關節的上下限（度；drop 是舊尺度的公尺）：和擬合（mech.js 的 fit）用的範圍相同，3D 擺姿勢的滑桿也用它
export const LIMITS = {
  torso: [
    [-69, 69],
    [-34, 34],
  ],
  twist: [[-75, 75]],
  hip: [[-90, 90]],
  drop: [[0, 2.5]],
  head: [
    [-52, 52],
    [-80, 80],
  ],
  upR: [
    [-180, 180],
    [-92, 92],
    [-180, 180],
  ],
  upL: [
    [-180, 180],
    [-92, 92],
    [-180, 180],
  ],
  foreR: [
    [-3, 149],
    [-52, 52],
  ],
  foreL: [
    [-3, 149],
    [-52, 52],
  ],
  wpnR: [
    [-180, 180],
    [-180, 180],
    [-180, 180],
  ],
  wpnL: [
    [-180, 180],
    [-180, 180],
    [-180, 180],
  ],
  thighR: [
    [-80, 132],
    [-34, 34],
    [-52, 52],
  ],
  thighL: [
    [-80, 132],
    [-34, 34],
    [-52, 52],
  ],
  kneeR: [[-149, 2]],
  kneeL: [[-149, 2]],
  footR: [[-69, 69]],
  footL: [[-69, 69]],
};
const isLen = (j) => j === 'drop' || j === 'root';

// 生成的片段 gen＋手寫的片段 hand（MotionRig 的片段格式）→ 最後的片段
// o.mask：{ 部位: 'gen'｜'keys'｜0～1（生成的比例） }，o.clamp：超出上下限的夾回
// 回傳 { clip, over: 超出上下限的格數（夾回之前）, overAt: [格的索引] }
export function finalClip(MR, gen, hand, o = {}) {
  const mask = o.mask || {};
  const anyMask = Object.values(mask).some((v) => v !== 'gen' && v !== undefined && v !== 1);
  const overAt = [];
  const keys = gen.keys.map((k, i) => {
    let p = k.p;
    if (anyMask) {
      const H = MR.clipPose(hand, k.t); // 弧度
      p = {};
      const js = new Set([...Object.keys(k.p), ...Object.keys(H)]);
      for (const j of js) {
        const m = mask[groupOf(j)];
        const w = m === 'keys' ? 0 : typeof m === 'number' ? m : 1;
        const hv = H[j] ? H[j].map((x) => (isLen(j) ? x : (x * 180) / Math.PI)) : null;
        const gv = k.p[j];
        if (w >= 1 || !hv) {
          if (gv) p[j] = gv.slice();
        } else if (w <= 0 || !gv) p[j] = hv.map((x) => Math.round(x * 100) / 100);
        else p[j] = gv.map((x, n) => Math.round((x * w + (hv[n] ?? x) * (1 - w)) * 100) / 100);
      }
    }
    let bad = false;
    const out = {};
    for (const j in p) {
      const L = LIMITS[j];
      out[j] = p[j].map((x, n) => {
        if (!L || !L[n]) return x;
        const [lo, hi] = L[n];
        if (x < lo - 0.5 || x > hi + 0.5) bad = true;
        return o.clamp ? Math.min(hi, Math.max(lo, x)) : x;
      });
    }
    if (bad) overAt.push(i);
    return { t: k.t, e: k.e || 'lin', p: out };
  });
  return { clip: { ...gen, keys }, over: overAt.length, overAt };
}
