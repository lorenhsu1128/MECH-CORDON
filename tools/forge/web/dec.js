// 模型工坊：「減面」分頁（docs/model-forge-design.md 第 8 節；WSL 端 tools/forge/wsl/dec.sh）。
// 一個 GLB → 一次做好幾級目標面數，每一級：只看形狀減面 → xatlas 重新展 UV（不重疊）→ 從原網格烘焙顏色＋法線貼圖，
// 並排比較四個方位的算繪（貼圖／素模）、相似度、形狀偏差與 UV 的檢查（超出、重疊、沒烘到），挑一級下載。
import { Viewer } from '/mechsheet/viewer.js';
import {
  $,
  esc,
  S,
  api,
  act,
  toast,
  pickFile,
  changed,
  lightbox,
  fileUrl,
  sendTo,
  itemHead,
  bindHead,
  logBlock,
  fmtSec,
} from './app.js';

// 依種類的建議（test-results/remesh/ 的實測：人物與武器 2 萬面就看不出差別、載具約 5 萬、整台機甲 5～10 萬）
export const DEC_KINDS = [
  ['anime', '人物', [50000, 20000, 8000]],
  ['weapon', '武器', [20000, 8000, 2000]],
  ['vehicle', '載具', [50000, 20000, 8000]],
  ['mech', '整台機甲', [100000, 50000, 20000]],
  ['gear', '道具／地圖物件', [8000, 2000, 500]],
  ['free', '自訂', [20000]],
];
// 3D 比較台的種類：機獸照整台機甲
const kindOf = (k) => DEC_KINDS.find((x) => x[0] === (k === 'beast' ? 'mech' : k)) || DEC_KINDS[0];
const nfmt = (n) => (n >= 10000 ? (n / 10000).toFixed(n % 10000 ? 1 : 0) + ' 萬' : n.toLocaleString());

// ── 表單 ──
export function decForm(el) {
  const pend = S.pending && S.pending.tab === 'dec' ? S.pending : null;
  S.pending = null;
  let glb = null; // 上傳的 GLB（data URL）
  const src = pend && pend.src ? pend.src : null; // 其他項目的 GLB（{ id, f }）
  const kind0 = (pend && pend.kind && kindOf(pend.kind)[0]) || 'anime';
  el.innerHTML = `<div class="panel form">
    <div class="row"><h2 style="margin:0">減面</h2></div>
    <p class="dim" style="margin:0">GLB 的面數太高（TRELLIS.2 固定約 30 萬面）→ 一次做好幾級的目標面數並排比較。做法：只看形狀減面 → 重新展 UV（xatlas：不重疊、島之間留間距）→ 從原本的模型把顏色＋法線細節烘焙回來，所以原本的貼圖接縫不會被減面弄壞；每一級都檢查 UV（超出、重疊、沒烘到的像素）。</p>
    <label>模型（GLB）</label><div class="row"><button id="dGlb">選 GLB…</button><span id="dGlbNote" class="dim">${src ? esc(`來自 ${src.id}：${src.f}`) : '（也可以從 3D 比較台的引擎卡片按「減面」帶過來）'}</span></div>
    <div class="grid2">
      <label>名稱<input type="text" id="dName" value="${esc((pend && pend.name) || '')}" placeholder="（選填）" /></label>
      <label>種類（決定建議的面數）<select id="dKind">${DEC_KINDS.map(([k, n, t]) => `<option value="${k}">${n}（${t.map(nfmt).join('／')}）</option>`).join('')}</select></label>
      <label>目標面數（三角形，逗號分隔、最多 6 級）<input type="text" id="dTargets" /></label>
      <label>貼圖<select id="dTex"><option value="1024">1024×1024</option><option value="2048">2048×2048</option><option value="4096">4096×4096</option></select></label>
    </div>
    <label class="full"><input type="checkbox" id="dNrm" checked /> 也烘焙法線貼圖（補回減面掉的細小凹凸；實測素模的相似度約多 0.01）</label>
    <div class="row full"><button id="dGo" class="primary">開始</button><span class="dim" id="dEst"></span></div></div>`;
  const q = (id) => el.querySelector('#' + id);
  q('dKind').value = kind0;
  q('dTex').value = String((pend && pend.tex) || 2048);
  const setTargets = () => (q('dTargets').value = kindOf(q('dKind').value)[2].join(', '));
  if (pend && Array.isArray(pend.targets)) q('dTargets').value = pend.targets.join(', ');
  else setTargets();
  const targets = () =>
    q('dTargets')
      .value.split(/[,，、\s]+/)
      .map((x) => Math.round(+x.replace(/萬$/, '') * (/萬$/.test(x) ? 10000 : 1)))
      .filter((x) => x > 0);
  const est = () => {
    const n = targets().length;
    // 實測：每一級約 10～30 秒（面數越多、UV 檢查越久）＋原模型的算繪
    q('dEst').textContent = n ? `預估約 ${Math.max(1, Math.ceil((20 + n * 25) / 60))} 分鐘` : '';
  };
  q('dKind').onchange = () => {
    setTargets();
    est();
  };
  q('dTargets').oninput = est;
  est();
  q('dGlb').onclick = () =>
    pickFile((file) => {
      const r = new FileReader();
      r.onload = () => {
        glb = r.result;
        q('dGlbNote').textContent = `${file.name}（${(file.size / 1048576).toFixed(1)} MB）`;
        if (!q('dName').value) q('dName').value = file.name.replace(/\.glb$/i, '');
      };
      r.readAsDataURL(file);
    }, '.glb');
  q('dGo').onclick = async () => {
    if (!glb && !src) return toast('請先選一個 GLB');
    const t = targets();
    if (!t.length || t.some((x) => x < 100 || x > 500000)) return toast('目標面數要在 100～500000 之間');
    const b = {
      kind: 'dec',
      name: q('dName').value.trim() || undefined,
      req: { targets: t, tex: +q('dTex').value, nrm: q('dNrm').checked, kind: q('dKind').value },
    };
    if (glb) b.glb = glb;
    else b.srcs = [src];
    q('dGo').disabled = true;
    const r = await act(() => api('POST', 'new', b), '已排進佇列');
    q('dGo').disabled = false;
    if (r && r.id) location.hash = r.id;
  };
}

// ── 項目 ──
const pct = (x, d = 2) => (x == null ? '—' : (x * 100).toFixed(d) + '%');
const kb = (b) =>
  b == null ? '—' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB';
export function decView(el, it) {
  const id = it.meta.id;
  const R = it.result;
  const req = it.meta.req;
  const sig = [
    it.summary.status,
    it.job && [it.job.msg, it.job.i],
    R && R.t,
    it.meta.name,
    it.log.length > 0,
  ];
  if (!changed('view', sig)) return;
  if (S.viewer) S.viewer.dispose();
  S.viewer = null;
  const running = ['running', 'queued'].includes(it.summary.status);
  const head = itemHead(it);
  const info = `<div class="panel dim">目標面數：${(req.targets || []).map(nfmt).join('、')}・貼圖 ${req.tex}×${req.tex}・${req.nrm ? '含法線貼圖' : '只有顏色'}</div>`;
  if (!R || !R.levels) {
    el.innerHTML = `${head}${info}${running ? '<div class="panel dim">減面中…（每一級：減面 → 展 UV → 烘焙 → 算繪）</div>' : ''}${logBlock(it)}`;
    bindHead(el, it);
    return;
  }
  const O = R.orig;
  const Ls = R.levels;
  const ok = Ls.filter((l) => !l.error);
  const row = (l) => {
    if (l.error) return `<tr><td>${nfmt(l.n)}</td><td colspan="9" class="bad">${esc(l.error)}</td></tr>`;
    const u = l.uv || {};
    const c = l.check || {};
    return `<tr><td>${nfmt(l.n)}</td><td class="n" title="${l.nodec ? '原本的面數就比目標少：沒有減，只重新展 UV、重新烘焙' : ''}">${(l.tris || 0).toLocaleString()}${l.nodec ? '（沒有減）' : ''}</td>
      <td class="n ${l.ss_color < 0.95 ? 'bad' : ''}">${l.ss_color != null ? l.ss_color.toFixed(3) : '—'}</td>
      <td class="n ${l.ss_clay < 0.95 ? 'bad' : ''}">${l.ss_clay != null ? l.ss_clay.toFixed(3) : '—'}</td>
      <td class="n">${l.cham != null ? l.cham.toFixed(3) + '%' : '—'}</td>
      <td class="n ${u.overlap > 0.005 ? 'bad' : ''}">${pct(u.overlap)}</td>
      <td class="n ${u.out > 0 ? 'bad' : ''}">${pct(u.out)}</td>
      <td class="n">${pct(u.cover, 0)}</td>
      <td class="n ${l.miss > 0.002 ? 'bad' : ''}">${pct(l.miss)}</td>
      <td class="n">${kb(l.bytes)}</td>
      <td class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '通過' : esc((c.msgs || []).join('；'))}</td></tr>`;
  };
  const table = `<div class="panel"><h3 style="margin-top:0">每一級的比較（相似度：四個方位的算繪和原模型比 SSIM，1＝完全相同；0.95 以下標紅）</h3>
    <table class="mt"><tr><td>目標</td><td class="n">三角形</td><td class="n">貼圖相似 ↑</td><td class="n">造型相似 ↑</td><td class="n">形狀偏差 ↓</td><td class="n">UV 重疊</td><td class="n">UV 超出</td><td class="n">貼圖利用</td><td class="n">沒烘到</td><td class="n">GLB</td><td>檢查</td></tr>
    <tr class="dim"><td>原本</td><td class="n">${(O.tris || 0).toLocaleString()}</td><td class="n">1</td><td class="n">1</td><td class="n">0</td><td colspan="4"></td><td class="n">${kb(O.bytes)}</td><td></td></tr>
    ${Ls.map(row).join('')}</table>
    <p class="dim" style="font-size:12px;margin:6px 0 0">形狀偏差＝表面之間的平均距離（對角線長度的 %）。UV 重疊＝貼圖像素被兩個以上三角形蓋到的比例；沒烘到＝射線沒打到原模型的像素（已經用鄰近的顏色補上）。處理 ${fmtSec(R.sec || 0)}。</p></div>`;
  const strip = (
    title,
    cols,
    clays,
    extra,
  ) => `<div class="panel"><div class="row"><h3 style="margin:0">${title}</h3><span style="flex:1"></span>${extra || ''}</div>
    <div class="vs">${cols.map((f) => `<img src="${fileUrl(id, f, R.t)}" data-zoom="${esc(f)}" loading="lazy" />`).join('')}</div>
    <div class="vs">${clays.map((f) => `<img src="${fileUrl(id, f, R.t)}" data-zoom="${esc(f)}" loading="lazy" />`).join('')}</div></div>`;
  const strips =
    strip(`原本（${(O.tris || 0).toLocaleString()} 面）`, O.views, O.clay) +
    ok
      .map((l) =>
        strip(
          `${(l.tris || 0).toLocaleString()} 面${l.check && !l.check.ok ? ' <span class="chip bad">要注意</span>' : ''}`,
          l.views,
          l.clay,
          `<button class="small" data-cmp="${esc(l.views[0])}|${esc(O.views[0])}">和原本比</button>
          <button class="small" data-view="${esc(l.glb)}" data-title="${l.tris} 面">3D 檢視</button>
          <a class="btn small" href="${fileUrl(id, l.glb, '', true)}">GLB</a>
          <a class="btn small" href="${fileUrl(id, l.col)}" target="_blank">顏色貼圖</a>
          ${l.nrm ? `<a class="btn small" href="${fileUrl(id, l.nrm)}" target="_blank">法線貼圖</a>` : ''}`,
        ),
      )
      .join('');
  el.innerHTML = `${head}${info}${table}
    <div class="panel row"><span class="dim">想換其他面數：</span><button class="small" id="dAgain">用這個模型、改設定再做一次</button></div>
    <div class="panel" id="vBox" hidden><div class="row"><h3 style="margin:0" id="vTitle"></h3><span style="flex:1"></span><button class="small" id="vClose">關閉 3D 檢視</button></div><div class="viewer" id="vEl" style="height:480px"></div></div>
    ${strips}${logBlock(it)}`;
  bindHead(el, it);
  for (const z of el.querySelectorAll('[data-zoom]'))
    z.onclick = () => lightbox([fileUrl(id, z.dataset.zoom, R.t)], z.dataset.zoom);
  for (const b of el.querySelectorAll('[data-cmp]'))
    b.onclick = () => {
      const [a, o] = b.dataset.cmp.split('|');
      lightbox([fileUrl(id, o, R.t), fileUrl(id, a, R.t)], '左：原本　右：減面');
    };
  for (const b of el.querySelectorAll('[data-view]'))
    b.onclick = () => {
      $('vBox').hidden = false;
      $('vTitle').textContent = b.dataset.title;
      if (!S.viewer) S.viewer = new Viewer($('vEl'));
      S.viewer.load(fileUrl(id, b.dataset.view), b.dataset.title);
      $('vBox').scrollIntoView({ behavior: 'smooth' });
    };
  $('vClose').onclick = () => {
    $('vBox').hidden = true;
    if (S.viewer) S.viewer.dispose();
    S.viewer = null;
  };
  $('dAgain').onclick = () =>
    sendTo(
      'dec',
      { id, f: 'in/mesh.glb' },
      { name: it.meta.name, kind: req.kind, targets: req.targets, tex: req.tex },
    );
}
