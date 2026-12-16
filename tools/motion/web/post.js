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

// ---------- 片段的求值（任何骨架：axes＝{ 關節: 軸 }；和遊戲 melee-anim.js 的 clipPose 同一套規則） ----------
const EASE = {
  lin: (u) => u,
  in: (u) => u * u * u,
  out: (u) => 1 - (1 - u) ** 3,
  io: (u) => (u < 0.5 ? 4 * u * u * u : 1 - (-2 * u + 2) ** 3 / 2),
  back: (u) => {
    const c = 1.9;
    return 1 + (c + 1) * (u - 1) ** 3 + c * (u - 1) ** 2;
  },
  hold: (u) => (u < 1 ? 0 : 1),
};
const TRACKS = new WeakMap();
// 進度 ph（0～1）的姿勢：{ 關節: [值] }（角度換成弧度、壓低是長度）
export function evalClip(clip, ph, axes) {
  let T = TRACKS.get(clip);
  if (!T) {
    T = {};
    for (const k of [...clip.keys].sort((a, b) => a.t - b.t))
      for (const [j, v] of Object.entries(k.p || {}))
        if (axes[j] && Array.isArray(v)) (T[j] = T[j] || []).push({ t: k.t, v, e: k.e });
    TRACKS.set(clip, T);
  }
  const out = {};
  for (const j in T) {
    const tr = T[j];
    let v;
    if (ph <= tr[0].t) v = tr[0].v;
    else if (ph >= tr[tr.length - 1].t) v = tr[tr.length - 1].v;
    else {
      let i = 0;
      while (i < tr.length - 2 && tr[i + 1].t <= ph) i++;
      const a = tr[i],
        b = tr[i + 1];
      const u = (EASE[b.e] || EASE.io)((ph - a.t) / Math.max(1e-6, b.t - a.t));
      v = a.v.map((x, n) => x + ((b.v[n] !== undefined ? b.v[n] : x) - x) * u);
    }
    out[j] = isLen(j) ? v.slice() : v.map((x) => (x * Math.PI) / 180);
  }
  return out;
}

// 生成的片段 gen＋手寫的片段 hand → 最後的片段（sk＝骨架的 spec()：groups、limits、pose）
// o.mask：{ 部位: 'gen'｜'keys'｜0～1（生成的比例） }，o.clamp：超出上下限的夾回
// 回傳 { clip, over: 超出上下限的格數（夾回之前）, overAt: [格的索引] }
export function finalClip(sk, gen, hand, o = {}) {
  const mask = o.mask || {};
  const LIM = sk.limits;
  const gOf = Object.fromEntries(Object.entries(sk.groups).flatMap(([g, x]) => x.j.map((j) => [j, g])));
  const anyMask = Object.values(mask).some((v) => v !== 'gen' && v !== undefined && v !== 1);
  const overAt = [];
  const keys = gen.keys.map((k, i) => {
    let p = k.p;
    if (anyMask) {
      const H = sk.pose(hand, k.t); // 弧度
      p = {};
      const js = new Set([...Object.keys(k.p), ...Object.keys(H)]);
      for (const j of js) {
        const m = mask[gOf[j]];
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
      const L = LIM[j];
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
