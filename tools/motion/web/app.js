// 動作工坊（docs/motion-workshop-design.md）的網頁：關鍵姿勢 → MotionBricks 補中間 → 擬合到角色骨架 → 預覽 → 輸出。
// 骨架：MECH CORDON 的機甲（mech.js，關節角度格式）或一般的人形 GLB（humanoid.js：Mixamo／VRM／UE…，第 3 期），
// 兩種都經過 rig.spec()（關節、上下限、求值、鏡像、擺姿勢），其他部分不分兩套。
import { Soma, somaBones } from './soma.js';
import { MechRig } from './mech.js';
import { finalClip } from './post.js';
import { PoseEditor } from './pose-edit.js';
import { HumanRig, detectBones, detectByName, SLOTS, OPTIONAL } from './humanoid.js';
import { exportGlb, exportBvh, exportJson, download } from './export.js';
import { rootTrack, rootAt, rootToWorld, footLock } from './foot.js';
import { toBody, detectImage, detectVideo, drawPose } from './pose-photo.js';
import { quality, drawStrip, qualityHtml } from './quality.js';

// 內建的姿勢（姿勢庫裡永遠有的；專案自己存的在伺服器 poses.json）
const MECH_POSES = {
  站立: {},
  蹲低: { drop: [0.55], torso: [-14, 0], ...legs2(55, -100) },
  落地屈膝: { drop: [0.35], torso: [-20, 0], head: [10, 0], ...legs2(38, -70) },
  單膝跪地: {
    drop: [0.95],
    torso: [-8, 0],
    thighR: [80, 0, 4],
    kneeR: [-80, 0],
    footR: [0],
    thighL: [-10, 0, -4],
    kneeL: [-110, 0],
    footL: [70],
  },
  前傾起跑: {
    drop: [0.3],
    torso: [-30, 0],
    head: [20, 0],
    thighR: [40, 0, 0],
    kneeR: [-70],
    footR: [30],
    thighL: [-20, 0, 0],
    kneeL: [-30],
    footL: [50],
  },
};
// 人形 GLB（身體座標的 Euler：x＋＝大腿往前／上身往後，膝往後彎是負的）
const HUMAN_POSES = {
  站立: {},
  蹲低: { drop: [0.55], spine: [-14, 0, 0], ...hLegs(55, -100) },
  落地屈膝: { drop: [0.35], spine: [-20, 0, 0], head: [10, 0, 0], ...hLegs(38, -70) },
  單膝跪地: {
    drop: [0.95],
    spine: [-8, 0, 0],
    thighR: [80, 0, 0],
    kneeR: [-80, 0, 0],
    footR: [0, 0, 0],
    thighL: [-10, 0, 0],
    kneeL: [-110, 0, 0],
    footL: [70, 0, 0],
  },
  雙手放下: { upR: [0, 0, -70], upL: [0, 0, 70] },
};
function hLegs(th, kn) {
  const o = {};
  for (const U of ['R', 'L']) {
    o['thigh' + U] = [th, 0, 0];
    o['knee' + U] = [kn, 0, 0];
    o['foot' + U] = [-(th + kn), 0, 0];
  }
  return o;
}
const builtinPoses = () => (sk && sk.kind === 'human' ? HUMAN_POSES : MECH_POSES);
function legs2(th, kn) {
  const o = {};
  for (const U of ['R', 'L']) {
    o['thigh' + U] = [th, 0, 0];
    o['knee' + U] = [kn];
    o['foot' + U] = [-(th + kn)];
  }
  return o;
}

const $ = (s, r = document) => r.querySelector(s);
const esc = (s) =>
  String(s ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
const MR = MotionRig;
const D2R = Math.PI / 180;

// ───────── 伺服器 ─────────
async function api(url, o = {}) {
  const r = await fetch(url, {
    method: o.method || (o.body ? 'POST' : 'GET'),
    headers: o.body ? { 'Content-Type': 'application/json' } : {},
    body: o.body ? JSON.stringify(o.body) : undefined,
  });
  const j = await r.json().catch(() => ({ error: '伺服器的回覆不是 JSON' }));
  if (!r.ok || j.error) throw new Error(j.error || r.statusText);
  return j;
}
let toastT = 0;
function toast(msg, bad) {
  const t = $('#toast');
  t.textContent = msg;
  t.className = bad ? '' : 'info';
  t.style.display = 'block';
  clearTimeout(toastT);
  toastT = setTimeout(() => (t.style.display = 'none'), bad ? 6000 : 3000);
}
function modal(html, onOk, okText = '確定') {
  const m = $('#modal');
  m.innerHTML = `<div class="box">${html}<div class="act"><button class="btn" data-x>取消</button><button class="btn primary" data-ok>${esc(okText)}</button></div></div>`;
  m.hidden = false;
  const close = () => (m.hidden = true);
  m.querySelector('[data-x]').onclick = close;
  m.querySelector('[data-ok]').onclick = async () => {
    try {
      if ((await onOk(m)) !== false) close();
    } catch (e) {
      toast(e.message, true);
    }
  };
}

// ───────── 狀態 ─────────
const st = {
  proj: localStorage.getItem('mech_cordon_motion_proj') || 'mech_cordon',
  projects: [],
  items: [],
  cur: null, // { motion, result }
  sel: 0, // 選中的關鍵影格
  ph: 0, // 播放的進度 0～1
  playing: false,
  speed: 1,
  mode: 'gen', // 'keys'＝關鍵影格的內插、'gen'＝生成的結果
  dirty: false,
  stale: false, // 改過關鍵影格之後還沒重新生成
  busy: false,
  worker: null,
  sources: null,
  posing: false, // 擺姿勢（選中的關鍵影格）
  cmp: -1, // 並排比較的版本
  poses: {}, // 專案的姿勢庫
};
let soma = null,
  view = null,
  rig = null,
  rig2 = null, // 並排比較的第二台
  pe = null, // 擺姿勢
  sk = null; // 骨架的說明（rig.spec()）

// ───────── 3D 檢視 ─────────
class View {
  constructor(el) {
    this.el = el;
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: true }));
    r.setPixelRatio(Math.min(2, devicePixelRatio));
    el.appendChild(r.domElement);
    const s = (this.scene = new THREE.Scene());
    s.background = new THREE.Color(0x070b10);
    s.add(new THREE.HemisphereLight(0xcfe4ff, 0x30281e, 1.1));
    const sun = new THREE.DirectionalLight(0xffffff, 1.4);
    sun.position.set(12, 30, 18);
    s.add(sun);
    const grid = new THREE.GridHelper(60, 30, 0x2a3a48, 0x18232d);
    s.add(grid);
    this.cam = new THREE.PerspectiveCamera(40, 1, 0.1, 500);
    this.cam.position.set(18, 11, 24);
    this.ctl = new THREE.OrbitControls(this.cam, r.domElement);
    this.ctl.target.set(0, 5, 0);
    this.ctl.update();
    this.skel = new THREE.Group(); // 人體骨架（生成的這一格）
    this.ghost = new THREE.Group(); // 目標姿勢（關鍵影格解出來的人體）
    s.add(this.skel, this.ghost);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
  }
  resize() {
    const w = this.el.clientWidth,
      h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.cam.aspect = w / h;
    this.cam.updateProjectionMatrix();
  }
  render() {
    this.renderer.render(this.scene, this.cam);
  }
}
// 人體骨架的線（Z 朝上的世界位置 → three 的 Y 朝上；縮放到機甲的大小、轉到機甲的正面）
function drawSkel(group, pos, color, place) {
  if (!pos) {
    group.visible = false;
    return;
  }
  group.visible = true;
  let ln = group.userData.ln;
  const B = somaBones(soma);
  if (!ln) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(B.length * 6), 3));
    ln = new THREE.LineSegments(
      g,
      new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }),
    );
    ln.renderOrder = 5;
    group.add(ln);
    group.userData.ln = ln;
  }
  const a = ln.geometry.attributes.position.array;
  const h = pos[soma.ix.Hips];
  B.forEach(([p, j], i) => {
    for (const [n, q] of [
      [0, pos[p]],
      [1, pos[j]],
    ]) {
      // 水平方向以髖為中心（原地），高度照原本
      const x = q[0] - h[0],
        y = q[1] - h[1],
        z = q[2];
      a[i * 6 + n * 3] = x;
      a[i * 6 + n * 3 + 1] = z;
      a[i * 6 + n * 3 + 2] = -y;
    }
  });
  ln.geometry.attributes.position.needsUpdate = true;
  group.scale.setScalar(place.k);
  group.rotation.y = place.yaw;
  group.position.copy(place.off);
}

// ───────── 片段 ─────────
// 工坊的動作 → 片段物件（每次新建一個，clipPose 的快取不會用到舊的）
const clipOf = (m) => ({
  name: m.name,
  T: m.T,
  keys: m.keys.map((k) => ({ t: k.t, e: k.e || 'io', p: k.p })),
});
function poseAt(ph) {
  const m = st.cur && st.cur.motion;
  if (!m) return null;
  if (st.mode === 'gen' && st.cur.result && st.cur.result.clip)
    return sk.pose(finalOf(st.cur.result).clip, ph);
  return sk.pose(clipOf(m), ph);
}
// 生成的版本 → 套上遮罩、上下限之後的片段（依設定快取）
const finCache = new WeakMap();
function finalOf(res) {
  const m = st.cur.motion,
    g = m.gen || {};
  const key = JSON.stringify([sk.kind, g.mask || {}, g.clamp !== false, m.edit || 0, !!g.loop, !!g.footLock]);
  const c = finCache.get(res);
  if (c && c.key === key) return c.v;
  const v = bare(() => {
    const v = finalClip(sk, res.clip, clipOf(m), { mask: g.mask, clamp: g.clamp !== false });
    // 腳底鎖定：著地的期間腳不滑
    if (g.footLock && res.contacts) {
      const fl = footLock(rig, sk, v.clip, res.contacts, res.root, res.k || 1);
      v.clip = fl.clip;
      v.slide = [fl.slide0, fl.slide1];
    }
    // 循環：最後一格＝第一格（接回去沒有跳動）
    if (res.loop) {
      const ks = v.clip.keys;
      ks[ks.length - 1] = { ...ks[ks.length - 1], p: JSON.parse(JSON.stringify(ks[0].p)) };
      v.clip.loop = true;
    }
    if (res.root) v.clip.rootPath = res.root.map((r, i) => [v.clip.keys[i] ? v.clip.keys[i].t : 1, ...r]);
    try {
      v.q = quality(rig, sk, v.clip, res.clip, res);
    } catch (e) {
      v.q = null;
    }
    return v;
  });
  finCache.set(res, { key, v });
  return v;
}
// 量測、擬合、修整時角色要在原點（預覽顯示位移時會搬動 root）
function bare(fn) {
  const ps = [rig, rig2].filter(Boolean).map((r) => [r, r.root.position.clone(), r.root.rotation.y]);
  for (const [r] of ps) {
    r.root.position.set(0, 0, 0);
    r.root.rotation.y = 0;
    r.root.updateMatrixWorld(true);
  }
  try {
    return fn();
  } finally {
    for (const [r, p, y] of ps) {
      r.root.position.copy(p);
      r.root.rotation.y = y;
      r.root.updateMatrixWorld(true);
    }
  }
}
// 弧度的姿勢 → 片段的度數（只取有寫的關節）
function toDeg(P) {
  const out = {};
  for (const j in P)
    out[j] =
      j === 'drop' || j === 'root' ? P[j].map((x) => +x.toFixed(3)) : P[j].map((x) => +(x / D2R).toFixed(1));
  return out;
}

// ───────── 生成 ─────────
// 關鍵影格 → 人體姿勢（執行時的座標）；k.root＝[前, 右, 轉向（度）] 的根節點路線（人體尺度的公尺）
// 循環：最後一個關鍵影格的目標＝第一個姿勢＋步幅（m.gen.stride）
function keyPoses(m) {
  const clip = clipOf(m);
  const g = m.gen || {};
  return bare(() => {
    const base = m.keys.map((k) => {
      rig.apply(sk.pose(clip, k.t));
      return soma.solve(rig.measure());
    });
    const at = (pose, r) => soma.withRoot(pose, r[0] || 0, r[1] || 0, ((r[2] || 0) * Math.PI) / 180);
    const out = base.map((p, i) => at(p, m.keys[i].root || []));
    if (g.loop && out.length >= 2) {
      const r0 = m.keys[0].root || [],
        sd = g.stride || [];
      out[out.length - 1] = at(
        base[0],
        [0, 1, 2].map((n) => (r0[n] || 0) + (sd[n] || 0)),
      );
    }
    return out;
  });
}
// 版本的做法：time＝照關鍵影格的時間（或照設定）、long＝每段多 2 個 token、auto＝模型自己選
const VARIANTS = { time: '照設定', long: '每段長一點（+2 token）', auto: '模型自己選長度' };
async function generate(variants) {
  const m = st.cur.motion;
  if (m.keys.length < 2) return toast('至少要兩個關鍵影格', true);
  st.busy = true;
  renderSide();
  try {
    const poses = keyPoses(m);
    const made = [];
    for (const vk of variants || ['time']) made.push(await genOne(m, poses, vk));
    // 關鍵影格改過（過期）時舊的版本全部換掉，否則加在後面
    if (st.stale || !st.cur.versions) st.cur.versions = [];
    // 同一種做法的舊版本換掉（關鍵影格沒改時結果相同）
    st.cur.versions = st.cur.versions.filter((v) => !made.some((x) => x.label === v.label));
    st.cur.versions.push(...made);
    while (st.cur.versions.length > 6) st.cur.versions.shift();
    st.cur.pick = st.cur.versions.length - made.length;
    st.cur.result = st.cur.versions[st.cur.pick];
    st.cmp = made.length > 1 ? st.cur.pick + 1 : -1;
    st.stale = false;
    st.mode = 'gen';
    st.posing = false;
    st.dirty = true;
    await save(true);
    const r = st.cur.result;
    toast(`生成完成：${made.length} 個版本・${r.frames.length} 格、推論 ${r.ms} ms、擬合誤差 ${r.err}`);
  } catch (e) {
    toast('生成失敗：' + e.message, true);
  } finally {
    st.busy = false;
    renderAll();
  }
}
async function genOne(m, poses, vk) {
  {
    const g = m.gen || {};
    // 每段的長度：有指定的照指定；「照時間」時依兩個關鍵影格的間隔（×放慢）換算 token（每個 4 格、30 Hz）
    const tokSeg = m.keys.slice(1).map((k, i) => {
      if (vk === 'auto') return null;
      const add = vk === 'long' ? 2 : 0;
      if (k.tok) return [Math.min(16, k.tok + add)];
      if (g.byTime === false)
        return g.tok && g.tok.length && add ? g.tok.map((x) => Math.min(16, x + add)) : null;
      const sec = (k.t - m.keys[i].t) * m.T * (g.ts || 1);
      return [Math.max(6, Math.min(16, Math.round((sec * soma.hz) / soma.P4) + add))];
    });
    // 轉場：從 A 的最後 4 格接下去，目標放到 A 結束的位置與朝向
    let ctx = null,
      targets = poses.slice(1);
    if (m.trans && m.trans.a) {
      const A = await loadResult(m.trans.a);
      if (!A) throw new Error(`轉場的來源「${m.trans.a}」還沒有生成`);
      ctx = A.frames.slice(-soma.P4);
      const end = ctx[ctx.length - 1];
      const dh = soma.heading(end) - soma.heading(soma.refPose());
      targets = targets.map((t) => soma.place(t, end[0][0], end[0][1], dh));
    }
    const r = await api(`/api/motion/gen?p=${st.proj}`, {
      body: {
        start: ctx ? undefined : poses[0],
        ctx: ctx || undefined,
        targets,
        tok: vk !== 'auto' && g.tok && g.tok.length ? g.tok : null,
        tokSeg,
        correct: g.correct !== false,
      },
    });
    const pos = r.frames.map((f) => soma.world(f));
    const fit = bare(() =>
      rig.fit(pos, soma.refPos(), {
        names: soma.names,
        hz: soma.hz,
        keysT: m.keys.map((k) => k.t),
        seg: r.seg,
        T: m.T,
        ts: g.ts || 1,
        warp: g.warp !== false,
        name: m.name,
      }),
    );
    return {
      root: rootTrack(pos, soma.ix),
      loop: !!g.loop,
      label: VARIANTS[vk],
      frames: r.frames,
      seg: r.seg,
      contacts: r.contacts,
      ms: r.ms,
      clip: fit.clip,
      err: +fit.err.toFixed(4),
      errs: fit.errs.map((e) => +e.toFixed(4)),
      k: fit.k,
      t: Date.now(),
      targets: poses,
    };
  }
}

// 別的動作的生成結果（轉場用）
async function loadResult(id) {
  const r = await api(`/api/motion/motion?p=${st.proj}&id=${encodeURIComponent(id)}`);
  const R = r.result;
  if (!R) return null;
  return R.versions ? R.versions[Math.min(R.pick || 0, R.versions.length - 1)] : R;
}

// ───────── 存讀 ─────────
async function loadList() {
  const r = await api(`/api/motion/motions?p=${st.proj}`);
  st.items = r.items;
  renderList();
}
async function open(id) {
  if (st.dirty && st.cur && !(await confirmAsync('目前的動作還沒儲存，要放棄修改嗎？'))) return;
  const r = await api(`/api/motion/motion?p=${st.proj}&id=${encodeURIComponent(id)}`);
  const R = r.result;
  const versions = R ? (R.versions ? R.versions : [R]) : null;
  const pick = R && R.versions ? Math.min(R.pick || 0, versions.length - 1) : 0;
  st.cur = { motion: r.motion, versions, pick, result: versions ? versions[pick] : null };
  st.cmp = -1;
  st.posing = false;
  st.sel = 0;
  st.ph = 0;
  st.mode = r.result ? 'gen' : 'keys';
  st.dirty = false;
  st.stale = !!(st.cur.result && st.cur.result.t < (r.motion.edit || 0));
  location.hash = `${st.proj}/${id}`;
  renderAll();
}
function confirmAsync(msg) {
  return new Promise((res) => {
    modal(`<p>${esc(msg)}</p>`, () => res(true));
    $('#modal [data-x]').addEventListener('click', () => res(false));
  });
}
async function save(withResult) {
  const c = st.cur;
  if (!c) return;
  await api(`/api/motion/motion?p=${st.proj}&id=${encodeURIComponent(c.motion.id)}`, {
    method: 'PUT',
    body: {
      motion: c.motion,
      result: withResult && c.versions ? { pick: c.pick, versions: c.versions } : undefined,
    },
  });
  st.dirty = false;
  await loadList();
}
function edited() {
  st.dirty = true;
  st.stale = !!st.cur.result;
  st.cur.motion.edit = Date.now();
  if (st.stale) st.mode = 'keys';
}

// ───────── 從照片／影片取姿勢（第 5 期） ─────────
// 身體座標的骨頭方向（照片抓到的）→ 角色骨架的姿勢（度）；照片看不到的部位照 base（目前的關鍵影格）
function poseFromBody(b, base, mirror) {
  return bare(() => {
    rig.apply(sk.toRad(base || {}));
    const full = { ...rig.measure(), ...b };
    const w = soma.world(soma.solve(full));
    const f = rig.fit([w, w], soma.refPos(), {
      names: soma.names,
      hz: soma.hz,
      keysT: [0, 1],
      seg: [1],
      T: 1,
      ts: 1,
      warp: false,
      name: 'photo',
    });
    rig.zero();
    let p = f.clip.keys[0].p;
    if (mirror) p = toDeg(sk.mirror(sk.toRad(p)));
    // 只留關鍵影格會寫的關節（和其他關鍵影格同一種格式）
    return JSON.parse(JSON.stringify(p));
  });
}
function photoDialog() {
  const m = st.cur.motion;
  modal(
    `<h3>從照片／影片取姿勢</h3>
    <p class="dim">照片＝選中的關鍵影格（第 ${st.sel + 1} 個）換成照片的姿勢；影片＝每隔幾秒取一個關鍵影格，取代這個動作的關鍵影格。
    全身入鏡、側面或斜前方拍比較準；看不到的手腳照原本的姿勢。</p>
    <div class="kv"><span>檔案</span><input type="file" id="phFile" accept="image/*,video/*" />
      <span>鏡像</span><label class="ck"><input type="checkbox" id="phMirror" /> 左右對調（自拍、鏡子裡的）</label>
      <span>影片間隔</span><input type="number" id="phStep" step="0.1" min="0.2" value="0.5" title="秒" />
    </div>
    <canvas id="phCv" style="max-width:100%;margin-top:6px;display:block"></canvas>
    <p class="dim" id="phMsg"></p>`,
    async (box) => {
      const got = box._got;
      if (!got) throw new Error('先選一張照片或一段影片');
      const mirror = $('#phMirror', box).checked;
      if (got.kind === 'image') {
        const k = m.keys[st.sel];
        k.p = poseFromBody(got.b, k.p, mirror);
        toast(
          `第 ${st.sel + 1} 個關鍵影格換成照片的姿勢${got.miss.length ? '（看不到：' + got.miss.join('、') + '）' : ''}`,
        );
      } else {
        const fr = got.frames;
        if (fr.length < 2) throw new Error('影片裡抓到人的格太少');
        const t0 = fr[0].t,
          span = Math.max(0.2, fr[fr.length - 1].t - t0);
        let prev = m.keys[0] ? m.keys[0].p : {};
        m.keys = fr.map((x) => {
          const { b } = toBody(x.wl);
          prev = poseFromBody(b, prev, mirror);
          return { t: +((x.t - t0) / span).toFixed(4), e: 'lin', p: prev };
        });
        m.T = +span.toFixed(2);
        m.from = 'video';
        st.sel = 0;
        toast(`從影片取了 ${m.keys.length} 個關鍵影格（${m.T} 秒）`);
      }
      edited();
      renderAll();
    },
    '套用',
  );
  const box = $('#modal');
  $('#phFile').onchange = async () => {
    const file = $('#phFile').files[0];
    if (!file) return;
    const msg = $('#phMsg'),
      cv = $('#phCv');
    box._got = null;
    try {
      if (file.type.startsWith('video/')) {
        msg.textContent = '抓影片的每一格…';
        const step = Math.max(0.1, +$('#phStep').value || 0.5);
        const r = await detectVideo(
          file,
          step,
          (u) => (msg.textContent = `抓影片的每一格… ${Math.round(u * 100)}%`),
        );
        box._got = { kind: 'video', frames: r.frames };
        msg.textContent = `影片 ${r.dur.toFixed(1)} 秒：抓到人的 ${r.frames.length} 格`;
        cv.width = 0;
      } else {
        const img = new Image();
        img.src = URL.createObjectURL(file);
        await img.decode();
        msg.textContent = '找人…';
        const d = await detectImage(img);
        drawPose(cv, img, d && d.lm);
        if (!d) return (msg.textContent = '照片裡找不到人');
        const { b, miss } = toBody(d.wl);
        box._got = { kind: 'image', b, miss };
        msg.textContent = '抓到了' + (miss.length ? '；看不到：' + miss.join('、') + '（照原本的姿勢）' : '');
      }
    } catch (e) {
      msg.textContent = '失敗：' + e.message;
    }
  };
}

// ───────── 新的動作 ─────────
async function newMotion() {
  if (!st.sources) st.sources = (await api('/api/motion/sources')).mbsrc;
  const groups = [];
  if (sk && sk.kind === 'mech') {
    const g = MR.sources();
    groups.push(
      ['flair', '遊戲：情境動作（flair-clips）', g.flair],
      ['melee', '遊戲：近戰招式', g.melee],
      ['mb', '遊戲：MotionBricks 片段（mb-clips）', g.mb],
    );
    for (const f in st.sources)
      if (!st.sources[f].error) groups.push(['src:' + f, `手寫檔：scripts/mb-src/${f}.js`, st.sources[f]]);
  }
  const opt = (k, c) =>
    `<option value="${esc(k)}">${esc(k)}${c && c.name ? '　' + esc(c.name) : ''}</option>`;
  const mine = st.items
    .map((x) => `<option value="${esc(x.id)}">${esc(x.id)}　${esc(x.name)}</option>`)
    .join('');
  modal(
    `<h3>新的動作</h3><div class="kv">
      <span>代號</span><input id="nmId" placeholder="英數字，例如 getUp" />
      <span>名稱</span><input id="nmName" placeholder="例如 受身後爬起" />
      <span>來源</span><select id="nmSrc"><option value="">空白（站立→站立）</option>${
        st.items.length
          ? '<option value="@trans">轉場：A 的結尾 → B 的開頭</option><option value="@chain">動作串：幾個動作依序接起來</option>'
          : ''
      }${groups.map(([k, n]) => `<option value="${esc(k)}">${esc(n)}</option>`).join('')}</select>
      <span data-f="clip">片段</span><select id="nmClip" data-f="clip"></select>
      <span data-f="trans" hidden>A → B</span><span class="sl" data-f="trans" hidden><select id="nmA">${mine}</select><select id="nmB">${mine}</select></span>
      <span data-f="chain" hidden>依序</span><input id="nmChain" data-f="chain" hidden placeholder="代號用逗號隔開，例如 idle,run,stop" />
      <span data-f="chain" hidden>接縫（秒）</span><input id="nmGap" data-f="chain" hidden type="number" step="0.05" value="0.4" />
    </div><p class="dim">來源的關鍵影格會複製過來（之後改的是這個動作自己的，不影響遊戲）。</p>`,
    async (m) => {
      const id = $('#nmId', m).value.trim();
      if (!/^[A-Za-z0-9_-]{1,48}$/.test(id)) throw new Error('代號只能用英數字、- 與 _');
      if (st.items.some((x) => x.id === id)) throw new Error('已經有這個代號');
      const gk = $('#nmSrc', m).value,
        ck = $('#nmClip', m).value;
      let mo = { id, name: $('#nmName', m).value.trim() || id, T: 1.2, keys: [] };
      const grp = groups.find((x) => x[0] === gk);
      const c = grp && grp[2][ck];
      const getM = async (x) =>
        (await api(`/api/motion/motion?p=${st.proj}&id=${encodeURIComponent(x)}`)).motion;
      if (gk === '@trans') {
        // 轉場：第一格＝A 生成結果的最後一格（顯示用；生成時從 A 的最後 4 格接下去），第二格＝B 的第一個關鍵影格
        const a = $('#nmA', m).value,
          b = $('#nmB', m).value;
        const A = await loadResult(a);
        if (!A) throw new Error(`「${a}」還沒有生成，轉場要從它的生成結果接下去`);
        const B = await getM(b);
        const ak = A.clip.keys[A.clip.keys.length - 1];
        mo.T = 0.8;
        mo.keys = [
          { t: 0, e: 'io', p: JSON.parse(JSON.stringify(ak.p)) },
          { t: 1, e: 'io', p: JSON.parse(JSON.stringify(B.keys[0].p)) },
        ];
        mo.trans = { a, b };
        mo.from = `trans:${a}>${b}`;
      } else if (gk === '@chain') {
        // 動作串：成員的關鍵影格依序排上去，成員之間留接縫（模型補過渡）
        const ids = $('#nmChain', m)
          .value.split(/[,\s]+/)
          .filter(Boolean);
        if (ids.length < 2) throw new Error('動作串至少要兩個動作');
        const gap = Math.max(0.1, +$('#nmGap', m).value || 0.4);
        const ms = [];
        for (const x of ids) {
          if (!st.items.some((y) => y.id === x)) throw new Error(`沒有這個動作：${x}`);
          ms.push(await getM(x));
        }
        const total = ms.reduce((a, x) => a + x.T, 0) + gap * (ms.length - 1);
        let o = 0;
        mo.keys = [];
        mo.chain = [];
        for (const x of ms) {
          mo.chain.push({ id: x.id, name: x.name, t0: o / total, t1: (o + x.T) / total });
          for (const k of x.keys)
            mo.keys.push({
              t: +((o + k.t * x.T) / total).toFixed(4),
              e: k.e || 'io',
              p: JSON.parse(JSON.stringify(k.p)),
              root: k.root,
            });
          o += x.T + gap;
        }
        mo.T = +total.toFixed(3);
        mo.from = 'chain:' + ids.join(',');
      } else if (c) {
        mo.T = c.T || 1;
        mo.keys = c.keys.map((k) => ({ t: k.t, e: k.e || 'io', p: JSON.parse(JSON.stringify(k.p)) }));
        mo.from = `${gk}:${ck}`;
      } else {
        mo.keys = [
          { t: 0, e: 'io', p: {} },
          { t: 1, e: 'io', p: {} },
        ];
      }
      mo.gen = { tok: null, warp: true, ts: 1, correct: true };
      st.cur = { motion: mo, result: null };
      st.sel = 0;
      st.ph = 0;
      st.mode = 'keys';
      await save(false);
      location.hash = `${st.proj}/${id}`;
      renderAll();
    },
    '建立',
  );
  const fill = () => {
    const gk = $('#nmSrc').value;
    const grp = groups.find((x) => x[0] === gk);
    $('#nmClip').innerHTML = grp
      ? Object.keys(grp[2])
          .map((k) => opt(k, grp[2][k]))
          .join('')
      : '';
    $('#nmClip').disabled = !grp;
    for (const el of $('#modal').querySelectorAll('[data-f]'))
      el.hidden = el.dataset.f === 'clip' ? gk === '@trans' || gk === '@chain' : el.dataset.f !== gk.slice(1);
  };
  $('#nmSrc').onchange = fill;
  fill();
}

// ───────── 畫面 ─────────
function renderList() {
  $('#list').innerHTML = st.items.length
    ? st.items
        .map(
          (x) =>
            `<div class="item${st.cur && st.cur.motion.id === x.id ? ' sel' : ''}" data-id="${esc(x.id)}"><div><div class="nm">${esc(x.name)}</div><div class="st dim">${esc(x.id)}・${x.keys} 個關鍵影格${x.gen ? '・已生成' : ''}</div></div></div>`,
        )
        .join('')
    : '<p class="dim">還沒有動作</p>';
  for (const el of $('#list').querySelectorAll('.item'))
    el.onclick = () => open(el.dataset.id).catch((e) => toast(e.message, true));
}
function renderHeader() {
  $('#projSel').innerHTML = st.projects
    .map((p) => `<option value="${esc(p.id)}"${p.id === st.proj ? ' selected' : ''}>${esc(p.name)}</option>`)
    .join('');
  const w = st.worker || {};
  const chip = w.ready
    ? '<span class="chip ok">推論：就緒</span>'
    : w.starting
      ? '<span class="chip run">推論：啟動中…</span>'
      : w.err
        ? `<span class="chip bad" title="${esc(w.err)}">推論：錯誤</span>`
        : '<span class="chip">推論：未啟動</span>';
  const gj = st.gpuJob
    ? `<span class="chip run" title="機甲設計圖／模型工坊的工作">顯示卡：${esc(st.gpuJob.name || st.gpuJob.type || '工作中')}</span>`
    : '';
  $('#hdStatus').innerHTML = chip + gj + (st.fake ? '<span class="chip">假推論（測試）</span>' : '');
}
function renderMain() {
  const c = st.cur;
  if (st.rigSetup || !sk) return renderRigSetup();
  if (!c) {
    $('#main').innerHTML = '<p class="dim">左邊選一個動作，或建立新的動作。</p>';
    return;
  }
  const m = c.motion;
  $('#main').innerHTML = `
  <div class="row"><input id="mName" value="${esc(m.name)}" style="flex:1" />${sk.kind === 'human' ? '<button id="btnRig" class="btn">角色骨架</button>' : ''}
    <button id="btnSave" class="btn">儲存</button><button id="btnDel" class="btn danger">刪除</button></div>
  <div class="mwrap">
    <div>
      <div class="vp" id="vp"><div class="vTools">
        <label><input type="checkbox" id="vMech" checked /> ${sk.kind === 'human' ? '角色' : '機甲'}</label>
        <label><input type="checkbox" id="vSkel" checked /> 人體骨架</label>
        <label><input type="checkbox" id="vGhost" /> 目標姿勢</label>
        <label title="生成的根節點路線（模型自己走的位移）"><input type="checkbox" id="vRoot" /> 位移</label>
        ${sk.kind === 'mech' ? '<label><input type="checkbox" id="vWpn" /> 武器</label>' : ''}
        <label><select id="vPlace"><option value="side">並排</option><option value="over">重疊</option></select></label>
      </div><div class="vInfo" id="vInfo"></div></div>
      <div class="play">
        <button id="btnPlay" class="btn small">▶</button>
        <input type="range" id="scrub" min="0" max="1000" value="0" />
        <select id="speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="1" selected>1×</option></select>
        <div class="seg" id="modeSeg"><button data-m="keys">關鍵影格</button><button data-m="gen">生成</button></div>
      </div>
      <div class="tl" id="tl"></div>
      <canvas id="qStrip" class="qStrip" title="每格的品質：綠＝好、黃＝注意、紅＝嚴重（修整的統計列出各項）"></canvas>
      <div class="row">
        <button id="btnAddKey" class="btn small" title="在目前的時間加一個關鍵影格（姿勢＝目前畫面上的）">＋ 關鍵影格</button>
        <button id="btnDelKey" class="btn small">刪除選中的</button>
        <button id="btnMirror" class="btn small" title="選中的關鍵影格左右鏡像">左右鏡像</button>
        <button id="btnPhoto" class="btn small" title="從照片取選中的關鍵影格的姿勢，或從影片取一串關鍵影格（MediaPipe Pose）">照片／影片</button>
        <button id="btnPose" class="btn small${st.posing ? ' primary' : ''}" title="在 3D 裡擺選中的關鍵影格的姿勢">${st.posing ? '擺姿勢中（點這裡結束）' : '擺姿勢'}</button>
        <span class="dim" id="keyInfo"></span>
      </div>
    </div>
    <div class="side" id="side"></div>
  </div>`;
  if ($('#btnRig'))
    $('#btnRig').onclick = () => {
      st.rigSetup = true;
      renderMain();
    };
  $('#mName').oninput = () => {
    m.name = $('#mName').value;
    st.dirty = true;
  };
  $('#btnSave').onclick = () =>
    save(true).then(
      () => toast('已儲存'),
      (e) => toast(e.message, true),
    );
  $('#btnDel').onclick = () =>
    modal(
      `<p>刪除動作「${esc(m.name)}」？（生成的結果也一起刪）</p>`,
      async () => {
        await api(`/api/motion/motion?p=${st.proj}&id=${encodeURIComponent(m.id)}`, { method: 'DELETE' });
        st.cur = null;
        st.dirty = false;
        location.hash = '';
        await loadList();
        renderAll();
      },
      '刪除',
    );
  mountView();
  attachRigs();
  pe.setOn(st.posing);
  if ($('#vWpn'))
    $('#vWpn').onchange = () => (rig.showWeapons($('#vWpn').checked), rig2.showWeapons($('#vWpn').checked));
  $('#btnPose').onclick = () => {
    st.posing = !st.posing;
    if (st.posing) {
      st.mode = 'keys';
      st.playing = false;
      st.ph = m.keys[st.sel].t;
    }
    renderMain();
  };
  $('#btnPlay').onclick = () => {
    st.playing = !st.playing;
    if (st.playing && st.ph >= 1) st.ph = 0;
    $('#btnPlay').textContent = st.playing ? '⏸' : '▶';
  };
  $('#scrub').oninput = () => {
    st.ph = +$('#scrub').value / 1000;
    st.playing = false;
    $('#btnPlay').textContent = '▶';
  };
  $('#speed').onchange = () => (st.speed = +$('#speed').value);
  for (const b of $('#modeSeg').querySelectorAll('button'))
    b.onclick = () => {
      if (b.dataset.m === 'gen' && !c.result) return toast('還沒有生成的結果', true);
      st.mode = b.dataset.m;
      renderModes();
    };
  $('#btnAddKey').onclick = () => {
    const P = sk.pose(clipOf(m), st.ph);
    const t = +st.ph.toFixed(4);
    if (m.keys.some((k) => Math.abs(k.t - t) < 0.005)) return toast('這個時間已經有關鍵影格', true);
    m.keys.push({ t, e: 'io', p: toDeg(P) });
    m.keys.sort((a, b) => a.t - b.t);
    st.sel = m.keys.findIndex((k) => k.t === t);
    edited();
    renderAll();
  };
  $('#btnDelKey').onclick = () => {
    if (m.keys.length <= 2) return toast('至少要留兩個關鍵影格', true);
    m.keys.splice(st.sel, 1);
    st.sel = Math.max(0, st.sel - 1);
    edited();
    renderAll();
  };
  $('#btnPhoto').onclick = () => photoDialog();
  $('#btnMirror').onclick = () => {
    const k = m.keys[st.sel];
    k.p = toDeg(sk.mirror(sk.toRad(k.p)));
    edited();
    renderAll();
  };
  renderTimeline();
  renderModes();
  renderSide();
}
function renderModes() {
  for (const b of $('#modeSeg').querySelectorAll('button')) b.classList.toggle('on', b.dataset.m === st.mode);
}
function renderTimeline() {
  const m = st.cur.motion,
    r = st.cur.result;
  const tl = $('#tl');
  let h = '';
  for (let i = 1; i < m.keys.length; i++) {
    const a = m.keys[i - 1].t,
      b = m.keys[i].t;
    const n = r && !st.stale && r.seg ? r.seg[i - 1] : null;
    const tk = m.keys[i].tok;
    h += `<div class="seg${n ? ' has' : ''}" data-i="${i}" style="left:${a * 100}%;width:${(b - a) * 100}%" title="第 ${i} 段：${tk ? tk + ' 個 token' : '自動'}（點一下改）">${n ? n + ' 格' : ''}${tk ? '・' + tk : ''}</div>`;
  }
  h += m.keys
    .map(
      (k, i) =>
        `<div class="key${i === st.sel ? ' sel' : ''}" data-i="${i}" style="left:${k.t * 100}%"></div>`,
    )
    .join('');
  h += '<div class="cur" id="tlCur"></div>';
  tl.innerHTML = h;
  for (const el of tl.querySelectorAll('.key')) {
    el.onpointerdown = (e) => {
      e.preventDefault();
      const i = +el.dataset.i;
      st.sel = i;
      st.ph = m.keys[i].t;
      st.playing = false;
      const W = tl.getBoundingClientRect();
      const lo = i > 0 ? m.keys[i - 1].t + 0.01 : 0,
        hi = i < m.keys.length - 1 ? m.keys[i + 1].t - 0.01 : 1;
      const first = i === 0 || i === m.keys.length - 1;
      let moved = false;
      const mv = (ev) => {
        if (first) return; // 頭尾固定在 0 與 1
        const t = Math.min(hi, Math.max(lo, (ev.clientX - W.left) / W.width));
        m.keys[i].t = +t.toFixed(4);
        st.ph = m.keys[i].t;
        el.style.left = t * 100 + '%';
        moved = true;
      };
      const up = () => {
        removeEventListener('pointermove', mv);
        removeEventListener('pointerup', up);
        if (moved) edited();
        renderTimeline();
        renderSide();
      };
      addEventListener('pointermove', mv);
      addEventListener('pointerup', up);
      renderTimeline();
      renderSide();
    };
  }
  for (const el of tl.querySelectorAll('.seg'))
    el.onclick = () => {
      const k = m.keys[+el.dataset.i];
      const cur = k.tok || 0;
      modal(
        `<h3>第 ${el.dataset.i} 段的長度</h3><p class="dim">MotionBricks 每段 6～16 個 token（每個 4 格，30 Hz）；自動＝照右邊「每段長度」的設定。時間對齊開著時，格數會壓回關鍵影格的時間。</p>
        <select id="tokSel"><option value="0">自動</option>${[6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16]
          .map(
            (n) =>
              `<option value="${n}"${n === cur ? ' selected' : ''}>${n}（約 ${((n * 4) / 30).toFixed(2)} 秒）</option>`,
          )
          .join('')}</select>`,
        () => {
          const v = +$('#tokSel').value;
          if (v) k.tok = v;
          else delete k.tok;
          edited();
          renderAll();
        },
      );
    };
  tl.onpointerdown = (e) => {
    if (e.target !== tl) return;
    const W = tl.getBoundingClientRect();
    st.ph = Math.min(1, Math.max(0, (e.clientX - W.left) / W.width));
    st.playing = false;
  };
}
function renderSide() {
  const side = $('#side');
  if (!side || !st.cur) return;
  const m = st.cur.motion,
    r = st.cur.result,
    g = (m.gen = m.gen || {});
  const k = m.keys[st.sel];
  const tokTxt = g.tok && g.tok.length ? g.tok.join(',') : '';
  side.innerHTML = `
  <div class="panel"><h3>生成</h3><div class="kv">
    <span>長度（秒）</span><input id="gT" type="number" step="0.05" min="0.2" max="20" value="${m.T}" />
    <span>每段長度</span><label class="ck"><input type="checkbox" id="gByTime"${g.byTime !== false ? ' checked' : ''} /> 照關鍵影格的時間（6～16 個 token）</label>
    <span>token</span><input id="gTok" placeholder="不照時間時：空白＝模型自己選（8～14）；例如 6,7" value="${esc(tokTxt)}" />
    <span>時間對齊</span><label class="ck"><input type="checkbox" id="gWarp"${g.warp !== false ? ' checked' : ''} /> 每段壓回關鍵影格的時間</label>
    <span>放慢</span><input id="gTs" type="number" step="0.05" min="0.3" max="4" value="${g.ts || 1}" />
    <span>結尾對準</span><label class="ck"><input type="checkbox" id="gCorr"${g.correct !== false ? ' checked' : ''} /> 每段結尾修正到目標姿勢</label>
    <span>循環</span><label class="ck"><input type="checkbox" id="gLoop"${g.loop ? ' checked' : ''} /> 最後一個關鍵影格接回第一個姿勢</label>
    ${g.loop ? `<span>步幅</span><span class="sl">${[0, 1, 2].map((n) => `<input type="number" class="gSd" data-n="${n}" step="${n === 2 ? 5 : 0.05}" value="${(g.stride || [])[n] || 0}" title="${['往前（公尺）', '往右（公尺）', '轉向（度，＋左轉）'][n]}" />`).join('')}</span>` : ''}
  </div>
  <div class="row" style="margin-top:8px"><button id="btnGen" class="btn primary" style="flex:1"${st.busy ? ' disabled' : ''}>${st.busy ? '生成中…' : '生成'}</button><button id="btnGen3" class="btn" title="同樣的關鍵影格用三種長度各生成一次，並排挑一個"${st.busy ? ' disabled' : ''}>三個版本</button></div>
  <div class="stat" id="genStat">${
    r
      ? `${st.stale ? '<span class="stale">關鍵影格改過了，要重新生成</span>\n' : ''}${r.frames.length} 格（${(r.frames.length / soma.hz).toFixed(2)} 秒）・每段 ${r.seg.join('／')}\n推論 ${r.ms} ms・擬合誤差 ${r.err}\n片段長度 ${r.clip.T.toFixed(2)} 秒`
      : '還沒有生成'
  }</div></div>
  ${
    st.cur.versions && st.cur.versions.length
      ? `<div class="panel"><h3>版本</h3><div class="vers">${st.cur.versions
          .map(
            (v, i) =>
              `<label class="ck"><input type="radio" name="ver" value="${i}"${i === st.cur.pick ? ' checked' : ''} /> ${i + 1}. ${esc(v.label || '')}・${v.frames.length} 格・誤差 ${v.err}</label>`,
          )
          .join('')}</div>
      <div class="kv"><span>並排比較</span><select id="cmpSel"><option value="-1">不比較</option>${st.cur.versions
        .map(
          (v, i) =>
            `<option value="${i}"${i === st.cmp ? ' selected' : ''}>${i + 1}. ${esc(v.label || '')}</option>`,
        )
        .join('')}</select></div>
      <div class="row"><button class="btn small" id="btnVerDel"${st.cur.versions.length > 1 ? '' : ' disabled'}>刪掉選中的版本</button></div></div>`
      : ''
  }
  <div class="panel"><h3>修整</h3><div class="kv">${Object.entries(sk.groups)
    .map(([gk, o]) => {
      const v = (g.mask || {})[gk] ?? 'gen';
      return `<span>${o.name}</span><select data-mask="${gk}">${[
        ['gen', '用生成的'],
        ['keys', '用手寫的（關鍵影格內插）'],
        [0.5, '混合 50%'],
        [0.25, '混合 25%（偏手寫）'],
        [0.75, '混合 75%（偏生成）'],
      ]
        .map(([x, n]) => `<option value="${x}"${String(v) === String(x) ? ' selected' : ''}>${n}</option>`)
        .join('')}</select>`;
    })
    .join('')}
    <span>上下限</span><label class="ck"><input type="checkbox" id="gClamp"${g.clamp !== false ? ' checked' : ''} /> 超出關節上下限的夾回</label>
    <span>腳底</span><label class="ck"><input type="checkbox" id="gFoot"${g.footLock ? ' checked' : ''} /> 著地時鎖住（模型預測的著地，去掉滑步）</label></div>
    <div class="stat" id="overStat"></div></div>
  <div class="panel"><h3>關鍵影格 ${st.sel + 1}／${m.keys.length}</h3>
    <div class="kv"><span>時間</span><span>${(k.t * m.T).toFixed(2)} 秒（${k.t.toFixed(3)}）</span>
    <span>根節點</span><span class="sl">${[0, 1, 2]
      .map(
        (n) =>
          `<input type="number" class="kR" data-n="${n}" step="${n === 2 ? 5 : 0.1}" value="${(k.root || [])[n] || 0}" title="${['往前（公尺，人體尺度）', '往右（公尺）', '轉向（度，＋左轉）'][n]}" />`,
      )
      .join('')}</span>
    <span>緩動</span><select id="kE">${MR.EASES.map(
      ([e, n]) => `<option value="${e}"${(k.e || 'io') === e ? ' selected' : ''}>${esc(n)}</option>`,
    ).join('')}</select></div>
    <div id="pePanel"${st.posing ? '' : ' hidden'}></div>
    <div class="kv" style="margin-top:6px"><span>姿勢庫</span><span class="sl"><select id="plSel">${Object.keys(
      { ...builtinPoses(), ...st.poses },
    )
      .map((n) => `<option>${esc(n)}</option>`)
      .join('')}</select><button class="btn small" id="plUse">套用</button></span>
      <span></span><span class="sl"><button class="btn small" id="plSave">存成姿勢…</button><button class="btn small" id="plDel">刪除</button></span></div>
    <p class="dim" style="margin:6px 0 2px">姿勢（度；drop 是骨盆往下，髖高＝1.93）：</p>
    <textarea id="kP" spellcheck="false">${esc(JSON.stringify(k.p, null, 0).replace(/\],/g, '],\n'))}</textarea>
    <div class="row"><button id="btnKApply" class="btn small">套用姿勢</button></div>
  </div>
  <div class="panel"><h3>輸出</h3><div class="kv">
    <span>鍵名</span><input id="oKey" value="${esc(g.outKey || m.id)}" />
    <span>取樣</span><select id="oStep">${[1, 2, 3, 4].map((n) => `<option${(g.step || 2) === n ? ' selected' : ''}>${n}</option>`).join('')}</select>
    <span>加快</span><input id="oSpeed" type="number" step="0.05" min="0.3" max="4" value="${g.speed || 1}" />
  </div>
  <div class="row" style="margin-top:8px">
    ${st.proj === 'mech_cordon' ? '<button id="btnOutGame" class="btn primary">輸出到遊戲</button>' : ''}
    <button id="btnOutJson" class="btn">下載片段 JSON</button>
    ${m.chain ? '<button id="btnOutSplit" class="btn">分段輸出</button>' : ''}</div>
  ${m.chain ? `<p class="dim">動作串：${m.chain.map((c) => esc(c.name)).join(' → ')}；分段輸出＝每一段一個片段（鍵名加 _1、_2…），連同轉場表。</p>` : ''}
  ${
    sk.kind === 'human'
      ? `<div class="kv" style="margin-top:8px"><span>格率</span><select id="oFps">${[24, 30, 60].map((n) => `<option${(g.fps || 30) === n ? ' selected' : ''}>${n}</option>`).join('')}</select></div>
  <div class="kv"><span>位移</span><select id="oRoot"><option value="place">原地（遊戲自己移動角色）</option><option value="move"${g.rootOut === 'move' ? ' selected' : ''}>帶位移（根節點的路線）</option></select></div>
  <div class="row"><button id="btnOutGlb" class="btn primary">GLB（含動畫）</button><button id="btnOutBvh" class="btn">BVH</button><button id="btnOutAnim" class="btn">動畫 JSON</button></div>
  <p class="dim">GLB＝角色模型＋這段動畫（Unity、Godot、Blender、three.js 直接讀）；BVH 的單位是公分；動畫 JSON＝每格每根骨頭的局部旋轉（四元數）與骨盆位置。</p>`
      : '<p class="dim">輸出到遊戲＝寫進 src/render/mb-clips.js（MB_CLIPS），之後 npm run build。遊戲裡用到它的地方另外接。</p>'
  }</div>`;
  const num = (id, f) =>
    ($(id).onchange = () => {
      f(+$(id).value);
      edited();
      renderSide();
    });
  num('#gT', (v) => (m.T = Math.max(0.2, v)));
  num('#gTs', (v) => (g.ts = Math.max(0.3, v)));
  $('#gTok').onchange = () => {
    const a = $('#gTok')
      .value.split(/[,\s]+/)
      .map(Number)
      .filter((x) => x >= 6 && x <= 16);
    g.tok = a.length ? [...new Set(a.map((x) => x | 0))] : null;
    edited();
  };
  $('#gWarp').onchange = () => ((g.warp = $('#gWarp').checked), edited());
  $('#gByTime').onchange = () => ((g.byTime = $('#gByTime').checked), edited());
  $('#gCorr').onchange = () => ((g.correct = $('#gCorr').checked), edited());
  $('#gLoop').onchange = () => {
    g.loop = $('#gLoop').checked;
    // 循環時最後一個關鍵影格的姿勢＝第一個（目標是第一個姿勢＋步幅）
    if (g.loop) m.keys[m.keys.length - 1].p = JSON.parse(JSON.stringify(m.keys[0].p));
    edited();
    renderAll();
  };
  for (const el of side.querySelectorAll('.gSd'))
    el.onchange = () => {
      g.stride = g.stride || [0, 0, 0];
      g.stride[+el.dataset.n] = +el.value || 0;
      edited();
    };
  for (const el of side.querySelectorAll('.kR'))
    el.onchange = () => {
      k.root = k.root || [0, 0, 0];
      k.root[+el.dataset.n] = +el.value || 0;
      if (!k.root.some((x) => x)) delete k.root;
      edited();
    };
  $('#btnGen').onclick = () => generate(['time']);
  $('#btnGen3').onclick = () => generate(['time', 'long', 'auto']);
  for (const el of side.querySelectorAll('input[name="ver"]'))
    el.onchange = () => {
      st.cur.pick = +el.value;
      st.cur.result = st.cur.versions[st.cur.pick];
      st.dirty = true;
      renderAll();
    };
  if ($('#cmpSel'))
    $('#cmpSel').onchange = () => {
      st.cmp = +$('#cmpSel').value;
    };
  if ($('#btnVerDel'))
    $('#btnVerDel').onclick = () => {
      st.cur.versions.splice(st.cur.pick, 1);
      st.cur.pick = Math.max(0, st.cur.pick - 1);
      st.cur.result = st.cur.versions[st.cur.pick];
      st.cmp = -1;
      st.dirty = true;
      renderAll();
    };
  for (const el of side.querySelectorAll('select[data-mask]'))
    el.onchange = () => {
      g.mask = g.mask || {};
      const v = el.value;
      g.mask[el.dataset.mask] = v === 'gen' || v === 'keys' ? v : +v;
      st.dirty = true;
      renderOver();
    };
  $('#gFoot').onchange = () => {
    g.footLock = $('#gFoot').checked;
    st.dirty = true;
    renderOver();
  };
  $('#gClamp').onchange = () => {
    g.clamp = $('#gClamp').checked;
    st.dirty = true;
    renderOver();
  };
  renderOver();
  renderPosePanel();
  $('#plUse').onclick = () => {
    const n = $('#plSel').value;
    const p = { ...builtinPoses(), ...st.poses }[n];
    if (!p) return;
    k.p = JSON.parse(JSON.stringify(p));
    edited();
    renderAll();
  };
  $('#plSave').onclick = () =>
    modal(
      `<h3>存成姿勢</h3><div class="kv"><span>名稱</span><input id="plName" /></div><p class="dim">存的是選中的關鍵影格的姿勢，存在這個專案的姿勢庫。</p>`,
      async () => {
        const n = $('#plName').value.trim();
        if (!n) throw new Error('要有名稱');
        if (builtinPoses()[n]) throw new Error('和內建的姿勢同名');
        st.poses[n] = JSON.parse(JSON.stringify(k.p));
        await api(`/api/motion/poses?p=${st.proj}`, { method: 'PUT', body: { poses: st.poses } });
        renderSide();
      },
      '存',
    );
  $('#plDel').onclick = async () => {
    const n = $('#plSel').value;
    if (builtinPoses()[n]) return toast('內建的姿勢不能刪', true);
    delete st.poses[n];
    await api(`/api/motion/poses?p=${st.proj}`, { method: 'PUT', body: { poses: st.poses } });
    renderSide();
  };
  $('#kE').onchange = () => ((k.e = $('#kE').value), edited());
  $('#btnKApply').onclick = () => {
    try {
      const p = JSON.parse($('#kP').value);
      for (const j in p) if (!sk.axes[j] || !Array.isArray(p[j])) throw new Error(`不認得的關節：${j}`);
      k.p = p;
      edited();
      renderAll();
    } catch (e) {
      toast('姿勢的格式不對：' + e.message, true);
    }
  };
  $('#oKey').onchange = () => ((g.outKey = $('#oKey').value.trim()), (st.dirty = true));
  $('#oStep').onchange = () => ((g.step = +$('#oStep').value), (st.dirty = true));
  $('#oSpeed').onchange = () => ((g.speed = +$('#oSpeed').value), (st.dirty = true));
  const outClip = () => {
    if (!r || st.stale) throw new Error('先生成（關鍵影格改過之後要重新生成）');
    return { ...finalOf(r).clip, name: m.name };
  };
  if ($('#btnOutGame'))
    $('#btnOutGame').onclick = async () => {
      try {
        const key = (g.outKey || m.id).trim();
        if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(key)) throw new Error('鍵名要英文字母開頭、只有英數字與 _');
        const res = await api(`/api/motion/export-game?p=${st.proj}`, {
          body: {
            clips: { [key]: outClip() },
            step: g.step || 2,
            speed: g.speed || 1,
            mask: g.outMask || null, // 遊戲播的時候不播的群組（改用同名的手寫片段或程式算的姿勢）
            arms: !!g.outArms, // 只動手臂的片段：走路、跳起來照播
          },
        });
        await save(true);
        toast(`已寫進 ${res.file} 的 ${key}（現在有 ${res.all.join('、')}）；npm run build 後進遊戲`);
      } catch (e) {
        toast(e.message, true);
      }
    };
  if ($('#btnOutSplit'))
    $('#btnOutSplit').onclick = async () => {
      try {
        const key = (g.outKey || m.id).trim();
        const parts = splitClip(outClip(), m.chain);
        if (sk.kind === 'human') {
          const data = await exportGlb(rig, sk, parts[0].clip, g.fps || 30, {
            clips: parts.map((x) => x.clip),
          });
          return download(data, `${key}.glb`);
        }
        if (!/^[A-Za-z][A-Za-z0-9_]{0,38}$/.test(key)) throw new Error('鍵名要英文字母開頭、只有英數字與 _');
        const clips = {};
        parts.forEach((x, i) => {
          clips[`${key}_${i + 1}`] = { ...x.clip, next: i + 1 < parts.length ? `${key}_${i + 2}` : null };
        });
        const res = await api(`/api/motion/export-game?p=${st.proj}`, {
          body: { clips, step: g.step || 2, speed: g.speed || 1 },
        });
        toast(`已寫進 ${res.file}：${res.keys.join(' → ')}`);
      } catch (e) {
        toast(e.message, true);
      }
    };
  if ($('#oFps')) $('#oFps').onchange = () => ((g.fps = +$('#oFps').value), (st.dirty = true));
  if ($('#oRoot')) $('#oRoot').onchange = () => ((g.rootOut = $('#oRoot').value), (st.dirty = true));
  const outAnim = async (fn, ext) => {
    try {
      const clip = outClip();
      clip.T /= g.speed || 1;
      const data = await fn(rig, sk, clip, g.fps || 30, {
        move: g.rootOut === 'move',
        root: r.root,
        k: r.k || 1,
        keys: finalOf(r).clip.keys,
      });
      download(data, `${(g.outKey || m.id).trim() || m.id}.${ext}`);
    } catch (e) {
      toast(e.message, true);
    }
  };
  if ($('#btnOutGlb')) $('#btnOutGlb').onclick = () => outAnim(exportGlb, 'glb');
  if ($('#btnOutBvh')) $('#btnOutBvh').onclick = () => outAnim(exportBvh, 'bvh');
  if ($('#btnOutAnim')) $('#btnOutAnim').onclick = () => outAnim(exportJson, 'anim.json');
  $('#btnOutJson').onclick = () => {
    try {
      const blob = new Blob([JSON.stringify(outClip(), null, 1)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `${m.id}.clip.json`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      toast(e.message, true);
    }
  };
}
// 動作串的分段：片段 → [{ name, clip }]（每段的關鍵影格重新換算成 0～1，頭尾補上邊界的姿勢）
function splitClip(clip, chain) {
  return chain.map((c) => {
    const t0 = c.t0,
      t1 = c.t1,
      span = Math.max(1e-6, t1 - t0);
    const at = (t) => toDeg(sk.pose(clip, t));
    const keys = [{ t: 0, e: 'lin', p: at(t0) }];
    for (const k of clip.keys)
      if (k.t > t0 + 1e-6 && k.t < t1 - 1e-6) keys.push({ ...k, t: (k.t - t0) / span });
    keys.push({ t: 1, e: 'lin', p: at(t1) });
    return { name: c.name, clip: { ...clip, name: c.name, T: clip.T * span, keys, rootPath: undefined } };
  });
}
// 修整的統計：超出上下限的格數
function renderOver() {
  const el = $('#overStat'),
    r = st.cur && st.cur.result;
  if (!el) return;
  if (!r || st.stale) {
    if ($('#qStrip')) drawStrip($('#qStrip'), null);
    return (el.textContent = '');
  }
  const f = finalOf(r);
  el.innerHTML =
    (f.over
      ? `<span class="stale">${f.over} 格有關節超出上下限${(st.cur.motion.gen || {}).clamp !== false ? '（已夾回）' : ''}</span>`
      : '關節都在上下限裡') +
    (f.slide ? `\n著地的腳滑動：${f.slide[0].toFixed(2)} → ${f.slide[1].toFixed(2)}（角色的公尺）` : '') +
    (f.q ? '<div class="qual">' + qualityHtml(f.q) + '</div>' : '');
  if ($('#qStrip')) drawStrip($('#qStrip'), f.q, f.clip.keys);
}
// 擺姿勢的面板（選中的關鍵影格）
function renderPosePanel() {
  const el = $('#pePanel');
  if (!el || !pe || !st.posing) return;
  if (el.contains(document.activeElement) && document.activeElement.type === 'range') return;
  pe.panel(el, st.cur.motion.keys[st.sel].p);
}
// 擺姿勢改了關節 → 寫進選中的關鍵影格
function poseEdit(o) {
  const m = st.cur.motion,
    k = m.keys[st.sel];
  for (const j in o) {
    if (o[j] === null) delete k.p[j];
    else k.p[j] = o[j];
  }
  const was = st.stale;
  edited();
  if (was !== st.stale) renderTimeline();
  const ta = $('#kP');
  if (ta && document.activeElement !== ta) ta.value = JSON.stringify(k.p, null, 0).replace(/\],/g, '],\n');
  if (Object.values(o).includes(null)) renderPosePanel();
  else if (!document.activeElement || document.activeElement.type !== 'range') renderPosePanel();
  const gs = $('#genStat');
  if (gs && st.cur.result && !gs.querySelector('.stale'))
    gs.insertAdjacentHTML('afterbegin', '<span class="stale">關鍵影格改過了，要重新生成</span>\n');
}
function renderAll() {
  renderHeader();
  renderList();
  renderMain();
}

// ───────── 每格 ─────────
let last = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (st.rigSetup || !sk) return setupFrame();
  if (view && view.mark) view.mark.visible = false;
  if (view && view.skh) view.skh.visible = false;
  if (!view || !st.cur || !rig || !document.getElementById('vp')) return;
  const m = st.cur.motion,
    r = st.cur.result;
  const T = st.mode === 'gen' && r ? r.clip.T : m.T;
  if (st.posing) {
    st.playing = false;
    st.mode = 'keys';
    st.ph = m.keys[st.sel].t;
  }
  if (st.playing) {
    st.ph += (dt * st.speed) / Math.max(0.05, T);
    if (st.ph >= 1) st.ph = 0;
  }
  const P = poseAt(st.ph);
  rig.root.visible = $('#vMech').checked;
  if (P && !(pe && pe.dragging && pe.tc.object)) rig.apply(P);
  // 並排比較：另一個版本的片段（同樣的進度）
  const cv =
    st.mode === 'gen' && st.cur.versions && st.cmp >= 0 && st.cmp !== st.cur.pick
      ? st.cur.versions[st.cmp]
      : null;
  rig2.root.visible = !!cv && $('#vMech').checked;
  if (cv) {
    rig2.apply(sk.pose(finalOf(cv).clip, st.ph));
    rig2.root.position.copy(rig.ax.mR).multiplyScalar(11);
  }
  // 位移：生成的根節點路線（只在預覽；片段本身是原地的）
  if ($('#vRoot') && $('#vRoot').checked && r && r.root && st.mode === 'gen') {
    const w = rootToWorld(rig, rootAt(r.root, r.clip.keys, st.ph), r.k || 1);
    rig.root.position.copy(w.p);
    rig.root.rotation.y = w.yaw;
  } else {
    rig.root.position.set(0, 0, 0);
    rig.root.rotation.y = 0;
  }
  if (pe) pe.tick();
  // 人體骨架：生成的那一格（依片段的關鍵影格時間找最近的一格）
  const side = $('#vPlace').value === 'side';
  const k = r ? r.k || 1 : 1;
  const yaw = Math.atan2(rig.ax.mF.x, rig.ax.mF.z);
  const place = { k, yaw, off: side && !cv ? rig.ax.mR.clone().multiplyScalar(-9) : new THREE.Vector3() };
  let fi = -1;
  if (r && st.mode === 'gen') {
    const ks = r.clip.keys;
    let lo = 0,
      hi = ks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ks[mid].t < st.ph) lo = mid + 1;
      else hi = mid;
    }
    fi = lo;
  }
  drawSkel(
    view.skel,
    $('#vSkel').checked && fi >= 0 && !st.posing ? soma.world(r.frames[fi]) : null,
    0x7fc8ff,
    place,
  );
  // 目標姿勢：選中的關鍵影格解出來的人體
  let gp = null;
  if ($('#vGhost').checked) {
    const tg =
      r && !st.stale && r.targets ? r.targets[st.sel] : keyPoses({ ...m, keys: [m.keys[st.sel]] })[0];
    gp = soma.world(tg);
    if (P && !(pe && pe.dragging)) rig.apply(P);
  }
  drawSkel(view.ghost, gp, 0xc8f04a, { ...place, k: r ? k : rig.hip0 / soma.Wp0[soma.ix.Hips][1] });
  const sc = $('#scrub');
  if (sc && !sc.matches(':active')) sc.value = Math.round(st.ph * 1000);
  const cur = $('#tlCur');
  if (cur) cur.style.left = st.ph * 100 + '%';
  $('#vInfo').textContent =
    `${(st.ph * T).toFixed(2)} ／ ${T.toFixed(2)} 秒${fi >= 0 ? `・第 ${fi} 格` : ''}`;
  view.render();
}

// ───────── 骨架（專案的 rig：機甲或人形 GLB） ─────────
const curProj = () => st.projects.find((p) => p.id === st.proj) || { rig: { kind: 'mech' } };
const parseGlb = (buf) => new Promise((res, rej) => new THREE.GLTFLoader().parse(buf, '', res, rej));
async function buildRigs() {
  if (view) for (const r of [rig, rig2]) if (r) view.scene.remove(r.root);
  if (pe) pe.dispose();
  if (view && view.skh) {
    view.scene.remove(view.skh);
    view.skh = null;
  }
  rig = rig2 = pe = sk = null;
  st.rigInfo = null;
  st.rigEdit = null;
  const R = curProj().rig || { kind: 'mech' };
  if (R.kind !== 'human') {
    rig = new MechRig(MR);
    rig.showWeapons(false);
    rig2 = new MechRig(MR);
    rig2.showWeapons(false);
    sk = rig.spec();
    st.rigSetup = false;
    return;
  }
  if (!R.glb) {
    st.rigInfo = { none: true };
    st.rigSetup = true;
    return;
  }
  const r = await fetch(`/api/motion/rig?p=${st.proj}&t=${R.t || 0}`);
  if (!r.ok) throw new Error('讀不到角色模型');
  const buf = await r.arrayBuffer();
  const g1 = await parseGlb(buf.slice(0));
  const g2 = await parseGlb(buf.slice(0));
  const bones = [];
  g1.scene.traverse((o) => o.isBone && bones.push(o));
  const det = await detectBones(g1, bones);
  const saved = R.map && Object.keys(R.map).length;
  const map = saved ? { ...R.map } : { ...det.map };
  st.rigInfo = {
    name: R.name || 'rig.glb',
    src: saved ? '手動（存在專案裡）' : det.src,
    bones: bones.map((b) => b.name),
    auto: det.map,
    map,
  };
  rig = new HumanRig(g1, map);
  if (!rig.ok) {
    st.rigInfo.missing = rig.missing;
    st.rigSetup = true;
    return;
  }
  rig2 = new HumanRig(g2, map);
  sk = rig.spec();
}
function mountView() {
  if (!view) view = new View($('#vp'));
  else {
    $('#vp').appendChild(view.renderer.domElement);
    view.el = $('#vp');
    new ResizeObserver(() => view.resize()).observe(view.el);
  }
  view.resize();
}
function attachRigs() {
  for (const r of [rig, rig2]) if (r && r.root.parent !== view.scene) view.scene.add(r.root);
  if (rig2) rig2.root.visible = false;
  if (!pe && sk) pe = new PoseEditor({ view, mech: rig, onEdit: poseEdit, onPick: () => renderPosePanel() });
}
// 角色骨架的設定頁：上傳 GLB／VRM、骨頭對應
function renderRigSetup() {
  const I = st.rigInfo || {};
  if (curProj().rig.kind !== 'human') {
    st.rigSetup = false;
    return renderMain();
  }
  const map = (st.rigEdit = st.rigEdit || { ...(I.map || {}) });
  const miss = SLOTS.filter(([k]) => !OPTIONAL.has(k) && !map[k]);
  $('#main').innerHTML = `
  <div class="row"><b>角色骨架</b><span class="dim">${I.none ? '還沒有角色模型' : `${esc(I.name)}・${I.bones.length} 根骨頭・對應：${esc(I.src)}`}</span><span style="flex:1"></span>
    <label class="btn">上傳角色（GLB／VRM）<input type="file" id="rigFile" accept=".glb,.vrm" hidden /></label>
    ${sk ? '<button id="rigBack" class="btn primary">回到動作</button>' : ''}</div>
  ${
    I.none
      ? '<p class="dim">上傳一個人形的 GLB 或 VRM（Mixamo、VRoid、Unity Humanoid、UE 的人形都可以）。骨頭會照 VRM 的設定或名稱自動對應，缺的再自己選。</p>'
      : `<div class="mwrap"><div><div class="vp" id="vp"><div class="vInfo" id="vInfo"></div></div></div><div class="side"><div class="panel"><h3>骨頭對應</h3>
    ${miss.length ? `<p class="stale">還缺：${miss.map(([, n]) => n).join('、')}</p>` : '<p class="dim">必要的骨頭都對應到了。</p>'}
    <div class="kv">${SLOTS.map(
      ([k, n]) =>
        `<span${!OPTIONAL.has(k) && !map[k] ? ' class="stale"' : ''}>${n}</span><select data-slot="${k}"><option value="">（沒有）</option>${I.bones
          .map((b) => `<option${map[k] === b ? ' selected' : ''}>${esc(b)}</option>`)
          .join('')}</select>`,
    ).join('')}</div>
    <div class="row" style="margin-top:8px"><button id="rigSave" class="btn primary">套用對應</button><button id="rigAuto" class="btn">重新自動對應</button></div>
    <p class="dim">選單停住的那根骨頭會在模型上標出來。</p></div></div></div>`
  }`;
  $('#rigFile').onchange = async () => {
    const f = $('#rigFile').files[0];
    if (!f) return;
    try {
      const r = await fetch(`/api/motion/rig?p=${st.proj}&name=${encodeURIComponent(f.name)}`, {
        method: 'PUT',
        body: await f.arrayBuffer(),
      });
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || '上傳失敗');
      await refreshState();
      await buildRigs();
      st.rigSetup = !sk;
      toast(sk ? `已換成 ${f.name}（${st.rigInfo.src}）` : '骨頭還有缺，請選好再套用', !sk);
      renderAll();
    } catch (e) {
      toast(e.message, true);
    }
  };
  if ($('#rigBack'))
    $('#rigBack').onclick = () => {
      st.rigSetup = false;
      renderAll();
    };
  if (I.none) return;
  mountView();
  if (rig && rig.root.parent !== view.scene) view.scene.add(rig.root);
  if (rig2) rig2.root.visible = false;
  if (!view.skh && rig) {
    view.skh = new THREE.SkeletonHelper(rig.scene);
    view.scene.add(view.skh);
  }
  for (const el of $('#main').querySelectorAll('select[data-slot]')) {
    el.onchange = () => {
      if (el.value) map[el.dataset.slot] = el.value;
      else delete map[el.dataset.slot];
      st.rigSel = el.dataset.slot;
    };
    el.onfocus = () => (st.rigSel = el.dataset.slot);
  }
  $('#rigAuto').onclick = () => {
    st.rigEdit = { ...I.auto };
    renderRigSetup();
  };
  $('#rigSave').onclick = async () => {
    try {
      await api(`/api/motion/rigmap?p=${st.proj}`, { method: 'PUT', body: { map } });
      await refreshState();
      await buildRigs();
      if (!sk) throw new Error('還缺：' + (st.rigInfo.missing || []).join('、'));
      st.rigSetup = false;
      toast('已套用骨頭對應');
      renderAll();
    } catch (e) {
      toast(e.message, true);
    }
  };
}
// 設定頁的每格：模型站著、標出選中的骨頭
function setupFrame() {
  if (!view || !rig || !document.getElementById('vp')) return;
  if (sk) rig.zero();
  let mk = view.mark;
  if (!mk) {
    mk = view.mark = new THREE.Mesh(
      new THREE.SphereGeometry(0.35, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0xffb020, depthTest: false }),
    );
    mk.renderOrder = 9;
    view.scene.add(mk);
  }
  const name = st.rigSel && st.rigEdit && st.rigEdit[st.rigSel];
  const b = name && rig.byName[name];
  mk.visible = !!b;
  if (b) b.getWorldPosition(mk.position);
  if (view.skh) view.skh.visible = true;
  view.skel.visible = view.ghost.visible = false;
  if (rig2) rig2.root.visible = false;
  $('#vInfo').textContent = st.rigSel ? (SLOTS.find(([k]) => k === st.rigSel) || [])[1] || '' : '';
  view.render();
}

// ───────── 開始 ─────────
async function loadPoses() {
  try {
    st.poses = (await api(`/api/motion/poses?p=${st.proj}`)).poses || {};
  } catch (e) {
    st.poses = {};
  }
}
async function refreshState() {
  try {
    const s = await api('/api/motion/state');
    st.projects = s.projects;
    st.worker = s.worker;
    st.gpuJob = s.gpuJob;
    st.fake = s.fake;
    renderHeader();
  } catch (e) {
    $('#hdStatus').innerHTML = `<span class="chip bad">${esc(e.message)}</span>`;
  }
}
async function main() {
  const s = await fetch('/api/motion/state').then((r) => r.json());
  if (!s.dev) {
    $('#main').innerHTML =
      '<p class="bad">動作工坊只在開發模式的伺服器（從專案執行 server.js、Windows）可以用。</p>';
    return;
  }
  st.projects = s.projects;
  if (!st.projects.some((p) => p.id === st.proj)) st.proj = 'mech_cordon';
  soma = new Soma(await api('/api/motion/soma'));
  $('#projSel').onchange = async () => {
    st.proj = $('#projSel').value;
    localStorage.setItem('mech_cordon_motion_proj', st.proj);
    st.cur = null;
    location.hash = '';
    st.switching = true;
    try {
      await buildRigs().catch((e) => toast(e.message, true));
      await loadPoses();
      await loadList();
      renderAll();
    } finally {
      st.switching = false;
    }
  };
  $('#btnProj').onclick = () =>
    modal(
      `<h3>新的專案</h3><div class="kv"><span>代號</span><input id="pjId" placeholder="英數字" /><span>名稱</span><input id="pjName" />
      <span>骨架</span><select id="pjRig"><option value="human">人形的 GLB／VRM（別的遊戲）</option><option value="mech">MECH CORDON 的機甲</option></select></div>
      <p class="dim">人形的專案建好之後上傳角色模型（Mixamo、VRoid、Unity、UE 的人形）。</p>`,
      async () => {
        const p = await api('/api/motion/project', {
          body: { id: $('#pjId').value.trim(), name: $('#pjName').value.trim(), rig: $('#pjRig').value },
        });
        st.proj = p.id;
        localStorage.setItem('mech_cordon_motion_proj', st.proj);
        await refreshState();
        st.cur = null;
        location.hash = '';
        await buildRigs();
        await loadPoses();
        await loadList();
        renderAll();
      },
      '建立',
    );
  $('#btnNew').onclick = () => newMotion().catch((e) => toast(e.message, true));
  addEventListener('beforeunload', (e) => {
    if (st.dirty) e.preventDefault();
  });
  await refreshState();
  // 網址的 #專案 或 #專案/動作 優先（命令列與分享的連結）
  const h = location.hash.slice(1).split('/');
  if (h[0] && h[0] !== st.proj && (st.projects || []).some((p) => p.id === h[0])) {
    st.proj = h[0];
    localStorage.setItem('mech_cordon_motion_proj', st.proj);
  }
  await buildRigs().catch((e) => toast(e.message, true));
  await loadPoses();
  await loadList();
  if (h.length === 2 && h[0] === st.proj && st.items.some((x) => x.id === h[1])) await open(h[1]);
  else renderAll();
  setInterval(refreshState, 3000);
  requestAnimationFrame(frame);
  window.__motion = {
    get pe() {
      return pe;
    },
    get rig2() {
      return rig2;
    },
    finalOf,
    keyPoses,
    splitClip,
    poseFromBody,
    renderAll,
    quality: { quality },
    photo: { toBody, detectImage, detectVideo },
    st,
    api,
    generate,
    open,
    save,
    get rig() {
      return rig;
    },
    get soma() {
      return soma;
    },
    get sk() {
      return sk;
    },
    buildRigs,
    mods: { HumanRig, detectByName, exportGlb, exportBvh, exportJson },
  };
}
main().catch((e) => {
  $('#main').innerHTML = `<p class="bad">${esc(e.message)}</p>`;
});
