// ============================================================
//  狀態序列化（房主 → 客機 快照）
// ============================================================
import { STAG_GUARD } from '../data/parts.js';
import { meleeMove } from '../data/melee.js';

export function serEnt(e) {
  const w = e.weapons;
  const ws = ['rarm', 'larm', 'rback', 'lback'].map((s) => [
    w[s].ammo,
    w[s].mag,
    +w[s].reloadT.toFixed(2),
    w[s].dropped ? 1 : 0,
    w[s].charging ? 1 : 0,
  ]);
  return {
    i: e.id,
    p: [+e.pos.x.toFixed(2), +e.pos.y.toFixed(2), +e.pos.z.toFixed(2)],
    v: [+e.vel.x.toFixed(2), +e.vel.y.toFixed(2), +e.vel.z.toFixed(2)],
    y: +e.yaw.toFixed(3),
    a: +e.aimYaw.toFixed(3),
    ap: +e.aimPitch.toFixed(2),
    h: Math.round(e.hp),
    ac: Math.round(e.acs),
    st: +e.staggerT.toFixed(2),
    g: e.grounded ? 1 : 0,
    hv: e.hover ? 1 : 0,
    b: e.boost ? 1 : 0,
    q: e.qbT > 0 ? 1 : 0,
    d: e.dead ? 1 : 0,
    dn: e.downed ? 1 : 0,
    dt: e.downed ? +e.downT.toFixed(1) : 0,
    m: e.melee.active ? [e.melee.slot, e.melee.stage, +e.melee.t.toFixed(2)] : 0,
    w: ws,
    k: e.kits,
    sc: e.scar > 0 ? Math.round(e.scar) : 0, // 結構損傷（docs/boss-design.md 第 8 節）
    lx: +(e.leanX || 0).toFixed(2),
    lz: +(e.leanZ || 0).toFixed(2),
    f: e.flying ? 1 : 0,
    l: e.lock ? e.lock.id : -1,
    ai: e.aiControlled ? 1 : 0,
    en: Math.round(e.en),
    kl: e.kills || 0,
    de: e.deaths || 0,
    rs: e.respawnT !== undefined ? +e.respawnT.toFixed(1) : -1,
    ...serSpecial(e),
  };
}
// 特殊敵人與 Boss 的顯示狀態（mech-special.js、mech-boss.js）：
// sx＝[護盾 %, 連線目標 id, 旗標（1 強化、2 混亂、4 電磁封鎖）, 連線種類, Boss 顯示狀態]；gn＝離場；
// bx＝第三批 Boss 的數值陣列（電磁砲／浮游砲的瞄準點、衛星砲的光柱位置…，mech-boss2.js）；
// su＝狀態效果（鉤住、黏附炸彈…，mech-status.js 的 statusSer）
function serSpecial(e) {
  const fl = (e.buffT > 0 ? 1 : 0) | (e.confuseT > 0 ? 2 : 0) | (e.empLockT > 0 ? 4 : 0);
  const o = {};
  if (e.domeFrac > 0 || e.linkId >= 0 || fl || e.bossVis)
    o.sx = [Math.round(e.domeFrac * 100), e.linkId, fl, e.linkKind || 0, e.bossVis || 0];
  if (e.gone) o.gn = 1;
  // 敵人 AI 的警戒狀態與主攻（HUD 標示，mech-sense.js）；32＝出招前的提示（MechEntity.cueingNow）
  // 空域的敵機沒有感知系統：aw 由 air.js 的 airDirTick 設（1 巡邏、3 交戰、+8 拿到攻擊名額）
  const aw = (e.sn ? e.senseAw() : e.aw || 0) | (e.cueingNow && e.cueingNow() ? 32 : 0);
  if (aw) o.aw = aw;
  if (e.bx) o.bx = e.bx;
  if (e.sts) o.su = e.statusSer(); // 狀態效果（mech-status.js）
  if (e.afs) o.af = e.afs; // 詞綴的狀態：隱形中、狂暴中、反射中（mech-affix.js）
  // Boss 改版（mech-boss-tier.js）：bt＝Boss 的蓄力、打斷量表、破綻；bk＝玩家的破甲充能 %
  if (e.isBoss && e.bt) {
    const t = e.serTier();
    if (t) o.bt = t;
  }
  if (e.body && e.body.mask) o.bd = e.body.mask; // 身體部位破壞（mech-body.js）
  // 空域（多人的空戰區段）：機體的俯仰與橫滾（mech-air.js 的 airOrient）、空戰導彈的剩餘數
  // 第 3 個＝1：轟炸機（客機播它的飛行循環音，air.js 的 airClientTick）
  if (e.air)
    o.aq = [+(e.airOx || 0).toFixed(2), +(e.airRoll || 0).toFixed(2), e.airRole === 'bomber' ? 1 : 0];
  if (e.aam && e.team === 'player') o.am = e.aam.n;
  if (e.body) {
    const bf = e.bodySer();
    if (bf) o.bf = bf; // 還沒壞的區域的累積（HUD 的耐久條）
  }
  if (e.bk && e.game) o.bk = Math.round(e.bkFrac(e.game.tierFightTier()) * 100);
  return o;
}
export function applyEnt(e, s, g) {
  e.kills = s.kl || 0;
  e.deaths = s.de || 0;
  e.respawnT = s.rs !== undefined && s.rs >= 0 ? s.rs : undefined;
  e.hp = s.h;
  e.scar = s.sc || 0;
  e.acs = s.ac;
  if (e.staggerT > 0 && s.st <= 0 && e.pilotEnt()) e.stagGuardT = STAG_GUARD;
  e.staggerT = s.st;
  e.grounded = !!s.g;
  e.hover = !!s.hv;
  e.boost = !!s.b;
  e.qbT = s.q ? 0.1 : 0;
  e.flying = !!s.f;
  e.kits = s.k;
  e.leanX = s.lx;
  e.leanZ = s.lz;
  e.aimPitch = s.ap;
  e.en = s.en;
  e.aiControlled = !!s.ai;
  const slots = ['rarm', 'larm', 'rback', 'lback'];
  s.w.forEach((ws, i) => {
    const w = e.weapons[slots[i]];
    if (!w) return;
    w.ammo = ws[0];
    w.mag = ws[1];
    w.reloadT = ws[2];
    w.charging = !!ws[4];
    if (ws[3] && !w.dropped) {
      e.dropWeapon(slots[i]);
    }
  });
  if (s.m) {
    const [slot, stage, t] = s.m;
    if (!e.melee.active || e.melee.stage !== stage || e.melee.slot !== slot) {
      e.melee.active = true;
      e.melee.slot = slot;
      e.melee.stage = stage;
      e.melee.t = t;
      const d = e.weapons[slot].def;
      const st = meleeMove(d, stage);
      if (st) e.swing = st.spin ? { l: 1, r: 1 } : { l: st.mirror ? 1 : -0.3, r: st.mirror ? -0.3 : 1 };
    }
    e.melee.t = s.m[2];
  } else if (e.melee.active) {
    e.melee.active = false;
    e.melee.stage = 0;
    e.swing = { l: 0, r: 0 };
  }
  e.lock = s.l >= 0 ? g.entById(s.l) : null;
  if (s.dn && !e.downed) {
    e.downed = true;
    e.downT = s.dt;
    e.knockSide = 1;
  }
  if (!s.dn && e.downed) {
    e.downed = false;
  }
  const sx = s.sx || [0, -1, 0, 0, 0];
  e.domeFrac = sx[0] / 100;
  e.linkId = sx[1];
  e.sxFlags = sx[2];
  e.linkKind = sx[3];
  e.bossVis = sx[4];
  e.bx = s.bx || null;
  e.aw = s.aw || 0;
  e.afs = s.af || 0;
  e.btC = s.bt || null;
  e.airQ = s.aq || null; // 空域：別的機體在空中的姿勢（mech-remote.js）
  if (s.am !== undefined && e.aam) e.aam.n = s.am;
  if ((s.bd || s.bf || e.body) && e.bodySet) e.bodySet(s.bd || 0, s.bf || null);
  e.bkC = (s.bk || 0) / 100;
  if (s.su || e.sts) e.statusApply(s.su);
  if (sx[2] & 4) e.empLockT = Math.max(e.empLockT || 0, 0.25); // 客機自己的機體：移動預測也封鎖 QB 與懸浮
  if (s.gn && !e.dead) e.depart();
  else if (s.d && !e.dead) {
    e.dieVisual();
  }
}
