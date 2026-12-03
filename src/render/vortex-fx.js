// 沙塵旋風的外觀（2026-12-03，docs/vfx-design.md 的「旋風產生機的旋風」）：專用的著色器，不用煙粒子——
// 煙粒子在色階風格（uCel）下透明度變成貼圖的門檻，大顆、半透明的沙塵會整顆被切掉。
// 三層上寬下窄的漏斗（旋轉體），表面是沿著螺旋往上流的沙塵紋路（圓周上連續的 3D 雜訊），輪廓邊緣比較濃（有體積感）、
// 上下兩端淡出；加上捲起的碎石與貼地的沙塵環。一般混合、不寫深度。只有外觀（房主與客機各自畫）。
const VS = `
varying vec2 vUv;
varying float vRim;
void main() {
  vUv = uv;
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vRim = 1.0 - abs(dot(n, normalize(-mv.xyz)));
  gl_Position = projectionMatrix * mv;
}`;
const FS = `
uniform float uT;
uniform float uSp;
uniform float uOp;
uniform vec3 uCol;
uniform vec3 uCol2;
varying vec2 vUv;
varying float vRim;
float h3(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
float n3(vec3 p) {
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(mix(h3(i), h3(i + vec3(1, 0, 0)), f.x), mix(h3(i + vec3(0, 1, 0)), h3(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(h3(i + vec3(0, 0, 1)), h3(i + vec3(1, 0, 1)), f.x), mix(h3(i + vec3(0, 1, 1)), h3(i + vec3(1, 1, 1)), f.x), f.y),
    f.z);
}
void main() {
  float h = vUv.y;
  // 圓周上連續（cos、sin）＋沿著螺旋往上流（高度與時間一起轉）
  float a = (vUv.x + h * 2.2 - uT * uSp) * 6.2831853;
  vec3 p = vec3(cos(a) * 2.6, sin(a) * 2.6, h * 2.6 - uT * 0.9);
  float n = n3(p) * 0.6 + n3(p * 2.3 + 7.0) * 0.3 + n3(p * 5.1 + 3.0) * 0.1;
  float band = smoothstep(0.32, 0.68, n);
  float fade = smoothstep(0.0, 0.1, h) * (1.0 - smoothstep(0.72, 1.0, h));
  float rim = 0.5 + 0.5 * pow(vRim, 1.2);
  float al = uOp * (0.32 + 0.68 * band) * rim * fade;
  if (al < 0.01) discard;
  gl_FragColor = vec4(mix(uCol2, uCol, band), al);
}`;

let GEO = null;
// 旋轉體的輪廓：底下細、往上張開（高 10、頂端半徑約 4.6，機甲尺度的倍率另外乘）
function funnelGeo() {
  if (GEO) return GEO;
  const pts = [];
  for (let i = 0; i <= 16; i++) {
    const y = (i / 16) * 10;
    pts.push(new THREE.Vector2(0.55 + Math.pow(y / 10, 1.5) * 4.1, y));
  }
  return (GEO = new THREE.LatheGeometry(pts, 28));
}
function shellMat(op, sp, col, col2) {
  return new THREE.ShaderMaterial({
    uniforms: {
      uT: { value: 0 },
      uSp: { value: sp },
      uOp: { value: op },
      uCol: { value: new THREE.Color(col) },
      uCol2: { value: new THREE.Color(col2) },
    },
    vertexShader: VS,
    fragmentShader: FS,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
}
// 建一個旋風（群組，原點＝地面的中心，高 10）；更新用 vortexTick
export function buildVortex(col = 0xd8b07a) {
  const g = new THREE.Group();
  g.userData.helper = true;
  const shells = [];
  // 外層（淡、慢）、中層、內層（濃、快）
  for (const [k, op, sp] of [
    [1.12, 0.7, 0.35],
    [0.86, 0.85, 0.55],
    [0.6, 1, 0.8],
  ]) {
    const m = new THREE.Mesh(funnelGeo(), shellMat(op, sp, col, 0x6e5434));
    m.scale.set(k, 1, k);
    m.renderOrder = 3;
    m.frustumCulled = false;
    g.add(m);
    shells.push(m);
  }
  // 貼地的沙塵環
  const ring = new THREE.Mesh(
    new THREE.CylinderGeometry(3.2, 4.4, 1.2, 28, 1, true),
    shellMat(0.7, 0.25, col, 0x5e4a30),
  );
  ring.position.y = 0.4;
  ring.renderOrder = 3;
  g.add(ring);
  shells.push(ring);
  // 捲起的碎石
  const rocks = [];
  const rm = new THREE.MeshBasicMaterial({ color: 0x5a4632 });
  for (let i = 0; i < 12; i++) {
    const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.26), rm);
    b.userData.a = Math.random() * 6.28;
    b.userData.h = 0.5 + Math.random() * 8.5;
    b.userData.s = 3 + Math.random() * 3;
    g.add(b);
    rocks.push(b);
  }
  g.userData.vx = { shells, rocks };
  return g;
}
export function vortexTick(g, t, dt) {
  const V = g.userData.vx;
  if (!V) return;
  for (const m of V.shells) m.material.uniforms.uT.value = t;
  V.shells.forEach((m, i) => (m.rotation.y += dt * (2.2 - i * 0.4)));
  for (const b of V.rocks) {
    const a = b.userData.a + t * b.userData.s,
      h = b.userData.h,
      rr = 0.7 + Math.pow(h / 10, 1.5) * 3.6;
    b.position.set(Math.cos(a) * rr, h + Math.sin(t * 2 + a) * 0.3, Math.sin(a) * rr);
    b.rotation.set(a, a * 1.3, 0);
  }
}
