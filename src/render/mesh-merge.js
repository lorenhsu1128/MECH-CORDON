// 模型的網格合併（降低 draw call），地圖專屬敵人（foe-merge.js）與遊戲實體的機甲、載具、Boss（mergeRig）共用。
// 程式模型的每個群組都是「每種材質一個網格＋描邊外殼」，一台機甲 80～150 個網格。這裡在建模之後把網格依材質合併，
// 外觀與動作不變：
// - 不會動的零件併到最近的「錨點」（會動的節點或根）；
// - 同材質但分在不同錨點的，合併成一個 SkinnedMesh：每個錨點一根骨頭（頂點權重 1），整台模型共用一副骨架，
//   錨點照舊由動作與行為端移動、旋轉、縮放、顯示／隱藏（隱藏的骨頭矩陣歸零），所以每種材質大約只剩一個網格。
// 錨點＝rig 物件裡參照到的任何 Object3D（關節群組、連接點、區塊、mounts、extra…；陣列與一般物件往下找），
// 地圖專屬敵人另外以試驗找出動作函式會改的節點（foe-merge.js）。
// 有名稱（機甲與載具可以放寬：GLB 的網格都有名稱）、userData 不是空的、半透明（不寫深度的貼花與加色光除外）、
// 不顯示、多重材質、有子節點的網格不合併。
// 蒙皮網格的材質是複本（見 skinMat），陰影、描邊外殼（OUTLINE_SKIN）、SSAO 的法線（style/pipeline.js 的
// skinAwareSSAO）、冰殼（mech-status.js）、透視輪廓（game/camera.js 的 camXray）都有蒙皮版。只改外觀的網格數，
// 不影響判定與協定。
// 只在遊戲實體使用：模型庫、組裝調整頁、GLB 編輯器、機甲庫的展示台要點選與編輯各個區塊，不合併。

import { OUTLINE_MAT, OUTLINE_SKIN, isOutline } from './geometry.js';
import {
  SLOT_N,
  isSmoothable,
  hasDecal,
  setSlotMat,
  styleAuth,
  styleCat,
  styleTeam,
  tagStyle,
} from './style/shader.js';

// 網址帶 nomerge 時不合併遊戲實體（效能比較用）
const OFF = typeof location !== 'undefined' && /[?&]nomerge\b/.test(location.search || '');
// 網址帶 noshproxy 時不做陰影的代理（比較用）
const SLOT_OFF = typeof location !== 'undefined' && /[?&]noslot\b/.test(location.search || '');
const SP_OFF = typeof location !== 'undefined' && /[?&]noshproxy\b/.test(location.search || '');

// 只畫在陰影裡的網格（shadowProxy）：放在這個圖層，一般的鏡頭（只有圖層 0）看不到、射線也打不到；
// 每個平行光的陰影鏡頭打開這個圖層（three.js r187 的陰影鏡頭有 0 以外的圖層時用它自己的圖層，否則跟著主鏡頭）
export const SHADOW_LAYER = 29;
export const isShadowOnly = (o) => !!(o && o.userData && o.userData.shadowOnly);
{
  const S = Object.getPrototypeOf(new THREE.DirectionalLight().shadow);
  let P = S;
  while (P && !Object.prototype.hasOwnProperty.call(P, 'updateMatrices')) P = Object.getPrototypeOf(P);
  if (P && !P.__shadowLayer) {
    P.__shadowLayer = true;
    const um = P.updateMatrices;
    P.updateMatrices = function (light, cam) {
      this.camera.layers.enable(SHADOW_LAYER);
      return um.call(this, light, cam);
    };
  }
}
const _rm = new THREE.Matrix4();
// 代理 → 來源網格；比較用的 shadowProxyToggle(scene, on) 切換代理與原本的投影（scripts 的量測腳本以 THREE.__shProxy 呼叫）
export const PROXY_SRC = new WeakMap();
export function shadowProxyToggle(scene, on) {
  scene.traverse((o) => {
    const L = o.userData && o.userData.shadowOnly && PROXY_SRC.get(o);
    if (!L) return;
    o.castShadow = on;
    for (const m of L) m.castShadow = !on;
  });
}
THREE.__shProxy = shadowProxyToggle;
const SLOT_CMP = new WeakMap();
THREE.__slotToggle = (scene, on) => {
  const L = [];
  scene.traverse((o) => SLOT_CMP.has(o) && L.push(o));
  for (const o of L) SLOT_CMP.get(o)(on);
};
// 陰影的代理（docs/perf-full-plan.md 的減少繪製次數第 1 期）：陰影的那一次算繪所有網格都用同一個深度材質，
// 但每個網格還是一次繪製（一台敵人 6～9 次）。把這次合併出來、會投影的不透明網格再合成一個只有位置與蒙皮的
// SkinnedMesh（共用同一副骨架；不是蒙皮的合併網格依它的錨點加一根骨頭），只放在 SHADOW_LAYER；來源不再投影。
// 回傳 { proxy, src }，沒有做時 null
// 沒有合併的網格（會動的零件本身、只有一個的材質）也放進來：骨頭就是它自己，所以照樣跟著它動、隱藏
// （遊戲實體的網格在建模之後不改幾何；之後換材質變透明的照舊投影，和原本的深度材質一樣不看透明度）
const proxyOK = (m) =>
  m.castShadow &&
  !m.isInstancedMesh &&
  m.geometry &&
  m.geometry.attributes.position &&
  !(m.geometry.morphAttributes && Object.keys(m.geometry.morphAttributes).length) &&
  !Array.isArray(m.material) &&
  m.material &&
  skinOK(m.material) &&
  !isOutline(m.material) &&
  !(m.material.transparent && m.material.opacity < 1) &&
  m.material.visible !== false &&
  !m.material.alphaTest &&
  // 雙面、背面的材質投影的面不同（代理一律正面），照舊自己投影
  m.material.side === THREE.FrontSide &&
  (m.material.shadowSide === null || m.material.shadowSide === undefined) &&
  !(m.userData && (m.userData.helper || m.userData.xray || m.userData.shadowOnly));
// 地圖物件（world.js 的 mergeProps）也用：這個網格可以交給陰影的代理
export const shadowProxyOK = (m) => proxyOK(m);
function shadowProxy(root, made, bones, boneIdx, only) {
  const mine = new Set(made);
  const L = made.filter(proxyOK);
  root.traverse((o) => {
    if (!o.isMesh || mine.has(o) || o.isSkinnedMesh || (only && !only.has(o))) return;
    if (proxyOK(o)) L.push(o);
  });
  if (L.length < 2) return null;
  const inv = _rm.copy(root.matrixWorld).invert();
  let n = 0,
    ni = 0;
  for (const m of L) {
    const g = m.geometry;
    n += g.attributes.position.count;
    ni += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(n * 3),
    si = new Uint16Array(n * 4),
    sw = new Float32Array(n * 4),
    ix = n > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const v = new THREE.Vector3(),
    mm = new THREE.Matrix4();
  let o = 0,
    oi = 0;
  for (const m of L) {
    const g = m.geometry,
      P = g.attributes.position,
      c = P.count;
    let bi = -1;
    if (!m.isSkinnedMesh) {
      const a = mine.has(m) ? m.parent : m; // 合併的網格跟著錨點；沒合併的自己當骨頭
      bi = boneIdx.get(a);
      if (bi === undefined) {
        bi = bones.length;
        boneIdx.set(a, bi);
        bones.push(a);
      }
      mm.multiplyMatrices(inv, m.matrixWorld); // 錨點的局部座標 → 根的局部座標（＝綁定時的空間）
    }
    const SI = g.attributes.skinIndex,
      SW = g.attributes.skinWeight;
    for (let i = 0; i < c; i++) {
      v.fromBufferAttribute(P, i);
      if (bi >= 0) v.applyMatrix4(mm);
      pos[(o + i) * 3] = v.x;
      pos[(o + i) * 3 + 1] = v.y;
      pos[(o + i) * 3 + 2] = v.z;
      if (bi >= 0) {
        si[(o + i) * 4] = bi;
        sw[(o + i) * 4] = 1;
      } else
        for (let k = 0; k < 4; k++) {
          si[(o + i) * 4 + k] = SI.getComponent(i, k);
          sw[(o + i) * 4 + k] = SW.getComponent(i, k);
        }
    }
    if (g.index) for (let k = 0; k < g.index.count; k++) ix[oi++] = g.index.getX(k) + o;
    else for (let k = 0; k < c; k++) ix[oi++] = k + o;
    o += c;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  geo.setIndex(new THREE.BufferAttribute(ix, 1));
  geo.computeBoundingSphere();
  geo.boundingSphere.radius *= 1.5;
  const proxy = new THREE.SkinnedMesh(geo, SHADOW_PROXY_MAT);
  proxy.layers.set(SHADOW_LAYER);
  proxy.castShadow = true;
  proxy.receiveShadow = false;
  proxy.userData.shadowOnly = true;
  // 疊加效果（殘影、焦黑、受擊的紅色、槍口量測…）略過 helper 的網格；透視輪廓、冰殼、能量另外看 shadowOnly
  proxy.userData.helper = true;
  proxy.raycast = () => {};
  for (const m of L) m.castShadow = false;
  PROXY_SRC.set(proxy, L);
  root.add(proxy);
  return { proxy, src: L };
}
// 代理自己的材質不會畫出來（主畫面看不到這個圖層；陰影用深度材質）
export const SHADOW_PROXY_MAT = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });

// ---------- 一台模型合成一個網格（docs/perf-full-plan.md 的減少繪製次數第 2 期）----------
// 主畫面的那一次：一台敵人約 6 個蒙皮網格（每種材質一個）＋幾個沒合併的零件，每個都是這台自己的材質複本，
// 每次換材質 three.js 都重新上傳整組 uniform。這裡把共用同一組程式貼圖（或沒有貼圖）的不透明標準材質網格合成
// 一個 SkinnedMesh：頂點記原本是第幾個材質（mSlot），材質的參數放進每組一個的 uniform（style/shader.js 的
// slotUniforms／slotSrc），每格從原本的材質同步（受擊、預警發光、受損變色照舊改原本的材質）。
// 合併出來的網格從模型拿掉（restore 時放回去）；沒合併的零件留在原處當骨頭（動作、顯示／隱藏照舊），
// 改放到看不到的圖層 SLOT_HIDE_LAYER，標 userData.slotHid（疊加效果略過）
export const SLOT_HIDE_LAYER = 28;
const slotSrcOK = (m, tex) =>
  m &&
  !Array.isArray(m) &&
  m.isMeshStandardMaterial &&
  !m.isMeshPhysicalMaterial &&
  !m.transparent &&
  !m.alphaTest &&
  m.side === THREE.FrontSide &&
  m.visible !== false &&
  !m.emissiveMap &&
  !m.aoMap &&
  !m.lightMap &&
  !m.alphaMap &&
  !m.metalnessMap &&
  !m.bumpMap &&
  !m.displacementMap &&
  !m.envMap &&
  !hasDecal(m) &&
  !isSmoothable(m) &&
  (!m.map || !tex.map || m.map === tex.map) &&
  (!m.normalMap || !tex.normalMap || m.normalMap === tex.normalMap) &&
  (!m.roughnessMap || !tex.roughnessMap || m.roughnessMap === tex.roughnessMap);
const slotGeoOK = (o) => {
  const g = o.geometry;
  return (
    g &&
    g.attributes.position &&
    g.attributes.normal &&
    !g.groups.length &&
    !(g.morphAttributes && Object.keys(g.morphAttributes).length) &&
    g.drawRange.start === 0 &&
    g.drawRange.count === Infinity
  );
};
function slotMerge(root, made, bones, boneIdx, only, syncs, castProxy) {
  const mine = new Set(made);
  const cand = [];
  for (const m of made) if (m.isMesh && !isOutline(m.material)) cand.push(m);
  root.traverse((o) => {
    if (!o.isMesh || mine.has(o) || o.isSkinnedMesh || o.isInstancedMesh || (only && !only.has(o))) return;
    if (o.userData && Object.keys(o.userData).length) return;
    cand.push(o);
  });
  // 共用的貼圖：第一個有貼圖的材質
  const tex = { map: null, normalMap: null, roughnessMap: null };
  const L = [];
  for (const o of cand) {
    const m = o.material;
    if (!slotGeoOK(o) || !slotSrcOK(m, tex)) continue;
    if ((m.map || m.normalMap || m.roughnessMap) && !o.geometry.attributes.uv) continue;
    if (m.map && !tex.map) tex.map = m.map;
    if (m.normalMap && !tex.normalMap) tex.normalMap = m.normalMap;
    if (m.roughnessMap && !tex.roughnessMap) tex.roughnessMap = m.roughnessMap;
    L.push(o);
  }
  // 材質 → 第幾組（最多 SLOT_N 組；超過的照舊自己畫）
  const slots = [];
  const slotOf = new Map();
  const use = [];
  for (const o of L) {
    let i = slotOf.get(o.material);
    if (i === undefined) {
      if (slots.length >= SLOT_N) continue;
      i = slots.length;
      slots.push(o.material);
      slotOf.set(o.material, i);
    }
    use.push(o);
  }
  if (use.length < 2) return null;
  const inv = _rm.copy(root.matrixWorld).invert();
  let n = 0,
    ni = 0;
  for (const o of use) {
    const g = o.geometry;
    n += g.attributes.position.count;
    ni += g.index ? g.index.count : g.attributes.position.count;
  }
  const pos = new Float32Array(n * 3),
    nor = new Float32Array(n * 3),
    uv = new Float32Array(n * 2),
    col = new Float32Array(n * 3),
    si = new Uint16Array(n * 4),
    sw = new Float32Array(n * 4),
    sl = new Float32Array(n),
    ix = n > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
  const v = new THREE.Vector3(),
    mm = new THREE.Matrix4(),
    nm = new THREE.Matrix3();
  let off = 0,
    oi = 0;
  for (const o of use) {
    const g = o.geometry,
      P = g.attributes.position,
      Nn = g.attributes.normal,
      Uv = g.attributes.uv,
      C = o.material.vertexColors ? g.attributes.color : null,
      c = P.count;
    const skin = o.isSkinnedMesh;
    let bi = -1;
    if (!skin) {
      const a = mine.has(o) ? o.parent : o; // 合併的網格跟著錨點；沒合併的自己當骨頭
      bi = boneIdx.get(a);
      if (bi === undefined) {
        bi = bones.length;
        boneIdx.set(a, bi);
        bones.push(a);
      }
      mm.multiplyMatrices(inv, o.matrixWorld);
      nm.getNormalMatrix(mm);
    }
    const flip = !skin && mm.determinant() < 0;
    const SI = g.attributes.skinIndex,
      SW = g.attributes.skinWeight,
      slot = slotOf.get(o.material);
    for (let i = 0; i < c; i++) {
      const k = off + i;
      v.fromBufferAttribute(P, i);
      if (!skin) v.applyMatrix4(mm);
      pos[k * 3] = v.x;
      pos[k * 3 + 1] = v.y;
      pos[k * 3 + 2] = v.z;
      v.fromBufferAttribute(Nn, i);
      if (!skin) v.applyMatrix3(nm).normalize();
      nor[k * 3] = v.x;
      nor[k * 3 + 1] = v.y;
      nor[k * 3 + 2] = v.z;
      if (Uv) {
        uv[k * 2] = Uv.getX(i);
        uv[k * 2 + 1] = Uv.getY(i);
      }
      if (C) {
        col[k * 3] = C.getX(i);
        col[k * 3 + 1] = C.getY(i);
        col[k * 3 + 2] = C.getZ(i);
      } else col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = 1;
      if (skin)
        for (let q = 0; q < 4; q++) {
          si[k * 4 + q] = SI.getComponent(i, q);
          sw[k * 4 + q] = SW.getComponent(i, q);
        }
      else {
        si[k * 4] = bi;
        sw[k * 4] = 1;
      }
      sl[k] = slot;
    }
    const tri = g.index ? g.index.count : c;
    for (let t = 0; t < tri; t += 3) {
      const a = g.index ? g.index.getX(t) : t,
        b = g.index ? g.index.getX(t + 1) : t + 1,
        d = g.index ? g.index.getX(t + 2) : t + 2;
      ix[oi++] = a + off;
      ix[oi++] = (flip ? d : b) + off;
      ix[oi++] = (flip ? b : d) + off;
    }
    off += c;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  geo.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
  geo.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4));
  geo.setAttribute('mSlot', new THREE.BufferAttribute(sl, 1));
  geo.setIndex(new THREE.BufferAttribute(ix, 1));
  geo.computeBoundingSphere();
  geo.boundingSphere.radius *= 1.5;
  const t0 = slots.find((m) => m.normalMap) || slots[0];
  const mat = new THREE.MeshStandardMaterial({
    map: tex.map,
    normalMap: tex.normalMap,
    roughnessMap: tex.roughnessMap,
    vertexColors: true,
    color: 0xffffff,
    emissive: 0x000000,
    roughness: 1,
    metalness: 0,
  });
  if (t0.normalScale) mat.normalScale.copy(t0.normalScale);
  const U = { a: [], b: [], c: [], d: [] };
  for (let i = 0; i < SLOT_N; i++) for (const k of 'abcd') U[k].push(new THREE.Vector4());
  // 每組不會變的：用不用共用的貼圖、美術畫的貼圖
  slots.forEach((m, i) =>
    U.d[i].set(m.map ? 1 : 0, m.normalMap ? 1 : 0, m.roughnessMap ? 1 : 0, styleAuth(m) ? 1 : 0),
  );
  setSlotMat(mat, U);
  tagStyle(new THREE.Mesh(undefined, mat), styleCat(slots[0]));
  const mesh = new THREE.SkinnedMesh(geo, mat);
  mesh.castShadow = !castProxy && use.some((o) => o.castShadow);
  mesh.receiveShadow = true;
  // 每格同步（在材質複本的同步之後）：讀這一格的材質（行為端可能整個換掉），所以每次用網格現在的材質
  const srcOf = slots.map((m) => use.find((o) => o.material === m));
  const _e = new THREE.Color();
  syncs.push(() => {
    for (let i = 0; i < srcOf.length; i++) {
      const m = srcOf[i].material;
      if (!m || Array.isArray(m)) continue;
      const a = U.a[i],
        b = U.b[i];
      if (m.color) a.set(m.color.r, m.color.g, m.color.b, styleCat(m) || styleCat(mat));
      else a.set(1, 1, 1, styleCat(m) || styleCat(mat));
      if (m.emissive)
        _e.copy(m.emissive).multiplyScalar(m.emissiveIntensity === undefined ? 1 : m.emissiveIntensity);
      else _e.setRGB(0, 0, 0);
      b.set(_e.r, _e.g, _e.b, styleTeam(m) || styleTeam(mat) ? 1 : 0);
      const al = m.visible === false ? 0 : m.transparent ? m.opacity : 1;
      U.c[i].set(m.roughness === undefined ? 1 : m.roughness, m.metalness || 0, m._stFlat ? 1 : 0, al);
    }
  });
  // 合併出來的拿掉、沒合併的改到看不到的圖層
  const out = [];
  const hid = [];
  for (const o of use) {
    if (mine.has(o)) {
      out.push([o, o.parent]);
      o.parent.remove(o);
    } else {
      hid.push([o, o.layers.mask]);
      o.layers.set(SLOT_HIDE_LAYER);
      o.userData.slotHid = true;
    }
  }
  root.add(mesh);
  // 比較用（THREE.__slotToggle(scene, on)）：暫時改回原本的網格，合成的網格隱藏
  SLOT_CMP.set(mesh, (on) => {
    mesh.visible = on;
    for (const [o, p] of out) {
      if (on && o.parent) o.parent.remove(o);
      else if (!on && !o.parent) p.add(o);
    }
    for (const [o, mk] of hid)
      if (on) o.layers.set(SLOT_HIDE_LAYER);
      else o.layers.mask = mk;
  });
  return {
    mesh,
    undo() {
      if (mesh.parent) mesh.parent.remove(mesh);
      for (const [o, p] of out) p.add(o);
      for (const [o, mk] of hid) {
        o.layers.mask = mk;
        delete o.userData.slotHid;
      }
      geo.dispose();
      mat.dispose();
    },
  };
}

export const isUnder = (o, root) => {
  for (let p = o; p; p = p.parent) if (p === root) return true;
  return false;
};
// 節點路徑：從根開始的子節點索引
export function pathsOf(root) {
  const map = new Map();
  const walk = (o, p) => {
    map.set(o, p);
    o.children.forEach((c, i) => walk(c, p + '/' + i));
  };
  walk(root, '');
  return map;
}

// rig 物件裡參照到的材質（動作會改的發光材質等）
export function rigMats(rig) {
  const out = new Set();
  const seen = new Set();
  const visit = (v, d) => {
    if (!v || typeof v !== 'object' || seen.has(v) || d > 6) return;
    seen.add(v);
    if (v.isMaterial) return void out.add(v);
    if (v.isObject3D || v.isTexture || v.isBufferGeometry) return;
    if (Array.isArray(v)) for (const x of v) visit(x, d + 1);
    else if (Object.getPrototypeOf(v) === Object.prototype)
      for (const k of Object.keys(v)) visit(v[k], d + 1);
  };
  for (const k of Object.keys(rig)) visit(rig[k], 0);
  return out;
}
// 貼花（geometry.js 的 decal：每張各自 new 一個相同設定的材質）改用同一個材質，才能和同一錨點的其他貼花合併
export function shareDecals(root, keep) {
  const by = new Map();
  root.traverse((o) => {
    const m = o.isMesh && o.material;
    if (!m || !m.isMeshBasicMaterial || !m.map || !m.transparent || m.depthWrite || !m.polygonOffset) return;
    if (keep.has(m) || o.name || Object.keys(o.userData).length) return;
    const k = [
      m.map.uuid,
      m.color.getHex(),
      m.opacity,
      m.blending,
      m.side,
      m.polygonOffsetFactor,
      m.polygonOffsetUnits,
      m.alphaTest,
    ].join('|');
    const c = by.get(k);
    if (!c) by.set(k, m);
    else o.material = c;
  });
}

// rig 物件裡參照到的 Object3D（skip＝略過的子物件：rig.dmg 另外處理）
export function rigRefs(rig, skip) {
  const out = new Set();
  const seen = new Set();
  const visit = (v, d) => {
    if (!v || typeof v !== 'object' || v === skip || seen.has(v) || d > 6) return;
    seen.add(v);
    if (v.isObject3D) {
      out.add(v);
      return;
    }
    if (v.isMaterial || v.isTexture || v.isBufferGeometry) return;
    if (Array.isArray(v)) {
      for (const x of v) visit(x, d + 1);
      return;
    }
    const pr = Object.getPrototypeOf(v);
    if (pr !== Object.prototype && pr !== null) return;
    for (const k of Object.keys(v)) visit(v[k], d + 1);
  };
  for (const k of Object.keys(rig)) visit(rig[k], 0);
  return out;
}

// 依錨點與材質合併
export function attrSig(g) {
  return (
    (g.index ? 'i:' : '') +
    Object.keys(g.attributes)
      .sort()
      .map((k) => k + g.attributes[k].itemSize + (g.attributes[k].normalized ? 'n' : ''))
      .join(',')
  );
}
const _m3 = new THREE.Matrix3();
const GET = ['getX', 'getY', 'getZ', 'getW']; // r128 的 BufferAttribute 沒有 getComponent
const _v = new THREE.Vector3();
// 正規化的整數屬性（GLB 的頂點色等）：r128 的 getX 回傳原始整數，合併成 Float32 時換算成 0～1
function denormOf(a) {
  if (!a.normalized) return 0;
  const arr = a.isInterleavedBufferAttribute ? a.data.array : a.array;
  if (arr instanceof Uint8Array || arr instanceof Uint8ClampedArray) return 255;
  if (arr instanceof Int8Array) return 127;
  if (arr instanceof Uint16Array) return 65535;
  if (arr instanceof Int16Array) return 32767;
  return 0;
}
export function mergeList(list) {
  // list: [{ geo, mm, bi }]（mm＝網格到錨點（蒙皮時是根）的矩陣、bi＝骨頭編號，只有蒙皮時有）
  // 來源有索引時輸出索引幾何（GLB），否則照原本攤平的頂點（程式模型）；屬性一律以 getX… 讀（交錯緩衝也可以）
  const names = Object.keys(list[0].geo.attributes);
  const indexed = !!list[0].geo.index; // 同一組的索引有無相同（attrSig）
  let total = 0,
    totalIx = 0;
  for (const { geo } of list) {
    const n = geo.attributes.position.count;
    total += n;
    totalIx += indexed ? geo.index.count : n;
  }
  const flips = list.map(({ mm }) => mm.determinant() < 0);
  const out = new THREE.BufferGeometry();
  for (const name of names) {
    const a0 = list[0].geo.attributes[name];
    const sz = a0.itemSize;
    const den = denormOf(a0);
    const arr = new Float32Array(total * sz);
    let off = 0;
    for (let k = 0; k < list.length; k++) {
      const { geo, mm } = list[k];
      const a = geo.attributes[name];
      const n = a.count;
      const flip = !indexed && flips[k];
      const nm = name === 'normal' ? _m3.getNormalMatrix(mm) : null;
      // 快速路徑（docs/perf-campaign-plan.md 第 1 期：地圖裝飾的合併一次幾十萬個頂點）：一般的屬性直接讀陣列、
      // 矩陣直接相乘；交錯緩衝、正規化的整數照下面原本的寫法
      const A = a.array;
      if (
        !a.isInterleavedBufferAttribute &&
        A instanceof Float32Array &&
        a.itemSize === sz &&
        ((sz === 3 && (name === 'position' || name === 'normal')) ||
          (name !== 'position' && name !== 'normal' && name !== 'onormal' && !den))
      ) {
        const e = name === 'position' ? mm.elements : name === 'normal' ? nm.elements : null;
        for (let i = 0; i < n; i++) {
          const j = flip ? (i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i) : i;
          const o = (off + j) * sz,
            s = i * sz;
          if (!e) {
            for (let c = 0; c < sz; c++) arr[o + c] = A[s + c];
            continue;
          }
          const x = A[s],
            y = A[s + 1],
            z = A[s + 2];
          if (name === 'position') {
            // Vector3.applyMatrix4（含 w 的除法）
            const w = 1 / (e[3] * x + e[7] * y + e[11] * z + e[15]);
            arr[o] = (e[0] * x + e[4] * y + e[8] * z + e[12]) * w;
            arr[o + 1] = (e[1] * x + e[5] * y + e[9] * z + e[13]) * w;
            arr[o + 2] = (e[2] * x + e[6] * y + e[10] * z + e[14]) * w;
          } else {
            // Vector3.applyMatrix3＋normalize
            const nx = e[0] * x + e[3] * y + e[6] * z,
              ny = e[1] * x + e[4] * y + e[7] * z,
              nz = e[2] * x + e[5] * y + e[8] * z;
            const L = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
            arr[o] = nx / L;
            arr[o + 1] = ny / L;
            arr[o + 2] = nz / L;
          }
        }
        off += n;
        continue;
      }
      for (let i = 0; i < n; i++) {
        // 沒有索引、行列式為負（鏡像）時把每個三角形的第 2、3 個頂點對調，維持正面朝外
        const j = flip ? (i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i) : i;
        const o = (off + j) * sz;
        if (name === 'position') {
          _v.set(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix4(mm);
          arr[o] = _v.x;
          arr[o + 1] = _v.y;
          arr[o + 2] = _v.z;
        } else if (name === 'normal') {
          _v.set(a.getX(i), a.getY(i), a.getZ(i)).applyMatrix3(nm).normalize();
          arr[o] = _v.x;
          arr[o + 1] = _v.y;
          arr[o + 2] = _v.z;
        } else if (name === 'onormal') {
          // 描邊外殼的位移方向：照原本「在網格座標位移、再經過網格的變換」，只套線性部分、不正規化
          const e = mm.elements;
          const x = a.getX(i),
            y = a.getY(i),
            z = a.getZ(i);
          arr[o] = e[0] * x + e[4] * y + e[8] * z;
          arr[o + 1] = e[1] * x + e[5] * y + e[9] * z;
          arr[o + 2] = e[2] * x + e[6] * y + e[10] * z;
        } else if (den) {
          for (let c = 0; c < sz; c++) arr[o + c] = a[GET[c]](i) / den;
        } else {
          for (let c = 0; c < sz; c++) arr[o + c] = a[GET[c]](i);
        }
      }
      off += n;
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, sz, den ? false : a0.normalized));
  }
  if (indexed) {
    const ix = total > 65535 ? new Uint32Array(totalIx) : new Uint16Array(totalIx);
    let o = 0,
      base = 0;
    for (let k = 0; k < list.length; k++) {
      const g = list[k].geo;
      const I = g.index;
      const n = I.count;
      const flip = flips[k];
      for (let i = 0; i < n; i++) {
        const j = flip ? (i % 3 === 1 ? i + 1 : i % 3 === 2 ? i - 1 : i) : i;
        ix[o + j] = base + I.getX(i);
      }
      o += n;
      base += g.attributes.position.count;
    }
    out.setIndex(new THREE.BufferAttribute(ix, 1));
  }
  if (list[0].bi !== undefined) {
    // 骨頭編號（Uint16）與權重（Uint8 正規化，第一個分量 1）
    const si = new Uint16Array(total * 4),
      sw = new Uint8Array(total * 4);
    let off = 0;
    for (let k = 0; k < list.length; k++) {
      const n = list[k].geo.attributes.position.count;
      const b = list[k].bi;
      for (let i = 0; i < n; i++) {
        si[(off + i) * 4] = b;
        sw[(off + i) * 4] = 255;
      }
      off += n;
    }
    out.setAttribute('skinIndex', new THREE.BufferAttribute(si, 4));
    out.setAttribute('skinWeight', new THREE.BufferAttribute(sw, 4, true));
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function mergeable(o, root, moving, names) {
  if (!o.isMesh || o.isSkinnedMesh || o.isInstancedMesh || moving.has(o)) return false;
  // names＝名稱不重要：GLTFLoader 在 userData 留的原本名稱（userData.name）也不算
  const ud = Object.keys(o.userData);
  if (
    (o.name && !names) ||
    (ud.length && !(names && ud.length === 1 && ud[0] === 'name')) ||
    o.children.length
  )
    return false;
  const m = o.material;
  // 半透明的只合併不寫深度的（貼花、加色的光）：彼此不重疊，不受排序影響
  // 描邊外殼的材質由渲染風格整個開關（style/pipeline.js 的 hull、hullOff），關著時照樣合併
  if (!m || Array.isArray(m) || (m.transparent && m.depthWrite) || (!m.visible && !isOutline(m)))
    return false;
  const g = o.geometry;
  if (!g || !g.isBufferGeometry || !g.attributes.position || g.groups.length) return false;
  if (g.drawRange.start !== 0 || g.drawRange.count !== Infinity) return false;
  if (g.morphAttributes && Object.keys(g.morphAttributes).length) return false;
  // 自己與到錨點之間的群組都要顯示
  for (let p = o; p && p !== root && !moving.has(p); p = p.parent) if (p.visible === false) return false;
  return true;
}

// 可以蒙皮（skinning）的材質：標準／基本材質與描邊外殼。three.js r128 的同一個材質不會依物件是不是
// SkinnedMesh 換著色程式，所以蒙皮網格一律用材質的複本（描邊外殼用 geometry.js 的 OUTLINE_SKIN），
// 原本的材質留給沒有合併的網格。複本每格從原本的材質同步會變的值（閃光、受傷變色、預警發光、透明度…），
// 所以動作與行為端照舊只改原本的材質；直接改複本的（迷彩等 traverse 整台模型的效果）也保留，
// 因為只有原本的材質改變時才覆寫。
const skinOK = (m) =>
  m === OUTLINE_MAT ||
  m.isMeshStandardMaterial ||
  m.isMeshBasicMaterial ||
  m.isMeshLambertMaterial ||
  m.isMeshPhongMaterial;
const SYNC_N = [
  'emissiveIntensity',
  'opacity',
  'transparent',
  'visible',
  'depthWrite',
  'roughness',
  'metalness',
];
const SYNC_C = ['color', 'emissive'];
function skinMat(orig) {
  if (orig === OUTLINE_MAT) return { mat: OUTLINE_SKIN, sync: null };
  const c = orig.clone();
  c.skinning = true;
  const last = { v: orig.version };
  for (const k of SYNC_N) last[k] = orig[k];
  for (const k of SYNC_C) if (orig[k]) last[k] = orig[k].clone();
  const sync = () => {
    for (const k of SYNC_N) if (orig[k] !== last[k]) c[k] = last[k] = orig[k];
    for (const k of SYNC_C) if (last[k] && !orig[k].equals(last[k])) c[k].copy(last[k].copy(orig[k]));
    if (orig.version !== last.v) {
      last.v = orig.version;
      c.needsUpdate = true;
    }
  };
  return { mat: c, sync };
}
// 每格只算一次骨架（同一台模型的蒙皮網格共用）：骨頭（錨點）本身或上層不顯示時把矩陣歸零（頂點縮到一點＝
// 隱藏），並同步材質複本（three.js 在投影物件時呼叫，不受材質的 visible 影響）。
// 骨頭被拆離模型、又不在場景裡（沒有上層）時也當成隱藏，不會停在原地。
// 一根骨頭看不看得到（慢的版本：一路往上走到根）
function boneVisSlow(root, b) {
  let p = b;
  // 和 three.js 一樣只認 === false（有些動作把 visible 設成 0 之類的假值，畫面上照樣顯示）
  for (; p && p !== root; p = p.parent) if (p.visible === false) return false;
  if (!p) {
    // 走到最上層還沒遇到根：拆離了模型。在場景裡的照常跟著它（例如被丟到場上的零件）
    let top = b;
    while (top.parent) top = top.parent;
    if (!top.isScene) return false;
  }
  return true;
}
// 骨頭的可見度由上往下算：建立時記下每根骨頭到上一根骨頭（或根）之間的節點，每格只看這段＋上一根骨頭的結果
// （原本每根骨頭都走到根，骨頭多時是 O(骨頭數×深度)）；中間的節點被拆離、換了上層時改走慢的版本
export function makeSkeleton(root, bones, syncs) {
  const sk = new THREE.Skeleton(bones);
  const n = bones.length;
  const idx = new Map();
  bones.forEach((b, i) => idx.set(b, i));
  const chain = [],
    stop = [],
    pb = new Int32Array(n),
    depth = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    const c = [];
    let p = bones[i];
    if (p !== root) {
      c.push(p);
      for (p = p.parent; p && p !== root && !idx.has(p); p = p.parent) c.push(p);
    }
    chain.push(c);
    stop.push(p || null);
    pb[i] = p && p !== root && idx.has(p) ? idx.get(p) : -1;
  }
  for (let i = 0; i < n; i++) {
    let d = 0;
    for (let j = pb[i]; j >= 0 && d <= n; j = pb[j]) d++;
    depth[i] = d;
  }
  const order = [...Array(n).keys()].sort((x, y) => depth[x] - depth[y]);
  const vis = new Uint8Array(n);
  const upd = sk.update;
  sk.update = function () {
    upd.call(this);
    const a = this.boneMatrices;
    for (const i of order) {
      const b = bones[i],
        c = chain[i];
      let v = 1;
      if (b !== root) {
        // 這一段的節點都還接著（每個節點的上層是建立時的那個）
        let ok = !!stop[i];
        for (let k = 0; ok && k < c.length; k++) if (c[k].parent !== (c[k + 1] || stop[i])) ok = false;
        if (!ok) v = boneVisSlow(root, b) ? 1 : 0;
        else {
          v = pb[i] < 0 ? 1 : vis[pb[i]];
          for (let k = 0; v && k < c.length; k++) if (c[k].visible === false) v = 0;
        }
      }
      vis[i] = v;
      if (!v) a.fill(0, i * 16, i * 16 + 16);
    }
    for (const f of syncs) f();
  };
  return sk;
}

// 合併 root 底下的網格。moving＝會動的節點（錨點）：
// - 同一個錨點底下、同材質的網格合併成一個一般網格，掛在錨點上（跟著錨點動）；
// - 同材質但分在不同錨點的，合併成一個 SkinnedMesh（每個錨點一根骨頭，頂點權重 1），整台模型共用一副骨架，
//   所以每種材質只剩一個網格，動作照舊由錨點的變換決定。
// detach＝之後會從模型拆下的節點（rig.dmg 的 plates／chunks）：牽涉到它們的合併記下來，拆下之前
// restore() 還原成原本的網格；detach 為 true 時記下全部的合併（整台還原）。
// opts.names：有名稱的網格也合併（機甲與載具：GLB 的網格都有名稱，遊戲端不靠名稱找網格）。
// opts.only：只合併這些網格（Set；再合併時只動建模時就有的網格，之後掛上去的特效、盾牌等不動）。
// opts.matKey：材質的分組鍵（預設 uuid；地形裝飾用外觀的簽名，外觀相同的不同材質物件合併成一個、用第一個的材質）。
// opts.skinCache：材質複本的快取（Map），再合併時沿用同一個複本（迷彩、適應裝甲記下的材質照樣有效）。
// opts.cell：三角形超過 opts.cellTris（預設 5 萬）的合併再依世界座標的 XZ 方格（邊長 cell）分開（地圖的小物件：
// 合併成橫跨整張地圖的網格時視錐剔除永遠剔不掉、陰影也要整張畫；小的照舊一個，不增加繪製次數；
// docs/perf-threejs-upgrade.md 第 7 期）。
// 回傳 restore（沒有記下的合併時為 null）。
export function mergeStatic(root, moving, detach = new Set(), opts = {}) {
  const all = detach === true;
  const names = !!opts.names;
  root.updateMatrixWorld(true);
  const anchorOf = (o) => {
    let p = o.parent;
    while (p && p !== root && !moving.has(p)) p = p.parent;
    return p || root;
  };
  // 材質（與屬性、陰影…）→ 錨點 → 網格
  const buckets = new Map();
  root.traverse((o) => {
    if (!mergeable(o, root, moving, names) || (opts.only && !opts.only.has(o))) return;
    const a = anchorOf(o);
    const key = [
      opts.matKey ? opts.matKey(o.material) : o.material.uuid,
      attrSig(o.geometry),
      +o.castShadow,
      +o.receiveShadow,
      +o.frustumCulled,
      o.renderOrder,
      o.layers.mask,
    ].join('|');
    let byA = buckets.get(key);
    if (!byA) buckets.set(key, (byA = new Map()));
    let l = byA.get(a);
    if (!l) byA.set(a, (l = []));
    l.push(o);
  });
  if (opts.cell) {
    const lim = opts.cellTris || 50000;
    const triN = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;
    for (const [key, byA] of [...buckets]) {
      let n = 0;
      for (const l of byA.values()) for (const o of l) n += triN(o.geometry);
      if (n <= lim) continue;
      buckets.delete(key);
      for (const [a, l] of byA)
        for (const o of l) {
          const e = o.matrixWorld.elements;
          const k2 = key + '|' + Math.floor(e[12] / opts.cell) + ',' + Math.floor(e[14] / opts.cell);
          let b2 = buckets.get(k2);
          if (!b2) buckets.set(k2, (b2 = new Map()));
          let l2 = b2.get(a);
          if (!l2) b2.set(a, (l2 = []));
          l2.push(o);
        }
    }
  }
  const undo = [];
  const made = [];
  const bones = [];
  const boneIdx = new Map();
  const skinned = [];
  const skinMats = new Map();
  const cache = opts.skinCache || new Map(); // 原本的材質 → 蒙皮用的複本（同一台再合併時沿用）
  const make = (geo, o0, skin) => {
    const mesh = skin ? new THREE.SkinnedMesh(geo, o0.material) : new THREE.Mesh(geo, o0.material);
    mesh.castShadow = o0.castShadow;
    mesh.receiveShadow = o0.receiveShadow;
    mesh.frustumCulled = o0.frustumCulled;
    mesh.renderOrder = o0.renderOrder;
    mesh.layers.mask = o0.layers.mask;
    return mesh;
  };
  for (const byA of buckets.values()) {
    const list0 = [...byA.values()].flat();
    if (list0.length < 2) continue;
    const skin = byA.size > 1 && skinOK(list0[0].material);
    const groups = skin ? [[root, list0]] : [...byA.entries()];
    for (const [a, list] of groups) {
      if (list.length < 2) continue;
      let det = all;
      const items = list.map((o) => {
        const mm = o.matrix.clone();
        if (!all && detach.has(o)) det = true;
        const an = anchorOf(o);
        for (let p = o.parent; p && p !== a; p = p.parent) {
          mm.premultiply(p.matrix);
          if (!all && detach.has(p)) det = true;
        }
        let bi;
        if (skin) {
          bi = boneIdx.get(an);
          if (bi === undefined) {
            bi = bones.length;
            boneIdx.set(an, bi);
            bones.push(an);
          }
        }
        return { geo: o.geometry, mm, bi };
      });
      const mesh = make(mergeList(items), list[0], skin);
      made.push(mesh);
      const src = list.map((o) => [o, o.parent]);
      for (const o of list) o.parent.remove(o);
      a.add(mesh);
      if (skin) {
        const o0 = mesh.material;
        let sm = cache.get(o0);
        if (!sm) cache.set(o0, (sm = skinMat(o0)));
        skinMats.set(o0, sm);
        mesh.material = sm.mat;
        tagStyle(mesh, styleCat(o0)); // 渲染風格的材質分類（機體＝1）跟著原本的材質
        // 動作會讓零件離開建模時的外框：放大包圍球，避免在畫面邊緣被提早剔除
        mesh.geometry.boundingSphere.radius *= 1.5;
        skinned.push(mesh);
      }
      if (det) undo.push({ a, mesh, src });
    }
  }
  // 陰影的代理：只有遊戲實體與地圖專屬敵人（opts.shadowProxy）；地圖物件的地形裝飾另外處理
  root.updateMatrixWorld(true);
  const sp = opts.shadowProxy && !SP_OFF ? shadowProxy(root, made, bones, boneIdx, opts.only) : null;
  const syncs = [...skinMats.values()].map((x) => x.sync).filter(Boolean);
  const sm =
    opts.slotMerge && !SLOT_OFF ? slotMerge(root, made, bones, boneIdx, opts.only, syncs, !!sp) : null;
  if (skinned.length || sp || sm) {
    const sk = makeSkeleton(root, bones, syncs);
    // root 此時沒有上層（或在場景裡也只取 root 的世界矩陣）：之後整台移動、縮放都不影響（bindMode 'attached'）
    for (const m of skinned) {
      m.updateMatrixWorld(true);
      m.bind(sk, m.matrixWorld);
    }
    if (sp) {
      sp.proxy.updateMatrixWorld(true);
      sp.proxy.bind(sk, sp.proxy.matrixWorld);
    }
    if (sm) {
      sm.mesh.updateMatrixWorld(true);
      sm.mesh.bind(sk, sm.mesh.matrixWorld);
    }
  }
  if (!undo.length) return null;
  return () => {
    if (sm) sm.undo();
    if (sp && sp.proxy.parent) {
      // 還原時拿掉代理，留下來的合併網格自己投影
      sp.proxy.parent.remove(sp.proxy);
      sp.proxy.geometry.dispose();
      for (const m of sp.src) m.castShadow = true;
    }
    for (const u of undo.splice(0)) {
      u.a.remove(u.mesh);
      u.mesh.geometry.dispose();
      for (const [o, p] of u.src) p.add(o);
    }
  };
}

// 遊戲實體（MechEntity）的模型：機甲（buildMech）、載具／直升機／無人機（vehicle-models.js）、Boss 與附屬部位
// （boss-models.js）。錨點＝rig 參照到的節點（關節群組、連接點、區塊的根、武器、噴口、mounts、extra…）。
// 已經合併過的（地圖專屬敵人的 foeMerged）略過。之後要把零件從模型拆下（丟出武器、擊破時支離破碎）時，
// 先呼叫 rig.unmerge() 還原成原本的網格；rig.remerge() 再合併一次（拆下的零件已不在模型裡）。
// 合併前的原本網格（rig.group → 網格陣列）：擊破時 unmerge 拿回來的就是它們，著色器預熱也要涵蓋（render/shader-warm.js）
export const RIG_SRC = new WeakMap();
export function mergeRig(rig, opts = {}) {
  const root = rig && rig.group;
  if (!root || rig.merged || OFF) return rig;
  const skinCache = new Map();
  // 建模時就有的網格：再合併（remerge）時只合併這些，之後由行為端掛上去的網格（盾牌、特效…）照舊獨立
  const only = new Set();
  root.traverse((o) => {
    if (o.isMesh) only.add(o);
  });
  shareDecals(root, rigMats(rig));
  RIG_SRC.set(root, [...only]);
  const build = () => {
    const moving = rigRefs(rig, rig.dmg);
    moving.delete(root);
    return mergeStatic(root, moving, true, {
      names: opts.names !== false,
      skinCache,
      only,
      shadowProxy: true,
      slotMerge: true,
    });
  };
  let restore = build();
  rig.merged = true;
  rig.unmerge = () => {
    if (restore) restore();
    restore = null;
  };
  rig.remerge = () => {
    if (!restore) restore = build();
  };
  return rig;
}

// 網格數（量測與測試用）
export function meshCount(root) {
  let n = 0;
  root.traverse((o) => {
    if (o.isMesh) n++;
  });
  return n;
}
