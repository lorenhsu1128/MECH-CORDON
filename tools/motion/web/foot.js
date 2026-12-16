// 動作工坊：生成之後的根節點與腳底（第 4 期）。
// - rootTrack：生成的人體動作（每格的 SOMA 世界位置）→ 每格的根節點 [前, 右, 轉向]（公尺＝人體尺度、弧度；以第 1 格的朝向為準）
//   擬合（mech.js／humanoid.js 的 fit）用同樣的平滑朝向把身體轉正，所以片段是「原地」的；這條軌跡就是被拿掉的位移。
// - footLock：模型預測的著地（foot_contacts）期間，腳踝鎖在著地那一格的位置（世界＝片段的位置轉回根節點的位移），
//   兩段骨頭以數值逼近（在關節的上下限裡），著地時腳掌放平；去掉滑步。

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// 和 fit 一樣的朝向平滑（±8 格）
export function smoothHeading(frames, ix) {
  const raw = frames.map((f) => {
    const r = [f[ix.RightLeg][0] - f[ix.LeftLeg][0], f[ix.RightLeg][1] - f[ix.LeftLeg][1]];
    return Math.atan2(r[1], r[0]);
  });
  for (let i = 1; i < raw.length; i++) while (raw[i] - raw[i - 1] > Math.PI) raw[i] -= Math.PI * 2;
  for (let i = 1; i < raw.length; i++) while (raw[i] - raw[i - 1] < -Math.PI) raw[i] += Math.PI * 2;
  return raw.map((_, i) => {
    let s = 0;
    for (let k = -8; k <= 8; k++) s += raw[Math.min(raw.length - 1, Math.max(0, i + k))];
    return s / 17;
  });
}
// pos：每格的世界位置（soma.world，Z 朝上）
export function rootTrack(pos, ix) {
  const h = smoothHeading(pos, ix);
  const R0 = [Math.cos(h[0]), Math.sin(h[0])],
    F0 = [-R0[1], R0[0]];
  const p0 = pos[0][ix.Hips];
  return pos.map((f, i) => {
    const d = [f[ix.Hips][0] - p0[0], f[ix.Hips][1] - p0[1]];
    const r = (x) => Math.round(x * 1e4) / 1e4;
    return [r(d[0] * F0[0] + d[1] * F0[1]), r(d[0] * R0[0] + d[1] * R0[1]), r(h[i] - h[0])];
  });
}
// 根節點的軌跡在進度 ph 的值（片段的關鍵影格和生成的格一對一：keys[i].t 是第 i 格的時間）
export function rootAt(root, keys, ph) {
  if (!root || !root.length) return [0, 0, 0];
  let i = 0;
  while (i < keys.length - 2 && keys[i + 1].t <= ph) i++;
  const a = keys[i].t,
    b = keys[Math.min(keys.length - 1, i + 1)].t;
  const u = b > a ? Math.min(1, Math.max(0, (ph - a) / (b - a))) : 0;
  const A = root[i] || root[root.length - 1],
    B = root[i + 1] || A;
  return A.map((x, n) => x + (B[n] - x) * u);
}
// 根節點 → 角色的世界（顯示的單位）：位置＝身體座標的前、右 × k；轉向繞 +Y
export function rootToWorld(rig, r, k) {
  const { mR, mF } = rig.ax;
  return {
    p: mF
      .clone()
      .multiplyScalar(r[0] * k)
      .add(mR.clone().multiplyScalar(r[1] * k)),
    yaw: r[2],
  };
}

// 腳底鎖定：clip＝最後的片段（度數），contacts＝每格的 [左跟, 左尖, 右跟, 右尖]，root＝rootTrack，k＝人體 → 角色的倍率
// 回傳 { clip, slide0, slide1 }（著地的腳在地上滑的距離總和：之前、之後，顯示的單位）
export function footLock(rig, sk, clip, contacts, root, k, o = {}) {
  const keys = clip.keys.map((x) => ({ ...x, p: { ...x.p } }));
  const n = Math.min(keys.length, contacts ? contacts.length : 0);
  if (!n) return { clip, slide0: 0, slide1: 0 };
  const TH = o.th ?? 0.5;
  const up = new THREE.Vector3(0, 1, 0);
  const toWorld = (p, i) => {
    const w = rootToWorld(rig, root ? root[i] || [0, 0, 0] : [0, 0, 0], k);
    return p.clone().applyAxisAngle(up, w.yaw).add(w.p);
  };
  const toLocal = (p, i) => {
    const w = rootToWorld(rig, root ? root[i] || [0, 0, 0] : [0, 0, 0], k);
    return p.clone().sub(w.p).applyAxisAngle(up, -w.yaw);
  };
  let slide0 = 0,
    slide1 = 0;
  const legs = [
    ['l', 'L', 0, 1],
    ['r', 'R', 2, 3],
  ];
  const lock = { l: null, r: null };
  const last = { l: null, r: null };
  const dlt = { l: null, r: null }; // 放開之後：上一格 IK 改了多少（度），幾格內淡出（不要瞬間跳回擬合的姿勢）
  const reach = o.reach ?? 0.25 * k;
  for (let i = 0; i < n; i++) {
    rig.apply(sk.toRad(keys[i].p));
    for (const [s, U, h, t] of legs) {
      const c = contacts[i][h] >= TH || contacts[i][t] >= TH;
      const eff = sk.eff('foot' + U);
      if (!eff) continue;
      const cur = toWorld(eff.getWorldPosition(V()), i);
      if (!c) {
        lock[s] = null;
        last[s] = null;
        const D = dlt[s];
        if (D) {
          D.w *= RELEASE;
          for (const j in D.d) keys[i].p[j] = keys[i].p[j].map((v, n) => v + D.d[j][n] * D.w);
          rig.apply(sk.toRad(keys[i].p));
          if (D.w < 0.05) dlt[s] = null;
        }
        continue;
      }
      if (!lock[s]) lock[s] = cur.clone();
      if (last[s]) slide0 += Math.hypot(cur.x - last[s].x, cur.z - last[s].z);
      last[s] = cur.clone();
      // 鎖的點離現在的腳太遠（模型說著地、其實腳在走）：鎖點往現在的腳拉近（連續地滑過去，不瞬間跳）
      const dd = Math.hypot(cur.x - lock[s].x, cur.z - lock[s].z);
      if (dd > reach) {
        const q = reach / dd;
        lock[s].x = cur.x + (lock[s].x - cur.x) * q;
        lock[s].z = cur.z + (lock[s].z - cur.z) * q;
      }
      const tgt = toLocal(V(lock[s].x, cur.y, lock[s].z), i); // 高度照生成的（腳跟抬起、踩下的變化）
      const out = solveLeg(rig, sk, 'foot' + U, tgt);
      if (o.flat !== false) sk.flatFoot(s, out);
      const d = {};
      for (const j in out) if (keys[i].p[j]) d[j] = out[j].map((v, n) => v - (keys[i].p[j][n] || 0));
      dlt[s] = { d, w: 1 };
      Object.assign(keys[i].p, out);
      rig.apply(sk.toRad(keys[i].p));
    }
  }
  // 之後的滑動
  const prev = { l: null, r: null };
  for (let i = 0; i < n; i++) {
    rig.apply(sk.toRad(keys[i].p));
    for (const [s, U, h, t] of legs) {
      const c = contacts[i][h] >= TH || contacts[i][t] >= TH;
      if (!c) {
        prev[s] = null;
        continue;
      }
      const cur = toWorld(sk.eff('foot' + U).getWorldPosition(V()), i);
      if (prev[s]) slide1 += Math.hypot(cur.x - prev[s].x, cur.z - prev[s].z);
      prev[s] = cur;
    }
  }
  rig.zero();
  return { clip: { ...clip, keys }, slide0, slide1 };
}
const RELEASE = 0.75; // 放開之後每格留下的比例
const H_W = 10; // 解腿時高度誤差的權重
const REG_LEG = 0.002; // 角度（弧度²）的懲罰，對位置的誤差（公尺²）
// 腳（大腿＋膝）在上下限裡數值逼近：末端到 tgt（角色的世界，原地的座標）
function solveLeg(rig, sk, k, tgt) {
  const js = sk.ikJoints(k);
  const params = [];
  for (const j of js) {
    const o = sk.obj[j];
    if (!o) return {};
    sk.axes[j].forEach((a, n) => {
      const L = (sk.limits[j] || [])[n] || [-180, 180];
      params.push([o, a, (L[0] * Math.PI) / 180, (L[1] * Math.PI) / 180]);
    });
  }
  const eff = sk.eff(k),
    p = V();
  // 大腿 3 軸＋膝 1 軸只對到位置（3 個條件），多出來的自由度（沿大腿的扭轉）會亂飄：加一點離開擬合姿勢的懲罰
  const p0 = params.map(([o, a]) => o.rotation[a]);
  const reg = () => params.reduce((s, [o, a], n) => s + (o.rotation[a] - p0[n]) ** 2, 0) * REG_LEG;
  const err = () => {
    sk.refresh();
    eff.getWorldPosition(p);
    // 高度的誤差加重：鎖點構不到時寧可水平差一點，也不要把腳拉進地面
    return (p.x - tgt.x) ** 2 + (p.z - tgt.z) ** 2 + H_W * (p.y - tgt.y) ** 2 + reg();
  };
  let best = err();
  for (const st of [0.06, 0.02, 0.006, 0.002]) {
    for (let it = 0; it < 5; it++) {
      let imp = false;
      for (const [o, a, lo, hi] of params) {
        for (const d of [st, -st]) {
          const v = o.rotation[a] + d;
          if (v < lo || v > hi) continue;
          o.rotation[a] = v;
          const e = err();
          if (e < best - 1e-7) {
            best = e;
            imp = true;
          } else o.rotation[a] -= d;
        }
      }
      if (!imp) break;
    }
  }
  const out = {};
  for (const j of js)
    out[j] = sk.axes[j].map((a) => Math.round(((sk.obj[j].rotation[a] * 180) / Math.PI) * 100) / 100);
  return out;
}
