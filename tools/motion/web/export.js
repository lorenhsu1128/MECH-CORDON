// 動作工坊：人形 GLB 的動畫輸出（別的遊戲用）——GLB（模型＋動畫）、BVH、動畫 JSON。
// 都是把片段照格率取樣：每格套姿勢（HumanRig.apply），記下每根骨頭的局部旋轉與骨盆的位置。
// 輸出照模型原本的單位與座標（工坊顯示時的放大、貼地只在 scene 的變換上，骨頭的局部值不受影響）。

import { rootAt, rootToWorld } from './foot.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
const R2D = 180 / Math.PI;

// 片段 → 每格的骨頭局部值
// o.move＝帶位移（生成的根節點路線 o.root，片段的關鍵影格 o.keys 對應每一格，o.k＝人體 → 角色的倍率）
function bake(rig, sk, clip, fps, o = {}) {
  const n = Math.max(2, Math.round(clip.T * fps) + 1);
  const bones = rig.bones;
  const movers = [rig.B.hips, ...rig.anchors]; // 位置會動的骨頭
  const hips = rig.B.hips;
  const times = [],
    quats = bones.map(() => []),
    pos = movers.map(() => []),
    hipPos = [],
    world = []; // 每格每根骨頭的世界旋轉相對靜止的變化（BVH 用）與骨盆的世界位置
  for (let i = 0; i < n; i++) {
    const ph = i / (n - 1);
    rig.rootOff =
      o.move && o.root ? rootToWorld(rig, rootAt(o.root, o.keys || clip.keys, ph), o.k || 1) : null;
    rig.apply(sk.pose(clip, ph));
    times.push(ph * clip.T);
    bones.forEach((b, k) => quats[k].push(b.quaternion.x, b.quaternion.y, b.quaternion.z, b.quaternion.w));
    hipPos.push(hips.position.x, hips.position.y, hips.position.z);
    movers.forEach((b, k) => pos[k].push(b.position.x, b.position.y, b.position.z));
    world.push({
      dq: bones.map((b) => rig.dW(b)),
      hp: hips.getWorldPosition(V()),
    });
  }
  rig.rootOff = null;
  rig.zero();
  return { n, times, bones, quats, hipPos, world, movers, pos };
}

// GLB：角色模型（原本的變換）＋一段動畫
// o.clips＝好幾段（動作串的分段輸出）：每段一個動畫
export async function exportGlb(rig, sk, clip, fps, o = {}) {
  const anims = (o.clips || [clip]).map((c) => {
    const B = bake(rig, sk, c, fps, o.clips ? {} : o);
    const tracks = B.bones.map(
      (b, k) => new THREE.QuaternionKeyframeTrack(`${b.name}.quaternion`, B.times, B.quats[k]),
    );
    B.movers.forEach((b, k) =>
      tracks.push(new THREE.VectorKeyframeTrack(`${b.name}.position`, B.times, B.pos[k])),
    );
    return new THREE.AnimationClip(c.name || 'motion', c.T, tracks);
  });
  // 暫時拿掉工坊顯示用的放大與貼地
  const sc = rig.scene,
    sp = sc.position.clone(),
    ss = sc.scale.clone();
  sc.position.copy(rig.scene0.p);
  sc.scale.copy(rig.scene0.s);
  sc.updateMatrixWorld(true);
  try {
    const exporter = new THREE.GLTFExporter();
    return await new Promise((res, rej) =>
      exporter.parse(sc, res, rej, { binary: true, animations: anims, onlyVisible: false }),
    );
  } finally {
    sc.position.copy(sp);
    sc.scale.copy(ss);
    sc.updateMatrixWorld(true);
  }
}

// BVH：骨盆往上最頂的骨頭為根，偏移＝靜止時的世界位置差（模型原本的單位 → 公分），旋轉＝世界對齊的骨架上的局部旋轉（ZXY）
export async function exportBvh(rig, sk, clip, fps, o = {}) {
  const B = bake(rig, sk, clip, fps, o);
  const k = 100 / rig.showK; // 顯示的單位 → 原本的單位（公尺）→ 公分
  let top = rig.B.hips;
  while (top.parent && top.parent.isBone) top = top.parent;
  const idx = new Map(B.bones.map((b, i) => [b, i]));
  // 靜止時的世界位置
  rig.zero();
  const rp = new Map();
  top.traverse((o) => {
    if (o.isBone || o === top) rp.set(o, o.getWorldPosition(V()));
  });
  // 根的每格世界位置
  const topPos = [];
  for (let i = 0; i < B.n; i++) {
    const ph = i / (B.n - 1);
    rig.rootOff =
      o.move && o.root ? rootToWorld(rig, rootAt(o.root, o.keys || clip.keys, ph), o.k || 1) : null;
    rig.apply(sk.pose(clip, ph));
    topPos.push(top.getWorldPosition(V()));
  }
  rig.rootOff = null;
  rig.zero();
  const f = (x) => (Math.abs(x) < 1e-6 ? 0 : x).toFixed(4);
  const order = []; // 輸出的順序（深度優先）
  let txt = 'HIERARCHY\n';
  const walk = (b, depth, parent) => {
    const pad = '  '.repeat(depth);
    const off = parent ? rp.get(b).clone().sub(rp.get(parent)).multiplyScalar(k) : V();
    txt += `${pad}${parent ? 'JOINT' : 'ROOT'} ${b.name.replace(/\s+/g, '_')}\n${pad}{\n`;
    txt += `${pad}  OFFSET ${f(off.x)} ${f(off.y)} ${f(off.z)}\n`;
    txt += parent
      ? `${pad}  CHANNELS 3 Zrotation Xrotation Yrotation\n`
      : `${pad}  CHANNELS 6 Xposition Yposition Zposition Zrotation Xrotation Yrotation\n`;
    order.push(b);
    const kids = b.children.filter((c) => c.isBone);
    if (kids.length) for (const c of kids) walk(c, depth + 1, b);
    else {
      const d = parent
        ? rp
            .get(b)
            .clone()
            .sub(rp.get(parent))
            .multiplyScalar(k * 0.5)
        : V(0, 5, 0);
      txt += `${pad}  End Site\n${pad}  {\n${pad}    OFFSET ${f(d.x)} ${f(d.y)} ${f(d.z)}\n${pad}  }\n`;
    }
    txt += `${pad}}\n`;
  };
  walk(top, 0, null);
  txt += `MOTION\nFrames: ${B.n}\nFrame Time: ${(1 / fps).toFixed(6)}\n`;
  const e = new THREE.Euler();
  const ground = rig.scene.position.y; // 貼地的位移（顯示用）
  for (let i = 0; i < B.n; i++) {
    const W = B.world[i];
    const vals = [];
    for (const b of order) {
      const qi = idx.has(b) ? W.dq[idx.get(b)] : Q();
      const par = b !== top && idx.has(b.parent) ? W.dq[idx.get(b.parent)] : Q();
      const loc = par.clone().invert().multiply(qi);
      e.setFromQuaternion(loc, 'ZXY');
      if (b === top) vals.push(topPos[i].x * k, (topPos[i].y - ground) * k, topPos[i].z * k);
      vals.push(e.z * R2D, e.x * R2D, e.y * R2D);
    }
    txt += vals.map(f).join(' ') + '\n';
  }
  return txt;
}

// 動畫 JSON：每格每根骨頭的局部旋轉（四元數 x, y, z, w）與骨盆的局部位置，外加工坊的片段（關鍵影格格式）
export async function exportJson(rig, sk, clip, fps, o = {}) {
  const B = bake(rig, sk, clip, fps, o);
  const r5 = (x) => Math.round(x * 1e5) / 1e5;
  return JSON.stringify({
    format: 'mech-cordon-motion/1',
    name: clip.name || '',
    fps,
    frames: B.n,
    duration: clip.T,
    bones: B.bones.map((b) => b.name),
    hips: rig.B.hips.name,
    map: rig.map,
    rotations: B.bones.map((b, k) => B.quats[k].map(r5)),
    hipsPosition: B.hipPos.map(r5),
    rootMotion: !!o.move,
    clip,
  });
}

export function download(data, name) {
  const blob =
    data instanceof ArrayBuffer
      ? new Blob([data], { type: 'model/gltf-binary' })
      : new Blob([data], { type: name.endsWith('.json') ? 'application/json' : 'text/plain' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
