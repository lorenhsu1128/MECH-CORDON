// 動作工坊：品質指標（第 5 期）。每一格：擬合誤差、著地的腳滑動、腳穿進地面、關節超出上下限、抖動。
// 只量、不改；結果畫在時間軸下方的色帶（每格依最嚴重的一項上色）並列在「修整」的統計。
import { rootAt, rootToWorld } from './foot.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// 門檻：[注意, 嚴重]
export const Q_TH = {
  err: [0.05, 0.15], // 擬合誤差（1 − cos 的平均）
  slide: [0.02, 0.06], // 著地的腳這一格滑動（顯示的單位 ÷ 身高）
  pen: [0.01, 0.03], // 腳底低於地面（÷ 身高）
  over: [1, 8], // 超出上下限的度數
  jit: [0.02, 0.05], // 手腳的加速度（身高／格²；30 Hz）
};
export const Q_NAMES = {
  err: '擬合誤差',
  slide: '腳滑',
  pen: '穿地',
  over: '超出上下限',
  jit: '抖動',
};

// rig, sk：角色骨架；clip：最後的片段（度數，每格一個關鍵影格）；raw：夾回之前的片段；res：生成的結果
export function quality(rig, sk, clip, raw, res) {
  const keys = clip.keys,
    n = keys.length;
  const H = 9.7; // 顯示時的身高（機甲與人形都放大到 9.7）
  const up = V(0, 1, 0);
  const per = Array.from({ length: n }, () => ({ err: 0, slide: 0, pen: 0, over: 0, jit: 0 }));
  // 擬合誤差
  if (res.errs) res.errs.forEach((e, i) => per[i] && (per[i].err = e));
  // 超出上下限（夾回之前）
  const lim = sk.limits || {};
  (raw || clip).keys.forEach((k, i) => {
    let o = 0;
    for (const j in k.p) {
      const L = lim[j];
      if (!L) continue;
      k.p[j].forEach((v, a) => {
        const r = L[a];
        if (r) o = Math.max(o, r[0] - v, v - r[1]);
      });
    }
    if (per[i]) per[i].over = Math.max(0, o);
  });
  // 腳：穿地與著地的滑動（世界＝片段的位置轉回根節點的軌跡）
  rig.zero();
  const base = {};
  for (const U of ['R', 'L']) {
    const e = sk.eff('foot' + U);
    base[U] = e ? e.getWorldPosition(V()).y : 0;
  }
  const prev = {};
  const ends = ['handR', 'handL', 'footR', 'footL'].filter((k) => sk.eff(k));
  const track = []; // 抖動：手腳（原地的座標）每格的位置
  for (let i = 0; i < n; i++) {
    rig.apply(sk.toRad(keys[i].p));
    track.push(ends.map((k) => sk.eff(k).getWorldPosition(V())));
    const w = res.root ? rootToWorld(rig, rootAt(res.root, keys, keys[i].t), res.k || 1) : null;
    for (const [U, h, t] of [
      ['L', 0, 1],
      ['R', 2, 3],
    ]) {
      const e = sk.eff('foot' + U);
      if (!e) continue;
      let p = e.getWorldPosition(V());
      per[i].pen = Math.max(per[i].pen, (base[U] - p.y) / H);
      if (w) p = p.applyAxisAngle(up, w.yaw).add(w.p);
      const c = res.contacts && res.contacts[i] && (res.contacts[i][h] >= 0.5 || res.contacts[i][t] >= 0.5);
      if (c && prev[U])
        per[i].slide = Math.max(per[i].slide, Math.hypot(p.x - prev[U].x, p.z - prev[U].z) / H);
      prev[U] = c ? p : null;
    }
  }
  rig.zero();
  // 抖動：手腳位置的二次差分（看得到的抖動；關節角度的二次差分會被沿骨頭的扭轉這種看不出來的變化干擾）
  for (let i = 1; i < n - 1; i++) {
    let m = 0;
    track[i].forEach((p, e) => {
      const a = track[i - 1][e],
        c = track[i + 1][e];
      m = Math.max(m, Math.hypot(a.x - 2 * p.x + c.x, a.y - 2 * p.y + c.y, a.z - 2 * p.z + c.z) / H);
    });
    per[i].jit = m;
  }
  // 每格的等級：0 好、1 注意、2 嚴重
  const lv = per.map((q) => {
    let l = 0;
    for (const k in Q_TH) {
      if (q[k] >= Q_TH[k][1]) l = 2;
      else if (q[k] >= Q_TH[k][0]) l = Math.max(l, 1);
    }
    return l;
  });
  const sum = {};
  for (const k in Q_TH) {
    const vs = per.map((q) => q[k]);
    sum[k] = { max: Math.max(...vs), bad: vs.filter((v) => v >= Q_TH[k][0]).length };
  }
  return { per, lv, sum, n, score: Math.round(100 * (1 - lv.reduce((a, x) => a + x, 0) / (2 * n))) };
}

// 時間軸下方的色帶
export function drawStrip(cv, q, keys) {
  const w = (cv.width = cv.clientWidth || 600),
    h = (cv.height = 8);
  const g = cv.getContext('2d');
  g.clearRect(0, 0, w, h);
  if (!q) return;
  const col = ['#3c6e47', '#d7b13a', '#e0524a'];
  for (let i = 0; i < q.n; i++) {
    const x0 = keys[i].t * w,
      x1 = (keys[i + 1] ? keys[i + 1].t : 1) * w;
    g.fillStyle = col[q.lv[i]];
    g.fillRect(x0, 0, Math.max(1, x1 - x0 + 0.5), h);
  }
}

// 統計的文字（HTML）
export function qualityHtml(q) {
  const f = (k, v) =>
    k === 'err' ? v.toFixed(3) : k === 'over' ? v.toFixed(1) + '°' : (v * 100).toFixed(1) + '%';
  return (
    `<b>品質 ${q.score}</b>（${q.n} 格）<br>` +
    Object.keys(Q_TH)
      .map((k) => {
        const s = q.sum[k];
        const cls = s.max >= Q_TH[k][1] ? 'stale' : s.max >= Q_TH[k][0] ? 'warn' : 'dim';
        return `<span class="${cls}">${Q_NAMES[k]}：最大 ${f(k, s.max)}，${s.bad} 格</span>`;
      })
      .join('<br>')
  );
}
// 白話的建議（第 11 節的 11a：「檢查」面板）：q＝quality() 的結果、g＝動作的設定 → [{ lv 0 好／1 注意／2 嚴重, t 文字 }]
export function qualityAdvice(q, g = {}) {
  if (!q) return [];
  const S = q.sum,
    out = [];
  const n = (k) => S[k].bad;
  if (n('pen'))
    out.push({
      lv: S.pen.max >= Q_TH.pen[1] ? 2 : 1,
      t: `腳穿進地面（${n('pen')} 格）→ ${g.footLock ? '把那附近的關鍵影格蹲低（drop）調小一點' : '勾下面的「腳底」鎖住，或把那附近的關鍵影格蹲低一點'}。`,
    });
  if (n('slide'))
    out.push({
      lv: S.slide.max >= Q_TH.slide[1] ? 2 : 1,
      t: g.footLock
        ? `著地的腳還有一點滑（${n('slide')} 格）→ 在腳該踩住的地方多加一個關鍵影格。`
        : `著地的腳在滑（${n('slide')} 格）→ 勾下面的「腳底」鎖住，馬上就會套用。`,
    });
  if (n('jit'))
    out.push({
      lv: S.jit.max >= Q_TH.jit[1] ? 2 : 1,
      t: `有抖動（${n('jit')} 格，時間軸下方黃紅的地方）→ 按「三個版本」挑最順的，或把那一段的時間拉長。`,
    });
  if (n('err'))
    out.push({
      lv: S.err.max >= Q_TH.err[1] ? 2 : 1,
      t: `生成的動作和你擺的姿勢差比較多（${n('err')} 格）→ 兩個關鍵姿勢差太多時，在中間多加一個。`,
    });
  if (n('over'))
    out.push({
      lv: 1,
      t: `有關節轉過頭（${n('over')} 格）${g.clamp !== false ? '，已經自動夾回' : ''} → 看起來不自然的話，調整那附近的關鍵影格。`,
    });
  if (!out.length) out.push({ lv: 0, t: '動作很順，可以直接到「④ 輸出」。' });
  else if (q.score >= 90) out.unshift({ lv: 0, t: '整體很順，下面幾點有空再修。' });
  return out;
}
