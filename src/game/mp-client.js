// Game 多人擴充：客機端出擊、快照套用、事件、輸入
import { SFX } from '../audio/audio.js';
import { escHtml } from '../core/html.js';
import { angLerp, clamp, lerp } from '../core/math.js';
import { isBossLevel } from '../data/enemies.js';
import { HR_KEYS } from '../data/hit-react.js';
import { partById } from '../data/parts.js';
import { ENDINGS } from '../data/story.js';
import { MechEntity } from '../entities/mech-entity.js';
import { Projectile } from '../entities/projectile.js';
import { applyEnt } from '../net/snapshot.js';
import { PALETTES } from '../render/materials.js';
import { partFlash } from '../render/hit-parts.js';
import { RemoteSets } from '../render/net-models.js';
import { World } from '../world/world.js';
import { Game } from './game.js';

const CROWD_EV = new Set(['crowd', 'cw', 'hadd', 'hkill', 'hgone']);
const MV_EV = new Set(['mvf', 'mvw', 'mvd', 'mvg', 'mvk']);

Object.assign(Game.prototype, {
  // ----- 客機：開始任務 -----
  startMissionClient(d) {
    this.clearMission();
    if (!(this.hk && this.campC)) this.hkReset(); // 人員擊殺數（crowd.js；主線合作整次出擊累計）
    if (!(this.lootRun && this.campC)) this.lootReset(); // 這次拿到的素材與裝備（loot.js；結果畫面的戰果）
    this.isClient = true;
    this.lastClientTick = 0; // 開局後第一次更新重新起算房主失聯（clientTick）
    this.hostPace = d.pace || 1;
    this.paceRun = d.pvp ? null : this.paceFromNet(d.ps); // 房主的節奏設定組（game/pace-lab.js）
    if (d.pvp) {
      this.pvp = true;
      this.pvpType = d.pvp.type;
      this.pvpRule = d.pvp.rule;
      this.pvpTarget = d.pvp.target;
      this.pvpTime = 360;
    }
    this.worldSeed = d.seed;
    this.worldTheme = d.theme;
    this.styleRefresh();
    this.world = new World(
      this.scene,
      d.theme,
      d.seed,
      d.level,
      d.feat,
      this.lvClientWopt(d) || d.wopt || { variant: d.variant },
    );
    this.lvClientStart(d); // 自訂關卡：擺放的物件、光環（level-play.js）
    // 主線（campaign-mp.js）：區段資訊由房主帶來
    if (d.camp) {
      this.campC = this.campC || {};
      this.campC.inGarage = false;
      this.campC.vk = null;
    } else this.campC = null;
    const T = this.world.theme;
    this.world.applyLight(this);
    this.players = [];
    this.enemies = [];
    this.allies = [];
    this.waves = [];
    this.missionT = 0;
    this.bosses = [];
    this.boss = null;
    this.missionEarned = 0;
    this.vehicles = [];
    this.pickups = [];
    this.vehPlan = [];
    this.bountyPops = [];
    this.isBossLevel = d.camp ? !!d.camp.boss : !d.pvp && isBossLevel(d.level);
    this.levelName = d.camp
      ? d.camp.name
      : d.lvName
        ? d.lvName
        : T.name + (this.world.featureNames.length ? '・' + this.world.featureNames.join('／') : '');
    this.bossDef = { name: d.bossName || '' };
    this.mpStats = {};
    this.net.spawnReg = {};
    for (const rec of d.spawns || []) this.clientSpawn({ e: rec });
    if (d.camp) {
      this.campClientView(d.camp);
      this.campRuleFog(); // 委託板的「濃霧」（board.js）
    }
    if (d.theme === 'airspace') this.airClientBegin(d.seed); // 主線的空戰區段、自由出擊的空域（air.js）
    this.airOpsClient(d.ao); // 空域的作戰設定（air-ops.js）
    if (this.spectator) {
      this.player = this.players[0] || null;
      this.spectateIdx = 0;
      this.specDetail = !!this.specDetail;
    }
    this.net.lastHostMsg = performance.now();
    this.state = 'play';
    this.showScreen('');
    this.lastT = performance.now();
    this.camZoom = this.camBase();
    this.camCU = null;
    this.camSnap(); // 鏡頭直接到起點
    this.renderWeaponHud(true);
    this.viewReset();
    this.flashMsg(
      d.camp
        ? `區段 ${d.camp.seg + 1}／${d.camp.n} — ${d.camp.name}`
        : (this.isBossLevel ? '決戰任務 ' : '任務 ') + String(d.level).padStart(2, '0') + ' — ' + T.name,
      0xffb020,
      2.2,
    );
    this.goalIntro();
    document.getElementById('bossBar').style.display = this.isBossLevel ? 'block' : 'none';
    if (this.isBossLevel) document.getElementById('bossName').textContent = d.bossName || '';
  },
  clientSpawn(d) {
    const r = d.e;
    if (this.entById(r.i)) return;
    this.net.spawnReg[r.i] = r;
    const pal = PALETTES[r.pal] || PALETTES.enemy;
    const opts = {
      team: r.team,
      name: r.name,
      scale: r.scale,
      isBoss: r.isBoss,
      ai: r.ai,
      flying: r.flying,
      hoverH: r.hoverH,
      modelKind: r.modelKind,
      vehKey: r.vehKey,
      cargo: r.cargo,
      parent: r.parent,
      mount: r.mount,
      partKind: r.partKind,
      radius: r.radius,
      turnRate: r.turnRate,
      hpMul: r.hpMul,
      dmgMul: r.dmgMul,
      stabMul: r.stabMul,
      explodeOnDeath: r.explodeOnDeath,
      extraWeapons: r.extraWeapons,
      res: r.res || null,
      laserK: r.laserK,
      allyDur: r.allyDur,
      palKey: r.pal,
      wantDist: r.wantDist,
      speedMul: r.speedMul,
      bossKind: r.bossKind,
      tier: r.bt || 0,
      off: r.off || undefined,
      hpAbs: r.ha || undefined,
      flankAngle: r.flankAngle,
      pvpTeam: r.pvpTeam,
      pvpAi: !!r.pvpAi,
      slot: r.slot,
      ms: r.ms || null,
      grunt: !!r.gr,
      shell: r.sh || undefined,
      statAsm: r.sa || undefined,
      shellHead: r.shh || undefined,
      shellSide: r.shs || undefined,
      foe: r.fk || undefined,
      shellFlip: r.shf || undefined,
      pilot: r.pm || null,
      af: r.af || 0, // 詞綴（data/affix.js）
    };
    // 玩家的模型組還沒下載好：先用伺服器預設組，下載完再換（mp-models.js）
    if (r.ms && !this.procOnly()) RemoteSets.load(r.ms);
    const e = new MechEntity(this, r.asm, pal, opts);
    if (r.ha) e.maxHp = e.hp = r.ha; // 指定的血量（Boss 改版的部位）
    e.id = r.i;
    e.remote = true;
    e.slot = r.slot;
    e.pvpAi = !!r.pvpAi;
    if (r.guard) e.guardOf = r.guard;
    e.wpKeysC = r.wpk || null; // 弱點（mech-weak.js）
    if (r.edu) e.edu = { ...r.edu };
    if (r.pvpTeam !== undefined && r.pvpTeam !== null) e.pvpTeam = r.pvpTeam;
    e.kills = 0;
    e.deaths = 0;
    e.isPlayer = r.team === 'player' && r.slot === this.net.me;
    this.wrapArr(r.p);
    e.pos.set(r.p[0], r.p[1], r.p[2]);
    e.mesh.position.copy(e.pos);
    e.prevYaw = e.yaw;
    if (r.extraWeapons) {
      for (const k in r.extraWeapons) {
        const def = partById('arm', r.extraWeapons[k]);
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
    if (r.team === 'player') {
      this.players.push(e);
      if (e.isPlayer) {
        this.player = e;
        this.renderWeaponHud(true);
      }
      if (this.spectator && !this.player) {
        this.player = e;
      }
    } else if (r.team === 'ally') this.allies.push(e);
    else {
      this.enemies.push(e);
      if (r.isBoss) {
        if (!this.bosses) this.bosses = []; // 房主在開局訊息之前就廣播了生成紀錄（第一場任務時還沒有 bosses）
        this.bosses.push(e);
        this.boss = e;
      }
    }
  },
  // 客機看不到別人的開火：子彈從手的位置（muzzle）發射，找最近的手當成那一側開火（後座與格林機槍的槍管轉動）
  clientShotRecoil(pos) {
    let best = null,
      bd = 4; // 2 m 以內
    const v = new THREE.Vector3();
    for (const e of this.allMechs()) {
      if (!e || e.dead || !e.model || !e.model.arms || !e.recoil) continue;
      for (const k of ['l', 'r']) {
        const a = e.model.arms[k];
        if (!a || !a.hand) continue;
        (a.mz || a.hand).getWorldPosition(v); // 子彈從槍口出來（render/muzzle.js）
        const d = v.distanceToSquared(pos);
        if (d < bd) {
          bd = d;
          best = [e, k];
        }
        // 肩上武器有轉管時（背部加特林），子彈從肩上出現就讓它轉
        if (a.bspin) {
          (a.bmz || a.bspin).getWorldPosition(v);
          const db = v.distanceToSquared(pos);
          if (db < bd) {
            bd = db;
            best = [e, 'b' + k];
          }
        }
      }
    }
    if (best) best[0].recoil[best[1]] = Math.max(best[0].recoil[best[1]] || 0, 0.35);
  },
  clientApplySnapshot(s) {
    const st = s.k / 30; // 以房主快照序號當時間軸（去除網路抖動）
    if (this.snapClock === undefined || Math.abs(this.snapClock - (st - 0.1)) > 0.5)
      this.snapClock = st - 0.1;
    this.snapLatest = st;
    for (const es of s.ents) {
      let e = this.entById(es.i);
      if (!e) continue;
      this.wrapArr(es.p); // 無邊界地圖：房主的座標搬到自己的參考點附近（game/torus.js）
      e.snaps = e.snaps || [];
      e.snaps.push({ t: st, p: es.p, y: es.y, a: es.a, v: es.v });
      if (e.snaps.length > 12) e.snaps.shift();
      e.snapCur = e.snaps[e.snaps.length - 1];
      applyEnt(e, es, this);
      if (!e.isPlayer || e.downed || e.dead) {
        if (e.snaps.length === 1) {
          e.pos.set(es.p[0], es.p[1], es.p[2]);
          e.yaw = es.y;
          e.aimYaw = es.a;
        }
      } else {
        // 自己的機體：權威修正
        // 與「該快照對應時刻」的本地預測位置比較（補償往返延遲），差值以平滑偏移套用，避免拉回上一秒
        const lat = this.net.lat[this.net.hostPeer] || 30;
        const tAt = performance.now() - lat - 40;
        let hp = null;
        if (e.hist && e.hist.length) {
          hp = e.hist[0];
          for (const h of e.hist) {
            if (h.t <= tAt) hp = h;
            else break;
          }
        }
        const ref = hp ? hp.p : e.pos;
        const ex = es.p[0] - ref.x,
          ey = es.p[1] - ref.y,
          ez = es.p[2] - ref.z;
        const err = Math.hypot(ex, ez);
        if (err > 8) {
          e.pos.set(es.p[0], es.p[1], es.p[2]);
          e.corr = null;
          if (e.hist) e.hist.length = 0;
        } else if (err > 0.2 || Math.abs(ey) > 0.5) {
          e.corr = e.corr || new THREE.Vector3();
          e.corr.set(ex, ey, ez);
        }
      }
    }
    if (s.veh) {
      for (const ve of s.veh) this.clientMapEvent({ t: 'veh', i: ve.i, k: ve.k, d: ve.d, s: ve.s, h: ve.h });
      for (const v of this.vehicles) {
        if (!v.dead && !s.veh.find((x) => x.i === v.id)) {
          /* 等 vehGone/vehDie 事件 */
        }
      }
    }
    const m = s.mis;
    this.missionT = m.mt;
    if (this.pvp) this.pvpTime = m.pvpTime;
    this.mpStats = m.stats || this.mpStats;
    this.clientAlive = m.alive;
    this.clientWaves = m.waves;
    this.clientBoss = m.boss;
    if (m.ao) this.airOpsClientSnap(m.ao); // 空域的分數、連擊、時間（air-ops.js）
    this.destructNet = m.dm; // 地圖物件的破壞設定（房主的）
    if (m.pc) this.hostPace = m.pc; // 遊戲節奏（房主的，任務中改了也跟著換）
    if (m.camp && this.campC) this.campClientView(m.camp);
    if (m.lvState) this.lvClientState(m.lvState);
    this.devApply(m.dv || []); // 地圖互動裝置（devices.js）
    this.hwApply(m.hw || []); // 玩家手上的重武器（devices-guns.js）
    for (const ev of s.ev) this.clientEvent(ev);
    if (s.prs) this.propApplyTable(s.prs); // 受損物件的血量表（game/destruct.js）
  },
  clientEvent(e) {
    if (e.p) this.wrapArr(e.p); // 無邊界地圖：事件的位置搬到自己的參考點附近
    this.wrapNet(e); // 其他欄位裡的位置（特效的參數、音效、x／z…；game/torus.js）
    if (CROWD_EV.has(e.t)) return this.crowdNetEvent(e); // 地圖上的小人（crowd.js）：放最前面，別的處理不會先接走
    if (MV_EV.has(e.t)) return this.mvNetEvent(e); // 地圖上會動的載具（map-veh.js）
    if (this.clientMapEvent(e)) return;
    if (this.tierClientEvent(e)) return; // Boss 改版：作戰區域縮小（boss-tier.js）
    if (this.bfClientEvent(e)) return; // Boss 改版的場地效果（boss-field.js）
    if (this.clientCacheEvent(e)) return;
    if (this.lvClientEvent(e)) return;
    if (this.campClientEvent(e)) return;
    if (this.supportEvent(e)) return;
    if (this.hazards2Event(e)) return; // 區域效果、臨時障礙物、可以打掉的投射物
    switch (e.t) {
      case 'ebeam':
        {
          const ent = this.entById(e.e);
          if (ent && ent.weapons[e.o]) {
            this.fx.empBeam(
              ent.weapons[e.o],
              new THREE.Vector3(e.a[0], e.a[1], e.a[2]),
              new THREE.Vector3(e.b[0], e.b[1], e.b[2]),
              e.c,
            );
            ent.weapons[e.o].beamHideT = 0.12;
          }
        }
        break;
      case 'fx':
        {
          const f = this.fx;
          const a = e.a.map((v) =>
            Array.isArray(v) && v.length === 3 && v.__v !== false ? new THREE.Vector3(v[0], v[1], v[2]) : v,
          );
          if (e.n === 'explosion' && a[0])
            this.rumbleAt(a[0], a[3] ? 0.9 : 0.5, 0.4, a[3] ? 260 : 150, (a[1] || 3) * 4 + 14);
          try {
            f[e.n].apply(f, a);
          } catch (x) {}
        }
        break;
      case 'sfx':
        if (e.f) SFX.netPlay(e.f, e.a, (id) => this.entById(id));
        else SFX.play(e.k, e.v, e.r, 0.06, 0.03, e.p ? new THREE.Vector3(e.p[0], e.p[1], e.p[2]) : null);
        break;
      case 'proj':
        {
          const tgt = e.tg >= 0 ? this.entById(e.tg) : null;
          const p = new Projectile(this, {
            pos: new THREE.Vector3(e.p[0], e.p[1], e.p[2]),
            vel: new THREE.Vector3(e.v[0], e.v[1], e.v[2]),
            kind: e.k,
            dmg: 0,
            impactV: 0,
            team: e.tm,
            owner: null,
            color: e.c,
            life: e.l,
            splash: e.s || 0,
            gravity: e.g || 0,
            target: tgt,
            turn: e.tn || 0,
            bend: e.bd || 0,
            shootable: e.sh || 0, // 可以打掉的投射物（hazards2.js：血條與鎖定）
            shotR: e.sr,
            scale: e.sc || 0,
            at: e.at,
            visual: true,
            netId: e.i,
          });
          this.projectiles.push(p);
          if (!/missile|grenade|torpedo|crate|mortar/.test(e.k || '')) this.clientShotRecoil(p.pos);
        }
        break;
      case 'hr': // 依武器的受擊反應（房主的 MechEntity.hrAdd）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.hrAdd && HR_KEYS[e.k])
            tgt.hrAdd(HR_KEYS[e.k], e.x, e.z, e.y, false, e.w || 0, e.a || 1, e.p >= 0 ? e.p : -1);
        }
        break;
      case 'dgv': // 敵人的閃避動作（mech-dodge.js 的 dgStart）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.evadeGo) tgt.evadeGo(e.k, e.f, e.s);
        }
        break;
      case 'ap': // 招式的機身姿勢（mech-act.js 的 actGo）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.actGo) tgt.actGo(e.k, e.w, e.a, e.r, e.s, e.m, true);
        }
        break;
      case 'bmv': // Boss 新招式的整台動作（mech-boss-moves.js 的 bmvStart；k＝null 是中斷）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.bmvPoseGo) tgt.bmvPoseGo(e.k, e.w, e.a, e.r, e.s, e.m);
        }
        break;
      case 'kick': // 踢擊的動作（房主的 MechEntity.kickStart，entities/mech-kick.js）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.kickShow) tgt.kickShow(e.k, e.y);
        }
        break;
      case 'clsh': // 拼刀（entities/mech-clash.js）
        for (const id of [e.a, e.b]) {
          const tgt = this.entById(id);
          if (tgt && tgt.clashShow) tgt.clashShow();
        }
        break;
      case 'clshE':
        {
          const A = this.entById(e.a),
            B = this.entById(e.b);
          if (A && A.clashShowEnd) A.clashShowEnd(e.w > 0 ? 'win' : e.w < 0 ? 'lose' : 'even');
          if (B && B.clashShowEnd) B.clashShowEnd(e.w > 0 ? 'lose' : e.w < 0 ? 'win' : 'even');
          const el = document.getElementById('clashBar');
          if (el) el.remove();
        }
        break;
      case 'sxs': // 情境處決
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.sxShow) tgt.sxShow(e.k);
        }
        break;
      case 'grb': // 抓取（entities/mech-grab.js）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.grabShow) tgt.grabShow(e.m);
        }
        break;
      case 'thr': // 投擲
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.grabThrowShow) tgt.grabThrowShow(e.m);
        }
        break;
      case 'wk': // 蹬牆跳（entities/mech-terrain.js）：自己的機體已經在預測了
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt !== this.player && tgt.wallKickShow)
            tgt.wallKickShow(new THREE.Vector3(e.x, 0, e.z));
        }
        break;
      case 'vlt': // 翻越
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.vaultShow) tgt.vaultShow(e.m);
        }
        break;
      case 'plg': // 落下攻擊：開始（自己的機體也照這個開始落下，移動照預測）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.plungeShow) tgt.plungeShow(e.s);
        }
        break;
      case 'plgL': // 落下攻擊：落地（衝擊波的傷害在房主）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.plungeLandEv) tgt.plungeLandEv(e.k, e.m);
        }
        break;
      case 'kickR': // 踢的一方的反應：被彈回、蹬上去後空翻（mech-kick.js 的 kickHit）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.kickReactShow) tgt.kickReactShow(e.r);
        }
        break;
      case 'ukm': // 受身的動作（mech-kick.js 的 ukemiTry）
        {
          const tgt = this.entById(e.i);
          if (tgt) tgt.evQ = e.a ? { k: 'bflip', f: 0, s: 0 } : { k: 'roll', f: -1, s: 0 };
        }
        break;
      case 'flp': // 收尾姿勢（房主的 MechEntity.flairFinGo，entities/mech-flair.js）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.flairClip && tgt.fla) {
            tgt.flairClip(tgt.fla, e.k, !!e.m);
            if (tgt === this.player && this.camCloseup) this.camCloseup(null, 1.6);
          }
        }
        break;
      case 'rx': // 受擊反應（房主的 MechEntity.reactSet）
        {
          const tgt = this.entById(e.i);
          if (tgt && tgt.reactSet) tgt.reactSet(e.k, e.T, e.s, false, e.v || null);
        }
        break;
      case 'pend':
        {
          const i = this.projectiles.findIndex((p) => p.netId === e.i);
          if (i >= 0) {
            this.scene.remove(this.projectiles[i].mesh);
            this.projectiles.splice(i, 1);
          }
        }
        break;
      case 'pop':
        {
          const tgt = this.entById(e.i);
          // 受擊的動作：從命中點往機體中心推（房主那邊在 takeDamage 裡）
          if (tgt && tgt.hitAnim && typeof e.v === 'number' && e.v > 0)
            tgt.hitAnim(
              tgt.center().sub(new THREE.Vector3(e.p[0], e.p[1], e.p[2])),
              Math.min(1.2, 0.2 + (e.v / Math.max(1, tgt.maxHp)) * 8),
            );
          this.popDamage(
            new THREE.Vector3(e.p[0], e.p[1], e.p[2]),
            e.v,
            !!(tgt && tgt.isPlayer),
            e.s,
            e.m,
            e.c,
            undefined,
            0,
            e.i,
          );
          if (tgt && tgt.isPlayer) {
            if (e.im >= 500) this.screenHit(clamp(e.im / 1500, 0.25, 1));
            this.camShake = Math.max(this.camShake, clamp(e.im / 1500, 0.06, 0.3));
            this.rumble(clamp(e.im / 700, 0.2, 1), clamp(e.im / 400, 0.3, 1), clamp(e.im / 4, 60, 260));
          }
          if (tgt && e.pc !== undefined && tgt.team !== 'enemy') partFlash(tgt.model, e.pc); // 被打中的部位閃紅（render/hit-parts.js）
        }
        break;
      case 'msg':
        if (e.to !== undefined && e.to !== this.net.me) break; // 只給某個人的（傳說模組的提示，mech-legend.js 的 lgMsg）
        this.flashMsg(e.txt, e.c, e.d || 1.6, e.o);
        break;
      case 'lgz':
      case 'lgf':
        this.lgNetEv(e); // 傳說模組的零式加速、停滯力場（tactics.js）
        break;
      case 'wcomm':
        this.wingCommClient(e.l); // 僚機的通訊（wing.js）
        break;
      case 'alert':
        this.flashAlert(e.txt);
        break;
      case 'wave':
        this.waveShow(e); // 增援波次的預告（方向依自己的鏡頭）
        break;
      case 'fb':
        this.fbEvent(e);
        break;
      case 'raid':
        this.raidClient(e); // 獅型亂入（beast-raid.js）
        break;
      case 'nemsay': // 宿敵的台詞（房主的 nemSay）
        if (typeof e.x === 'string')
          this.commSay('enemy', e.x.slice(0, 200), '宿敵 ' + String(e.n || '').slice(0, 40));
        break;
      case 'btalk': // Boss 駕駛員的對白（房主的 bossTalk，game/taunts.js）
        this.bossTalkClient(e);
        break;
      case 'bossDown': {
        this.fx.hitStop = Math.max(this.fx.hitStop, 0.5);
        this.tierClientRank(e.r); // Boss 改版：擊破速度的評價（房主的計時）
        const sub = `${e.n} 擊破` + (e.r ? ' — ' + this.tierRankTxt(e.r) : '');
        this.showBanner('TARGET DESTROYED', sub, '#ffb020', 3, { k: 'kill', m: '擊破', s: sub });
        SFX.stinger(true);
        break;
      }
      case 'bounty':
        this.save.coam += e.v;
        this.missionEarned = (this.missionEarned || 0) + e.v;
        this.save.kills++;
        this.writeSave();
        this.bountyPops.push({ txt: '+' + e.v.toLocaleString() + ' SP', life: 2.2, y: 0 });
        break;
      case 'shock':
        this.shockFx(new THREE.Vector3(e.p[0], e.p[1], e.p[2]), e.R, e.sp, e.dl);
        break;
      case 'wpb':
        {
          const t = this.entById(e.i);
          if (t && t.wpBreakC) t.wpBreakC(e.k); // 弱點被打壞（mech-weak.js）
        }
        break;
      case 'inv': {
        // 無敵時間的能量層（game/energy.js）
        const t = this.entById(e.i);
        if (t) t.invT = Math.max(t.invT || 0, e.s || 1);
        break;
      }
      case 'stag':
        {
          const t = this.entById(e.i);
          if (t && t.isPlayer) {
            this.flashAlert('BAL 過載 — 姿態崩潰');
            this.rumble(1, 1, 600);
          }
        }
        break;
      case 'shake':
        this.camShake = Math.max(this.camShake, e.v);
        break;
      case 'respawn':
        {
          const t = this.entById(e.i);
          if (t) {
            t.respawnAt(new THREE.Vector3(e.p[0], e.p[1], e.p[2]));
            t.snaps = [];
          }
        }
        break;
      case 'kills':
        this.save.kills = Math.max(this.save.kills, this.save.kills);
        break;
    }
  },
  clientTick(dt) {
    const n = this.net;
    if (this.lgZeros || this.lgFields) this.lgClientTick(dt); // 傳說模組的零式加速、停滯力場（tactics.js）
    if (this.spectator) {
      const alive = this.fp ? this.spectateList() : this.players.filter((x) => !x.dead);
      if (alive.length && this.specMode !== 'boss') {
        this.player = alive[this.spectateIdx % alive.length];
      }
    }
    // 本機卡住（開局建地圖與模型、編譯著色器）的時間不算房主失聯：這段期間房主的訊息還排在後面沒處理，
    // 卡住超過 1 秒（含開局後第一次更新）就重新起算
    const now = performance.now();
    if (!this.lastClientTick || now - this.lastClientTick > 1000)
      n.lastHostMsg = Math.max(n.lastHostMsg, now);
    this.lastClientTick = now;
    const p = this.player;
    if (!p) return;
    if (this.spectator) {
      if (performance.now() - n.lastHostMsg > 4000 && !n.migrating) n.hostLost();
    }
    // 房主失聯偵測
    // hostLostMs：冒煙測試在負載很重時放寬（預設 3 秒）
    if (!this.spectator && performance.now() - n.lastHostMsg > (this.hostLostMs || 3000) && !n.migrating)
      n.hostLost();
    // 本地輸入 → 送出 + 預測
    if (this.spectator) {
      /* 觀戰：不送輸入 */
    } else if (!p.dead && !p.downed) {
      const inp = this.buildLocalInput(dt);
      n.sendInput(inp);
    } else if (p.downed) {
      n.sendInput({ t: 'in', mv: [0, 0], aim: [p.pos.x, p.pos.y, p.pos.z - 10], b: 0, lock: -1 });
    }
    if (p.air && this.airMode && !this.spectator) this.airClientTick(p, dt); // 空域：導彈警報、飛掠聲（air.js）
    // 插值其他實體
    // 插值時鐘：以固定速率前進，緩慢校正到「最新快照 − 80 ms」，避免快照到達抖動造成一格一格
    if (this.snapClock !== undefined) {
      this.snapClock += dt;
      const target = (this.snapLatest || 0) - 0.08;
      const err = target - this.snapClock;
      if (Math.abs(err) > 0.4) this.snapClock = target;
      else this.snapClock += err * Math.min(1, dt * 2);
    }
    const rt = this.snapClock || 0;
    for (const e of [...this.players, ...this.enemies, ...this.allies]) {
      if (e.dead) continue;
      if (e.isPlayer && !e.downed && !this.spectator) {
        continue;
      }
      const S = e.snaps;
      if (S && S.length) {
        let a = null,
          b = null;
        for (let i = S.length - 1; i >= 0; i--) {
          if (S[i].t <= rt) {
            a = S[i];
            b = S[i + 1] || null;
            break;
          }
        }
        if (!a) {
          a = S[0];
          b = S[1] || null;
        }
        if (a && b && b.t > a.t) {
          const k = clamp((rt - a.t) / (b.t - a.t), 0, 1);
          e.pos.set(lerp(a.p[0], b.p[0], k), lerp(a.p[1], b.p[1], k), lerp(a.p[2], b.p[2], k));
          e.yaw = angLerp(a.y, b.y, k);
          e.aimYaw = angLerp(a.a, b.a, k);
          e.vel.set(b.v[0], b.v[1], b.v[2]);
        } else if (a) {
          const ex = clamp(rt - a.t, 0, 0.12);
          e.pos.set(a.p[0] + a.v[0] * ex, a.p[1] + a.v[1] * ex, a.p[2] + a.v[2] * ex);
          e.yaw = a.y;
          e.aimYaw = a.a;
          e.vel.set(a.v[0], a.v[1], a.v[2]);
        }
      } // 超出最新快照：以速度外推最多 120 ms
      e.remoteUpdate(dt);
    }
    if ((p.downed || p.dead) && !this.spectator) p.remoteUpdate(dt);
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.update(dt);
      if (pr.dead) this.projectiles.splice(i, 1);
    }
  },
  buildLocalInput(dt) {
    const p = this.player;
    if (!p) return { t: 'in', mv: [0, 0], aim: [0, 0, 0], b: 0, lock: -1 };
    this.applySmartAttack(p, dt); // 與 updatePlayer 相同的瞄準／移動計算，但不開火、不判定，只送輸入並做本地預測
    const byCam = this.camAim() || this.topAim();
    const d4 = this.topD4(); // 俯視的暗黑式（top-d4.js）
    if (!d4) this.d4Act = null;
    if (d4) {
      this.d4Input(p, dt);
      p.fpFace = !!this.d4Face;
    } else if (this.camAim()) {
      this.camAimInput(p, dt);
      p.fpFace = true;
    } else if (this.topAim()) {
      this.topAimInput(p, dt); // 俯視的面向游標（top-aim.js）
      p.fpFace = true;
    } else {
      p.fpFace = false;
      const ray = new THREE.Raycaster();
      ray.setFromCamera(
        new THREE.Vector2((this.mouse.x / innerWidth) * 2 - 1, -(this.mouse.y / innerHeight) * 2 + 1),
        this.camera,
      );
      const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -(p.pos.y + p.model.height * 0.5));
      ray.ray.intersectPlane(plane, this.mouseWorld) || this.mouseWorld.set(p.pos.x, p.pos.y, p.pos.z - 10);
      this.cursorDead(p);
      this.autoLock(p);
    }
    let cur = d4 ? !!this.d4Face : !byCam; // 俯視的傳統操作：瞄準點來自游標或右搖桿時機體面向它（player.js 的 updatePlayer）
    if (d4) {
      // 暗黑式：d4Input
    } else if (this.touchActive && byCam) this.padActive = true;
    else if (this.touchActive) {
      this.padActive = true;
      cur = false;
      if (!p.lock) {
        const dir =
          this.touchMove && this.touchMove.lengthSq() > 0.02
            ? this.touchMove.clone().normalize()
            : new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
        this.mouseWorld.copy(p.center()).addScaledVector(dir, 20);
      }
    } else if (byCam) {
      // 第一人稱／追尾：瞄準點就是準星；俯視的面向游標：topAimInput
    } else if (this.padAim && this.padAim.lengthSq() > 0.09) {
      this.mouseWorld.copy(p.center()).addScaledVector(this.padAim.clone().normalize(), 24);
      this.padAimT = 0.4;
    } else if (this.padAimT > 0) {
      this.padAimT -= dt;
    } else if (this.padActive && !p.lock) {
      const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      this.mouseWorld.copy(p.center()).addScaledVector(fwd, 20);
      cur = false;
    }
    if (this.ctrl.aim === 'auto' && !p.lock && !byCam && !d4) {
      const fwd = new THREE.Vector3(-Math.sin(p.yaw), 0, -Math.cos(p.yaw));
      this.mouseWorld.copy(p.center()).addScaledVector(fwd, 20);
      cur = false;
    }
    if (cur) p.fpFace = true;
    const aimR = this.chase ? this.mouseWorld.clone() : this.reticlePoint(p);
    this.aimRet = aimR;
    let aimPos = this.mouseWorld.clone();
    if (p.lock) {
      const d = p.lock.pos.distanceTo(p.pos);
      if (d < p.stats.lockRange) {
        aimPos = p.lock.center().addScaledVector(p.lock.vel, clamp(d / 95, 0, 0.9));
      }
    }
    p.setAim(aimPos);
    let wish = new THREE.Vector3(
      (this.act('right') ? 1 : 0) - (this.act('left') ? 1 : 0),
      0,
      (this.act('down') ? 1 : 0) - (this.act('up') ? 1 : 0),
    );
    if (wish.lengthSq() > 0) wish.normalize();
    if (this.padMove && this.padMove.lengthSq() > 0.04) {
      wish.copy(this.padMove);
      if (wish.length() > 1) wish.normalize();
    }
    if (this.touchMove && this.touchMove.lengthSq() > 0.02) {
      wish.copy(this.touchMove);
      if (wish.length() > 1) wish.normalize();
    }
    const mk = d4 ? this.d4InKey : this.meleeInKey(wish.x, wish.z); // 方向派生的按鍵方向（送給房主）
    if (d4)
      wish.copy(this.d4Wish); // 暗黑式：點擊移動的方向（世界座標）
    else if (this.moveRelOn() && wish.lengthSq() > 0) {
      const yy = this.moveYaw(p);
      const fwd = new THREE.Vector3(-Math.sin(yy), 0, -Math.cos(yy)),
        right = new THREE.Vector3(-fwd.z, 0, fwd.x);
      wish = fwd.multiplyScalar(-wish.z).add(right.multiplyScalar(wish.x)).normalize();
    }
    const qbHeld = this.act('qb');
    const qbEdge = qbHeld && !this._qbPrev;
    this._qbPrev = qbHeld;
    if (p.air) this.airInput(p, wish); // 空域：推力、橫移、機首方向（air.js；房主照 ai 處理）
    const jumpIn = this.act('jump') || !!(p.air && this.airStickG); // 空域：急轉彎
    if (this.kickEdge()) {
      p.kickQ = true; // 踢擊：自己先預測，判定在房主（kc＝按下次數）
      this._kc = ((this._kc || 0) + 1) & 255;
    }
    if (!p.melee.active) p.move(dt, wish, jumpIn, qbEdge, this.act('ab'), p.lock);
    else p.remoteUpdate(dt); // 預測（近戰中由主機主導）
    this.separateMechs(dt, [p, ...this.enemies, ...this.allies, ...this.players.filter((x) => x !== p)]);
    if (p.corr) {
      const k = Math.min(1, dt * 6);
      const dx = p.corr.x * k,
        dy = p.corr.y * k,
        dz = p.corr.z * k;
      p.pos.x += dx;
      p.pos.y += dy;
      p.pos.z += dz;
      p.corr.x -= dx;
      p.corr.y -= dy;
      p.corr.z -= dz;
      if (p.corr.lengthSq() < 0.0004) p.corr = null;
      if (p.hist)
        for (const h of p.hist) {
          h.p.x += dx;
          h.p.y += dy;
          h.p.z += dz;
        }
    }
    p.hist = p.hist || [];
    p.hist.push({ t: performance.now(), p: p.pos.clone() });
    if (p.hist.length > 90) p.hist.shift();
    let b = 0;
    if (this.act('fireR')) b |= 1;
    if (this.act('fireL')) b |= 2;
    if (this.act('backL')) b |= 4;
    if (this.act('backR')) b |= 8;
    const jHeld = jumpIn;
    if (jHeld) b |= 16;
    if (jHeld && !this._jPrev) this._jc = ((this._jc || 0) + 1) & 255; // 按下次數：短按不會在兩次輸入之間漏掉
    this._jPrev = jHeld;
    if (qbHeld) b |= 32;
    if (this.act('ab')) b |= 64;
    if (this.devNear && this.act('interact')) b |= 128; // 互動鍵（地圖互動裝置，devices.js）
    if (p.air && this.act('aam')) b |= 256; // 空域：空戰導彈
    const cs = [this.save.asm.c1, this.save.asm.c2].map((id) => ((this.save.items[id] || 0) > 0 ? id : null));
    return {
      t: 'in',
      // 2＝追尾（機體面向準星；有鎖定時光束對準目標）、3＝俯視的面向游標（機體面向準星；光束照俯視）、
      // 4＝俯視的傳統操作而且瞄準點來自游標／右搖桿（機體面向它；房主只看是不是 0，舊版房主也認得）
      fp: this.fp ? 1 : this.chase ? 2 : this.topAim() ? 3 : cur ? 4 : 0,
      mv: [+wish.x.toFixed(3), +wish.z.toFixed(3)],
      aim: [+aimPos.x.toFixed(2), +aimPos.y.toFixed(2), +aimPos.z.toFixed(2)],
      aimR: [+aimR.x.toFixed(2), +aimR.y.toFixed(2), +aimR.z.toFixed(2)],
      b,
      jc: this._jc || 0,
      kc: this._kc || 0, // 踢擊的按下次數（mech-kick.js）
      lock: p.lock ? p.lock.id : -1,
      kit: this.kitPressed ? 1 : 0,
      nx: this.ctrl.exec === 'off' ? 1 : 0, // 處決關閉（長按近戰＝一般近戰）
      ma: this.ctrl.meleeAssist === 'std' ? 1 : 0, // 近戰輸入輔助：標準（預設寬鬆）
      cm: this.ctrl.chargeMode === 'hold' ? 1 : 0, // 蓄力射擊：按住蓄力（預設連射累積充能）
      aro: this.ctrl.activeReload === 'off' ? 1 : 0, // 主動裝填關閉
      // 方向派生：'' 中立、f 前、b 後、l／r 側，後面加 ! ＝觸控的滑動
      mk: (mk.k === 's' ? (mk.side > 0 ? 'r' : 'l') : mk.k) + (mk.sw ? '!' : ''),
      // 空域：[推力, 橫移, 機首方向 x, y, z]（mp-host.js 的 hostAirInput）
      ai:
        p.air && p.airIn && p.airAim
          ? [
              +p.airIn.thr.toFixed(2),
              +p.airIn.side.toFixed(2),
              +p.airAim.x.toFixed(3),
              +p.airAim.y.toFixed(3),
              +p.airAim.z.toFixed(3),
            ]
          : undefined,
      ml: this.airMlIds(p), // 空域：MS-4／MS-8 鎖滿的目標（air.js）
      cs1: this.cs1Pressed ? 1 : 0,
      cs2: this.cs2Pressed ? 1 : 0,
      csIds: cs,
    };
  },
  clientEnd(d) {
    if (d.lv) return this.lvClientEnd(d); // 自訂關卡：沒有經驗與獎勵
    this.campC = null;
    this.campCk = null;
    this.campCkFree = null;
    this.state = 'result';
    const $ = (id) => document.getElementById(id);
    // 駕駛員經驗與熟練度由房主計算，各自寫入自己的存檔
    this.pilotRenderResult(this.pilotGrant(d.pvp ? 'pvp' : 'pve', d.xpBySlot && d.xpBySlot[this.net.me]));
    if (d.pvp) {
      const bonus = (d.bonusBySlot && d.bonusBySlot[this.net.me]) || 0;
      this.save.coam += bonus;
      this.writeSave();
      $('rTitle').textContent = '對戰結束 — ' + d.label;
      $('rRank').textContent = (d.winners || []).includes(this.net.me) ? 'WIN' : 'LOSE';
      $('resultGrid').innerHTML =
        d.rows.map((r) => `<span class="dim">${escHtml(r[0])}</span><span>${escHtml(r[1])}</span>`).join('') +
        `<span class="dim">本場獎勵</span><span>+${bonus.toLocaleString()}</span><span class="dim">SP 結餘</span><span>${this.save.coam.toLocaleString()}</span>`;
      $('btnResultOk').textContent = '返回大廳';
      this.clearMission();
      this.showScreen('result');
      return;
    }
    $('rTitle').textContent = d.title;
    $('rRank').textContent = d.rank;
    // 終章：房主的結局也記進自己的存檔（看過的結局），結果畫面之後一起看
    if (d.success && typeof d.ending === 'string' && ENDINGS[d.ending]) {
      const st = this.campStory();
      st.endings = st.endings || {};
      st.endings[d.ending] = (st.endings[d.ending] || 0) + 1;
      this.campEnding = d.ending;
      this.campEndingCycle = Math.max(1, Math.min(3, d.cycle | 0));
    }
    if (d.success) {
      d.bonus = Math.round(d.bonus * (1 + (this.player ? this.player.pmv('coam') : 0))); // 自己的「報酬交涉」
      this.save.coam += d.bonus;
      this.writeSave();
    }
    // 人員擊殺、載具擊毀是自己的，放在下方的戰果（舊版房主送來的那兩列略過）
    const rows = d.rows.filter((r) => r[0] !== '人員擊殺' && r[0] !== '載具擊毀');
    $('resultGrid').innerHTML =
      rows.map((r) => `<span class="dim">${escHtml(r[0])}</span><span>${escHtml(r[1])}</span>`).join('') +
      `<span class="dim">SP 結餘</span><span>${this.save.coam.toLocaleString()}</span>`;
    // 戰果：擊破與地圖物件的破壞是房主的計數（d.tl），人員、載具、取得是自己的（loot.js）
    $('rSpoils').innerHTML = this.spoilsHtml(d.tl && typeof d.tl === 'object' ? d.tl : null);
    $('btnResultOk').textContent = '返回大廳';
    this.showScreen('result');
  },
});
