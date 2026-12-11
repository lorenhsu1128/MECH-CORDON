// 和模型工坊（tools/forge/，伺服器的 /forge/）的連線：檢視窗的「用 AI 產生」開工坊的「槽位素材」分頁，
// 送這個槽位的資訊（目前畫面的截圖當草稿、遊戲尺寸、面數預算、原點在地面與否）；工坊做好之後按「存回模型庫的槽位」，
// GLB 傳回來存進目前的模型組（和貼圖繪製的 paint-link.js 相同的做法，putBuf 也會寫到伺服器預設組）。
// 訊息（data.type）：
//   工坊 → 模型庫  fg-ready（頁面準備好）、fg-save { slot, buf, name, meta }
//   模型庫 → 工坊  fg-open { slot, name, ref, size: [x, y, z], budget, ground, tint, set }、fg-saved { ok, msg }
// 只在伺服器網址（工坊只在伺服器上），而且只認同一個來源的訊息。
import { MODEL_CATALOG } from '../render/model-catalog.js';
import { budgetFor } from '../render/glb.js';

const WIN_NAME = 'mech-cordon-forge';
// 工坊的面數預算選單（tools/forge/web/model.js 的 BUDGETS）
const BUDGET_KEY = (tris) =>
  tris <= 500
    ? 'small'
    : tris <= 2000
      ? 'prop'
      : tris <= 2500
        ? 'piece'
        : tris <= 4000
          ? 'part'
          : tris <= 8000
            ? 'vehicle'
            : tris <= 25000
              ? 'mech'
              : 'boss';

export const forgeAvailable = () => !!window.MECH_CORDON_SERVER;

export class ForgeLink {
  constructor({ store, toast, onSaved }) {
    this.store = store;
    this.toast = toast;
    this.onSaved = onSaved;
    this.win = null;
    this.pending = null;
    addEventListener('message', (e) => this.onMessage(e));
  }
  // entry：模型槽；info：{ ref（PNG data URL）, size: { x, y, z } }（檢視窗量的遊戲尺寸）
  open(entry, info) {
    if (!forgeAvailable()) return this.toast('模型工坊只在伺服器網址可以用', true);
    if (entry.noGlb) return this.toast('這個槽位不接受 GLB', true);
    const spec =
      entry.spec || (entry.cat === 'small' ? 'small' : entry.cat === 'vehicle' ? 'vehicle' : 'prop');
    const s = info.size || { x: 1, y: 1, z: 1 };
    const center = !!entry.piece || ['weapon', 'back', 'booster'].includes(entry.cat);
    this.pending = {
      type: 'fg-open',
      slot: entry.id,
      name: entry.name,
      ref: info.ref,
      size: [s.x, s.y, s.z].map((v) => Math.max(0.05, +v || 1)),
      budget: BUDGET_KEY(budgetFor(spec).tris),
      ground: !center,
      // 機甲、武器、載具照遊戲的配色換色（色槽）；地圖物件、小物件保留貼圖
      tint: ['prop', 'small', 'device'].includes(entry.cat) ? 'keep' : 'slots',
      set: this.store.cur,
    };
    const w = window.open('/forge/#game', WIN_NAME);
    if (!w) return this.toast('瀏覽器擋住了新視窗：請允許這個頁面開啟彈出視窗', true);
    this.win = w;
    w.focus();
    // 已經開著的工坊不會再送 fg-ready：直接送一次（還在載入時收不到，等 fg-ready）
    try {
      w.postMessage(this.pending, location.origin);
    } catch (e) {
      // 還在載入
    }
  }
  async onMessage(e) {
    const d = e.data;
    if (e.origin !== location.origin || !d || typeof d.type !== 'string' || !d.type.startsWith('fg-')) return;
    const reply = (m) => {
      try {
        e.source.postMessage(m, location.origin);
      } catch (err) {
        // 工坊已經關了
      }
    };
    if (d.type === 'fg-ready') {
      if (this.pending && e.source === this.win) reply(this.pending);
      return;
    }
    if (d.type !== 'fg-save') return;
    const fail = (msg) => reply({ type: 'fg-saved', ok: false, msg });
    const entry = typeof d.slot === 'string' && MODEL_CATALOG.find((x) => x.id === d.slot);
    if (!entry || entry.noGlb || !(d.buf instanceof ArrayBuffer) || d.buf.byteLength < 20)
      return fail('模型庫沒有這個槽位');
    if (String.fromCharCode(...new Uint8Array(d.buf, 0, 4)) !== 'glTF') return fail('不是有效的 GLB');
    if (this.pending && this.pending.slot === d.slot && this.pending.set !== this.store.cur)
      return fail('模型庫已經換了模型組：請先切回原本的模型組再存');
    try {
      const src = this.store.source(entry.id);
      let orig = null;
      if (src.kind === 'glb' && !src.fallback) {
        const rec = src.origin === 'browser' ? this.store.local.get(entry.id) : null;
        orig = rec && rec.orig ? rec.orig : { name: src.name, buf: src.buf };
      }
      await this.store.putBuf(entry.id, entry.id.replace(/\//g, '_') + '_forge.glb', d.buf, orig);
    } catch (err) {
      return fail(String((err && err.message) || err));
    }
    this.toast(`已存回「${entry.name}」（模型工坊）`);
    reply({ type: 'fg-saved', ok: true, msg: entry.name });
    if (this.onSaved) await this.onSaved(entry);
  }
}
