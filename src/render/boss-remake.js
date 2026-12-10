// Boss 改版的新模型（2026-12-10，docs/boss-remodel-design.md）：拼裝＋手寫的區塊表（render/proc/boss_*.js）→ 關節群組的階層，
// 再包成 Boss 程式模型的介面（boss-models.js 的 rigOf 同樣的欄位）。做法同機獸（beast-lion.js 的 buildBeast）。
// 每個區塊一個群組（原點＝轉軸、名稱＝區塊名稱）；遊戲的座標（−Z 正面）。
import { OUTLINE_MAT } from './geometry.js';
import { mechMats } from './materials.js';
import { fixMat, primsGroup } from './proc-prims.js';
import { VIPER_MUZZLE, VIPER_NOZ, viperDef } from './proc/boss_viper.js';
import { tagStyle } from './style/shader.js';

// def＝區塊表；baseY＝機身中心離模型原點的高度
export function buildKitModel(def, pal, baseY = 0) {
  const M = mechMats(pal);
  const root = new THREE.Group();
  const nodes = {},
    pivots = {};
  for (const pc of def.pieces) {
    const g = new THREE.Group();
    g.name = pc.name;
    const pp = pc.parent ? pivots[pc.parent] : [0, -baseY, 0];
    g.position.set(-(pc.pivot[0] - pp[0]), pc.pivot[1] - pp[1], -(pc.pivot[2] - pp[2]));
    const pg = primsGroup(pc.prims, M, true, def.cols);
    const pos = [];
    for (const c of pg.children) pos.push(...c.geometry.attributes.position.array);
    const og = new THREE.BufferGeometry();
    og.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    og.computeVertexNormals();
    const o = new THREE.Mesh(og, OUTLINE_MAT);
    o.castShadow = false;
    pg.add(o);
    g.add(pg);
    (pc.parent ? nodes[pc.parent] : root).add(g);
    nodes[pc.name] = g;
    pivots[pc.name] = pc.pivot;
  }
  return { group: root, nodes, piv: pivots, mats: M, cols: def.cols, tris: def.tris };
}
// Boss 程式模型的介面（boss-models.js 的 rigOf）
function rigOf(b, o) {
  const M = b.mats;
  const arm = () => ({
    hand: o.hand,
    back: o.back,
    sh: new THREE.Group(),
    up: new THREE.Group(),
    fore: new THREE.Group(),
  });
  return {
    group: b.group,
    legsG: new THREE.Group(),
    torso: o.torso,
    head: o.torso,
    arms: { r: arm(), l: arm() },
    legs: [],
    nozzles: o.nozzles || [],
    hipY: 0,
    type: o.type,
    cls: 'boss',
    vehicle: true,
    height: o.height,
    coreH: o.height * 0.5,
    mats: [M.main, M.main2, M.main3, M.sub, M.acc, M.joint, M.gun].filter(Boolean),
    mounts: [],
    body: null,
    legNodes: [],
    rotor: null,
    kit: b, // nodes、piv…（之後的動作用）
    ...(o.extra || {}),
  };
}
// glTF 的點 → 節點座標（遊戲的座標）
const toGame = (p, piv = [0, 0, 0]) => [-(p[0] - piv[0]), p[1] - piv[1], -(p[2] - piv[2])];

// VIPER 高速突擊機（取代 boss-models.js 的 buildJet；rig 的欄位相同：hand＝機腹的主砲、back＝機腹、nozzles＝兩道噴焰）
export function buildViper2(pal, scale = 1) {
  const b = buildKitModel(viperDef(), pal, 1.75);
  const N = b.nodes;
  const nozzles = [];
  for (const p of VIPER_NOZ) {
    const fl = new THREE.Mesh(
      new THREE.ConeGeometry(0.5, 3.0, 12),
      new THREE.MeshBasicMaterial({
        color: 0xffb060,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    fl.position.set(...toGame([p[0], p[1], p[2] - 1.55]));
    fl.rotation.x = Math.PI / 2;
    N.body.add(fl);
    nozzles.push(fl);
  }
  const hand = new THREE.Group();
  hand.position.set(...toGame(VIPER_MUZZLE, b.piv.gun));
  N.gun.add(hand);
  const back = new THREE.Group();
  back.position.set(0, -1.3, 0);
  N.body.add(back);
  b.group.scale.setScalar(scale);
  b.group.traverse((o) => {
    if (o.isMesh && o.material !== OUTLINE_MAT) o.castShadow = o.receiveShadow = true;
  });
  tagStyle(b.group);
  return rigOf(b, {
    torso: N.body,
    hand,
    back,
    nozzles,
    type: 'jet',
    height: 3.4 * scale,
    extra: { eyeMat: fixMat(b.mats, b.cols[0]), burnMat: fixMat(b.mats, b.cols[4]) },
  });
}
