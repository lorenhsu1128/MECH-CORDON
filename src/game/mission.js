// Game：任務流程、敵人生成、道具與支援
import { pressDmgK } from '../data/boss-pressure.js';
import { PACE, pv } from '../data/pace.js';
import { SFX } from '../audio/audio.js';
import { escHtml } from '../core/html.js';
import { clamp, pick, rnd } from '../core/math.js';
import { DS, MB, MS } from '../core/scale.js';
import {
  AC_NAMES,
  AC_ROSTER,
  BOSS_DMG_K,
  BOSS_HP_K,
  DUO_BOSS,
  ENEMY_TYPES,
  FOE_HP_K,
  SHELL_FAMILIES,
  bossForLevel,
  bossIndexForLevel,
  enemyScale,
  isBossLevel,
} from '../data/enemies.js';
import { CONSUMABLES, FOE_STAB_K, PARTS, partById } from '../data/parts.js';
import { bossDefIndex, freeTier } from '../data/boss-tier.js';
import { MechEntity } from '../entities/mech-entity.js';
import { Projectile } from '../entities/projectile.js';
import { buildBomberMesh } from '../render/extra-models.js';
import { buildDrone, buildHeli, buildVehicle } from '../render/vehicle-models.js';
import { buildBossModel } from '../render/boss-models.js';
import { mergeRig } from '../render/mesh-merge.js';
import { buildMech } from '../render/mech-model.js';
import { SHARED_GEO } from '../render/geometry.js';
import { PALETTES } from '../render/materials.js';
import { detailSweep } from '../render/detail.js';
import { FOES, themeFoes } from '../data/foes.js';
import { VARIANTS, variantKeys } from '../world/variants.js';
import { THEMES, World, corridorSpec } from '../world/world.js';
import { GUARD_MIN_D } from './constants.js';
import { Game } from './game.js';

Object.assign(Game.prototype, {
  useKit() {
    const p = this.player;
    if (this.net && this.net.role && this.players) {
      if (this.net.role === 'host') {
        if (this.tryRevive(p, 0)) return;
      }
      if (this.net.role === 'client') {
        this.kitPressed = true;
        setTimeout(() => (this.kitPressed = false), 150);
        return;
      }
    }
    if (p.kits <= 0 || p.hp >= p.maxHp || p.dead || p.downed) return;
    p.kits--;
    p.scarKit(p.maxHp * p.kitHeal); // 先修結構損傷（mech-boss-tier.js）
    p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * p.kitHeal));
    p.lgKit(); // 傳說模組「戰地醫護」（mech-legend.js）
    p.en = Math.min(p.enMax, p.en + p.enMax * p.pmv('kitEn'));
    this.fx.ring(p.center(), 5, 0x7ee081);
    SFX.kit();
    this.voiceCue('kit');
    this.rumble(0.15, 0.4, 180);
    this.flashMsg('修復完成', 0x7ee081, 0.8);
  },
  useConsumable(slot) {
    if (this.lab) return this.flashMsg('渲染風格實驗室不能使用消耗品', 0xff8a8a, 1);
    if (this.paceLab) return this.flashMsg('節奏調整室不能使用消耗品', 0xff8a8a, 1);
    if (this.mapv) return this.flashMsg('地圖預覽器不能使用消耗品', 0xff8a8a, 1); // 消耗品的數量在存檔裡
    const p = this.player;
    if (!p || p.dead || p.downed || this.state !== 'play') return;
    if (this.pvp && this.save.asm[slot] === 'cs_ally') {
      this.flashMsg('PVP 中不能使用友軍機甲', 0xff4d4d, 1);
      return;
    }
    if (this.net && this.net.role === 'client') {
      const id = this.save.asm[slot];
      const n = this.save.items[id] || 0;
      if (id === 'cs_none' || n <= 0) {
        this.flashMsg('消耗品已用完', 0xff4d4d, 0.8);
        return;
      }
      this.save.items[id] = n - 1;
      this.writeSave();
      if (slot === 'c1') {
        this.cs1Pressed = true;
        setTimeout(() => (this.cs1Pressed = false), 150);
      } else {
        this.cs2Pressed = true;
        setTimeout(() => (this.cs2Pressed = false), 150);
      }
      return;
    }
    const id = this.save.asm[slot];
    const def = CONSUMABLES.find((c) => c.id === id);
    if (!def || id === 'cs_none') return;
    const n = this.save.items[id] || 0;
    this.csCd = this.csCd || {};
    if ((this.csCd[slot] || 0) > 0) return;
    if (n <= 0) {
      this.flashMsg('消耗品已用完', 0xff4d4d, 0.8);
      return;
    }
    this.save.items[id] = n - 1;
    this.csCd[slot] = 4;
    this.writeSave();
    if (!SFX.aiPlay('consumable_use', 0.6, 1, 0.03, 0.05, null, 'ui')) SFX.ui();
    if (id === 'cs_bomber') this.callBomber();
    else if (id === 'cs_ally') this.callAlly(def);
  },
  callBomber() {
    const p = this.player;
    const tgt = p.lock && !p.lock.dead ? p.lock.pos.clone() : this.mouseWorld.clone();
    tgt.y = this.world.terrainHeight(tgt.x, tgt.z);
    let dir = tgt.clone().sub(p.pos);
    dir.y = 0;
    if (dir.length() < 3) dir.set(-Math.sin(p.aimYaw), 0, -Math.cos(p.aimYaw));
    dir.normalize();
    this.flashMsg('AIRSTRIKE 轟炸機接近中', 0xffb020, 1.6);
    SFX.bomber(tgt.clone().setY(tgt.y + 30));
    // warning rings along path
    for (let i = -5; i <= 6; i++) {
      const q = tgt.clone().addScaledVector(dir, i * 7);
      q.y = this.world.terrainHeight(q.x, q.z) + 0.15;
      const ring = new THREE.Mesh(
        new THREE.RingGeometry(5.2, 6.2, 32),
        new THREE.MeshBasicMaterial({
          color: 0xff3030,
          transparent: true,
          opacity: 0.7,
          side: THREE.DoubleSide,
          depthWrite: false,
        }),
      );
      ring.position.copy(q);
      ring.rotation.x = -Math.PI / 2;
      this.fx.add(ring, 1.6, (e, t) => {
        e.mesh.material.opacity = 0.7 * (0.5 + 0.5 * Math.sin(t * 40));
        e.mesh.scale.setScalar(1 - t * 0.15);
      });
    }
    // bomber mesh
    const bm = buildBomberMesh();
    const alt = 30,
      speed = 48,
      startD = -95,
      endD = 95;
    bm.position.copy(tgt).addScaledVector(dir, startD);
    bm.position.y = alt;
    bm.lookAt(bm.position.clone().add(dir));
    bm.rotation.y += Math.PI;
    this.scene.add(bm);
    const startT = this.time;
    const total = (endD - startD) / speed;
    let dropped = 0;
    const dropStart = -72,
      dropEnd = 8;
    const self = this;
    this.bomberActive = true;
    setTimeout(() => {
      this.bomberActive = false;
    }, total * 1000);
    this.netEv({ t: 'bomber' });
    this.fx.list.push({
      mesh: bm,
      life: total,
      max: total,
      fn: (e, t, dt) => {
        const dcur = startD + (endD - startD) * t;
        bm.position.copy(tgt).addScaledVector(dir, dcur);
        bm.position.y = alt + Math.sin(t * 6) * 0.4;
        if (Math.random() < dt * 30)
          for (const sx of [-7, 7]) {
            self.fx.smoke(
              bm.position.clone().add(new THREE.Vector3(dir.z * sx, -0.5, -dir.x * sx)),
              0.8,
              0xb0b4ba,
              1.4,
              0.5,
            );
          }
        const want = Math.floor(clamp((dcur - dropStart) / (dropEnd - dropStart), 0, 1) * 12);
        while (dropped < want && dcur <= dropEnd) {
          dropped++;
          const bp = bm.position.clone();
          bp.y -= 1.5;
          self.projectiles.push(
            new Projectile(self, {
              pos: bp,
              vel: dir
                .clone()
                .multiplyScalar(speed * 0.5)
                .add(new THREE.Vector3(rnd(-2, 2), -4, rnd(-2, 2))),
              kind: 'shell',
              attr: 'exp',
              dmg: 900 * (1 + (self.save.level - 1) * 0.05),
              impactV: 700,
              team: 'player',
              owner: self.player,
              color: 0xffa040,
              life: 6,
              splash: 7,
              gravity: 30,
            }),
          );
        }
      },
    });
  },
  callAlly(def) {
    const p = this.player;
    const asm = {
      head: pick(PARTS.head).id,
      core: pick(PARTS.core).id,
      arms: pick(PARTS.arms).id,
      legs: pick(PARTS.legs.filter((l) => l.type !== 'tank')).id,
      booster: pick(PARTS.booster).id,
      generator: 'g_hi',
      fcs: pick(PARTS.fcs).id,
      rarm: pick(PARTS.arm.filter((w) => w.type !== 'none' && w.type !== 'melee')).id,
      larm: pick(PARTS.arm.filter((w) => w.type !== 'none')).id,
      rback: pick(
        PARTS.back.filter((w) => w.type === 'missile' || w.type === 'grenade' || w.type === 'laser'),
      ).id,
      lback: pick(PARTS.back).id,
    };
    const a = new MechEntity(this, asm, PALETTES.ally, {
      team: 'ally',
      palKey: 'ally',
      name: pick(AC_NAMES) + ' (友軍)',
      ai: 'ac',
      hpMul: 1.3 * (1 + (this.save.level - 1) * 0.08),
      dmgMul: 0.9 * (1 + (this.save.level - 1) * 0.05),
      stabMul: 1.4,
      wantDist: 20,
      allyDur: def.dur || 45,
    });
    const ang = Math.random() * 6.28;
    const sx = p.pos.x + Math.cos(ang) * 6,
      sz = p.pos.z + Math.sin(ang) * 6;
    const [cx, cz] = this.world.collide(sx, sz, 50, 1.5);
    a.pos.set(cx, this.world.terrainHeight(cx, cz) + 40, cz);
    a.vel.y = -30;
    a.mesh.position.copy(a.pos);
    a.kits = 0;
    this.allies.push(a);
    this.registerSpawn(a);
    this.flashMsg(`友軍 ${a.name} 空降支援 — ${def.dur || 45} 秒`, 0x80ffb0, 2);
    SFX.ally(a.pos.clone());
    this.fx.ring(new THREE.Vector3(cx, this.world.terrainHeight(cx, cz) + 0.1, cz), 6, 0x80ffb0);
  },

  // ---------- 地圖選擇（localStorage mech_cordon_map：主題 key，空字串＝隨機）----------
  mapPref() {
    try {
      const k = localStorage.getItem('mech_cordon_map') || '';
      return THEMES[k] ? k : '';
    } catch (e) {
      return '';
    }
  },
  setMapPref(k) {
    try {
      localStorage.setItem('mech_cordon_map', THEMES[k] ? k : '');
    } catch (e) {}
  },
  mapName(k) {
    return THEMES[k] ? THEMES[k].name : '隨機';
  },
  // 主題變體（localStorage mech_cordon_variant：''＝隨機、'base'＝標準、其餘＝變體 key）
  variantPref() {
    try {
      return localStorage.getItem('mech_cordon_variant') || '';
    } catch (e) {
      return '';
    }
  },
  setVariantPref(k) {
    try {
      localStorage.setItem('mech_cordon_variant', k || '');
    } catch (e) {}
  },
  // 依選擇決定這次的變體：隨機時一半標準、一半隨機變體；選的變體不屬於這個主題時用標準。
  // bd＝這一關的 Boss：變體會覆寫主題欄位（例：只有公路的 corridor），武裝列車只用還有鐵路的變體、
  // 也避開變體的 bossBan（主題本身已由 startMission 的 fits 篩過）
  resolveVariant(theme, want, bd = null) {
    const ok = (k) => {
      if (!bd) return true;
      const T = { ...THEMES[theme], ...(VARIANTS[theme][k].theme || {}) };
      return !(T.bossBan || []).includes(bd.kind) && !(bd.rail && !corridorSpec(T).kinds.includes('rail'));
    };
    const ks = variantKeys(theme).filter((k) => !VARIANTS[theme][k].border && ok(k));
    if (!want) return ks.length && Math.random() < 0.5 ? pick(ks) : '';
    return ks.includes(want) ? want : '';
  },
  variantName(theme, k) {
    return (VARIANTS[theme] && VARIANTS[theme][k] && VARIANTS[theme][k].name) || '';
  },
  // air：列出空域（自由出擊：單人與多人的 PVE 合作；THEMES.airspace 不可列舉，見 world.js）
  mapOptionsHtml(air) {
    return (
      '<option value="">隨機</option>' +
      Object.keys(THEMES)
        .map((k) => `<option value="${k}">${escHtml(THEMES[k].name)}</option>`)
        .join('') +
      (air ? `<option value="airspace">${escHtml(THEMES.airspace.name)}</option>` : '')
    );
  },

  // ---------- mission ----------
  startMission() {
    if (this.srvGate(() => this.startMission())) return; // 伺服器預設組還在讀：讀完再進來（local-lib.js）
    const S = this.save;
    const L = this.paceLab ? this.paceLab.cfg.level : S.level; // 節奏調整室（game/pace-lab.js）的等級
    const mp0 = !!(this.net && this.net.role === 'host');
    // 多人主線：房主的進度（campaign-mp.js）
    if (mp0 && this.net.pvpSet && this.net.pvpSet.mode === 'story')
      return this.campBeginMp(this.net.pvpSet.sid);
    // 多人自訂關卡（level-net.js）
    if (mp0 && this.net.pvpSet && this.net.pvpSet.mode === 'level') return this.lvBeginMp();
    // 多人的任務（房主的作戰設定，free-ops.js）
    if (mp0 && this.net.pvpSet && this.net.pvpSet.mode === 'ops') return this.foBegin();
    // 空域（空戰，game/air.js）：單人與多人的 PVE 合作（2026-12-03；PVP 不排）；Boss 關只排空中要塞
    const pvp0 = !!(mp0 && this.net.pvpSet && this.net.pvpSet.mode === 'pvp');
    const air0 =
      !this.paceLab && !pvp0 && (mp0 ? (this.net.pvpSet || {}).map : this.mapPref()) === 'airspace';
    const boss = isBossLevel(L) && !pvp0 && !this.paceLab;
    const bd0 = boss ? (air0 ? this.airBossDef() : mp0 ? bossForLevel(L) : this.freeBoss(L)) : null; // 單人：主線打過的機獸進輪替（game/beasts.js）
    this.clearMission();
    // 地圖：單人用車庫選的，多人用房主在大廳選的；沒選（隨機）或不認得時隨機
    let want = this.paceLab ? this.paceLab.cfg.theme : mp0 ? (this.net.pvpSet || {}).map : this.mapPref();
    if (want === 'airspace' && !air0) want = ''; // PVP 不在空域
    // 有些 Boss 不能在某些地圖（例：會鑽地、衝撞的 Boss 不排在有虛空的地圖）：主題的 bossBan
    // 武裝列車只排在允許鐵路的地圖
    const fits = (k) =>
      !(bd0 && (THEMES[k].bossBan || []).includes(bd0.kind)) &&
      !(bd0 && bd0.rail && !corridorSpec(THEMES[k]).kinds.includes('rail'));
    let theme = THEMES[want] ? want : pick(Object.keys(THEMES).filter(fits));
    if (!fits(theme)) {
      const alt = pick(Object.keys(THEMES).filter(fits));
      this.flashMsg(
        `${bd0.name} 不適合在「${THEMES[theme].name}」作戰，改到「${THEMES[alt].name}」`,
        0xffb020,
        4,
      );
      theme = alt;
    }
    const seed = Math.floor(Math.random() * 1e9);
    this.worldSeed = seed;
    this.worldTheme = theme;
    this.styleRefresh(); // 渲染風格只在出擊時套用，任務中不換
    const variant = this.resolveVariant(
      theme,
      this.paceLab ? this.paceLab.cfg.variant : mp0 ? (this.net.pvpSet || {}).variant : this.variantPref(),
      bd0,
    );
    // 武裝列車：地圖一定有鐵路（客機收到開局訊息的地形特徵，跟著一致）
    this.world = new World(this.scene, theme, seed, L, null, {
      rail: !!(bd0 && bd0.rail),
      variant,
      open: bd0 ? 1 : undefined, // Boss 關：地圖物件少一點，不會一直擋住 Boss 的攻擊（World.openArena）
      // 大地圖與邊緣進場（docs/map-pacing-design.md）：一般戰鬥才有，Boss 關、PvP、空域照舊
      // 節奏調整室：一般大小、從中間出發（很快就打得到）
      big: !bd0 && !pvp0 && !air0 && !this.paceLab ? 1 : undefined,
      edge: !bd0 && !pvp0 && !air0 && !this.paceLab ? 1 : undefined,
      ...(this.testWorldOpt || null), // 冒煙測試：指定變體（含交界）、地標（testTopD4Maps）
    });
    this.isClient = false;
    const mp = !!(this.net && this.net.role === 'host');
    this.net.spawnReg = {};
    this.mpStats = {};
    const T = this.world.theme;
    this.world.applyLight(this);
    this.sun.position.set(40, 80, 30);
    if (mp && this.net.pvpSet && this.net.pvpSet.mode === 'pvp') {
      this.pvpSet = this.net.pvpSet;
      this.startPvp(L);
      this.state = 'play';
      this.showScreen('');
      this.lastT = performance.now();
      this.camZoom = this.camBase();
      this.camCU = null;
      this.camera.position.set(0, 40, 24);
      this.renderWeaponHud(true);
      this.viewReset();
      this.levelName =
        T.name + (this.world.featureNames.length ? '・' + this.world.featureNames.join('／') : '');
      this.flashMsg('PVP 對戰 — ' + T.name, 0xff4d4d, 2.2);
      return;
    }
    if (mp) {
      this.mpSpawnPlayers();
      for (const e of this.players)
        this.mpStats[e.slot] = { kills: 0, dmg: 0, rev: 0, taken: 0, xp: 0, pf: {} };
    } else {
      // 節奏調整室：預設機甲的組合＋面板選的手部／肩部武器（paceAsm）、沒有駕駛員技能與零件品級（乾淨的基準，2026-11-18 使用者定案）
      this.player = new MechEntity(this, this.paceLab ? this.paceAsm() : S.asm, this.myPal(), {
        team: 'player',
        name: 'KEYSTONE',
        palKey: this.myPalKey(),
        slot: 0,
        pilot: this.paceLab ? undefined : this.pilotLocalMods('pve'),
      });
      this.placeStart(this.player);
      this.players = [this.player];
      this.mpStats[0] = { kills: 0, dmg: 0, rev: 0, taken: 0, xp: 0, pf: {} };
    }
    const np = mp ? this.players.length : 1;
    this.enemies = [];
    this.waves = [];
    this.missionT = 0;
    this.boss = null;
    this.bosses = [];
    this.bossRank = null; // Boss 擊破評價（boss-tier.js）
    this.tierPartsBroken = 0;
    this.missionEarned = 0;
    this.bountyPops = [];
    this.levelName =
      T.name +
      (variant ? '・' + this.variantName(theme, variant) : '') +
      (this.world.featureNames.length ? '・' + this.world.featureNames.join('／') : '');
    this.isBossLevel = boss;
    this.enemyPointsTotal = 0;
    const air = !!T.air;
    this.airOps = null;
    if (air && !this.paceLab) this.airOpsBegin(L); // 空域的作戰設定：任務、難度、僚機、分數（game/air-ops.js）
    const ad = this.airOps ? this.airOps.D : { hp: 1, dmg: 1 };
    const sc = enemyScale(L, np),
      scaleHp = sc.hp * ad.hp,
      scaleDmg = sc.dmg * ad.dmg;
    if (air) {
      this.airBegin(); // 空域：玩家進入飛行狀態（game/air.js）
      if (mp) this.airTeamForm(); // 多人：其他玩家在房主兩側排開
    }
    if (boss) this.spawnBossDef(bd0, scaleHp, scaleDmg, freeTier(bossIndexForLevel(L)));
    else if (air) this.airSpawn(L, scaleHp, scaleDmg);
    else if (this.paceLab)
      this.paceSpawn(np, scaleHp, scaleDmg); // 節奏調整室：選的編成
    else this.spawnComp(this.foeMix(this.rollComp(L, np), theme, 0, true), np, scaleHp, scaleDmg);
    this.scaleHp = scaleHp;
    this.scaleDmg = scaleDmg;
    if (boss && air) this.airBossSetup(); // 空中要塞移到空中、島上的防空砲
    if (air && this.airOps) this.airOpsWing(); // 空域的僚機（game/air-ops.js）
    if (!boss && !air && !this.paceLab) this.outpostsPlan(L); // 據點與補給箱
    this.devPlan(); // 地圖互動裝置（devices.js）
    this.hkReset(); // 人員擊殺數（crowd.js）
    this.lootReset(); // 這次出擊拿到的素材與零件（loot.js）
    if (!air) this.crowdPlan(); // 地圖上的小人
    this.waveAlerted = false;
    if (!air) this.planVehicles();
    else this.vehPlan = [];
    if (this.bossDef && this.bossDef.rail && boss) this.vehPlan = []; // 武裝列車佔用鐵路：不開運輸列車
    if (mp) {
      this.net.tr.broadcast({
        t: 'start',
        pace: this.ctrl.pace || 1,
        ps: this.pvp ? undefined : this.paceRun || undefined, // 房主的節奏設定組（game/pace-lab.js）
        seed,
        theme,
        variant: this.world.variantKey,
        wopt: this.world.netOpt(), // 大地圖、邊緣進場、Boss 關的開闊地圖（客機以同樣的參數生成）
        ao: this.airOps
          ? { mis: this.airOps.mis, diff: this.airOps.diff, wing: this.airOps.wing }
          : undefined, // 空域的作戰設定（air-ops.js）
        feat: this.world.features.map((f) => ({
          k: f.k,
          kind: f.kind,
          dir: f.dir ? [f.dir.x, f.dir.y] : 0,
          perp: f.perp ? [f.perp.x, f.perp.y] : 0,
          off: f.off,
          width: f.width,
          depth: f.depth,
          bridges: f.bridges,
          deckW: f.deckW,
          center: f.center,
          span: f.span,
          rampL: f.rampL,
          deckH: f.deckH,
          count: f.count,
          len: f.len,
          bend: f.bend,
        })),
        level: L,
        players: this.net.players.map((p) => ({ slot: p.slot, nick: p.nick, color: p.color })),
        spawns: Object.values(this.net.spawnReg),
        bossName: this.bossDef ? this.bossDef.name : '',
      });
      this.netEvents = [];
    }
    this.state = 'play';
    this.showScreen('');
    this.lastT = performance.now();
    this.camZoom = this.camBase();
    this.camCU = null;
    this.camSnap(); // 鏡頭直接到起點（邊緣進場時不從地圖中央滑過去）
    this.renderWeaponHud(true);
    this.viewReset();
    const misTxt = (boss ? '決戰任務 ' : '任務 ') + String(L).padStart(2, '0') + ' — ' + T.name;
    this.flashMsg(misTxt, 0xffb020, 2.2, { k: 'start', m: boss ? '決戰開始' : '作戰開始', s: misTxt });
    this.goalIntro();
    document.getElementById('bossBar').style.display = boss ? 'block' : 'none';
    if (boss) document.getElementById('bossName').textContent = this.bossDef.name;
  },
  // Boss 關：生成 Boss（新 Boss 交給 spawnBossKind）與兩波增援（主線的 Boss 區段共用）
  // tier＝Boss 改版的刁鑽度（data/boss-tier.js；沒給時照自由出擊的算法，0＝不套用）
  spawnBossDef(bd0, scaleHp, scaleDmg, tier) {
    this.bossDef = bd0;
    this.bosses = [];
    this.bossFightT = 0;
    this.bossEnraged = false;
    this.bossAdds = {};
    this.bossRank = null;
    this.kSquadT = undefined;
    this.spawnTier = tier === undefined ? freeTier(bossDefIndex(bd0)) : tier;
    if (this.tierTestOff) this.spawnTier = 0; // 冒煙測試：檢查各 Boss 原本的機制時不套用刁鑽度
    this.bossPw = this.isClient ? 0 : this.bossPower(); // 結構損傷與大招的比例依戰力（bossPowK）
    this.spawnAf = this.bossAfRoll(this.spawnTier); // 依玩家戰力的 Boss 詞綴（game/affix.js）
    // Boss 本體的血量與火力加強（部位與增援用原本的 scaleHp）
    // 火力的校正（data/boss-pressure.js：不閃的坦克倒得太慢的 Boss）
    const bd = { ...bd0, hpMul: bd0.hpMul * BOSS_HP_K, dmgMul: bd0.dmgMul * BOSS_DMG_K * pressDmgK(bd0) };
    this.spawnRes = bd0.res || null; // 本體的弱點（spawnEnemy 依 isBoss 套用）
    if (bd.kind === 'heli') {
      const b = this.spawnEnemy({
        name: bd.name,
        asm: bd.asm,
        pal: 'helios',
        scale: bd.scale,
        hpMul: bd.hpMul * scaleHp,
        dmgMul: bd.dmgMul * scaleDmg,
        stabMul: bd.stabMul,
        ai: 'heli',
        flying: true,
        hoverH: 10,
        modelKind: 'heli',
        radius: 2.2,
        wantDist: bd.wantDist,
        speedMul: bd.speedMul,
        isBoss: true,
        extraWeapons: { larm: 'w_bz' },
        bossKind: 'heli',
      });
      this.bosses.push(b);
      this.boss = b;
    } else if (bd.kind === 'duo') {
      for (const D of DUO_BOSS) {
        const b = this.spawnEnemy({
          name: D.name,
          asm: D.asm,
          pal: D.pal,
          scale: bd.scale,
          hpMul: bd.hpMul * scaleHp,
          dmgMul: bd.dmgMul * scaleDmg,
          stabMul: bd.stabMul,
          ai: D.ai,
          wantDist: D.wantDist,
          speedMul: D.speedMul,
          isBoss: true,
          bossKind: 'duo',
        });
        b.kits = 0;
        this.bosses.push(b);
      }
      this.boss = this.bosses[0];
    } else if (bd.kind) {
      // 新 Boss（game/bosses.js）
      const b = this.spawnBossKind(bd, scaleHp, scaleDmg);
      this.bosses.push(b);
      this.boss = b;
    } else {
      const b = this.spawnEnemy({
        name: bd.name,
        asm: bd.asm,
        pal: 'boss',
        scale: bd.scale,
        hpMul: bd.hpMul * scaleHp,
        dmgMul: bd.dmgMul * scaleDmg,
        stabMul: bd.stabMul,
        ai: 'ac',
        wantDist: bd.wantDist,
        speedMul: bd.speedMul,
        isBoss: true,
      });
      b.kits = 0;
      this.bosses.push(b);
      this.boss = b;
    }
    this.waves = []; // Boss 關的增援改在換型態時派出（bosses.js 的 bossPhaseTick）
    this.spawnRes = null;
    this.spawnTier = 0;
    this.spawnAf = 0;
    this.bossAfIntro();
    this.tierPartsBroken = 0;
    this.tierReb = [];
    for (const b of this.bosses) this.tierSetupParts(b); // Boss 改版的 J：部位（boss-tier.js）
    // 開場介紹（新 Boss 在 spawnBossKind 已經顯示）：破綻與部位寫在 BOSS_DEFS 的 intro
    if (bd0.intro && (!bd0.kind || bd0.kind === 'heli' || bd0.kind === 'duo')) this.flashAlert(bd0.intro);
  },
  // 一般關卡的敵人編成（依等級的點數與人數）：雜兵數量多；等級 2 起最後加一台敵對 AC 當小頭目
  // （排在陣列最後，spawnComp 把它放進最後一波；取前幾個當增援的地方不會拿到它）。分波見 game/waves.js
  // 玩家的起點（docs/map-pacing-design.md）：有邊緣進場（World.start）時在那裡、面向作戰區域的另一側；
  // 沒有時照舊在中央（多人圍一圈）。i／n＝第幾位玩家／幾位，mp＝多人（沒有起點時沿用原本的 4 m 圓圈）
  placeStart(e, i = 0, n = 1, mp = false) {
    const s = this.world.start;
    const a = (Math.PI * 2 * i) / Math.max(1, n);
    const r = s ? (n > 1 ? 5 * MS : 0) : mp ? 4 : 0;
    // 沒有指定起點時在地圖中央（相接的地圖＝參考點：world.fx／fz，有邊界的地圖是 0）
    const x = (s ? s.x : this.world.fx) + Math.cos(a) * r,
      z = (s ? s.z : this.world.fz) + Math.sin(a) * r;
    e.pos.set(x, this.world.terrainHeight(x, z), z);
    if (s) e.yaw = Math.atan2(-s.fx, -s.fz);
  },
  camSnap() {
    const p = this.player ? this.player.pos : new THREE.Vector3();
    this.camera.position.set(p.x, p.y + 40, p.z + 24);
    this.camTarget.copy(p);
  },
  rollComp(L, np) {
    this.paceSync();
    let pts = (6 + L * 2.2) * np * pv('eCount'); // 節奏調整室的數量倍率（調整室以外＝1）
    const comp = [];
    // 重裝機甲 MAULER（variants／variantOf）不在一般的抽選裡：每一關固定混進幾台（shellMix）
    const types = Object.keys(ENEMY_TYPES).filter(
      (k) => !(k === 'ac' || ENEMY_TYPES[k].roster || ENEMY_TYPES[k].variants || ENEMY_TYPES[k].variantOf),
    );
    let guard = 0;
    while (pts > 0.9 && guard++ < 80) {
      const cand = types.filter(
        (k) =>
          ENEMY_TYPES[k].cost <= pts + 0.5 &&
          (!ENEMY_TYPES[k].support || comp.some((c) => !ENEMY_TYPES[c].support)),
      );
      if (!cand.length) break;
      const t = pick(cand);
      comp.push(t);
      pts -= ENEMY_TYPES[t].cost;
    }
    comp.sort(() => Math.random() - 0.5);
    if (L >= 2) {
      const ros = Object.keys(ENEMY_TYPES).filter((k) => ENEMY_TYPES[k].roster);
      comp.push(L >= 4 && ros.length && Math.random() < 0.3 ? pick(ros) : 'ac');
      if (np > 1 && L >= 8) comp.push('ac');
    }
    return comp;
  },
  // 整台外殼的敵人——重裝機甲 MAULER（2026-12-08）與步兵機甲 HOPLITE（2026-12-09）；使用者要求：每一關隨機出現、
  // 不同的配色與武器：每一關的主要編成（waves.js 的 spawnComp；據點的守衛與零星的增援不放）每個家族各換進 1 台
  // （等級到了有機會 2 台、多人再加 1 台），每台隨機抽一種變化型
  // （這裡就決定，增援的預先建模才知道要建哪一種）。換掉的是一般的雜兵（總數不變），敵對 AC 照舊排在最後；
  // Boss 關與空域不放。自動化測試只在 g.shellForce 時放（其他測試的編成照舊）
  shellMix(comp) {
    if (!comp.length || this.isBossLevel || this.airMode) return comp;
    if (navigator.webdriver && !this.shellForce) return comp;
    const L = (this.camp ? this.campLevel() : this.save.level) || 1;
    const np = this.net && this.net.role ? Math.max(1, (this.players || []).length) : 1;
    const out = comp.slice();
    const keep = (t) => {
      const d = ENEMY_TYPES[t] || {};
      return t === 'ac' || d.roster || d.variantOf || d.support;
    };
    // 每個家族（MAULER、HOPLITE：data/enemies.js 的 SHELL_FAMILIES）各自換進 1 台（等級到了有機會 2 台、多人再加 1 台）
    for (const F of SHELL_FAMILIES) {
      const n = 1 + (L >= F.lv2 && Math.random() < 0.5 ? 1 : 0) + (np > 1 ? 1 : 0);
      for (let k = 0; k < n; k++) {
        // 換掉一台不是敵對 AC、不是支援類、也還不是外殼機甲的；沒有可以換的就插在最前面
        const idx = out.map((t, i) => i).filter((i) => !keep(out[i]));
        const v = pick(F.variants);
        if (idx.length > 1) out[pick(idx)] = v;
        else out.unshift(v);
      }
    }
    return out;
  },
  // at：指定生成位置（運輸機投放）；count：覆寫編隊數量
  // 主題專屬敵人混進編成（約 35%）：主線依主題與深度；自由出擊只放主線遇過的（onlySeen）
  foeMix(comp, theme, depth = 0, onlySeen = false) {
    let foes = themeFoes(theme, depth);
    if (onlySeen) {
      const seen = ((this.save.story || {}).seen2 || {}).foes || {};
      foes = foes.filter((k) => seen[k]);
    }
    if (!foes.length || !comp.length) return comp;
    const out = comp.slice();
    const idx = out.map((t, i) => i).filter((i) => !(out[i] === 'ac' || (ENEMY_TYPES[out[i]] || {}).roster));
    const n = Math.min(idx.length, Math.round(out.length * 0.35) + 1);
    const cnt = {};
    const ok = (k) => !FOES[k].max || (cnt[k] || 0) < FOES[k].max; // 一波最多幾台（起重機砲台…）
    for (let k = 0; k < n; k++) {
      const j = idx.splice(Math.floor(Math.random() * idx.length), 1)[0];
      if (j === undefined) continue;
      let f = pick(foes);
      if (!ok(f)) {
        const alt = foes.filter(ok);
        if (!alt.length) continue;
        f = pick(alt);
      }
      cnt[f] = (cnt[f] || 0) + 1;
      out[j] = f;
    }
    return out;
  },
  spawnType(t, scaleHp, scaleDmg, at, count) {
    if (this.airMode) t = this.airType(t); // 空域：地面的敵人換成無人機（game/air.js）
    // waveEdgePoint／spawnPoint 回傳的是 { x, z }：換成貼地的向量（撤離的增援傳的是這種）
    if (at && !at.isVector3) at = new THREE.Vector3(at.x, this.world.groundAt(at.x, at.z, 999), at.z);
    // 有變化型的類型（重裝機甲 MAULER）：每次隨機抽一種（配色、武器、打法各不相同）
    if ((ENEMY_TYPES[t] || {}).variants) t = pick(ENEMY_TYPES[t].variants);
    const d = ENEMY_TYPES[t] || FOES[t];
    if (FOES[t] && this.simMark && !this.sim && !this.lv && !this.airMode && !this.mapv)
      this.simMark('foes', t); // 遇過的專屬敵人（模擬器、自由出擊）
    // 新類型第一次出現：提示打法（變化型以家族為單位：每一場只說明第一次遇到的那一種）
    if (d.intro && !d.roster && !this.airMode) {
      if (!this.introSeen) this.introSeen = new Set();
      const ik = d.variantOf || t;
      if (!this.introSeen.has(ik) && !this.introSeen.has(t)) {
        this.introSeen.add(ik);
        this.introSeen.add(t);
        this.alertAll(d.intro);
      }
    }
    if (d.roster) {
      const r = AC_ROSTER[d.roster];
      const e = this.spawnEnemy({
        name: r.name,
        asm: r.asm,
        pal: r.pal,
        scale: d.scale,
        hpMul: r.hpMul * scaleHp * 0.85,
        dmgMul: r.dmgMul * scaleDmg,
        stabMul: r.stabMul * FOE_STAB_K,
        ai: r.ai,
        wantDist: r.wantDist,
        speedMul: r.speedMul,
        turnRate: r.turnRate,
        etype: t,
        ace: true,
        pref: r.ai === 'sniper' ? 'far' : undefined,
      });
      this.flashMsg(`敵對機甲「${r.name}」介入`, 0xff4d4d, 2.2, {
        k: 'ace',
        m: r.name,
        s: 'HOSTILE MECH 介入',
      });
      this.flashAlert(r.intro);
      return e;
    }
    const n = count || d.group || 1;
    let last = null;
    const a0 = Math.random() * Math.PI * 2;
    const sq = n > 1 ? (this.squadSeq = (this.squadSeq || 0) + 1) : 0; // 編隊：無線電互相通知（game/ai-director.js）
    for (let i = 0; i < n; i++) {
      // 外觀的變化（類型的 looks：配色與肩上的武器，每台隨機一種；步行砲台）
      const lk = d.looks ? pick(d.looks) : null;
      const asm = d.gen(lk);
      // 詞綴（game/affix.js）：有機率加上，改名稱、AP、速度
      const o = {
        name: (lk && lk.name) || d.name,
        asm,
        pal: lk ? lk.pal : d.pal,
        scale: d.scale,
        hpMul: d.hpMul * scaleHp * FOE_HP_K,
        dmgMul: d.dmgMul * scaleDmg,
        stabMul: d.stabMul * FOE_STAB_K,
        ai: d.ai,
        flying: d.flying,
        hoverH: d.hoverH,
        modelKind: d.modelKind,
        vehKey: d.vehKey,
        shell: d.shell, // 整台的外殼（重裝機甲 MAULER）
        shellHead: d.shellHead, // 外殼的頭換成別的武器（四足的砲車）
        shellSide: d.shellSide, // 外殼的兩側換成別的設備（四足的小型機）
        shellFlip: d.shellFlip, // 倒掛（平台底部砲塔）
        statAsm: d.statAsm, // 數值照另一組身體零件算（逆足步行機：MechEntity 的 opts.statAsm）
        slotDmg: d.slotDmg, // 各武器槽的傷害倍率（逆足步行機的副武器）
        cargo: d.cargo,
        radius: d.radius,
        turnRate: d.turnRate,
        wantDist: d.wantDist,
        speedMul: d.speedMul,
        explodeOnDeath: d.explodeOnDeath,
        res: d.res,
        laserK: d.laserK,
        foe: d.foe,
        perch: d.perch,
        extraWeapons: d.extraWeapons,
        flankAngle: a0 + i * ((Math.PI * 2) / n),
        etype: t,
        ace: t === 'ac',
        grunt: t !== 'ac', // MT 等雜兵（隨機的敵對 AC 除外）：外觀不換成內建預設機甲的 GLB
        themeFoe: !ENEMY_TYPES[t], // 主題專屬敵人（data/foes.js）：壓制時照自己的行為，只限制一般射擊
        pref: d.pref,
        sq,
        at: at ? at.clone().add(new THREE.Vector3(i * 1.5, 0, 0)) : null,
      };
      last = this.spawnEnemy(this.afApply(o, d, t));
    }
    if (n > 1 && !at && !this.guardAt && (this.encG === null || this.encG === undefined))
      this.flashAlert(`${d.name} ×${n} 編隊`);
    return last;
  },
  // 增援預先建模（docs/perf-threejs-upgrade.md）：後續波次會出現、用程式模型的類型（載具、直升機、無人機、Boss 的部位）
  // 各建一次並合併（同 MechEntity 的 modelKind 分支），建模與合併的快取先填好，第一台出現時不再停 30～70 ms；
  // 回傳的群組交給著色器預熱（Game.shaderWarm）一起編譯，之後丟掉（幾何在快取裡，不釋放）。
  // 機甲類型的組裝每次隨機（d.gen），而且第一波通常就有，不處理；建模函式不用亂數
  typePrewarm() {
    const g = new THREE.Group();
    const seen = new Set();
    // 增援的波次、還沒生成的遠處敵群與據點守衛（encounters.js、outposts.js：玩家靠近時才生成，第一次建的成本留在出擊的讀取）
    const lists = [
      ...(this.waves || []).map((w) => (Array.isArray(w) ? w : w.list || [])),
      ...(this.encGroups || []).map((q) => q.pend || []),
      ...(this.guardPend || []).map((q) => q.list.map((x) => x[0])),
    ];
    // 戰鬥中由別的敵人變出來的（增援清單裡沒有）：實驗體融合成的大型個體（entities/mech-foe.js 的 chimera）。
    // 第一次建要 40～50 ms（docs/perf-campaign-plan.md 第 5 期）
    const here = new Set([...lists.flat(), ...(this.enemies || []).map((e) => e.etype)]);
    if (here.has('blob')) lists.push(['chimera']);
    for (const L of lists)
      for (const t of L) {
        if (seen.has(t)) continue;
        seen.add(t);
        const d = ENEMY_TYPES[t] || FOES[t];
        // 增援裡的敵對 AC：先建一次（零件的 GLB 範本、合併的快取，第一次建要 40～60 ms；材質也一起預熱）
        if (d && d.roster && AC_ROSTER[d.roster]) {
          try {
            const r = AC_ROSTER[d.roster];
            const src = this.mechSource ? this.mechSource({ ace: true }) : null;
            const rig = buildMech(r.asm, PALETTES[r.pal], ((d.scale || 1) * MS) / MB, { source: src });
            mergeRig(rig);
            g.add(rig.group);
          } catch (e) {
            console.warn('typePrewarm', t, e);
          }
          continue;
        }
        // 機甲型的雜兵（MT…）：建一次（零件的程式模型快取、合併）
        if (d && !d.modelKind && d.gen && (this.encLazy !== false || (this.waves || []).length)) {
          try {
            const src = this.mechSource ? this.mechSource({ grunt: true }) : null;
            const rig = buildMech(
              d.gen(),
              PALETTES[d.pal],
              ((d.scale || 1) * MS) / MB,
              d.shell ? { shell: d.shell } : { source: src },
            );
            mergeRig(rig);
            g.add(rig.group);
          } catch (e) {
            console.warn('typePrewarm', t, e);
          }
          continue;
        }
        if (!d || !d.modelKind) continue;
        try {
          const pal = PALETTES[d.pal],
            sc = (d.scale || 1) * MS;
          const rig =
            d.modelKind === 'vehicle'
              ? buildVehicle(pal, sc)
              : d.modelKind === 'heli'
                ? buildHeli(pal, sc, d.vehKey || 'heli')
                : d.modelKind === 'drone'
                  ? buildDrone(pal, sc, d.vehKey || 'swarm')
                  : buildBossModel(d.vehKey, pal, sc);
          mergeRig(rig);
          g.add(rig.group);
        } catch (e) {
          console.warn('typePrewarm', t, e);
        }
      }
    return g;
  },
  spawnEnemy(o) {
    this.paceSync();
    o.palKey = o.pal;
    if (!o.res && o.isBoss && this.spawnRes) o.res = this.spawnRes; // Boss 的弱點（spawnBossDef）
    if (o.isBoss && this.spawnTier && o.tier === undefined) o.tier = this.spawnTier; // Boss 改版的刁鑽度
    if (o.isBoss && this.spawnAf && !o.af) o.af = this.spawnAf; // 依玩家戰力的 Boss 詞綴（game/affix.js）
    this.gearEnemy(o); // 敵對 AC 身上的零件帶品級與詞條（gear-loot.js）
    const e = new MechEntity(this, o.asm, PALETTES[o.pal], o);
    if (this.waveAt && !o.isBoss && this.lgAny('lgJam'))
      e.staggerT = Math.max(e.staggerT, 2 * this.lgMax('lgJam')); // 模組「干擾網」
    if (o.hpAbs) e.maxHp = e.hp = Math.round(o.hpAbs); // 指定的血量（Boss 改版的部位：Boss 的比例）
    // 增援波次：在預告的地點附近（空降的從上空落下）
    // 據點的守衛（guardAt）：一律在箱子旁（不上高處），離玩家 GUARD_MIN_D 以上（否則一開場就出動）
    const guard = !!this.guardAt;
    const wv = !o.at && (!o.perch || guard) && this.waveAt;
    const minD = wv && wv.drop ? 14 * DS : guard ? GUARD_MIN_D : 28 * DS;
    // 開場的第一波（待機）離玩家遠一點：不要一進地圖就打起來（2026-10-31 使用者定案）；
    // 作戰區域放不下時（spawnPoint 找不到會退回安全點）改回原本的距離
    const far = this.spawnIdle && !o.at && !wv && !guard ? Math.max(minD, this.world.lim * 0.45) : 0;
    let sp = this.world.spawnPoint(
      this.player.pos,
      this.enemies.map((x) => x.pos),
      wv ? wv.pos : null,
      far || minD,
    );
    if (far && Math.hypot(sp.x - this.player.pos.x, sp.z - this.player.pos.z) < far)
      sp = this.world.spawnPoint(
        this.player.pos,
        this.enemies.map((x) => x.pos),
        wv ? wv.pos : null,
        minD,
      );
    let y =
      this.world.terrainHeight(sp.x, sp.z) +
      (o.flying ? (o.hoverH || 6) * DS : 0) +
      (wv && wv.drop ? 16 * DS : 0);
    if (o.at) {
      sp = { x: o.at.x, z: o.at.z };
      y = Math.max(o.at.y, this.world.terrainHeight(sp.x, sp.z));
    } else if (o.perch === 'dam' && this.world.dam && !guard) {
      // 壩頂巡邏砲車：站上壩頂（找不到時照一般的高處）
      const W = this.world;
      for (let t = 0; t < 20; t++) {
        const x = W.fx + rnd(-W.lim * 0.8, W.lim * 0.8),
          z = W.iz(W.dam.zc);
        const top = W.groundAt(x, z, 40 * MS);
        if (top > W.terrainHeight(x, z) + 6 * MS && W.inZone(x, z, 3 * MS)) {
          sp = { x, z };
          y = top;
          break;
        }
      }
    }
    if (o.perch && !guard && y < this.world.terrainHeight(sp.x, sp.z) + 1 * MS && !o.at) {
      const decks = this.world.obstacles.filter(
        (ob) =>
          ob.kind === 'box' &&
          this.world.inZone(ob.x, ob.z, 3 * MS) &&
          ob.top > this.world.terrainHeight(ob.x, ob.z) + 2.5 * MS &&
          ob.top < this.world.terrainHeight(ob.x, ob.z) + 25 * MS && // 太高的（發射塔、高樓頂）不站
          !this.world.isVoid(ob.x, ob.z) &&
          Math.hypot(ob.x - this.player.pos.x, ob.z - this.player.pos.z) > 20 * DS,
      );
      if (decks.length) {
        const d = pick(decks);
        sp = { x: d.x + rnd(-d.w * 0.25, d.w * 0.25), z: d.z + rnd(-d.d * 0.25, d.d * 0.25) };
        y = d.top;
      }
    }
    if (o.extraWeapons) {
      for (const k in o.extraWeapons) {
        const def = partById('arm', o.extraWeapons[k]);
        e.weapons[k] = {
          def,
          ammo: def.ammo || 0,
          mag: def.mag || 0,
          cd: 0,
          reloadT: 0,
          charge: 0,
          charging: false,
          side: k[0] === 'r' ? 1 : -1,
          slot: k,
        };
      }
    }
    e.pos.set(sp.x, y, sp.z);
    // 據點的守衛（game/outposts.js）：不算主要戰力
    if (this.guardAt) e.guardOf = o.guardOf = this.guardAt;
    // 第一波：在原地待機，發現玩家才交戰（偷襲先手的小優勢；mech-sense.js）
    if (this.spawnIdle && !e.guardOf && e.senseOn()) e.senseInit(true);
    if (this.encG !== null && this.encG !== undefined) e.encG = this.encG; // 分群（encounters.js）
    if (e.af) this.afSpawned(e); // 詞綴的指揮（game/affix.js）
    // 節奏調整室的敵人血量（data/pace.js）：生成時乘上
    if (PACE.on && e.team === 'enemy') {
      e.maxHp *= pv('eHp');
      e.hp = e.maxHp;
    }
    this.registerSpawn(e);
    e.yaw = e.aimYaw = Math.atan2(-(0 - sp.x), -(0 - sp.z));
    e.mesh.position.copy(e.pos);
    this.enemies.push(e);
    if (this.airMode) {
      this.airAdopt(e, o); // 空域：飛行的敵人進入飛行狀態（game/air.js）
      this.airOpsSpawned(e); // 空域的分數：出現過的敵機的基本分（game/air-ops.js）
    }
    this.fx.ring(e.pos.clone(), 4, 0xff4040);
    return e;
  },
  onEnemyKilled(e, from) {
    if (this.paceLab) return this.paceKill(e); // 節奏調整室：只記統計，不寫存檔
    if (this.lab || this.cine || this.mapv) return; // 渲染風格實驗室的模擬戰鬥、過場動畫、地圖預覽器：不計入存檔
    if (this.range) {
      this.fbKill(e, from); // 靶場：只有擊破音與連殺，不計入存檔
      return this.rangeKilled(e);
    }
    if (this.tut) {
      this.fbKill(e, from); // 近戰訓練：不計入存檔
      return this.tutKilled(e);
    }
    this.foeScavenge(e);
    if (!this.isClient) this.tallyKill(e); // 結果畫面的戰果（loot.js）
    if (!this.isClient) this.afKilled(e); // 詞綴：分裂、殉爆（game/affix.js）
    if (!this.isClient) this.lootKilled(e, from); // 素材與零件的掉落（game/loot.js）
    if (!this.isClient && e.nemId) this.nemKilled(e); // 宿敵（nemesis.js）
    if (!this.isClient) this.barkAllyDown(e); // 敵兵的喊話（game/voice.js）
    if (!this.isClient) this.tierPartDown(e); // Boss 改版的 J：部位破壞（boss-tier.js）
    if (!this.isClient && e.raidLion && this.camp) this.raidWon(e); // 獅型亂入：隱藏目標達成（beast-raid.js）
    // 自訂關卡：沒有擊破獎金、不寫存檔（擊破音、連殺、彈藥箱照常）
    if (this.lv) {
      if (!this.isClient) this.dropAmmo(e);
      this.fbKill(e, from);
      if (this.mpStats && from && from.team === 'player' && this.mpStats[from.slot])
        this.mpStats[from.slot].kills++;
      if (e.isBoss && (!this.bosses || this.bosses.every((b) => b.dead))) this.waves = [];
      return;
    }
    // 主線的戰術模組「回收迴路」：擊破時回復 AP
    if (from && from.pmv && !from.dead && from.pmv('killHeal') > 0 && this.killHealOk(from))
      from.hp = Math.min(from.maxHp, from.hp + from.maxHp * from.pmv('killHeal'));
    if (from && from.pmv && from.team === 'player') this.modKillFx(e, from);
    if (this.airMode)
      this.airKilled(e, from); // 空域：擊墜數、殘骸連鎖（game/air.js）
    else if (!this.isClient) this.dropAmmo(e); // 彈藥箱（map-extras.js）
    this.fbKill(e, from); // 擊破確認音與連殺（feedback.js）
    // 主線：擊破精英區段的宿敵 AC 時的台詞
    if (this.camp && this.camp.ss && this.camp.ss.ace && e === this.camp.ss.elite)
      this.campComm('aceDown', this.campCtx());
    this.save.kills++;
    if (this.mpStats && from && from.team === 'player' && this.mpStats[from.slot])
      this.mpStats[from.slot].kills++;
    this.pilotCreditKill(from, e);
    if (e.isBoss) {
      if (!this.bosses || this.bosses.every((b) => b.dead)) {
        this.save.bosses++;
        this.waves = [];
      } else if (!this.raidQuiet)
        this.flashMsg(
          `${e.name} 已擊破 — 剩餘 ${this.bosses
            .filter((b) => !b.dead)
            .map((b) => b.name)
            .join(', ')}`,
          0xffb020,
          2,
        );
    }
    // 風格評價（mech-style.js）：擊破加分；主線的擊破獎金依擊破時的等級
    if (from && from.syEvent) from.syEvent('kill');
    this.tierOnKill(e, from); // Boss 戰中擊破雜兵：破甲充能（boss-tier.js）
    const syK = this.camp && from && from.syCoamK ? from.syCoamK() : 1;
    const rkK = this.tierBountyK(e) * this.afBountyK(e); // Boss 擊破速度的評價（S ×1.5、A ×1.2）、詞綴
    const bounty = Math.round(((e.isBoss ? e.maxHp * 2.2 : e.maxHp * 1.8) * syK * rkK) / 100) * 100;
    this.save.coam += bounty;
    this.missionEarned = (this.missionEarned || 0) + bounty;
    this.writeSave();
    this.netEv({ t: 'bounty', v: bounty });
    this.bountyPops.push({ txt: '+' + bounty.toLocaleString() + ' SP', life: 2.2, y: 0 });
    if (this.devEnvNow) this.devEnvKill(e, from, bounty); // 環境陷阱擊破：環境擊殺（devices-traps.js）
    this.hwDrop(e); // 重型敵人掉落重武器（devices-guns.js）
  },
  // 拾荒 MT：附近的同伴被擊破時撿零件強化（最多 3 次）
  foeScavenge(dead) {
    for (const s of this.enemies) {
      if (s.dead || s === dead || s.opts.foe !== 'scav' || (s.scavN || 0) >= 3) continue;
      if (s.pos.distanceTo(dead.pos) > 18) continue;
      s.scavN = (s.scavN || 0) + 1;
      s.maxHp = Math.round(s.maxHp * 1.25);
      s.hp = Math.min(s.maxHp, s.hp + s.maxHp * 0.3);
      s.dmgMul *= 1.12;
      this.fx.ring(s.center(), 3, 0xc8702a);
      if (!this.scavTold) {
        this.scavTold = true;
        this.flashAlert('拾荒步行機撿起零件強化了');
      }
      break;
    }
  },
  onPlayerDead() {
    if (this.paceLab) return this.paceDead(); // 節奏調整室：重新出場
    if (this.lab || this.cine || this.mapv) return; // 實驗室：由 labTick 重新空降（過場動畫不會倒下；地圖預覽器無敵）
    if (this.range) return this.rangePlayerDead(); // 靶場：重新出場
    if (this.tut) return; // 近戰訓練：不會被擊破（tutSaveEnt）
    if (this.sim) {
      this.flashMsg('機體已被擊破', 0xff4d4d, 2);
      return setTimeout(() => this.sim && this.simEnd(false), 1800); // 模擬戰
    }
    if (this.camp) {
      this.flashMsg('機體已被擊破', 0xff4d4d, 3);
      if (this.campMp()) return; // 多人：全員倒下才算失敗（game.js 的主迴圈）
      this.nemRecord(); // 宿敵（nemesis.js）
      return this.campDead(); // 主線：回機庫，從紀錄點重來
    }
    if (this.lv) {
      if (this.net && this.net.role) return; // 多人：全員倒下才算失敗
      return this.lvEnd(false, '機體已被擊破');
    }
    this.flashMsg('機體已被擊破', 0xff4d4d, 3);
    setTimeout(() => {
      if (this.state === 'play') this.endMission(false, false);
    }, 2600);
  },
  clearMission() {
    const before = this.scene.children.slice(); // 清完之後離開場景的，釋放幾何（結尾）
    this.paceCapture(); // 這次出擊用的節奏設定組（game/pace-lab.js）
    this.gearDropsFlush(); // 地上沒撿的裝備自動撿起（gear-loot.js）
    this.wingRingDrop(); // 僚機的救援圈（wing.js）
    this.airEnd(); // 空域（game/air.js）
    this.afLeaders = []; // 詞綴的指揮（game/affix.js）
    this.lavaTold = false; // 熔岩的提示（lava.js）
    this.afSeen = null;
    this.btDone = {}; // Boss 駕駛員的對白：每個事件一場一次（game/taunts.js）
    this.btWin = false;
    this.btalkUntil = 0;
    this.setChanged = null; // 任務中改的設定（settings.js 的 settingsApplyMission）
    this.setPendView = this.setPendLm = false;
    // 機甲庫的維修演出（hangar.js）：記下這次出擊的損傷
    const pl = this.player;
    if (pl && pl.maxHp) this.hgLastDmg = Math.min(1, Math.max(0, 1 - pl.hp / pl.maxHp));
    this.aiReset(); // 敵人 AI 的導演（ai-director.js）
    this.goalClear(); // 過關條件（goals.js）
    this.spawnIdle = false;
    this.lvClear(); // 自訂關卡的光環與區域圈（level-play.js）
    this.rangeRing.visible = false;
    this.tutClear(); // 近戰訓練的圈與面板（tutorial.js）
    this.campClearExits();
    this.campClearClientVis();
    SFX.stopLoops();
    this.pvp = false;
    this.pvpOver = false;
    if (this.fp || this.chase) this.setView('top', true);
    this.fpShow();
    for (const v of this.vehicles || []) v.cleanup();
    this.vehicles = [];
    this.vehClear(); // 先建好但還沒用到的車輛模型（map-extras.js）
    if (this.warmBusy) {
      this.warmBusy = null; // 非同步預熱到一半就離開（render-setup.js）
      this.warmMsg(false);
    }
    if (this.lcOn) this.loadCover(false); // 全畫面的載入畫面（render-setup.js）
    this.warmAgain = false;
    for (const p of this.pickups || []) p.remove();
    this.pickups = [];
    this.vehPlan = [];
    document.getElementById('hudBottom').style.display = '';
    document.getElementById('weapons').style.display = '';
    for (const a of this.allies) a.cleanup();
    this.allies = [];
    this.csCd = {};
    if (this.players) for (const p of this.players) if (p !== this.player) p.cleanup();
    this.players = [];
    this.isClient = false;
    this.freezeT = 0;
    this.bomberActive = false;
    if (this.world) {
      this.world.dispose();
      this.world = null;
    }
    for (const e of this.enemies) e.cleanup();
    this.enemies = [];
    if (this.player) {
      this.player.cleanup();
      this.player = null;
    }
    for (const p of this.projectiles) this.scene.remove(p.mesh);
    this.projectiles = [];
    this.shocks = [];
    this.clearSupport();
    this.clearHazards();
    if (this.bfClear) this.bfClear(); // Boss 改版的場地效果
    this.wavePend = null;
    this.spawnQ = null; // 生成佇列（waves.js）
    this.guardPend = null; // 還沒生成的據點守衛（outposts.js）
    this.waveMarks = [];
    this.encGroups = null; // 分群（encounters.js）
    this.encCaches = null;
    this.encMarks = null;
    this.clearCaches();
    this.devClear(); // 地圖互動裝置（devices.js）
    this.waveN = 0;
    this.introSeen = null;
    this.fx.clear();
    this.popups = [];
    this.popSeen = null; // 小加成的狀態字：每一場第一次才冒字（juice.js）
    this.crowdClear(); // 地圖上的小人與血跡（crowd.js）
    this.mvClear(); // 地圖上會動的載具（map-veh.js）
    this.killStreak = null; // 連殺計數不帶到下一場
    // 記著上一張地圖或機體的快取（不清的話舊的 World 整個留在記憶體裡）
    this.crushW = this.crushList = null; // 踩平的清單（destruct.js）
    this._gcW = null; // 地面的顏色（game.js 的 fx.groundCol）
    this.camFocus = null; // 鏡頭跟著的機體（camera.js）
    this.lhLock = null; // HUD 上次畫的鎖定目標（hud.js）
    this.warmWorld = this.warmNote = this.warmLite = null; // 預熱過的地圖（render-setup.js）
    this.fxaW = null; // 地圖的持續特效（fx-ambient.js）
    this.fxa = [];
    this.propW = null; // 地圖物件的受損（destruct.js）
    this.propActive = [];
    this.fxwCol = null; // 地面的顏色帶（fx-ambient.js）
    if (this.water) this.water.attach(null); // 水面系統（fx/water/）
    this.dCache = null; // 同一格共用的可破壞物件清單（map-extras.js）
    detailSweep(); // 程式模型的幾何快取與小細節分級（render/detail.js）
    // 這一場的物件（地圖裝置、地圖載具、掉落物、殘骸與特效、機體…）各自的清除只把它們拿出場景、沒有釋放幾何：
    // three.js 的繪製狀態會一直留著沒釋放的幾何的頂點資料（每場幾十 MB）。共用的幾何（SHARED_GEO、特效的基本形體）不動
    const keep = this.fx.keepGeos;
    for (const o of before)
      if (!o.parent)
        o.traverse((x) => {
          const gm = x.geometry;
          if (gm && !SHARED_GEO.has(gm) && !(keep && keep.has(gm))) gm.dispose();
        });
  },
  endMission(success, aborted) {
    const S = this.save,
      L = S.level,
      p = this.player;
    this.state = 'result';
    const $ = (id) => document.getElementById(id);
    let bonus = 0,
      rank = '—';
    const bossMul = this.isBossLevel ? 2.5 : 1;
    const earned = this.missionEarned || 0;
    const xpAll = this.pilotEndXpPve(success, aborted); // 要在關卡前進之前計算
    let baseBonus = 0;
    if (success && !aborted) this.voiceCue('success');
    if (success) {
      bonus = Math.round((8000 + L * 2500) * bossMul);
      const tA = this.airStats ? 240 : 90; // 空域的任務比較長
      const score = (p.dmgTaken / p.maxHp) * 0.6 + (Math.max(0, this.missionT - tA) / (tA * 2)) * 0.4;
      rank = score < 0.25 ? 'S' : score < 0.5 ? 'A' : score < 0.85 ? 'B' : 'C';
      const mul = { S: 1.5, A: 1.2, B: 1, C: 0.8 }[rank];
      baseBonus = Math.round(bonus * mul * this.tierPartsK()); // Boss 改版的 J：打壞的部位 COAM +8%
      bonus = Math.round(baseBonus * (1 + p.pmv('coam'))); // 駕駛員技能「報酬交涉」只加在自己身上
      S.coam += bonus;
      S.level++;
      S.missionsDone++;
    }
    this.writeSave();
    // PvP 中途放棄也會走到這裡：經驗記到對應模式的駕駛員
    this.pilotRenderResult(this.pilotGrant(this.pvp ? 'pvp' : 'pve', xpAll[p ? p.slot : 0]));
    $('rTitle').textContent = success
      ? this.isBossLevel
        ? '決戰任務 完成'
        : '任務完成'
      : aborted
        ? '任務放棄'
        : '任務失敗';
    $('rRank').textContent = rank;
    $('rRank').style.color = success ? '' : '#8a97a6';
    const rows = [
      ['戰區', this.levelName],
      ['任務時間', this.missionT.toFixed(1) + ' s'],
      ['受損 AP', Math.round(p.dmgTaken)],
      ...this.airResultRows(success && !aborted), // 空域：作戰設定的分數、擊墜數、殘骸連鎖、友軍雷達站（game/air.js）
      // 擊破、破壞、取得的各項在下方的「戰果」（loot.js 的 spoilsHtml）
      // Boss 改版：擊破速度的評價（S 擊破獎金 ×1.5、A ×1.2）
      ...(this.bossRank && success ? [['Boss 擊破評價', this.tierRankTxt(this.bossRank)]] : []),
      ...(this.tierPartsBroken
        ? [['部位破壞', `${this.tierPartsBroken} 個（完成獎金 ×${this.tierPartsK().toFixed(2)}）`]]
        : []),
      ['擊破獎金（已即時入帳）', '+' + earned.toLocaleString()],
      ['任務完成獎金', '+' + bonus.toLocaleString()],
      ['SP 結餘', S.coam.toLocaleString()],
    ];
    $('resultGrid').innerHTML = rows
      .map((r) => `<span class="dim">${escHtml(r[0])}</span><span>${escHtml(r[1])}</span>`)
      .join('');
    document.getElementById('rSpoils').innerHTML = this.spoilsHtml();
    if (this.net && this.net.role === 'host') {
      const st = this.mpStats || {};
      const mprows = this.net.players
        .filter((x) => x.online || st[x.slot])
        .map((x) => {
          const s = st[x.slot] || { kills: 0, dmg: 0, rev: 0, taken: 0 };
          return [`${x.nick}`, `擊破 ${s.kills} · 輸出 ${s.dmg} · 救援 ${s.rev} · 受損 ${s.taken}`];
        });
      $('resultGrid').innerHTML += mprows
        .map((r) => `<span class="dim">${escHtml(r[0])}</span><span>${escHtml(r[1])}</span>`)
        .join('');
      $('btnResultOk').textContent = '返回大廳';
      this.net.tr.broadcast({
        t: 'end',
        success,
        title: $('rTitle').textContent,
        rank,
        bonus: success ? baseBonus : 0,
        xpBySlot: xpAll,
        tl: this.tl, // 戰果的擊破與破壞（客機的取得、人員、載具用自己的）
        rows: [...rows.filter((r) => r[0] !== 'SP 結餘'), ...mprows],
      });
      for (const x of this.net.players) x.ready = false;
    } else $('btnResultOk').textContent = '返回機甲庫';
    this.showScreen('result');
  },
});
