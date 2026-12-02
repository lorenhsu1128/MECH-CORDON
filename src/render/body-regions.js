// Boss 的身體區域（docs/boss-part-break-design.md；資料 data/boss-body.js）：遊戲（entities/mech-body.js）與
// 模型庫的受損預覽（library/inspect.js）共用的部分——名稱找節點、每個外框屬於哪個區域、壞掉的區域蓋上焦黑。
// 純函式：不碰遊戲狀態，只看模型（rig：group＋hb＋beast／extra）。
import { charParts } from './hit-parts.js';

const _bs = new THREE.Vector3();

// 名稱 → 模型上的節點（機獸＝區塊；其他 Boss＝rig.extra／rig 上的節點或有名稱的節點）
export function bodyNodeOf(m, name) {
  if (!m || !name) return null;
  return (
    (m.beast && m.beast.nodes && m.beast.nodes[name]) ||
    (m.extra && m.extra[name] && m.extra[name].isObject3D && m.extra[name]) ||
    (m[name] && m[name].isObject3D && m[name]) || // boss-models 的 rigOf 把 extra 攤在 rig 上（m.hammer…）
    m.group.getObjectByName(name) ||
    null
  );
}

// 每個外框屬於哪個區域（reg：−1＝都不是）與 frac 區域在模型座標裡的方塊（boxes）
export function bodyRegions(m, D) {
  const of = new Map();
  D.forEach((R, i) => {
    for (const n of R.nodes || []) {
      const o = bodyNodeOf(m, n);
      if (o) of.set(o, i);
    }
  });
  const hb = m.hb || [];
  const reg = new Int8Array(hb.length).fill(-1);
  // 模型座標裡全部外框的範圍（frac 的區域用）
  m.group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(m.group.matrixWorld).invert();
  const all = new THREE.Box3();
  const ctr = hb.map((h) => {
    const c = new THREE.Vector3().copy(h.min).add(h.max).multiplyScalar(0.5);
    c.applyMatrix4(h.node.matrixWorld).applyMatrix4(inv);
    for (let i = 0; i < 8; i++)
      all.expandByPoint(
        _bs
          .set(i & 1 ? h.max.x : h.min.x, i & 2 ? h.max.y : h.min.y, i & 4 ? h.max.z : h.min.z)
          .applyMatrix4(h.node.matrixWorld)
          .applyMatrix4(inv),
      );
    return c;
  });
  const sz = all.getSize(new THREE.Vector3());
  // frac → 模型座標的方塊（沒寫的軸＝全部）
  const boxes = D.map((R) => {
    if (!R.frac || !hb.length) return null;
    const b = new THREE.Box3(all.min.clone(), all.max.clone());
    for (const ax of ['x', 'y', 'z'])
      if (R.frac[ax]) {
        b.min[ax] = all.min[ax] + sz[ax] * R.frac[ax][0];
        b.max[ax] = all.min[ax] + sz[ax] * R.frac[ax][1];
      }
    return b;
  });
  hb.forEach((h, k) => {
    // 節點：外框的節點往上找到第一個屬於某個區域的
    for (let p = h.node; p && p !== m.group; p = p.parent)
      if (of.has(p)) {
        reg[k] = of.get(p);
        return;
      }
    // 人形機甲：照部位（render/hit-parts.js 的 HP）
    const pi = D.findIndex((R) => R.parts && R.parts.includes(h.part));
    if (pi >= 0) {
      reg[k] = pi;
      return;
    }
    // 模型座標的範圍
    const bi = boxes.findIndex((b) => b && b.containsPoint(ctr[k]));
    if (bi >= 0) reg[k] = bi;
  });
  return { reg, boxes };
}

// 焦黑：壞掉的區域（mask）還在的節點、人形的那些區塊、機身上的範圍（合併改過之後也要重掛，所以每次整個重算）
export function bodyChar(m, D, mask, reg, boxes) {
  const burnt = [],
    bx = [];
  D.forEach((R, i) => {
    if (!(mask & (1 << i))) return;
    for (const n of R.nodes || []) {
      const o = bodyNodeOf(m, n);
      if (o && o.visible) burnt.push(o);
    }
    if (R.parts) reg.forEach((q, k) => q === i && burnt.push(m.hb[k].node));
    if (boxes[i]) bx.push(boxes[i]);
  });
  charParts(m, burnt, bx);
}
