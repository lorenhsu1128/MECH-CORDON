// 動作工坊：在 3D 裡擺關鍵姿勢（機甲骨架）——點選關節、旋轉環（TransformControls）、每個軸的滑桿、手腳的 IK 把手。
// 改的是選中的關鍵影格的姿勢（片段的度數），由 onEdit(關節, 值) 寫回；畫面每格照姿勢重新套用，所以這裡只改模型、不存狀態。
import { LIMITS } from './post.js';

const R2D = 180 / Math.PI,
  D2R = Math.PI / 180;
const AXN = { x: '前後', y: '左右轉', z: '側擺' };
const IK = {
  handR: { name: '右手', side: 'r', arm: true },
  handL: { name: '左手', side: 'l', arm: true },
  footR: { name: '右腳', side: 'r' },
  footL: { name: '左腳', side: 'l' },
};

export class PoseEditor {
  constructor({ view, mech, MR, onEdit, onPick }) {
    this.view = view;
    this.mech = mech;
    this.MR = MR;
    this.onEdit = onEdit;
    this.onPick = onPick;
    this.sel = 'torso';
    this.on = false;
    this.flatFoot = true;
    const m = mech.rig;
    // 關節 → 模型上的物件
    this.obj = { torso: m.torso, twist: m.torso, head: m.head, hip: m.legsG };
    for (const s of ['r', 'l']) {
      const U = s.toUpperCase(),
        a = mech.A[s],
        L = mech.LR[s];
      if (a) Object.assign(this.obj, { ['up' + U]: a.up, ['fore' + U]: a.fore, ['wpn' + U]: a.weapon });
      if (L) Object.assign(this.obj, { ['thigh' + U]: L.thigh, ['knee' + U]: L.knee, ['foot' + U]: L.foot });
    }
    this.joints = MR.MJ.filter(([k]) => k !== 'root' && (k === 'drop' || this.obj[k]));
    // 旋轉環
    const cam = view.cam,
      dom = view.renderer.domElement;
    this.tc = new THREE.TransformControls(cam, dom);
    this.tc.setMode('rotate');
    this.tc.setSpace('local');
    this.tc.setSize(0.8);
    this.tc.addEventListener('dragging-changed', (e) => {
      view.ctl.enabled = !e.value;
      this.dragging = e.value;
    });
    this.tc.addEventListener('objectChange', () => this.fromGizmo());
    view.scene.add(this.tc.getHelper());
    // IK 把手
    this.handles = {};
    const geo = new THREE.SphereGeometry(0.45, 16, 12);
    for (const k in IK) {
      const h = new THREE.Mesh(
        geo,
        new THREE.MeshBasicMaterial({
          color: IK[k].arm ? 0xffb020 : 0x7fc8ff,
          depthTest: false,
          transparent: true,
          opacity: 0.85,
        }),
      );
      h.renderOrder = 9;
      h.userData.ik = k;
      h.visible = false;
      view.scene.add(h);
      this.handles[k] = h;
    }
    this.tcIk = new THREE.TransformControls(cam, dom);
    this.tcIk.setMode('translate');
    this.tcIk.setSize(0.7);
    this.tcIk.addEventListener('dragging-changed', (e) => {
      view.ctl.enabled = !e.value;
      this.dragging = e.value;
    });
    this.tcIk.addEventListener('objectChange', () => this.solveIk(this.tcIk.object.userData.ik));
    view.scene.add(this.tcIk.getHelper());
    // 點選關節
    let down = null;
    dom.addEventListener('pointerdown', (e) => (down = { x: e.clientX, y: e.clientY }));
    dom.addEventListener('pointerup', (e) => {
      if (!this.on || !down || this.dragging) return;
      if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 4) return;
      this.pickAt(e.clientX, e.clientY);
    });
  }
  setOn(on) {
    this.on = on;
    this.sync();
  }
  // 選中的關節與把手的顯示
  sync() {
    const o = this.on && this.sel !== 'drop' ? this.obj[this.sel] : null;
    if (o) this.tc.attach(o);
    else this.tc.detach();
    for (const k in this.handles) this.handles[k].visible = this.on;
    if (!this.on) this.tcIk.detach();
  }
  select(j) {
    this.sel = j;
    this.sync();
    if (this.onPick) this.onPick(j);
  }
  // 畫面每格：把手放在手腳的位置（拖曳中的不動）
  tick() {
    if (!this.on) return;
    for (const k in IK) {
      const h = this.handles[k];
      if (this.dragging && this.tcIk.object === h) continue;
      const e = this.eff(k);
      if (e) e.getWorldPosition(h.position);
    }
  }
  eff(k) {
    const d = IK[k];
    if (d.arm) {
      const a = this.mech.A[d.side];
      return a && (a.hand || a.weapon);
    }
    const L = this.mech.LR[d.side];
    return L && L.foot;
  }
  pickAt(cx, cy) {
    const v = this.view,
      r = v.renderer.domElement.getBoundingClientRect();
    const ray = new THREE.Raycaster();
    ray.setFromCamera(
      new THREE.Vector2(((cx - r.left) / r.width) * 2 - 1, -((cy - r.top) / r.height) * 2 + 1),
      v.cam,
    );
    const hs = ray.intersectObjects(
      Object.values(this.handles).filter((h) => h.visible),
      false,
    );
    if (hs.length) {
      this.tcIk.attach(hs[0].object);
      return;
    }
    this.tcIk.detach();
    const hit = ray.intersectObject(this.mech.root, true).find((x) => x.object.visible && x.object.isMesh);
    if (!hit) return;
    const objs = new Map(
      Object.entries(this.obj)
        .filter(([k]) => k !== 'twist')
        .map(([k, o]) => [o, k]),
    );
    for (let o = hit.object; o; o = o.parent) {
      if (objs.has(o)) return this.select(objs.get(o));
    }
  }
  // 旋轉環改了模型 → 讀回這個關節的角度（片段沒有的軸歸零），夾在上下限裡
  fromGizmo() {
    const j = this.sel,
      o = this.obj[j];
    if (!o) return;
    const ax = this.MR.MJ_AXES[j];
    const L = LIMITS[j] || [];
    const vals = ax.map((a, n) => {
      const v = o.rotation[a] * R2D;
      return L[n] ? Math.min(L[n][1], Math.max(L[n][0], v)) : v;
    });
    for (const a of ['x', 'y', 'z']) if (!ax.includes(a)) o.rotation[a] = 0;
    ax.forEach((a, n) => (o.rotation[a] = vals[n] * D2R));
    this.onEdit({ [j]: vals.map((v) => Math.round(v * 10) / 10) });
  }
  // IK：拖曳的把手 → 手臂（上臂 3 軸＋前臂 2 軸）或腳（大腿 3 軸＋膝），在上下限裡數值逼近
  solveIk(k) {
    const d = IK[k],
      h = this.handles[k],
      U = d.side.toUpperCase();
    const js = d.arm ? ['up' + U, 'fore' + U] : ['thigh' + U, 'knee' + U];
    const params = [];
    for (const j of js) {
      const o = this.obj[j];
      if (!o) return;
      this.MR.MJ_AXES[j].forEach((a, n) => {
        const L = (LIMITS[j] || [])[n] || [-180, 180];
        params.push([o, a, L[0] * D2R, L[1] * D2R]);
      });
    }
    const eff = this.eff(k),
      root = this.mech.root;
    const tgt = h.position.clone(),
      p = new THREE.Vector3();
    const err = () => {
      root.updateMatrixWorld(true);
      return eff.getWorldPosition(p).distanceToSquared(tgt);
    };
    let best = err();
    for (const st of [0.3, 0.1, 0.03, 0.01, 0.003]) {
      for (let it = 0; it < 8; it++) {
        let imp = false;
        for (const [o, a, lo, hi] of params) {
          for (const dd of [st, -st]) {
            const v = o.rotation[a] + dd;
            if (v < lo || v > hi) continue;
            o.rotation[a] = v;
            const e = err();
            if (e < best - 1e-6) {
              best = e;
              imp = true;
            } else o.rotation[a] -= dd;
          }
        }
        if (!imp) break;
      }
    }
    const out = {};
    for (const j of js)
      out[j] = this.MR.MJ_AXES[j].map((a) => Math.round(this.obj[j].rotation[a] * R2D * 10) / 10);
    // 腳掌保持水平（大腿＋膝＋腳掌＝0）
    if (!d.arm && this.flatFoot && this.obj['foot' + U])
      out['foot' + U] = [Math.round(-(out['thigh' + U][0] + out['knee' + U][0]) * 10) / 10];
    this.onEdit(out);
  }
  // 側邊的面板：關節的選單＋每個軸的滑桿
  panel(el, pose) {
    const j = this.sel;
    const ax = j === 'drop' ? ['y'] : this.MR.MJ_AXES[j] || [];
    const L = LIMITS[j] || [];
    const v = pose[j] || ax.map(() => 0);
    const len = j === 'drop';
    el.innerHTML = `<div class="kv"><span>關節</span><select id="peJ">${this.joints
      .map(
        ([k, n]) =>
          `<option value="${k}"${k === j ? ' selected' : ''}>${n}${pose[k] ? '' : '（沒寫）'}</option>`,
      )
      .join('')}</select>
      ${ax
        .map((a, n) => {
          const [lo, hi] = L[n] || [-180, 180];
          return `<span>${len ? '公尺' : AXN[a] + '（' + a + '）'}</span><span class="sl"><input type="range" data-n="${n}" min="${lo}" max="${hi}" step="${len ? 0.01 : 0.5}" value="${v[n] ?? 0}" /><input type="number" data-n="${n}" step="${len ? 0.01 : 0.5}" value="${v[n] ?? 0}" /></span>`;
        })
        .join('')}
      <span>腳掌</span><label class="ck"><input type="checkbox" id="peFlat"${this.flatFoot ? ' checked' : ''} /> 拖腳的時候保持水平</label>
      </div><div class="row"><button class="btn small" id="peClear"${pose[j] ? '' : ' disabled'}>這一格不寫這個關節</button></div>
      <p class="dim">點機甲的零件選關節，拖旋轉環轉它；拖黃色（手）／藍色（腳）的球是 IK。</p>`;
    el.querySelector('#peJ').onchange = (e) => this.select(e.target.value);
    el.querySelector('#peFlat').onchange = (e) => (this.flatFoot = e.target.checked);
    el.querySelector('#peClear').onclick = () => this.onEdit({ [j]: null });
    for (const inp of el.querySelectorAll('input[data-n]')) {
      inp.oninput = () => {
        const vals = ax.map((_, n) => +(pose[j] || [])[n] || 0);
        vals[+inp.dataset.n] = +inp.value;
        for (const o of el.querySelectorAll(`input[data-n="${inp.dataset.n}"]`))
          if (o !== inp) o.value = inp.value;
        this.onEdit({ [j]: vals });
      };
    }
  }
}
