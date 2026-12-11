// 模型工坊的網頁（docs/model-forge-design.md）：伺服器的 /api/forge（server-forge.js，和機甲設計圖共用佇列）。
// 上方的分頁：圖文生圖（img.js）／3D 比較台、機甲 → 外殼、槽位素材、重新上貼圖（model.js）／減面（dec.js）。
// 網址的 #：#img、#bench…＝那一頁的「新的」表單；#<項目 id>＝那個項目。每 2 秒讀一次狀態，只重畫有變的區塊。
import { imgForm, imgView } from './img.js';
import { benchForm, benchView } from './model.js';
import { decForm, decView } from './dec.js';

export const $ = (id) => document.getElementById(id);
export const esc = (s) =>
  String(s == null ? '' : s).replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const fmtSec = (s) =>
  s < 60 ? `${Math.round(s)} 秒` : `${Math.floor(s / 60)} 分 ${Math.round(s % 60)} 秒`;
export const fileUrl = (id, f, v = '', dl = false) =>
  `/api/forge/file?id=${encodeURIComponent(id)}&f=${encodeURIComponent(f)}${v ? '&v=' + encodeURIComponent(v) : ''}${dl ? '&dl=1' : ''}`;

export const TABS = [
  ['img', '圖文生圖'],
  ['bench', '3D 比較台'],
  ['shell', '機甲 → 外殼'],
  ['game', '槽位素材'],
  ['retex', '重新上貼圖'],
  ['dec', '減面'],
];
export const S = { st: null, it: null, sig: {}, built: '', timer: 0, tab: 'img', pending: null };

export async function api(method, url, body) {
  const r = await fetch('/api/forge/' + url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = {};
  try {
    j = await r.json();
  } catch (e) {}
  if (!r.ok) throw Object.assign(new Error(j.error || 'HTTP ' + r.status), { data: j });
  return j;
}
export function toast(msg, info) {
  const t = $('toast');
  t.textContent = msg;
  t.className = info ? 'info' : '';
  t.style.display = 'block';
  clearTimeout(toast.t);
  toast.t = setTimeout(() => (t.style.display = 'none'), info ? 2500 : 6000);
}
export async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(okMsg, true);
    poll(true);
    return r;
  } catch (e) {
    toast(e.message);
  }
}
// 圖檔（File／Blob／網址）→ PNG 的 data URL（最長邊 max，保留透明）
export async function toPng(src, max = 2048) {
  let url = src,
    tmp = false;
  if (src instanceof Blob) {
    if (!/^image\//.test(src.type)) throw new Error('請選一個圖片檔');
    url = URL.createObjectURL(src);
    tmp = true;
  }
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.round(img.naturalWidth * k),
      h = Math.round(img.naturalHeight * k);
    if (w < 16 || h < 16) throw new Error('圖片太小');
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c.toDataURL('image/png');
  } finally {
    if (tmp) URL.revokeObjectURL(url);
  }
}
export function pickFile(cb, accept = 'image/*') {
  const i = document.createElement('input');
  i.type = 'file';
  i.accept = accept;
  i.onchange = () => i.files[0] && cb(i.files[0]);
  i.click();
}
export const changed = (k, v) => {
  const s = JSON.stringify(v);
  if (S.sig[k] === s) return false;
  S.sig[k] = s;
  return true;
};
// 放大檢視：一張或兩張並排（比較）
export function lightbox(urls, cap) {
  const lb = $('lightbox');
  lb.querySelector('.lbImgs').innerHTML = urls.map((u) => `<img src="${esc(u)}" alt="" />`).join('');
  lb.querySelector('.lbCap').textContent = cap || '';
  lb.hidden = false;
}
$('lightbox').onclick = () => ($('lightbox').hidden = true);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('lightbox').hidden = true;
});
// 跨頁的交接：「送到」別的分頁時，帶著來源（{ id, f }）切過去，那一頁的表單讀 S.pending
export function sendTo(tab, src, extra) {
  S.pending = Object.assign({ tab, src }, extra || {});
  if (location.hash === '#' + tab) {
    S.built = '';
    poll(true);
  } else location.hash = tab;
}

// ── 輪詢 ──
export async function poll(now) {
  clearTimeout(S.timer);
  try {
    const st = await api('GET', 'state');
    S.st = st;
    if (!st.dev) {
      $('main').innerHTML =
        '<div class="panel"><h2>這台伺服器沒有開放模型工坊</h2><p class="dim">要在裝有 WSL（ComfyUI、TRELLIS.2 與其他 3D 引擎）的 Windows 電腦上從專案執行 server.js（npm start），而且沒有用 MECH_CORDON_MODELS_DIR 指定別的資料夾。</p></div>';
      return;
    }
    renderHeader();
    const cur = location.hash.slice(1) || 'img';
    const tab = TABS.find((t) => t[0] === cur);
    if (tab) S.tab = cur;
    renderTabs();
    renderList();
    if (tab) {
      if (S.built !== 'new:' + cur) {
        S.built = 'new:' + cur;
        S.sig = { hd1: S.sig.hd1, hd2: S.sig.hd2, tabs: S.sig.tabs, list: S.sig.list };
        if (cur === 'img') imgForm($('main'));
        else if (cur === 'dec') decForm($('main'));
        else benchForm($('main'), cur);
      }
    } else {
      try {
        const it = await api('GET', 'item?id=' + encodeURIComponent(cur));
        S.it = it;
        const k = it.meta.kind;
        if (S.tab !== k) {
          S.tab = k;
          renderTabs();
          renderList();
        }
        if (k === 'img') imgView($('main'), it);
        else if (k === 'dec') decView($('main'), it);
        else benchView($('main'), it);
      } catch (e) {
        if (S.built !== 'missing') {
          S.built = 'missing';
          $('main').innerHTML =
            `<div class="panel"><h2>找不到這個項目</h2><p class="dim">${esc(e.message)}</p></div>`;
        }
      }
    }
  } catch (e) {
    $('hdStatus').innerHTML = `<span class="chip bad">連不到伺服器：${esc(e.message)}</span>`;
  }
  S.timer = setTimeout(poll, 2000);
  void now;
}
// 機甲設計圖交過來（/forge/#bench?ms=<設計圖 id>）：主圖＋已經畫好的 2D 四面圖（伺服器一起帶）進 3D 比較台
function takeMs() {
  const m = /^#bench\?ms=(ms[a-z0-9]{6,20})$/.exec(location.hash);
  if (m) {
    S.pending = { tab: 'bench', src: { ms: m[1], f: 'main.png' }, kind: 'mech' };
    history.replaceState(null, '', '#bench');
    S.built = '';
  }
}
takeMs();
window.addEventListener('hashchange', () => {
  takeMs();
  // 沒有 # 時預設就是圖文生圖：點同一個分頁不要重建表單（使用者可能已經在填）
  if (S.built !== 'new:' + (location.hash.slice(1) || 'img')) S.built = '';
  S.sig = {};
  if (S.viewer) S.viewer.dispose();
  S.viewer = null;
  poll(true);
});

function renderTabs() {
  if (!changed('tabs', S.tab)) return;
  $('tabs').innerHTML = TABS.map(
    ([k, n]) => `<button data-t="${k}" class="${k === S.tab ? 'on' : ''}">${n}</button>`,
  ).join('');
  for (const b of $('tabs').querySelectorAll('button')) b.onclick = () => (location.hash = b.dataset.t);
}

function renderHeader() {
  const st = S.st;
  const c = st.check;
  let env;
  if (st.fake) env = '<span class="chip run">測試模式（假工作）</span>';
  else if (!c) env = '<span class="chip">檢查 WSL 環境中…</span>';
  else if (!c.ok) env = `<span class="chip bad" title="${esc(c.error)}">WSL 環境讀不到</span>`;
  else env = `<span class="chip ok" title="${esc(c.ms_home)}">WSL 環境 OK</span>`;
  const g = st.gpu;
  const gpu = g
    ? `<span class="chip" title="${esc(g.name)}">顯示卡 ${(g.used / 1024).toFixed(1)}／${(g.total / 1024).toFixed(0)} GB・${g.util}%</span>`
    : '';
  const cf = st.comfy.up ? '<span class="chip run">ComfyUI 開著</span>' : '';
  const s1 = [env, gpu, cf].join('');
  if (changed('hd1', s1)) $('hdStatus').innerHTML = s1;
  const j = st.job;
  let s2 = '';
  if (j && j.running) {
    const prog = j.n ? `（${j.i || 0}／${j.n}）` : '';
    const who = j.tool === 'forge' ? '' : '［機甲設計圖］';
    s2 = `<span class="chip run">執行中：${who}${esc(j.name)}・${esc(j.msg || j.stageName || '')}${prog}・${fmtSec((Date.now() - j.start) / 1000)}</span>`;
    if (st.queue.length) s2 += `<span class="chip">排隊 ${st.queue.length} 個</span>`;
    s2 += '<button id="btnStop" class="danger small">停止</button>';
  }
  if (changed('hd2', s2)) {
    $('hdJob').innerHTML = s2;
    const b = $('btnStop');
    if (b) b.onclick = () => act(() => api('POST', 'stop', {}), '已停止');
  }
}

const ST_TEXT = { running: '執行中', queued: '排隊中', done: '', failed: '失敗', none: '' };
function renderList() {
  const items = S.st.items.filter((x) => x.kind === S.tab);
  const cur = location.hash.slice(1);
  const sig = items.map((x) => [x.id, x.name, x.status, x.n, x.thumb]).concat([cur]);
  if (!changed('list', sig)) return;
  $('list').innerHTML = items.length
    ? items
        .map(
          (x) => `<div class="item ${x.id === cur ? 'sel' : ''}" data-id="${x.id}">
      ${x.thumb ? `<img src="${fileUrl(x.id, x.thumb, x.n)}" alt="" loading="lazy" />` : '<div class="noimg"></div>'}
      <div><div class="nm">${esc(x.name)}</div>
      <div class="st dim">${esc(x.modeName || x.kindName)}${x.n ? `・${x.n} 張` : ''} <span class="${x.status === 'failed' ? 'bad' : ''}">${ST_TEXT[x.status] || ''}</span></div></div></div>`,
        )
        .join('')
    : '<p class="dim">還沒有項目</p>';
  for (const el of $('list').querySelectorAll('.item')) el.onclick = () => (location.hash = el.dataset.id);
}
$('btnNew').onclick = () => {
  S.pending = null;
  if (location.hash === '#' + S.tab) {
    S.built = '';
    poll(true);
  } else location.hash = S.tab;
};

// 項目共用的上半部：名稱、狀態、記錄、改名、刪除、重跑
export function itemHead(it, extraBtns = '') {
  const m = it.meta;
  const s = it.summary.status;
  const j = it.job && it.job.running ? it.job : null;
  const err = it.last && it.last.code ? it.last.error : '';
  return `<div class="panel"><div class="row"><h2 style="margin:0">${esc(m.name)}</h2>
    <span class="kindTag">${esc(it.summary.modeName || it.summary.kindName)}</span>
    <span class="dim">${new Date(m.created).toLocaleString()}</span>
    ${s === 'running' ? `<span class="chip run">${esc((j && (j.msg || j.stageName)) || '執行中')}${j && j.n ? `（${j.i || 0}／${j.n}）` : ''}</span>` : ''}
    ${s === 'queued' ? '<span class="chip">排隊中</span>' : ''}
    ${s === 'failed' ? `<span class="chip bad">失敗：${esc(err)}</span>` : ''}
    <span style="flex:1"></span>${extraBtns}
    <button class="small" data-a="rename">改名</button>
    <button class="small" data-a="rerun" ${s === 'running' || s === 'queued' ? 'disabled' : ''}>重新執行</button>
    <button class="small danger" data-a="delete">刪除</button></div></div>`;
}
export function bindHead(el, it) {
  const id = it.meta.id;
  const b = (a) => el.querySelector(`[data-a="${a}"]`);
  b('rename').onclick = () => {
    const n = window.prompt('新的名稱', it.meta.name);
    if (n) act(() => api('POST', 'rename', { id, name: n }), '已改名');
  };
  b('rerun').onclick = () => act(() => api('POST', 'rerun', { id, fresh: true }), '已排進佇列');
  b('delete').onclick = () => {
    if (!window.confirm('刪除這個項目（含全部的輸出）？')) return;
    act(async () => {
      await api('POST', 'delete', { id });
      location.hash = S.tab;
    }, '已刪除');
  };
}
export function logBlock(it) {
  return it.log
    ? `<details class="panel"><summary>記錄</summary><pre class="log">${esc(it.log)}</pre></details>`
    : '';
}

poll(true);
