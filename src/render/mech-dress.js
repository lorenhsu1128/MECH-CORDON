// 機甲型 Boss 的專屬外裝（Boss 改版，2026-12-10；docs/boss-remodel-design.md）：buildMech 的 opts.dress＝DRESSES 的鍵。
// 骨架、零件、動作照舊；外裝的清單（render/proc/boss_*.js，各區塊自己的座標）掛在那個區塊底下，跟著區塊一起動，
// 部位判定的外框也跟著（外裝打得到）。
import { OUTLINE_MAT } from './geometry.js';
import { primsGroup } from './proc-prims.js';
import { monolithDress } from './proc/boss_monolith.js';

export const DRESSES = { monolith: monolithDress };

// rig＝buildMech 的回傳（pieces＝槽位 → 區塊）；M＝這台機甲的材質
export function applyDress(rig, key, M) {
  const def = DRESSES[key] && DRESSES[key]();
  if (!def) return;
  const dress = {};
  for (const [slot, prims] of Object.entries(def.parts)) {
    const piece = rig.pieces[slot];
    if (!piece) continue; // 這台沒有這個零件
    const g = primsGroup(prims, M, true, def.cols);
    g.name = 'dress';
    const pos = [];
    for (const c of g.children) pos.push(...c.geometry.attributes.position.array);
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    og.computeVertexNormals();
    const o = new THREE.Mesh(og, OUTLINE_MAT);
    o.castShadow = false;
    g.add(o);
    piece.add(g);
    dress[slot] = g;
  }
  rig.dress = dress;
}
