// Game 的 mixin：Boss 改版的共用部分（docs/boss-design.md、data/boss-tier.js；Boss 自己的判定在 entities/mech-boss-tier.js）。
// K 的雜兵小隊與破甲充能、O 的擊破評價與獎勵、第一次遇到機制的說明、HUD（打斷量表、破綻、破甲充能、風格加成）。
// 判定只在房主／單機；客機用快照的 bt（Boss）、bk（自己的破甲充能）與 bossDown 事件的評價顯示。
import { Game } from './game.js';
import { SFX } from '../audio/audio.js';
import { DS } from '../core/scale.js';
import { clamp, rnd } from '../core/math.js';
import { syRank } from '../data/style-meter.js';
import { escHtml } from '../core/html.js';
import { HABITS, HABIT_NAMES, bossKitOf } from '../data/boss-kit.js';
import {
  J_COAM,
  J_COAM_MAX,
  K_SQUAD_MAX,
  K_SQUAD_T,
  L_BONUS,
  O_COAM,
  O_PAR,
  aNeedK,
  aStagT,
  campaignTier,
  freeTier,
  kSquad,
  oRank,
  tierRow,
  KILL_HEAL_CD,
  K_GUARD_K,
  K_GUARD_R,
} from '../data/boss-tier.js';

const BODY_HUD_MS = 2500; // 剛打中的區域的耐久條顯示多久

// J：算進部位數、打壞時掉補給與結算加成的部位種類（浮游砲、分身、三機合體的分離機體不算）
const J_KINDS = new Set([
  'bpart',
  'cannon',
  'engine',
  'pylon',
  'joint',
  'fturret',
  'car_aa',
  'car_ms',
  'car_lz',
  'car_mine',
]);
// 還沒有專屬內容（BOSS_KIT 的 parts）的 Boss：共用的部位（off＝Boss 身高的倍數，+Z 往前），各停用一個型態的大招
const GENERIC_PARTS = [
  { id: 'g1', name: '左肩武裝', model: 'missiles', off: [-0.42, 0.85, 0.1], stops: ['p1'] },
  { id: 'g2', name: '右肩武裝', model: 'cannon', off: [0.42, 0.85, 0.1], stops: ['p2'] },
  { id: 'g3', name: '背部推進器', model: 'vent', off: [0, 0.7, -0.45], stops: ['p3'] },
];
const SWAP = { p1: 'p2', p2: 'p3', p3: 'p1' };
const CARS_J = new Set(['car_aa', 'car_ms', 'car_lz', 'car_mine']); // J：刁鑽度 7～8 重建的部位換成另一種招式
// 冒煙測試（網址帶 ?test）：刁鑽度的換算
if (typeof window !== 'undefined' && /[?&]test/.test(location.search))
  window.__bossTier = { campaignTier, freeTier, oRank, aNeedK, aStagT };

Object.assign(Game.prototype, {
  // 目前這場 Boss 戰的刁鑽度（還有活著的 Boss 且有刁鑽度時；否則 0）
  tierFightTier() {
    if (this.range || this.lab || this.pvp || this.cine) return 0;
    const b = (this.bosses || []).find((x) => !x.dead && x.opts && x.opts.tier);
    return b ? b.opts.tier : 0;
  },
  // 第一次遇到某個機制：跳一次說明（記在存檔，多人時只有房主自己的存檔）
  // 第 8 節：結構損傷與大招的比例依玩家戰力（bossPower，spawnBossDef 記下）：戰力 0＝×0.6、1＝×1.3
  bossPowK() {
    return Math.max(0.6, Math.min(1.3, 0.6 + 0.7 * (this.bossPw || 0)));
  },
  tierIntro(key, txt) {
    // 地圖預覽器：只記在這次預覽裡（不寫存檔）
    if (this.mapv) {
      const m = this.mapv.intro || (this.mapv.intro = {});
      if (!m[key]) this.flashAlert(txt);
      m[key] = 1;
      return;
    }
    const S = this.save;
    if (!S) return;
    const seen = S.tierSeen || (S.tierSeen = {});
    if (seen[key]) return;
    seen[key] = 1;
    this.writeSave();
    this.flashAlert(txt);
  },
  // 掉一個彈藥箱（打斷大招）
  tierDropAmmo(b) {
    if (!this.world || (this.net && this.net.role === 'client')) return;
    const [x, z] = this.world.nearSolid ? this.world.nearSolid(b.pos.x, b.pos.z) : [b.pos.x, b.pos.z];
    const off = 6 * DS;
    const a = Math.random() * Math.PI * 2;
    const px = x + Math.cos(a) * off,
      pz = z + Math.sin(a) * off;
    this.spawnPickup('ammo', new THREE.Vector3(px, this.world.groundAt(px, pz, b.pos.y + 1) + 0.6, pz));
  },
  // 大招「投放空降兵」：Boss 附近空降 n 台雜兵
  tierDrop(b, n) {
    b.bossSnd('drop', 1); // HELIOS 的投放空降兵（自製音效）
    this.waveAt = { pos: b.pos.clone(), drop: true };
    const list = [];
    for (let i = 0; i < n; i++) list.push(i ? 'mt' : 'mt_shot');
    this.spawnLater(list, null, 1); // 一格一台（waves.js）
    this.waveAt = null;
  },
  // bossPhaseTick 每格（房主／單機）：雜兵小隊、破甲充能的減少
  bossTierTick(dt) {
    const t = this.tierFightTier();
    if (!t) return;
    this.tierShellTick(dt);
    for (const p of this.players || []) if (p && !p.dead && p.bkTick) p.bkTick(dt, t);
    this.tierFieldTick(dt); // 部位重建、跟著 Boss 的區域、作戰區域縮小
    this.kSquadT = (this.kSquadT === undefined ? K_SQUAD_T : this.kSquadT) - dt;
    if (this.kSquadT > 0) return;
    this.kSquadT = K_SQUAD_T;
    const grunts = this.enemies.filter(
      (e) => !e.dead && !e.isBoss && e.ai !== 'part' && e.ai !== 'holo' && !e.guardOf,
    ).length;
    if (grunts >= K_SQUAD_MAX) return;
    const tgt = this.playersAlive()[0];
    if (!tgt || !this.waveEdgePoint) return;
    const T = tierRow(t);
    this.waveAt = { pos: this.waveEdgePoint(tgt.pos), drop: false };
    // 一台一台（不照編隊數量），一格一台（waves.js）；刁鑽度 7～8：會閃避與躲掩體（技巧較高、會找射線）
    this.spawnLater(kSquad(t), null, 1, (e) => {
      if (T.kSmart) e.aiSkill = Math.max(e.aiSkill || 1, 1.25);
    });
    this.waveAt = null;
    this.flashAlert('敵方小隊進入戰區 — 擊破累積破甲充能');
  },
  // 第 8 節：裝甲殼的時限、起身衝擊波（刁鑽度 5 起：失衡結束時往外的地面衝擊波）
  tierShellTick(dt) {
    for (const b of this.bosses || []) {
      if (b.dead || !b.tierOn()) continue;
      const s = b.bt;
      if (s && s.shell && (s.shell.t -= dt) <= 0) b.tierShellBreak('time');
      const stag = b.staggerT > 0;
      if (b.wasStag && !stag && tierRow(b.bossTier()).wake && !b.flying && b.ai !== 'part') {
        const gy = this.world.groundAt(b.pos.x, b.pos.z, b.pos.y + 1);
        this.shockStart(b, {
          at: new THREE.Vector3(b.pos.x, gy, b.pos.z),
          R: 18 * (b.scale || 1),
          sp: 18,
          dl: 0.7,
          dmg: 300 * b.dmgMul,
          im: 900 * b.dmgMul,
        });
      }
      b.wasStag = stag;
    }
  },
  // 第 8 節方案 6：Boss 戰中擊破回復（回收迴路、擊殺回復、詞條的回收）同一台機體 KILL_HEAL_CD 秒只算一次。
  // 同一格的多個擊破回復共用一次判定（同一次擊破的不同來源都算）
  killHealOk(p) {
    if (!p || !this.tierFightTier()) return true;
    if (p.khAt === p.t) return p.khOk;
    p.khOk = !(p.t - (p.khT === undefined ? -99 : p.khT) < KILL_HEAL_CD);
    if (p.khOk) p.khT = p.t;
    p.khAt = p.t;
    return p.khOk;
  },
  // 刁鑽度 7～8：Boss 附近的雜兵受到的傷害減半（takeDamage）
  bossGuardK(e) {
    const t = this.tierFightTier();
    if (!t || !tierRow(t).kGuard || e.isBoss || e.ai === 'part' || e.ai === 'holo') return 1;
    const R = K_GUARD_R * DS;
    if (!this.bosses.some((b) => !b.dead && b.pos.distanceTo(e.pos) < R * (b.scale || 1))) return 1;
    if (!e.kgFx || e.t - e.kgFx > 1.5) {
      e.kgFx = e.t;
      this.fx.ring(e.center(), 2.5, 0xff9040);
      this.tierIntro('guard', 'Boss 掩護 — Boss 附近的雜兵受到的傷害減半，把它們引開再打');
    }
    return K_GUARD_K;
  },
  // 擊破敵人（onEnemyKilled，房主／單機）：Boss 戰中擊破雜兵累積破甲充能
  tierOnKill(e, from) {
    if (!from || !from.pilotEnt || !from.pilotEnt() || e.isBoss || e.ai === 'part' || e.ai === 'holo') return;
    if (!this.tierFightTier()) return;
    from.bkAdd();
  },
  // 最後一個 Boss 擊破（die）：依時間給 S／A／B
  tierBossRank(b) {
    const t = b.opts && b.opts.tier;
    if (!t || this.range || this.lab) return null;
    const sec = this.bossFightT || 0;
    const par = (this.bossDef && this.bossDef.par) || O_PAR;
    const r = oRank(t, sec, par);
    this.bossRank = { r, sec, t };
    if (this.camp && r === 'S') this.camp.bossS = true; // 主線：結算時多一個戰術模組三選一
    return this.bossRank;
  },
  // Boss 擊破獎金的倍率（最後一個 Boss）
  tierBountyK(e) {
    if (!e.isBoss || !this.bossRank || !(this.bosses || []).every((b) => b.dead)) return 1;
    return O_COAM[this.bossRank.r] || 1;
  },
  // 評價 S 的戰術模組三選一：出擊的委託方（沒有時隨機）
  tierPickFaction(so) {
    const ks = ['castron', 'aetheric', 'veerwell', 'sancta'];
    const f = so && so.faction;
    return ks.includes(f) ? f : ks[Math.floor(Math.random() * ks.length)];
  },
  tierRankTxt(rk) {
    if (!rk) return '';
    const m = Math.floor(rk.sec / 60),
      s = Math.floor(rk.sec % 60);
    return `評價 ${rk.r}（${m}:${String(s).padStart(2, '0')}）`;
  },
  // 這隻 Boss 的專屬內容（data/boss-kit.js；第 3～5 期逐隻補上）
  bossKit(key) {
    return bossKitOf(key);
  },
  // ---------- J 部位破壞 ----------
  // spawnBossDef 之後：每隻 Boss 補到刁鑽度要的部位數（原本就有的部位算在裡面）
  tierSetupParts(b) {
    if (!b || !b.isBoss || !b.tierOn()) return;
    const T = tierRow(b.bossTier());
    const kit = b.tierKit();
    // 原本就有的部位算在部位數裡：同一種（四座砲台、六條腳…）算一個；浮游砲在戰鬥中才放出，整群算一個
    const kinds = new Set(
      b
        .partsOf()
        .filter((p) => J_KINDS.has(p.opts.partKind))
        .map((p) => (CARS_J.has(p.opts.partKind) ? 'car' : p.opts.partKind)),
    );
    const have = kinds.size + (b.opts.bossKind === 'funnel' ? 1 : 0);
    const mine = (kit.parts || GENERIC_PARTS).filter((sp) => !sp.on || String(b.name).startsWith(sp.on)); // 雙 AC：各自的部位
    // allParts：機獸的外掛武器不管刁鑽度一律都是部位（使用者定案：兩把外掛武器可以打壞）
    const list = kit.allParts ? mine : mine.slice(0, Math.max(0, T.jParts - have));
    list.forEach((sp, i) => {
      const s = { ...sp };
      // 刁鑽度 3 起：其中 1 個在背後或底下；5 起：最後一個只在出招時露出
      const last = i === list.length - 1;
      if (T.jParts >= 3 && last && s.back === undefined) s.back = true;
      if (T.jRebuild && last && !s.noExpose) s.expose = true; // noExpose：機獸的外掛武器一直看得到、打得到
      this.tierSpawnPart(b, s);
    });
  },
  tierSpawnPart(b, sp, rebuild) {
    const T = tierRow(b.bossTier());
    const off = sp.off ? sp.off.slice() : [0, 0.7, 0];
    if (sp.back && off[2] >= 0) off[2] = -Math.max(0.4, Math.abs(off[2]) || 0.45);
    const e = this.spawnPart(b, 'bpart', {
      name: sp.name,
      vehKey: 'bp_' + (sp.model || 'sensor'), // 各部位自己的造型（render/boss-models.js 的 BP）
      scale: sp.size || 1,
      off,
      hpAbs: b.maxHp * T.jHp,
      at: b.center(),
    });
    e.tierSpec = { ...sp, off };
    e.tierExpose = !!sp.expose;
    if (rebuild) b.tierPartLost(sp, false); // 重建：恢復它負責的招式與機能
    return e;
  },
  // 部位被擊破（onEnemyKilled，房主／單機）：停用招式、掉補給、結算加成、重建
  tierPartDown(e) {
    if (e.ai !== 'part' || !J_KINDS.has(e.opts.partKind)) return;
    const b = e.parentEnt && e.parentEnt();
    if (!b || !b.isBoss || b.dead || !b.tierOn()) return;
    const T = tierRow(b.bossTier());
    this.tierPartsBroken = (this.tierPartsBroken || 0) + 1;
    const sp = e.tierSpec;
    if (sp) b.tierPartLost(sp, true);
    b.tierShellBreak('part'); // 第 8 節：部位破壞打開裝甲殼
    const kit = b.tierKit();
    const knelt = !!b.aiState.knelt;
    if (sp && kit.onLost) kit.onLost(this, b, sp); // 這隻自己的（TETRARCH 兩隻前腳都壞了跪下…）
    if (!knelt && b.aiState.knelt) {
      b.sndStag = true; // 跪下的失衡不另外響失衡的提示訊號
      b.bossSnd('kneel', 1.1); // 自製音效
    }
    const c = e.center();
    this.popDamage(c.clone().setY(c.y + 2 * DS), '部位破壞', false, true, false, 0, e.id);
    this.flashMsg(
      `部位破壞：${e.name}${sp && sp.stops && sp.stops.length ? ' — 招式停用' : ''}`,
      0xffe070,
      1.8,
    );
    // 機獸的出擊：第一個外掛武器被打壞時的通訊（docs/beast-script.md；REGENT 亂入時不播）
    const ss = this.camp && this.camp.ss;
    if (ss && !ss.beastPart && b.ai === 'beast' && !b.raidLion) {
      ss.beastPart = 1;
      this.campComm('beastPart', this.campCtx());
    }
    const [x, z] = this.world.nearSolid ? this.world.nearSolid(c.x, c.z) : [c.x, c.z];
    this.spawnPickup('bossPart', new THREE.Vector3(x, this.world.groundAt(x, z, c.y) + 0.6, z));
    this.tierIntro('part', '部位破壞 — 打壞 Boss 的部位會停用它負責的招式並掉落補給，結算時每個部位 SP +8%');
    // 重建（刁鑽度 5 起）；7～8 重建的部位換成另一種招式
    if (sp && T.jRebuild) {
      const nsp = { ...sp };
      if (T.jSwap && nsp.stops) nsp.stops = nsp.stops.map((id) => SWAP[id] || id);
      (this.tierReb || (this.tierReb = [])).push({ b, sp: nsp, t: T.jRebuild });
    }
  },
  // 結算時的部位加成（COAM 倍率）
  tierPartsK() {
    return 1 + Math.min(J_COAM_MAX, J_COAM * (this.tierPartsBroken || 0));
  },
  // ---------- E 型態改變場地 ----------
  // 換型態（bossPhaseShift）：依刁鑽度與 BOSS_KIT 的 field
  tierFieldShift(b, ph) {
    if (!b.tierOn()) return;
    const T = tierRow(b.bossTier());
    if (!T.eWhen.includes(ph)) return;
    const kit = b.tierKit();
    const f = kit.field && kit.field[ph];
    if (typeof f === 'function') {
      f(this, b, T);
      return;
    }
    const tier = b.bossTier();
    const good = tier <= 2 || (tier <= 4 && ph === 2);
    if (good) this.tierFieldGood(b);
    else this.tierFieldBad(b, ph, T);
    if (T.eZone < 1 && ph === 2) this.tierShrinkZone(T.eZone);
  },
  // 場地的小工具（舊的名稱，改用 boss-field.js 的新效果）：掩體、熔岩裂地、煙霧
  tierWalls(b, n, o = {}) {
    this.bfCover(b, o.kind || 'slab', n, o);
  },
  tierPools(b, n, at, R = 6) {
    this.bfAround(b, 'magma', at, n, R, 25);
  },
  tierSmoke(b, R, follow) {
    this.bfHaze(b, 0x8a8e96, R, follow);
  },
  // 有利：多出掩體（彈坑土堤）與彈藥箱
  tierFieldGood(b) {
    const pl = this.playersAlive()[0];
    if (!pl) return;
    this.bfCover(b, 'berm', 3, { h: 3, w: 8, d: 3 });
    const K = this.fx.k;
    const dir = b.pos.clone().sub(pl.pos).setY(0);
    const yaw = dir.lengthSq() > 0.01 ? Math.atan2(dir.x, dir.z) : 0;
    const side = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
    for (const k of [-1, 1]) {
      const p = pl.pos.clone().addScaledVector(side, k * 9 * K);
      this.spawnPickup('ammo', new THREE.Vector3(p.x, this.world.groundAt(p.x, p.z, p.y + 1) + 0.6, p.z));
    }
    this.flashAlert('戰場改變 — 出現掩體與彈藥箱');
  },
  // 不利：熔岩裂地；第三型態或刁鑽度 7～8 加上煙霧（7～8 跟著 Boss）
  tierFieldBad(b, ph, T) {
    if (!this.playersAlive()[0]) return;
    this.bfAround(b, 'magma', 'player', 3, 6, 25);
    if (ph >= 3 || T.eMove) this.bfHaze(b, 0x8a8e96, 16, T.eMove);
    this.flashAlert(T.eMove ? '戰場改變 — 煙霧跟著 Boss 移動' : '戰場改變 — 熔岩裂地與煙霧');
  },
  // 作戰區域縮小到比例 k：一律以縮小前的作戰區域（w.zoneBase）計算，同一場只縮到最小的那一次
  // （雙 AC 兩台各換一次型態時不會疊成 0.7×0.7）；中心＝at，沒給時＝還活著的 Boss 與玩家的中間
  // （以前是地圖中心：洋上都市這類虛空地圖上，Boss 被夾進區域會掉到海面、又被拉回區域外的平台，卡住打不到）
  tierShrinkZone(k, at) {
    const w = this.world;
    if (!w || !w.zone) return;
    const B = (w.zoneBase = w.zoneBase || w.zone.slice());
    const G = w.zoneGoal || w.zone;
    const hx = ((B[1] - B[0]) / 2) * k,
      hz = ((B[3] - B[2]) / 2) * k;
    if (hx >= (G[1] - G[0]) / 2 - 0.5 && hz >= (G[3] - G[2]) / 2 - 0.5) return; // 已經縮過一樣小（或更小）
    if (!at) {
      const pts = [...(this.bosses || []), ...this.playersAlive()].filter((e) => e && !e.dead);
      if (pts.length)
        at = {
          x: pts.reduce((a, e) => a + e.pos.x, 0) / pts.length,
          z: pts.reduce((a, e) => a + e.pos.z, 0) / pts.length,
        };
      else at = { x: (B[0] + B[1]) / 2, z: (B[2] + B[3]) / 2 };
    }
    // 超出原本的作戰區域的部分夾回去
    const ax = clamp(at.x, B[0] + hx, B[1] - hx),
      az = clamp(at.z, B[2] + hz, B[3] - hz);
    w.zoneGoal = [ax - hx, ax + hx, az - hz, az + hz];
    this.netEv({ t: 'tzone', z: w.zoneGoal.map((v) => +v.toFixed(1)) });
    this.flashAlert('作戰區域縮小');
  },
  // 作戰區域縮小之後，在區域外卡住 2 秒以上的敵人移到區域內最近的實地（房主／單機；bossTierTick 每格）
  tierZoneRescue(dt) {
    const w = this.world;
    if (!w || !w.zoneBase) return;
    const Z = w.zone,
      pl = this.playersAlive()[0];
    for (const e of this.enemies || []) {
      if (e.dead || e.ai === 'part' || e.isObjective || e.noLock) continue;
      const out = !w.inZone(e.pos.x, e.pos.z, -3 * DS);
      e.zoneOutT = out ? (e.zoneOutT || 0) + dt : 0;
      if (e.zoneOutT < 2) continue;
      e.zoneOutT = 0;
      const near = { x: clamp(e.pos.x, Z[0], Z[1]), z: clamp(e.pos.z, Z[2], Z[3]) };
      const p = w.spawnPoint(pl ? pl.pos : near, [], near, 0);
      if (!w.inZone(p.x, p.z) || w.isVoid(p.x, p.z)) continue;
      e.pos.set(
        p.x,
        w.groundAt(p.x, p.z, 999) + (e.flying ? e.pos.y - w.groundAt(e.pos.x, e.pos.z, 999) : 0),
        p.z,
      );
      e.vel.set(0, 0, 0);
      if (e.safePos) e.safePos.copy(e.pos);
      this.fx.ring(e.pos.clone().setY(e.pos.y + 0.1), 4, 0xff9040);
    }
  },
  // bossTierTick 每格：部位重建、跟著 Boss 的區域、作戰區域縮小
  tierFieldTick(dt) {
    for (const b of this.bosses || []) {
      const fz = b.bt && b.bt.fzone;
      if (!fz) continue;
      if (b.dead) {
        this.removeZone(fz);
        b.bt.fzone = 0;
      } else this.moveZone(fz, b.pos.clone());
    }
    if (this.world && this.world.zoneGoal && !this.camp) this.world.tickZone(dt);
    this.tierZoneRescue(dt);
    if (!this.tierReb) return;
    for (const r of this.tierReb) {
      r.t -= dt;
      if (r.t > 0 || r.b.dead) continue;
      r.done = true;
      const e = this.tierSpawnPart(r.b, r.sp, true);
      this.flashMsg(`${r.b.name.split(' ')[0]} 的部位重建：${e.name}`, 0xff9040, 1.8);
    }
    this.tierReb = this.tierReb.filter((r) => !r.done && !r.b.dead);
  },
  // 客機的事件
  tierClientEvent(e) {
    if (e.t !== 'tzone') return false;
    if (this.world) this.world.zone = e.z.slice();
    return true;
  },
  // ---------- HUD ----------
  // Boss 血條下的打斷量表與破綻（DOM）、Boss 頭上的量表（畫布）、自己的破甲充能、風格評價的傷害加成
  // Boss 血條下：身體區域（docs/boss-part-break-design.md）——壞掉的一直留著小圖示，剛打中的還沒壞的區域短暫顯示耐久條
  bossBodyHud() {
    const el = document.getElementById('bossBody');
    if (!el) return;
    const now = performance.now();
    const items = [];
    for (const b of this.bosses || []) {
      if (b.dead || !b.bodyDefs || !b.bodyDefs()) continue;
      const S = b.body;
      if (!S) continue;
      b.bodyDefs().forEach((R, r) => {
        if (S.mask & (1 << r)) items.push({ n: R.name, x: 1 });
        else if (S.hitR === r && now - S.hitAt < BODY_HUD_MS) items.push({ n: R.name, f: b.bodyFrac(r) });
      });
    }
    const key = items.map((i) => i.n + (i.x ? '!' : Math.round(i.f * 40))).join('|');
    if (key === this._bodyHudK) return;
    this._bodyHudK = key;
    el.style.display = items.length ? 'flex' : 'none';
    el.innerHTML = items
      .map((i) =>
        i.x
          ? `<span class="bx" title="已破壞">✕ ${escHtml(i.n)}</span>`
          : `<span class="bh">${escHtml(i.n)}<i><b style="width:${(clamp(i.f, 0, 1) * 100).toFixed(0)}%"></b></i></span>`,
      )
      .join('');
  },
  tierHud(c, p, W, H) {
    const bar = document.getElementById('bossTier');
    const bs = (this.bosses || []).filter((b) => !b.dead);
    let v = null,
      vb = null;
    for (const b of bs) {
      const x = b.tierView && b.tierView();
      if (x && (x.chg >= 0 || x.open > 0 || x.shell > 0)) {
        v = x;
        vb = b;
        if (x.chg >= 0) break;
      }
    }
    if (bar) {
      if (!v) bar.style.display = 'none';
      else {
        bar.style.display = 'block';
        const lab = document.getElementById('bossTierLab'),
          fill = document.getElementById('bossTierFill');
        if (v.chg >= 0) {
          bar.className = 'chg' + (v.guard ? ' guard' : '');
          lab.textContent = `${v.second ? '再次蓄力' : '蓄力中'}：${v.name} — 打斷 ${Math.round(v.gauge * 100)}%`;
          fill.style.width = clamp(v.gauge * 100, 0, 100) + '%';
          document.getElementById('bossTierT').style.width = clamp((1 - v.chg) * 100, 0, 100) + '%';
        } else if (v.shell > 0 && !(v.open > 0)) {
          bar.className = 'shell';
          lab.textContent = `裝甲殼：打壞部位、打斷大招或趁破綻打開 — ${Math.ceil(v.shell)}s`;
          fill.style.width = '100%';
          document.getElementById('bossTierT').style.width = clamp((v.shell / 20) * 100, 0, 100) + '%';
        } else {
          bar.className = 'open';
          lab.textContent = v.fake ? '破綻？' : `破綻！ ${v.open.toFixed(1)}s`;
          fill.style.width = '100%';
          document.getElementById('bossTierT').style.width = '0%';
        }
      }
    }
    // Boss 頭上：蓄力中的量表
    if (vb && v && v.chg >= 0) {
      const s = this.proj(vb.center().setY(vb.center().y + (vb.model.height || 4) * 0.7 + 2 * DS));
      if (s.in) {
        const w = 90;
        c.save();
        c.fillStyle = 'rgba(0,0,0,.6)';
        c.fillRect(s.x - w / 2 - 2, s.y - 64, w + 4, 9);
        c.fillStyle = '#7fd8ff';
        c.fillRect(s.x - w / 2, s.y - 62, w * clamp(v.gauge, 0, 1), 5);
        c.fillStyle = '#ff7030';
        c.fillRect(s.x - w / 2, s.y - 56, w * clamp(1 - v.chg, 0, 1), 2);
        c.font = 'bold 11px Rubik, Noto Sans TC';
        c.textAlign = 'center';
        c.fillStyle = '#ffd0a0';
        c.fillText('打斷！', s.x, s.y - 68);
        c.restore();
      }
    }
    // 應對中的習慣（Boss 血條下）
    const hb = document.getElementById('bossHabit');
    if (hb) {
      let bits = 0;
      for (const b of bs) {
        const x = b.tierView && b.tierView();
        if (x) bits |= x.habits || 0;
      }
      const names = HABITS.filter((h, i) => bits & (1 << i)).map((h) => HABIT_NAMES[h]);
      hb.style.display = names.length ? 'block' : 'none';
      if (names.length) hb.textContent = 'BOSS 正在應對：' + names.join('、');
    }
    // 反擊點（自己的）：Boss 頭上的藍字
    for (const b of bs) {
      const x = b.tierView && b.tierView();
      if (!x || !(x.cp > 0) || !p || x.cpBy !== p.id) continue;
      const s = this.proj(b.center());
      if (!s.in) continue;
      c.save();
      c.textAlign = 'center';
      c.font = 'bold 14px Rubik, Noto Sans TC';
      c.fillStyle = '#7fc8ff';
      c.shadowColor = 'rgba(0,0,0,.9)';
      c.shadowBlur = 6;
      c.fillText(`反擊點 ${x.cp.toFixed(1)}s`, s.x, s.y - 20);
      c.restore();
    }
    // 部位：刁鑽度 1～2 有黃色標記
    if (this.tierFightTier() && this.tierFightTier() <= 2) {
      c.save();
      for (const e of this.enemies || []) {
        if (e.dead || e.ai !== 'part' || e.opts.partKind !== 'bpart' || e.bossVis & 1) continue;
        const s = this.proj(e.center());
        if (!s.in) continue;
        c.strokeStyle = '#ffe070';
        c.lineWidth = 2;
        c.beginPath();
        c.moveTo(s.x, s.y - 11);
        c.lineTo(s.x + 11, s.y);
        c.lineTo(s.x, s.y + 11);
        c.lineTo(s.x - 11, s.y);
        c.closePath();
        c.stroke();
        c.font = 'bold 11px Rubik, Noto Sans TC';
        c.textAlign = 'center';
        c.fillStyle = '#ffe070';
        c.fillText(e.name, s.x, s.y - 16);
      }
      c.restore();
    }
    // 破甲充能（EN 條旁）
    const bk = document.getElementById('bkWrap');
    const t = this.tierFightTier(); // 客機的 Boss 也帶著生成紀錄的刁鑽度（bt）
    if (bk) {
      const show = t > 0 && p && !p.dead;
      bk.style.display = show ? '' : 'none';
      if (show) {
        const f = p.remote || (this.net && this.net.role === 'client') ? p.bkC || 0 : p.bkFrac(t);
        document.getElementById('bkBar').style.width = clamp(f * 100, 0, 100) + '%';
        bk.classList.toggle('full', f >= 1);
      }
    }
    // 風格評價的傷害加成（風格評價的等級下方）
    if (t > 0 && p) {
      const client = this.net && this.net.role === 'client';
      const st = client ? this.syC : p.sy;
      const r = st ? syRank(st.pts) : -1;
      if (L_BONUS[r]) {
        // 電腦：等級的大字上方；觸控：大字左邊（上方是暫停等按鈕）
        const touch = document.body.classList.contains('vpad');
        const x = W - (touch ? 198 : 110),
          y = H * (touch ? 0.3 : 0.36) + (touch ? -12 : -62);
        c.save();
        c.textAlign = touch ? 'right' : 'center';
        c.font = 'bold 11px Rubik, Noto Sans TC';
        c.fillStyle = '#ffd040';
        c.shadowColor = 'rgba(0,0,0,.85)';
        c.shadowBlur = 5;
        c.fillText(`BOSS 傷害 +${Math.round(L_BONUS[r] * 100)}%`, x, y);
        c.restore();
      }
    }
  },
  // 客機收到 bossDown 的評價
  tierClientRank(r) {
    if (!r) return;
    this.bossRank = r;
    SFX.cue('clear');
  },
});
