// 第一人稱的駕駛艙（docs/cockpit-hud-design.md）：實體的部分——三片面板、支架、操縱桿與握桿的手。
// 座艙的座標（原點＝眼睛，+X 右、+Y 上、−Z 前）。鏡頭的近平面是 1.5 m，所以零件都放在 1.9 m 以外
// （沒有立體視覺，看起來就是 0.5 m 外的面板）。面板的畫面是畫布貼圖，game/cockpit.js 每秒更新幾次。
import { tagStyle } from './style/shader.js';

const std = (hex, rough = 0.6, metal = 0.35) =>
  new THREE.MeshStandardMaterial({ color: hex, roughness: rough, metalness: metal });
function rbox(w, h, d, r, mat) {
  const g = THREE.RoundedBoxGeometry
    ? new THREE.RoundedBoxGeometry(w, h, d, 2, Math.min(r, w / 2 - 1e-3, h / 2 - 1e-3, d / 2 - 1e-3))
    : new THREE.BoxGeometry(w, h, d);
  return new THREE.Mesh(g, mat);
}
function screen(w, h, px) {
  const cv = document.createElement('canvas');
  cv.width = px;
  cv.height = Math.round((px * h) / w);
  const tex = new THREE.CanvasTexture(cv);
  if (THREE.SRGBColorSpace) tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  const mat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false, fog: false });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat);
  return { cv, ctx: cv.getContext('2d'), tex, mesh };
}
// 一片面板：外框＋畫面＋下緣的紅色燈條；原點在中心、畫面朝 +Z
function panel(M, w, h, px) {
  const g = new THREE.Group();
  g.add(rbox(w, h, 0.1, 0.035, M.bezel));
  const back = rbox(w * 0.82, h * 0.8, 0.12, 0.04, M.frame);
  back.position.z = -0.09;
  g.add(back);
  const s = screen(w - 0.13, h - 0.13, px);
  s.mesh.position.z = 0.052;
  g.add(s.mesh);
  const lip = rbox(w * 0.42, 0.035, 0.03, 0.01, M.frame);
  lip.position.set(0, h / 2 - 0.02, 0.06);
  g.add(lip);
  const bar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.24, 0.022, 0.012), M.red);
  bar.position.set(0, -h / 2 + 0.035, 0.056);
  g.add(bar);
  return { g, s, bar };
}
// 戴手套的手：握住球頭的握把。原點＝握把的中心，手指往 −Z 包過去；side：−1 左手、1 右手
function hand(M, side) {
  const g = new THREE.Group();
  const palm = rbox(0.2, 0.1, 0.22, 0.04, M.glove);
  palm.position.set(0, 0.1, 0.02);
  palm.rotation.x = -0.25;
  g.add(palm);
  for (let i = 0; i < 4; i++) {
    const x = -0.075 + i * 0.05;
    const a = rbox(0.044, 0.05, 0.13, 0.02, M.glove);
    a.position.set(x, 0.085 - i * 0.004, -0.13);
    a.rotation.x = 0.75;
    g.add(a);
    const b = rbox(0.04, 0.046, 0.11, 0.018, M.glove);
    b.position.set(x, 0.0 - i * 0.004, -0.16);
    b.rotation.x = 1.75;
    g.add(b);
    const k = rbox(0.042, 0.03, 0.05, 0.012, M.pad); // 指節的護片
    k.position.set(x, 0.125, -0.085);
    k.rotation.x = 0.3;
    g.add(k);
  }
  const th = rbox(0.05, 0.05, 0.15, 0.02, M.glove);
  th.position.set(-side * 0.12, 0.05, -0.03);
  th.rotation.set(0.5, side * 0.5, 0);
  g.add(th);
  const cuff = rbox(0.21, 0.13, 0.1, 0.04, M.pad);
  cuff.position.set(0, 0.11, 0.17);
  cuff.rotation.x = -0.35;
  g.add(cuff);
  return g;
}
// 操縱桿：底座＋桿＋球頭的握把；pivot＝會傾斜的那一段（握把與手掛在上面）
function stick(M, side) {
  const g = new THREE.Group();
  const base = rbox(0.42, 0.16, 0.5, 0.05, M.frame);
  base.position.y = -0.5;
  g.add(base);
  const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.15, 0.14, 12), M.dark);
  boot.position.y = -0.38;
  g.add(boot);
  const pivot = new THREE.Group();
  pivot.position.y = -0.36;
  g.add(pivot);
  const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.34, 10), M.bezel);
  rod.position.y = 0.17;
  pivot.add(rod);
  const grip = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 12), M.dark);
  grip.scale.set(1, 1.12, 1);
  grip.position.y = 0.36;
  pivot.add(grip);
  const h = hand(M, side);
  h.position.y = 0.36;
  pivot.add(h);
  // 前臂（袖子）：從手腕沿著扶手往後伸到畫面外（離眼睛都在近平面之外，不會被切掉）；不跟著桿子傾斜
  const a0 = new THREE.Vector3(0, 0.13, 0.2),
    a1 = new THREE.Vector3(side * 0.1, 0.24, 2.3);
  const len = a0.distanceTo(a1);
  const arm = new THREE.Mesh(
    THREE.CapsuleGeometry
      ? new THREE.CapsuleGeometry(0.092, len, 4, 12)
      : new THREE.CylinderGeometry(0.092, 0.092, len, 12),
    M.sleeve,
  );
  arm.position.copy(a0).add(a1).multiplyScalar(0.5);
  arm.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), a1.clone().sub(a0).normalize());
  g.add(arm);
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.099, 0.099, 0.05, 12), M.acc);
  band.position.copy(a0).lerp(a1, 0.16);
  band.quaternion.copy(arm.quaternion);
  g.add(band);
  // 扶手
  const rest = rbox(0.46, 0.2, 2.5, 0.06, M.frame);
  rest.position.set(side * 0.06, -0.02, 1.35);
  g.add(rest);
  const pad = rbox(0.36, 0.06, 1.9, 0.025, M.dark);
  pad.position.set(side * 0.06, 0.09, 1.55);
  g.add(pad);
  return { g, pivot };
}

export function buildCockpitRig() {
  const M = {
    frame: std(0x20242b, 0.55, 0.5),
    bezel: std(0x353b46, 0.5, 0.55),
    dark: std(0x14171c, 0.75, 0.2),
    glove: std(0x5b616c, 0.9, 0.05),
    pad: std(0x2c3038, 0.7, 0.2),
    sleeve: std(0x343941, 0.95, 0),
    acc: std(0xcdeb2a, 0.6, 0.1),
    red: new THREE.MeshBasicMaterial({ color: 0xff3b30, toneMapped: false, fog: false }),
  };
  const root = new THREE.Group();
  root.name = 'cockpitRig';
  const eye = new THREE.Vector3(0, 0.25, 0);
  // 中央的面板：上緣在俯仰 −35° 附近（正前方的畫面只在最下緣露出一點）
  const main = panel(M, 2.36, 1.46, 768);
  main.g.position.set(0, -2.13, -1.8);
  main.g.lookAt(eye);
  root.add(main.g);
  const side = {};
  for (const sx of [-1, 1]) {
    const p = panel(M, 1.02, 0.74, 384);
    p.g.position.set(sx * 1.83, -2.04, -1.55);
    p.g.quaternion.copy(main.g.quaternion); // 和中央的面板同一個傾斜，再往內轉
    p.g.rotateY(-sx * 0.55);
    root.add(p.g);
    side[sx < 0 ? 'l' : 'r'] = p;
    // 面板的支架
    const arm = rbox(0.12, 0.9, 0.12, 0.03, M.frame);
    arm.position.set(sx * 1.83, -2.7, -1.42);
    arm.rotation.x = 0.35;
    root.add(arm);
  }
  const post = rbox(0.5, 1.0, 0.16, 0.04, M.frame);
  post.position.set(0, -3.05, -1.5);
  post.rotation.x = 0.5;
  root.add(post);
  // 左右的操縱桿與手
  const sticks = {};
  for (const sx of [-1, 1]) {
    const s = stick(M, sx);
    s.g.position.set(sx * 1.82, -1.98, -0.72);
    s.g.rotation.y = sx * 0.12;
    root.add(s.g);
    sticks[sx < 0 ? 'l' : 'r'] = s;
  }
  root.traverse((o) => {
    if (o.isMesh) {
      o.castShadow = false;
      o.receiveShadow = false;
      o.userData.noFade = true;
      o.frustumCulled = false;
    }
  });
  tagStyle(root);
  return { root, main, side, sticks, M };
}

// ---- 面板的畫面（畫布）----
const ACC = '#cdeb2a',
  INK = '#dfe7ef',
  DIM = 'rgba(190,205,222,.38)',
  BG = '#0b0f1a';
function frame(c, W, H, title) {
  c.fillStyle = BG;
  c.fillRect(0, 0, W, H);
  // 六角的底紋
  c.strokeStyle = 'rgba(120,140,170,.1)';
  c.lineWidth = 1;
  const r = H / 11;
  for (let y = 0, j = 0; y < H + r; y += r * 0.87, j++)
    for (let x = (j % 2) * r * 1.5; x < W + r; x += r * 3) {
      c.beginPath();
      for (let k = 0; k < 6; k++)
        c.lineTo(x + Math.cos((k * Math.PI) / 3) * r, y + Math.sin((k * Math.PI) / 3) * r);
      c.closePath();
      c.stroke();
    }
  c.strokeStyle = DIM;
  c.lineWidth = 2;
  const m = H * 0.045;
  c.beginPath();
  c.moveTo(m, m * 2.2);
  c.lineTo(m * 2.2, m);
  c.lineTo(W - m * 2.2, m);
  c.lineTo(W - m, m * 2.2);
  c.lineTo(W - m, H - m * 2.2);
  c.lineTo(W - m * 2.2, H - m);
  c.lineTo(m * 2.2, H - m);
  c.lineTo(m, H - m * 2.2);
  c.closePath();
  c.stroke();
  c.fillStyle = DIM;
  c.font = `italic 900 ${Math.round(H * 0.05)}px Rubik, sans-serif`;
  c.textAlign = 'left';
  c.textBaseline = 'alphabetic';
  c.fillText(title, m * 2.6, m * 2.9);
}
function ring(c, x, y, r, k, col, lbl, val) {
  c.lineWidth = r * 0.16;
  c.strokeStyle = 'rgba(190,205,222,.16)';
  c.beginPath();
  c.arc(x, y, r, Math.PI * 0.75, Math.PI * 2.25);
  c.stroke();
  c.strokeStyle = col;
  c.beginPath();
  c.arc(x, y, r, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * Math.max(0, Math.min(1, k))));
  c.stroke();
  c.fillStyle = INK;
  c.textAlign = 'center';
  c.font = `700 ${Math.round(r * 0.5)}px Rubik, sans-serif`;
  c.fillText(val, x, y + r * 0.16);
  c.fillStyle = DIM;
  c.font = `600 ${Math.round(r * 0.26)}px Rubik, sans-serif`;
  c.fillText(lbl, x, y + r * 0.62);
}
// 中央：機體狀態（AP、EN、BAL 的環、四個部位的方塊圖、警告）
export function drawMainScreen(s, d) {
  const c = s.ctx,
    W = s.cv.width,
    H = s.cv.height;
  frame(c, W, H, 'FRAME STATUS');
  const low = d.ap < 0.3;
  ring(
    c,
    W * 0.2,
    H * 0.62,
    H * 0.2,
    d.en,
    d.en < 0.25 ? '#ff5a5a' : '#7fd4ff',
    'EN',
    Math.round(d.en * 100) + '%',
  );
  ring(
    c,
    W * 0.8,
    H * 0.62,
    H * 0.2,
    d.bal,
    d.bal > 0.75 ? '#ff7a3a' : '#ffb020',
    'BAL',
    Math.round(d.bal * 100) + '%',
  );
  // 機體的方塊圖
  const cx = W / 2,
    cy = H * 0.56,
    u = H * 0.05;
  const col = low ? '#ff5a5a' : ACC;
  c.strokeStyle = col;
  c.lineWidth = 3;
  c.fillStyle = low ? 'rgba(255,90,90,.16)' : 'rgba(205,235,42,.12)';
  const blk = (x, y, w, h) => {
    c.beginPath();
    c.rect(cx + x * u - (w * u) / 2, cy + y * u - (h * u) / 2, w * u, h * u);
    c.fill();
    c.stroke();
  };
  blk(0, -4.3, 1.5, 1.3);
  blk(0, -2, 3.4, 2.8);
  blk(-3, -2, 1.3, 3.6);
  blk(3, -2, 1.3, 3.6);
  blk(-1, 2.2, 1.4, 4.6);
  blk(1, 2.2, 1.4, 4.6);
  c.fillStyle = INK;
  c.textAlign = 'center';
  c.font = `800 ${Math.round(H * 0.105)}px Rubik, sans-serif`;
  c.fillText(String(d.apN), cx, H * 0.2);
  c.fillStyle = DIM;
  c.font = `600 ${Math.round(H * 0.042)}px Rubik, sans-serif`;
  c.fillText('AP  ' + Math.round(d.ap * 100) + '%', cx, H * 0.255);
  if (d.warn) {
    c.fillStyle = Math.floor(d.t * 4) % 2 ? '#ff5a5a' : 'rgba(255,90,90,.35)';
    c.font = `italic 900 ${Math.round(H * 0.07)}px Rubik, sans-serif`;
    c.fillText(d.warn, cx, H * 0.93);
  }
  s.tex.needsUpdate = true;
}
// 左右：那一側的兩把武器
export function drawSideScreen(s, title, rows) {
  const c = s.ctx,
    W = s.cv.width,
    H = s.cv.height;
  frame(c, W, H, title);
  rows.forEach((r, i) => {
    const y = H * (0.42 + i * 0.3);
    c.textAlign = 'left';
    c.fillStyle = DIM;
    c.font = `600 ${Math.round(H * 0.07)}px Rubik, "Noto Sans TC", sans-serif`;
    c.fillText(r.name, W * 0.1, y - H * 0.1);
    c.fillStyle = r.col || INK;
    c.font = `800 ${Math.round(H * 0.13)}px Rubik, sans-serif`;
    c.fillText(r.txt, W * 0.1, y + H * 0.03);
    c.textAlign = 'right';
    c.fillStyle = DIM;
    c.font = `600 ${Math.round(H * 0.07)}px Rubik, sans-serif`;
    c.fillText(r.sub || '', W * 0.9, y + H * 0.03);
    c.fillStyle = 'rgba(190,205,222,.16)';
    c.fillRect(W * 0.1, y + H * 0.07, W * 0.8, H * 0.02);
    c.fillStyle = r.col || ACC;
    c.fillRect(W * 0.1, y + H * 0.07, W * 0.8 * Math.max(0, Math.min(1, r.k)), H * 0.02);
  });
  s.tex.needsUpdate = true;
}
