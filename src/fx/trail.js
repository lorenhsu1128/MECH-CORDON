// ============================================================
//  帶狀軌跡（機甲動作改版第四期，docs/mech-animation.md）：近戰武器刀尖的刀光、滑行／QB 時地面的推進氣流帶。
//  呼叫端每格以 push(key, a, b, o) 加一對點（帶子的兩個邊），每個點存活 o.life 秒、越舊越透明；
//  同一個 key 是同一條帶子，一段時間沒有新的點就移除。只有外觀，房主與客機各自算、不轉送。
//  o.ground：地面的帶子（滑行的氣流與痕跡，entities/mech-trails.js）改用 GVS／GFS：橫向的柔和邊緣、
//  沿著帶子的條紋（以世界距離算，痕跡不會跟著滑動；flow＝條紋往後流動的速度）、越舊越窄（shrink）。
// ============================================================
import { isOutline } from '../render/geometry.js';

// 批次（docs/perf-full-plan.md 的減少繪製次數第 3 期）：以前每條帶子一個網格與材質（戰鬥中二十幾次繪製），
// 現在依種類（地面／一般 × 加色／一般混合）各一個網格，顏色、透明度、地面的條紋參數改成每個頂點的屬性
const VS = `
attribute float alpha;
attribute vec3 rcol;
varying float vA;
varying vec3 vCol;
void main() {
  vA = alpha;
  vCol = rcol;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const FS = `
varying float vA;
varying vec3 vCol;
void main() {
  gl_FragColor = vec4(vCol, vA);
}`;

// 地面的帶子：cu.x＝橫向（0～1）、cu.y＝沿著帶子的世界距離（÷機體倍率）；
// gp＝(soft, streak, freq, flow)、gq＝(core, along)
const GVS = `
attribute float alpha;
attribute vec3 rcol;
attribute vec2 cu;
attribute vec4 gp;
attribute vec2 gq;
varying float vA;
varying vec3 vCol;
varying vec2 vC;
varying vec4 vP;
varying vec2 vQ;
void main() {
  vA = alpha;
  vCol = rcol;
  vC = cu;
  vP = gp;
  vQ = gq;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const GFS = `
uniform float time;
varying float vA;
varying vec3 vCol;
varying vec2 vC;
varying vec4 vP;
varying vec2 vQ;
float h1(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h1(i), h1(i + vec2(1.0, 0.0)), f.x), mix(h1(i + vec2(0.0, 1.0)), h1(i + vec2(1.0, 1.0)), f.x), f.y);
}
void main() {
  float soft = vP.x, streak = vP.y, freq = vP.z, flow = vP.w, core = vQ.x, along = vQ.y;
  float e = 1.0 - abs(vC.x * 2.0 - 1.0);
  float a = smoothstep(0.0, soft, e);
  if (along < 0.0) {
    // 履帶的車痕（along＜0）：沿著帶子等距的橫條（履帶齒，每公尺 -along 條）＋一點雜訊
    float b = fract(vC.y * -along);
    float bar = smoothstep(0.0, 0.08, b) * (1.0 - smoothstep(0.5, 0.58, b));
    float n = vn(vec2(vC.x * freq, vC.y * 1.3));
    a *= mix(1.0, (0.3 + 0.7 * bar) * (0.7 + 0.3 * n), streak);
  } else {
    // 條紋：橫向分成幾條，沿著帶子慢慢變化（拉長的雜訊＝速度線）
    float y = vC.y * along - time * flow;
    float n = vn(vec2(vC.x * freq, y)) * 0.65 + vn(vec2(vC.x * freq * 2.3 + 7.0, y * 1.7)) * 0.35;
    a *= mix(1.0, smoothstep(0.28, 0.72, n), streak);
  }
  // 中線比較亮（氣流的核心）
  vec3 c = vCol + vec3(core) * smoothstep(0.55, 1.0, e);
  gl_FragColor = vec4(c, vA * a);
}`;

// 一條帶子：只有資料（點、參數），畫在所屬種類的批次網格裡
class Ribbon {
  constructor(max, o) {
    this.max = max;
    this.pts = []; // { a, b, t, d }（t＝已經存在的秒數、d＝沿著帶子的距離）
    this.ground = !!o.ground;
    this.cu = this.ground; // 舊的欄位名稱：地面的帶子
    this.kind = (this.ground ? 'g' : 'n') + (o.additive ? 'a' : 'b');
    this.color = new THREE.Color(o.color);
    this.opacity = o.opacity;
    this.idle = 0;
    this.o = o;
  }
}

// 一種的批次網格：容量不夠時換更大的幾何
class Batch {
  constructor(scene, kind) {
    this.scene = scene;
    this.ground = kind[0] === 'g';
    const add = kind[1] === 'a';
    this.time = { value: 0 };
    this.mat = new THREE.ShaderMaterial({
      vertexShader: this.ground ? GVS : VS,
      fragmentShader: this.ground ? GFS : FS,
      uniforms: this.ground ? { time: this.time } : {},
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = this.ground ? (add ? 3 : 2) : add ? 6 : 4;
    this.mesh.userData.noFade = true;
    this.mesh.userData.helper = true;
    this.cap = 0;
    this.grow(256);
    scene.add(this.mesh);
  }
  // v＝頂點數
  grow(v) {
    let cap = this.cap || 256;
    while (cap < v) cap *= 2;
    if (cap === this.cap) return;
    this.cap = cap;
    const g = new THREE.BufferGeometry();
    const at = (name, n, arr) => {
      g.setAttribute(name, new THREE.BufferAttribute(arr, n).setUsage(THREE.DynamicDrawUsage));
      return arr;
    };
    this.pos = at('position', 3, new Float32Array(cap * 3));
    this.alp = at('alpha', 1, new Float32Array(cap));
    this.col = at('rcol', 3, new Float32Array(cap * 3));
    if (this.ground) {
      this.cu = at('cu', 2, new Float32Array(cap * 2));
      this.gp = at('gp', 4, new Float32Array(cap * 4));
      this.gq = at('gq', 2, new Float32Array(cap * 2));
    }
    this.idx = new Uint32Array((cap / 2) * 6);
    g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    const old = this.mesh.geometry;
    this.mesh.geometry = g;
    old.dispose();
  }
}

export class RibbonFx {
  constructor(scene) {
    this.scene = scene;
    this.map = new Map();
    this.batches = new Map();
    this.time = 0;
  }
  // a、b：世界座標（會複製）；o：{ color, opacity, life（秒）, max（點數）, additive,
  //   ground（地面的帶子：{ soft, streak, freq 橫向條數, along 沿著帶子的變化, flow, core, k 機體倍率 }）, shrink（越舊越窄的比例）,
  //   minD（和前一個點的距離小於它時只移動最新的點，點數不會因為慢速而用完） }
  push(key, a, b, o) {
    let r = this.map.get(key);
    if (!r) {
      r = new Ribbon(o.max || 16, o);
      this.map.set(key, r);
    }
    r.o.life = o.life;
    r.color.set(o.color);
    r.opacity = o.opacity;
    r.idle = 0;
    r.o.shrink = o.shrink || 0;
    const P = r.pts;
    if (o.minD && P.length >= 2) {
      // 最新的點跟著腳走；離前一個固定的點夠遠才固定下來
      const q = P[P.length - 2],
        L = P[P.length - 1];
      const d = Math.hypot((a.x + b.x - q.a.x - q.b.x) / 2, (a.z + b.z - q.a.z - q.b.z) / 2);
      if (d < o.minD) {
        L.a.copy(a);
        L.b.copy(b);
        L.t = 0;
        L.d = q.d + d / ((o.ground && o.ground.k) || 1);
        return;
      }
    }
    let d = 0;
    if (r.ground && P.length) {
      const q = P[P.length - 1];
      d =
        q.d +
        Math.hypot((a.x + b.x - q.a.x - q.b.x) / 2, (a.z + b.z - q.a.z - q.b.z) / 2) /
          ((o.ground && o.ground.k) || 1);
    }
    P.push({ a: a.clone(), b: b.clone(), t: 0, d });
    if (P.length > r.max) P.shift();
  }
  // 中斷這條帶子（下一個點從新的一段開始）：例如刀光的一招結束、離地
  cut(key) {
    const r = this.map.get(key);
    if (r) r.pts.length = 0;
  }
  batch(kind) {
    let B = this.batches.get(kind);
    if (!B) this.batches.set(kind, (B = new Batch(this.scene, kind)));
    return B;
  }
  update(dt) {
    this.time += dt;
    // 這一格每種要幾個頂點
    const need = new Map();
    for (const [key, r] of this.map) {
      r.idle += dt;
      const life = r.o.life;
      for (const p of r.pts) p.t += dt;
      while (r.pts.length && r.pts[0].t >= life) r.pts.shift();
      if (!r.pts.length && r.idle > 1) {
        this.map.delete(key);
        continue;
      }
      if (r.pts.length >= 2) need.set(r.kind, (need.get(r.kind) || 0) + r.pts.length * 2);
    }
    for (const [kind, B] of this.batches) if (!need.has(kind)) B.mesh.geometry.setDrawRange(0, 0);
    if (!need.size) return;
    const fill = new Map(); // 種類 → { v 頂點, i 索引 }
    for (const [kind, n] of need) {
      const B = this.batch(kind);
      B.grow(n);
      B.time.value = this.time;
      fill.set(kind, { B, v: 0, i: 0 });
    }
    for (const r of this.map.values()) {
      const P = r.pts;
      if (P.length < 2) continue;
      const F = fill.get(r.kind),
        B = F.B;
      const life = r.o.life;
      const edge = r.o.edge !== undefined ? r.o.edge : 1;
      const c = r.color,
        op = r.opacity;
      const G = r.o.ground;
      const v0 = F.v;
      for (let i = 0; i < P.length; i++) {
        const p = P[i],
          v = F.v,
          j = v * 3,
          // 越舊越透明；最新的一點也稍微淡一點，帶子的頭比較尖
          f = (1 - p.t / life) * (i === P.length - 1 ? 0.6 : 1) * op;
        // 越舊越窄（往中線收）
        const sh = r.o.shrink ? (r.o.shrink * p.t) / life / 2 : 0;
        B.pos[j] = p.a.x + (p.b.x - p.a.x) * sh;
        B.pos[j + 1] = p.a.y + (p.b.y - p.a.y) * sh;
        B.pos[j + 2] = p.a.z + (p.b.z - p.a.z) * sh;
        B.pos[j + 3] = p.b.x + (p.a.x - p.b.x) * sh;
        B.pos[j + 4] = p.b.y + (p.a.y - p.b.y) * sh;
        B.pos[j + 5] = p.b.z + (p.a.z - p.b.z) * sh;
        for (let k = 0; k < 2; k++) {
          B.col[j + k * 3] = c.r;
          B.col[j + k * 3 + 1] = c.g;
          B.col[j + k * 3 + 2] = c.b;
        }
        B.alp[v] = f;
        B.alp[v + 1] = f * edge;
        if (B.ground) {
          const q = v * 2;
          B.cu[q] = 0;
          B.cu[q + 1] = p.d;
          B.cu[q + 2] = 1;
          B.cu[q + 3] = p.d;
          for (let k = 0; k < 2; k++) {
            const s = (v + k) * 4;
            B.gp[s] = G.soft != null ? G.soft : 0.6;
            B.gp[s + 1] = G.streak != null ? G.streak : 0.6;
            B.gp[s + 2] = G.freq || 6;
            B.gp[s + 3] = G.flow || 0;
            B.gq[(v + k) * 2] = G.core || 0;
            B.gq[(v + k) * 2 + 1] = G.along || 0.7;
          }
        }
        F.v += 2;
      }
      // 這條帶子相鄰兩對點之間的四邊形
      for (let i = 0; i < P.length - 1; i++) {
        const a = v0 + i * 2;
        B.idx[F.i++] = a;
        B.idx[F.i++] = a + 1;
        B.idx[F.i++] = a + 2;
        B.idx[F.i++] = a + 1;
        B.idx[F.i++] = a + 3;
        B.idx[F.i++] = a + 2;
      }
    }
    for (const { B, v, i } of fill.values()) {
      const g = B.mesh.geometry;
      for (const name of B.ground
        ? ['position', 'alpha', 'rcol', 'cu', 'gp', 'gq']
        : ['position', 'alpha', 'rcol']) {
        const at = g.attributes[name];
        at.clearUpdateRanges();
        at.addUpdateRange(0, v * at.itemSize);
        at.needsUpdate = true;
      }
      g.index.clearUpdateRanges();
      g.index.addUpdateRange(0, i);
      g.index.needsUpdate = true;
      g.setDrawRange(0, i);
    }
  }
  clear() {
    this.map.clear();
    for (const B of this.batches.values()) {
      this.scene.remove(B.mesh);
      B.mesh.geometry.dispose();
      B.mat.dispose();
    }
    this.batches.clear();
  }
}

// 近戰武器的刀尖與刀根（武器持握層的區域座標）：在合併網格之前量（MechEntity.mergeModel）。
// 刀身沿著持握層的 Z 軸（−Z 是刀尖），取外框在 Z 上離握點最遠的那一端
export function measureBlades(rig) {
  if (!rig || rig.vehicle || !rig.arms) return;
  rig.group.updateMatrixWorld(true);
  const inv = new THREE.Matrix4(),
    m = new THREE.Matrix4(),
    box = new THREE.Box3(),
    bb = new THREE.Box3();
  for (const k of ['l', 'r']) {
    const a = rig.arms[k];
    if (!a || !a.weapon) continue;
    const ref = a.aim || a.weapon;
    inv.copy(ref.matrixWorld).invert();
    box.makeEmpty();
    ref.traverse((o) => {
      if (!o.isMesh || !o.geometry || o.userData.helper || isOutline(o.material) || !o.visible) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      m.multiplyMatrices(inv, o.matrixWorld);
      bb.copy(o.geometry.boundingBox).applyMatrix4(m);
      box.union(bb);
    });
    if (box.isEmpty()) continue;
    const z = Math.abs(box.min.z) >= Math.abs(box.max.z) ? box.min.z : box.max.z;
    const cx = (box.min.x + box.max.x) / 2,
      cy = (box.min.y + box.max.y) / 2;
    a.bladeRef = ref;
    a.bladeTip = new THREE.Vector3(cx, cy, z);
    a.bladeBase = new THREE.Vector3(cx, cy, z * 0.45);
  }
}
