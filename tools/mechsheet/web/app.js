// 機甲設計圖的網頁（tools/mechsheet/README.md）：伺服器的 /api/mechsheet（server-mechsheet.js）。
// 新設計（文字＋參考圖 → 主圖候選，或直接上傳主圖）→ 選主圖 → 四面圖（MV-Adapter 版／TRELLIS 原貼圖版、3D 檢視、下載）。
// 網址的 # 是目前的畫面：#new＝新設計、#<設計 id>＝那個設計。每 2 秒讀一次狀態，只重畫有變的區塊（不打斷輸入與 3D 檢視）。
import { Viewer } from './viewer.js';

const $ = (id) => document.getElementById(id);
const esc = (s) =>
  String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
// 種類與子類型（types.json，伺服器與 WSL 的腳本共用）
const TY = await fetch('types.json').then((r) => r.json());
const KIND = Object.fromEntries(TY.order.map((k) => [k, TY.kinds[k].label]));
const kindText = (k, sub) => {
  const t = TY.kinds[k];
  if (!t) return '';
  return t.subs && t.subs[sub] ? `${t.label}・${t.subs[sub][0]}` : t.label;
};
// 動漫人物的文字模式用 NoobAI（只懂英文的標籤）：文字有中日文時在文字欄下面提醒
function cjkWarn(ta, st, hasRef) {
  let el = ta.nextElementSibling;
  if (!el || !el.classList.contains('cjkWarn')) {
    ta.insertAdjacentHTML(
      'afterend',
      '<div class="cjkWarn" hidden>動漫人物的文字模式用 NoobAI，看不懂中文：請改用英文的 danbooru 標籤（有參考圖時中文可以）</div>',
    );
    el = ta.nextElementSibling;
  }
  const up = () =>
    (el.hidden = !(TY.kinds[st.kind].model === 'noob' && !hasRef() && /[぀-ヿ㐀-鿿]/.test(ta.value)));
  ta.addEventListener('input', up);
  up();
  return up;
}
// 類型的選擇：種類按鈕＋子類型的下拉選單；st＝{ kind, sub }，改了呼叫 onChange
function kindPicker(box, st, onChange) {
  box.innerHTML = `<div class="seg kinds">${TY.order.map((k) => `<button data-k="${k}">${KIND[k]}</button>`).join('')}</div>
    <span class="subLb dim" hidden></span><select class="sub" hidden></select>`;
  const sel = box.querySelector('select');
  const lb = box.querySelector('.subLb');
  const ui = () => {
    for (const b of box.querySelectorAll('[data-k]')) b.classList.toggle('on', b.dataset.k === st.kind);
    const subs = TY.kinds[st.kind].subs;
    sel.hidden = !subs;
    lb.hidden = !TY.kinds[st.kind].subLabel;
    lb.textContent = TY.kinds[st.kind].subLabel || '';
    if (subs) {
      if (!subs[st.sub]) st.sub = Object.keys(subs)[0];
      sel.innerHTML = Object.entries(subs)
        .map(([k, v]) => `<option value="${k}">${v[0]}</option>`)
        .join('');
      sel.value = st.sub;
    } else st.sub = '';
    if (onChange) onChange();
  };
  for (const b of box.querySelectorAll('[data-k]'))
    b.onclick = () => {
      st.kind = b.dataset.k;
      ui();
    };
  sel.onchange = () => {
    st.sub = sel.value;
    if (onChange) onChange();
  };
  ui();
}
const STEPS = [
  ['views2d', '2D 四面圖', 150],
  ['trellis_load', '載入 3D 模型', 100],
  ['trellis_gen', '產生 3D', 26],
  ['trellis_export', '輸出 GLB', 18],
  ['render_trellis', '算繪原貼圖版', 15],
  ['mva_load', '載入 MV-Adapter', 15],
  ['mva_mv', '六視角貼圖', 15],
  ['mva_bake', '烘焙貼圖', 14],
  ['render_mva', '算繪 MV-Adapter 版', 15],
  ['proj', '投影貼圖', 70],
  ['render_proj', '算繪投影版', 15],
];
const VIEWS = [
  ['front', '正面'],
  ['right', '右側'],
  ['back', '背面'],
  ['left', '左側'],
];
const VER = { '2d': '2D 四面圖', proj: '投影版', mva: 'MV-Adapter 版', trellis: '原貼圖版' };
// 結果的分頁順序（預設選第一個有的）與說明
const VER_ORDER = ['2d', 'proj', 'mva', 'trellis'];
const VER_NOTE = {
  '2d': '不經過 3D：用圖片編輯模型直接從主圖換視角畫出來，臉與畫風最接近主圖（左右兩側各自產生，細節可能不完全一致）',
  proj: '正面用主圖、背面與左右用 2D 四面圖投影到 3D 形狀上，其他地方用 MV-Adapter 補並對齊主圖的顏色',
  mva: '依主圖重新上貼圖：比較乾淨、左右一致，顏色可能偏淡、臉不像',
  trellis: '3D 引擎自己的貼圖：背面與側面容易糊',
};
// 3D 形狀的引擎（server-mechsheet.js 的 ENGINES；沒裝的不列）
const ENGINE_NAMES = {
  trellis2: 'TRELLIS.2',
  trellis2mv: 'TRELLIS.2 多視角（主圖＋2D 四面圖）',
  hunyuan21: 'Hunyuan3D 2.1',
  step1x3d: 'Step1X-3D',
  stdgen: 'StdGEN（動漫人物）',
  charactergen: 'CharacterGen（動漫人物）',
};
const S = {
  st: null,
  p: null,
  sig: {},
  built: '',
  form: { kind: 'mech', sub: '', ref: null, n: 4 },
  tab: 'mva',
  viewer: null,
  timer: 0,
};
window.__ms = S; // 自動化測試

const fmtSec = (s) => (s < 60 ? `${Math.round(s)} 秒` : `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒`);
const fmtMB = (b) => (b / 1048576).toFixed(1) + ' MB';
const fileUrl = (id, f, v = '', dl = false) =>
  `/api/mechsheet/file?id=${encodeURIComponent(id)}&f=${encodeURIComponent(f)}${v ? '&v=' + encodeURIComponent(v) : ''}${dl ? '&dl=1' : ''}`;

async function api(method, url, body) {
  const r = await fetch('/api/mechsheet/' + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {};
  try {
    j = await r.json();
  } catch (e) {}
  if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
  return j;
}
function toast(msg, info) {
  const t = $('toast');
  t.textContent = msg;
  t.className = info ? 'info' : '';
  t.style.display = 'block';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.style.display = 'none'), info ? 2500 : 6000);
}
async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg, true);
    poll(true);
    return r;
  } catch (e) {
    toast(e.message);
  }
}
// 圖檔 → PNG 的 data URL（最長邊 2048，保留透明）
async function toPng(file, max = 2048) {
  if (!file || !/^image\//.test(file.type)) throw new Error('請選一個圖片檔');
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k),
      h = Math.round(img.naturalHeight * k);
    if (w < 64 || h < 64) throw new Error('圖片太小（至少 64 像素）');
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}
function pickFile(cb) {
  const i = document.createElement('input');
  i.type = 'file';
  i.accept = 'image/*';
  i.onchange = () => i.files[0] && cb(i.files[0]);
  i.click();
}
const changed = (k, v) => {
  const s = JSON.stringify(v);
  if (S.sig[k] === s) return false;
  S.sig[k] = s;
  return true;
};

// ── 輪詢 ──
async function poll(now) {
  clearTimeout(S.timer);
  try {
    const st = await api('GET', 'state');
    S.st = st;
    if (!st.dev) {
      $('main').innerHTML =
        '<div class="panel"><h2>這台伺服器沒有開放機甲設計圖</h2><p class="dim">要在裝有 WSL（TRELLIS.2、MV-Adapter、ComfyUI）的 Windows 電腦上從專案執行 server.js（npm start），而且沒有用 MECH_CORDON_MODELS_DIR 指定別的資料夾。</p></div>';
      return;
    }
    renderHeader();
    renderList();
    const cur = location.hash.slice(1);
    if (cur && cur !== 'new') {
      try {
        const p = await api('GET', 'project?id=' + encodeURIComponent(cur));
        S.p = p;
        renderProject(p);
      } catch (e) {
        if (S.built !== 'missing') {
          S.built = 'missing';
          $('main').innerHTML =
            `<div class="panel"><h2>找不到這個設計</h2><p class="dim">${esc(e.message)}</p></div>`;
        }
      }
    } else if (S.built !== 'new') renderNew();
  } catch (e) {
    $('hdStatus').innerHTML = `<span class="chip bad">連不到伺服器：${esc(e.message)}</span>`;
  }
  S.timer = setTimeout(poll, 2000);
}
window.addEventListener('hashchange', () => {
  S.built = '';
  S.sig = {};
  if (S.viewer) S.viewer.dispose();
  S.viewer = null;
  poll(true);
});

// ── 上方的狀態列 ──
function renderHeader() {
  const st = S.st;
  const c = st.check;
  const NEED = {
    comfyui: 'ComfyUI',
    qwen_image: 'Qwen-Image 2512',
    qwen_edit: 'Qwen-Image-Edit 2511',
    lightning: 'Lightning LoRA',
    text_encoder: 'Qwen 文字編碼器',
    trellis: 'TRELLIS.2 原始碼',
    env_trellis: 'conda trellis2',
    env_mva: 'conda mva',
    env_main: 'conda mechsheet',
    mvadapter: 'MV-Adapter',
    noob: 'NoobAI（動漫人物）',
    noob_pose: 'NoobAI 的 OpenPose ControlNet（動漫人物）',
    angles: '換視角 LoRA（動漫人物的 2D 四面圖）',
    mva_weights: 'MV-Adapter 權重',
    sdxl: 'SDXL',
    blender: 'Blender',
  };
  let env;
  if (st.fake) env = '<span class="chip run">測試模式（假工作）</span>';
  else if (!c) env = '<span class="chip">檢查 WSL 環境中…</span>';
  else if (!c.ok) env = `<span class="chip bad" title="${esc(c.error)}">WSL 環境讀不到</span>`;
  else {
    const miss = Object.keys(NEED).filter((k) => c[k] === false);
    env = miss.length
      ? `<span class="chip bad" title="${esc(miss.map((k) => NEED[k]).join('、'))}">WSL 缺 ${miss.length} 項：${esc(miss.map((k) => NEED[k]).join('、'))}</span>`
      : `<span class="chip ok" title="${esc(st.distro)}：${esc(c.ms_home)}">WSL 環境 OK</span>`;
    if (c.port_busy)
      env += `<span class="chip bad" title="WSL 是鏡像網路、和 Windows 共用 port：關掉佔用的程式，或改 tools/mechsheet/wsl/env.sh 的 COMFY_PORT（server-mechsheet.js 的 COMFY_PAT 一起改）">port ${c.comfy_port} 被別的程式佔用（例如 Windows 的 ComfyUI），不能產生候選</span>`;
  }
  const g = st.gpu;
  const gpu = g
    ? `<span class="chip" title="${esc(g.name)}">顯示卡 ${(g.used / 1024).toFixed(1)}／${(g.total / 1024).toFixed(0)} GB・${g.util}%</span>`
    : '';
  const cf = st.comfy.up
    ? `<span class="chip run">ComfyUI 開著 <button class="small" id="btnComfyStop" title="關掉 WSL 的 ComfyUI，讓出顯示卡記憶體（產生候選時會自動再開）">關閉</button></span>`
    : '';
  const s1 = [env, gpu, cf].join('');
  if (changed('hd1', s1)) {
    $('hdStatus').innerHTML = s1;
    const b = $('btnComfyStop');
    if (b) b.onclick = () => act(() => api('POST', 'comfy-stop', {}), '已關閉 ComfyUI');
  }
  const j = st.job;
  let s2 = '';
  if (j && j.running) {
    const prog = j.n ? `（${j.i || 0}／${j.n}）` : '';
    s2 = `<span class="chip run">執行中：${esc(j.name)}・${j.type === 'cands' ? '主圖候選' : '四面圖'}・${esc(j.stageName || '')}${prog}・${fmtSec((Date.now() - j.start) / 1000)}</span>`;
    if (st.queue.length) s2 += `<span class="chip">排隊 ${st.queue.length} 個</span>`;
    s2 += '<button id="btnStop" class="danger small">停止</button>';
  } else if (st.queue.length) s2 = `<span class="chip">排隊 ${st.queue.length} 個</span>`;
  $('hdJob').innerHTML = s2;
  const b = $('btnStop');
  if (b) b.onclick = () => act(() => api('POST', 'stop', {}), '已停止');
}

// ── 左邊的清單 ──
const STATUS = {
  none: '',
  queued: '四面圖排隊中',
  running: '四面圖產生中…',
  done: '四面圖完成',
  partial: '只完成原貼圖版',
  failed: '四面圖失敗',
  incomplete: '四面圖未完成',
};
function renderList() {
  const cur = location.hash.slice(1);
  const ps = S.st.projects;
  if (!changed('list', [ps, cur])) return;
  $('list').innerHTML =
    ps
      .map((p) => {
        const st =
          p.cands === 'running'
            ? '<span class="ok">產生候選中…</span>'
            : p.cands === 'queued'
              ? '候選排隊中'
              : STATUS[p.sheet]
                ? `<span class="${p.sheet === 'failed' ? 'bad' : p.sheet === 'done' ? 'ok' : ''}">${STATUS[p.sheet]}</span>`
                : p.main
                  ? '已選主圖'
                  : `候選 ${p.nCands} 張`;
        return `<div class="item${p.id === cur ? ' sel' : ''}" data-id="${esc(p.id)}">
          ${p.thumb ? `<img src="${fileUrl(p.id, p.thumb, p.rev + '_' + p.nCands)}" alt="" loading="lazy">` : '<div class="noimg"></div>'}
          <div><div class="nm">${esc(p.name)}</div><div class="st dim">${kindText(p.kind, p.sub)}・${st}</div></div></div>`;
      })
      .join('') || '<p class="dim">還沒有設計。</p>';
  for (const el of $('list').querySelectorAll('.item')) el.onclick = () => (location.hash = el.dataset.id);
}
$('btnNew').onclick = () => (location.hash = 'new');

// ── 新設計 ──
function renderNew() {
  S.built = 'new';
  const F = S.form;
  $('main').innerHTML = `<div class="panel"><h2>新設計</h2>
    <p class="dim">選類型、用文字描述（中文也可以）產生主圖候選；放一張參考圖時，會以它的造型與風格為參考、照文字設計新的。挑好主圖之後自動產生正、右、背、左四面圖。機甲與機獸的主圖是正面；武器、載具、裝備是 3/4 斜角（轉成 3D 之後自動轉正，方向不對時可以在結果裡轉）。「不限種類」不加任何假設，照你寫的產生。「動漫人物」是遊戲立繪的畫風，可以選 T pose 或 A pose（只用文字時請寫英文的標籤）。</p>
    <div class="form">
      <label>名稱</label><input type="text" id="fName" maxlength="60" placeholder="例如：重裝砲擊機">
      <label>類型</label><div class="kindBox" id="fKind"></div>
      <label>文字描述</label><textarea id="fPrompt" maxlength="2000"></textarea>
      <label>參考圖<br><span class="dim">（選用）</span></label>
      <div><div class="drop" id="fDrop"></div><div class="dim" style="font-size:12px;margin-top:4px">點一下選檔、拖曳圖片進來，或直接貼上（Ctrl+V）</div></div>
      <label>候選張數</label><div><select id="fN"><option>2</option><option>4</option><option>6</option><option>8</option></select></div>
      <span></span><div class="row"><button class="primary" id="fGo">產生主圖候選</button></div>
    </div></div>
    <div class="panel"><h2>已經有主圖？</h2>
      <p class="dim">直接上傳一張全身（整個物體）、背景單純的圖當主圖，跳過候選，馬上產生四面圖（名稱與類型照上面填的）。</p>
      <button id="fMain">上傳主圖並產生四面圖…</button></div>`;
  $('fN').value = String(F.n);
  let fWarn = () => {};
  kindPicker($('fKind'), F, () => {
    $('fPrompt').placeholder = TY.kinds[F.kind].ph || '';
    fWarn();
  });
  fWarn = cjkWarn($('fPrompt'), F, () => !!F.ref);
  const dropUi = () => {
    $('fDrop').innerHTML = F.ref
      ? `<img src="${F.ref}" alt=""><div><div>已放參考圖</div><button class="small" id="fRefClr">移除</button></div>`
      : '<span class="dim">沒有參考圖（只用文字產生）</span>';
    fWarn();
    const c = $('fRefClr');
    if (c)
      c.onclick = (e) => {
        e.stopPropagation();
        F.ref = null;
        dropUi();
      };
  };
  const setRef = async (file) => {
    try {
      F.ref = await toPng(file);
      dropUi();
    } catch (e) {
      toast(e.message);
    }
  };
  dropUi();
  const dz = $('fDrop');
  dz.onclick = () => pickFile(setRef);
  dz.ondragover = (e) => {
    e.preventDefault();
    dz.classList.add('over');
  };
  dz.ondragleave = () => dz.classList.remove('over');
  dz.ondrop = (e) => {
    e.preventDefault();
    dz.classList.remove('over');
    const f = e.dataTransfer.files[0];
    if (f) setRef(f);
  };
  document.onpaste = (e) => {
    if (S.built !== 'new') return;
    const it = [...((e.clipboardData || {}).items || [])].find((x) => x.type.startsWith('image/'));
    if (it) setRef(it.getAsFile());
  };
  const common = () => ({
    name: $('fName').value.trim(),
    kind: F.kind,
    sub: F.sub,
    prompt: $('fPrompt').value.trim(),
  });
  $('fGo').onclick = async () => {
    const b = common();
    if (!b.prompt && !F.ref) return toast('請輸入文字描述或放一張參考圖');
    F.n = +$('fN').value;
    $('fGo').disabled = true;
    const r = await act(() => api('POST', 'new', Object.assign(b, { ref: F.ref, n: F.n })));
    $('fGo').disabled = false;
    if (r && r.id) {
      F.ref = null;
      location.hash = r.id;
    }
  };
  $('fMain').onclick = () =>
    pickFile(async (file) => {
      try {
        const main = await toPng(file);
        const r = await act(() => api('POST', 'new', Object.assign(common(), { main })));
        if (r && r.id) location.hash = r.id;
      } catch (e) {
        toast(e.message);
      }
    });
}

// ── 一個設計 ──
function renderProject(p) {
  const id = p.meta.id;
  if (S.built !== id) {
    S.built = id;
    S.sig = {};
    $('main').innerHTML = `<div class="panel" id="pHead"></div>
      <div class="panel"><h2>1. 主圖候選</h2><div id="pCandForm"></div><div id="pCandStatus"></div><div id="pCandGrid"></div></div>
      <div class="panel"><h2>2. 四面圖</h2><div id="pSheetStatus"></div><div id="pResult"></div></div>
      <details class="panel" id="pLogBox"><summary>工作記錄</summary><pre class="log" id="pLog"></pre></details>`;
    candForm(p);
  }
  const m = p.meta;
  if (changed('head', [m.name, m.kind, m.sub, m.created])) {
    $('pHead').innerHTML = `<div class="row" style="margin:0"><h2 style="margin:0">${esc(m.name)}</h2>
      <span class="chip">${kindText(m.kind, m.sub)}</span><span class="dim">${new Date(m.created).toLocaleString()}</span>
      <span style="flex:1"></span><button class="small" id="pRename">改名</button><button class="small danger" id="pDel">刪除</button></div>`;
    $('pRename').onclick = () => {
      const n = window.prompt('新的名稱', m.name);
      if (n && n.trim()) act(() => api('POST', 'rename', { id, name: n.trim() }));
    };
    $('pDel').onclick = () => {
      if (!window.confirm(`刪除「${m.name}」？候選、主圖、四面圖與 GLB 都會刪掉。`)) return;
      act(() => api('POST', 'delete', { id }), '已刪除').then(() => (location.hash = 'new'));
    };
  }
  candStatus(p);
  candGrid(p);
  sheetStatus(p);
  result(p);
  const lg = $('pLog');
  if (changed('log', p.log)) {
    const end = lg.scrollTop + lg.clientHeight >= lg.scrollHeight - 8;
    lg.textContent = p.log || '（沒有記錄）';
    if (end) lg.scrollTop = lg.scrollHeight;
  }
}

function candForm(p) {
  const m = p.meta,
    id = m.id;
  const st = { kind: TY.kinds[m.kind] ? m.kind : 'mech', sub: m.sub || '', ref: null };
  $('pCandForm').innerHTML = `<div class="form">
    <label>文字描述</label><textarea id="cPrompt" maxlength="2000">${esc(m.prompt || '')}</textarea>
    <label>類型</label><div class="kindBox" id="cKind"></div>
    <label>參考圖</label><div class="row" style="margin:0" id="cRef"></div>
    <label>張數</label><div class="row" style="margin:0"><select id="cN"><option>2</option><option selected>4</option><option>6</option><option>8</option></select>
      <button class="primary" id="cGo">再產生一批</button><button id="cMain">上傳自己的主圖…</button></div></div>`;
  let cWarn = () => {};
  kindPicker($('cKind'), st, () => {
    $('cPrompt').placeholder = TY.kinds[st.kind].ph || '';
    cWarn();
  });
  cWarn = cjkWarn($('cPrompt'), st, () => !!(st.ref || (p.ref && (!$('cUseRef') || $('cUseRef').checked))));
  const refUi = () => {
    const src = st.ref || (p.ref ? fileUrl(id, 'ref.png', m.rev) : null);
    $('cRef').innerHTML = src
      ? `<img src="${src}" style="height:90px;background:#fff;border-radius:6px" alt="">
         <label><input type="checkbox" id="cUseRef" checked> 用這張參考圖</label><button class="small" id="cRefNew">換一張…</button>`
      : '<span class="dim">沒有參考圖</span><button class="small" id="cRefNew">加一張…</button>';
    cWarn();
    if ($('cUseRef')) $('cUseRef').onchange = () => cWarn();
    $('cRefNew').onclick = () =>
      pickFile(async (f) => {
        try {
          st.ref = await toPng(f);
          refUi();
        } catch (e) {
          toast(e.message);
        }
      });
  };
  refUi();
  $('cGo').onclick = () => {
    const use = $('cUseRef') ? $('cUseRef').checked : false;
    const b = {
      id,
      prompt: $('cPrompt').value.trim(),
      kind: st.kind,
      sub: st.sub,
      n: +$('cN').value,
      useRef: use,
    };
    if (use && st.ref) b.ref = st.ref;
    act(() => api('POST', 'cands', b), '已排進工作');
  };
  $('cMain').onclick = () =>
    pickFile(async (f) => {
      try {
        const main = await toPng(f);
        act(() => api('POST', 'main', { id, main, kind: st.kind, sub: st.sub }), '已換主圖，開始產生四面圖');
      } catch (e) {
        toast(e.message);
      }
    });
}

function candStatus(p) {
  const j = p.job && p.job.type === 'cands' && p.job.running ? p.job : null;
  const sm = p.summary;
  let h = '';
  if (j) {
    const pct = j.n ? Math.round(((j.i || 0) / j.n) * 100) : 3;
    h = `<p class="ok">${esc(j.msg || j.stageName)}（${fmtSec((Date.now() - j.start) / 1000)}）</p><div class="bar"><i style="width:${pct}%"></i></div>`;
  } else if (sm.cands === 'queued') h = '<p class="dim">排隊中，前一個工作做完就開始。</p>';
  else if (sm.cands === 'failed' && p.lastCands)
    h = `<p class="bad">上一次產生候選失敗：${esc(p.lastCands.error)}</p>`;
  if (changed('cst', h)) $('pCandStatus').innerHTML = h;
}

function candGrid(p) {
  const id = p.meta.id,
    m = p.meta;
  const mainIdx = m.mainFrom === 'cand' ? m.mainIdx : null;
  const sheetBusy = ['running', 'queued'].includes(p.sheet.status);
  if (!changed('grid', [p.cands.map((c) => c.idx), mainIdx, sheetBusy, m.mainFrom])) return;
  const rounds = {};
  for (const c of p.cands) (rounds[c.round || 1] = rounds[c.round || 1] || []).push(c);
  const keys = Object.keys(rounds).sort((a, b) => b - a);
  $('pCandGrid').innerHTML = keys.length
    ? keys
        .map((r) => {
          const cs = rounds[r];
          const c0 = cs[0];
          return `<div class="round">第 ${r} 批・${c0.model === 'qwen-image-edit-2511' ? '文字＋參考圖' : c0.model === 'fake' ? '測試' : '只有文字'}・${kindText(c0.kind, c0.sub)}${c0.text ? '：' + esc(c0.text.slice(0, 80)) + (c0.text.length > 80 ? '…' : '') : ''}</div>
          <div class="cands">${cs
            .map(
              (c) => `<div class="cand${c.idx === mainIdx ? ' main' : ''}">
                <img src="${fileUrl(id, c.file)}" data-full="${fileUrl(id, c.file)}" data-cap="候選 #${c.idx}" alt="" loading="lazy">
                <div class="meta" title="${esc(c.vary || '')}">#${c.idx}・種子 ${c.seed}${c.vary ? '・變化' : ''}${c.sec ? '・' + c.sec + ' 秒' : ''}</div>
                <div class="act">${
                  c.idx === mainIdx
                    ? '<span class="badge">目前的主圖</span>'
                    : `<button class="small primary" data-pick="${c.idx}"${sheetBusy ? ' disabled title="四面圖產生中，先停止"' : ''}>選這張 → 產生四面圖</button>`
                }</div></div>`,
            )
            .join('')}</div>`;
        })
        .join('')
    : m.mainFrom === 'upload'
      ? '<p class="dim">主圖是上傳的，沒有候選。要產生候選請按「再產生一批」。</p>'
      : '<p class="dim">還沒有候選。</p>';
  for (const b of $('pCandGrid').querySelectorAll('[data-pick]'))
    b.onclick = () => {
      if (
        p.sheet.status === 'done' &&
        !window.confirm('換主圖會重新產生四面圖（目前的結果會被取代），繼續？')
      )
        return;
      act(() => api('POST', 'pick', { id, idx: +b.dataset.pick }), '已選定主圖，開始產生四面圖').then(() =>
        $('pSheetStatus').scrollIntoView({ behavior: 'smooth', block: 'start' }),
      );
    };
}

function sheetStatus(p) {
  const id = p.meta.id,
    sh = p.sheet;
  const j = p.job && p.job.type === 'sheet' && p.job.running ? p.job : null;
  const v = p.meta.rev;
  let h = '';
  const mainImg = p.main
    ? `<img class="mainImg" src="${fileUrl(id, 'main.png', v)}" data-full="${fileUrl(id, 'main.png', v)}" data-cap="主圖" alt="">`
    : '';
  if (!p.main) h = '<p class="dim">先在上面選一張候選當主圖（或上傳自己的主圖）。</p>';
  else {
    let info = '';
    if (sh.status === 'none')
      info = `<p>主圖已選定。</p><div class="row">${engineSel(p)}<button class="primary" id="sGo">產生四面圖</button></div>`;
    else if (sh.status === 'queued')
      info = '<p class="dim">排隊中，前一個工作做完就開始（產生四面圖前會關掉 ComfyUI）。</p>';
    else if (j) {
      const cur = STEPS.findIndex((s) => s[0] === j.stage);
      const tot = STEPS.reduce((a, s) => a + s[2], 0);
      let done = 0;
      STEPS.forEach((s, i) => i < cur && (done += s[2]));
      const curStart = (j.stages.find((x) => x.stage === j.stage) || {}).t || j.start;
      if (cur >= 0) done += Math.min(STEPS[cur][2] * 0.95, (Date.now() - curStart) / 1000);
      // 接著跑時前面的步驟已經有檔案：算完成
      const skip = (k) =>
        k === 'views2d'
          ? sh.files['sheet_2d.png'] || !(sh.orient && sh.orient.v2d)
          : k.startsWith('trellis')
            ? sh.files['trellis.glb']
            : k === 'render_trellis'
              ? sh.files['sheet_trellis.png']
              : k.startsWith('mva')
                ? sh.files['mva.glb']
                : k === 'proj' || k === 'render_proj'
                  ? sh.files['proj.glb'] || sh.projSkip
                  : 0;
      info = `<div class="steps">${STEPS.map((s, i) => `<span class="step ${i < cur || (cur < 0 && skip(s[0])) || (i > cur && skip(s[0])) ? 'done' : i === cur ? 'cur' : ''}">${s[1]}</span>`).join('')}</div>
        <div class="bar"><i style="width:${Math.round((done / tot) * 100)}%"></i></div>
        <p class="ok">${esc(j.msg || '')}　已經 ${fmtSec((Date.now() - j.start) / 1000)}（每台大約 3～5 分鐘，其中載入模型約 2 分鐘）</p>`;
    } else if (sh.status === 'done')
      info = `<p class="ok">完成。${sh.orient && sh.orient.engine ? `<span class="dim">　3D 引擎：${esc(ENGINE_NAMES[sh.orient.engine] || sh.orient.engine)}</span>` : ''}${sh.projSkip ? `<br><span class="dim">投影版略過：${esc(sh.projSkip)}</span>` : ''}</p>${timesTable(sh)}<div class="row"><button class="primary" id="sForge" title="把主圖與 2D 四面圖帶到模型工坊的 3D 比較台，用多視角引擎產生模型">交給模型工坊</button>${engineSel(p)}<button class="small" id="sRedo">從頭重新產生</button></div>`;
    else
      info = `<p class="${sh.status === 'incomplete' ? 'dim' : 'bad'}">${
        sh.status === 'partial'
          ? '只完成原貼圖版：' + esc((sh.last && sh.last.error) || '')
          : sh.status === 'failed'
            ? '失敗：' + esc((sh.last && sh.last.error) || '')
            : '上次沒有跑完（停止或伺服器重新啟動）。'
      }</p>${timesTable(sh)}<div class="row"><button class="primary" id="sResume">接著跑</button>${engineSel(p)}<button id="sRedo">從頭重新產生</button></div>`;
    h = `<div class="mainRow">${mainImg}<div style="flex:1;min-width:300px">${info}</div></div>`;
  }
  const key = [h.replace(/已經 [^（]*/, ''), j ? Math.floor(Date.now() / 2000) : 0];
  if (!changed('sst', key)) return;
  $('pSheetStatus').innerHTML = h;
  const go = $('sGo'),
    rs = $('sResume'),
    rd = $('sRedo');
  const eng = () => ($('sEngine') ? $('sEngine').value : undefined);
  if (go) go.onclick = () => act(() => api('POST', 'sheet', { id, engine: eng() }), '已排進工作');
  const fg = $('sForge');
  if (fg) fg.onclick = () => window.open('/forge/#bench?ms=' + encodeURIComponent(id), 'mech-cordon-forge');
  if (rs) rs.onclick = () => act(() => api('POST', 'sheet', { id, resume: true }), '已排進工作');
  if (rd)
    rd.onclick = () => {
      if (window.confirm('從頭重新產生四面圖？目前的結果會被取代。'))
        act(() => api('POST', 'sheet', { id, engine: eng() }), '已排進工作');
    };
}
// 3D 引擎的選單（只列 WSL 裡裝好的：check 的 eng_<引擎>）
function engineSel(p) {
  const ck = (S.st && S.st.check) || {};
  const list = Object.keys(ENGINE_NAMES).filter(
    (e) => e === 'trellis2' || e === 'trellis2mv' || ck['eng_' + e],
  );
  if (list.length < 2) return '';
  const tk = TY.kinds[p.meta.sheetKind] || TY.kinds[p.meta.kind] || {};
  const cur = p.meta.engine || (p.sheet.orient && p.sheet.orient.engine) || tk.engine || 'trellis2';
  return `<label class="dim">3D 引擎 <select id="sEngine">${list
    .map((e) => `<option value="${e}"${e === cur ? ' selected' : ''}>${esc(ENGINE_NAMES[e])}</option>`)
    .join('')}</select></label>`;
}
function timesTable(sh) {
  const t = sh.times;
  const rows = [
    ['2D 四面圖（含啟動 ComfyUI）', t.views2d],
    ['3D 形狀（含載入模型）', t.trellis],
    ['算繪原貼圖版', t.render_trellis],
    ['MV-Adapter 上貼圖（含載入模型）', t.mva],
    ['算繪 MV-Adapter 版', t.render_mva],
    ['投影貼圖', t.proj],
    ['算繪投影版', t.render_proj],
  ].filter((r) => r[1] != null);
  if (!rows.length) return '';
  const tot = sh.last && sh.last.end ? (sh.last.end - sh.last.start) / 1000 : null;
  return `<table class="times">${rows.map((r) => `<tr><td class="dim">${r[0]}</td><td>${fmtSec(r[1])}</td></tr>`).join('')}${
    tot ? `<tr><td class="dim">整個工作</td><td><b>${fmtSec(tot)}</b></td></tr>` : ''
  }</table>`;
}

function result(p) {
  const id = p.meta.id,
    f = p.sheet.files;
  const avail = VER_ORDER.filter((k) => f[`sheet_${k}.png`]);
  if (avail.length && !avail.includes(S.tab)) S.tab = avail[0];
  const v = `${p.meta.rev}_${(p.sheet.last && p.sheet.last.end) || 0}_${VER_ORDER.map((k) => f[`sheet_${k}.png`] || 0).join('_')}`;
  const busy = ['running', 'queued'].includes(p.sheet.status);
  const o = p.sheet.orient || {};
  if (!changed('res', [avail, S.tab, v, busy, o.auto, o.user, o.pitch])) return;
  if (!avail.length) {
    $('pResult').innerHTML = '';
    if (S.viewer) S.viewer.dispose();
    S.viewer = null;
    return;
  }
  const k = S.tab;
  const glb = `${k}.glb`;
  $('pResult').innerHTML = `<div class="tabs">${avail
    .map((x) => `<button data-tab="${x}" class="${x === k ? 'on' : ''}">${VER[x]}</button>`)
    .join('')}<span class="dim" style="align-self:center;margin-left:10px">${VER_NOTE[k]}</span></div>
    ${k === '2d' ? '' : orientRow(o, busy)}
    <img class="sheetImg" src="${fileUrl(id, `sheet/sheet_${k}.png`, v)}" data-full="${fileUrl(id, `sheet/sheet_${k}.png`, v)}" data-cap="設定表（${VER[k]}）" alt="">
    <div class="row"><a class="btn small" href="${fileUrl(id, `sheet/sheet_${k}.png`, v, true)}">下載設定表 PNG</a>
      ${f[glb] ? `<a class="btn small" href="${fileUrl(id, 'sheet/' + glb, v, true)}">下載 GLB（${fmtMB(f[glb])}）</a>` : ''}
      ${f[glb] ? `<button class="small" id="r3d">${S.viewer ? '重新載入 3D' : '3D 檢視（轉動觀看）'}</button>` : ''}</div>
    <div class="views">${VIEWS.map(
      ([
        vk,
        name,
      ]) => `<figure><img src="${fileUrl(id, `sheet/views_${k}/${vk}.png`, v)}" data-full="${fileUrl(id, `sheet/views_${k}/${vk}.png`, v)}" data-cap="${name}（${VER[k]}）" alt="">
        <figcaption>${name}<a href="${fileUrl(id, `sheet/views_${k}/${vk}.png`, v, true)}" style="color:var(--blue)">下載</a></figcaption></figure>`,
    ).join('')}</div>
    <div id="rViewer"></div>`;
  for (const b of $('pResult').querySelectorAll('[data-tab]'))
    b.onclick = () => {
      S.tab = b.dataset.tab;
      const keep = !!S.viewer;
      if (S.viewer) S.viewer.dispose();
      S.viewer = null;
      result(p);
      if (keep) open3d(p);
    };
  const b3 = $('r3d');
  if (b3) b3.onclick = () => open3d(p);
  for (const b of $('pResult').querySelectorAll('[data-turn]'))
    b.onclick = () =>
      act(
        () =>
          api(
            'POST',
            'orient',
            b.dataset.turn === 'reset'
              ? { id, set: 0 }
              : b.dataset.turn[0] === 't'
                ? { id, tilt: +b.dataset.turn.slice(1) }
                : { id, turn: +b.dataset.turn },
          ),
        '重新算繪四面圖（約 30 秒）',
      );
  if (S.viewer) {
    // 結果更新了（重新產生）：舊的檢視窗換成新的模型
    S.viewer.dispose();
    S.viewer = null;
    open3d(p);
  }
}
// 四面圖的方向：自動轉正的角度＋手動的角度；只重新算繪，不重做 3D
function orientRow(o, busy) {
  if (o.auto == null && !o.user && !o.pitch) return '';
  const tot = (+o.auto || 0) + (+o.user || 0);
  const note =
    o.mode === 'front'
      ? '主圖是正面：照 3D 模型原本的方向'
      : o.auto
        ? `自動轉正 ${o.auto}°（模型長寬比 ${o.ratio}）`
        : '沒有自動轉正（模型不夠細長）';
  const btn = (t, lb, tip) =>
    `<button class="small" data-turn="${t}" title="${tip}" ${busy ? 'disabled' : ''}>${lb}</button>`;
  return `<div class="orient"><span>方向</span>
    ${btn(90, '↺ 90°', '模型往左轉 90 度（從上面看逆時針）')}${btn(-90, '↻ 90°', '模型往右轉 90 度')}${btn(180, '轉 180°', '前後對調')}
    ${btn(15, '↺ 15°', '往左微調 15 度')}${btn(-15, '↻ 15°', '往右微調 15 度')}
    ${btn('t-5', '機頭抬高 5°', '正面那一端往上抬（側面圖看得出來是不是水平）')}${btn('t5', '機頭壓低 5°', '正面那一端往下壓')}
    ${btn('reset', '重設', '回到自動轉正的方向、俯仰歸零')}
    <span class="dim">${note}${o.user ? `、手動 ${o.user > 0 ? '+' : ''}${o.user}°` : ''}${o.pitch ? `、機頭${o.pitch < 0 ? '抬高' : '壓低'} ${Math.abs(o.pitch)}°` : ''}（左右合計 ${Math.round(tot)}°）。正面圖不是機頭／正面時轉到對為止；斜放的用俯仰調到側面圖水平。下載的 GLB 與 3D 檢視也照這個方向</span></div>`;
}
function open3d(p) {
  const id = p.meta.id,
    k = S.tab;
  if (typeof THREE === 'undefined')
    return toast('讀不到 three.js（/lib/three/three.js）：要先 npm run build');
  const box = $('rViewer');
  if (!box) return;
  if (S.viewer) S.viewer.dispose();
  box.innerHTML = '<div class="viewer" id="v3"></div>';
  S.viewer = new Viewer($('v3'));
  S.viewer
    .load(fileUrl(id, `sheet/${k}.glb`, `${p.meta.rev}_${(p.sheet.last && p.sheet.last.end) || 0}`), VER[k])
    .catch((e) => toast('3D 載入失敗：' + e.message));
}

// 圖片放大
document.addEventListener('click', (e) => {
  const t = e.target;
  if (t.tagName === 'IMG' && t.dataset.full) {
    const lb = $('lightbox');
    lb.querySelector('img').src = t.dataset.full;
    lb.querySelector('.lbCap').textContent = t.dataset.cap || '';
    lb.hidden = false;
  }
});
$('lightbox').onclick = () => ($('lightbox').hidden = true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('lightbox').hidden = true;
});
poll(true);
