// 渲染風格：選擇與儲存（localStorage mech_cordon_style）、我的預設、伺服器上分享的風格（/api/styles）
// 內容：{ sel: { k: 'builtin'|'mine'|'server', id }, metal, res, dyn, dynMin, menuLo, shadow, ao, hudDpr, mine: [{ id, name, base, params }],
//         server: { id: { name, author, params } }（伺服器清單的快取，伺服器暫時連不上時仍可使用）}
import { BUILTIN_STYLES, DEFAULT_STYLE, builtinParams, normalizeStyle } from './params.js';

const KEY = 'mech_cordon_style';
const read = () => {
  try {
    const o = JSON.parse(localStorage.getItem(KEY) || 'null');
    if (o && typeof o === 'object') return o;
  } catch (e) {}
  return {};
};

export const StyleStore = {
  d: null,
  load() {
    const o = read();
    this.d = {
      sel: o.sel && typeof o.sel.id === 'string' ? o.sel : { k: 'builtin', id: DEFAULT_STYLE },
      metal: !!o.metal,
      res: typeof o.res === 'number' ? Math.min(1, Math.max(0.5, o.res)) : 1,
      // 動態解析度（game/render-setup.js 的 dynResTick）：0＝關閉（預設）、目標 fps 30／24；dynMin＝最低降到幾成
      dyn: o.dyn === 30 || o.dyn === 24 ? o.dyn : 0,
      dynMin: [0.5, 0.6, 0.7].includes(o.dynMin) ? o.dynMin : 0.6,
      // 機甲庫與作戰室的畫面：0＝完整（預設）、1＝精簡（不畫環境光遮蔽；內顯上這兩個場景卡在顯示卡）
      menuLo: o.menuLo === 1 ? 1 : 0,
      // 陰影（game/render-setup.js 的 gfxApply）：2＝高（預設）、1＝低（任務中的陰影貼圖 1024）、0＝關
      shadow: [0, 1].includes(o.shadow) ? o.shadow : 2,
      // 環境光遮蔽：2＝高（預設）、1＝低（半解析度）、0＝關（任務、機甲庫、作戰室都不畫）
      ao: [0, 1].includes(o.ao) ? o.ao : 2,
      // HUD 畫布的像素比上限：0＝照螢幕（預設）、1.5、1（高解析度的平板與手機省 HUD 的繪製）
      hudDpr: [1, 1.5].includes(o.hudDpr) ? o.hudDpr : 0,
      mine: Array.isArray(o.mine) ? o.mine.filter((m) => m && typeof m.id === 'string') : [],
      server: o.server && typeof o.server === 'object' ? o.server : {},
    };
    return this.d;
  },
  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.d));
    } catch (e) {}
  },
  get data() {
    return this.d || this.load();
  },
  // 選項清單：[{ k, id, name, author? }]
  choices() {
    const d = this.data;
    return [
      ...BUILTIN_STYLES.map((s) => ({ k: 'builtin', id: s.id, name: s.name })),
      ...d.mine.map((s) => ({ k: 'mine', id: s.id, name: s.name })),
      ...Object.keys(d.server).map((id) => ({
        k: 'server',
        id,
        name: d.server[id].name,
        author: d.server[id].author,
      })),
    ];
  },
  // 某個風格的參數（不含金屬開關）；找不到時回傳 null
  paramsOf(k, id) {
    const d = this.data;
    if (k === 'builtin') return BUILTIN_STYLES.some((s) => s.id === id) ? builtinParams(id) : null;
    if (k === 'mine') {
      const m = d.mine.find((x) => x.id === id);
      return m ? normalizeStyle(m.params) : null;
    }
    if (k === 'server') return d.server[id] ? normalizeStyle(d.server[id].params) : null;
    return null;
  },
  nameOf(k, id) {
    const c = this.choices().find((x) => x.k === k && x.id === id);
    return c ? c.name : '';
  },
  // 遊戲實際使用的參數：選中的風格＋金屬開關
  current() {
    const d = this.data;
    const P = this.paramsOf(d.sel.k, d.sel.id) || builtinParams(DEFAULT_STYLE);
    P.metal = d.metal;
    return P;
  },
  select(k, id) {
    this.data.sel = { k, id };
    this.save();
  },
  setMetal(on) {
    this.data.metal = !!on;
    this.save();
  },
  setRes(r) {
    this.data.res = Math.min(1, Math.max(0.5, r));
    this.save();
  },
  setMenuLo(v) {
    this.data.menuLo = v ? 1 : 0;
    this.save();
  },
  // 陰影／環境光遮蔽的品質（2 高＝預設、1 低、0 關）、HUD 畫布的像素比上限（0＝照螢幕）
  setGfx(k, v) {
    const d = this.data;
    if (k === 'shadow' || k === 'ao') d[k] = [0, 1, 2].includes(v) ? v : 2;
    else if (k === 'hudDpr') d.hudDpr = [1, 1.5].includes(v) ? v : 0;
    this.save();
  },
  setDyn(fps, min) {
    const d = this.data;
    if (fps !== undefined) d.dyn = fps === 30 || fps === 24 ? fps : 0;
    if (min !== undefined) d.dynMin = [0.5, 0.6, 0.7].includes(min) ? min : 0.6;
    this.save();
  },
  saveMine(name, params, id) {
    const d = this.data;
    const p = normalizeStyle(params);
    delete p.metal;
    let m = id && d.mine.find((x) => x.id === id);
    if (m) {
      m.name = name;
      m.params = p;
    } else {
      m = { id: 'm' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name, params: p };
      d.mine.push(m);
    }
    this.save();
    return m;
  },
  removeMine(id) {
    const d = this.data;
    d.mine = d.mine.filter((x) => x.id !== id);
    if (d.sel.k === 'mine' && d.sel.id === id) d.sel = { k: 'builtin', id: DEFAULT_STYLE };
    this.save();
  },
  // 匯出／匯入（JSON 檔）
  exportJson(name, params) {
    const p = normalizeStyle(params);
    delete p.metal;
    return JSON.stringify({ type: 'mech-cordon-style', v: 1, name, params: p }, null, 1);
  },
  parseJson(text) {
    const o = JSON.parse(text);
    if (!o || (o.type !== 'mech-cordon-style' && o.type !== 'rubicon-style') || !o.params)
      throw new Error('不是渲染風格檔');
    return { name: String(o.name || '匯入的風格').slice(0, 40), params: normalizeStyle(o.params) };
  },
  // ---------- 伺服器 ----------
  get serverOn() {
    return !!window.MECH_CORDON_SERVER;
  },
  async fetchServer() {
    if (!this.serverOn) return false;
    const r = await fetch('/api/styles', { cache: 'no-store' });
    if (!r.ok) throw new Error('伺服器回應 ' + r.status);
    const j = await r.json();
    const d = this.data;
    d.server = {};
    for (const s of j.styles || [])
      if (s && typeof s.id === 'string')
        d.server[s.id] = { name: s.name, author: s.author || '', params: s.params };
    this.save();
    return true;
  },
  async upload(name, author, params, id) {
    const p = normalizeStyle(params);
    delete p.metal;
    const sid = id || 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const r = await fetch('/api/styles/' + sid, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, author, params: p }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error(j.error || '伺服器回應 ' + r.status);
    this.data.server[sid] = { name, author, params: p };
    this.save();
    return sid;
  },
  async removeServer(id) {
    const r = await fetch('/api/styles/' + id, { method: 'DELETE' });
    if (!r.ok) {
      const j = await r.json().catch(() => ({}));
      throw new Error(j.error || '伺服器回應 ' + r.status);
    }
    delete this.data.server[id];
    const d = this.data;
    if (d.sel.k === 'server' && d.sel.id === id) d.sel = { k: 'builtin', id: DEFAULT_STYLE };
    this.save();
  },
};
