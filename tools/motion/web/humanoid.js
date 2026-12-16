// 動作工坊：一般的人形 GLB 骨架（別的遊戲：Mixamo、VRM、UE、Unity Humanoid、Quaternius…）。
// 和機甲骨架（mech.js）同一套介面：spec()、apply(姿勢)、measure()、fit(人體動作)，工坊的其他部分不分兩套。
// 姿勢的格式（片段的關鍵影格 p）：每個關節是「身體座標裡的旋轉」（度，Euler XYZ；x＝繞身體的右方（前後彎）、
//   y＝繞上方（左右轉）、z＝繞後方（側擺））。關節的世界變化 Δw＝A·Δ·A⁻¹（A＝身體座標 → 世界），
//   骨頭的局部旋轉 L＝Pr⁻¹·Δw·Pr·L靜止（Pr＝父骨頭靜止時的世界旋轉），所以一條鏈上骨頭的世界變化＝各關節 Δw 依序相乘，
//   擬合可以直接算（不用數值逼近）。drop＝骨盆往下（以髖高 1.93 換算：和機甲的姿勢同一個比例；負的＝往上）。
//   hips＝整個骨盆（含下半身）、spine＝骨盆到胸口（平均分給中間的脊椎骨）、head＝胸口到頭（分給脖子與頭）。
import { evalClip } from './post.js';

const R2D = 180 / Math.PI;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();
// 顯示的大小：放大到機甲的身高（鏡頭、比較、人體骨架的線都照機甲的尺寸），輸出的動畫照原本的單位
export const SHOW_H = 9.7;

// 對應的槽位
export const SLOTS = [
  ['hips', '骨盆'],
  ['spine', '脊椎'],
  ['chest', '胸'],
  ['upperChest', '上胸（選用）'],
  ['neck', '脖子（選用）'],
  ['head', '頭'],
  ['lShoulder', '左肩（選用）'],
  ['lUpperArm', '左上臂'],
  ['lLowerArm', '左前臂'],
  ['lHand', '左手'],
  ['rShoulder', '右肩（選用）'],
  ['rUpperArm', '右上臂'],
  ['rLowerArm', '右前臂'],
  ['rHand', '右手'],
  ['lUpperLeg', '左大腿'],
  ['lLowerLeg', '左小腿'],
  ['lFoot', '左腳'],
  ['lToes', '左腳尖（選用）'],
  ['rUpperLeg', '右大腿'],
  ['rLowerLeg', '右小腿'],
  ['rFoot', '右腳'],
  ['rToes', '右腳尖（選用）'],
];
export const OPTIONAL = new Set(['upperChest', 'neck', 'lShoulder', 'rShoulder', 'lToes', 'rToes']);
// VRM 的 humanBones → 槽位
const VRM = {
  hips: 'hips',
  spine: 'spine',
  chest: 'chest',
  upperChest: 'upperChest',
  neck: 'neck',
  head: 'head',
  leftShoulder: 'lShoulder',
  leftUpperArm: 'lUpperArm',
  leftLowerArm: 'lLowerArm',
  leftHand: 'lHand',
  rightShoulder: 'rShoulder',
  rightUpperArm: 'rUpperArm',
  rightLowerArm: 'rLowerArm',
  rightHand: 'rHand',
  leftUpperLeg: 'lUpperLeg',
  leftLowerLeg: 'lLowerLeg',
  leftFoot: 'lFoot',
  leftToes: 'lToes',
  rightUpperLeg: 'rUpperLeg',
  rightLowerLeg: 'rLowerLeg',
  rightFoot: 'rFoot',
  rightToes: 'rToes',
};
// 名稱比對（去掉前綴、左右之後）：[槽位（大寫開頭＝分左右）, 規則]。脊椎與胸另外照父子關係排
const PATTERNS = [
  ['hips', /^(hips?|pelvis|roothips)$/],
  ['neck', /^(neck|neck0?1)$/],
  ['head', /^head$/],
  ['Shoulder', /^(shoulder|clavicle|collar(bone)?)$/],
  ['UpperArm', /^(upperarm|arm|uparm|bicep)$/],
  ['LowerArm', /^(lowerarm|forearm|elbow|lowarm)$/],
  ['Hand', /^(hand|wrist)$/],
  ['UpperLeg', /^(upperleg|upleg|thigh|upperthigh|hip)$/],
  ['LowerLeg', /^(lowerleg|leg|calf|shin|knee)$/],
  ['Foot', /^(foot|ankle)$/],
  ['Toes', /^(toes?|toebase|ball|toe0?1)$/],
];
// 骨頭的名稱 → { side: 'l'|'r'|'', base }
// （three.js 載入時把 . : / 拿掉了：UpperArm.L → UpperArmL、mixamorig:Hips → mixamorigHips）
export function normName(n) {
  let s = String(n || '')
    .replace(/^mixamorig\d*[:_]?/i, '')
    .replace(/^(J_Bip_|J_Adj_|J_Sec_|DEF[-_]|ORG[-_]|Bip0?1[\s_]?)/i, '');
  let side = '';
  const rules = [
    [/^(left|l)[\s._-]+/i, 'l'],
    [/^(right|r)[\s._-]+/i, 'r'],
    [/[\s._-]+(left|l)$/i, 'l'],
    [/[\s._-]+(right|r)$/i, 'r'],
    [/^left/i, 'l'],
    [/^right/i, 'r'],
    [/left$/i, 'l'],
    [/right$/i, 'r'],
  ];
  for (const [re, sd] of rules)
    if (re.test(s)) {
      side = sd;
      s = s.replace(re, '');
      break;
    }
  if (!side) {
    const m = /^(.*[a-z0-9])([LR])$/.exec(s); // UpperArmL
    if (m) {
      side = m[2].toLowerCase();
      s = m[1];
    }
  }
  return { side, base: s.toLowerCase().replace(/[\s._-]/g, '') };
}
// 自動對應：VRM 的擴充優先，否則照名稱，脊椎與胸照骨盆到脖子之間的骨頭
export async function detectBones(gltf, bones) {
  const json = gltf && gltf.parser && gltf.parser.json;
  const ext = (json && json.extensions) || {};
  const hb1 = ext.VRMC_vrm && ext.VRMC_vrm.humanoid && ext.VRMC_vrm.humanoid.humanBones;
  const hb0 = ext.VRM && ext.VRM.humanoid && ext.VRM.humanoid.humanBones;
  if (hb1 || hb0) {
    const map = {};
    const list = hb1
      ? Object.entries(hb1).map(([k, v]) => [k, v && v.node])
      : hb0.map((x) => [x.bone, x.node]);
    for (const [k, idx] of list) {
      const slot = VRM[k];
      if (!slot || idx == null) continue;
      const o = await gltf.parser.getDependency('node', idx);
      if (o && o.name) map[slot] = o.name;
    }
    return { map, src: hb1 ? 'VRM 1.0' : 'VRM 0.x' };
  }
  return { map: detectByName(bones), src: bones.some((b) => /^mixamorig/i.test(b.name)) ? 'Mixamo' : '名稱' };
}
export function detectByName(bones) {
  const map = {},
    obj = {};
  for (const b of bones) {
    const { side, base } = normName(b.name);
    for (const [k, re] of PATTERNS) {
      if (!re.test(base)) continue;
      const slot = /^[A-Z]/.test(k) ? (side ? side + k : null) : side ? null : k;
      if (slot && !obj[slot]) {
        obj[slot] = b; // 同名的取先遇到的（靠近根）
        map[slot] = b.name;
      }
      if (slot) break;
    }
  }
  const top = obj.neck || obj.head;
  if (obj.hips && top) {
    const chain = [];
    for (let o = top.parent; o && o !== obj.hips; o = o.parent) chain.unshift(o);
    if (chain.length) {
      map.spine = chain[0].name;
      map.chest = chain[Math.min(1, chain.length - 1)].name;
      if (chain.length >= 3) map.upperChest = chain[chain.length - 1].name;
    }
  }
  return map;
}
export function missingSlots(map) {
  return SLOTS.filter(([k]) => !OPTIONAL.has(k) && !map[k]).map(([k]) => k);
}

// 關節（片段的鍵）
const XYZ = ['x', 'y', 'z'];
export const HJ = [
  ['hips', '骨盆（含下半身）', XYZ],
  ['drop', '壓低', ['y']],
  ['spine', '上身', XYZ],
  ['head', '頭', XYZ],
  ['upR', '右上臂', XYZ],
  ['foreR', '右前臂', XYZ],
  ['handR', '右手腕', XYZ],
  ['upL', '左上臂', XYZ],
  ['foreL', '左前臂', XYZ],
  ['handL', '左手腕', XYZ],
  ['thighR', '右大腿', XYZ],
  ['kneeR', '右膝', XYZ],
  ['footR', '右腳掌', XYZ],
  ['thighL', '左大腿', XYZ],
  ['kneeL', '左膝', XYZ],
  ['footL', '左腳掌', XYZ],
];
const HJ_AXES = Object.fromEntries(HJ.map(([k, , a]) => [k, a]));
export const H_GROUPS = {
  torso: { name: '骨盆與上身', j: ['hips', 'drop', 'spine'] },
  head: { name: '頭', j: ['head'] },
  armR: { name: '右手', j: ['upR', 'foreR', 'handR'] },
  armL: { name: '左手', j: ['upL', 'foreL', 'handL'] },
  legs: { name: '雙腳', j: ['thighR', 'kneeR', 'footR', 'thighL', 'kneeL', 'footL'] },
};
const FREE = [-180, 180];
const H_LIMITS = Object.fromEntries(HJ.map(([k, , a]) => [k, a.map(() => FREE)]));
H_LIMITS.drop = [[-3, 4]];
// 關節 → 骨頭的槽位（spine／head 分給多根）
const JOINT_SLOTS = {
  hips: ['hips'],
  spine: ['spine', 'chest', 'upperChest'],
  head: ['neck', 'head'],
  upR: ['rUpperArm'],
  foreR: ['rLowerArm'],
  handR: ['rHand'],
  upL: ['lUpperArm'],
  foreL: ['lLowerArm'],
  handL: ['lHand'],
  thighR: ['rUpperLeg'],
  kneeR: ['rLowerLeg'],
  footR: ['rFoot'],
  thighL: ['lUpperLeg'],
  kneeL: ['lLowerLeg'],
  footL: ['lFoot'],
};
const NEXT = {
  rUpperArm: 'rLowerArm',
  rLowerArm: 'rHand',
  lUpperArm: 'lLowerArm',
  lLowerArm: 'lHand',
  rUpperLeg: 'rLowerLeg',
  rLowerLeg: 'rFoot',
  lUpperLeg: 'lLowerLeg',
  lLowerLeg: 'lFoot',
};
const isLen = (j) => j === 'drop' || j === 'root';
// 左右鏡像（弧度或度都可以）：左右對調，繞上方、後方的角度變號（身體座標的 X 鏡射）
export function mirrorHuman(P) {
  const out = {};
  for (const j in P) {
    const v = P[j];
    const to = j.endsWith('R') ? j.slice(0, -1) + 'L' : j.endsWith('L') ? j.slice(0, -1) + 'R' : j;
    out[to] = isLen(j) ? v.slice() : v.map((x, n) => (n === 0 ? x : -x));
  }
  return out;
}
const qPow = (q, t) => Q().slerp(q, t);
const uniq = (a) => [...new Set(a)];

export class HumanRig {
  // gltf：GLTFLoader 的結果；map：{ 槽位: 骨頭名稱 }
  constructor(gltf, map) {
    this.gltf = gltf;
    this.map = map;
    this.root = new THREE.Group();
    const scene = gltf.scene;
    this.scene = scene;
    this.root.add(scene);
    scene.updateMatrixWorld(true);
    const byName = {};
    scene.traverse((o) => {
      if (o.name && (!byName[o.name] || (o.isBone && !byName[o.name].isBone))) byName[o.name] = o;
    });
    this.byName = byName;
    this.bones = [];
    scene.traverse((o) => o.isBone && this.bones.push(o));
    this.B = {};
    for (const [k] of SLOTS) if (map[k] && byName[map[k]]) this.B[k] = byName[map[k]];
    this.missing = missingSlots(Object.fromEntries(Object.keys(this.B).map((k) => [k, 1])));
    this.ok = this.missing.length === 0;
    // 腳底貼地、放大到機甲的身高（原本的變換留著：輸出 GLB 時換回去）
    this.scene0 = { p: scene.position.clone(), s: scene.scale.clone() };
    const box = new THREE.Box3().setFromObject(scene);
    this.height0 = Math.max(0.01, box.max.y - box.min.y);
    this.showK = SHOW_H / this.height0;
    scene.scale.multiplyScalar(this.showK);
    scene.updateMatrixWorld(true);
    const box2 = new THREE.Box3().setFromObject(scene);
    scene.position.y -= box2.min.y;
    scene.traverse((o) => {
      if (o.isMesh) o.frustumCulled = false;
    });
    this.root.updateMatrixWorld(true);
    // 擺姿勢的旋轉環掛的代理物件（G＝父鏈的世界變化·A，J＝關節的 Δ（身體座標））
    this.gz = new THREE.Group();
    this.gz.userData.helper = true;
    this.root.add(this.gz);
    this.G = {};
    this.J = {};
    for (const [j] of HJ) {
      if (j === 'drop') continue;
      this.G[j] = new THREE.Group();
      this.J[j] = new THREE.Object3D();
      this.G[j].add(this.J[j]);
      this.gz.add(this.G[j]);
    }
    this.drop = 0;
    if (this.ok) this.setup();
  }
  setup() {
    const wp = (o) => o.getWorldPosition(V());
    this.rest = new Map();
    this.restWq = new Map();
    const all = new Set(this.bones);
    for (const k in this.B) for (let o = this.B[k]; o && o !== this.root; o = o.parent) all.add(o);
    for (const o of all) {
      this.rest.set(o, { q: o.quaternion.clone(), p: o.position.clone() });
      this.restWq.set(o, o.getWorldQuaternion(Q()));
    }
    this.hipsRestP = this.B.hips.position.clone();
    this.hipsParent = this.B.hips.parent;
    // 不在骨盆底下的大腿／脊椎：位置跟著骨盆搬
    const under = (b, a) => {
      for (let o = b.parent; o; o = o.parent) if (o === a) return true;
      return false;
    };
    const spine0 = this.B.spine;
    this.anchors = [spine0, this.B.rUpperLeg, this.B.lUpperLeg].filter((b) => b && !under(b, this.B.hips));
    this.restWp = new Map();
    for (const b of [this.B.hips, ...this.anchors]) this.restWp.set(b, wp(b));
    // 身體座標：右＝右大腿 − 左大腿（水平）、上＝+Y、前＝上 × 右；A＝(右, 上, 後) → 世界（右手座標系）
    const R = wp(this.B.rUpperLeg).sub(wp(this.B.lUpperLeg));
    R.y = 0;
    R.normalize();
    const U = V(0, 1, 0);
    const F = U.clone().cross(R);
    this.ax = { mR: R, mU: U, mF: F };
    this.A = Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(R, U, F.clone().negate()));
    this.Ai = this.A.clone().invert();
    this.hip0 = (wp(this.B.rUpperLeg).y + wp(this.B.lUpperLeg).y) / 2;
    this.ank0 = Math.min(wp(this.B.rFoot).y, wp(this.B.lFoot).y);
    this.dropK = this.hip0 / 1.93;
    this.restDir = {};
    for (const k in NEXT) this.restDir[k] = wp(this.B[NEXT[k]]).sub(wp(this.B[k])).normalize();
    // 骨頭的線段（點選關節時找最近的）
    this.segs = [];
    for (const [j, sl] of Object.entries(JOINT_SLOTS))
      for (const s of sl) {
        const b = this.B[s];
        if (!b) continue;
        const c = NEXT[s] ? this.B[NEXT[s]] : b.children.find((x) => x.isBone) || null;
        this.segs.push({ j, a: b, b: c });
      }
    this.effs = { handR: this.B.rHand, handL: this.B.lHand, footR: this.B.rFoot, footL: this.B.lFoot };
    this.zero();
  }
  // 身體座標的 Δ ↔ 世界的變化
  toW(q) {
    return this.A.clone().multiply(q).multiply(this.Ai);
  }
  toB(q) {
    return this.Ai.clone().multiply(q).multiply(this.A);
  }
  spec() {
    const self = this;
    return {
      kind: 'human',
      joints: HJ,
      axes: HJ_AXES,
      groups: H_GROUPS,
      limits: H_LIMITS,
      obj: this.J,
      pose: (clip, ph) => evalClip(clip, ph, HJ_AXES),
      mirror: mirrorHuman,
      toRad: HumanRig.toRad,
      eff: (k) => this.effs[k],
      ikJoints: (k) =>
        ({
          handR: ['upR', 'foreR'],
          handL: ['upL', 'foreL'],
          footR: ['thighR', 'kneeR'],
          footL: ['thighL', 'kneeL'],
        })[k],
      refresh: () => this.sync(),
      // 點到模型（蒙皮網格）：找離命中點最近的骨頭
      pickJoint(hit) {
        let best = null,
          bd = Infinity;
        const p = hit.point,
          seg = new THREE.Line3();
        for (const s of self.segs) {
          const a = s.a.getWorldPosition(V());
          const b = s.b ? s.b.getWorldPosition(V()) : a.clone();
          seg.set(a, b);
          const d = seg.closestPointToPoint(p, true, V()).distanceTo(p);
          if (d < bd) {
            bd = d;
            best = s.j;
          }
        }
        return best;
      },
      // 拖腳時腳掌保持水平：腳的世界變化只留骨盆的左右轉
      flatFoot(side, out) {
        const U = side.toUpperCase();
        const kn = self.dW(side + 'LowerLeg');
        const want = self.toW(Q().setFromAxisAngle(V(0, 1, 0), self.J.hips.rotation.y));
        const e = new THREE.Euler().setFromQuaternion(self.toB(kn.invert().multiply(want)), 'XYZ');
        out['foot' + U] = [e.x, e.y, e.z].map((x) => Math.round(x * R2D * 10) / 10);
      },
    };
  }
  showWeapons() {}
  zero() {
    for (const [o, r] of this.rest) {
      o.quaternion.copy(r.q);
      o.position.copy(r.p);
    }
    for (const k in this.J) this.J[k].rotation.set(0, 0, 0);
    this.drop = 0;
    this.sync();
  }
  // 代理物件（J 的 rotation、drop）→ 骨頭。每根對應到的骨頭照「整條鏈的世界變化 D」設定：
  //   W＝D·W靜止 → L＝W父(目前)⁻¹·W（不靠父子關係：有些骨架的大腿不在骨盆底下，例如 Quaternius）。
  //   沒對應到的骨頭（肩、扭轉骨、多的脊椎）保持局部的靜止值，跟著父骨頭走。
  // 大腿或脊椎不在骨盆底下時（anchors），位置也照骨盆的旋轉與壓低搬過去。
  sync() {
    const dq = (j) => this.toW(Q().setFromEuler(this.J[j].rotation));
    const setW = (b, D) => {
      const pw = b.parent.getWorldQuaternion(Q()); // 會先更新父的世界矩陣
      b.quaternion.copy(pw.invert().multiply(D).multiply(this.restWq.get(b)));
    };
    const C = (this.chainC = {});
    let Dh = dq('hips');
    const ro = this.rootOff; // { p: 世界的位移, yaw }：輸出帶位移的動畫時（export.js）
    // 骨盆：旋轉與壓低
    const hb = this.B.hips;
    hb.position.copy(this.hipsRestP);
    for (const a of this.anchors) a.position.copy(this.rest.get(a).p);
    if (this.drop) {
      this.hipsParent.updateWorldMatrix(true, false);
      const w = this.hipsParent.localToWorld(this.hipsRestP.clone());
      w.y -= this.drop * this.dropK;
      hb.position.copy(this.hipsParent.worldToLocal(w));
    }
    if (ro) {
      hb.parent.updateWorldMatrix(true, false);
      const O = this.root.getWorldPosition(V());
      const w = hb
        .getWorldPosition(V())
        .sub(O)
        .applyAxisAngle(V(0, 1, 0), ro.yaw)
        .add(O)
        .add(ro.p);
      hb.position.copy(hb.parent.worldToLocal(w));
      Dh = Q()
        .setFromAxisAngle(V(0, 1, 0), ro.yaw)
        .multiply(Dh);
    }
    C.hips = Q();
    setW(hb, Dh);
    hb.updateWorldMatrix(true, false);
    const H = hb.getWorldPosition(V());
    for (const a of this.anchors) {
      const w = this.restWp.get(a).clone().sub(this.restWp.get(hb)).applyQuaternion(Dh).add(H);
      a.parent.updateWorldMatrix(true, false);
      a.position.copy(a.parent.worldToLocal(w));
    }
    // 脊椎與頭：平均分給這一段的每根骨頭（由根往上）
    const multi = (slots, base, d) => {
      const bs = uniq(slots.map((x) => this.B[x]).filter(Boolean));
      bs.forEach((b, i) => setW(b, base.clone().multiply(qPow(d, (i + 1) / bs.length))));
    };
    const Ds = dq('spine');
    C.spine = Dh.clone();
    multi(JOINT_SLOTS.spine, Dh, Ds);
    const Dc = Dh.clone().multiply(Ds);
    C.head = Dc.clone();
    multi(JOINT_SLOTS.head, Dc, dq('head'));
    // 四肢：鏈上依序相乘
    const chain = (base, list) => {
      let D = base.clone();
      for (const [j, slot] of list) {
        C[j] = D.clone();
        D = D.clone().multiply(dq(j));
        if (this.B[slot]) setW(this.B[slot], D);
      }
    };
    for (const U of ['R', 'L']) {
      const s = U.toLowerCase();
      chain(Dc, [
        ['up' + U, s + 'UpperArm'],
        ['fore' + U, s + 'LowerArm'],
        ['hand' + U, s + 'Hand'],
      ]);
      chain(Dh, [
        ['thigh' + U, s + 'UpperLeg'],
        ['knee' + U, s + 'LowerLeg'],
        ['foot' + U, s + 'Foot'],
      ]);
    }
    this.root.updateMatrixWorld(true);
    // 代理：放到骨頭上、轉成「父鏈的世界變化·A」
    const rootInv = this.root.getWorldQuaternion(Q()).invert();
    for (const j in this.G) {
      const bone = this.B[JOINT_SLOTS[j].find((x) => this.B[x])];
      if (!bone) continue;
      const g = this.G[j];
      g.position.copy(this.root.worldToLocal(bone.getWorldPosition(V())));
      g.quaternion.copy(
        rootInv
          .clone()
          .multiply(C[j] || Q())
          .multiply(this.A),
      );
    }
    this.gz.updateMatrixWorld(true);
  }
  apply(P) {
    for (const k in this.J) this.J[k].rotation.set(0, 0, 0);
    this.drop = 0;
    for (const j in P) {
      if (j === 'drop') this.drop = P[j][0] || 0;
      else if (this.J[j]) this.J[j].rotation.set(P[j][0] || 0, P[j][1] || 0, P[j][2] || 0);
    }
    this.sync();
  }
  static toRad(p) {
    const out = {};
    for (const j in p) out[j] = isLen(j) ? p[j].slice() : p[j].map((x) => (x * Math.PI) / 180);
    return out;
  }
  // 骨頭（槽位或物件）的世界旋轉相對靜止時的變化
  dW(s) {
    const b = typeof s === 'string' ? this.B[s] : s;
    if (!b || !this.restWq.has(b)) return Q();
    return b.getWorldQuaternion(Q()).multiply(this.restWq.get(b).clone().invert());
  }
  // 目前的姿勢 → 身體座標的骨頭方向（和 mech.js 的 measure 相同的鍵）
  measure() {
    const { mR, mU, mF } = this.ax;
    this.root.updateMatrixWorld(true);
    const wp = (o) => o.getWorldPosition(V());
    const body = (v) => [v.dot(mR), v.dot(mU), v.dot(mF)];
    const dir = (a, b) => body(wp(b).sub(wp(a)).normalize());
    const B = this.B,
      out = {};
    for (const s of ['r', 'l']) {
      out['thigh' + s] = dir(B[s + 'UpperLeg'], B[s + 'LowerLeg']);
      out['shin' + s] = dir(B[s + 'LowerLeg'], B[s + 'Foot']);
      out['foot' + s] = body(mF.clone().applyQuaternion(this.dW(s + 'Foot'))); // 靜止時＝正前方
      out['up' + s] = dir(B[s + 'UpperArm'], B[s + 'LowerArm']);
      out['fore' + s] = dir(B[s + 'LowerArm'], B[s + 'Hand']);
    }
    const ch = this.dW(B.upperChest ? 'upperChest' : 'chest');
    out.chestU = body(mU.clone().applyQuaternion(ch));
    out.chestR = body(mR.clone().applyQuaternion(ch));
    const hp = this.dW('hips');
    out.pelvU = body(mU.clone().applyQuaternion(hp));
    out.pelvR = body(mR.clone().applyQuaternion(hp));
    out.headF = body(mF.clone().applyQuaternion(this.dW('head')));
    const hy = (wp(B.rUpperLeg).y + wp(B.lUpperLeg).y) / 2;
    out.hipY = (hy - this.ank0) / (this.hip0 - this.ank0);
    return out;
  }
  // 人體動作（每格的 SOMA 世界位置，Z 朝上）→ 這個骨架的片段（每格一個關鍵影格）。直接算，不用數值逼近
  fit(frames0, ref0, o) {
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
      let s = 0;
      for (let k = -8; k <= 8; k++) s += raw[Math.min(raw.length - 1, Math.max(0, i + k))];
      return s / 17;
    });
    const basis = (a) => {
      const Rv = V(Math.cos(a), Math.sin(a), 0);
      return { R: Rv, U: UPv.clone(), F: UPv.clone().cross(Rv) };
    };
    const { mR, mU, mF } = this.ax;
    // SOMA 的世界向量 → 這個模型的世界（經過身體座標）
    const toRig = (v, B) => {
      const b = V(v.dot(B.R), v.dot(B.U), v.dot(B.F));
      return mR
        .clone()
        .multiplyScalar(b.x)
        .add(mU.clone().multiplyScalar(b.y))
        .add(mF.clone().multiplyScalar(b.z));
    };
    const dirOf = (f, a, b, B) => toRig(f[ix(b)].clone().sub(f[ix(a)]), B).normalize();
    // 座標軸（右、上）→ 旋轉（右、上、後）
    const frameQ = (r, u) => {
      const rr = r.clone().normalize();
      const uu = u
        .clone()
        .sub(rr.clone().multiplyScalar(u.dot(rr)))
        .normalize();
      return Q().setFromRotationMatrix(new THREE.Matrix4().makeBasis(rr, uu, rr.clone().cross(uu)));
    };
    const Bref = basis(headingOf(ref));
    const pelvF = (f, B) => frameQ(dirOf(f, 'LeftLeg', 'RightLeg', B), dirOf(f, 'Hips', 'Spine1', B));
    const chestF = (f, B) => frameQ(dirOf(f, 'LeftArm', 'RightArm', B), dirOf(f, 'Spine1', 'Neck1', B));
    const headF = (f, B) => frameQ(dirOf(f, 'LeftEye', 'RightEye', B), dirOf(f, 'Neck2', 'Head', B));
    const P0 = pelvF(ref, Bref).invert(),
      C0 = chestF(ref, Bref).invert(),
      H0 = headF(ref, Bref).invert();
    const footZ0 = Math.min(ref[ix('RightFoot')].z, ref[ix('LeftFoot')].z),
      hipZ0 = ref[ix('Hips')].z;
    const k = (this.hip0 - this.ank0) / Math.max(0.01, hipZ0 - footZ0);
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
    const eul = (qw) => {
      const e = new THREE.Euler().setFromQuaternion(this.toB(qw), 'XYZ');
      return [e.x, e.y, e.z].map((x) => Math.round(x * R2D * 100) / 100);
    };
    const keys = [];
    frames.forEach((f, i) => {
      const B = basis(smooth[i]);
      const Dh = pelvF(f, B).multiply(P0); // 世界的變化
      const Dc = chestF(f, B).multiply(C0);
      const Dhd = headF(f, B).multiply(H0);
      const pose = {};
      pose.hips = eul(Dh);
      pose.spine = eul(Dh.clone().invert().multiply(Dc));
      pose.head = eul(Dc.clone().invert().multiply(Dhd));
      // 四肢：上一節的鏈變化 C 之後，靜止方向轉到目標方向的最短旋轉
      const limb = (C, restKey, tgt) => {
        const cur = this.restDir[restKey].clone().applyQuaternion(C);
        const W = Q().setFromUnitVectors(cur, tgt).multiply(C);
        return { d: C.clone().invert().multiply(W), W };
      };
      for (const [s, S, U] of [
        ['r', 'Right', 'R'],
        ['l', 'Left', 'L'],
      ]) {
        const ua = limb(Dc, s + 'UpperArm', dirOf(f, S + 'Arm', S + 'ForeArm', B));
        const fa = limb(ua.W, s + 'LowerArm', dirOf(f, S + 'ForeArm', S + 'Hand', B));
        pose['up' + U] = eul(ua.d);
        pose['fore' + U] = eul(fa.d);
        const th = limb(Dh, s + 'UpperLeg', dirOf(f, S + 'Leg', S + 'Shin', B));
        const kn = limb(th.W, s + 'LowerLeg', dirOf(f, S + 'Shin', S + 'Foot', B));
        pose['thigh' + U] = eul(th.d);
        pose['knee' + U] = eul(kn.d);
        // 腳掌：SOMA 的腳尖方向從參考姿勢轉到這一格的旋轉＝腳的世界變化
        const r0 = dirOf(ref, S + 'Foot', S + 'ToeBase', Bref);
        const t1 = dirOf(f, S + 'Foot', S + 'ToeBase', B);
        pose['foot' + U] = eul(kn.W.clone().invert().multiply(Q().setFromUnitVectors(r0, t1)));
      }
      // 高度：骨盆離腳底的高度變化（壓低為正）；腳離地時骨盆往上
      const fz = Math.min(f[ix('RightFoot')].z, f[ix('LeftFoot')].z);
      const hz = f[ix('Hips')].z - fz;
      const air = Math.max(0, (fz - footZ0) * k);
      const dy = (hipZ0 - footZ0 - hz) * k - air;
      pose.drop = [Math.round((dy / this.dropK) * 1000) / 1000];
      keys.push({ t: warpT(i), e: 'lin', p: pose });
    });
    // 誤差：套回去量四肢的方向和目標的差（1 − cos 的平均）
    let err = 0,
      cnt = 0;
    const n = Math.min(frames.length, 12);
    const errs = new Array(frames.length).fill(0);
    const wp = (ob) => ob.getWorldPosition(V());
    for (let a = 0; a < n; a++) {
      const i = Math.floor((a * (frames.length - 1)) / Math.max(1, n - 1));
      this.apply(HumanRig.toRad(keys[i].p));
      const B = basis(smooth[i]);
      let e = 0;
      for (const [s, S] of [
        ['r', 'Right'],
        ['l', 'Left'],
      ])
        for (const [b0, b1, s0, s1] of [
          ['UpperArm', 'LowerArm', 'Arm', 'ForeArm'],
          ['LowerArm', 'Hand', 'ForeArm', 'Hand'],
          ['UpperLeg', 'LowerLeg', 'Leg', 'Shin'],
          ['LowerLeg', 'Foot', 'Shin', 'Foot'],
        ])
          e +=
            1 -
            wp(this.B[s + b1])
              .sub(wp(this.B[s + b0]))
              .normalize()
              .dot(dirOf(frames[i], S + s0, S + s1, B));
      errs[i] = e / 8;
      err += e / 8;
      cnt++;
    }
    this.zero();
    const T = WARP ? o.T * o.ts : (frames.length / o.hz) * o.ts;
    return {
      clip: { name: o.name || '', T, air: true, direct: true, keys },
      track: null,
      errs,
      err: Math.round((err / Math.max(1, cnt)) * 1e4) / 1e4,
      k: this.hip0 / hipZ0,
    };
  }
}
