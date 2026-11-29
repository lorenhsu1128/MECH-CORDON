// 蒙皮網格的外接球（2026-11-29 的效能檢查）：three.js 的 SkinnedMesh.computeBoundingSphere 每個頂點都套一次骨頭變換，
// 新的蒙皮網格第一次做畫面外判斷時呼叫（敵人生成、殘影、透視輪廓、受擊的紅色子網格…）；合併過的模型一個有
// 1～3 萬個頂點，低標的電腦一次要 0.1 秒以上、每次生成都頓一下。
// 遊戲自己合併的蒙皮網格（render/mesh-merge.js、foe-merge.js）每個頂點只綁一根骨頭（權重 1），所以第一次看到某個
// 幾何時把頂點依骨頭分組、各算一顆局部的球（快取在幾何上），之後只要把每顆球照它的骨頭變換再合起來，結果和逐頂點
// 的一樣大或稍大（球包球），畫面外判斷不會誤判。有混合權重或 morph 的（過場的 GLB 人物）照 three.js 原本的做法
const BONE_SPH = new WeakMap(); // geometry → [{ b 骨頭, c 中心, r 半徑 }] 或 null（不能用快速的做法）
const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();

function boneSpheres(geo) {
  if (BONE_SPH.has(geo)) return BONE_SPH.get(geo);
  let out = null;
  const pos = geo.getAttribute('position'),
    si = geo.getAttribute('skinIndex'),
    sw = geo.getAttribute('skinWeight');
  if (pos && si && sw && !(geo.morphAttributes && geo.morphAttributes.position)) {
    const n = pos.count;
    const grp = new Map(); // 骨頭 → [minx, miny, minz, maxx, maxy, maxz]
    const bone = new Int32Array(n);
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      let b = -1;
      for (let k = 0; k < 4; k++) {
        const w = sw.getComponent(i, k);
        if (w === 0) continue;
        if (w < 0.999 || b >= 0) ok = false; // 混合權重
        b = si.getComponent(i, k);
      }
      if (b < 0) ok = false;
      bone[i] = b;
      let B = grp.get(b);
      if (!B) grp.set(b, (B = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]));
      const x = pos.getX(i),
        y = pos.getY(i),
        z = pos.getZ(i);
      if (x < B[0]) B[0] = x;
      if (y < B[1]) B[1] = y;
      if (z < B[2]) B[2] = z;
      if (x > B[3]) B[3] = x;
      if (y > B[4]) B[4] = y;
      if (z > B[5]) B[5] = z;
    }
    if (ok) {
      out = [];
      const C = new Map();
      for (const [b, B] of grp)
        C.set(b, new THREE.Vector3((B[0] + B[3]) / 2, (B[1] + B[4]) / 2, (B[2] + B[5]) / 2));
      const R = new Map();
      for (let i = 0; i < n; i++) {
        const c = C.get(bone[i]);
        _v.fromBufferAttribute(pos, i);
        const d = _v.distanceToSquared(c);
        if (d > (R.get(bone[i]) || 0)) R.set(bone[i], d);
      }
      for (const [b, c] of C) out.push({ b, c, r: Math.sqrt(R.get(b) || 0) });
    }
  }
  BONE_SPH.set(geo, out);
  return out;
}

const _s = new THREE.Sphere();
export function installSkinBounds() {
  const P = THREE.SkinnedMesh.prototype;
  if (P.__fastBounds) return;
  P.__fastBounds = true;
  const orig = P.computeBoundingSphere;
  P.computeBoundingSphereSlow = orig; // 逐頂點的原版（比對用）
  P.computeBoundingSphere = function () {
    const L = this.skeleton && boneSpheres(this.geometry);
    if (!L) return orig.call(this);
    if (this.boundingSphere === null) this.boundingSphere = new THREE.Sphere();
    const S = this.boundingSphere,
      sk = this.skeleton;
    S.makeEmpty();
    for (const { b, c, r } of L) {
      const bn = sk.bones[b];
      if (!bn) return orig.call(this);
      // 和 applyBoneTransform 相同：bindMatrixInverse · 骨頭的世界矩陣 · 骨頭的反矩陣 · bindMatrix
      _m.multiplyMatrices(bn.matrixWorld, sk.boneInverses[b])
        .multiply(this.bindMatrix)
        .premultiply(this.bindMatrixInverse);
      _s.center.copy(c).applyMatrix4(_m);
      _s.radius = r * _m.getMaxScaleOnAxis();
      if (S.isEmpty()) S.copy(_s);
      else S.union(_s);
    }
  };
}
