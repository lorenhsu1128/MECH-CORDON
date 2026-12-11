// 模型工坊：3D 的分頁（docs/model-forge-design.md 的 M3 比較台、M1 機甲 → 外殼、M2 槽位素材、M4 重新上貼圖）。
// 表單 benchForm（依分頁）、項目 benchView：每個引擎一張卡片（各版本的四視圖、指標、秒數、顯示卡記憶體、授權），
// 外殼與槽位素材另有「選定」與整理的結果。
import { Viewer } from '/mechsheet/viewer.js';
import {
  $,
  esc,
  S,
  api,
  act,
  toast,
  toPng,
  pickFile,
  changed,
  lightbox,
  fileUrl,
  sendTo,
  itemHead,
  bindHead,
  logBlock,
} from './app.js';

const KINDS = [
  ['mech', '機甲'],
  ['beast', '機獸'],
  ['anime', '動漫人物'],
  ['weapon', '武器'],
  ['vehicle', '載具'],
  ['gear', '道具／裝備'],
  ['free', '不限'],
];
// 第 0 期的實測（test-results/forge/phase0-report.md）：硬表面用三個形狀引擎，人物另外加動漫專用的
const DEF_ENG = {
  anime: ['trellis2', 'step1x3d', 'stdgen', 'charactergen'],
  // 第 0 期：硬表面機甲 TRELLIS.2 有一半壞掉，Step1X-3D 與 Hunyuan3D 2.1 都成形（test-results/forge/phase0-report.md）
  // 2026-12-11 多視角實驗：TRELLIS.2 輪流吃主圖＋2D 四面圖最穩（test-results/forge/mv/）
  mech: ['trellis2mv', 'step1x3d', 'hunyuan21'],
  _: ['trellis2', 'step1x3d', 'hunyuan21'],
};
const VAR_NAME = { trellis: '自帶貼圖', mva: 'MV-Adapter', proj: '投影版' };
const REL = { ok: '可發佈', restricted: '有地區／規模限制', research: '只限研究（使用者決定可以用）' };
const TAB_INFO = {
  bench: [
    '3D 引擎比較台',
    '一張圖 → 勾選的引擎依序轉 3D（一次一個）→ 並排比較四面圖、指標、秒數、顯示卡記憶體。正面的主圖會量輪廓 IoU、顏色 ΔE、外觀相似度。',
  ],
  shell: [
    '機甲整台 → 外殼',
    '機甲的正面全身圖（手臂微張、腳站開）→ 三個形狀引擎並排 → 自動選分數最好的（可以換）→ 整理成 Tripo 輸出的樣子（單一網格、高 1、+Z 正面）＋切割設定的草稿 → 寫進 tools/mech-src/<名稱>/，之後照 docs/glb-to-proc.md 第 10 節切成外殼。',
  ],
  game: [
    '槽位素材',
    '模型庫的槽位 → 遊戲用的 GLB：以程式模型的算繪當草稿重畫成精細版 → 3D → 縮放到槽位的外框、減面到預算、貼圖縮小 → 存回模型庫的槽位。從模型庫檢視窗的「用 AI 產生」開啟時會自動帶入。',
  ],
  retex: [
    '重新上貼圖',
    '現成的網格（GLB）＋參考圖 → 換一套貼圖（MV-Adapter、Hunyuan3D-Paint 2.1 的 PBR）。用途：地圖物件的主題變體、外殼的配色概念。',
  ],
};
const BUDGETS = [
  ['prop', '地圖物件（2000）', 2000],
  ['small', '小物件（500）', 500],
  ['weapon', '武器（2000）', 2000],
  ['piece', '四肢的一節（2500）', 2500],
  ['part', '機甲區塊（4000）', 4000],
  ['vehicle', '載具（8000）', 8000],
  ['mech', '整台機甲（25000）', 25000],
  ['boss', 'Boss（40000）', 40000],
];
const engInfo = (e) => (S.st.engines.engines || {})[e] || { name: e };
const licTag = (e) => {
  const x = engInfo(e);
  return `<span class="lic ${x.release}" title="${esc(x.license)}${x.note ? '：' + esc(x.note) : ''}">${esc(REL[x.release] || x.release)}</span>`;
};

// ── 表單 ──
export function benchForm(el, tab) {
  const pend = S.pending && S.pending.tab === tab ? S.pending : null;
  S.pending = null;
  const [title, note] = TAB_INFO[tab];
  const ins = [];
  if (pend && pend.src)
    ins.push({
      src: pend.src,
      // 機甲設計圖的主圖（{ ms, f }）：從機甲設計圖的 API 讀
      url: pend.src.ms
        ? `/api/mechsheet/file?id=${encodeURIComponent(pend.src.ms)}&f=${encodeURIComponent(pend.src.f)}`
        : fileUrl(pend.src.id, pend.src.f),
    });
  if (pend && pend.data) ins.push({ data: pend.data, url: pend.data });
  let glb = pend && pend.glb ? pend.glb : null;
  const lib = (pend && pend.lib) || null; // 模型庫交過來的槽位：{ slot, name, size: [x, y, z], budget, cat, ground }
  let kind = (pend && pend.kind) || (tab === 'shell' ? 'mech' : tab === 'game' ? 'gear' : 'mech');
  const order = S.st.engines.order || [];
  el.innerHTML = `<div class="panel form">
    <div class="row"><h2 style="margin:0">${title}</h2></div><p class="dim" style="margin:0">${esc(note)}</p>
    ${tab === 'retex' ? `<label>網格（GLB）</label><div class="row"><button id="bGlb">選 GLB…</button><span id="bGlbNote" class="dim"></span></div>` : ''}
    <label>${tab === 'retex' ? '參考圖（新的外觀）' : tab === 'game' ? '草稿圖（程式模型的算繪、或任何參考圖）' : '輸入圖'}</label><div class="ins" id="bIns"></div>
    <div class="grid2">
      <label>名稱<input type="text" id="bName" value="${esc((pend && pend.name) || (lib && lib.name) || '')}" placeholder="${tab === 'shell' ? '英文小寫，例如 spider_boss' : '（選填）'}" /></label>
      ${
        tab === 'retex'
          ? ''
          : `<label>種類<select id="bKind">${KINDS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
      <label>主圖的角度<select id="bMode"><option value="front">正面（機甲、人物）</option><option value="auto">3/4 斜角（載具、武器、道具：自動轉正）</option><option value="long">長的物體（武器：橫放轉正）</option></select></label>`
      }
      ${
        tab === 'game'
          ? `<label>槽位<input type="text" id="bSlot" value="${esc((lib && lib.slot) || '')}" placeholder="例如 prop/crate" /></label>
      <label>外框（公尺：寬×高×深）<input type="text" id="bSize" value="${esc(lib && lib.size ? lib.size.map((v) => (+v).toFixed(2)).join(' × ') : '')}" placeholder="2 × 1.5 × 2" /></label>
      <label>面數預算<select id="bBudget">${BUDGETS.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
      <label>材質<select id="bTint"><option value="keep">保留貼圖（不換色）</option><option value="slots">分成色槽（跟著配色換色）</option></select></label>
      <label>原點<select id="bGround"><option value="1">底面中心（放在地上的）</option><option value="0">外框中心（旋轉中心）</option></select></label>`
          : ''
      }
    </div>
    ${
      tab === 'game'
        ? `<label>重畫草稿</label><div><label style="display:block;margin-bottom:4px"><input type="checkbox" id="bRedraw" checked /> 先把草稿重畫成精細版（Qwen-Image-Edit，保留剪影與比例）</label>
      <input type="text" id="bRedrawP" style="width:100%" value="redraw this as a highly detailed, realistic sci-fi game asset with clean panels and materials, keep the exact same silhouette, proportions and camera angle, plain white background" /></div>`
        : ''
    }
    <label>${tab === 'retex' ? '貼圖的引擎' : '3D 引擎'}（依序跑，一次一個）</label><div class="engPick" id="bEngs"></div>
    ${tab === 'retex' ? '' : `<label class="full"><input type="checkbox" id="bProj" ${tab === 'game' ? '' : 'checked'} /> 也做 MV-Adapter 與投影版的貼圖（每個引擎多約 2 分鐘；投影版只有正面的主圖）</label>`}
    <div class="row full"><button id="bGo" class="primary">開始</button><span class="dim" id="bEst"></span></div></div>`;
  const q = (id) => el.querySelector('#' + id);
  if (q('bKind')) q('bKind').value = kind;
  if (q('bMode'))
    q('bMode').value =
      tab === 'shell'
        ? 'front'
        : (pend && pend.mode) || (['vehicle', 'weapon', 'gear'].includes(kind) ? 'auto' : 'front');
  if (lib && lib.budget && q('bBudget')) q('bBudget').value = lib.budget;
  if (lib && lib.ground != null && q('bGround')) q('bGround').value = lib.ground ? '1' : '0';
  if (lib && lib.tint && q('bTint')) q('bTint').value = lib.tint;
  const engList = () => {
    if (tab === 'retex')
      return [
        ['mva', 'MV-Adapter（照參考圖重畫六視角再烘焙）'],
        ['hunyuan21', 'Hunyuan3D-Paint 2.1（PBR）'],
      ];
    return order
      .filter((e) => (engInfo(e).can || []).includes('shape') && (engInfo(e).kinds || []).includes(kind))
      .map((e) => [e, engInfo(e).name]);
  };
  const drawEngs = () => {
    const def = tab === 'retex' ? ['mva'] : tab === 'game' ? ['trellis2'] : DEF_ENG[kind] || DEF_ENG._;
    q('bEngs').innerHTML = engList()
      .map(
        ([e, n]) =>
          `<label title="${esc(engInfo(e).good || '')}"><input type="checkbox" data-e="${e}" ${def.includes(e) ? 'checked' : ''}/>${esc(n)} ${engInfo(e).release ? licTag(e) : ''}</label>`,
      )
      .join('');
    for (const c of q('bEngs').querySelectorAll('input')) c.onchange = est;
    est();
  };
  const est = () => {
    const es = [...q('bEngs').querySelectorAll('input:checked')].map((c) => c.dataset.e);
    const sec = es.reduce(
      (s, e) => s + (engInfo(e).sec || 60) + 40 + (q('bProj') && q('bProj').checked ? 130 : 0),
      0,
    );
    q('bEst').textContent = es.length ? `預估約 ${Math.ceil(sec / 60)} 分鐘` : '';
  };
  if (q('bProj')) q('bProj').onchange = est;
  if (q('bKind'))
    q('bKind').onchange = () => {
      kind = q('bKind').value;
      if (tab !== 'shell') q('bMode').value = ['vehicle', 'weapon', 'gear'].includes(kind) ? 'auto' : 'front';
      drawEngs();
    };
  const drawIns = () => {
    q('bIns').innerHTML = ins.length
      ? `<div class="drop"><img src="${esc(ins[0].url)}" alt="" /></div><button class="small" id="bInClr">換一張</button>`
      : '<div class="drop" id="bAdd"><span class="dim">放一張圖<br />（點一下或拖進來）</span></div>';
    const add = q('bAdd');
    if (add) {
      add.onclick = () => pickFile(addFile);
      add.ondragover = (e) => e.preventDefault();
      add.ondrop = (e) => {
        e.preventDefault();
        if (e.dataTransfer.files[0]) addFile(e.dataTransfer.files[0]);
      };
    }
    const clr = q('bInClr');
    if (clr)
      clr.onclick = () => {
        ins.length = 0;
        drawIns();
      };
  };
  const addFile = async (file) => {
    try {
      const data = await toPng(file);
      ins.length = 0;
      ins.push({ data, url: data });
      drawIns();
    } catch (e) {
      toast(e.message);
    }
  };
  if (q('bGlb'))
    q('bGlb').onclick = () =>
      pickFile((file) => {
        const r = new FileReader();
        r.onload = () => {
          glb = r.result;
          q('bGlbNote').textContent = `${file.name}（${(file.size / 1048576).toFixed(1)} MB）`;
        };
        r.readAsDataURL(file);
      }, '.glb');
  drawIns();
  drawEngs();
  q('bGo').onclick = async () => {
    if (!ins.length) return toast('請先放一張圖');
    const engines = [...q('bEngs').querySelectorAll('input:checked')].map((c) => c.dataset.e);
    if (!engines.length) return toast('請至少選一個引擎');
    const name = q('bName').value.trim();
    if (tab === 'shell' && !/^[a-z][a-z0-9_]{1,29}$/.test(name))
      return toast('外殼的名稱：英文小寫、數字與底線，英文字母開頭');
    const b = {
      kind: tab,
      name: name || undefined,
      req: {
        engines,
        kind: q('bKind') ? q('bKind').value : 'gear',
        mode: q('bMode') ? q('bMode').value : 'auto',
        proj: q('bProj') ? q('bProj').checked : false,
        unlit: 'toon',
      },
      images: ins[0].data ? [ins[0].data] : [],
      srcs: ins[0].src ? [ins[0].src] : [],
      extra: { name },
    };
    if (tab === 'retex') {
      if (!glb) return toast('請先選一個 GLB');
      b.glb = glb;
    }
    if (tab === 'game') {
      const size = q('bSize')
        .value.split(/[×x*,\s]+/)
        .map(Number)
        .filter((v) => v > 0);
      if (size.length !== 3) return toast('外框要三個數字（公尺）：寬 × 高 × 深');
      b.extra = {
        slot: q('bSlot').value.trim(),
        size,
        budget: BUDGETS.find((x) => x[0] === q('bBudget').value)[2],
        tint: q('bTint').value,
        ground: q('bGround').value === '1',
        redraw: q('bRedraw').checked ? q('bRedrawP').value : '',
        lib: !!lib,
      };
    }
    q('bGo').disabled = true;
    const r = await act(() => api('POST', 'new', b), '已排進佇列');
    q('bGo').disabled = false;
    if (r && r.id) location.hash = r.id;
  };
}

// ── 項目 ──
// 指標的數字：小數最多 3 位
const nf = (x) => (typeof x === 'number' ? +x.toFixed(Math.abs(x) >= 10 ? 1 : 3) : x);
const best = (rows, k, low) => {
  const v = rows.map((r) => r.m && r.m[k]).filter((x) => x != null);
  if (!v.length) return null;
  return low ? Math.min(...v) : Math.max(...v);
};
export function benchView(el, it) {
  const id = it.meta.id;
  const kind = it.meta.kind;
  const E = it.engines;
  const sig = [
    it.summary.status,
    it.job && [it.job.msg, it.job.i],
    E,
    it.result,
    it.meta.pick,
    it.meta.name,
    it.log.length > 0,
  ];
  if (!changed('view', sig)) return;
  if (S.viewer) S.viewer.dispose();
  S.viewer = null;
  const req = it.meta.req;
  const engs = req.engines || [];
  const rows = [];
  for (const e of engs)
    for (const v of (E[e] && E[e].variants) || []) rows.push({ e, v: v.v, m: v.m, glb: v.glb });
  const pick = it.meta.pick || (it.result && it.result.pick);
  const B = {
    iou: best(rows, 'iou'),
    dE: best(rows, 'dE', true),
    dino: best(rows, 'dino'),
    head_dino: best(rows, 'head_dino'),
  };
  const cell = (r, k, low) =>
    r.m && r.m[k] != null
      ? `<td class="n ${r.m[k] === B[k] ? 'best' : ''}">${nf(r.m[k])}</td>`
      : '<td class="n dim">—</td>';
  const table = rows.some((r) => r.m)
    ? `<div class="panel"><h3 style="margin-top:0">指標（正面算繪 vs 輸入圖；綠＝這次最好）</h3><table class="mt"><tr><td>引擎</td><td>版本</td><td class="n">輪廓 IoU ↑</td><td class="n">顏色 ΔE ↓</td><td class="n">外觀相似 ↑</td><td class="n">頭部相似 ↑</td><td class="n">秒數</td><td class="n">顯示卡 GB</td></tr>
      ${rows
        .map(
          (
            r,
          ) => `<tr><td>${esc(engInfo(r.e).name)}</td><td>${VAR_NAME[r.v]}</td>${cell(r, 'iou')}${cell(r, 'dE', true)}${cell(r, 'dino')}${cell(r, 'head_dino')}
        <td class="n">${E[r.e].sec || ''}</td><td class="n">${E[r.e].peak_gb || ''}</td></tr>`,
        )
        .join('')}</table></div>`
    : '';
  let res = '';
  if (kind === 'shell') res = shellResult(it, pick);
  if (kind === 'game') res = gameResult(it, pick);
  el.innerHTML = `${itemHead(it)}
    <div class="panel row" style="align-items:flex-start">
      ${it.inputs
        .filter((f) => f.endsWith('.png'))
        .map(
          (f) =>
            `<img src="${fileUrl(id, f)}" style="height:140px;border-radius:6px;background:#fff;cursor:zoom-in" data-zoom="${esc(f)}" />`,
        )
        .join('')}
      <div class="dim">種類：${esc((KINDS.find((k) => k[0] === req.kind) || [0, req.kind || ''])[1])}・角度：${esc(req.mode)}<br />引擎：${engs.map((e) => esc(engInfo(e).name)).join('、')}${req.proj ? '・含 MV-Adapter 與投影版' : ''}</div>
    </div>
    ${res}${table}
    <div class="panel" id="vBox" hidden><div class="row"><h3 style="margin:0" id="vTitle"></h3><span style="flex:1"></span><button class="small" id="vClose">關閉 3D 檢視</button></div><div class="viewer" id="vEl" style="height:480px"></div></div>
    <div class="engs">${engs.map((e) => engCard(it, e, E[e], pick)).join('')}</div>${logBlock(it)}`;
  bindHead(el, it);
  for (const z of el.querySelectorAll('[data-zoom]'))
    z.onclick = () => lightbox([fileUrl(id, z.dataset.zoom)], z.dataset.zoom);
  for (const b of el.querySelectorAll('[data-view]'))
    b.onclick = () => {
      $('vBox').hidden = false;
      $('vTitle').textContent = b.dataset.title;
      if (!S.viewer) S.viewer = new Viewer($('vEl'));
      S.viewer.load(fileUrl(id, b.dataset.view), b.dataset.title);
      $('vBox').scrollIntoView({ behavior: 'smooth' });
    };
  if ($('vClose'))
    $('vClose').onclick = () => {
      $('vBox').hidden = true;
      if (S.viewer) S.viewer.dispose();
      S.viewer = null;
    };
  for (const b of el.querySelectorAll('[data-pick]'))
    b.onclick = () => {
      const [engine, v] = b.dataset.pick.split(':');
      act(() => api('POST', 'pick', { id, engine, v }), kind === 'bench' ? '已標記' : '已選定，正在重新整理');
    };
  for (const b of el.querySelectorAll('[data-send]'))
    b.onclick = () => {
      const [to, f, k] = b.dataset.send.split('|');
      sendTo(to, { id, f }, to === 'dec' ? { kind: k, name: it.meta.name } : null);
    };
  if (kind === 'shell') bindShell(el, it);
  if (kind === 'game') bindGame(el, it);
}

function engCard(it, e, r, pick) {
  const id = it.meta.id;
  const x = engInfo(e);
  const st = r && r.status;
  const running = st && st.state === 'running';
  const head = `<h3>${esc(x.name)} ${licTag(e)}<span style="flex:1"></span><span class="dim" style="font-size:12px">${r && r.sec ? `${r.sec} 秒・${r.peak_gb || '?'} GB` : ''}</span></h3>`;
  if (!r || !st)
    return `<div class="eng">${head}<p class="dim">${['running', 'queued'].includes(it.summary.status) ? '等待中' : '沒有結果'}</p></div>`;
  if (running) return `<div class="eng">${head}<p class="dim">執行中…</p></div>`;
  if (st.state === 'failed' || !(r.variants || []).length)
    return `<div class="eng">${head}<p class="bad">失敗（結束碼 ${st.rc}）</p><a class="btn small" href="${fileUrl(id, e + '/sheet/blender.log')}" target="_blank">Blender 記錄</a></div>`;
  return `<div class="eng ${pick && pick.engine === e ? 'picked' : ''}">${head}
    ${r.variants
      .map(
        (v) => `<div><div class="row" style="gap:6px"><b>${VAR_NAME[v.v]}</b>
      ${v.m ? `<span class="dim" style="font-size:12px">IoU ${nf(v.m.iou)}・ΔE ${nf(v.m.dE)}・相似 ${nf(v.m.dino)}</span>` : ''}
      <span style="flex:1"></span>
      ${pick && pick.engine === e && pick.v === v.v ? '<span class="chip ok">選定</span>' : it.meta.kind !== 'bench' ? `<button class="small" data-pick="${e}:${v.v}">選這個</button>` : ''}</div>
      <div class="vs">${v.views.map((f) => `<img src="${fileUrl(id, f)}" data-zoom="${esc(f)}" loading="lazy" />`).join('')}</div>
      <div class="sendRow"><button class="small" data-view="${esc(v.glb)}" data-title="${esc(x.name + '・' + VAR_NAME[v.v])}">3D 檢視</button>
      <a class="btn small" href="${fileUrl(id, v.glb, '', true)}">GLB</a>${v.sheet ? `<a class="btn small" href="${fileUrl(id, v.sheet)}" target="_blank">設定表</a>` : ''}
      ${it.meta.kind === 'bench' ? `<button class="small" data-send="retex|${esc(v.glb)}" title="這個網格換一套貼圖">重新上貼圖</button>` : ''}
      <button class="small" data-send="dec|${esc(v.glb)}|${esc(it.meta.req.kind || '')}" title="面數太高：減面並重新烘焙貼圖">減面</button></div></div>`,
      )
      .join('')}
    ${r.proj_skip ? `<p class="dim" style="font-size:12px">投影版略過：${esc(r.proj_skip)}</p>` : ''}</div>`;
}

// ── 外殼（M1）──
function shellResult(it, pick) {
  const id = it.meta.id;
  const R = it.result;
  if (!R) return '';
  const c = R.cfg_info || {};
  return `<div class="panel"><h3 style="margin-top:0">外殼的來源（${esc(engInfo(R.pick.engine).name)}・${VAR_NAME[R.pick.v]}${it.meta.pick ? '' : '，自動選分數最好的'}）</h3>
    <div class="row" style="align-items:flex-start">
      ${R.preview ? `<img src="${fileUrl(id, R.preview, R.t)}" style="height:220px;background:#fff;border-radius:6px;cursor:zoom-in" data-zoom="${esc(R.preview)}" />` : ''}
      <div style="flex:1;min-width:280px"><table class="mt">
        <tr><td>三角形</td><td class="n">${(R.tris || 0).toLocaleString()}</td></tr>
        <tr><td>外框（高＝1）</td><td class="n">${(R.size || []).map((v) => v.toFixed(3)).join(' × ')}</td></tr>
        <tr><td>對稱面 X0</td><td class="n">${c.X0 != null ? c.X0.toFixed(4) : '—'}（左右鏡像的誤差 ${c.symErr != null ? c.symErr.toFixed(4) : '—'}）</td></tr>
        <tr><td>肩／腰／髖／膝的高度</td><td class="n">${['shoulder', 'waist', 'hip', 'knee'].map((k) => (c[k] != null ? c[k].toFixed(3) : '—')).join('／')}</td></tr>
        <tr><td>色槽（亮／暗／橘）</td><td class="n">${c.slots ? c.slots.map((v) => Math.round(v * 100) + '%').join('／') : '—'}</td></tr>
      </table>
      <div class="sendRow" style="margin-top:8px"><button class="small" data-view="${esc(R.source)}" data-title="外殼的來源">3D 檢視</button>
        <a class="btn small" href="${fileUrl(id, R.source, '', true)}">source.glb</a>
        <a class="btn small" href="${fileUrl(id, R.cfg)}" target="_blank">cfg.mjs 草稿</a></div>
      <div class="row" style="margin-top:8px"><input type="text" id="sName" value="${esc(it.meta.req.extra && it.meta.req.extra.name ? it.meta.req.extra.name : '')}" style="width:180px" />
        <button class="primary" id="sWrite">寫進 tools/mech-src/</button></div>
      <p class="dim" style="font-size:12px">之後：看 cfg.mjs 草稿的切面與種子（照 docs/glb-to-proc.md 第 10 節的方法看圖修），再跑 node scripts/glb-split-mech.mjs &lt;名稱&gt;。</p></div></div></div>`;
}
function bindShell(el, it) {
  const b = el.querySelector('#sWrite');
  if (!b) return;
  b.onclick = async () => {
    const name = el.querySelector('#sName').value.trim();
    try {
      const r = await api('POST', 'mech-src', { id: it.meta.id, name });
      toast(`已寫進 ${r.dir}${r.cfg ? '（' + r.cfg + '）' : ''}`, true);
    } catch (e) {
      if (e.data && e.data.exists && window.confirm(e.message + '，要覆蓋嗎？')) {
        const r = await api('POST', 'mech-src', { id: it.meta.id, name, force: true }).catch((e2) =>
          toast(e2.message),
        );
        if (r) toast(`已覆蓋 ${r.dir}`, true);
      } else toast(e.message);
    }
  };
}

// ── 槽位素材（M2）──
function gameResult(it, pick) {
  const id = it.meta.id;
  const R = it.result;
  const x = it.meta.req.extra || {};
  if (!R) return x.redraw ? '<div class="panel dim">草稿重畫 → 3D → 遊戲化中…</div>' : '';
  const chk = R.check || {};
  return `<div class="panel"><h3 style="margin-top:0">遊戲用的 GLB（${esc(engInfo(R.pick.engine).name)}・${VAR_NAME[R.pick.v]}）</h3>
    <div class="row" style="align-items:flex-start">
      ${R.redraw ? `<figure style="margin:0"><img src="${fileUrl(id, R.redraw)}" style="height:200px;background:#fff;border-radius:6px;cursor:zoom-in" data-zoom="${esc(R.redraw)}" /><figcaption class="dim">重畫的草稿</figcaption></figure>` : ''}
      ${R.preview ? `<figure style="margin:0"><img src="${fileUrl(id, R.preview, R.t)}" style="height:200px;background:#fff;border-radius:6px;cursor:zoom-in" data-zoom="${esc(R.preview)}" /><figcaption class="dim">遊戲用的 GLB</figcaption></figure>` : ''}
      <div style="flex:1;min-width:280px"><table class="mt">
        <tr><td>槽位</td><td class="n">${esc(x.slot || '—')}</td></tr>
        <tr><td>三角形（預算）</td><td class="n ${R.tris > x.budget ? 'bad' : ''}">${(R.tris || 0).toLocaleString()}（${(x.budget || 0).toLocaleString()}）</td></tr>
        <tr><td>外框（公尺）</td><td class="n">${(R.size || []).map((v) => v.toFixed(2)).join(' × ')}（目標 ${(x.size || []).map((v) => (+v).toFixed(2)).join(' × ')}）</td></tr>
        <tr><td>貼圖</td><td class="n">${esc(R.tex || '—')}</td></tr>
        <tr><td>材質</td><td class="n">${esc(R.mats || '—')}</td></tr>
        <tr><td>檔案</td><td class="n">${R.bytes ? (R.bytes / 1024).toFixed(0) + ' KB' : '—'}</td></tr>
        <tr><td>規格</td><td class="n ${chk.ok === false ? 'bad' : 'ok'}">${chk.ok === false ? esc((chk.msgs || []).join('；') || chk.msg || '不符合') : '符合'}</td></tr>
      </table>
      <div class="sendRow" style="margin-top:8px"><button class="small" data-view="${esc(R.glb)}" data-title="遊戲用的 GLB">3D 檢視</button>
        <a class="btn small" href="${fileUrl(id, R.glb, '', true)}">game.glb</a>
        ${x.lib ? `<button class="primary" id="gSave" ${window.opener ? '' : 'disabled title="要從模型庫的「用 AI 產生」開啟才能存回"'}>存回模型庫的槽位</button>` : '<span class="dim">要存回槽位：從模型庫檢視窗的「用 AI 產生」開啟</span>'}</div></div></div></div>`;
}
function bindGame(el, it) {
  const b = el.querySelector('#gSave');
  if (!b) return;
  b.onclick = async () => {
    const R = it.result;
    const buf = await fetch(fileUrl(it.meta.id, R.glb)).then((r) => r.arrayBuffer());
    if (!window.opener) return toast('找不到模型庫的視窗');
    window.opener.postMessage(
      {
        type: 'fg-save',
        slot: it.meta.req.extra.slot,
        buf,
        name: it.meta.name,
        meta: { id: it.meta.id, engine: R.pick.engine },
      },
      location.origin,
      [buf],
    );
    toast('已送回模型庫', true);
  };
}

// 模型庫交過來的槽位（library/forge-link.js：開這一頁、送 fg-open）
window.addEventListener('message', (e) => {
  if (e.origin !== location.origin || !e.data) return;
  if (e.data.type === 'fg-open') {
    const d = e.data;
    S.pending = { tab: 'game', data: d.ref, name: d.name, kind: 'gear', mode: 'auto', lib: d };
    if (location.hash === '#game') {
      S.built = '';
      import('./app.js').then((m) => m.poll(true));
    } else location.hash = 'game';
  }
  if (e.data.type === 'fg-saved')
    toast(e.data.ok ? '模型庫已存好：' + e.data.msg : '模型庫沒有存：' + e.data.msg, e.data.ok);
});
if (window.opener && location.hash === '#game')
  try {
    window.opener.postMessage({ type: 'fg-ready' }, location.origin);
  } catch (e) {}
