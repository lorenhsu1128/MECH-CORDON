// Game：渲染風格實驗室的「動作展示」（docs/mech-animation.md）：清掉兩隊機甲，在空曠的地方由腳本操作玩家的機體，
// 依序表演移動、機動、射擊、近戰、受擊與擊破的各種動作。只在實驗室（this.lab）裡，不寫存檔。
// 每一段：n 名稱、d 秒數、s 說明、w 武器（換掉玩家機體的武器槽，下一段沒寫的照原本的組裝）、run(D, t, dt)。
import { escHtml } from '../core/html.js';
import { clamp } from '../core/math.js';
import { MechEntity } from '../entities/mech-entity.js';
import { PALETTES } from '../render/materials.js';
import { hrKindOf } from '../data/hit-react.js';
import { REACT_T, meleeAll, meleeReactOf } from '../data/melee.js';
import { FIST_DEF, partById } from '../data/parts.js';
import { Game } from './game.js';

const $ = (id) => document.getElementById(id);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
// 每 half 秒換一次方向（1／−1）
const flip = (t, half) => (Math.floor(t / half) % 2 ? -1 : 1);
// 在 t 經過 at 的那一格
const at = (D, t, x) => D.t0 < x && t >= x;
const CLEAR_R = 70; // 拿掉地圖物件的半徑（m；踢擊的展示會把假人踢遠）
const CAMS = [
  [-Math.PI / 4, '斜前'],
  [-Math.PI / 2, '側面'],
  [0, '正面'],
  [Math.PI * 0.8, '背面'],
];

// 射擊的段落：一直開火（蓄力武器蓄滿才放）
const shoot = (slots) => (D, t, dt, g) => {
  g.labDemoMove(dt, 0, 0, { face: true });
  for (const s of slots) g.labDemoFire(s, dt);
};
// 近戰的段落：依序打完整個連段（每段結束後接下一段），打完停 0.8 秒再來一次
const melee = (D, t, dt, g) => {
  const p = g.player;
  g.labDemoMove(dt, 0, 0, { face: true });
  const def = p.weapons.rarm.def;
  if (!def.combo || p.melee.active) return;
  D.mWait = (D.mWait || 0) - dt;
  if (D.mWait > 0) return;
  const i = D.mi || 0;
  if (i >= def.combo.length) {
    D.mi = 0;
    D.mWait = 0.8;
    p.pos.copy(D.C);
    return;
  }
  p.startMeleeStage('rarm', i, g.labDemoAhead(30), null);
  D.mi = i + 1;
};
// 派生招式的段落：依序打出武器的每一個派生招式（data/melee.js 的 moves）
const meleeMoves = (D, t, dt, g) => {
  const p = g.player;
  g.labDemoMove(dt, 0, 0, { face: true });
  const def = p.weapons.rarm.def;
  if (!def.moves || p.melee.active) return;
  D.mWait = (D.mWait || 0) - dt;
  if (D.mWait > 0) return;
  const i = D.mi || 0;
  if (i >= def.moves.length) {
    D.mi = 0;
    D.mWait = 0.8;
    p.pos.copy(D.C);
    return;
  }
  p.startMeleeStage('rarm', def.combo.length + i, g.labDemoAhead(30), null);
  D.mi = i + 1;
  D.mWait = 0.15;
};
// 展示的受擊：火花與碎片從機體正面的命中點噴出（真的被打時由 takeDamage 的 hitSparks 噴；2026-11-21 起不再閃白）
const _dhP = new THREE.Vector3();
const demoHit = (e) => {
  const y = e.yaw || 0;
  e.hitSparks(_dhP.copy(e.center()).add({ x: -Math.sin(y) * 8, y: 1, z: -Math.cos(y) * 8 }));
};
// 受擊反應的段落（docs/melee-combo-design.md 的打擊感改版第 2 期）：依序做每一種反應，最後被挑飛
const REACTS = ['light', 'slash', 'thrust', 'spin', 'blow', 'down', 'held'];
const reacts = (D, t, dt, g) => {
  const p = g.player;
  g.labDemoMove(dt, 0, 0, { face: true });
  const i = Math.floor(t / 1.1);
  if (i === D.ri) return;
  D.ri = i;
  if (i < REACTS.length) {
    p.reactSet(REACTS[i], 0.95, i % 2 ? -1 : 1);
    demoHit(p);
  } else if (i === REACTS.length) {
    p.vel.y = 22 * p.dk; // 被挑飛：空中往後翻，落地蹲一下
    p.grounded = false;
    p.reactSet('launch', 1, 1);
    demoHit(p);
  }
};
// ---------- 受擊展示（docs/hit-react-design.md 第 6 期）：依序被每把武器、每一招打，說明列顯示現在是哪一個 ----------
const HR_ARM = ['w_rifle', 'w_mg', 'w_hg', 'w_sg', 'w_lsg', 'w_bz', 'w_gl', 'w_emp', 'w_lr', 'w_lc'];
const HR_BACK = ['bw_ms', 'bw_ms8', 'bw_pm', 'bw_gr', 'bw_emp_s', 'bw_emp_l', 'bw_lc', 'bw_gat'];
const HR_SLOT = 1.5; // 每一個的秒數
const HR_CONT = new Set(['w_mg', 'bw_gat', 'w_lr', 'bw_lc']); // 連射／持續照射：這段時間一直打
// 屬性反應與放大版：[說明, 做法]
const HR_EXTRA = [
  ['過熱（屬性反應）', (e) => e.hrAdd('rxHot', 0, 1, 0, false, 1)],
  ['EMP 干擾（屬性反應）', (e) => e.hrAdd('rxJam', 0, 1, 0, false, 1)],
  ['破甲爆裂（屬性反應）', (e) => e.hrAdd('rxBurst', 0, 1, 0, false, 1)],
  ['步槍：打中弱點 CRITICAL', (e) => e.hrAdd('rifle', 0, 1, 0.2, false, 1, 1.5)],
  ['霰彈：蓄力強力彈', (e) => e.hrAdd('shotgun', 0, 1, 0, false, 1, 1.5)],
  ['打在頭（步槍）', (e) => e.hrAdd('rifle', 0, 1, 0.9, false, 1)],
  ['打在腳（步槍）', (e) => e.hrAdd('rifle', 0, 1, -0.9, false, 1)],
  ['從右側打（步槍）', (e) => e.hrAdd('rifle', -1, 0, 0, false, 1)],
];
// 說明列的第二行換成現在這一個
const hrCap = (D, txt) => {
  if (D.hrCapTxt === txt) return;
  D.hrCapTxt = txt;
  const s = document.querySelector('#labDemoCap span');
  if (s) s.textContent = txt;
};
// 遠程武器：玩家的機體被打（幅度照一般敵人，看得清楚）
const hrRanged = (list) => (D, t, dt, g) => {
  const p = g.player;
  g.labDemoMove(dt, 0, 0, { face: true });
  const i = Math.min(list.length - 1, Math.floor(t / HR_SLOT));
  const id = list[i],
    W = partById(id.startsWith('bw_') ? 'back' : 'arm', id);
  hrCap(D, `${i + 1}／${list.length}　${W ? W.name : id}`);
  const ti = t - i * HR_SLOT;
  const fire = i !== D.ri ? ti < 0.6 : HR_CONT.has(id) && ti < 0.9 && (D.hrT = (D.hrT || 0) - dt) <= 0;
  if (i !== D.ri) D.ri = i;
  else if (!fire) return;
  D.hrT = id === 'w_mg' || id === 'bw_gat' ? 0.07 : 0.1;
  const k = hrKindOf(W, null, false);
  p.hrAdd(k, 0.25 * flip(i, 1), 1, 0, false, 1);
  demoHit(p);
};
const hrExtra = (D, t, dt, g) => {
  const p = g.player;
  g.labDemoMove(dt, 0, 0, { face: true });
  const i = Math.min(HR_EXTRA.length - 1, Math.floor(t / HR_SLOT));
  hrCap(D, `${i + 1}／${HR_EXTRA.length}　${HR_EXTRA[i][0]}`);
  if (i === D.ri) return;
  D.ri = i;
  HR_EXTRA[i][1](p);
  demoHit(p);
};
// 近戰：被這把武器的每一招打（招式的基本反應＋這一招自己的變化）
const hrMelee = (wid) => (D, t, dt, g) => {
  const p = g.player;
  g.labDemoMove(dt, 0, 0, { face: true });
  const d = wid === 'w_fist' ? FIST_DEF : partById('arm', wid);
  const all = meleeAll(d);
  const i = Math.min(all.length - 1, Math.floor(t / 1.2));
  hrCap(D, `${i + 1}／${all.length}　${all[i].name}`);
  if (i === D.ri) return;
  D.ri = i;
  let rk = meleeReactOf(all[i]);
  if (rk === 'slam' || rk === 'launch') rk = rk === 'slam' ? 'down' : 'blow'; // 展示不讓它飛起來
  p.reactSet(rk, REACT_T[rk] || 0.4, i % 2 ? -1 : 1, false, wid + ':' + i);
  demoHit(p);
};
const hrMeleeT = (wid) => meleeAll(wid === 'w_fist' ? FIST_DEF : partById('arm', wid)).length * 1.2 + 0.4;
// 其他身體：在旁邊生成一台（不動、AP 無限），鏡頭看它；每一台被火箭筒、霰彈、EMP、近戰打
const HR_BODIES = [
  ['mth', '重型步行機（逆足）'],
  ['strider', '四足的步行砲台'],
  ['tank', '裝甲車'],
  ['heli', '直升機'],
  ['swarm', '無人機'],
  ['blob', '實驗體（壓扁回彈）'],
  ['crane', '起重機砲台（吊臂與貨櫃擺）'],
  ['buoy', '漂流水雷浮標（翻過來）'],
  ['eel', '電鰻無人機（身體扭）'],
  ['underturret', '平台底部砲塔（像鐘擺）'],
  ['skater', '冰面滑行砲車（四足的砲車）'],
];
const HR_BODY_T = 2.6;
const hrBodies = (D, t, dt, g) => {
  g.labDemoMove(dt, 0, 0, { face: true });
  const i = Math.min(HR_BODIES.length - 1, Math.floor(t / HR_BODY_T));
  const [type, name] = HR_BODIES[i];
  hrCap(D, `${i + 1}／${HR_BODIES.length}　${name}`);
  if (i !== D.ri) {
    D.ri = i;
    g.labDemoBody(type);
    D.hrStep = 0;
  }
  const e = D.dummy;
  if (!e) return;
  const ti = t - i * HR_BODY_T;
  const steps = [0.2, 0.85, 1.5, 2.1];
  if (D.hrStep < steps.length && ti >= steps[D.hrStep]) {
    const s = D.hrStep++;
    if (s === 0) e.hrAdd('rocket', 0.3, 1, 0, false);
    else if (s === 1) e.hrAdd('shotgun', -0.4, 1, 0, false);
    else if (s === 2) e.hrAdd('emp', 0, 1, 0, false);
    else e.reactSet('blow', 0.65, 1, false, 'w_pile:1');
    demoHit(e);
  }
  g.labDemoBodyTick(dt);
};

const comboT = (id) => {
  // 段落長度：整個連段兩次＋休息
  const d = { w_blade: 1.08, w_saber: 1.99, w_pile: 1.1, w_none: 0.9 }[id] || 1.2;
  return d * 2 + 2.2;
};

// 情境動作的段落：把機體放到 h 公尺（舊尺度）高，讓它落下來
const drop = (g, h) => {
  const p = g.player;
  p.pos.y += h * p.dk;
  p.grounded = false;
  p.vel.y = 0;
  p.riseDur = 0; // 前一段留下的跳躍上升曲線（riseTick 會繼續往上推）
  p.jumpT = 0;
  p.hoverMode = 0;
};
// 機型的個性：待機 → 走 → 跑 → 停
const persona = (D, t, dt, g) => g.labDemoMove(dt, 0, t < 1.6 ? 0 : t < 3.2 ? 0.45 : t < 5 ? 1 : 0);
// 踢擊（entities/mech-kick.js）：假人放在前方，wall＝假人後面放一道牆（撞牆）；ab＝先突擊推進再踢（推進踢）
const kickSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) {
    if (o.wall) demoWall(D, g, [0, o.dist + 3.2], 16, 1.2);
    if (o.type) g.labDemoBody(o.type, { dist: o.dist, hostile: true });
    else g.labDemoDummy({ at: [0, o.dist], hostile: true });
  }
  const e = D.dummy;
  if (e && !e.dead) {
    if (o.stag && t < o.kt + 0.05) e.staggerT = 2; // 失衡中的敵人
    e.move(dt, V(), false, false, false, null);
    e.hp = e.maxHp;
  }
  const ab = !!o.ab && t > 0.4 && t < o.kt;
  if (at(D, t, o.kt)) p.kickQ = true;
  // jump：先跳起來（踢空中的）
  g.labDemoMove(dt, 0, 0, { face: true, ab, hover: !!o.jump && t > o.jump && t < o.kt, target: e, far: 80 });
};
// 收尾姿勢（entities/mech-flair.js 的 flairFinish）
const finish = (D, t, dt, g) => {
  g.labDemoMove(dt, 0, 0, { face: true });
  if (at(D, t, 0.4)) g.player.flairFinish('demo');
};
// 地面材質的步態：走 → 跑 → 急停 → 轉身
const surfWalk = (D, t, dt, g) =>
  g.labDemoMove(dt, 0, t < 0.6 ? 0 : t < 2.4 ? 0.4 : t < 3.8 ? 0.8 : 0, {
    face: true,
    aim: t > 4.4 && t < 5.4 ? 1.2 : 0,
  });
// 臨時的牆（game/hazards2.js）：機體座標的 [往右, 往前] 公尺（舊尺度），長 len、厚 thick；
// 牆只能 90° 一格，所以先把這一段的朝向轉正
const demoWall = (D, g, at, len, thick, h = 4.5) => {
  const p = g.player,
    k = p.dk;
  D.B = Math.round(D.B / (Math.PI / 2)) * (Math.PI / 2);
  p.yaw = p.aimYaw = D.B;
  const B = D.B,
    pos = V(
      D.C.x + Math.cos(B) * at[0] * k - Math.sin(B) * at[1] * k,
      0,
      D.C.z - Math.sin(B) * at[0] * k - Math.cos(B) * at[1] * k,
    );
  // 牆的長邊：往前的牆沿著機體的左右、旁邊的牆沿著機體的前後
  const along = Math.abs(at[0]) > Math.abs(at[1]) ? B + Math.PI / 2 : B; // yaw 0＝長邊沿著世界的 x
  g.addTempWall(pos, { kind: 'rock', w: len * k, h: h * k, d: thick * k, yaw: along, life: 30 });
};
// ---------- 和地形互動（docs/mech-flair-design.md 第 2b 期，entities/mech-terrain.js）----------
// 跳躍鍵的時間表：[按下, 放開] 的清單（秒），回傳這一格按著沒有
const keyAt = (t, list) => list.some(([a, b]) => t >= a && t < b);
// 蹬牆跳：walls＝[[往右, 往前, 長], …]；jumps＝跳躍鍵的時間表；mv＝[往右, 往前] 的移動
const wallSeg = (o) => (D, t, dt, g) => {
  if (at(D, t, 0.02)) for (const w of o.walls) demoWall(D, g, [w[0], w[1]], w[2] || 14, 1, o.h || 7);
  const m = typeof o.mv === 'function' ? o.mv(t) : o.mv || [0, 0];
  g.labDemoMove(dt, m[0], m[1], { face: true, hover: keyAt(t, o.jumps), far: 60 });
};
// 翻越：前方一道中等高度的矮牆（h＝舊尺度的公尺），qb＝什麼時候按 QB
const vaultSeg = (o) => (D, t, dt, g) => {
  if (at(D, t, 0.02)) demoWall(D, g, [0, o.dist], 16, o.thick || 1.2, o.h);
  const ab = !!o.ab && t > 0.3 && t < 1.6;
  g.labDemoMove(dt, 0, t < 0.25 ? 0 : t < 2.2 ? 0.7 : 0, {
    face: true,
    qb: o.qb && keyAt(t, [[o.qb, o.qb + 0.05]]),
    ab,
    target: ab ? D.dummy : null,
    far: 100,
  });
  if (o.ab && at(D, t, 0.02)) g.labDemoDummy({ at: [0, o.dist + 14], hostile: true });
};
// 落下攻擊：先爬升到高處（按住跳躍），前方地上放假人，fire 時按近戰
const plungeSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) g.labDemoDummy({ at: [0, o.dist], hostile: true });
  const e = D.dummy;
  if (e && !e.dead) {
    e.move(dt, V(), false, false, false, null);
    e.hp = e.maxHp;
  }
  // 起跳按住到最高點（懸浮）→ 放開 → 馬上再按住＝爬升（jumpMove 的懸浮）
  const hov = keyAt(t, [
    [0.1, 0.9],
    [1.0, 1.0 + o.climb],
  ]);
  g.labDemoMove(dt, 0, 0, { face: true, hover: hov, target: e, far: 60 });
  if (e) p.lock = e;
  if (at(D, t, o.fire)) p.fire('rarm', e ? e.center() : g.labDemoAhead(10), e);
};
// ---------- 抓取與投擲（docs/mech-flair-design.md 第 3a 期，entities/mech-grab.js）----------
// 前方一台失衡的敵人，長按近戰＋按著方向鍵（dir＝[往右, 往前]）抓起來丟；others＝旁邊多放的敵人、wall＝牆
const grabSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) {
    if (o.wall) demoWall(D, g, o.wall, 14, 1.2, 6);
    for (const a of o.others || []) g.labDemoDummy({ at: a, hostile: true, extra: true });
    g.labDemoDummy({ at: [0, 4], hostile: true });
  }
  const e = D.dummy;
  for (const x of [e, ...(D.extra || [])]) {
    if (!x || x.dead) continue;
    x.hp = x.maxHp;
    if (!x.grabbedBy) x.move(dt, V(), false, false, false, null);
  }
  if (e && t < 0.6) e.staggerT = Math.max(e.staggerT, 2);
  g.labDemoMove(dt, 0, 0, { face: t < 0.4, target: e, far: 80 });
  const hold = t > 0.45 && t < 0.95;
  if (hold) {
    const B = D.B;
    if (!p.lastWish) p.lastWish = V();
    p.lastWish
      .set(
        Math.cos(B) * o.dir[0] - Math.sin(B) * o.dir[1],
        0,
        -Math.sin(B) * o.dir[0] - Math.cos(B) * o.dir[1],
      )
      .normalize();
    p.lastWishT = p.t;
  }
  p.meleeHeld('rarm', hold, dt, true);
};
// ---------- 拼刀與情境處決（docs/mech-flair-design.md 第 3b 期，entities/mech-clash.js）----------
// 拼刀：前方一台敵對機甲，兩邊同時出刀；mash＝連按近戰（贏），不按＝輸
const clashSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) {
    g.labDemoDummy({ at: [0, 4.6], hostile: true, w: { rarm: 'w_blade' } });
    D.dummy.ace = true;
    D.cl = false;
  }
  const e = D.dummy;
  if (e && !e.dead) {
    e.hp = e.maxHp;
    if (!e.clash) e.yaw = e.aimYaw = Math.atan2(-(p.pos.x - e.pos.x), -(p.pos.z - e.pos.z));
    e.move(dt, V(), false, false, false, null);
  }
  g.labDemoMove(dt, 0, 0, { face: !p.clash, target: e, far: 80 });
  if (e && at(D, t, 0.35)) {
    p.startMeleeStage('rarm', 0, e.center(), e);
    e.startMeleeStage('rarm', 0, p.center(), p);
  }
  if (p.clash) D.cl = true;
  if (e && t > 0.9 && !D.cl) {
    p.clashStart(p, e); // 保險：沒拼起來就直接開始（展示用）
    D.cl = true;
  }
  p.meleeHeld('rarm', !!(o.mash && p.clash && Math.floor(t * 16) % 2 === 0), dt, true); // 每秒按 8 下
};
// 情境處決：失衡的假人（背對著我／前面有牆／我跳到它上方），長按近戰、不按方向鍵
const sxSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) {
    if (o.k === 'wall') demoWall(D, g, [0, 6.6], 16, 1.2, 6);
    g.labDemoDummy({ at: [0, o.k === 'air' ? 2.5 : 3.6], hostile: true });
    if (o.k === 'back') D.dummy.yaw = D.dummy.aimYaw = p.yaw;
  }
  const e = D.dummy;
  if (e && !e.dead) {
    e.hp = e.maxHp;
    if (t < 1) e.staggerT = Math.max(e.staggerT, 2);
    if (!e.grabbedBy) e.move(dt, V(), false, false, false, null);
    if (o.k === 'back' && !e.grabbedBy) e.yaw = e.aimYaw = p.yaw;
  }
  const jump = o.k === 'air' && t > 0.1 && t < 0.45;
  if (o.k === 'air' && at(D, t, 0.1)) {
    p.vel.y = 22 * p.dk; // 跳起來（目標貼得很近，用跳躍鍵起跳會被近戰的長按吃掉）
    p.grounded = false;
  }
  g.labDemoMove(dt, 0, 0, { face: t < 0.3 && o.k !== 'back', hover: jump, target: e, far: 80 });
  p.lastWishT = -9; // 不按方向鍵（按了是抓取）
  const hold = t > (o.k === 'air' ? 0.14 : 0.3) && t < 0.9;
  p.meleeHeld('rarm', hold, dt, true);
};
// ---------- 敵人也會用（docs/mech-flair-design.md 第 4 期，entities/mech-flair-ai.js）----------
// 前方一台敵對機甲（faForce＝一定出手），展示自己跑它的 AI 片段：k＝kick／grab／ukemi／wk／vault
const foeSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) {
    if (o.k === 'wk') demoWall(D, g, [0, 8.6], 14, 1, 9); // 敵人背後的高牆
    if (o.k === 'vault') demoWall(D, g, [0, 5], 16, 1.2, 1.5);
    g.labDemoDummy({
      at: [0, o.k === 'wk' ? 6 : o.k === 'vault' ? 11 : 3.4],
      hostile: true,
      w: { rarm: 'w_blade' },
    });
    const e = D.dummy;
    e.ace = true;
    e.faForce = true;
    e.faOnly = o.k;
    e.faOn = undefined;
    p.thrown = null; // 前一段被丟飛、失衡的狀態清掉
    p.staggerT = 0;
    p.react = null;
    e.en = e.enMax;
  }
  const e = D.dummy;
  if (!e || e.dead) return void g.labDemoMove(dt, 0, 0, { face: true, far: 80 });
  e.hp = e.maxHp;
  const B = D.B;
  const toP = V(p.pos.x - e.pos.x, 0, p.pos.z - e.pos.z);
  if (!e.grabbedBy && !e.kick && !e.grab) e.yaw = e.aimYaw = Math.atan2(-toP.x, -toP.z);
  let wish = V(),
    qb = false;
  if (o.k === 'ukemi' && at(D, t, 0.4)) {
    e.staggerT = 1.4;
    e.reactSet('knock', 1.4, 1);
  }
  if (o.k === 'grab' && t > 0.3 && t < 0.6) p.staggerT = Math.max(p.staggerT, 1.5);
  if (o.k === 'wk' && at(D, t, 0.3)) {
    e.vel.y = 24 * e.dk; // 起跳
    e.vel.x += -Math.sin(B) * 5 * e.dk; // 往後面的牆靠
    e.vel.z += -Math.cos(B) * 5 * e.dk;
    e.grounded = false;
  }
  if (o.k === 'vault' && t > 0.4 && t < 1.6) {
    wish = toP.clone().normalize();
    qb = at(D, t, 0.55);
  }
  // 展示：假人照常不跑整套 AI，只跑情境動作的 AI 與移動
  if (t > 0.25 && (o.k !== 'kick' || t < 2)) e.flairAITick(dt, p);
  if (!e.grabbedBy) e.move(dt, wish, false, qb, false, p);
  g.labDemoMove(dt, 0, 0, { face: !p.grabbedBy && !p.staggerT, target: e, far: 80 });
};
// 下坡滑降：前方一段坡道（往前下降），機體從坡頂往下跑
const slideSeg = (o) => (D, t, dt, g) => {
  const p = g.player;
  if (at(D, t, 0.02)) {
    g.labDemoRamp(o.len, o.drop, o.wide || 14);
    p.pos.y = g.world.groundAt(p.pos.x, p.pos.z, p.pos.y + 50);
  }
  const m = t < 0.3 ? 0 : t < o.run ? 1 : 0;
  g.labDemoMove(dt, o.x ? o.x(t) : 0, m, { face: !!o.face, far: 200, aim: o.aim || 0 });
  if (o.fire && t > o.fire[0] && t < o.fire[1]) g.labDemoFire('rarm', dt);
};
const DEMO_SEGS = [
  { n: '待機', d: 3.5, s: '呼吸、重心晃動', run: (D, t, dt, g) => g.labDemoMove(dt, 0, 0) },
  {
    n: '走路',
    d: 4,
    s: '低速時踏步走；轉向時下半身先轉',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, 0.22 * flip(t, 2)),
  },
  {
    n: '跑步',
    d: 4,
    s: '中速：抬腳更高、擺臂更大、上身前傾',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, 0.55 * flip(t, 2)),
  },
  {
    n: '滑行',
    d: 5,
    s: '高速（機體速度 80% 以上 0.3 秒）：兩腳前後錯開貼地滑、上身前傾、推進器噴焰',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, flip(t, 1.6)),
  },
  {
    n: '煞車',
    d: 4.4,
    s: '急減速：前腳撐住、後腳屈膝、上身後仰（彈簧的過衝與回彈）',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, t % 2.2 < 1.2 ? 1 : 0),
  },
  {
    n: '側移（上下半身分離）',
    d: 5,
    s: '上身朝準星、下半身朝移動方向',
    run: (D, t, dt, g) => g.labDemoMove(dt, flip(t, 1.6), 0, { face: true }),
  },
  {
    n: '斜向移動',
    d: 4,
    s: '往斜前方跑，腿朝移動方向、上身朝準星',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0.45 * flip(t, 2), 0.45, { face: true }),
  },
  {
    n: '倒退',
    d: 4,
    s: '面向準星往後退（倒退跑／滑行）',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, -0.8 * flip(t, 2), { face: true }),
  },
  {
    n: '原地轉身',
    d: 5,
    s: '腳先留在地面上，角度大了兩腳交替踏步轉過去',
    run: (D, t, dt, g) => {
      const k = Math.floor(t / 1.25);
      g.labDemoMove(dt, 0, 0, { face: true, aim: [0, 1.1, 0, -1.1][k % 4] });
    },
  },
  {
    n: 'QB（前、側、後）',
    d: 4.5,
    s: '依方向：前衝壓低、側衝往移動方向傾、後退後仰；背包與肩上武器往後甩',
    run: (D, t, dt, g) => {
      const q = at(D, t, 0.3) ? [0, 1] : at(D, t, 1.8) ? [1, 0] : at(D, t, 3.3) ? [0, -1] : null;
      g.labDemoMove(dt, q ? q[0] : 0, q ? q[1] : 0, { face: true, qb: !!q });
    },
  },
  {
    n: '跳躍與落地',
    d: 4.4,
    s: '起跳伸腿、上升時一腳收高、下落時雙腳往前下伸、依下落速度蹲踞',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, 0, { face: true, hover: at(D, t, 0.2) || at(D, t, 2.4) }),
  },
  {
    n: '懸浮',
    d: 4,
    s: '按住跳躍：定高懸浮',
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, 0, { face: true, hover: t > 0.2 && t < 2.6 }),
  },
  // ---- 情境動作（docs/mech-flair-design.md）----
  {
    n: '落地：三點著地',
    d: 4.2,
    s: '從高處幾乎垂直落下：單膝單拳撐地、低頭再抬頭，地面留下裂痕',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: (D, t, dt, g) => {
      if (at(D, t, 0.3)) drop(g, 15);
      g.labDemoMove(dt, 0, 0, { face: true });
    },
  },
  {
    n: '落地：重落地（持械）',
    d: 4.2,
    s: '兩手都拿著武器：不撐地，單膝跪下、兩手往外後方張開',
    w: { rarm: 'w_rifle', larm: 'w_sg' },
    run: (D, t, dt, g) => {
      if (at(D, t, 0.3)) drop(g, 15);
      g.labDemoMove(dt, 0, 0, { face: true });
    },
  },
  {
    n: '落地：翻滾',
    d: 3.6,
    s: 'QB／突擊推進中落地：往移動的方向縮成一團翻一圈再起身',
    run: (D, t, dt, g) => {
      if (t < 0.3) {
        const p = g.player; // 重看這一段也會翻：冷卻、前一段留下的動作佇列清掉、EN 補滿（fla 第一次動作才建立）
        if (p.fla) p.fla.rollT = 99;
        p.evQ = null;
        p.en = p.enMax;
        p.qbCdT = 0;
      }
      // 往前方最平的方向跑（沙丘的邊緣：QB 衝過去地面突然變低，落地的時間就對不上）
      if (at(D, t, 0.02)) {
        const W = g.world,
          k = g.player.dk;
        let best = D.B,
          bv = 1e9;
        for (let q = 0; q < 4; q++) {
          const b = D.B + (q * Math.PI) / 2;
          let lo = 1e9,
            hi = -1e9;
          for (let r = 0; r <= 26; r += 2) {
            const y = W.groundAt(D.C.x - Math.sin(b) * r * k, D.C.z - Math.cos(b) * r * k, 1e4);
            lo = Math.min(lo, y);
            hi = Math.max(hi, y);
          }
          if (hi - lo < bv) ((bv = hi - lo), (best = b));
        }
        D.B = best;
        g.player.yaw = g.player.aimYaw = best;
      }
      if (at(D, t, 0.25)) drop(g, 5);
      // 快落地時才按 QB（地面的高低依方向而不同，落地的時間不固定）
      const p = g.player;
      if (t < 0.3) D.rq = false;
      const qb =
        !D.rq &&
        t > 0.3 &&
        !p.grounded &&
        p.vel.y < 0 &&
        (p.pos.y - g.world.groundAt(p.pos.x, p.pos.z, p.pos.y)) / -p.vel.y < 0.08; // 0.08 秒內落地
      if (qb) D.rq = true;
      g.labDemoMove(dt, 0, t > 0.15 && t < 1.6 ? 1 : 0, { face: true, qb, far: 130 });
    },
  },
  {
    n: '落地：接滑行',
    d: 3.6,
    s: '高速落地：不停下來，前腳撐住壓低滑一段',
    run: (D, t, dt, g) => {
      if (at(D, t, 0.3)) drop(g, 3.5);
      g.labDemoMove(dt, 0, t > 0.15 && t < 1.5 ? 1 : 0, { face: true, far: 70 });
    },
  },
  {
    n: '空中的姿勢控制',
    d: 5,
    s: '空中轉向：外側的手腳甩出去、內側收起來，下半身晚一點跟上；快速下落時張開手腳',
    run: (D, t, dt, g) =>
      g.labDemoMove(dt, 0, 0, {
        face: true,
        hover: t > 0.2 && t < 3.6,
        aim: t > 1 && t < 3.6 ? 1.5 * flip(t - 1, 0.7) : 0,
      }),
  },
  {
    n: '個性：輕量機',
    d: 6.5,
    s: '站姿低、上身前探、手肘收著；跑起來整台往前壓、兩手往後掠',
    w: { head: 'h_lt', core: 'c_lt', arms: 'a_lt', legs: 'l_bp2' },
    run: persona,
  },
  {
    n: '個性：重裝機',
    d: 6.5,
    s: '兩腳站開、挺胸、手臂撐開；走路左右移重心、每一步往下一沉',
    w: { head: 'h_hv', core: 'c_hv', arms: 'a_hv', legs: 'l_hv' },
    run: persona,
  },
  {
    n: '個性：逆足',
    d: 6.5,
    s: '待機時像鳥一樣一頓一頓地轉頭；跑起來一彈一彈',
    w: { head: 'h_scan', core: 'c_nat', arms: 'a_ml', legs: 'l_rj' },
    run: persona,
  },
  {
    n: '地面：涉水',
    d: 6,
    s: '水深的地方：把腳從水裡高高拔起來、上身往前推著水走，兩手微張',
    force: { surf: 'water' },
    run: surfWalk,
  },
  {
    n: '地面：冰面',
    d: 6,
    s: '冰上：走動、急停、轉身時身體晃，兩手張開保持平衡',
    force: { surf: 'ice' },
    run: surfWalk,
  },
  {
    n: '地面：深雪',
    d: 6,
    s: '深雪與沙地：陷下去一點、每一步踩得深',
    force: { surf: 'snow' },
    run: surfWalk,
  },
  {
    n: '靠牆：槍口頂到牆',
    d: 5,
    s: '槍管伸不出去的時候把槍舉起來；轉開、或開火時照樣瞄準',
    w: { rarm: 'w_rifle', larm: 'w_sg' },
    run: (D, t, dt, g) => {
      if (at(D, t, 0.02)) demoWall(D, g, [0, 2.4], 14, 1);
      g.labDemoMove(dt, 0, 0, { face: true, aim: t > 3.2 ? 1.3 : 0 });
    },
  },
  {
    n: '靠牆：側身貼著',
    d: 5,
    s: '待機時旁邊有牆：身體靠過去、頭看另一側',
    w: { rarm: 'w_rifle', larm: 'w_sg' },
    run: (D, t, dt, g) => {
      if (at(D, t, 0.02)) demoWall(D, g, [2.0, 0], 12, 1);
      g.labDemoMove(dt, 0, 0, { face: true });
    },
  },
  {
    n: '警戒掃視',
    d: 6,
    s: '附近有敵人、停下來的時候：頭與上身左右看、停一下再換邊，膝蓋放軟',
    force: { scan: true },
    run: (D, t, dt, g) => g.labDemoMove(dt, 0, 0),
  },
  {
    n: '甩槍散熱',
    d: 4.5,
    s: '連射一陣子之後停手：把槍往外一甩、再往上挑，槍口冒煙',
    w: { rarm: 'w_mg' },
    run: (D, t, dt, g) => {
      g.labDemoMove(dt, 0, 0, { face: true });
      if (t > 0.3 && t < 2.4) g.labDemoFire('rarm', dt);
    },
  },
  {
    n: '沒彈敲槍',
    d: 4,
    s: '彈藥用完的那一刻：把槍拿到面前看、搖一搖；另一隻手空著時用手拍槍身',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    dry: true,
    run: (D, t, dt, g) => {
      g.labDemoMove(dt, 0, 0, { face: true });
      const w = g.player.weapons.rarm;
      if (at(D, t, 0.1)) w.ammo = w.def.ammo;
      if (at(D, t, 0.8)) w.ammo = w.mag = 0;
    },
  },
  {
    n: '低 AP：跛行',
    d: 6.5,
    s: 'AP 剩兩成五以下：受傷那一側的腳拖著走、手垂下來，另一隻手空著時扶著',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    hp: 0.12,
    run: persona,
  },
  {
    n: '踢擊：前踢',
    d: 3,
    s: '踢擊鍵（鍵盤 B、手把 B＋A 同時按、觸控「踢」）：站著＝抬膝往前蹬，被踢中的往後滑',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 4.5, kt: 0.9 }),
  },
  {
    n: '踢擊：推進踢',
    d: 3.6,
    s: '突擊推進或 QB 中、在空中按踢擊＝推進踢：整台後仰、單腳伸直衝向鎖定的目標',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 16, kt: 0.62, ab: true }),
  },
  {
    n: '踢：重裝機甲',
    d: 3.2,
    s: '踢到重裝、大型的（MAULER）：對方只晃一下，自己的腳被彈回來、往後仰退兩步',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 5, kt: 0.9, type: 'mauler_a' }),
  },
  {
    n: '踢：步行機',
    d: 3.2,
    s: '踢到小一號的（步行機、小型機）：踢飛翻滾，自己踢穿繼續衝，可以一次踢好幾台',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 5, kt: 0.9, type: 'mt' }),
  },
  {
    n: '踢：砲車',
    d: 3.4,
    s: '踢到多足的砲車、載具：前面翹起來往後推，自己踩著它蹬上去後空翻',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 5.5, kt: 0.9, type: 'strider' }),
  },
  {
    n: '踢：失衡的敵人',
    d: 3.4,
    s: '踢失衡中的敵人：直接踢倒在地，倒地的時間比較長',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 4.5, kt: 0.9, type: 'hoplite_a', stag: true }),
  },
  {
    n: '踢：無人機',
    d: 3.4,
    s: '跳起來踢空中的（無人機、直升機）：往下踢落砸在地上，自己往上彈一下',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 6, kt: 1.1, type: 'drone', jump: 0.3 }),
  },
  {
    n: '撞牆',
    d: 3.4,
    s: '被踢飛、被打退的撞上牆或地圖物件：多一段傷害與硬直，物件跟著受損',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: kickSeg({ dist: 4.5, kt: 0.9, wall: true }),
  },
  {
    n: '蹬牆跳：側面',
    d: 3.2,
    s: '空中貼著牆按跳躍：腳踩牆面蹬出去（不用掉空中跳、還回補一次）',
    run: wallSeg({
      walls: [[2.6, 0]],
      mv: [0.35, 0],
      jumps: [
        [0.1, 0.3],
        [0.75, 0.85],
      ],
    }),
  },
  {
    n: '蹬牆跳：往後蹬',
    d: 3.2,
    s: '牆在背後：兩腳踩在牆上往後蹬，上身往前撲',
    run: wallSeg({
      walls: [[0, -2.6]],
      mv: [0, -0.35],
      jumps: [
        [0.1, 0.3],
        [0.75, 0.85],
      ],
    }),
  },
  {
    n: '蹬牆跳：前方的牆',
    d: 3.2,
    s: '牆在前面：踩著牆往後空翻',
    run: wallSeg({
      walls: [[0, 2.6]],
      mv: [0, 0.35],
      jumps: [
        [0.1, 0.3],
        [0.75, 0.85],
      ],
    }),
  },
  {
    n: '蹬牆跳：連續',
    d: 4.6,
    s: '兩道牆之間左右來回蹬，一路往上（連續蹬牆一次比一次低）',
    run: wallSeg({
      h: 18,
      walls: [
        [2.9, 0, 18],
        [-2.9, 0, 18],
      ],
      mv: (t) => [t < 0.7 ? 0.35 : 0, 0],
      jumps: [
        [0.1, 0.3],
        [0.7, 0.78],
        [1.2, 1.28],
        [1.7, 1.78],
        [2.2, 2.28],
        [2.7, 2.78],
      ],
    }),
  },
  {
    n: '翻越',
    d: 3.2,
    s: '朝中等高度的障礙 QB：右手一撐、兩腳往旁邊甩過去，不會被擋下來',
    run: vaultSeg({ dist: 7, h: 1.6, qb: 0.55 }),
  },
  {
    n: '翻越：突擊推進',
    d: 3.2,
    s: '突擊推進衝向敵人的途中遇到矮牆，一撐就翻過去繼續衝',
    run: vaultSeg({ dist: 9, h: 1.4, ab: true }),
  },
  {
    n: '落下攻擊',
    d: 3.8,
    s: '離地夠高時按近戰：武器舉過頭往下劈落，落地的衝擊波把附近的敵人砸倒、震開',
    w: { rarm: 'w_blade' },
    run: plungeSeg({ dist: 4, climb: 0.3, fire: 1.45 }),
  },
  {
    n: '落下攻擊：高處',
    d: 4.8,
    s: '落得越高衝擊波越大、越痛（倍率 0.6～2.2）',
    w: { rarm: 'w_saber' },
    run: plungeSeg({ dist: 7, climb: 1.3, fire: 2.45 }),
  },
  {
    n: '下坡滑降',
    d: 4.4,
    s: '夠陡的下坡往下跑：下半身轉成側面滑下去，越滑越快，上坡那一側的手扶著坡面',
    run: slideSeg({ len: 84, drop: 40, run: 3.9 }),
  },
  {
    n: '下坡滑降：邊滑邊打',
    d: 4.4,
    s: '滑降中上身照樣朝準星開火',
    w: { rarm: 'w_rifle' },
    run: slideSeg({ len: 84, drop: 40, run: 3.9, face: true, fire: [0.8, 3.6] }),
  },
  {
    n: '抓取與投擲',
    d: 3.4,
    s: '失衡的敵人：長按近戰＋按著方向鍵＝抓起來，往那個方向丟出去（那邊有別的敵人就往它丟），撞到的兩台都打飛',
    w: { rarm: 'w_blade' },
    run: grabSeg({ dir: [0, 1], others: [[1.5, 18]] }),
  },
  {
    n: '抓取：往後摔',
    d: 3.4,
    s: '按著往後：舉起來甩一圈往背後丟',
    w: { rarm: 'w_blade' },
    run: grabSeg({ dir: [0, -1], others: [[-1, -14]] }),
  },
  {
    n: '抓取：砸牆',
    d: 3.4,
    s: '往牆的方向丟：撞牆多一段硬直與傷害，牆一起受損',
    w: { rarm: 'w_blade' },
    run: grabSeg({ dir: [1, 0], wall: [9, 4] }),
  },
  {
    n: '拼刀僵持：勝',
    d: 4,
    s: '和敵對機甲同時出刀：定格互推，連按近戰把量表推滿＝對方失衡、被推開',
    w: { rarm: 'w_blade' },
    run: clashSeg({ mash: true }),
  },
  {
    n: '拼刀僵持：敗',
    d: 4,
    s: '沒有連按：被推到底，自己被彈開、受傷',
    w: { rarm: 'w_blade' },
    run: clashSeg({ mash: false }),
  },
  {
    n: '情境處決：背後',
    d: 2.8,
    s: '從背後長按近戰：勒住、從背後刺穿（不看武器）',
    w: { rarm: 'w_blade' },
    run: sxSeg({ k: 'back' }),
  },
  {
    n: '情境處決：踩踏',
    d: 2.8,
    s: '跳到失衡的敵人上方長按近戰：踩上去跺兩下再蹬開',
    w: { rarm: 'w_blade' },
    run: sxSeg({ k: 'air' }),
  },
  {
    n: '情境處決：靠牆',
    d: 2.8,
    s: '敵人背後有牆：推到牆上按住連打，牆一起受損',
    w: { rarm: 'w_blade' },
    run: sxSeg({ k: 'wall' }),
  },
  {
    n: '敵人：踢擊',
    d: 3,
    s: '敵對機甲也會踢：貼得很近（目標失衡、收招中更快）前踢、突擊推進衝過來推進踢',
    run: foeSeg({ k: 'kick' }),
  },
  {
    n: '敵人：抓取與投擲',
    d: 3.6,
    s: '自己失衡時被敵對機甲抓起來丟出去（落地前按 QB 可以受身）',
    run: foeSeg({ k: 'grab' }),
  },
  {
    n: '敵人：受身',
    d: 3,
    s: '敵對機甲失衡快結束時受身翻起來（依技巧的機率，具名 AC 與 Boss 比較常）',
    run: foeSeg({ k: 'ukemi' }),
  },
  {
    n: '敵人：蹬牆跳',
    d: 3,
    s: '敵對機甲在空中往下掉、旁邊有牆：蹬牆跳回來',
    run: foeSeg({ k: 'wk' }),
  },
  {
    n: '敵人：翻越',
    d: 3,
    s: '敵對機甲 QB 衝過來，途中的矮牆一撐翻過去',
    run: foeSeg({ k: 'vault' }),
  },
  {
    n: '受身',
    d: 3.4,
    s: '失衡快結束、被打飛在空中時按 QB：翻正落地，短暫無敵',
    run: (D, t, dt, g) => {
      if (at(D, t, 0.4)) g.labDemoHit([0, 1], 1.4, 1.4);
      g.labDemoMove(dt, 0, 0, { face: true, qb: at(D, t, 1.3) });
    },
  },
  {
    n: '收尾：舉槍',
    d: 3.2,
    s: '區段清除、Boss 擊破、處決之後：單手拿槍時槍舉到肩旁、另一手扠腰，俯視時鏡頭拉近',
    w: { rarm: 'w_rifle', larm: 'w_none' },
    run: finish,
  },
  {
    n: '收尾：甩刀',
    d: 3.4,
    s: '拿著刀劍：先往上一揚、再往外下方甩一下，刀尖斜指地面',
    w: { rarm: 'w_blade', larm: 'w_none' },
    run: finish,
  },
  {
    n: '收尾：放下雙槍',
    d: 3.2,
    s: '兩手都拿槍：兩把槍往外下方放下、挺胸抬頭',
    w: { rarm: 'w_rifle', larm: 'w_sg' },
    run: finish,
  },
  {
    n: '拔刀與收刀',
    d: 8.5,
    s: '刀劍平時垂在身側、刀尖朝後；出第一刀才拔出來，停手幾秒後往外一甩收回去',
    w: { rarm: 'w_blade', larm: 'w_none' },
    run: (D, t, dt, g) => {
      const p = g.player;
      g.labDemoMove(dt, 0, 0, { face: true });
      if (at(D, t, 1)) p.startMeleeStage('rarm', 0, g.labDemoAhead(30), null);
    },
  },
  { n: '射擊：步槍', d: 3, s: '輕後座：槍口小跳', w: { rarm: 'w_rifle' }, run: shoot(['rarm']) },
  {
    n: '射擊：加特林',
    d: 3.5,
    s: '連射：下盤撐住、上身震動、槍管轉動',
    w: { rarm: 'w_mg' },
    run: shoot(['rarm']),
  },
  { n: '射擊：霰彈', d: 3.5, s: '重後座：槍口大跳、上身後仰', w: { rarm: 'w_sg' }, run: shoot(['rarm']) },
  {
    n: '射擊：火箭筒',
    d: 3.5,
    s: '很重的後座：上身後仰、撐住下盤',
    w: { rarm: 'w_bz' },
    run: shoot(['rarm']),
  },
  {
    n: '射擊：蓄力雷射',
    d: 4,
    s: '蓄力時舉槍後仰，發射時大反衝',
    w: { rarm: 'w_lr' },
    run: shoot(['rarm']),
  },
  {
    n: '換彈',
    d: 3.5,
    s: '槍往下、往內翻，瞄準放鬆',
    w: { rarm: 'w_rifle' },
    run: (D, t, dt, g) => {
      g.labDemoMove(dt, 0, 0, { face: true });
      const w = g.player.weapons.rarm;
      if (at(D, t, 0.4)) {
        w.mag = 0;
        w.reloadT = w.def.reload;
      }
    },
  },
  {
    n: '肩上武器',
    d: 4,
    s: '導彈與背雷射砲：肩上武器後座、重的撐住下盤',
    w: { rback: 'bw_ms', lback: 'bw_lc' },
    run: shoot(['rback', 'lback']),
  },
  { n: '近戰：脈衝刀', d: comboT('w_blade'), s: '橫斬 → 逆斬 → 突刺', w: { rarm: 'w_blade' }, run: melee },
  {
    n: '近戰：光束大劍',
    d: comboT('w_saber'),
    s: '大斬 → 大逆斬 → 迴旋斬 → 下劈',
    w: { rarm: 'w_saber' },
    run: melee,
  },
  { n: '近戰：打樁機', d: comboT('w_pile'), s: '撞擊 → 樁擊', w: { rarm: 'w_pile' }, run: melee },
  { n: '近戰：拳擊', d: comboT('w_none'), s: '直拳 → 勾拳 → 重擊', w: { rarm: 'w_none' }, run: melee },
  {
    n: '近戰：派生招式（脈衝刀）',
    d: 9.5,
    s: '前＝突刺連打 → 踢開、側＝側滑迴旋斬、後＝上挑、空中連段、衝刺斬（docs/melee-combo-design.md）',
    w: { rarm: 'w_blade' },
    run: meleeMoves,
  },
  {
    n: '近戰：派生招式（光束大劍）',
    d: 7.5,
    s: '突進刺、大迴旋（轉兩圈）、斬上、空中大斬、大衝刺斬、處決・兩斷',
    w: { rarm: 'w_saber' },
    run: meleeMoves,
  },
  {
    n: '近戰：派生招式（破碎爪）',
    d: 8.5,
    s: '抓住 → 撕扯 → 撕開、迴旋爪、上撈、空中爪、下撕、衝刺爪、處決・撕裂',
    w: { rarm: 'w_claw' },
    run: meleeMoves,
  },
  {
    n: '近戰：派生招式（打樁機）',
    d: 6.5,
    s: '衝刺樁擊、上頂、空中樁擊、肩撞、處決・打穿',
    w: { rarm: 'w_pile' },
    run: meleeMoves,
  },
  {
    n: '近戰：派生招式（拳擊）',
    d: 7,
    s: '肘擊、迴旋踢、上勾拳、空中拳、下踢、衝刺拳、處決・連打',
    w: { rarm: 'w_none' },
    run: meleeMoves,
  },
  {
    n: '受擊反應（依招式）',
    d: 10.5,
    s: '輕擊、被斬、被刺、被轉開、被打飛、倒地、被處決中、被挑飛',
    run: reacts,
  },
  {
    n: '受擊（前、側、背）',
    d: 4.2,
    s: '依推力方向後仰／側傾、扭轉，背包晃動；重擊時踉蹌',
    run: (D, t, dt, g) => {
      g.labDemoMove(dt, 0, 0, { face: true });
      const d = at(D, t, 0.3) ? [0, 1] : at(D, t, 1.6) ? [1, 0] : at(D, t, 2.9) ? [0, -1] : null;
      if (d) g.labDemoHit(d, 1.1);
    },
  },
  { n: '受擊：手持武器', d: HR_ARM.length * HR_SLOT, s: '', run: hrRanged(HR_ARM) },
  { n: '受擊：肩上武器', d: HR_BACK.length * HR_SLOT, s: '', run: hrRanged(HR_BACK) },
  { n: '受擊：屬性反應、弱點、強力彈、命中位置', d: HR_EXTRA.length * HR_SLOT, s: '', run: hrExtra },
  { n: '受擊：脈衝刀的每一招', d: hrMeleeT('w_blade'), s: '', run: hrMelee('w_blade') },
  { n: '受擊：光束大劍的每一招', d: hrMeleeT('w_saber'), s: '', run: hrMelee('w_saber') },
  { n: '受擊：破碎爪的每一招', d: hrMeleeT('w_claw'), s: '', run: hrMelee('w_claw') },
  { n: '受擊：打樁機的每一招', d: hrMeleeT('w_pile'), s: '', run: hrMelee('w_pile') },
  { n: '受擊：拳擊的每一招', d: hrMeleeT('w_fist'), s: '', run: hrMelee('w_fist') },
  { n: '受擊：其他身體', d: HR_BODIES.length * HR_BODY_T, s: '', cam: 'dummy', run: hrBodies },
  {
    n: '失衡（前面打）',
    d: 3.6,
    s: '往後仰、屈膝撐住、手往外甩',
    run: (D, t, dt, g) => {
      if (at(D, t, 0.3)) g.labDemoHit([0, 1], 1, 2.4);
      g.labDemoMove(dt, 0, 0, { face: true });
    },
  },
  {
    n: '失衡（背後打）',
    d: 3.6,
    s: '往前跪、一腳跪地',
    run: (D, t, dt, g) => {
      if (at(D, t, 0.3)) g.labDemoHit([0, -1], 1, 2.4);
      g.labDemoMove(dt, 0, 0, { face: true });
    },
  },
  {
    n: '檢查武器',
    d: 4,
    s: '待機一陣子後右手把槍舉到面前看一下（平常 7～19 秒）',
    w: { rarm: 'w_rifle' },
    run: (D, t, dt, g) => {
      const an = g.player.model.an;
      if (an && t < 0.1) an.chkN = 0.25;
      g.labDemoMove(dt, 0, 0);
    },
  },
  {
    n: '擊破倒下',
    d: 4.5,
    s: '人形機甲先跪倒崩落、冒火花，0.55 秒後碎裂與爆炸',
    run: (D, t, dt, g) => {
      g.labDemoMove(dt, 0, 0, { face: true });
      if (at(D, t, 0.05)) g.labDemoDummy();
      const e = D.dummy;
      if (e && !e.dead) e.move(dt, V(), false, false, false, null);
      if (e && at(D, t, 1.3)) e.die(null);
    },
  },
];

Object.assign(Game.prototype, {
  // 進入：清掉兩隊、找空曠的地方、玩家的機體改由腳本操作
  labDemoEnter() {
    const L = this.lab;
    for (const e of [...this.enemies, ...this.allies]) e.cleanup();
    this.enemies = [];
    this.allies = [];
    this.projectiles.length = 0;
    const p = this.player;
    if (p.dead) p.respawnAt(p.pos.clone());
    p.ai = null;
    p.isPlayer = false;
    p.hp = p.maxHp = 1e9;
    p.iFrames = 0;
    const C = this.labDemoSpot();
    // 中心 CLEAR_R 內的地圖物件拿掉（隱藏、取消碰撞；離開展示時 labStart 會重建戰場）
    const w = this.world,
      R2 = CLEAR_R * CLEAR_R;
    const near = (x, z) => (x - C.x) ** 2 + (z - C.z) ** 2 < R2;
    for (const g of w.meshes)
      if (g !== w.terrainMesh && !g.userData.noFade && near(g.position.x, g.position.z)) g.visible = false;
    w.obstacles = w.obstacles.filter((o) => {
      if (!near(o.x, o.z)) return true;
      if (o.group) o.group.visible = false;
      return false;
    });
    L.demo = {
      i: L.demo ? L.demo.i : 0,
      auto: L.demo ? L.demo.auto : true,
      cam: L.demo ? L.demo.cam : 0,
      camA: L.demo ? L.demo.camA : CAMS[0][0],
      camH: L.demo ? L.demo.camH : 2.4,
      camD: L.demo ? L.demo.camD : 10,
      asm: { ...this.save.asm },
      C,
      B: 0,
    };
    this.labDemoUi();
    this.labDemoGo(L.demo.i);
  },
  labDemoExit() {
    const L = this.lab;
    if (!L || !L.demo) return;
    if (L.demo.dummy) this.labDemoDummyClear();
    if (this.tWalls && this.tWalls.length) this.clearTempWalls();
    this.labDemoRampClear();
    if (this.player) this.player.flairForce = null;
    $('labDemo').hidden = true;
    $('labDemoCap').hidden = true;
    L.demo = null;
  },
  // 空曠又平的地方：離障礙物最遠、周圍高低差小
  labDemoSpot() {
    const w = this.world,
      lim = w.lim * 0.6;
    let best = null,
      bs = -1e9;
    for (let k = 0; k < 400; k++) {
      const x = (Math.random() * 2 - 1) * lim,
        z = (Math.random() * 2 - 1) * lim;
      if (w.onCorridor(x, z, 3) || !w.slopeOK(x, z) || w.isVoid(x, z)) continue;
      let d = 40;
      for (const o of w.obstacles) {
        const e =
          o.kind === 'box'
            ? Math.max(Math.abs(x - o.x) - o.w / 2, Math.abs(z - o.z) - o.d / 2)
            : Math.hypot(x - o.x, z - o.z) - o.r;
        d = Math.min(d, e);
      }
      // 周圍 10／20／30 m 八個方向的高低差（山脊、斷崖會擋住鏡頭）
      const h = w.terrainHeight(x, z);
      let bump = 0;
      for (const r of [10, 20, 30])
        for (let k2 = 0; k2 < 8; k2++) {
          const an = (k2 / 8) * Math.PI * 2;
          bump += Math.abs(w.terrainHeight(x + Math.cos(an) * r, z + Math.sin(an) * r) - h) / r;
        }
      const s = Math.min(d, 30) - bump * 6;
      if (s > bs) {
        bs = s;
        best = V(x, h, z);
      }
    }
    return best || V(0, w.terrainHeight(0, 0), 0);
  },
  // 換到第 i 段：機體回到中心、換武器
  labDemoGo(i) {
    const L = this.lab,
      D = L.demo,
      p = this.player;
    D.i = (i + DEMO_SEGS.length) % DEMO_SEGS.length;
    D.t = 0;
    D.t0 = -1;
    D.mi = 0;
    D.ri = -1;
    D.mWait = 0.3;
    D.hrCapTxt = null;
    if (D.dummy) this.labDemoDummyClear();
    if (this.tWalls && this.tWalls.length) this.clearTempWalls(); // 靠牆的段落放的牆
    this.labDemoRampClear(); // 下坡滑降的坡道
    const seg = DEMO_SEGS[D.i];
    const want = { ...D.asm, ...(seg.w || {}) };
    if (
      ['rarm', 'larm', 'rback', 'lback', 'head', 'core', 'arms', 'legs'].some((k) => p.asm[k] !== want[k])
    ) {
      p.asm = want;
      p.swapModel();
      p.initWeapons();
    }
    p.melee.active = false;
    p.staggerT = 0;
    p.downed = false;
    // 前一段留下的情境動作（docs/mech-flair-design.md）：被踢飛、抓著、拼刀、處決、落下攻擊、翻越、排著的閃避動作
    for (const k of [
      'kick',
      'grab',
      'thrown',
      'grabbedBy',
      'clash',
      'sxe',
      'plunge',
      'vault',
      'evQ',
      'react',
      'slide',
    ])
      p[k] = null;
    p.hitStunT = 0;
    p.noPush = false;
    p.en = p.enMax;
    p.riseDur = 0;
    p.jumpT = 0;
    p.hoverMode = 0;
    p.vel.set(0, 0, 0);
    p.pos.copy(D.C);
    p.pos.y = this.world.terrainHeight(D.C.x, D.C.z);
    p.yaw = p.aimYaw = D.B;
    p.mesh.position.copy(p.pos);
    if (p.model.an) p.model.an.chkN = 30; // 不在其他段落檢查武器
    $('labDemoCap').innerHTML = `<b>${D.i + 1}. ${escHtml(seg.n)}</b><span>${escHtml(seg.s)}</span>`;
    for (const el of $('labDemoList').children) el.classList.toggle('on', +el.dataset.i === D.i);
    const cur = $('labDemoList').children[D.i];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
  },
  // 每格（實驗室的 labTick 在動作展示時呼叫）
  labDemoTick(dt) {
    const D = this.lab.demo;
    if (!D) return;
    const seg = DEMO_SEGS[D.i];
    D.t0 = D.t;
    D.t += dt;
    const p = this.player;
    p.flairForce = seg.force || null; // 情境動作：假裝站在某種地面、附近有敵人（entities/mech-flair.js）
    seg.run(D, D.t, dt, this);
    // 彈藥與 AP 一直補滿（沒彈、低 AP 的段落除外）
    if (!seg.dry)
      for (const k in p.weapons) {
        const w = p.weapons[k];
        if (w.def && w.def.ammo) w.ammo = w.def.ammo;
      }
    p.hp = p.maxHp * (seg.hp || 1);
    p.en = p.enMax;
    if (D.t >= seg.d) this.labDemoGo(D.auto ? D.i + 1 : D.i);
  },
  // 移動：x＝往右、z＝往前（以這一段開始時的朝向為準）；face＝面向準星（側移、倒退），aim＝準星轉幾 rad
  labDemoMove(dt, x, z, o = {}) {
    const D = this.lab.demo,
      p = this.player,
      B = D.B;
    const wish = V(-Math.sin(B) * z + Math.cos(B) * x, 0, -Math.cos(B) * z - Math.sin(B) * x);
    p.aimYaw = B + (o.aim || 0);
    p.aimPitch = 0;
    p.fpFace = !!o.face;
    p.move(dt, wish, !!o.hover, !!o.qb, !!o.ab, o.target || null);
    // 跑出太遠就拉回來（不撞到場地邊界與障礙物）
    if (Math.hypot(p.pos.x - D.C.x, p.pos.z - D.C.z) > (o.far || 40) && !p.melee.active) {
      p.pos.copy(D.C);
      p.vel.set(0, 0, 0);
    }
  },
  // 前方的點（開火、近戰的目標）
  labDemoAhead(d) {
    const p = this.player;
    return p.pos.clone().add(V(-Math.sin(p.aimYaw) * d, 2.2, -Math.cos(p.aimYaw) * d));
  },
  labDemoFire(slot, dt) {
    const p = this.player,
      w = p.weapons[slot];
    if (!w || !w.def || w.dropped) return;
    if (w.def.mag) w.mag = Math.max(w.mag, 1);
    if (w.def.chargeT > 0) {
      w.charge += dt;
      if (w.charge < w.def.chargeT) return;
    }
    if (w.cd <= 0 && w.reloadT <= 0) p.fire(slot, this.labDemoAhead(45), null);
  },
  // 受擊：d＝[往右, 往前] 的推力方向（以機體座標，[0, 1]＝從前面打）；stag＝失衡秒數
  labDemoHit(d, k, stag) {
    const p = this.player,
      B = p.yaw;
    // 機體座標 → 世界：從前面打＝推力往機體後方（+Z）
    const dir = V(Math.cos(B) * d[0] + Math.sin(B) * d[1], 0, -Math.sin(B) * d[0] + Math.cos(B) * d[1]);
    p.hitAnim(dir, k);
    p.hitSparks(_dhP.copy(p.center()).addScaledVector(dir, -8));
    this.fx.flash(p.center().addScaledVector(dir, -1.5), 1.4, 0xffc070, 0.12);
    if (stag) {
      p.staggerT = stag;
      p.knockSide = Math.random() < 0.5 ? -1 : 1;
    }
  },
  // 擊破示範用的假人（玩家的組裝、敵方配色），在旁邊面向玩家。
  // o.at＝[往右, 往前]（舊尺度的公尺）；o.hostile＝放進敵人清單（踢得到），但不跑 AI（labStill）
  labDemoDummy(o = {}) {
    const D = this.lab.demo,
      p = this.player;
    const e = new MechEntity(this, { ...D.asm, ...(o.w || {}) }, PALETTES.enemy, {
      team: 'enemy',
      name: 'DUMMY',
      palKey: 'enemy',
    });
    const B = D.B;
    const [ox, oz] = o.at ? [o.at[0] * p.dk, o.at[1] * p.dk] : [3, 9];
    const x = D.C.x + Math.cos(B) * ox - Math.sin(B) * oz,
      z = D.C.z - Math.sin(B) * ox - Math.cos(B) * oz;
    if (o.hostile) {
      e.labStill = true;
      e.hp = e.maxHp = 1e9;
      this.enemies.push(e);
    }
    e.pos.set(x, this.world.terrainHeight(x, z), z);
    e.yaw = e.aimYaw = Math.atan2(-(p.pos.x - x), -(p.pos.z - z));
    e.mesh.position.copy(e.pos);
    e.mesh.rotation.y = e.yaw;
    if (o.extra)
      (D.extra || (D.extra = [])).push(e); // 旁邊多放的（抓取與投擲的段落：被丟過去撞到的）
    else D.dummy = e;
  },
  // 受擊展示的其他身體：spawnType 生成一台（不記成遇過、不跳介紹，實驗室不寫存檔），從敵人清單拿掉、由展示自己更新
  // o.dist＝放在前方多遠（舊尺度的公尺）、o.hostile＝放進敵人清單（踢得到，不跑 AI：labStill）
  labDemoBody(type, o = {}) {
    const D = this.lab.demo,
      p = this.player;
    this.labDemoDummyClear();
    if (!this.introSeen) this.introSeen = new Set();
    this.introSeen.add(type);
    const sim0 = this.sim;
    this.sim = sim0 || { labDemo: true }; // spawnType 的 simMark 只在不是模擬器時記錄
    let e = null;
    const n0 = this.enemies.length;
    try {
      e = this.spawnType(type, 1, 1, null, 1); // 只要 1 台（無人機這類平常一次一群）
    } finally {
      this.sim = sim0;
    }
    // 生成的全部從敵人清單拿掉（展示自己更新），多出來的清掉
    for (const x of this.enemies.slice(n0)) if (x !== e) x.cleanup();
    this.enemies.length = n0;
    if (!e) return;
    e.ai = 'none';
    e.hp = e.maxHp = 1e9;
    const B = D.B,
      dd = (o.dist || 9) * p.dk;
    if (o.hostile) {
      e.labStill = true;
      this.enemies.push(e);
    }
    const x = D.C.x - Math.sin(B) * dd,
      z = D.C.z - Math.cos(B) * dd;
    e.hrFly = e.flying ? 5 * p.dk : 0;
    e.pos.set(x, this.world.terrainHeight(x, z) + e.hrFly, z);
    e.yaw = e.aimYaw = Math.atan2(-(p.pos.x - x), -(p.pos.z - z));
    e.vel.set(0, 0, 0);
    e.mesh.position.copy(e.pos);
    const box = new THREE.Box3().setFromObject(e.mesh);
    e.hrSize = Math.max(box.max.y - box.min.y, box.max.x - box.min.x, box.max.z - box.min.z); // 鏡頭的距離
    D.dummy = e;
  },
  labDemoBodyTick(dt) {
    const e = this.lab.demo.dummy;
    if (!e || e.dead) return;
    const pos = e.pos.clone();
    e.move(dt, V(), false, false, false, null);
    e.pos.copy(pos); // 不動
    e.vel.set(0, 0, 0);
    e.hp = e.maxHp;
  },
  // 展示用的坡道（下坡滑降）：從機體的位置往前下降，長 len、落差 drop（舊尺度的公尺）；坡道只能沿世界的軸，所以先把朝向轉正
  labDemoRamp(len, drop, wide) {
    const D = this.lab.demo,
      p = this.player,
      w = this.world,
      k = p.dk;
    this.labDemoRampClear();
    D.B = Math.round(D.B / (Math.PI / 2)) * (Math.PI / 2);
    p.yaw = p.aimYaw = D.B;
    const fx = Math.round(-Math.sin(D.B)),
      fz = Math.round(-Math.cos(D.B));
    const L = len * k,
      Wd = wide * k,
      y0 = w.terrainHeight(D.C.x, D.C.z);
    // 坡頂在機體後面一點（起跑的平台），往前下降
    const top = 3 * k;
    const cx = D.C.x + fx * (L / 2 - top),
      cz = D.C.z + fz * (L / 2 - top);
    // rampHeight：along＝(r.x − x)·side[0]（或 z），t＝(along＋len/2)／len，高度＝lerp(y0, y1, t)
    // side＝往前的方向的反向 → 往前走 t 變小 → y0 在前（低）、y1 在後（高）
    const r = {
      x: cx,
      z: cz,
      w: fx ? L : Wd,
      d: fx ? Wd : L,
      side: fx ? [fx, 0] : [0, fz],
      len: L,
      y0,
      y1: y0 + drop * k,
      demo: true,
    };
    // 坡頂後面接一塊平台（坡道的高端在機體後面 top 公尺，機體站在坡道上起跑）
    const plat = {
      ...r,
      x: D.C.x - fx * top * 1.8,
      z: D.C.z - fz * top * 1.8,
      len: 0.01,
      y0: r.y1,
      y1: r.y1,
    };
    plat.w = fx ? top * 1.6 : Wd;
    plat.d = fx ? Wd : top * 1.6;
    if (!w.ramps) w.ramps = [];
    w.ramps.push(r, plat);
    // 外觀：四個角照 rampHeight 取高度
    const g = new THREE.BufferGeometry();
    const C = [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ].map(([a, b]) => {
      const x = r.x + (a * r.w) / 2,
        z = r.z + (b * r.d) / 2;
      return [x, w.rampHeight(x, z) + 0.02 * k, z];
    });
    g.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([...C[0], ...C[1], ...C[2], ...C[0], ...C[2], ...C[3]], 3),
    );
    g.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 0.9, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(g, mat);
    mesh.receiveShadow = true;
    const pm = new THREE.Mesh(
      new THREE.BoxGeometry(plat.w, r.y1 - y0, plat.d),
      new THREE.MeshStandardMaterial({ color: 0x8a8070, roughness: 0.9 }),
    );
    pm.position.set(plat.x, (r.y1 + y0) / 2, plat.z);
    this.scene.add(mesh, pm);
    D.ramp = { r: [r, plat], meshes: [mesh, pm] };
  },
  labDemoRampClear() {
    const D = this.lab && this.lab.demo;
    if (!D || !D.ramp) return;
    const w = this.world;
    if (w.ramps) w.ramps = w.ramps.filter((x) => !D.ramp.r.includes(x));
    for (const m of D.ramp.meshes) {
      this.scene.remove(m);
      m.geometry.dispose();
      m.material.dispose();
    }
    D.ramp = null;
  },
  labDemoDummyClear() {
    const D = this.lab.demo;
    const list = [D.dummy, ...(D.extra || [])];
    D.dummy = null;
    D.extra = null;
    for (const e of list) {
      if (!e) continue;
      const i = this.enemies.indexOf(e);
      if (i >= 0) this.enemies.splice(i, 1);
      e.cleanup();
      this.scene.remove(e.mesh);
    }
  },
  // 鏡頭：看著機體，角度以這一段開始時的朝向為準（camA），拖曳旋轉、滾輪縮放
  labDemoCamera(dt) {
    const L = this.lab,
      D = L.demo,
      p = this.player,
      cam = this.camera;
    const c = p.center();
    const focus = D.dummy && DEMO_SEGS[D.i].cam === 'dummy'; // 受擊展示的其他身體：看假人
    const D2 = focus
      ? D.dummy.center()
      : D.dummy && D.i === DEMO_SEGS.length - 1
        ? D.dummy.center().lerp(c, 0.5)
        : c;
    const a = D.B + D.camA + (focus ? Math.PI * 0.7 : 0); // 假人在玩家前方：從它的斜側面看（不和玩家排成一直線）
    // 擊破示範：拉遠看到兩台；受擊展示的其他身體：依它的外框大小（labDemoBody 量的 hrSize）
    const cd = focus ? Math.max(D.camD * 1.5, (D.dummy.hrSize || 10) * 3.5) : D.camD * (D.dummy ? 1.5 : 1);
    const pos = V(
      D2.x - Math.sin(a) * cd,
      D2.y + D.camH + (focus ? (D.dummy.hrSize || 10) * 0.35 : 0),
      D2.z - Math.cos(a) * cd,
    );
    pos.y = Math.max(pos.y, this.world.terrainHeight(pos.x, pos.z) + 1.2);
    const k = Math.min(1, dt * 10);
    if (L.snap) {
      cam.position.copy(pos);
      L.look.copy(D2);
      L.snap = false;
    } else {
      cam.position.lerp(pos, k);
      L.look.lerp(D2, k);
    }
    cam.lookAt(L.look);
    this.camTarget.copy(p.pos);
    this.sun.position.copy(p.pos).add(this.sunOff);
    this.sun.target.position.copy(p.pos);
    this.world.updateOcclusion(cam.position, L.look, dt);
    this.rangeRing.visible = false;
    this.camFocus = p;
  },
  labDemoPointer(type, e) {
    const L = this.lab,
      D = L.demo;
    if (type === 'down') L.drag = { x: e.clientX, y: e.clientY };
    else if (type === 'up') L.drag = null;
    else if (type === 'move' && L.drag) {
      D.camA -= (e.clientX - L.drag.x) * 0.006;
      D.camH = clamp(D.camH + (e.clientY - L.drag.y) * 0.02, -1, 12);
      L.drag.x = e.clientX;
      L.drag.y = e.clientY;
    } else if (type === 'wheel') D.camD = clamp(D.camD * (e.deltaY > 0 ? 1.1 : 0.9), 4, 40);
    return true;
  },
  labDemoUi() {
    const D = this.lab.demo;
    const box = $('labDemo');
    box.hidden = false;
    $('labDemoCap').hidden = false;
    box.innerHTML =
      `<div class="ldhead"><b>動作展示</b>` +
      `<button id="ldPrev" title="上一段（←）">◀</button><button id="ldRe" title="重播這一段（R）">↻</button><button id="ldNext" title="下一段（→）">▶</button></div>` +
      `<div class="ldrow"><label><input type="checkbox" id="ldAuto"${D.auto ? ' checked' : ''}> 連續播放</label>` +
      `<select id="ldCam" title="鏡頭（拖曳畫面旋轉、滾輪縮放）">${CAMS.map((c, i) => `<option value="${i}"${i === D.cam ? ' selected' : ''}>${c[1]}</option>`).join('')}</select></div>` +
      `<div id="labDemoList">${DEMO_SEGS.map((s, i) => `<button data-i="${i}">${i + 1}. ${escHtml(s.n)}</button>`).join('')}</div>`;
    $('ldPrev').onclick = () => this.labDemoGo(this.lab.demo.i - 1);
    $('ldNext').onclick = () => this.labDemoGo(this.lab.demo.i + 1);
    $('ldRe').onclick = () => this.labDemoGo(this.lab.demo.i);
    $('ldAuto').onchange = (e) => (this.lab.demo.auto = e.target.checked);
    $('ldCam').onchange = (e) => {
      const d = this.lab.demo;
      d.cam = +e.target.value;
      d.camA = CAMS[d.cam][0];
      d.camH = 2.4;
      d.camD = 10;
    };
    for (const b of $('labDemoList').querySelectorAll('button'))
      b.onclick = () => this.labDemoGo(+b.dataset.i);
  },
  labDemoKey(e) {
    if (e.code === 'ArrowLeft') this.labDemoGo(this.lab.demo.i - 1);
    else if (e.code === 'ArrowRight') this.labDemoGo(this.lab.demo.i + 1);
    else if (e.code === 'KeyR') this.labDemoGo(this.lab.demo.i);
    else return false;
    return true;
  },
});
