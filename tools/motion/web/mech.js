// 動作工坊：MECH CORDON 的機甲骨架（關節角度格式，render/flair-clips.js 的片段）。
// - 套姿勢：片段的關節角度直接套在模型上（和遊戲的 direct 片段一樣，不經過彈簧）
// - 量測：目前的姿勢 → 身體座標（右, 上, 前）的骨頭方向（交給 soma.js 解成人體姿勢）
// - 擬合：人體動作（每格的關節世界位置）→ 每格的關節角度（數值擬合，有關節的上下限）
// 從 scripts/mb-keys.js、scripts/mb-retarget.js 搬過來（那兩支是用遊戲頁面量的，結果相同）。
import { GROUPS, LIMITS } from './post.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const D2 = 180 / Math.PI,
  R = Math.PI / 180;

export class MechRig {
  constructor(MR, asm) {
    this.MR = MR;
    this.rig = MR.buildMech(asm || MR.START_ASM, MR.PALETTES.player, 1);
    const m = this.rig;
    this.root = m.group;
    if (m.head) m.head.rotation.order = 'YXZ';
    const legs = m.legs.filter((L) => !L.quad);
    this.LR = { r: legs.find((L) => L.side > 0), l: legs.find((L) => L.side < 0) };
    this.A = { r: m.arms && m.arms.r, l: m.arms && m.arms.l };
    this.ok = !!(this.LR.r && this.LR.l && (m.type === 'biped' || m.type === 'reverse'));
    this.reverse = m.type === 'reverse';
    const objs = [m.torso, m.head, m.legsG, m.lift];
    for (const s of ['r', 'l']) {
      const a = this.A[s],
        L = this.LR[s];
      if (a) objs.push(a.up, a.fore, a.weapon, a.hand);
      if (L) objs.push(L.thigh, L.knee, L.foot, L.meta, L.hock);
    }
    this.objs = objs.filter(Boolean);
    this.base = { ly: m.legsG.position.y, ty: m.torso.position.y };
    if (this.ok) this.setup();
  }
  // 拿掉手上的武器（看身體的動作）
  showWeapons(on) {
    for (const s of ['r', 'l']) {
      const a = this.A[s];
      if (a && a.weapon) a.weapon.visible = on;
    }
    if (this.rig.backs) for (const b of Object.values(this.rig.backs)) if (b) b.visible = on;
  }
  zero() {
    const m = this.rig;
    for (const o of this.objs) o.rotation.set(0, 0, 0);
    if (m.lift) m.lift.position.y = 0;
    m.legsG.position.y = this.base.ly;
    m.torso.position.y = this.base.ty;
    this.root.rotation.set(0, 0, 0);
    this.root.updateMatrixWorld(true);
  }
  // 套姿勢：P＝clipPose 的結果（弧度；drop 是舊尺度的公尺）
  apply(P) {
    const m = this.rig,
      MR = this.MR;
    this.zero();
    for (const j in P) {
      const v = P[j];
      if (j === 'twist') m.torso.rotation.y = v[0];
      else if (j === 'drop') {
        const d = v[0] * MR.MB;
        m.legsG.position.y = this.base.ly - d;
        m.torso.position.y = this.base.ty - d;
      } else {
        const t = MR.clipTarget(m, j);
        if (!t || t.kind !== 'rot') continue;
        MR.MJ_AXES[j].forEach((a, n) => {
          if (v[n] !== undefined) t.o[a] = v[n];
        });
      }
    }
    this.root.updateMatrixWorld(true);
  }
  // 骨架的說明（和 humanoid.js 的 HumanRig.spec() 同一個介面：擺姿勢、修整、鏡像、求值都看它）
  spec() {
    const MR = this.MR,
      m = this.rig;
    const obj = { torso: m.torso, twist: m.torso, head: m.head, hip: m.legsG };
    for (const s of ['r', 'l']) {
      const U = s.toUpperCase(),
        a = this.A[s],
        L = this.LR[s];
      if (a) Object.assign(obj, { ['up' + U]: a.up, ['fore' + U]: a.fore, ['wpn' + U]: a.weapon });
      if (L) Object.assign(obj, { ['thigh' + U]: L.thigh, ['knee' + U]: L.knee, ['foot' + U]: L.foot });
    }
    const pick = new Map(
      Object.entries(obj)
        .filter(([k, o]) => k !== 'twist' && o)
        .map(([k, o]) => [o, k]),
    );
    return {
      kind: 'mech',
      joints: MR.MJ.filter(([k]) => k !== 'root' && (k === 'drop' || obj[k])),
      axes: MR.MJ_AXES,
      groups: GROUPS,
      limits: LIMITS,
      obj,
      pose: (clip, ph) => MR.clipPose(clip, ph),
      mirror: (P) => MR.mirrorPose(P),
      toRad: MechRig.toRad,
      eff: (k) => {
        const s = k.endsWith('R') ? 'r' : 'l';
        if (k.startsWith('hand')) return this.A[s] && (this.A[s].hand || this.A[s].weapon);
        return this.LR[s] && this.LR[s].foot;
      },
      ikJoints: (k) => {
        const U = k.slice(-1);
        return k.startsWith('hand') ? ['up' + U, 'fore' + U] : ['thigh' + U, 'knee' + U];
      },
      refresh: () => this.root.updateMatrixWorld(true),
      pickJoint: (hit) => {
        for (let o = hit.object; o; o = o.parent) if (pick.has(o)) return pick.get(o);
        return null;
      },
      // 腳掌保持水平（大腿＋膝＋腳掌＝0）
      flatFoot: (side, out) => {
        const U = side.toUpperCase();
        if (out['thigh' + U] && out['knee' + U])
          out['foot' + U] = [Math.round(-(out['thigh' + U][0] + out['knee' + U][0]) * 10) / 10];
      },
    };
  }
  // 片段格式的度數 → 弧度
  static toRad(p) {
    const out = {};
    for (const j in p) out[j] = j === 'drop' || j === 'root' ? p[j].slice() : p[j].map((x) => x * R);
    return out;
  }
  // 靜止時量的指標
  setup() {
    const m = this.rig,
      LR = this.LR;
    this.zero();
    const root = this.root;
    const wp = (o) => o.getWorldPosition(V());
    const bl = (w) => root.worldToLocal(w.clone());
    const mR = bl(wp(LR.r.thigh)).sub(bl(wp(LR.l.thigh)));
    mR.y = 0;
    mR.normalize();
    const mU = V(0, 1, 0),
      mF = mU.clone().cross(mR);
    const dirW = (d) => root.localToWorld(d.clone()).sub(root.localToWorld(V()));
    const ptr = (o, w) => o.worldToLocal(w.clone());
    const P = {};
    for (const s of ['r', 'l']) {
      const L = LR[s],
        a = this.A[s];
      P['toe' + s] = ptr(L.foot, wp(L.foot).add(dirW(mF)));
      P['leg' + s] = { knee: ptr(L.thigh, wp(L.knee)), ankle: ptr(L.knee, wp(L.foot)), toe: P['toe' + s] };
      if (a) P['arm' + s] = { elbow: ptr(a.up, wp(a.fore)), wrist: ptr(a.fore, wp(a.hand || a.weapon)) };
    }
    P.tU = ptr(m.torso, wp(m.torso).add(dirW(mU)));
    P.tR = ptr(m.torso, wp(m.torso).add(dirW(mR)));
    P.pU = ptr(m.legsG, wp(m.legsG).add(dirW(mU)));
    if (m.head) P.hF = ptr(m.head, wp(m.head).add(dirW(mF)));
    this.hip0 = (bl(wp(LR.r.thigh)).y + bl(wp(LR.l.thigh)).y) / 2;
    this.ank0 = Math.min(bl(wp(LR.r.foot)).y, bl(wp(LR.l.foot)).y);
    this.ax = { mR, mU, mF };
    this.P = P;
  }
  // 目前的姿勢 → 身體座標的骨頭方向（右, 上, 前）與髖高（以靜止的髖高為 1）
  measure() {
    const m = this.rig,
      K = this.P,
      { mR, mU, mF } = this.ax,
      root = this.root;
    root.updateMatrixWorld(true);
    const wp = (o) => o.getWorldPosition(V());
    const bl = (w) => root.worldToLocal(w.clone());
    const body = (v) => [v.dot(mR), v.dot(mU), v.dot(mF)];
    const dir = (a, b) => body(b.clone().sub(a).normalize());
    const at = (o, loc) => bl(o.localToWorld(loc.clone()));
    const out = {};
    for (const s of ['r', 'l']) {
      const L = this.LR[s],
        a = this.A[s];
      const hp = bl(wp(L.thigh)),
        kn = bl(wp(L.knee)),
        an = bl(wp(L.foot));
      out['thigh' + s] = dir(hp, kn);
      out['shin' + s] = dir(kn, an);
      out['foot' + s] = dir(an, at(L.foot, K['toe' + s]));
      if (a) {
        out['up' + s] = dir(bl(wp(a.up)), bl(wp(a.fore)));
        out['fore' + s] = dir(bl(wp(a.fore)), bl(wp(a.hand || a.weapon)));
      }
    }
    const tp = bl(wp(m.torso));
    out.chestU = dir(tp, at(m.torso, K.tU));
    out.chestR = dir(tp, at(m.torso, K.tR));
    out.pelvU = dir(bl(wp(m.legsG)), at(m.legsG, K.pU));
    out.pelvR = dir(bl(wp(this.LR.l.thigh)), bl(wp(this.LR.r.thigh)));
    if (m.head) out.headF = dir(bl(wp(m.head)), at(m.head, K.hF));
    const hy = (bl(wp(this.LR.r.thigh)).y + bl(wp(this.LR.l.thigh)).y) / 2;
    out.hipY = (hy - this.ank0) / (this.hip0 - this.ank0);
    return out;
  }
  // 人體動作 → 片段。frames：每格的關節世界位置（Z 朝上，soma.world）；ref：參考姿勢（Y 朝上，soma.refPos）
  // o：{ names, hz, keysT（關鍵影格的時間 0～1）, seg（每段的格數）, T（原本的長度）, ts（放慢倍率）, warp, mask（{ 關節: false }＝不擬合，用 keep 的值） }
  fit(frames0, ref0, o) {
    const m = this.rig,
      LR = this.LR,
      A = this.A,
      P = this.P;
    const J = o.names,
      ix = (n) => J.indexOf(n);
    const frames = frames0.map((f) => f.map((a) => V(a[0], a[1], a[2])));
    const ref = ref0.map((a) => V(a[0], -a[2], a[1])); // Y 朝上 → Z 朝上
    const UPv = V(0, 0, 1);
    const headingOf = (f) => {
      const r = f[ix('RightLeg')].clone().sub(f[ix('LeftLeg')]);
      r.z = 0;
      return Math.atan2(r.y, r.x);
    };
    const raw = frames.map(headingOf);
    for (let i = 1; i < raw.length; i++) while (raw[i] - raw[i - 1] > Math.PI) raw[i] -= Math.PI * 2;
    for (let i = 1; i < raw.length; i++) while (raw[i] - raw[i - 1] < -Math.PI) raw[i] += Math.PI * 2;
    const smooth = raw.map((_, i) => {
      let s = 0,
        n = 0;
      for (let k = -8; k <= 8; k++) {
        s += raw[Math.min(raw.length - 1, Math.max(0, i + k))];
        n++;
      }
      return s / n;
    });
    const basis = (a) => {
      const Rv = V(Math.cos(a), Math.sin(a), 0);
      return { R: Rv, U: UPv.clone(), F: UPv.clone().cross(Rv) };
    };
    const toBody = (v, B) => V(v.dot(B.R), v.dot(B.U), v.dot(B.F));
    this.zero();
    const root = this.root;
    const wp = (ob) => ob.getWorldPosition(V());
    const bl = (w) => root.worldToLocal(w.clone());
    const { mR, mU, mF } = this.ax;
    const toMech = (b) =>
      mR.clone().multiplyScalar(b.x).add(mU.clone().multiplyScalar(b.y)).add(mF.clone().multiplyScalar(b.z));
    const torsoUp = P.tU,
      torsoR = P.tR,
      headF = P.hF;
    const hipH = bl(wp(LR.r.thigh)).y;
    const ank0 = Math.min(bl(wp(LR.r.foot)).y, bl(wp(LR.l.foot)).y);
    const dirOf = (ob, loc) =>
      bl(ob.localToWorld(loc.clone()))
        .sub(bl(wp(ob)))
        .normalize();
    const fit = (params, err) => {
      let best = err();
      for (const st of [0.4, 0.15, 0.05, 0.015, 0.005]) {
        for (let it = 0; it < 6; it++) {
          let imp = false;
          for (const [ob, ax, lo = -9, hi = 9] of params) {
            for (const d of [st, -st]) {
              if (ob.rotation[ax] + d < lo || ob.rotation[ax] + d > hi) continue;
              ob.rotation[ax] += d;
              ob.updateMatrixWorld(true);
              const e = err();
              if (e < best - 1e-7) {
                best = e;
                imp = true;
              } else {
                ob.rotation[ax] -= d;
                ob.updateMatrixWorld(true);
              }
            }
          }
          if (!imp) break;
        }
      }
      return best;
    };
    const cosErr = (a, b) => 1 - a.dot(b);
    const Bref = basis(headingOf(ref));
    const spineOf = (f, B) => toBody(f[ix('Neck1')].clone().sub(f[ix('Spine1')]), B).normalize();
    const shoulderOf = (f, B) => toBody(f[ix('RightArm')].clone().sub(f[ix('LeftArm')]), B).normalize();
    const headFOf = (f, B) => {
      const up = toBody(f[ix('Head')].clone().sub(f[ix('Neck2')]), B).normalize();
      const r = toBody(f[ix('RightEye')].clone().sub(f[ix('LeftEye')]), B).normalize();
      return up.clone().cross(r).normalize();
    };
    const toeElev = (f, B, s) => {
      const d = toBody(f[ix(s + 'ToeBase')].clone().sub(f[ix(s + 'Foot')]), B).normalize();
      return Math.asin(Math.max(-1, Math.min(1, d.y)));
    };
    const frameRot = (u0, r0, u1, r1) => {
      const m0 = new THREE.Matrix4().makeBasis(r0, u0, r0.clone().cross(u0).normalize().negate());
      const f1 = r1
        .clone()
        .sub(u1.clone().multiplyScalar(r1.dot(u1)))
        .normalize();
      const m1 = new THREE.Matrix4().makeBasis(f1, u1, f1.clone().cross(u1).normalize().negate());
      return m1.multiply(m0.transpose());
    };
    const sp0 = spineOf(ref, Bref),
      sh0 = shoulderOf(ref, Bref);
    const sh0o = sh0
      .clone()
      .sub(sp0.clone().multiplyScalar(sh0.dot(sp0)))
      .normalize();
    const hf0 = headFOf(ref, Bref);
    const te0 = { Right: toeElev(ref, Bref, 'Right'), Left: toeElev(ref, Bref, 'Left') };
    const footZ0 = ref[ix('RightFoot')].z;
    const hip0 = ref[ix('Hips')].z,
      k = hipH / hip0;
    const WARP = !!(o.warp && o.seg && o.keysT);
    const bnd = [0];
    if (WARP) for (const n of o.seg) bnd.push(bnd[bnd.length - 1] + n);
    const warpT = (i) => {
      if (!WARP) return i / Math.max(1, frames.length - 1);
      let s = 0;
      while (s < o.seg.length - 1 && i > bnd[s + 1]) s++;
      const u = Math.min(1, (i - bnd[s]) / o.seg[s]);
      return o.keysT[s] + u * (o.keysT[s + 1] - o.keysT[s]);
    };
    const keys = [],
      track = [],
      errs = [];
    // 扭轉的連續（docs/motion-workshop-design.md 10.2）：手臂與腿從上一格的角度開始找、加一點和上一格差多少的懲罰，
    // 上臂下垂、手肘伸直時沿骨頭的扭轉沒有唯一解，從零開始找會左右跳
    const prev = new Map(),
      REG = 0.02;
    const warm = (params) => {
      const p0 = params.map(([ob, ax]) => {
        const v = prev.get(ob);
        if (v && v[ax] !== undefined) ob.rotation[ax] = v[ax];
        return v ? v[ax] : undefined;
      });
      params[0][0].updateMatrixWorld(true);
      return () =>
        params.reduce(
          (s, [ob, ax], n) => (p0[n] === undefined ? s : s + REG * (ob.rotation[ax] - p0[n]) ** 2),
          0,
        );
    };
    const keep = (params) => {
      for (const [ob, ax] of params) {
        const v = prev.get(ob) || {};
        v[ax] = ob.rotation[ax];
        prev.set(ob, v);
      }
    };
    const f0 = frames[0];
    frames.forEach((f, i) => {
      this.zero();
      const B = basis(smooth[i]);
      const pose = {};
      let e = 0;
      m.legsG.rotation.y = -(raw[i] - smooth[i]);
      m.legsG.updateMatrixWorld(true);
      pose.hip = [m.legsG.rotation.y * D2];
      const Rt = frameRot(sp0, sh0o, spineOf(f, B), shoulderOf(f, B));
      const tU2 = toMech(V(0, 1, 0).applyMatrix4(Rt)).normalize(),
        tR2 = toMech(V(1, 0, 0).applyMatrix4(Rt)).normalize();
      e += fit(
        [
          [m.torso, 'x', -1.2, 1.2],
          [m.torso, 'y', -1.3, 1.3],
          [m.torso, 'z', -0.6, 0.6],
        ],
        () => cosErr(dirOf(m.torso, torsoUp), tU2) + cosErr(dirOf(m.torso, torsoR), tR2),
      );
      pose.torso = [m.torso.rotation.x * D2, m.torso.rotation.z * D2];
      pose.twist = [m.torso.rotation.y * D2];
      if (m.head && headF) {
        const q = new THREE.Quaternion().setFromUnitVectors(hf0, headFOf(f, B));
        const tgt = toMech(V(0, 0, 1).applyQuaternion(q)).normalize();
        fit(
          [
            [m.head, 'x', -0.9, 0.9],
            [m.head, 'y', -1.4, 1.4],
          ],
          () => cosErr(dirOf(m.head, headF), tgt),
        );
        pose.head = [m.head.rotation.x * D2, m.head.rotation.y * D2];
      }
      for (const [s, S] of [
        ['r', 'Right'],
        ['l', 'Left'],
      ]) {
        const a = A[s];
        if (!a) continue;
        const el = toMech(toBody(f[ix(S + 'ForeArm')].clone().sub(f[ix(S + 'Arm')]), B)).normalize(),
          wr = toMech(toBody(f[ix(S + 'Hand')].clone().sub(f[ix(S + 'ForeArm')]), B)).normalize();
        const pa = P['arm' + s];
        const ap = [
          [a.up, 'x'],
          [a.up, 'y', -1.6, 1.6],
          [a.up, 'z'],
          [a.fore, 'x', -0.05, 2.6],
          [a.fore, 'y', -0.9, 0.9],
        ];
        const reg = warm(ap);
        e += fit(
          ap,
          () => cosErr(dirOf(a.up, pa.elbow), el) + 0.7 * cosErr(dirOf(a.fore, pa.wrist), wr) + reg(),
        );
        keep(ap);
        const U = s.toUpperCase();
        pose['up' + U] = [a.up.rotation.x * D2, a.up.rotation.y * D2, a.up.rotation.z * D2];
        pose['fore' + U] = [a.fore.rotation.x * D2, a.fore.rotation.y * D2];
      }
      for (const [s, S] of [
        ['r', 'Right'],
        ['l', 'Left'],
      ]) {
        const L = LR[s],
          pl = P['leg' + s];
        const kd = toMech(toBody(f[ix(S + 'Shin')].clone().sub(f[ix(S + 'Leg')]), B)).normalize(),
          ad = toMech(toBody(f[ix(S + 'Foot')].clone().sub(f[ix(S + 'Shin')]), B)).normalize();
        const lp = [
          [L.thigh, 'x', -1.4, 2.3],
          [L.thigh, 'y', -0.6, 0.6],
          [L.thigh, 'z', -0.9, 0.9],
          [L.knee, 'x', -2.6, 0.03],
        ];
        const lreg = warm(lp);
        e += fit(
          lp,
          () => cosErr(dirOf(L.thigh, pl.knee), kd) + cosErr(dirOf(L.knee, pl.ankle), ad) + lreg(),
        );
        keep(lp);
        const el = toeElev(f, B, S) - te0[S];
        fit([[L.foot, 'x', -1.2, 1.2]], () => {
          const d = dirOf(L.foot, pl.toe);
          return Math.abs(Math.asin(Math.max(-1, Math.min(1, d.y))) - el);
        });
        const U = s.toUpperCase();
        pose['thigh' + U] = [L.thigh.rotation.x * D2, L.thigh.rotation.y * D2, L.thigh.rotation.z * D2];
        pose['knee' + U] = [L.knee.rotation.x * D2];
        pose['foot' + U] = [L.foot.rotation.x * D2];
      }
      // 高低：腳踝比靜止時高多少＝整台要壓低多少；人離地的部分交給整台的高度
      const ank = Math.min(bl(wp(LR.r.foot)).y, bl(wp(LR.l.foot)).y) - ank0;
      const air = Math.max(0, (Math.min(f[ix('RightFoot')].z, f[ix('LeftFoot')].z) - footZ0) * k);
      const net = ank - air;
      pose.drop = [Math.max(0, net) / this.MR.MB];
      const dp = f[ix('Hips')].clone().sub(f0[ix('Hips')]);
      track.push({ x: dp.x * k, y: dp.y * k, up: Math.max(0, -net), yaw: smooth[i] - smooth[0] });
      for (const j in pose) pose[j] = pose[j].map((v) => Math.round(v * 100) / 100);
      keys.push({ t: warpT(i), e: 'lin', p: pose });
      errs.push(e);
    });
    this.zero();
    const T = WARP ? o.T * o.ts : (frames.length / o.hz) * o.ts;
    return {
      clip: { name: o.name || '', T, air: true, direct: true, keys },
      track,
      errs,
      err: errs.reduce((a, b) => a + b, 0) / Math.max(1, errs.length),
      k,
    };
  }
}
