// 模型工坊：圖文生圖（docs/model-forge-design.md 的 M0）。表單 imgForm、項目 imgView。
// 模式：文生圖（Qwen-Image 2512）、動漫畫風（NoobAI＋OpenPose）、改圖（Qwen-Image-Edit 2511，1～3 張）、換視角（＋換視角 LoRA）、
// 局部重畫（塗遮罩）、去背（RMBG-2.0）、放大（RealESRGAN）、無縫貼圖（＋法線、粗糙度）。專案的預設在 presets.json。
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

export const MODES = [
  [
    't2i',
    '文生圖',
    '一般的文生圖（Qwen-Image 2512，4 步、一張幾秒）：概念圖、場景、道具、介面素材；圖裡可以寫中文字',
  ],
  [
    'noob',
    '動漫畫風',
    '和立繪同一個畫風（NoobAI-XL＋絕區零的提示詞），可以用骨架固定 T pose／A pose；提示詞用英文的 danbooru 標籤',
  ],
  [
    'edit',
    '改圖',
    '圖＋文改圖（Qwen-Image-Edit 2511）：改局部、換背景、換畫風；放 2～3 張圖可以合成（例如把角色放進場景）',
  ],
  ['angle', '換視角', '同一個東西換一個角度（Qwen-Image-Edit 2511＋換視角 LoRA）：可以一次勾好幾個方向'],
  ['inpaint', '局部重畫', '在圖上塗出要改的地方，只把那一塊換成改過的（修手、修臉、去掉不要的東西）'],
  ['rmbg', '去背', 'RMBG-2.0 去背，輸出透明背景的 PNG'],
  ['up', '放大', 'RealESRGAN 放大 2 或 4 倍'],
  [
    'tile',
    '無縫貼圖',
    '平鋪看不出接縫的貼圖（地面、牆面）：文生圖後把接縫重畫，另外輸出法線與粗糙度（由亮度推算）',
  ],
];
const MODE = Object.fromEntries(MODES.map((m) => [m[0], m]));
const NEED_IN = { edit: 3, angle: 1, inpaint: 1, rmbg: 8, up: 8 };
const SIZES = [
  ['1328x1328', '正方 1328'],
  ['1104x1472', '直式 3:4'],
  ['1472x1104', '橫式 4:3'],
  ['1664x928', '寬幅 16:9'],
  ['1920x816', '電影 21:9'],
  ['832x1216', '直式（動漫 SDXL）'],
  ['1216x832', '橫式（動漫 SDXL）'],
  ['1024x1024', '正方 1024'],
];
// 換視角 LoRA 的方向（鏡頭的位置：這個 LoRA 的「right side view」＝鏡頭在觀看者的右邊＝看到物體的左側）
const AZ = [
  ['front view', '正面'],
  ['front-right quarter view', '右前 45°（鏡頭）'],
  ['right side view', '右側（鏡頭）'],
  ['back-right quarter view', '右後 45°（鏡頭）'],
  ['back view', '背面'],
  ['back-left quarter view', '左後 45°（鏡頭）'],
  ['left side view', '左側（鏡頭）'],
  ['front-left quarter view', '左前 45°（鏡頭）'],
];
const EL = [
  ['low-angle shot', '仰視'],
  ['eye-level shot', '平視'],
  ['elevated shot', '稍微俯視'],
  ['high-angle shot', '俯視'],
];
const DIST = [
  ['close-up', '特寫'],
  ['medium shot', '中景'],
  ['wide shot', '全身／遠景'],
];
let PRESETS = { list: [] };
const presetsP = fetch('presets.json')
  .then((r) => (r.ok ? r.json() : { list: [] }))
  .then((j) => (PRESETS = j))
  .catch(() => {});

// ── 表單 ──
export async function imgForm(el) {
  await presetsP;
  const pend = S.pending && S.pending.tab === 'img' ? S.pending : null;
  S.pending = null;
  const f = Object.assign(
    {
      mode: 't2i',
      prompt: '',
      neg: '',
      n: 2,
      size: '1328x1328',
      seed: '',
      pose: '',
      style: true,
      scale: 2,
      k: 8,
      preset: '',
    },
    (pend && pend.req) || {},
  );
  if (pend && pend.req && pend.req.w) f.size = `${pend.req.w}x${pend.req.h}`;
  const views = new Set(((pend && pend.req && pend.req.views) || [{ az: 'back view' }]).map((v) => v.az));
  let el0 = (pend && pend.req && pend.req.views && pend.req.views[0]) || {};
  // 輸入圖：{ src: { id, f } } 或 { data: PNG data URL }，顯示用 url
  const ins = [];
  if (pend && pend.src) for (const s of [].concat(pend.src)) ins.push({ src: s, url: fileUrl(s.id, s.f) });
  let mask = null; // 局部重畫的遮罩畫布
  el.innerHTML = `<div class="panel form flow">
    <div class="row"><h2 style="margin:0">圖文生圖</h2><span class="dim">文字、圖片 → 圖；做好的圖可以送到改圖、3D、設計圖、過場插畫</span></div>
    <div class="preset"><b>專案的預設</b><select id="fPreset"><option value="">（不用）</option>${PRESETS.list
      .map((p) => `<option value="${esc(p.id)}">${esc(p.name)}</option>`)
      .join('')}</select><span id="fPresetNote" class="dim"></span></div>
    <div class="seg modes" id="fModes">${MODES.map((m) => `<button data-m="${m[0]}" title="${esc(m[2])}">${m[1]}</button>`).join('')}</div>
    <p id="fModeNote" class="dim" style="margin:0"></p>
    <div id="fInsBox"><label>輸入圖 <span id="fInsNote" class="dim"></span></label><div class="ins" id="fIns"></div></div>
    <div id="fMaskBox" hidden><label>在圖上塗出要改的地方（左鍵塗、右鍵擦）</label>
      <div class="row"><span class="dim">筆刷</span><input type="range" id="fBrush" min="6" max="120" value="40" />
      <button class="small" id="fMaskClear">清除</button><span class="dim">羽化</span><input type="number" id="fK" min="0" max="64" value="${f.k}" style="width:60px" /></div>
      <div class="maskWrap" id="fMaskWrap"></div></div>
    <label id="fPromptLb">文字描述</label>
    <textarea id="fPrompt" rows="4" placeholder="例如：雪地裡的前線補給站，貨櫃與帳篷，黃昏，遠處有兩台機甲">${esc(f.prompt)}</textarea>
    <details id="fNegBox"><summary class="dim">不要的東西（負面提示詞）</summary><textarea id="fNeg" rows="2">${esc(f.neg)}</textarea></details>
    <div id="fAngleBox" hidden><label>方向（可以勾好幾個，一個方向一張）</label>
      <div class="engPick">${AZ.map(([k, n]) => `<label><input type="checkbox" data-az="${k}" ${views.has(k) ? 'checked' : ''}/>${n}</label>`).join('')}</div>
      <div class="grid2"><label>高度<select id="fEl">${EL.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label>
      <label>距離<select id="fDist">${DIST.map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select></label></div></div>
    <div class="grid2">
      <label id="fNLb">張數<input type="number" id="fN" min="1" max="8" value="${f.n}" /></label>
      <label id="fSizeLb">尺寸<select id="fSize">${SIZES.map(([k, n]) => `<option value="${k}">${n}（${k.replace('x', '×')}）</option>`).join('')}</select></label>
      <label id="fSeedLb">種子（空白＝隨機）<input type="text" id="fSeed" value="${esc(f.seed)}" /></label>
      <label id="fPoseLb">姿勢骨架<select id="fPose"><option value="">不固定</option><option value="t">T pose</option><option value="a">A pose</option></select></label>
      <label id="fStyleLb">畫風<select id="fStyle"><option value="1">立繪的畫風（絕區零）</option><option value="0">只用我的提示詞</option></select></label>
      <label id="fScaleLb">倍數<select id="fScale"><option value="2">2 倍</option><option value="4">4 倍</option></select></label>
    </div>
    <div class="row"><button id="fGo" class="primary">產生</button><span id="fGoNote" class="dim"></span></div>
  </div>`;
  const q = (id) => el.querySelector('#' + id);
  q('fSize').value = SIZES.some((s) => s[0] === f.size) ? f.size : '1328x1328';
  q('fPose').value = f.pose;
  q('fStyle').value = f.style ? '1' : '0';
  q('fScale').value = String(f.scale);
  if (el0.el) q('fEl').value = el0.el;
  if (el0.dist) q('fDist').value = el0.dist;
  let mode = f.mode;
  let preset = null;
  const drawIns = () => {
    const max = NEED_IN[mode] || 0;
    q('fInsBox').hidden = !max;
    q('fInsNote').textContent =
      mode === 'edit'
        ? '（1～3 張；第 1 張決定輸出的大小，提示詞裡可以說「圖 1」「圖 2」）'
        : max > 1
          ? `（最多 ${max} 張）`
          : '';
    while (ins.length > max && max) ins.pop();
    q('fIns').innerHTML =
      ins
        .map(
          (x, i) =>
            `<div class="drop" data-i="${i}"><img src="${esc(x.url)}" alt="" /><button class="small danger" data-rm="${i}" style="position:absolute;top:4px;right:4px">✕</button></div>`,
        )
        .join('') +
      (ins.length < max
        ? `<div class="drop" id="fAdd"><span class="dim">放一張圖<br />（點一下或拖進來）</span></div>`
        : '');
    for (const b of q('fIns').querySelectorAll('[data-rm]'))
      b.onclick = (e) => {
        e.stopPropagation();
        ins.splice(+b.dataset.rm, 1);
        drawIns();
      };
    for (const d of q('fIns').querySelectorAll('.drop')) {
      d.style.position = 'relative';
      d.ondragover = (e) => {
        e.preventDefault();
        d.classList.add('over');
      };
      d.ondragleave = () => d.classList.remove('over');
      d.ondrop = async (e) => {
        e.preventDefault();
        d.classList.remove('over');
        for (const file of [...e.dataTransfer.files].slice(0, max - ins.length)) await addFile(file);
      };
    }
    const add = q('fAdd');
    if (add) add.onclick = () => pickFile(addFile);
    if (mode === 'inpaint') setupMask();
  };
  const addFile = async (file) => {
    try {
      const data = await toPng(file);
      ins.push({ data, url: data });
      drawIns();
    } catch (e) {
      toast(e.message);
    }
  };
  const setupMask = () => {
    const box = q('fMaskWrap');
    q('fMaskBox').hidden = !ins.length;
    if (!ins.length) {
      box.innerHTML = '';
      mask = null;
      return;
    }
    if (mask && mask.url === ins[0].url) return;
    box.innerHTML = `<img src="${esc(ins[0].url)}" alt="" /><canvas></canvas>`;
    const img = box.querySelector('img'),
      cv = box.querySelector('canvas');
    mask = { url: ins[0].url, cv };
    img.onload = () => {
      cv.width = img.naturalWidth;
      cv.height = img.naturalHeight;
    };
    const ctx = cv.getContext('2d');
    let down = 0;
    const paint = (e) => {
      const r = cv.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * cv.width,
        y = ((e.clientY - r.top) / r.height) * cv.height;
      const rad = (+q('fBrush').value * cv.width) / r.width / 2;
      ctx.globalCompositeOperation = down === 2 ? 'destination-out' : 'source-over';
      ctx.fillStyle = '#ff3355';
      ctx.beginPath();
      ctx.arc(x, y, rad, 0, Math.PI * 2);
      ctx.fill();
    };
    cv.oncontextmenu = (e) => e.preventDefault();
    cv.onpointerdown = (e) => {
      down = e.button === 2 ? 2 : 1;
      cv.setPointerCapture(e.pointerId);
      paint(e);
    };
    cv.onpointermove = (e) => down && paint(e);
    cv.onpointerup = () => (down = 0);
    q('fMaskClear').onclick = () => ctx.clearRect(0, 0, cv.width, cv.height);
  };
  const ui = () => {
    for (const b of q('fModes').querySelectorAll('button')) b.classList.toggle('on', b.dataset.m === mode);
    q('fModeNote').textContent = MODE[mode][2];
    const show = (id, on) => (q(id).hidden = !on);
    const txt = !['rmbg', 'up'].includes(mode);
    show('fPromptLb', txt && mode !== 'angle');
    show('fPrompt', txt && mode !== 'angle');
    show('fNegBox', ['t2i', 'noob', 'tile'].includes(mode));
    show('fAngleBox', mode === 'angle');
    show('fNLb', !['rmbg', 'up', 'angle'].includes(mode));
    show('fSizeLb', ['t2i', 'noob', 'tile'].includes(mode));
    show('fSeedLb', txt);
    show('fPoseLb', mode === 'noob');
    show('fStyleLb', mode === 'noob');
    show('fScaleLb', mode === 'up');
    q('fMaskBox').hidden = mode !== 'inpaint' || !ins.length;
    q('fPrompt').placeholder =
      mode === 'edit'
        ? '例如：把圖 1 的機甲換成白色與橘色的塗裝；或：把圖 2 的角色放進圖 1 的場景，站在左邊'
        : mode === 'inpaint'
          ? '塗起來的地方要變成什麼，例如：把手修好，五根手指自然地握拳'
          : mode === 'noob'
            ? '英文標籤，例如：1girl, mechanic, short silver hair, orange jumpsuit, holding wrench'
            : mode === 'tile'
              ? '例如：rusty diamond-plate steel floor with scratches and oil stains'
              : '例如：雪地裡的前線補給站，貨櫃與帳篷，黃昏，遠處有兩台機甲';
    drawIns();
  };
  for (const b of q('fModes').querySelectorAll('button'))
    b.onclick = () => {
      mode = b.dataset.m;
      ui();
    };
  // 專案的預設：帶入模式、提示詞的開頭、尺寸、參考圖（presets.json）
  q('fPreset').onchange = async () => {
    preset = PRESETS.list.find((p) => p.id === q('fPreset').value) || null;
    q('fPresetNote').textContent = preset ? preset.note || '' : '';
    if (!preset) return;
    mode = preset.mode;
    if (preset.size) q('fSize').value = preset.size;
    if (preset.pose != null) q('fPose').value = preset.pose;
    if (preset.prompt) q('fPrompt').value = preset.prompt;
    if (preset.neg) q('fNeg').value = preset.neg;
    if (preset.refs) {
      ins.length = 0;
      for (const r of preset.refs) {
        try {
          const data = await toPng(r);
          ins.push({ data, url: r });
        } catch (e) {}
      }
    }
    ui();
  };
  ui();
  q('fGo').onclick = async () => {
    const [w, h] = q('fSize').value.split('x').map(Number);
    const req = {
      mode,
      prompt: q('fPrompt').value,
      neg: q('fNeg').value,
      n: mode === 'angle' ? 1 : +q('fN').value,
      w,
      h,
      seed: q('fSeed').value.trim(),
      pose: q('fPose').value,
      style: q('fStyle').value === '1',
      scale: +q('fScale').value,
      k: +q('fK').value,
      preset: preset ? preset.id : '',
    };
    if (mode === 'angle') {
      req.views = [...q('fAngleBox').querySelectorAll('[data-az]:checked')].map((c) => ({
        az: c.dataset.az,
        el: q('fEl').value,
        dist: q('fDist').value,
      }));
      if (!req.views.length) return toast('請至少勾一個方向');
      req.n = req.views.length;
    }
    if (mode === 'rmbg' || mode === 'up') req.n = ins.length;
    if (preset && preset.suffix) req.prompt = req.prompt + preset.suffix;
    const b = { kind: 'img', req, images: [], srcs: [] };
    for (const x of ins) (x.data ? b.images : b.srcs).push(x.data || x.src);
    // 預設的參考圖放在輸入圖後面（改圖時是第 2、3 張）
    if (mode === 'inpaint') {
      if (!mask || !mask.cv.width) return toast('請先塗出要改的地方');
      const c = document.createElement('canvas');
      c.width = mask.cv.width;
      c.height = mask.cv.height;
      const cx = c.getContext('2d');
      cx.fillStyle = '#000';
      cx.fillRect(0, 0, c.width, c.height);
      cx.drawImage(mask.cv, 0, 0);
      const d = cx.getImageData(0, 0, c.width, c.height);
      let any = false;
      for (let i = 0; i < d.data.length; i += 4) {
        const on = d.data[i] > 40;
        any = any || on;
        d.data[i] = d.data[i + 1] = d.data[i + 2] = on ? 255 : 0;
        d.data[i + 3] = 255;
      }
      if (!any) return toast('請先塗出要改的地方');
      cx.putImageData(d, 0, 0);
      b.mask = c.toDataURL('image/png');
    }
    q('fGo').disabled = true;
    const r = await act(() => api('POST', 'new', b), '已排進佇列');
    q('fGo').disabled = false;
    if (r && r.id) location.hash = r.id;
  };
}

// ── 項目 ──
export function imgView(el, it) {
  const id = it.meta.id;
  const outs = it.outputs;
  const sig = [
    it.summary.status,
    it.job && [it.job.msg, it.job.i],
    outs.map((o) => [o.idx, o.sec]),
    it.log.length > 0,
    it.meta.name,
  ];
  if (!changed('view', sig)) return;
  const req = it.meta.req;
  const sel = S.cmp || (S.cmp = new Set());
  const extra = `<button class="small" data-a="again" title="同樣的設定、新的種子">再出一批</button>
    <button class="small" data-a="edit" title="把這次的設定帶回表單">改設定</button>
    <button class="small" data-a="cmp" title="勾兩張並排比較">並排比較</button>`;
  el.innerHTML = `${itemHead(it, extra)}
    <div class="panel"><div class="dim">${esc(MODE[req.mode] ? MODE[req.mode][1] : req.mode)}${req.prompt ? '：' + esc(req.prompt) : ''}
      ${req.views ? '・' + esc(req.views.map((v) => (AZ.find((a) => a[0] === v.az) || [0, v.az])[1]).join('、')) : ''}
      ・種子 ${req.seed}${req.w ? `・${req.w}×${req.h}` : ''}</div>
      ${it.inputs.length ? `<div class="ins" style="margin-top:6px">${it.inputs.map((f) => `<img src="${fileUrl(id, f)}" style="height:90px;border-radius:4px;cursor:zoom-in" data-zoom="${esc(f)}" />`).join('')}</div>` : ''}
    </div>
    <div class="outs">${outs
      .map(
        (o) => `<div class="out ${sel.has(o.file) ? 'sel' : ''}" data-f="${esc(o.file)}">
      <div class="pic" data-zoom="${esc(o.file)}"><img src="${fileUrl(id, o.file, o.sec)}" alt="" /></div>
      ${o.n ? `<div class="maps"><img src="${fileUrl(id, o.t)}" title="2×2 平鋪" data-zoom="${esc(o.t)}"/><img src="${fileUrl(id, o.n)}" title="法線" data-zoom="${esc(o.n)}"/><img src="${fileUrl(id, o.r)}" title="粗糙度" data-zoom="${esc(o.r)}"/></div>` : ''}
      <div class="dim" style="font-size:12px">#${o.idx + 1}・${o.w}×${o.h}・${o.sec} 秒${o.seed ? '・種子 ' + o.seed : ''}${o.seam != null ? `・接縫 ${o.seam_before}→${o.seam}` : ''}</div>
      <div class="acts">
        <label class="dim" style="font-size:12px"><input type="checkbox" data-sel ${sel.has(o.file) ? 'checked' : ''}/>比較</label>
        <button data-s="edit">改圖</button><button data-s="angle">換視角</button><button data-s="inpaint">局部重畫</button>
        <button data-s="rmbg">去背</button><button data-s="up">放大</button>
        <button data-s="bench" title="引擎比較台：轉 3D">轉 3D</button><button data-s="shell" title="機甲整台 → 外殼">外殼</button>
        <button data-s="mechsheet" title="新增一個機甲設計圖，這張當主圖">設計圖</button>
        <button data-s="cine" title="存成過場插畫（src/assets/cine-art/）">過場插畫</button>
        <a class="btn small" href="${fileUrl(id, o.file, '', true)}">PNG</a><button data-s="webp">WebP</button>
        ${o.n ? `<a class="btn small" href="${fileUrl(id, o.n, '', true)}">法線</a><a class="btn small" href="${fileUrl(id, o.r, '', true)}">粗糙度</a>` : ''}
      </div></div>`,
      )
      .join('')}${
      !outs.length && ['running', 'queued'].includes(it.summary.status)
        ? '<p class="dim">產生中…（第一次要載入模型，約 30～60 秒）</p>'
        : ''
    }</div>${logBlock(it)}`;
  bindHead(el, it);
  const b = (a) => el.querySelector(`[data-a="${a}"]`);
  b('again').onclick = async () => {
    const req2 = Object.assign({}, req, { seed: '' });
    const srcs = it.inputs.filter((f) => f !== 'in/mask.png').map((f) => ({ id, f }));
    const body = { kind: 'img', req: req2, srcs };
    if (req.mode === 'inpaint') {
      body.srcs = srcs.slice(0, 1);
      body.mask = await toPng(fileUrl(id, 'in/mask.png'));
    }
    const r = await act(() => api('POST', 'new', body), '已排進佇列');
    if (r && r.id) location.hash = r.id;
  };
  b('edit').onclick = () =>
    sendTo(
      'img',
      it.inputs.filter((f) => f !== 'in/mask.png').map((f) => ({ id, f })),
      { req: Object.assign({}, req, { seed: '' }) },
    );
  b('cmp').onclick = () => {
    const fs2 = [...sel].filter((f) => outs.some((o) => o.file === f));
    if (fs2.length < 2) return toast('請先勾兩張');
    lightbox(
      fs2.slice(0, 2).map((f) => fileUrl(id, f)),
      '並排比較（點一下關閉）',
    );
  };
  for (const z of el.querySelectorAll('[data-zoom]'))
    z.onclick = () => lightbox([fileUrl(id, z.dataset.zoom)], z.dataset.zoom);
  for (const card of el.querySelectorAll('.out')) {
    const f = card.dataset.f;
    const src = { id, f };
    card.querySelector('[data-sel]').onchange = (e) => {
      if (e.target.checked) sel.add(f);
      else sel.delete(f);
      card.classList.toggle('sel', e.target.checked);
    };
    for (const btn of card.querySelectorAll('[data-s]')) btn.onclick = () => sendOut(btn.dataset.s, src, it);
  }
}

async function sendOut(to, src, it) {
  const url = fileUrl(src.id, src.f);
  if (['edit', 'angle', 'inpaint', 'rmbg', 'up'].includes(to))
    return sendTo('img', [src], {
      req: {
        mode: to,
        prompt: to === 'edit' ? '' : '',
        views: to === 'angle' ? [{ az: 'back view' }] : undefined,
      },
    });
  if (to === 'bench' || to === 'shell') return sendTo(to, src);
  if (to === 'webp') {
    const c = document.createElement('canvas');
    const img = new Image();
    img.src = url;
    await img.decode();
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    c.getContext('2d').drawImage(img, 0, 0);
    const a = document.createElement('a');
    a.href = c.toDataURL('image/webp', 0.9);
    a.download = `${it.meta.name}_${src.f.replace(/\W/g, '_')}.webp`;
    a.click();
    return;
  }
  if (to === 'mechsheet') {
    const kind = window.prompt(
      '機甲設計圖的種類（mech 機甲／beast 機獸／anime 動漫人物／weapon 武器／vehicle 載具／gear 科幻裝備／free 不限）',
      'mech',
    );
    if (!kind) return;
    const main = await toPng(url, 2048);
    const r = await fetch('/api/mechsheet/new', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: it.meta.name, kind: kind.trim(), main }),
    }).then((x) => x.json());
    if (r.error) return toast(r.error);
    toast('已建立機甲設計圖，正在產生四面圖', true);
    window.open('/mechsheet/#' + r.id, 'mech-cordon-mechsheet');
    return;
  }
  if (to === 'cine') {
    const ch = window.prompt('過場插畫：章（例如 c1、i1、p1）', 'c1');
    if (!ch) return;
    const key = window.prompt('插畫的名稱（英數字，例如 c1_supply_dusk）', '');
    if (!key) return;
    act(async () => {
      const r = await api('POST', 'cine', { id: src.id, f: src.f, ch, key });
      toast('已存成 ' + r.file + '（之後 npm run build）', true);
    });
  }
}
