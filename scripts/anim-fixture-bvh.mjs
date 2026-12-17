/* global console */
// 動作工坊的 BVH 測試檔（docs/motion-workshop-design.md 第 11 節的 11b）：從 Quaternius 的 CC0 動作庫
// （src/assets/people/anims/ual.glb）取走路的動作，寫成 BVH（每個關節：位置＋Z X Y 旋轉，公分）
// → scripts/fixtures/anim-walk.bvh。Blender 的 BVH 匯出器處理不好這套骨架（骨架物件 ×100、Root 骨頭再縮回去），所以自己寫。
// 用法：node scripts/anim-fixture-bvh.mjs
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const buf = fs.readFileSync(path.join(ROOT, 'src/assets/people/anims/ual.glb'));
const gltf = await new Promise((res, rej) =>
  new GLTFLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), '', res, rej),
);
const clip = gltf.animations.find((a) => /walk/i.test(a.name)) || gltf.animations[0];
const scene = gltf.scene;
scene.updateMatrixWorld(true);
// 根＝Root 骨頭（這套骨架的腿和 Hips 並列、腳掌直接掛在 Root 底下：IK 式的骨架，整棵樹都要寫）
const hips = scene.getObjectByName('Root');
const CM = 100; // 公尺 → 公分
const HZ = 30;
const ws = (o) => o.getWorldScale(new THREE.Vector3()).x;
// 階層（手指等也照寫；沒有子節點的加 End Site）
const joints = [];
let txt = 'HIERARCHY\n';
function write(o, depth) {
  const pad = '\t'.repeat(depth);
  const off =
    o === hips
      ? [0, 0, 0]
      : o.position
          .clone()
          .multiplyScalar(ws(o.parent) * CM)
          .toArray();
  txt += `${pad}${o === hips ? 'ROOT' : 'JOINT'} ${o.name}\n${pad}{\n`;
  txt += `${pad}\tOFFSET ${off.map((x) => x.toFixed(6)).join(' ')}\n`;
  txt += `${pad}\tCHANNELS ` + '6 Xposition Yposition Zposition Zrotation Xrotation Yrotation' + '\n';
  joints.push(o);
  const kids = o.children.filter((c) => !c.isMesh);
  if (kids.length) for (const c of kids) write(c, depth + 1);
  else txt += `${pad}\tEnd Site\n${pad}\t{\n${pad}\t\tOFFSET 0.000000 2.000000 0.000000\n${pad}\t}\n`;
  txt += `${pad}}\n`;
}
write(hips, 0);
const mixer = new THREE.AnimationMixer(scene);
mixer.clipAction(clip).play();
const n = Math.round(clip.duration * HZ) + 1;
txt += `MOTION\nFrames: ${n}\nFrame Time: ${(1 / HZ).toFixed(6)}\n`;
const deg = (r) => ((r * 180) / Math.PI).toFixed(4);
for (let i = 0; i < n; i++) {
  mixer.setTime(Math.min(clip.duration, i / HZ));
  scene.updateMatrixWorld(true);
  const row = [];
  for (const o of joints) {
    // 每個關節都寫位置（這套骨架的腳掌、骨盆是用位置動畫的）
    let q = o.quaternion;
    let p;
    if (o === hips) {
      p = o.getWorldPosition(new THREE.Vector3()).multiplyScalar(CM);
      q = o.getWorldQuaternion(new THREE.Quaternion());
    } else p = o.position.clone().multiplyScalar(ws(o.parent) * CM);
    row.push(p.x.toFixed(4), p.y.toFixed(4), p.z.toFixed(4));
    const e = new THREE.Euler().setFromQuaternion(q, 'ZXY');
    row.push(deg(e.z), deg(e.x), deg(e.y));
  }
  txt += row.join(' ') + '\n';
}
const out = path.join(ROOT, 'scripts/fixtures/anim-walk.bvh');
fs.writeFileSync(out, txt);
console.log(`${clip.name}：${joints.length} 個關節、${n} 格 → ${path.relative(ROOT, out)}`);
