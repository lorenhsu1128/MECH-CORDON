// Game 的 mixin：鎖定標示（2026-12-09 使用者回報俯視時鎖定框蓋住敵人的機體，小型敵人幾乎整台被蓋掉）。
// - 敵人在畫面上的範圍 hudScreenBox：模型的命中外框（rig.hb）換到模型座標取一次外框並快取，每格以模型的矩陣投影 8 個角。
//   名牌的 AP／BAL 弧線、警戒標示、詞綴都排在這個範圍的上緣外面（hud.js），鎖定框貼在輪廓外。
// - 設定「鎖定標示」ctrl.lockMark：rich 華麗（預設：框角＋外圈的轉動圓弧＋目標進到畫面時播一次旋轉方框）／
//   slim 精簡（只有框角）／glow 描邊（不畫框，目標的輪廓發橘光：模型的每個網格掛一個共用幾何的發光外殼）。
// - 攻擊距離內、還沒鎖定的敵人（砲火特效華麗時）：輪廓外的四個淡橘色小框角（以前是畫在機體正中心的菱形）。
// 只有外觀、各端自己畫，不影響判定與連線。
import { Game } from './game.js';
import { isOutline } from '../render/geometry.js';

const LOCK_FX_T = 0.45; // 旋轉方框播放的秒數
const BOX_MIN = 14; // 鎖定框的半邊長下限（px）
const _v = new THREE.Vector3(),
  _m = new THREE.Matrix4(),
  _vp = new THREE.Matrix4();

// 描邊：放大的背面外殼，在裁切座標沿法線往外推固定的像素（遠近一樣粗），加色但不寫 alpha
// （後處理以 alpha 分辨材質種類）；onormal＝描邊用的平滑法線（有的話，方塊的角不會裂開）
const GLOW_U = {
  uPx: { value: 3 },
  uCtr: { value: new THREE.Vector3() },
  uZ: { value: 1 },
  uRes: { value: new THREE.Vector2(1280, 720) },
  uK: { value: 1 },
  uCol: { value: new THREE.Color(1.0, 0.62, 0.12) },
};
const glowMat = (onrm) =>
  new THREE.ShaderMaterial({
    uniforms: GLOW_U,
    defines: onrm ? { GLOW_ONRM: 1 } : {},
    vertexShader: [
      '#include <common>',
      '#include <skinning_pars_vertex>',
      'uniform float uPx; uniform vec2 uRes; uniform vec3 uCtr; uniform float uZ;',
      '#ifdef GLOW_ONRM',
      'attribute vec3 onormal;',
      '#endif',
      'void main(){',
      '  vec3 transformed = position;',
      '  #ifdef GLOW_ONRM',
      '  vec3 objectNormal = onormal;',
      '  #else',
      '  vec3 objectNormal = normal;',
      '  #endif',
      '  #include <skinbase_vertex>',
      '  #include <skinnormal_vertex>',
      '  #include <skinning_vertex>',
      // 往後推 uZ（公尺）：機體自己的零件擋住內側的光，只留外輪廓
      '  vec4 mv = modelViewMatrix * vec4(transformed, 1.0);',
      '  mv.xyz += normalize(mv.xyz) * uZ;',
      '  vec4 cp = projectionMatrix * mv;',
      // 在畫面上從目標的中心往外推（不用法線：合併過的網格是平直法線，各面往不同方向推會在機體內側閃出亮點）
      '  vec4 cc = projectionMatrix * viewMatrix * vec4(uCtr, 1.0);',
      '  vec2 d = (cp.xy / cp.w - cc.xy / cc.w) * uRes;',
      '  float L = length(d);',
      '  if (L > 1e-3) cp.xy += d / L * uPx * 2.0 / uRes * cp.w;',
      '  gl_Position = cp;',
      '}',
    ].join('\n'),
    fragmentShader:
      'uniform float uK; uniform vec3 uCol; void main(){ gl_FragColor = vec4(uCol * 1.6, uK); }',
    side: THREE.BackSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.SrcAlphaFactor,
    blendDst: THREE.OneFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
let GLOW_MATS = null;

Object.assign(Game.prototype, {
  lockMarkMode() {
    const m = this.ctrl && this.ctrl.lockMark;
    return m === 'slim' || m === 'glow' ? m : 'rich';
  },
  // 敵人（或友軍）在畫面上的範圍：{ x0, y0, x1, y1, cx, cy }（px），每格快取一次
  hudScreenBox(e) {
    const m = e.model;
    if (!m || !m.group) return null;
    const fr = this.frameN || 0;
    if (e._hsb && e._hsb.f === fr && e._hsb.g === m.group) return e._hsb;
    const G = m.group;
    G.updateMatrixWorld();
    const cam = this.camera;
    _vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity,
      ok = 0;
    const add = (b, M) => {
      for (let i = 0; i < 8; i++) {
        _v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(
          M,
        );
        if (_v.z >= 1 || _v.z <= -1) continue;
        ok++;
        const x = ((_v.x + 1) / 2) * innerWidth,
          y = ((-_v.y + 1) / 2) * innerHeight;
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    };
    // 每個節點（人形機甲的區塊、載具與專屬敵人會動的節點）一個外框（節點座標，第一次用到時合併該節點的命中外框），
    // 每格照節點目前的位置投影：姿勢、砲塔、武器的位置都跟著
    if (!e._hsbN || e._hsbN.g !== G) {
      const by = new Map();
      for (const h of m.hb || []) {
        if (!h.ok || !h.node) continue;
        let b = by.get(h.node);
        if (!b) by.set(h.node, (b = new THREE.Box3()));
        b.expandByPoint(h.min).expandByPoint(h.max);
      }
      let list = [...by].map(([node, box]) => ({ node, box }));
      // 外框不合理（沒有外框、量到的範圍比判定大太多）：改用判定的圓柱（半徑、身高）
      const all = new THREE.Box3(),
        inv = _m.copy(G.matrixWorld).invert();
      for (const n of list) {
        const M = new THREE.Matrix4().multiplyMatrices(inv, n.node.matrixWorld);
        all.union(n.box.clone().applyMatrix4(M));
      }
      const sc = G.scale.x || 1;
      const lim = ((e.radius || 2) * 4 + (m.height || 4) * 2) / sc;
      const sz = all.isEmpty() ? null : all.getSize(new THREE.Vector3());
      if (!sz || Math.max(sz.x, sz.y, sz.z) > lim) {
        const r = (e.radius || 2) / sc,
          h = (m.height || 4) / sc;
        list = [{ node: G, box: new THREE.Box3(new THREE.Vector3(-r, 0, -r), new THREE.Vector3(r, h, r)) }];
      }
      e._hsbN = { g: G, list };
    }
    for (const n of e._hsbN.list)
      if (n.node.visible) add(n.box, _m.multiplyMatrices(_vp, n.node.matrixWorld));
    return this.hudSbOut(e, fr, G, x0, y0, x1, y1, ok);
  },
  hudSbOut(e, fr, G, x0, y0, x1, y1, ok) {
    if (!ok) return null;
    const o = e._hsb || (e._hsb = {});
    o.f = fr;
    o.g = G;
    o.x0 = x0;
    o.y0 = y0;
    o.x1 = x1;
    o.y1 = y1;
    o.cx = (x0 + x1) / 2;
    o.cy = (y0 + y1) / 2;
    return o;
  },
  // 名牌（AP／BAL 弧線）的錨點：輪廓上緣的外面。R＝弧線的半徑（弧線最低的端點在錨點下 0.55R）
  hudTagAnchor(e, s, R) {
    const sb = this.hudScreenBox(e);
    if (!sb) return s;
    return { x: sb.cx, y: Math.min(s.y, sb.y0 - R * 0.55 - 4), in: s.in };
  },
  // 鎖定框貼在輪廓外的半邊長
  lockBoxFit(sb, p) {
    const W = innerWidth,
      H = innerHeight;
    const w = sb.x1 - sb.x0,
      h = sb.y1 - sb.y0;
    const pad = (4 + 0.04 * Math.max(w, h)) * (1 - 0.35 * p.rbOrbK()); // 繞射：框收緊
    const cap = 0.45 * Math.min(W, H);
    return {
      hw: Math.min(cap, Math.max(BOX_MIN, w / 2 + pad)),
      hh: Math.min(cap, Math.max(BOX_MIN, h / 2 + pad)),
    };
  },
  // 攻擊距離內、還沒鎖定的敵人：輪廓外的淡橘色小框角
  drawLockable(c, e, tt) {
    const sb = this.hudScreenBox(e);
    if (!sb) return;
    const a = 0.55 + 0.25 * Math.sin(tt * 5 + e.id);
    const g = 4,
      L = 6;
    c.save();
    c.strokeStyle = `rgba(255,140,40,${a})`;
    c.lineWidth = 2;
    c.shadowColor = 'rgba(0,0,0,.7)';
    c.shadowBlur = 3;
    c.beginPath();
    for (const [sx, sy] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
    ]) {
      const x = sx < 0 ? sb.x0 - g : sb.x1 + g,
        y = sy < 0 ? sb.y0 - g : sb.y1 + g;
      c.moveTo(x, y - sy * L);
      c.lineTo(x, y);
      c.lineTo(x - sx * L, y);
    }
    c.stroke();
    c.restore();
  },
  // 鎖定的目標在畫面內：框（依模式）、名稱與距離、身上的零件品級
  drawLockMark(c, e, p, tt, gearQ) {
    const sb = this.hudScreenBox(e);
    if (!sb) return;
    const mode = this.lockMarkMode();
    // 目標進到畫面（剛鎖上、或從畫面外回來）：旋轉方框播一次
    if (p.lockFxE !== e || p.lockFxOff) {
      p.lockFxE = e;
      p.lockFxOff = false;
      p.lockFxT = tt;
    }
    const { hw, hh } = this.lockBoxFit(sb, p);
    const cx = sb.cx,
      cy = sb.cy;
    const grow = 1 + Math.max(0, 0.5 - p.lockT) * 1.2; // 鎖上時框從大縮進來
    const bw = hw * grow,
      bh = hh * grow;
    c.save();
    c.shadowColor = 'rgba(0,0,0,.8)';
    c.shadowBlur = 4;
    if (mode !== 'glow') {
      const L = Math.min(18, Math.min(bw, bh) * 0.45);
      c.strokeStyle = '#ffb020';
      c.lineWidth = 3;
      c.beginPath();
      for (const [sx, sy] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ]) {
        const x = cx + sx * bw,
          y = cy + sy * bh;
        c.moveTo(x, y - sy * L);
        c.lineTo(x, y);
        c.lineTo(x - sx * L, y);
      }
      c.stroke();
    }
    if (mode === 'rich') {
      // 外圈轉動的圓弧（在框角外面）
      const rr = Math.hypot(bw, bh) + 6;
      c.lineWidth = 1.5;
      c.strokeStyle = 'rgba(255,176,32,.5)';
      c.beginPath();
      c.arc(cx, cy, rr, tt * 2, tt * 2 + Math.PI * 0.4);
      c.stroke();
      c.beginPath();
      c.arc(cx, cy, rr, tt * 2 + Math.PI, tt * 2 + Math.PI * 1.4);
      c.stroke();
      // 旋轉方框：從大縮到剛好包住輪廓（內切圓＝輪廓的外接圓，不會壓到機體）後淡出
      const u = (tt - (p.lockFxT || 0)) / LOCK_FX_T;
      if (u >= 0 && u < 1) {
        const ease = 1 - (1 - u) * (1 - u);
        const r0 = Math.hypot(hw, hh);
        const q = r0 + Math.min(r0 * 0.5, 70) * (1 - ease); // 從大一點縮到剛好包住輪廓（起始最多大 70 px）
        const a = u < 0.6 ? 1 : (1 - u) / 0.4;
        c.save();
        c.translate(cx, cy);
        c.globalAlpha = a;
        c.lineWidth = 2.5;
        c.strokeStyle = '#ffd23a';
        c.rotate(Math.PI / 4 + u * Math.PI * 0.9);
        c.strokeRect(-q, -q, q * 2, q * 2);
        c.rotate(-u * Math.PI * 1.8);
        c.globalAlpha = a * 0.45;
        c.lineWidth = 1.5;
        c.strokeRect(-q * 1.15, -q * 1.15, q * 2.3, q * 2.3);
        c.restore();
      }
    }
    // 名稱與距離：框的右上外側
    const lx = cx + bw + 8,
      ly = cy - bh + 12;
    c.fillStyle = '#ffb020';
    c.font = 'bold 13px Rubik, Noto Sans TC';
    c.textAlign = 'left';
    c.fillText(e.name + '  ' + Math.round(e.pos.distanceTo(p.pos)) + 'm', lx, ly);
    if (gearQ) {
      c.fillStyle = gearQ.c;
      c.font = 'bold 11px Rubik, Noto Sans TC';
      c.fillText('◆ ' + gearQ.n + '裝備', lx, ly + 15);
    }
    c.restore();
  },
  // 描邊模式：鎖定目標的每個網格掛發光外殼（換目標、換模型、模型的網格重組時重建），每格呼叫（renderMain 之前）
  lockGlowTick(p) {
    // 暗黑式（top-d4.js）：游標下的敵人紅色描邊（優先於鎖定的描邊）
    const hov = p && !p.dead && this.topD4() && this.d4Hov && !this.d4Hov.dead ? this.d4Hov : null;
    const want =
      hov || (p && !p.dead && this.lockMarkMode() === 'glow' && p.lock && !p.lock.dead ? p.lock : null);
    const cur = this.lockGlow;
    const mesh = want && want.mesh;
    let stale = cur && (cur.e !== want || cur.mesh !== mesh);
    // 模型的網格重組（rig.unmerge／remerge）：來源網格離開模型時重建
    if (!stale && cur && (this.frameN || 0) % 20 === 0)
      for (const x of cur.list) {
        let o = x.parent;
        while (o && o !== mesh) o = o.parent;
        if (!o) {
          stale = true;
          break;
        }
      }
    if (stale || (cur && !want)) {
      for (const x of cur.list) if (x.parent) x.parent.remove(x);
      this.lockGlow = null;
    }
    if (!want || !mesh) return;
    if (!this.lockGlow) {
      if (!GLOW_MATS) GLOW_MATS = [glowMat(false), glowMat(true)];
      const src = [];
      mesh.traverse((o) => {
        const u = o.userData || {};
        if (!o.isMesh || o.isInstancedMesh || !o.geometry || u.helper || u.xray || u.shadowOnly || u.slotHid)
          return;
        const mt = o.material;
        if (
          !mt ||
          Array.isArray(mt) ||
          mt.transparent ||
          isOutline(mt) ||
          mt.blending === THREE.AdditiveBlending
        )
          return;
        if (!o.geometry.attributes.normal && !o.geometry.attributes.onormal) return;
        src.push(o);
      });
      const list = [];
      for (const o of src) {
        const mt = GLOW_MATS[o.geometry.attributes.onormal ? 1 : 0];
        const x = o.isSkinnedMesh ? new THREE.SkinnedMesh(o.geometry, mt) : new THREE.Mesh(o.geometry, mt);
        if (o.isSkinnedMesh) x.bind(o.skeleton, o.bindMatrix);
        x.userData.helper = true;
        x.userData.lockGlow = true;
        x.renderOrder = 21;
        x.castShadow = x.receiveShadow = false;
        x.frustumCulled = false;
        x.raycast = () => {};
        o.add(x);
        list.push(x);
      }
      this.lockGlow = { e: want, mesh, list };
    }
    const t = this.time || 0;
    if (hov) GLOW_U.uCol.value.setRGB(1.0, 0.16, 0.1);
    else GLOW_U.uCol.value.setRGB(1.0, 0.62, 0.12);
    GLOW_U.uK.value = hov ? 0.9 : 0.65 + 0.3 * Math.sin(t * 5);
    GLOW_U.uRes.value.set(innerWidth, innerHeight);
    GLOW_U.uCtr.value.copy(want.center());
    GLOW_U.uZ.value = Math.max(0.4, ((want.model && want.model.height) || 4) * 0.25);
  },
});
