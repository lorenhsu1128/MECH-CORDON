// ---------- MechEntity 擴充：傳說模組與 lg* 行為模組（data/modules.js、docs/gear-rarity-design.md 第 8 節） ----------
// 2026-11-10 改版：傳說模組改規則、不加數值（效果以自己這一擊為基礎，放大裝備），任何區段都能用（2026-12-03 起多人也有：提示 lgMsg、零式加速與停滯力場的 lgz／lgf 事件）；
// 從傳說降成一般模組的 lg*（補給回收、能源導管、補給專家、增援壁壘…）以 pmv 的值（LV_MUL）當等級倍率 x。
// 都由持有者的加成表（pmv）決定，只有主線的玩家機體會有；判定只在房主／單機，外觀用會轉送給客機的 fx。
// 機體端的掛勾：fire 的傷害（lgShotK）、能量武器與 QB 的 EN（lgEnK、lgQbK）、受傷（lgDefense、lgBufTake）、
// 擊破（lgKill）、事件（lgEv：tutE 的 stag／pqb／rx…）、每格（lgTick）、撿到彈藥箱（lgPickup）、地圖裝置（lgDevUse）、
// 修復套件（lgKit）、補給箱（lgCacheOpen）、增援抵達（lgWaveShield）。
// Game 端（game/tactics.js）：lgAny／lgMax、停滯力場的 lgFieldK、敵人的投射物 lgHostileShot。
import { DS } from '../core/scale.js';
import { weaponAttr } from '../data/attrs.js';
import { usesAmmo } from '../data/parts.js';
import { RX } from '../data/react.js';
import { RESONANCE } from '../data/modules.js';
import { MechEntity } from './mech-entity.js';

const LG = {
  SALVO_T: 10, // 補給回收
  BUF_K: 0.4, // 緩衝裝甲：延後扣的比例
  BUF_T: 4,
  CIWS_CD: 3, // 近迫防禦
  CIWS_R: 34 * DS,
  CIWS_MIN: 5 * DS,
  DROP_HP: 0.35, // 緊急空投
  DROP_SH: 0.2,
  DROP_T: 6,
  FIELD_R: 12 * DS, // 停滯力場
  FIELD_T: 6,
  FIELD_K: 0.3, // 力場裡的時間倍率（game/tactics.js 的 lgFieldK）
  XFER_K: 1.5, // 衝擊傳導
  XFER_N: 2,
  XFER_R: 15 * DS,
  BAR_N: 10, // 火力支援：層數
  BAR_BOSS: 0.04, // 對 Boss 造成 AP 4% 的傷害＝1 層
  BAR_K: 1.5, // 每發＝最高單發 ×1.5
  BAR_SHOTS: 6,
  SUP_GAP: 0.45, // 火力封鎖：兩次命中的間隔在這之內算持續
  SUP_T: 1.5,
  SUP_HOLD: 1.0,
  FLANK_T: 0.4, // 繞背
  FLANK_CD: 4,
  FLANK_MAX: 60 * DS,
  FLANK_SIDE: 0.5, // 繞到正後方偏一側（弧度）
  ZERO_T: 2, // 零式加速
  ZERO_CD: 8,
  ZERO_K: 0.35,
  ZERO_R: 30 * DS,
  DECOY_T: 2, // 殘影誘餌
  DECOY_CD: 5,
  DECOY_R: 60 * DS,
  RXS_R: 12 * DS, // 反應擴散
  LINK_T: 6, // 量子鏈結
  LINK_K: 0.3,
  BITS_K: 0.25, // 浮游砲「回聲」：每座每發＝那一發的 25%
  BITS_CD: 0.2,
  BITS_DOWN: 10,
  OVER_CD: 6, // 過載脈衝
  OVER_R: 12 * DS,
  // 共鳴的組合技（data/modules.js 的 RESONANCE）
  RS_SIEGE_N: 5, // 定點砲擊：展開力場時的層數
  RS_STAB_T: 2, // 背刺封鎖：繞背之後幾秒內
  RS_INTER_R: 30 * DS, // 誘導攔截：殘影附近、飛向殘影的投射物
  RS_BAIT_SHOTS: 2, // 誘餌砲擊
  RS_LAG_K: 2, // 時滯反應：擴散範圍的倍率
  RS_KICK_CD: 3, // 蹬牆脈衝
  RS_KICK_K: 0.5,
  RS_IMP_MAX: 4000, // 反震的衝擊上限
};

// 駕駛員第 4 層的極致技能（data/skills.js 的 u* 鍵；只有 PvE，PvP 由 skillView 拿掉）
const U = {
  LAST_DMG: 3, // 終彈
  LAST_IMP: 2,
  ANNI_R: 9 * DS, // 殲滅射擊
  ANNI_HP: 0.15,
  ARC_R: 18 * DS, // 電弧刃
  ARC_K: 0.4,
  ARC_N: 2,
  REACT_CD: 3, // 近身反擊
  CHASE_T: 2, // 追擊推進
  ARCQB_R: 6 * DS, // 電弧推進
  RESO_T: 3, // 蓄力共鳴
  ABSORB_K: 0.3, // 護盾轉化
  BLAST_K: 0.12, // 抗爆結構
  BOUNTY_N: 5, // 懸賞
  MEDIC_T: 3, // 戰地醫護
  MEDIC_R: 40 * DS,
  KILL_HEAL: 0.1, // 擊殺回復（擊破時回復的 AP 比例）
};

Object.assign(MechEntity.prototype, {
  lg(k) {
    return this.pm ? this.pmv(k) > 0 : false;
  },
  // 這一發的傷害倍率（fire）：補給回收（實彈）、駕駛員的極致技能「終彈」
  lgShotK(d, w) {
    let k = 1;
    if (this.lgSalvoT > 0 && usesAmmo(d)) k *= 1 + 0.12 * this.pmv('lgSalvo');
    if (this.lgLastShot(d, w)) k *= U.LAST_DMG;
    return k;
  },
  // 這一發的衝擊倍率（fire）：終彈
  lgShotImpK(d, w) {
    return this.lgLastShot(d, w) ? U.LAST_IMP : 1;
  },
  // 終彈：實彈武器彈匣的最後一發
  lgLastShot(d, w) {
    return this.pmv('uLast') > 0 && !!w && usesAmmo(d) && w.mag === 1 && d.mag > 1;
  },
  // 子彈的額外欄位（fire 的 shoot）
  lgShotX() {
    return null;
  },
  // 雷射命中之後（fire 的 laser）：極致技能「蓄力共鳴」
  lgLaserHits(hits, dmg, imp, d, charged) {
    if (charged && this.pmv('uReso') > 0 && hits.some((h) => !h.t.isProp)) {
      if (!(this.uResoT > 0) && this.isPlayer) this.game.flashMsg('蓄力共鳴：3 秒不耗 EN', 0x7fc8ff, 1);
      this.uResoT = U.RESO_T;
    }
  },
  // 能量武器的 EN 消耗倍率（能源導管、蓄力共鳴中＝0）
  lgEnK() {
    return this.lgConduitT > 0 || this.uResoT > 0 ? 0 : 1;
  },
  // QB 的 EN 消耗倍率（能源導管、追擊推進中＝0）
  lgQbK() {
    return this.lgConduitT > 0 || this.uChaseT > 0 ? 0 : 1;
  },
  // EN 回復的倍率（極致技能「超頻」：風格評價 A 以上）
  lgRchK() {
    return this.pmv('uOver') > 0 && this.sy && this.sy.rank >= 3 ? 1.5 : 1;
  },
  // 近戰命中（mech-entity.js 的近戰判定）：極致技能「電弧刃」
  lgMeleeHit(t, dmg, d) {
    if (!(this.pmv('uArc') > 0) || !t) return;
    const g = this.game;
    const list = g
      .hostilesOfEnt(this)
      .filter((e) => e !== t && !e.dead && !e.isProp && e.pos && e.pos.distanceTo(t.pos) < U.ARC_R)
      .sort((a, b) => a.pos.distanceTo(t.pos) - b.pos.distanceTo(t.pos))
      .slice(0, U.ARC_N);
    for (const o of list) {
      g.fx.bolt(t.center(), o.center(), 0x9fe0ff, 0.25);
      o.takeDamage(dmg * U.ARC_K, 200, this, o.center(), null, undefined, d && d.id, weaponAttr(d || {}));
    }
  },
  lgLand() {},
  // 受傷前（takeDamage，無敵判斷之後）：增援壁壘、緊急空投的護盾；回傳 null＝躲掉
  lgDefense(dmg, impact, from, melee) {
    if (!this.pm) return [dmg, impact];
    const g = this.game;
    const foe = from && from.team && from.team !== this.team;
    // 極致技能「近身反擊」：被近戰打中時爆炸反擊
    if (foe && melee && this.pmv('uReact') > 0 && !(this.uReactT > this.t)) {
      this.uReactT = this.t + U.REACT_CD;
      const c = this.center();
      g.explodeAt(c, 1200 * this.dmgMul, 1600, 7 * DS, this, false);
      g.fx.shockwave(c, 7, 0xffa040, 0.4);
    }
    // 極致技能「戰地醫護」：用修復套件之後受到的傷害 −50%
    if (foe && this.uMedicT > 0) dmg *= 0.5;
    if (this.lgShieldT !== undefined && this.lgShieldT <= 0) this.lgShield = 0;
    if (foe && this.lgShield > 0) {
      const a = Math.min(this.lgShield, dmg);
      this.lgShield -= a;
      dmg -= a;
      if (this.lgShield <= 0) this.game.fx.ring(this.center(), 4, 0xe0d070);
    }
    return [dmg, impact];
  },
  // 實際扣 AP 的地方（takeDamage）：緩衝裝甲把敵人造成的傷害 40% 改成 4 秒內慢慢扣；回傳現在要扣的
  // 極致技能「抗爆結構」：單次超過 AP 上限 12% 的部分減半（先算）
  lgBufTake(real, from) {
    if (!from || !from.team || from.team === this.team) return real;
    if (this.bigHitNow) return real; // Boss 的大招：抗爆結構、緩衝裝甲都不算（docs/boss-design.md 第 8 節）
    if (this.pmv('uBlast') > 0) {
      const cap = this.maxHp * U.BLAST_K;
      if (real > cap) real = cap + (real - cap) * 0.5;
    }
    if (!this.lg('lgBuffer')) return real;
    const d = real * LG.BUF_K;
    (this.lgDebt = this.lgDebt || []).push({ v: d, t: LG.BUF_T });
    return real - d;
  },
  // 還沒扣的緩衝傷害
  lgDebtSum() {
    return (this.lgDebt || []).reduce((a, o) => a + o.v, 0);
  },
  // 緩衝裝甲：擊破敵人或打出失衡時一筆勾銷
  lgDebtClear() {
    if (!this.lgDebt || !this.lgDebt.length) return;
    const v = this.lgDebtSum();
    this.lgDebt.length = 0;
    if (v > 1) {
      this.game.fx.ring(this.center(), 3, 0x7ee081);
      this.lgMsg(`緩衝裝甲：抵銷 ${Math.round(v).toLocaleString()}`, 0x7ee081, 1);
      if (this.lg('rsRecoil')) this.rsRecoil(v);
    }
  },
  // 共鳴「反震」（緩衝裝甲＋衝擊傳導）：勾銷的量 ×150% 當作衝擊打在 15 m 內的敵人
  rsRecoil(v) {
    if (this.lgXfer || this.game.isClient) return;
    const g = this.game;
    const imp = Math.min(LG.RS_IMP_MAX, v * LG.XFER_K);
    const list = g
      .hostilesOfEnt(this)
      .filter((e) => !e.dead && !e.isProp && e.pos && e.pos.distanceTo(this.pos) < LG.XFER_R);
    if (!list.length) return;
    const c = this.center();
    g.fx.shockwave(c, LG.XFER_R / DS, 0xffd060, 0.45);
    this.rsFx('rsRecoil');
    this.lgXfer = true;
    try {
      for (const e of list) {
        g.fx.bolt(c, e.center(), 0xffd060, 0.2);
        e.iFrames = 0;
        e.takeDamage(1, imp, this, e.center(), null, null, null, 'none');
      }
    } finally {
      this.lgXfer = false;
    }
  },
  // 脈衝盾擋下的傷害（takeDamage 的 shield）：極致技能「護盾轉化」
  lgAbsorbed(v) {
    if (v > 0 && this.pmv('uAbsorb') > 0) this.hp = Math.min(this.maxHp, this.hp + v * U.ABSORB_K);
  },
  lgCheatDeath() {
    return false;
  },
  // 事件（tutE）：stag＝打出失衡、pqb＝完美 QB、rx＝屬性反應…
  lgEv(k, o) {
    if (k === 'stag') {
      if (this.lg('lgBuffer')) this.lgDebtClear();
      if (this.lg('lgTransfer') && o && o.tgt) this.lgTransfer(o.tgt, o.over);
    }
    if (k === 'pqb' && this.lg('lgZero') && !(this.lgZeroCd > 0)) this.lgZeroOn();
  },
  // 擊破（tactics.js 的 modKillFx）
  lgKill(e) {
    if (this.lg('lgBuffer')) this.lgDebtClear();
    if (this.lg('lgBarrage')) this.lgBarAdd(1);
    if (this.pmv('uChase') > 0) this.uChaseT = U.CHASE_T; // 極致技能「追擊推進」
    if (this.pmv('uAnni') > 0 && e && e.center) this.uAnnihilate(e);
    // 極致技能「擊殺回復」：擊破時 AP 回復 10%
    if (this.pmv('uKillHeal') > 0 && this.game.killHealOk(this))
      this.hp = Math.min(this.maxHp, this.hp + this.maxHp * U.KILL_HEAL);
    if (this.pmv('uBounty') > 0 && (this.uKills = (this.uKills || 0) + 1) % U.BOUNTY_N === 0)
      this.uBountyNow();
  },
  // 極致技能「殲滅射擊」：擊破時，附近 AP 低的一般敵人直接引爆（Boss、敵對 AC、部位不會）
  uAnnihilate(e) {
    const g = this.game;
    const c = e.center();
    for (const o of g.hostilesOfEnt(this)) {
      if (o === e || o.dead || o.isProp || !o.pos || o.isBoss || o.ace || o.ai === 'ac' || o.isElite)
        continue;
      if ((o.opts && o.opts.parent !== undefined) || o.pos.distanceTo(e.pos) > U.ANNI_R) continue;
      if (o.hp > o.maxHp * U.ANNI_HP) continue;
      g.fx.bolt(c, o.center(), 0xffa040, 0.25);
      o.iFrames = 0;
      o.takeDamage(o.hp + 1, 600, this, o.center(), null, null, null, 'none'); // 'none'＝不看防禦，一定引爆
    }
  },
  // 極致技能「懸賞」：每擊破 5 台
  uBountyNow() {
    const g = this.game;
    const L = g.camp && g.campLevel ? g.campLevel() : (g.save && g.save.level) || 1;
    const v = 300 + L * 60;
    if (this.isPlayer && g.cacheCoam) g.cacheCoam(v);
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.08);
    g.fx.ring(this.center(), 5, 0xffc040);
    this.lgMsg(`懸賞：SP +${v.toLocaleString()}、AP 回復`, 0xffc040, 1.6);
  },
  // ================= 第 2 期：卡斯特隆、維爾威 =================
  // 打到敵人（takeDamage，扣 AP 之前）：火力支援（Boss 的傷害累積層數）、火力封鎖（持續命中）
  lgDealt(t, real) {
    if (!t || t.team === this.team || t.isProp) return;
    if (this.lg('lgBarrage') && t.isBoss) {
      this.lgBossAcc = (this.lgBossAcc || 0) + real / Math.max(1, t.maxHp);
      while (this.lgBossAcc >= LG.BAR_BOSS - 1e-9) {
        this.lgBossAcc -= LG.BAR_BOSS;
        this.lgBarAdd(1);
      }
    }
    // 共鳴「背刺封鎖」（繞背＋火力封鎖）：繞背之後 2 秒內打中一般敵人＝直接封鎖
    if (this.lg('rsStab') && this.rsStabUntil > this.t && !t.isBoss) {
      this.rsStabUntil = 0;
      t.lgSupUntil = t.t + LG.SUP_HOLD + 1;
      t.lgSupAcc = LG.SUP_T;
      this.game.fx.ring(t.center(), 3, 0xffb040);
      this.rsFx('rsStab', t.center());
    }
    if (this.lg('lgSuppress') && !t.isBoss) {
      // 兩次命中的間隔在 SUP_GAP 內＝持續命中；累積 SUP_T 秒後封鎖，持續命中一直延長
      const now = t.t;
      const gap = now - t.lgSupLast;
      if (t.lgSupBy === this.id && gap >= 0 && gap <= LG.SUP_GAP) t.lgSupAcc += gap;
      else t.lgSupAcc = 0;
      t.lgSupBy = this.id;
      t.lgSupLast = now;
      if (t.lgSupAcc >= LG.SUP_T) {
        if (!(t.lgSupUntil > now)) this.game.fx.ring(t.center(), 3, 0xffb040);
        t.lgSupUntil = now + LG.SUP_HOLD;
      }
    }
  },
  // 火力支援：層數，滿了對鎖定目標砲擊
  lgBarAdd(n) {
    this.lgBar = Math.min(LG.BAR_N, (this.lgBar || 0) + n);
  },
  // 目前最高的單發傷害（武器定義已含駕駛員與零件品級的加成）
  lgTopShot() {
    let v = 0;
    for (const w of Object.values(this.weapons || {})) {
      const d = w && w.def;
      if (!d || d.type === 'none' || d.type === 'shield') continue;
      v = Math.max(v, (d.dmg || 0) * (d.pellets || 1), d.chargeDmg || 0);
    }
    return Math.max(300, v) * this.dmgMul;
  },
  lgBarrageFire(tgt) {
    const g = this.game;
    this.lgBar = 0;
    const dmg = this.lgTopShot() * LG.BAR_K;
    const R = 4 * DS;
    g.fx.warnCircle(tgt.pos.clone(), R * 2.2, 1.0, 0xffb040);
    this.lgMsg('火力支援：砲擊', 0xffb040, 1.4);
    for (let i = 0; i < LG.BAR_SHOTS; i++)
      g.later(1.0 + i * 0.18, () => {
        if (this.dead) return;
        const c = tgt.dead ? null : tgt.pos;
        const base = c || this.lgBarLast || this.pos;
        this.lgBarLast = base.clone();
        const a = Math.random() * Math.PI * 2,
          r = Math.random() * R * 1.2;
        const p = base.clone().add(new THREE.Vector3(Math.sin(a) * r, 0, Math.cos(a) * r));
        p.y = g.world.groundAt(p.x, p.z, p.y + 4 * DS) + 0.5;
        g.explodeAt(p, dmg, 900, R, this, false);
      });
  },
  // 衝擊傳導：打出失衡的那一擊，超過門檻的衝擊 ×150% 傳給附近 2 台（Boss 傳給它的部位）
  lgTransfer(tgt, over) {
    if (!(over > 0) || this.lgXfer) return;
    const g = this.game;
    const c = tgt.center();
    let list;
    if (tgt.isBoss) list = g.enemies.filter((e) => !e.dead && e.opts && e.opts.parent === tgt.id);
    else
      list = g
        .hostilesOfEnt(this)
        .filter(
          (e) =>
            e !== tgt &&
            !e.dead &&
            !e.isProp &&
            !(e.staggerT > 0) &&
            e.pos.distanceTo(tgt.pos) < LG.XFER_R &&
            !(e.opts && e.opts.parent !== undefined),
        )
        .sort((a, b) => a.pos.distanceTo(tgt.pos) - b.pos.distanceTo(tgt.pos));
    list = list.slice(0, LG.XFER_N);
    // 共鳴「連鎖崩潰」（衝擊傳導＋量子鏈結）：鏈結中的敵人也傳
    if (this.lg('rsCollapse')) {
      const more = g.enemies.filter(
        (e) => e !== tgt && !e.dead && e.lgLinkOwner === this && e.lgLinkUntil > e.t && !list.includes(e),
      );
      if (more.length) {
        list = list.concat(more);
        this.rsFx('rsCollapse', c);
      }
    }
    if (!list.length) return;
    this.lgXfer = true;
    try {
      for (const e of list) {
        g.fx.bolt(c, e.center(), 0xffb040, 0.25);
        e.iFrames = 0;
        e.takeDamage(1, over * LG.XFER_K, this, e.center(), null, null, null, 'none');
      }
    } finally {
      this.lgXfer = false;
    }
  },
  // QB 開始（move，方向決定之後）：繞背、殘影誘餌
  lgQbStart(tgt) {
    this.lgQbAt = this.t;
    if (this.lg('lgDecoy') && !(this.lgDecoyCd > 0)) this.lgDecoyMake();
    if (!this.lg('lgFlank') || !(this.lgFlankCd <= 0 || this.lgFlankCd === undefined)) return;
    if (!tgt || tgt.dead || this.qbDir.lengthSq() < 0.5) return;
    const dx = this.pos.x - tgt.pos.x,
      dz = this.pos.z - tgt.pos.z;
    const R = Math.hypot(dx, dz);
    if (R < 4 * DS || R > LG.FLANK_MAX) return;
    // 往左右：QB 方向和「往目標」夾角大
    const tx = -dx / R,
      tz = -dz / R;
    if (Math.abs(this.qbDir.x * tx + this.qbDir.z * tz) > 0.55) return;
    const a0 = Math.atan2(dx, dz);
    // 角度往正方向增加時的切線＝(cos a, −sin a)；QB 往哪一邊就往哪一邊繞
    const sgn = Math.sign(this.qbDir.x * Math.cos(a0) - this.qbDir.z * Math.sin(a0)) || 1;
    const back = tgt.yaw !== undefined ? tgt.yaw : a0 + Math.PI; // 目標的背後（正面是 −sin、−cos）
    if (Math.abs(Math.atan2(Math.sin(a0 - back), Math.cos(a0 - back))) < 0.6) return; // 已經在背後
    const goal = back - sgn * LG.FLANK_SIDE; // 從 QB 的方向先到的那一側
    const T = Math.PI * 2;
    let d = sgn > 0 ? (((goal - a0) % T) + T) % T : -((((a0 - goal) % T) + T) % T);
    if (Math.abs(d) > Math.PI) d = sgn * Math.PI; // 最多繞半圈
    this.lgArc = { tgt, a0, d, R: Math.max(8 * DS, Math.min(R, 30 * DS)), t: 0 };
    this.qbT = LG.FLANK_T;
    this.lgFlankCd = LG.FLANK_CD;
    this.iFrames = Math.max(this.iFrames, LG.FLANK_T * 0.8);
  },
  // 繞背：QB 的目標速度改成沿圓弧前進（move 的 qbT 那一段）
  lgArcSteer(target, dt) {
    const A = this.lgArc;
    if (!A || A.tgt.dead || this.qbT <= 0) {
      this.lgArc = null;
      return;
    }
    A.t += dt;
    const u = Math.min(1, (A.t + dt) / LG.FLANK_T);
    const a = A.a0 + A.d * u;
    const px = A.tgt.pos.x + Math.sin(a) * A.R,
      pz = A.tgt.pos.z + Math.cos(a) * A.R;
    const vx = (px - this.pos.x) / Math.max(dt, 1 / 30),
      vz = (pz - this.pos.z) / Math.max(dt, 1 / 30);
    const cap = 220 * DS;
    const k = Math.min(1, cap / Math.max(1, Math.hypot(vx, vz)));
    target.x = vx * k;
    target.z = vz * k;
    if (u >= 1) {
      this.lgArc = null;
      if (this.lg('rsStab')) this.rsStabUntil = this.t + LG.RS_STAB_T; // 共鳴「背刺封鎖」
    }
  },
  // 殘影誘餌：QB 的起點留下殘影，附近一般敵人 50% 改打殘影
  lgDecoyMake() {
    const g = this.game;
    this.lgDecoyCd = LG.DECOY_CD;
    const id = (this.lgDecoySeq = (this.lgDecoySeq || 0) + 1);
    this.lgDecoy = { id, pos: this.center(), t: LG.DECOY_T, ringT: 0 };
    if (this.model && g.fx.ghosts) g.fx.ghosts.snap(this.model.group, 0x9fe8ff);
    for (const e of g.hostilesOfEnt(this))
      if (!e.dead && !e.isBoss && !e.isProp && e.pos.distanceTo(this.pos) < LG.DECOY_R && Math.random() < 0.5)
        e.lgFooled = id;
  },
  // 殘影消失（lgTick）：共鳴「誘導攔截」「誘餌砲擊」
  rsDecoyEnd(D) {
    const g = this.game;
    if (g.isClient) return;
    // 誘導攔截（殘影誘餌＋近迫防禦）：飛向殘影的投射物一起擊落
    if (this.lg('rsIntercept')) {
      let n = 0;
      for (const p of g.projectiles) {
        if (p.dead || p.visual || !g.lgHostileShot(p, this) || !p.vel) continue;
        const to = D.pos.clone().sub(p.pos);
        const d = to.length();
        if (d > LG.RS_INTER_R) continue;
        if (d > 4 * DS && p.vel.clone().normalize().dot(to.normalize()) < 0.7) continue;
        g.fx.bolt(D.pos.clone(), p.pos.clone(), 0xffd060, 0.15);
        g.fx.explosion(p.pos.clone(), 1, 0xffc060);
        p.dead = true;
        g.scene.remove(p.mesh);
        if (p.netId) g.netEv({ t: 'pend', i: p.netId });
        n++;
      }
      if (n) {
        this.rsFx('rsIntercept', D.pos);
        this.lgMsg(`誘導攔截：擊落 ${n} 發`, 0xffd060, 1.2);
      }
    }
    // 誘餌砲擊（殘影誘餌＋火力支援）：殘影的位置落下 2 發砲擊
    if (this.lg('rsBait') && D.baited) {
      const dmg = this.lgTopShot() * LG.BAR_K;
      const R = 4 * DS;
      const base = D.pos.clone();
      base.y = g.world.groundAt(base.x, base.z, base.y + 4 * DS) + 0.5;
      g.fx.warnCircle(base.clone(), R * 2, 0.6, 0xffd060);
      for (let i = 0; i < LG.RS_BAIT_SHOTS; i++)
        g.later(0.6 + i * 0.2, () => {
          if (this.dead) return;
          const a = Math.random() * Math.PI * 2,
            r = Math.random() * R;
          const p = base.clone().add(new THREE.Vector3(Math.sin(a) * r, 0, Math.cos(a) * r));
          g.explodeAt(p, dmg, 900, R, this, false);
        });
      this.rsFx('rsBait', D.pos);
    }
  },
  // 誘餌砲擊：被騙的敵人第一次對殘影開火（mech-entity.js 的 fire）＝火力支援 1 層
  rsBaitShot(e) {
    const D = this.lgDecoy;
    if (!D || !this.lg('rsBait') || e.rsBaitOf === D.id) return;
    e.rsBaitOf = D.id;
    D.baited = (D.baited || 0) + 1;
    this.lgBarAdd(1);
  },
  // 零式加速：完美 QB 之後周圍的敵人與子彈變慢（Game.lgZeros：多人時每個持有者各一個；客機由 lgz 事件）
  lgZeroOn() {
    const g = this.game;
    this.lgZeroCd = LG.ZERO_CD;
    g.lgZeros = (g.lgZeros || []).filter((z) => z.owner !== this);
    g.lgZeros.push({ owner: this, t: LG.ZERO_T });
    if (g.net && g.net.role === 'host') g.netEv({ t: 'lgz', i: this.id, d: LG.ZERO_T });
    g.fx.shockwave(this.center(), 10, 0x9fe8ff, 0.5);
    this.lgMsg('零式加速', 0x9fe8ff, 1.2);
    // 共鳴「時間牢籠」（零式加速＋停滯力場）：原地展開停滯力場
    if (this.lg('rsCage')) {
      this.lgFieldOpen();
      this.rsFx('rsCage');
    }
  },
  // 蹬牆：空中、身邊有牆或大型物件 → 空中跳次數回滿、往牆的反方向蹬出去（jumpMove）
  lgWallKick(J) {
    if (!this.lg('lgWall')) return false;
    const W = this.game.world;
    const c = this.center();
    const r = (this.radius || 1.5 * this.dk) + 1.2 * this.dk;
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2;
      const dx = Math.sin(a),
        dz = Math.cos(a);
      const p = new THREE.Vector3(c.x + dx * r, c.y, c.z + dz * r);
      if (!W.hitsWorld(p)) continue;
      this.airJumps = J.air;
      const spd = 30 * this.dk;
      this.vel.x = -dx * spd;
      this.vel.z = -dz * spd;
      this.game.fx.ring(p, 2.5, 0x9fe8ff);
      this.lgMsg('蹬牆', 0x9fe8ff, 0.6);
      // 共鳴「蹬牆脈衝」（蹬牆＋過載脈衝）：半威力的過載脈衝，每 3 秒最多一次
      if (this.lg('rsKick') && !this.game.isClient && !(this.rsKickT > this.t)) {
        this.rsKickT = this.t + LG.RS_KICK_CD;
        this.lgOverPulse(LG.RS_KICK_K);
        this.rsFx('rsKick');
      }
      return true;
    }
    return false;
  },
  // ================= 第 3 期：艾瑟立克 =================
  // 觸發屬性反應之後（mech-react.js 的 rxFire）：反應擴散、量子鏈結
  lgRxFire(r, tgt) {
    const g = this.game;
    if (this.lg('lgLink')) this.lgLinkAdd(tgt);
    if (!this.lg('lgRxSpread')) return;
    const c = tgt.center();
    // 共鳴「時滯反應」（零式加速＋反應擴散）：零式加速期間擴散的範圍加倍
    const lag = this.lg('rsLag') && (g.lgZeros || []).some((z) => z.owner === this && z.t > 0);
    const R = LG.RXS_R * (lag ? LG.RS_LAG_K : 1);
    if (lag) this.rsFx('rsLag', c);
    for (const e of g.hostilesOfEnt(this)) {
      if (e === tgt || e.dead || e.isProp || !e.pos || e.pos.distanceTo(tgt.pos) > R) continue;
      g.fx.bolt(c, e.center(), parseInt(r.color.slice(1), 16), 0.25);
      e.rxFire(r, this, true);
      if (this.lg('lgLink')) this.lgLinkAdd(e);
    }
  },
  // 量子鏈結：被反應打中的敵人鏈結 6 秒（Boss 本體與部位一起）
  lgLinkAdd(e) {
    const g = this.game;
    let list = [e];
    const bossId = e.isBoss ? e.id : e.opts && e.opts.parent !== undefined ? e.opts.parent : null;
    if (bossId !== null)
      list = g.enemies.filter((x) => !x.dead && (x.id === bossId || (x.opts && x.opts.parent === bossId)));
    for (const x of list) {
      x.lgLinkOwner = this;
      x.lgLinkUntil = x.t + LG.LINK_T;
    }
  },
  // 量子鏈結：鏈結中的敵人受到的傷害 30% 分給其他鏈結中的敵人（takeDamage，扣 AP 之後）
  lgLinkShare(src, real) {
    const g = this.game;
    const others = g.enemies.filter(
      (e) => e !== src && !e.dead && e.lgLinkOwner === this && e.lgLinkUntil > e.t,
    );
    if (!others.length) return;
    const c = src.center();
    const show = !(src.lgLinkFxT > src.t);
    if (show) src.lgLinkFxT = src.t + 0.25;
    for (const e of others) {
      if (show) g.fx.bolt(c, e.center(), 0xb890ff, 0.18);
      e.lgLinkNo = true;
      e.iFrames = 0;
      try {
        e.takeDamage(real * LG.LINK_K, 0, this, e.center(), null, null, null, 'none');
      } finally {
        e.lgLinkNo = false;
      }
    }
  },
  // 開火（fire，擊發之前）：浮游砲跟著能量武器開火
  lgFired(d, tgt) {
    if (!this.lg('lgBits') || !tgt || tgt.dead || !tgt.center || weaponAttr(d) !== 'en') return;
    if (!this.lgBits || this.lgBitsDown > 0 || this.lgBitsCd > 0) return;
    const g = this.game;
    this.lgBitsCd = LG.BITS_CD;
    const dmg = ((d.dmg || 0) * (d.pellets || 1) || (d.chargeDmg || 0) * 0.5) * this.dmgMul * LG.BITS_K;
    if (!(dmg > 0)) return;
    const tc = tgt.center();
    for (const b of this.lgBits) {
      const p = b.position.clone();
      g.fx.beam(p, tc.clone(), 0xb8a0ff, 0.08, this.team);
      tgt.iFrames = 0;
      tgt.takeDamage(dmg, (d.impact || 0) * LG.BITS_K, this, tc, null, null, null, 'en');
      if (tgt.dead) break;
    }
  },
  // 共鳴「改裝砲台」（戰場拾荒＋浮游砲）：撿來的重武器開火時浮游砲也跟著射（devices-guns.js 的 hwTick）
  rsRigFire(tgt, dmg, imp) {
    if (!this.lg('rsRig') || !tgt || tgt.dead || !tgt.center || !this.lgBits || this.lgBitsDown > 0) return;
    const g = this.game;
    const tc = tgt.center();
    for (const b of this.lgBits) {
      g.fx.beam(b.position.clone(), tc.clone(), 0xffd060, 0.08, this.team);
      tgt.iFrames = 0;
      tgt.takeDamage(dmg * LG.BITS_K, imp * LG.BITS_K, this, tc, null, null, null, 'en');
      if (tgt.dead) break;
    }
    this.rsFx('rsRig');
  },
  // 浮游砲的模型與位置（繞著機體轉；被 EMP 打中掉下來 10 秒）
  lgBitsTick(dt) {
    const g = this.game;
    if (!this.lgBits) {
      this.lgBits = [0, 1].map(() => {
        const m = new THREE.Mesh(
          g.fx.sharedGeo('lgBit', () => new THREE.OctahedronGeometry(0.45 * DS)),
          new THREE.MeshBasicMaterial({ color: 0xc8b0ff }),
        );
        g.scene.add(m);
        return m;
      });
      this.lgBitsA = 0;
    }
    if (this.lgBitsCd > 0) this.lgBitsCd -= dt;
    const emp = this.empLockT > 0 || this.rxJamT > 0;
    if (emp && !(this.lgBitsDown > 0)) {
      this.lgBitsDown = LG.BITS_DOWN;
      this.lgMsg('浮游砲被 EMP 打下來了（10 秒）', 0x8a97a6, 1.4);
    }
    if (this.lgBitsDown > 0) this.lgBitsDown -= dt;
    this.lgBitsA += dt * 1.6;
    const c = this.center();
    this.lgBits.forEach((m, i) => {
      const a = this.lgBitsA + i * Math.PI;
      m.visible = !(this.lgBitsDown > 0) && !this.dead;
      m.position.set(
        c.x + Math.sin(a) * 3 * DS,
        c.y + 1.4 * DS + Math.sin(a * 2) * 0.3 * DS,
        c.z + Math.cos(a) * 3 * DS,
      );
      m.rotation.y = a * 2;
    });
  },
  // 傳說模組的提示：自己的機體直接顯示；房主替客機的機體送 msg（只給那個人，mp-client.js 的 msg 看 to）
  lgMsg(txt, col, dur) {
    const g = this.game;
    if (this.isPlayer) return g.flashMsg(txt, col, dur);
    if (
      g.net &&
      g.net.role === 'host' &&
      this.team === 'player' &&
      this.slot !== undefined &&
      !this.aiControlled
    )
      g.netEv({ t: 'msg', txt, c: col, d: dur, to: this.slot });
  },
  // 共鳴的組合技觸發：金色的名稱（同一個 1 秒內不重複）＋光環
  rsFx(k, pos) {
    const R = RESONANCE[k];
    if (!R) return;
    this.rsFxT = this.rsFxT || {};
    if (this.rsFxT[k] > this.t) return;
    this.rsFxT[k] = this.t + 1;
    this.game.fx.ring(pos || this.center(), 5, 0xffd060);
    this.lgMsg(`共鳴「${R.name}」`, 0xffd060, 1.4);
  },
  lgBitsClear() {
    if (!this.lgBits) return;
    for (const m of this.lgBits) this.game.scene.remove(m);
    this.lgBits = null;
  },
  // EN 用完（useEn）：過載脈衝
  lgEnCheck() {
    if (!this.lg('lgOverload') || this.en > this.enMax * 0.02 || this.lgOverCd > 0) return;
    this.lgOverCd = LG.OVER_CD;
    this.lgOverPulse(1);
  },
  // 過載脈衝本體（k＝威力倍率；共鳴「緊急充能」「蹬牆脈衝」也用，不看冷卻）
  lgOverPulse(k) {
    const g = this.game;
    if (g.isClient) return;
    let top = 0;
    for (const w of Object.values(this.weapons || {})) {
      const d = w && w.def;
      if (d && weaponAttr(d) === 'en') top = Math.max(top, (d.dmg || 0) * (d.pellets || 1), d.chargeDmg || 0);
    }
    const dmg = (top > 0 ? top : this.lgTopShot() * 0.5) * this.dmgMul * k;
    const c = this.center();
    g.fx.shockwave(c, LG.OVER_R / DS, 0x7fc8ff, 0.45);
    this.lgMsg('過載脈衝', 0x7fc8ff, 1);
    for (const e of g.hostilesOfEnt(this)) {
      if (e.dead || e.isProp || !e.pos || e.pos.distanceTo(this.pos) > LG.OVER_R) continue;
      e.rxJamT = Math.max(e.rxJamT || 0, RX.JAM_T * (e.isBoss ? RX.BOSS : 1));
      e.iFrames = 0;
      e.takeDamage(dmg, 300, this, e.center(), null, null, null, 'en');
    }
  },
  // 撿到彈藥箱（map-extras.js 的 collectPickup）：補給回收
  lgPickup(kind) {
    if (kind !== 'ammo' || !this.lg('lgSalvo')) return;
    for (const w of Object.values(this.weapons || {}))
      if (w && w.def && usesAmmo(w.def) && !w.dropped) {
        const need = Math.min(w.def.mag - w.mag, w.ammo);
        if (need > 0) {
          w.mag += need;
          w.ammo -= need;
        }
        w.reloadT = 0;
      }
    this.lgSalvoT = LG.SALVO_T;
    if (this.isPlayer)
      this.game.flashMsg(
        `補給回收：彈匣裝滿、實彈傷害 +${Math.round(12 * this.pmv('lgSalvo'))}%`,
        0xffc040,
        1.6,
      );
  },
  // 使用地圖裝置（devices.js、devices-guns.js）：能源導管
  lgDevUse() {
    if (!this.lg('lgConduit')) return;
    const T = 4 * this.pmv('lgConduit');
    if (!(this.lgConduitT > 0)) this.lgMsg(`能源導管：EN 全滿、${Math.round(T)} 秒不耗 EN`, 0x7fc8ff, 1.6);
    this.lgConduitT = T;
    this.en = this.enMax;
  },
  // 用修復套件（mission.js、mp-host.js）：停滯力場
  lgKit() {
    const g = this.game;
    // 極致技能「戰地醫護」：40 m 內的隊友與僚機回復 30%，自己 3 秒受傷 −50%
    if (this.pmv('uMedic') > 0) {
      this.uMedicT = U.MEDIC_T;
      for (const a of [...(g.players || []), ...(g.allies || [])]) {
        if (!a || a === this || a.dead || a.team !== this.team || a.pos.distanceTo(this.pos) > U.MEDIC_R)
          continue;
        a.hp = Math.min(a.maxHp, a.hp + a.maxHp * 0.3);
        g.fx.ring(a.center(), 4, 0x7ee081);
      }
    }
    if (!this.lg('lgStasis')) return;
    this.lgFieldOpen();
    this.lgMsg('停滯力場：敵人的子彈變慢', 0x9fe8d0, 1.4);
  },
  // 停滯力場：在原地展開（修復套件；共鳴「時間牢籠」的零式加速）
  lgFieldOpen() {
    const g = this.game;
    const f = { owner: this, pos: this.center(), r: LG.FIELD_R, t: LG.FIELD_T, ringT: 0 };
    (g.lgFields = g.lgFields || []).push(f);
    if (g.net && g.net.role === 'host')
      g.netEv({ t: 'lgf', i: this.id, p: f.pos.toArray().map((v) => +v.toFixed(2)), r: f.r, d: f.t });
    // 共鳴「定點砲擊」（停滯力場＋火力支援）：火力支援立刻 +5 層
    if (this.lg('rsSiege')) {
      this.lgBarAdd(LG.RS_SIEGE_N);
      this.rsFx('rsSiege');
    }
    return f;
  },
  // 定點砲擊：力場裡的敵人（離力場中心最近的；沒有＝null）
  rsSiegeTarget() {
    let best = null,
      bd = 1e9;
    for (const f of this.game.lgFields || []) {
      if (f.owner !== this || !(f.t > 0)) continue;
      for (const e of this.game.hostilesOfEnt(this)) {
        if (e.dead || e.isProp || !e.pos) continue;
        const d = e.pos.distanceTo(f.pos);
        if (d < f.r && d < bd) {
          bd = d;
          best = e;
        }
      }
    }
    return best;
  },
  // 打開補給箱（outposts.js）：補給專家
  lgCacheOpen() {
    if (!this.lg('lgCache')) return;
    this.hp = Math.min(this.maxHp, this.hp + this.maxHp * 0.12 * this.pmv('lgCache'));
    this.kits = Math.min((this.kitsMax || 3) + 1, (this.kits || 0) + 1);
    this.game.fx.ring(this.center(), 5, 0x7ee081);
  },
  // 增援抵達（waves.js）：增援壁壘
  lgWaveShield() {
    if (!this.lg('lgBulwark')) return;
    const k = 0.08 * this.pmv('lgBulwark');
    this.lgShield = Math.max(this.lgShield || 0, this.maxHp * k);
    this.lgShieldT = undefined;
    this.game.fx.ring(this.center(), 5, 0xe0d070);
    this.lgMsg(`增援壁壘：護盾 AP ${Math.round(k * 100)}%`, 0xe0d070, 1.4);
  },
  // 近迫防禦：擊落一發飛向自己的投射物
  lgCiwsTick(from) {
    const g = this.game;
    const c = this.center();
    let best = null,
      bd = LG.CIWS_R;
    for (const p of g.projectiles) {
      if (p.dead || p.visual || !g.lgHostileShot(p, this)) continue;
      const big = p.owner && p.owner.isBoss && ((p.scale || 1) > 1.5 || p.splash > 8 * DS);
      if (big || !(p.kind === 'missile' || p.kind === 'grenade' || p.kind === 'shell' || p.shootable))
        continue;
      const d = p.pos.distanceTo(c);
      if (d < LG.CIWS_MIN || d > bd) continue;
      // 飛向自己：導彈追著自己，或速度朝向自己
      const to = c.clone().sub(p.pos).normalize();
      if (p.target !== this && p.vel.clone().normalize().dot(to) < 0.6) continue;
      best = p;
      bd = d;
    }
    if (!best) return false;
    g.fx.bolt(from || c, best.pos.clone(), from ? 0xffd060 : 0xffe080, 0.15);
    g.fx.explosion(best.pos.clone(), 1.2, 0xffc060);
    best.dead = true;
    g.scene.remove(best.mesh);
    if (best.netId) g.netEv({ t: 'pend', i: best.netId });
    return true;
  },
  // 緊急空投：彈藥全滿、修復套件 +1、護盾
  lgDropNow() {
    const g = this.game;
    this.lgDropUsed = true;
    for (const w of Object.values(this.weapons || {}))
      if (w && w.def && usesAmmo(w.def) && !w.dropped) {
        w.ammo = w.def.ammo;
        w.mag = w.def.mag;
        w.reloadT = 0;
      }
    this.kits = Math.min((this.kitsMax || 3) + 1, (this.kits || 0) + 1);
    this.lgShield = Math.max(this.lgShield || 0, this.maxHp * LG.DROP_SH);
    this.lgShieldT = LG.DROP_T;
    const c = this.center();
    g.fx.pillarStrike(c.clone().setY(this.pos.y), 3 * DS, 0x7ee081);
    g.fx.ring(c, 6, 0x7ee081);
    this.lgMsg('緊急空投：彈藥全滿、修復套件 +1、護盾', 0x7ee081, 1.8);
    if (this.isPlayer) g.renderWeaponHud(true);
    // 共鳴「緊急充能」（緊急空投＋過載脈衝）：EN 全滿＋過載脈衝
    if (this.lg('rsSurge')) {
      this.en = this.enMax;
      this.lgOverPulse(1);
      this.rsFx('rsSurge');
    }
  },
  // 每格（move）：計時、緩衝裝甲的扣血、近迫防禦、緊急空投、停滯力場
  lgTick(dt) {
    if (!this.pm) return;
    const g = this.game;
    if (this.lgSalvoT > 0) this.lgSalvoT -= dt;
    // 極致技能的計時、電弧推進（QB 中每 0.08 秒）
    if (this.uResoT > 0) this.uResoT -= dt;
    if (this.uChaseT > 0) this.uChaseT -= dt;
    if (this.uMedicT > 0) this.uMedicT -= dt;
    if (this.qbT > 0 && this.pmv('uArcQB') > 0) {
      this.uArcT = (this.uArcT || 0) - dt;
      if (this.uArcT <= 0) {
        this.uArcT = 0.08;
        for (const e of g.hostilesOfEnt(this)) {
          if (e.dead || e.isProp || !e.pos || e.pos.distanceTo(this.pos) > U.ARCQB_R) continue;
          g.fx.bolt(this.center(), e.center(), 0x9fe0ff, 0.2);
          e.takeDamage(160 * this.dmgMul, 300, this, e.center(), null, null, null, 'en');
        }
      }
    }
    // 客機（多人）：傳說模組的判定都在房主，這裡只畫浮游砲
    if (g.isClient) {
      if (this.lg('lgBits')) this.lgBitsTick(dt);
      return;
    }
    if (this.lgConduitT > 0) this.lgConduitT -= dt;
    if (this.lgShieldT > 0) this.lgShieldT -= dt;
    // 緩衝裝甲：每筆在 4 秒內平均扣完，這部分不會讓 AP 掉到 1 以下
    if (this.lgDebt && this.lgDebt.length && !this.dead) {
      let pay = 0;
      for (const o of this.lgDebt) {
        const x = Math.min(o.v, (o.v / Math.max(dt, o.t)) * dt);
        o.v -= x;
        o.t -= dt;
        pay += x;
      }
      this.lgDebt = this.lgDebt.filter((o) => o.v > 0.01 && o.t > -0.5);
      if (pay > 0) this.hp = Math.max(Math.min(this.hp, 1), this.hp - pay);
    }
    if (this.lg('lgCiws')) {
      this.lgCiwsCd = (this.lgCiwsCd || 0) - dt;
      if (this.lgCiwsCd <= 0 && this.lgCiwsTick()) this.lgCiwsCd = LG.CIWS_CD;
    }
    // 共鳴「浮游攔截」（浮游砲＋近迫防禦）：兩座浮游砲各自擊落（各自冷卻）
    if (this.lg('rsBitGuard') && this.lgBits && !(this.lgBitsDown > 0)) {
      const cd = (this.rsBitCd = this.rsBitCd || [0, 0]);
      this.lgBits.forEach((b, i) => {
        cd[i] -= dt;
        if (cd[i] <= 0 && this.lgCiwsTick(b.position.clone())) {
          cd[i] = LG.CIWS_CD;
          this.rsFx('rsBitGuard', b.position.clone());
        }
      });
    }
    // 計時：繞背、零式加速、殘影誘餌、過載脈衝；浮游砲
    if (this.lgOverCd > 0) this.lgOverCd -= dt;
    if (this.lg('lgBits')) this.lgBitsTick(dt);
    if (this.lgFlankCd > 0) this.lgFlankCd -= dt;
    if (this.lgZeroCd > 0) this.lgZeroCd -= dt;
    if (this.lgDecoyCd > 0) this.lgDecoyCd -= dt;
    if (g.lgZeros) {
      for (const z of g.lgZeros) if (z.owner === this) z.t -= dt;
      g.lgZeros = g.lgZeros.filter((z) => z.t > 0 && !z.owner.dead);
      if (!g.lgZeros.length) g.lgZeros = null;
    }
    if (this.lgDecoy) {
      const D = this.lgDecoy;
      D.t -= dt;
      D.ringT -= dt;
      if (D.ringT <= 0 && D.t > 0) {
        D.ringT = 0.5;
        g.fx.ring(D.pos, 3, 0x9fe8ff);
      }
      if (D.t <= 0) {
        this.lgDecoy = null;
        this.rsDecoyEnd(D);
      }
    }
    // 火力支援：滿層時對鎖定目標砲擊（沒有目標時留著）
    if (this.lgBar >= LG.BAR_N) {
      const inF = this.lg('rsSiege') ? this.rsSiegeTarget() : null; // 共鳴「定點砲擊」
      const t = inF || this.lock;
      if (t && !t.dead && !t.isProp) this.lgBarrageFire(t);
    }
    if (
      this.lg('lgDrop') &&
      !this.lgDropUsed &&
      !this.dead &&
      this.hp > 0 &&
      this.hp < this.maxHp * LG.DROP_HP
    )
      this.lgDropNow();
    if (g.lgFields) {
      for (const f of g.lgFields) {
        if (f.owner !== this) continue;
        f.t -= dt;
        f.ringT -= dt;
        if (f.ringT <= 0 && f.t > 0) {
          f.ringT = 0.5;
          g.fx.ring(f.pos, f.r, 0x9fe8d0);
        }
      }
      g.lgFields = g.lgFields.filter((f) => f.t > 0 && !f.owner.dead);
      if (!g.lgFields.length) g.lgFields = null;
    }
  },
});
