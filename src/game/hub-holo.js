// Game：作戰室的指揮室場景與全像戰略桌（docs/hub-ui.md）——場景與鏡頭、區域地形的取樣（真的關卡生成 World）與快取、
// 委託的光柱與 DOM 標籤（每格投影）、設施的熱點。畫面上的其他介面（橫幅、模組、圖示列）在 hub.js 的 renderHub
import { SFX } from '../audio/audio.js';
import { escHtml } from '../core/html.js';
import { clamp } from '../core/math.js';
import { MB, MS, WS } from '../core/scale.js';
import { SORTIES, TRANSITIONS } from '../data/campaign.js';
import { BRIEFINGS, FACTIONS, REGIONS, briefClient } from '../data/story.js';
import {
  TABLE_Y,
  TILE_R,
  buildBeacon,
  buildHoloTile,
  buildRegionRing,
  disposeTree,
  mapToTable,
  tickHolo,
} from '../render/holo-map.js';
import { buildHubRoom, hubRoomRich, tickHubRoom } from '../render/hub-room.js';
import { addHangarLife, buildHangar, disposeHangar, tickHangar } from '../render/hangar.js';
import { HA, loadHangarAssets } from '../render/hangar-assets.js';
import { animateMech, buildMech } from '../render/mech-model.js';
import { StylePipeline } from '../render/style/pipeline.js';
import { legacyTarget } from '../render/legacy-rt.js';
import { World } from '../world/world.js';
import { setPropLite } from '../world/prop-models.js';
import { NET_VERSION } from '../net/transports.js';
import { START_ASM } from '../data/parts.js';
import { PALETTES } from '../render/materials.js';
import { Game } from './game.js';

const TILE_N = 64;
// 區域地形的取樣結果存在瀏覽器（localStorage）：同一個「主題|種子|選項」的地圖每次生成都一樣，下次開網頁不用重算
// （2026-11-08 量到第 8 章的存檔第一次進作戰室，8 個區域一格建一張地圖，每格卡 0.25～0.9 秒）。
// 版本＝網路協定的版本（新主題、地圖生成改了都會提高）＋這裡的格式
const TILE_LS = 'mech_cordon_hub_tiles';
const TILE_V = NET_VERSION + '/1';
const TILE_KEEP = 16; // 最多留幾塊（最近用過的優先）
let tileDisk = null;
function tileStore() {
  if (tileDisk) return tileDisk;
  tileDisk = new Map();
  try {
    const d = JSON.parse(localStorage.getItem(TILE_LS) || 'null');
    if (d && d.v === TILE_V && Array.isArray(d.list)) for (const [k, t] of d.list) tileDisk.set(k, t);
  } catch (e) {
    /* 讀不到就重算 */
  }
  return tileDisk;
}
function tilePack(S) {
  const u = new Uint16Array(S.h.length);
  for (let i = 0; i < u.length; i++) u[i] = Math.round(clamp(S.h[i], 0, 1) * 65535);
  let bin = '';
  const b = new Uint8Array(u.buffer);
  for (let i = 0; i < b.length; i += 8192) bin += String.fromCharCode.apply(null, b.subarray(i, i + 8192));
  return {
    n: S.n,
    lo: S.lo,
    range: S.range,
    half: S.half,
    water: S.water,
    h: btoa(bin),
    obs: S.obs.map((o) => o.map((v) => Math.round(v * 1e4) / 1e4)),
  };
}
function tileUnpack(t) {
  const bin = atob(t.h);
  const b = new Uint8Array(bin.length);
  for (let i = 0; i < b.length; i++) b[i] = bin.charCodeAt(i);
  const u = new Uint16Array(b.buffer);
  const h = new Float32Array(u.length);
  for (let i = 0; i < u.length; i++) h[i] = u[i] / 65535;
  return { n: t.n, lo: t.lo, range: t.range, half: t.half, water: t.water, h, obs: t.obs };
}
function tileLoad(key) {
  const D = tileStore();
  const t = D.get(key);
  if (!t) return null;
  D.delete(key); // 移到最後＝最近用過
  D.set(key, t);
  try {
    return tileUnpack(t);
  } catch (e) {
    D.delete(key);
    return null;
  }
}
function tileSave(key, S) {
  const D = tileStore();
  D.delete(key);
  D.set(key, tilePack(S));
  while (D.size > TILE_KEEP) D.delete(D.keys().next().value);
  try {
    localStorage.setItem(TILE_LS, JSON.stringify({ v: TILE_V, list: [...D] }));
  } catch (e) {
    /* 存不下：這一頁照樣有記憶體裡的 */
  }
}
const HUB_LIFT = 8; // 指揮塔的地板比格納庫的地板高幾公尺
const HUB_BAY = 22; // 整備架在指揮塔後方幾公尺
// 模型來源的代號（同一個物件＝同一個號碼；null＝程式模型）
const SRC_IDS = new WeakMap();
let srcN = 0;
const srcId = (o) => {
  if (!o) return 0;
  if (!SRC_IDS.has(o)) SRC_IDS.set(o, ++srcN);
  return SRC_IDS.get(o);
};
const MECH_POSE = { pose: 'garage', moving: false, grounded: true, hover: false, boost: false, aimPitch: 0 };
const DEF_CAM = { yaw: 0, pitch: 0.56, dist: 12.6 };
// 設施：[id, 名稱, 對應的按鈕]
const HUB_SPOTS = [
  ['garage', '機甲庫', 'btnHubGarage'],
  ['pilot', '駕駛員', 'btnHubPilot'],
  // 名稱和下方圖示列相同（docs/nav-design.md：同一個設施只有一個名字）
  ['fac', '委託方', 'btnHubFac'],
  ['log', '通訊紀錄', 'btnHubLog'],
  ['echo', 'ECHO 的紀錄', 'btnHubEcho'],
  ['story', '章節回顧', 'btnHubStory'],
  ['sim', '模擬器', 'btnHubSim'],
  ['record', '作戰紀錄', 'btnHubRecord'],
  ['save', '存檔', 'btnHubSave'],
];
const _v = new THREE.Vector3();
const _white = new THREE.Color(0xffffff);
// 設施的發光輪廓（游標停留）：只畫那個設施的圖層成遮罩（buildHubRoom 的 spots[id].layer），
// 再以邊緣偵測加色疊在畫面上，所以模型的外緣出現發亮的線條＋淡淡的光暈
const OL = { rt: null, mask: null, quad: null, scene: null, cam: null, size: new THREE.Vector2() };
function outlineInit() {
  OL.mask = new THREE.MeshBasicMaterial({ color: 0xffffff, fog: false });
  OL.quad = new THREE.Mesh(
    new THREE.PlaneGeometry(2, 2),
    new THREE.ShaderMaterial({
      uniforms: {
        tM: { value: null },
        px: { value: new THREE.Vector2() },
        col: { value: new THREE.Color(0x8fe0ff) },
        k: { value: 0 },
      },
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: `uniform sampler2D tM; uniform vec2 px; uniform vec3 col; uniform float k; varying vec2 vUv;
        void main() {
          float c = texture2D(tM, vUv).r;
          float e = 0.0, gs = 0.0;
          for (int i = 0; i < 12; i++) {
            float a = float(i) * 0.5235988;
            vec2 d = vec2(cos(a), sin(a));
            e = max(e, texture2D(tM, vUv + d * px * 2.0).r);
            gs += texture2D(tM, vUv + d * px * 5.0).r + texture2D(tM, vUv + d * px * 10.0).r;
          }
          float a = (e * (1.0 - c) * 1.1 + gs / 24.0 * (1.0 - c) * 0.55 + c * 0.03) * k;
          gl_FragColor = vec4(col * a, 1.0);
        }`,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    }),
  );
  OL.quad.frustumCulled = false;
  OL.scene = new THREE.Scene();
  OL.scene.add(OL.quad);
  OL.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
}
const nodeCol = (s, B) =>
  s === 'done'
    ? '#7ee081'
    : s !== 'open'
      ? '#3a4a58'
      : briefClient(B) === 'echo'
        ? '#ffd060'
        : B.cycle
          ? '#c090ff'
          : '#ffb020';

Object.assign(Game.prototype, {
  hubSetup() {
    if (this.hubScene) return;
    const s = new THREE.Scene();
    this.hubScene = s;
    s.background = new THREE.Color(0x141920);
    s.fog = new THREE.Fog(0x141920, 40, 140);
    const hemi = new THREE.HemisphereLight(0xdfeeff, 0x2a3036, 0.55);
    s.add(hemi);
    const d = new THREE.DirectionalLight(0xfff0dc, 0.8);
    d.position.set(4, 9, 5);
    d.castShadow = true;
    d.shadow.mapSize.set(2048, 2048);
    d.shadow.camera.left = d.shadow.camera.bottom = -14;
    d.shadow.camera.right = d.shadow.camera.top = 14;
    d.shadow.normalBias = 0.02;
    s.add(d);
    if (this.envTex) s.environment = this.envTex;
    const R = buildHubRoom(Object.values(FACTIONS).map((f) => [f.color, f.short[0], f.short]));
    s.add(R.root);
    const holo = new THREE.Group();
    holo.position.y = TABLE_Y + 0.035;
    R.root.add(holo);
    // 玻璃外面：格納庫（機甲庫的基地格納庫，乘 MS 換成公尺）；指揮塔架在格納庫前段的半空，往下看得到整備架上的機體
    loadHangarAssets();
    this.hubHangarBuild();
    // 指揮塔的支柱
    const pm = new THREE.MeshStandardMaterial({ color: 0x2a323a, roughness: 0.6, metalness: 0.7 });
    for (const [x, z] of [
      [-6, -5.5],
      [6, -5.5],
      [-6, 5.5],
      [6, 5.5],
    ]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(0.8, HUB_LIFT, 0.8), pm);
      c.position.set(x, -HUB_LIFT / 2 - 0.02, z); // 頂面不和地板同高
      R.root.add(c);
    }
    const under = new THREE.Mesh(new THREE.BoxGeometry(13.4, 0.6, 12.4), pm);
    under.position.y = -0.32; // 頂面低於地板 2 cm（同高時兩個面搶深度，地板會一直閃線條）
    R.root.add(under);
    this.hubScene = s;
    this.hubRoom = R;
    this.hubHoloG = holo;
    this.hubCamera = new THREE.PerspectiveCamera(46, 1, 0.1, 400);
    this.hubCamS = { ...DEF_CAM, tgt: new THREE.Vector3(0, TABLE_Y + 0.7, -0.8), drag: 0 };
    this.hubTiles = new Map(); // 「主題|種子|選項」→ 取樣結果
    this.hubQ = [];
    this.hubGen = (this.hubGen || 0) + 1; // 場景的內容改了：著色器要再預熱（hubWarm）
    if (this.post.ok) {
      this.hubPipe = new StylePipeline(this.renderer, {
        scene: s,
        camera: this.hubCamera,
        sun: d,
        hemi,
        indoor: true,
        cmExp: () => 1.59, // 色彩管理打開時補回的亮度（docs/perf-threejs-upgrade.md 第 4 期，量測值）
        ssaoBase: { kernelRadius: 0.5, minDistance: 0.001, maxDistance: 0.03 },
        nrmDepth: true, // SSAO 的法線從深度重建：省掉整個場景的再一次算繪（作戰室一格約兩成的 CPU）
      });
      this.hubPipe.setSize(innerWidth, innerHeight);
      this.hubPipe.applyStructural(this.styleP || {});
      this.gfxApply(); // 設定的環境光遮蔽（render-setup.js）
    }
    // 拖曳背景：繞桌子轉一點
    const el = document.getElementById('hub');
    let drag = null;
    // 場景裡的設施模型：游標停留＝發光輪廓，點一下（沒有拖曳）＝對應的圖示列按鈕
    const onScene = (e) => (e.target === el || e.target.closest('#hubMap')) && !e.target.closest('.hubNode');
    el.addEventListener('pointerdown', (e) => {
      if (!onScene(e)) return;
      drag = { x: e.clientX, y: e.clientY, yaw: this.hubCamS.yaw, pitch: this.hubCamS.pitch };
      this.hubDown = { x: e.clientX, y: e.clientY, id: this.hubPick(e.clientX, e.clientY) };
    });
    el.addEventListener('pointermove', (e) => {
      if (this.state !== 'hub' || e.pointerType === 'touch') return;
      const id = onScene(e) && !(drag && this.hubCamS.drag > 0) ? this.hubPick(e.clientX, e.clientY) : null;
      this.hubSpotHoverM = id;
      el.style.cursor = id ? 'pointer' : '';
    });
    el.addEventListener('pointerleave', () => {
      this.hubSpotHoverM = null;
      el.style.cursor = '';
    });
    addEventListener('pointerup', (e) => {
      const d = this.hubDown;
      this.hubDown = null;
      if (!d || !d.id || this.state !== 'hub') return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 8) return;
      if (this.hubPick(e.clientX, e.clientY) !== d.id) return;
      this.hubSpotGo(d.id);
    });
    addEventListener('pointermove', (e) => {
      if (!drag || this.state !== 'hub') return;
      this.hubCamS.yaw = clamp(drag.yaw - (e.clientX - drag.x) * 0.004, -0.7, 0.7);
      this.hubCamS.pitch = clamp(drag.pitch + (e.clientY - drag.y) * 0.003, 0.45, 1.15);
      this.hubCamS.drag = 3;
    });
    addEventListener('pointerup', () => (drag = null));
  },
  // 畫面座標下的設施（模型的射線；戰略桌擋在前面時不算）：回傳設施 id 或 null
  hubPick(cx, cy) {
    const R = this.hubRoom;
    if (!R || !this.hubSpotAvail) return null;
    const ray = this.hubRay || (this.hubRay = new THREE.Raycaster());
    ray.setFromCamera(
      new THREE.Vector2((cx / innerWidth) * 2 - 1, -(cy / innerHeight) * 2 + 1),
      this.hubCamera,
    );
    const objs = [R.table.g];
    for (const id of this.hubSpotAvail) if (R.spots[id] && R.spots[id].obj) objs.push(R.spots[id].obj);
    for (const h of ray.intersectObjects(objs, true)) {
      if (!h.object.visible || h.object.material.transparent) continue;
      for (let o = h.object; o; o = o.parent) if (o.userData.hubSpot) return o.userData.hubSpot;
      return null;
    }
    return null;
  },
  // 進入設施＝按對應的圖示列按鈕
  hubSpotGo(id) {
    const s = HUB_SPOTS.find((x) => x[0] === id);
    const b = s && document.getElementById(s[2]);
    if (!b || b.style.display === 'none') return;
    this.hubSpotHoverM = null;
    document.getElementById('hub').style.cursor = '';
    b.click();
  },
  // 游標停留的設施：發光輪廓（主畫面算繪之後加色疊上去）
  hubOutline(sp, k) {
    if (!OL.quad) outlineInit();
    const r = this.renderer,
      sc = this.hubScene,
      cam = this.hubCamera;
    r.getDrawingBufferSize(OL.size);
    const w = Math.max(1, Math.round(OL.size.x)),
      h = Math.max(1, Math.round(OL.size.y));
    if (!OL.rt || OL.rt.width !== w || OL.rt.height !== h) {
      if (OL.rt) OL.rt.dispose();
      OL.rt = new THREE.WebGLRenderTarget(w, h, { depthBuffer: true });
    }
    const bg = sc.background,
      au = r.shadowMap.autoUpdate,
      cc = r.getClearColor(new THREE.Color()),
      ca = r.getClearAlpha(),
      ac = r.autoClear;
    sc.background = null;
    sc.overrideMaterial = OL.mask;
    r.shadowMap.autoUpdate = false;
    cam.layers.set(sp.layer);
    r.setClearColor(0x000000, 0);
    r.setRenderTarget(OL.rt);
    r.clear();
    r.render(sc, cam);
    cam.layers.set(0);
    sc.overrideMaterial = null;
    sc.background = bg;
    r.shadowMap.autoUpdate = au;
    r.setClearColor(cc, ca);
    r.setRenderTarget(null);
    const U = OL.quad.material.uniforms;
    U.tM.value = OL.rt.texture;
    U.px.value.set(r.getPixelRatio() / w, r.getPixelRatio() / h);
    U.k.value = k;
    r.autoClear = false;
    r.render(OL.scene, OL.cam);
    r.autoClear = ac;
  },
  // 格納庫（外部素材載入後重建成細緻的版本）
  hubHangarBuild() {
    const s = this.hubScene;
    if (this.hubHg) {
      s.remove(this.hubHg.root);
      disposeHangar(this.hubHg);
    }
    const H = buildHangar('base');
    // 隨機多放走動的技師與維修車（避開整備架與指揮塔的支柱；指揮塔在格納庫座標的 z＝HUB_BAY／MS 附近）
    const tz = HUB_BAY / MS;
    addHangarLife(
      H,
      9,
      4,
      (x, z) => (Math.abs(x) < 3.4 && Math.abs(z) < 3.4) || (Math.abs(x) < 2.6 && Math.abs(z - tz) < 2.4),
    );
    H.root.scale.setScalar(MS);
    H.root.position.set(0, -HUB_LIFT, -HUB_BAY);
    s.add(H.root);
    this.hubHg = H;
    this.hubHgRich = HA.ready;
    this.hubGen = (this.hubGen || 0) + 1;
    this.hubMechSig = null;
    this.hubBgSig = null;
  },
  // 整備架上的機體＝玩家目前的機甲，模型照機甲庫（伺服器網址時沒有自己的模型組＝伺服器預設組）；
  // 組裝、配色或模型來源（伺服器預設組讀完、換了模型組）改了才重建
  hubMechSync() {
    const src = this.garageSource();
    const sig = JSON.stringify(this.save.asm) + this.myPalKey() + '|' + srcId(src);
    if (this.hubMechSig === sig) return;
    this.hubMechSig = sig;
    this.hubMechSrc = src;
    if (this.hubMech) this.hubScene.remove(this.hubMech.group);
    try {
      const m = buildMech(this.save.asm, this.myPal(), MS / MB, { source: src });
      m.group.rotation.y = Math.PI;
      m.group.position.set(0, -HUB_LIFT, -HUB_BAY);
      for (let k = 0; k < 40; k++) animateMech(m, 1 / 60, { ...MECH_POSE, t: k / 60 });
      this.hubScene.add(m.group);
      this.hubMech = m;
      this.hubGen++;
    } catch (e) {
      console.warn('作戰室的機體', e);
      this.hubMech = null;
    }
  },
  // 背景的整備位：停著另外兩台機體（外部素材的版本才有整備位；模型＝電腦 AC 的來源，伺服器預設組優先）
  hubBgSync() {
    const H = this.hubHg,
      s = this.hubScene;
    const src = this.mechSource({ team: 'enemy' });
    const sig = H.bgBays.length + '|' + srcId(src);
    if (this.hubBgSig === sig) return;
    this.hubBgSig = sig;
    for (const m of this.hubBgMechs || []) s.remove(m.group);
    this.hubBgMechs = H.bgBays.map((b, i) => {
      const asm = [
        { ...START_ASM, head: 'h_hv', core: 'c_hv', arms: 'a_hv', legs: 'l_hv', rback: 'bw_gr', lback: null },
        {
          ...START_ASM,
          head: 'h_lt',
          core: 'c_lt',
          arms: 'a_lt',
          legs: 'l_bp2',
          rarm: 'w_mg',
          larm: 'w_blade',
        },
      ][i % 2];
      const m = buildMech(asm, PALETTES[['gravel', 'nightfall'][i % 2]] || PALETTES.white, MS / MB, {
        source: src,
      });
      m.group.rotation.y = Math.PI + b.ry;
      m.group.position.set(b.x * MS, -HUB_LIFT, b.z * MS - HUB_BAY);
      for (let k = 0; k < 40; k++) animateMech(m, 1 / 60, { ...MECH_POSE, t: k / 60 });
      s.add(m.group);
      return m;
    });
    this.hubGen++;
  },
  // ---------- 區域地形 ----------
  // 用真的關卡生成取樣：在不加入畫面的場景建 World，讀高度與大型障礙物，然後丟掉
  hubHoloSample(theme, seed, L, opt) {
    const sc = new THREE.Scene();
    // 只要地形與障礙物：地圖物件不烘焙頂點色、生成完就停（world.js 的 opt.sample；地圖照樣相同）
    let w;
    setPropLite(true);
    try {
      w = new World(sc, theme, seed, L, null, { ...opt, sample: true });
    } finally {
      setPropLite(false);
    }
    const N = TILE_N,
      half = (w.size / 2) * 0.985;
    const hs = new Float32Array(N * N);
    let lo = Infinity,
      hi = -Infinity;
    for (let j = 0; j < N; j++)
      for (let i = 0; i < N; i++) {
        const h = w.terrainHeight(-half + (2 * half * i) / (N - 1), -half + (2 * half * j) / (N - 1));
        hs[j * N + i] = h;
        lo = Math.min(lo, h);
        hi = Math.max(hi, h);
      }
    const big = (o) => (o.kind === 'box' ? o.deck || o.w * o.d > 60 * WS : o.r > 3 * WS);
    const obs = w.obstacles.filter((o) => big(o) && Math.abs(o.x) < half && Math.abs(o.z) < half);
    for (const o of obs) hi = Math.max(hi, o.top != null ? o.top : (o.y || 0) + (o.h || 0));
    const range = Math.max(hi - lo, 14 * WS);
    const S = {
      n: N,
      lo,
      range,
      half,
      h: hs.map((h) => (h - lo) / range),
      obs: obs.slice(0, 160).map((o) => {
        const w2 = o.kind === 'box' ? o.w : o.r * 2,
          d2 = o.kind === 'box' ? o.d : o.r * 2;
        const y0 = o.kind === 'box' && o.y != null ? o.y : w.terrainHeight(o.x, o.z);
        const top = o.top != null ? o.top : y0 + (o.h || 6 * WS);
        return [
          (o.x + half) / (2 * half),
          (o.z + half) / (2 * half),
          w2 / (2 * half),
          d2 / (2 * half),
          (top - y0) / range,
          (y0 - lo) / range,
        ];
      }),
      water: w.theme.water ? clamp((w.theme.water.level - lo) / range, 0, 1) : null,
    };
    w.dispose();
    return S;
  },
  // 區域要顯示的地圖：有可以接的委託時用它預排的第一段，否則這一章的代表地圖
  hubRegionSrc(R) {
    const ids = Object.keys(SORTIES).filter((sid) => SORTIES[sid].chapter === R.chapter && BRIEFINGS[sid]);
    const open = ids.find((sid) => this.hubSortieState(sid) === 'open');
    if (open) {
      const so = SORTIES[open];
      const pre = this.hubPrePlan(open);
      const opt = this.campSegWorld(so, 0, pre.type0, pre.plan[0], TRANSITIONS.drop);
      return { sid: open, theme: so.segs[0].theme, seed: pre.seeds[0], L: so.level, opt };
    }
    const so = SORTIES[ids[0]];
    return { sid: null, theme: so.segs[0].theme, seed: 1009 * R.chapter + 17, L: so.level, opt: {} };
  },
  hubTileKey(src) {
    return `${src.theme}|${src.seed}|${JSON.stringify(src.opt)}`;
  },
  // 取樣結果：這一頁的記憶體 → 瀏覽器存的（tileLoad）；都沒有回傳 null（排隊取樣）
  hubTileGet(key) {
    let S = this.hubTiles.get(key);
    if (!S && (S = tileLoad(key))) this.hubTiles.set(key, S);
    return S || null;
  },
  // ---------- 戰略桌（renderHub 呼叫：區域、地形、光柱、DOM 標籤） ----------
  hubHoloBuild() {
    this.hubSetup();
    const G = this.hubHoloG;
    for (const c of [...G.children]) {
      G.remove(c);
      disposeTree(c);
    }
    const ch = this.hubChapter();
    this.hubReg = [];
    const wrote = !!(this.campStory().pre && Object.keys(this.campStory().pre).length);
    for (const R of REGIONS) {
      const open = R.chapter <= ch;
      const [x, z] = mapToTable(R.x, R.y);
      const g = new THREE.Group();
      g.position.set(x, 0, z);
      G.add(g);
      g.add(buildRegionRing(open));
      const info = { R, g, open, src: null, tile: null, S: null };
      if (open) {
        info.src = this.hubRegionSrc(R);
        const key = this.hubTileKey(info.src);
        info.key = key;
        const S = this.hubTileGet(key);
        if (S) this.hubPutTile(info, S);
        else if (!this.hubQ.some((q) => q.key === key)) this.hubQ.push({ key, src: info.src });
      }
      this.hubReg.push(info);
    }
    if (this.campStory().pre && !wrote) this.writeSave(); // 第一次預排的出擊要存起來
    // 委託的光柱與 DOM 標籤
    const map = document.getElementById('hubMap');
    map.replaceChildren();
    this.hubBeacons = [];
    for (const sid in SORTIES) {
      const B = BRIEFINGS[sid];
      if (!B) continue;
      const s = this.hubSortieState(sid);
      if (s === 'hidden') continue;
      const col = nodeCol(s, B);
      const [x, z] = mapToTable(B.node.x, B.node.y);
      const bc = buildBeacon(col, s === 'open' ? 0.62 : s === 'done' ? 0.26 : 0.14, s === 'open');
      bc.position.set(x, 0, z);
      G.add(bc);
      const tip = this.guideNodeInfo(sid);
      const chs = SORTIES[sid].segs.some((sg) => sg.choice);
      const name = SORTIES[sid].name.split(' — ')[1] || SORTIES[sid].name;
      const el = document.createElement('div');
      el.className = `hubNode ${s}`;
      el.dataset.sid = sid;
      el.innerHTML =
        // 絕區零式（docs/zzz-ui-design.md C5）：節點是小圓圈——粗黑外框、狀態色的環、中間的記號；可以接的整顆亮起
        `<svg viewBox="0 0 24 24" class="hnI hnZ" aria-hidden="true"><title>${escHtml(tip.join('\n'))}</title>` +
        `<circle cx="12" cy="12" r="8" fill="${s === 'open' ? col : '#17181b'}" stroke="${col}" stroke-width="2.2"${s === 'locked' ? ' stroke-dasharray="3 2"' : ''}/>` +
        `<circle cx="12" cy="12" r="10" fill="none" stroke="#000" stroke-width="2.4"/>` +
        `<text x="12" y="16" text-anchor="middle" font-size="11" font-weight="900" font-style="italic" fill="${s === 'open' ? '#000' : col}">${s === 'done' ? '✓' : s === 'open' ? '!' : '·'}</text>${this.raidBadge(sid) ? '<path class="hnR" d="M19.5 0.5 L23.5 4.5 L19.5 8.5 L15.5 4.5 Z" fill="#ffc040" stroke="#000" stroke-width="1.2"><title>已擊退獅型機獸 REGENT</title></path>' : ''}</svg>` +
        `<span class="hnT" style="color:${col}">${chs ? '<i class="hnF">⚑</i>' : ''}${escHtml(name)}</span>`;
      el.onclick = () => this.hubNodeClick(sid);
      el.onpointerenter = () => (this.hubHover = sid);
      el.onpointerleave = () => this.hubHover === sid && (this.hubHover = null);
      map.appendChild(el);
      this.hubBeacons.push({ sid, bc, el, B, s });
    }
    // 區域名稱
    for (const info of this.hubReg) {
      const el = document.createElement('div');
      el.className = 'hubReg' + (info.open ? '' : ' locked');
      el.innerHTML = `<b>${escHtml(info.R.name)}</b>${info.open ? '' : `<small>第 ${info.R.chapter} 章開放</small>`}`;
      map.appendChild(el);
      info.el = el;
    }
    this.hubBeaconY();
  },
  hubPutTile(info, S) {
    if (info.tile) {
      info.g.remove(info.tile);
      disposeTree(info.tile);
    }
    info.S = S;
    info.tile = buildHoloTile(S, info.src && info.src.sid ? 0x6fd3ff : 0x4aa6d8);
    info.g.add(info.tile);
    this.hubGen++;
  },
  // 光柱的底座放在地形表面
  hubBeaconY() {
    for (const b of this.hubBeacons || []) {
      const R = REGIONS.find((r) => r.chapter === SORTIES[b.sid].chapter);
      const info = this.hubReg.find((i) => i.R === R);
      let y = 0;
      if (info && info.S) {
        const [cx, cz] = mapToTable(R.x, R.y);
        const lx = b.bc.position.x - cx,
          lz = b.bc.position.z - cz;
        const u = Math.round(((lx + TILE_R) / (2 * TILE_R)) * (TILE_N - 1)),
          v = Math.round(((lz + TILE_R) / (2 * TILE_R)) * (TILE_N - 1));
        if (Math.hypot(lx, lz) < TILE_R * 0.92 && u >= 0 && v >= 0 && u < TILE_N && v < TILE_N)
          y = info.S.h[v * TILE_N + u] * 0.42;
      }
      b.bc.position.y = y;
    }
  },
  // 簡報的背景：這個委託第一段的地形，放大到整張桌子（同一份預排、同一個快取）
  hubBriefShow(sid) {
    this.hubSetup();
    const so = SORTIES[sid];
    const pre = this.hubPrePlan(sid);
    const opt = this.campSegWorld(so, 0, pre.type0, pre.plan[0], TRANSITIONS.drop);
    const src = { sid, theme: so.segs[0].theme, seed: pre.seeds[0], L: so.level, opt };
    const key = this.hubTileKey(src);
    if (this.hubBrief && this.hubBrief.g) {
      this.hubRoom.root.remove(this.hubBrief.g);
      disposeTree(this.hubBrief.g);
    }
    this.hubBrief = { sid, key, g: null };
    const S = this.hubTileGet(key);
    if (S) this.hubBriefPut(S);
    else if (!this.hubQ.some((q) => q.key === key)) this.hubQ.unshift({ key, src });
    this.writeSave(); // 預排的出擊
  },
  hubBriefPut(S) {
    const B = this.hubBrief;
    if (!B) return;
    if (B.g) {
      this.hubRoom.root.remove(B.g);
      disposeTree(B.g);
    }
    B.g = buildHoloTile(S, 0x6fd3ff, 3.4, { hs: 0.24, alpha: 0.55 });
    B.g.position.y = TABLE_Y + 0.04;
    this.hubRoom.root.add(B.g);
    this.hubGen++;
  },
  hubNodeClick(sid) {
    if (this.hubSortieState(sid) === 'locked') {
      // 鎖住的委託：在上方寫出開放條件
      SFX.ui('err');
      const cap = document.getElementById('hubCap');
      cap.textContent = this.guideNodeInfo(sid).join('　');
      cap.classList.add('warn');
      return;
    }
    SFX.aiPlay('hub_holo_select', 0.6, 1, 0.02, 0.1, null, 'ui');
    this.openBrief(sid);
  },
  // 區域地形的佇列：取樣一塊（瀏覽器存過的直接拿）、放上戰略桌
  hubQStep() {
    if (!this.hubQ || !this.hubQ.length) return;
    const q = this.hubQ.shift();
    let S = this.hubTileGet(q.key);
    if (!S) {
      try {
        S = this.hubHoloSample(q.src.theme, q.src.seed, q.src.L, q.src.opt);
        tileSave(q.key, S);
      } catch (e) {
        console.warn('全像地形取樣失敗', e);
        S = { n: TILE_N, h: new Float32Array(TILE_N * TILE_N), obs: [], water: null };
      }
      this.hubTiles.set(q.key, S);
    }
    for (const info of this.hubReg || []) if (info.key === q.key) this.hubPutTile(info, S);
    if (this.hubBrief && this.hubBrief.key === q.key) this.hubBriefPut(S);
    this.hubBeaconY();
  },
  // ---------- 每格 ----------
  hubTick(dt, t) {
    this.hubSetup();
    const R = this.hubRoom;
    // 區域地形：每格最多建一塊（第一格先畫出來）
    this.hubFrames = (this.hubFrames || 0) + 1;
    // 這次進來還沒畫過、還有區域地形沒取樣（瀏覽器沒存過）：先不畫，「作戰室準備中」底下一格取樣一塊（顯示進度），
    // 全部好了才開始畫。以前是邊畫邊取樣，一塊就停住 0.3～2.7 秒，第一次進作戰室約 15 秒幾乎不動
    // （2026-11-25 的效能檢查：低標 1.3～1.8 fps）。之後才加進佇列的（簡報的地形）照舊每格一塊
    if (!this.hubDrawn && this.hubQ.length) {
      const P = this.hubPrep || (this.hubPrep = { done: 0, shown: false });
      // 第一格只顯示提示（讓瀏覽器先畫出來），之後一格一塊
      if (P.shown) {
        this.hubQStep();
        P.done++;
      }
      P.shown = true;
      this.warmMsg(true, `作戰室準備中…　區域地形 ${P.done}／${P.done + this.hubQ.length}`);
      return;
    }
    if (this.hubFrames > 1) this.hubQStep();
    // 鏡頭：繞桌子（拖曳轉一點，停手後回到正面）；標籤要能點，所以游標停留時鏡頭不動
    const C = this.hubCamS;
    const k = 1 - Math.exp(-dt * 3);
    C.cur = C.cur || { yaw: C.yaw, pitch: C.pitch, dist: C.dist };
    if (C.drag > 0) C.drag -= dt;
    else {
      C.yaw += (0 - C.yaw) * k * 0.5;
      C.pitch += (DEF_CAM.pitch - C.pitch) * k * 0.5;
      if (Math.abs(C.yaw) < 1e-3) C.yaw = 0;
      if (Math.abs(C.pitch - DEF_CAM.pitch) < 1e-3) C.pitch = DEF_CAM.pitch;
    }
    // 簡報：桌上只留第一段的地形（慢慢轉），鏡頭靠近、畫面中心移到右側（左邊是簡報的文字）
    const brief = this.state === 'brief' && this.hubBrief;
    this.hubHoloG.visible = !brief;
    if (this.hubBrief && this.hubBrief.g) {
      this.hubBrief.g.visible = !!brief;
      if (brief) this.hubBrief.g.rotation.y += dt * 0.06;
    }
    const goalT = brief ? _v.set(0, TABLE_Y + 0.15, 0) : _v.set(0, TABLE_Y + 0.7, -0.8);
    C.tgt.lerp(goalT, k);
    if (C.tgt.distanceTo(goalT) < 1e-4) C.tgt.copy(goalT);
    const pitch = brief ? 0.66 : C.pitch;
    const dist = (brief ? 7.4 : DEF_CAM.dist) * (innerWidth < innerHeight * 1.4 ? 1.15 : 1);
    C.cur.yaw += (C.yaw - C.cur.yaw) * k;
    C.cur.pitch += (pitch - C.cur.pitch) * k;
    C.cur.dist += (dist - C.cur.dist) * k;
    if (Math.abs(C.cur.yaw - C.yaw) < 1e-4) C.cur.yaw = C.yaw;
    if (Math.abs(C.cur.pitch - pitch) < 1e-4) C.cur.pitch = pitch;
    if (Math.abs(C.cur.dist - dist) < 1e-4) C.cur.dist = dist;
    const cam = this.hubCamera;
    const cp = Math.cos(C.cur.pitch);
    cam.position.set(
      C.tgt.x + Math.sin(C.cur.yaw) * cp * C.cur.dist,
      C.tgt.y + Math.sin(C.cur.pitch) * C.cur.dist,
      C.tgt.z + Math.cos(C.cur.yaw) * cp * C.cur.dist,
    );
    cam.lookAt(C.tgt);
    if (brief && innerWidth > innerHeight * 1.2)
      cam.setViewOffset(innerWidth, innerHeight, -innerWidth * 0.2, 0, innerWidth, innerHeight);
    else cam.clearViewOffset();
    cam.aspect = innerWidth / innerHeight;
    cam.updateProjectionMatrix();
    // 設施的發光：游標停留或有新東西
    for (const [id] of HUB_SPOTS) {
      const sp = R.spots[id];
      if (!sp) continue;
      const want = this.hubHoverSpot() === id ? 1 : this.hubSpotNew && this.hubSpotNew[id] ? 0.7 : 0;
      sp.hot += (want - sp.hot) * Math.min(1, dt * 8);
      sp.on = !(id === 'echo' && this.hubEchoOff);
    }
    tickHubRoom(R, dt, t);
    // 存檔終端：插槽的燈（目前的槽位＝青色脈動、有資料＝白、空＝暗），自動存檔時兩側的燈條閃一下（game/save.js 的 saveFlashT）
    if (R.saveSlots) {
      const inf = this.hubSlotInfo || [];
      R.saveSlots.forEach((m, i) => {
        const k = inf[i];
        if (k === 'cur') m.color.setHex(0x5cf0ff).multiplyScalar(0.8 + 0.2 * Math.sin(t * 3));
        else m.color.setHex(k === 'used' ? 0xc8d4dc : 0x1a2229);
      });
      const f = clamp(1 - (performance.now() - (this.saveFlashT || 0)) / 900, 0, 1);
      R.saveLed.color.setHex(0x5cc8ff).lerp(_white, f);
    }
    if (HA.ready && !this.hubHgRich) this.hubHangarBuild();
    if (HA.ready && !R.rich) {
      hubRoomRich(R);
      this.hubGen++;
    }
    // 模型來源可能晚一點才讀好（伺服器預設組）：每 0.5 秒檢查一次
    this.hubSrcT = (this.hubSrcT || 0) - dt;
    if (this.hubSrcT <= 0) {
      this.hubSrcT = 0.5;
      this.hubMechSync();
      this.hubBgSync();
    }
    tickHangar(this.hubHg, dt, t);
    tickHolo(this.hubHoloG, t);
    for (const b of this.hubBeacons || []) {
      if (b.bc.userData.dot) b.bc.userData.dot.position.y = b.bc.userData.top + Math.sin(t * 3) * 0.02;
      b.bc.userData.ring.scale.setScalar(1 + ((t * 0.8) % 1) * (b.s === 'open' ? 1.6 : 0));
    }
    if (this.state === 'hub') this.hubLabels();
    // 著色器在背景編譯中：不畫，畫面留著上一格（這次進來還沒畫過時顯示「作戰室準備中」）
    if (this.hubWarm()) {
      if (!this.hubDrawn) this.warmMsg(true, '作戰室準備中…');
      return;
    }
    if (!this.hubDrawn) {
      this.hubDrawn = true;
      this.warmMsg(false);
    }
    if (this.post.enabled && this.hubPipe) this.hubPipe.render(this.menuP(), t);
    else this.renderer.render(this.hubScene, cam);
    // 游標停留的設施：發光輪廓（標籤或模型；淡入淡出）
    const hv = this.state === 'hub' ? this.hubHoverSpot() : null;
    if (hv && hv !== this.hubHvPrev) SFX.aiPlay('hub_holo_hover', 0.3, 1, 0.03, 0.08, null, 'ui');
    this.hubHvPrev = hv;
    if (hv) this.hubOlId = hv;
    this.hubOlK = clamp((this.hubOlK || 0) + (hv ? dt * 6 : -dt * 6), 0, 1);
    const osp = this.hubOlId && R.spots[this.hubOlId];
    if (osp && osp.layer && this.hubOlK > 0)
      this.hubOutline(osp, this.hubOlK * (0.85 + 0.15 * Math.sin(t * 5)));
  },
  // 著色器預熱（docs/perf-threejs-upgrade.md）：作戰室的模型（格納庫的外部素材、機體、指揮室）第一次畫到時才編譯，
  // 一個 0.1～0.4 秒、畫面停住（2026-11-08 量到第一次進作戰室 28 個、6.5 秒）。場景的內容改了（hubGen）就把整個場景
  // 再交給 compileAsync（驅動程式在背景平行編譯，已經編過的直接略過）；完成前回傳 true，hubTick 不畫。
  // 多人與自動化測試（warmAsyncOk 是 false）照舊同步編譯
  hubWarm() {
    if (this.hubWarmBusy) return true;
    if (!this.hubScene || this.hubWarmGen === this.hubGen) return false;
    this.hubWarmGen = this.hubGen;
    const R = this.renderer,
      s = this.hubScene,
      cam = this.hubCamera;
    if (!R || typeof R.compile !== 'function') return false;
    const pipe = this.post.enabled && this.post.ok && this.hubPipe;
    const async = this.warmAsyncOk();
    const ps = [];
    const rt0 = R.getRenderTarget();
    try {
      // render target 要和實際算繪的相同（程式的鍵含輸出的編碼與色調映射）
      R.setRenderTarget(pipe ? pipe.rtScene : null);
      if (async) ps.push(R.compileAsync(s, cam));
      else R.compile(s, cam);
      if (pipe) ps.push(...pipe.warm(async));
    } catch (e) {
      return false; // 預熱失敗：照原本第一次畫到才編譯
    } finally {
      R.setRenderTarget(rt0);
    }
    if (!async) return false;
    const busy = (this.hubWarmBusy = Promise.race([
      Promise.all(ps),
      new Promise((r) => setTimeout(r, 20000)), // 驅動程式一直沒回報完成時（裝置遺失等）
    ]));
    const done = () => {
      if (this.hubWarmBusy !== busy) return;
      this.hubWarmBusy = null;
      this.hubPrime();
      if (this.state !== 'hub' && this.state !== 'brief') this.warmMsg(false);
    };
    busy.then(done, done);
    return true;
  },
  // 編譯完成後（畫面還沒用到這些程式）：整個場景不做視錐剔除、連陰影畫一次到很小的 render target，
  // 陰影的深度材質與 SSAO 法線的變體（compile 編不到）在這時編好、幾何與貼圖上傳（render-setup.js 的 warmPrime）
  hubPrime() {
    const R = this.renderer,
      s = this.hubScene,
      cam = this.hubCamera;
    if (!R || !s || !cam) return;
    const rt = this.primeRT || (this.primeRT = legacyTarget(new THREE.WebGLRenderTarget(4, 4)));
    const off = [];
    s.traverse((o) => {
      if ((o.isMesh || o.isPoints || o.isLine || o.isSprite) && o.frustumCulled) {
        o.frustumCulled = false;
        off.push(o);
      }
    });
    const rt0 = R.getRenderTarget();
    try {
      R.shadowMap.needsUpdate = true;
      R.setRenderTarget(rt);
      R.render(s, cam);
      const pipe = this.post.enabled && this.post.ok && this.hubPipe;
      if (pipe && pipe.ssao && pipe.renderNormals) pipe.renderNormals(pipe.ssao);
    } catch (e) {
      /* 只是預熱 */
    } finally {
      for (const o of off) o.frustumCulled = true;
      R.setRenderTarget(rt0);
      R.shadowMap.needsUpdate = true;
    }
  },
  // 停在標題或存檔畫面時先把作戰室建好、在背景編好著色器（格納庫的外部素材讀好之後；單人），之後第一次進作戰室不用等；
  // 主線有進度時接著把戰略桌的區域地形一塊一塊取樣（每 0.3 秒一塊，瀏覽器存過的直接拿）
  hubPrewarmTick(dt) {
    if (this.hubPre === 'done' || !HA.ready) return;
    if ((this.net && this.net.role) || !this.warmAsyncOk()) return;
    this.hubPreT = (this.hubPreT || 0) + dt;
    if (!this.hubPre) {
      if (this.hubPreT < 1.5) return;
      this.hubPreT = 0;
      this.hubPre = 'q';
      try {
        if (!this.hubScene) {
          this.hubSetup();
          if (!this.hubRoom.rich) {
            hubRoomRich(this.hubRoom);
            this.hubGen++;
          }
          this.hubMechSync();
          this.hubBgSync();
          this.hubWarm();
        }
        if (this.save && Object.keys(this.campStory().done).length) this.hubHoloBuild();
        else this.hubPre = 'done';
      } catch (e) {
        console.warn('作戰室的預先建立', e);
        this.hubPre = 'done';
      }
      return;
    }
    if (this.hubPreT < 0.3) return;
    this.hubPreT = 0;
    if (!this.hubQ.length) this.hubPre = 'done';
    else this.hubQStep();
  },
  // 游標停留中的設施：標籤優先，其次是模型
  hubHoverSpot() {
    return this.hubSpotHover || this.hubSpotHoverM || null;
  },
  // DOM 標籤：委託（光柱頂端）、區域名稱、設施
  hubLabels() {
    const cam = this.hubCamera;
    this.hubScene.updateMatrixWorld();
    const W = innerWidth,
      H = innerHeight;
    const avoid = [],
      placed = [];
    for (const id of ['hubTopL', 'comm']) {
      const el = document.getElementById(id);
      const r = el && el.offsetParent && el.getBoundingClientRect();
      if (r && r.width && r.height && getComputedStyle(el).visibility !== 'hidden') avoid.push(r);
    }
    // edge＝貼著畫面邊緣（設施的標籤：場景裡的位置在畫面外時，停在邊上）
    const place = (el, p, edge) => {
      _v.copy(p).project(cam);
      let x = ((_v.x + 1) / 2) * W,
        y = ((1 - _v.y) / 2) * H;
      if (edge) {
        x = clamp(x, 78, W - 78);
        y = clamp(y, 96, H - 110);
        // 不要躲在左上的「出擊進行中」與通訊框底下（平板等窄一點的畫面會疊到）：移到它們下方
        for (const r of avoid)
          if (x > r.left - 70 && x < r.right + 70 && y < r.bottom + 46) y = r.bottom + 46;
        // 設施的標籤彼此不重疊：碰到先排好的就往下移（標籤寬 140、上緣在 y−40）
        const h = el.offsetHeight || 40;
        for (let k = 0; k < 6; k++) {
          const hit = placed.find((q) => Math.abs(q.x - x) < 144 && Math.abs(q.y - y) < Math.max(h, q.h) + 4);
          if (!hit) break;
          y = hit.y + hit.h + 6;
        }
        placed.push({ x, y, h });
      }
      el.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      el.style.visibility = _v.z < 1 ? '' : 'hidden';
    };
    for (const b of this.hubBeacons || []) {
      b.bc.localToWorld(_v.set(0, b.bc.userData.top, 0));
      place(b.el, _v.clone());
      b.el.classList.toggle('hot', this.hubHover === b.sid);
    }
    for (const info of this.hubReg || []) {
      info.g.localToWorld(_v.set(0, 0, TILE_R * 0.78));
      place(info.el, _v.clone());
    }
    for (const el of document.querySelectorAll('#hubSpots .hubSpot')) {
      const sp = this.hubRoom.spots[el.dataset.spot];
      if (sp) place(el, sp.anchor.clone(), true);
    }
  },
  // 設施的熱點（renderHub 呼叫）：場景裡的名稱標籤，點了＝對應的圖示列按鈕
  hubSpotsUi(sub) {
    const box = document.getElementById('hubSpots');
    box.replaceChildren();
    this.hubSpotNew = {};
    this.hubSpotAvail = [];
    for (const [id, name, btn] of HUB_SPOTS) {
      const b = document.getElementById(btn);
      if (!b || b.style.display === 'none') continue;
      this.hubSpotAvail.push(id);
      const el = document.createElement('button');
      el.className = 'hubSpot';
      el.dataset.spot = id;
      const s = sub[id];
      if (s && s.hot) this.hubSpotNew[id] = 1;
      el.innerHTML = `<b>${escHtml(name)}</b>${s ? `<small class="${s.hot ? 'hot' : ''}">${escHtml(s.t)}</small>` : ''}`;
      el.onclick = () => b.click();
      el.onpointerenter = () => (this.hubSpotHover = id);
      el.onpointerleave = () => this.hubSpotHover === id && (this.hubSpotHover = null);
      box.appendChild(el);
    }
  },
});
