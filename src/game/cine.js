// Game：過場動畫（開場、各章的開場／章末；劇本資料在 data/cine/）。遊戲內即時演算：
//  - 時間軸以配樂的 AudioContext 時間為準；3D 場景在開頭的載入畫面先建好並預熱（game/cine-prep.js），
//    來不及常駐的在換鏡頭時建，期間暫停音訊時鐘（畫面與聲音不脫節），不顯示「戰場準備中」
//  - 鏡頭（關鍵影格、跟拍、環繞、手持晃動、震動、變焦）、演員（遊戲的機甲實體，照劇本走位與開火，或交給 AI）、
//    模型演員（空降艙、Boss 模型、列車…照關鍵影格移動）、事件（音效、特效、字幕、字卡、閃白、慢動作）
//  - 場景：black（黑畫面）、space（render/cine-sets.js 的太空）、world（遊戲的地圖主題；各建在自己的群組裡常駐，換場景只切換顯示）
//  - 畫面：渲染風格＋過場的調色與景深、遮幅（2.39:1）、字幕、文字演出的字卡、HUD 畫布上的光暈與疊加效果
// state 'cine'；長按 Esc／Enter／空白鍵／手把 A、B、Start（觸控長按畫面）略過。多人不播。
import { SFX } from '../audio/audio.js';
import { usesAmmo } from '../data/parts.js';
import { clamp, lerp } from '../core/math.js';
import { drawStationWave } from '../render/portraits.js';
import { DS, MB, MS } from '../core/scale.js';
import { escHtml } from '../core/html.js';
import { CINES } from '../data/cine/index.js';
import { ACES, FOES } from '../data/foes.js';
import { AC_ROSTER, ENEMY_TYPES } from '../data/enemies.js';
import { lineExpr } from '../data/line-expr.js';
import { FACTIONS, SPEAKERS } from '../data/story.js';
import { MechEntity } from '../entities/mech-entity.js';
import { buildBossModel } from '../render/boss-models.js';
import { loadHangarAssets, loadPeopleAssets } from '../render/hangar-assets.js';
import { SPACE_SUN, buildCrashSite, buildPod, buildSpaceSet } from '../render/cine-sets.js';
import { PALETTES } from '../render/materials.js';
import { animateMech, buildMech } from '../render/mech-model.js';
import { buildHubRoom, hubRoomRich, tickHubRoom } from '../render/hub-room.js';
import { buildCastronOffice, tickCastronOffice } from '../render/cine-office.js';
import { buildAethericLab, tickAethericLab } from '../render/cine-lab.js';
import { buildSanctaStation } from '../render/cine-sancta.js';
import { buildVeerwellDispatch, tickVeerwellDispatch } from '../render/cine-veerwell.js';
import { buildCouncilChamber, tickCouncilChamber } from '../render/cine-council.js';
import { buildOrbitCore, tickOrbitCore } from '../render/cine-core.js';
import { revealDom } from '../render/textfx.js';
import {
  BC,
  FB,
  FL,
  FM,
  capsule,
  cross,
  hazard,
  loadBrandFonts,
  measure,
  slantTag,
  sticker,
} from '../render/cine-brand.js';
import { World } from '../world/world.js';
import { CINE_GRADE } from './constants.js';
import { CINE_EXPO, shotKey } from '../data/cine/exposure.js';
import { CINE_CROWD } from '../data/cine/crowd.js';
import { Game } from './game.js';

// 劇本的音效鍵 → AI 音效（docs/sfx-inventory/general.md 第 6-C 節）；事件自己的 ai 優先
const CINE_AI = {
  thud1: 'cine_hit',
  thud2: 'cine_hit',
  heavy: 'cine_heavy',
  glitch: 'cine_glitch',
  distant: 'cine_distant_war',
  alarm: 'cine_alarm',
  alarmBig: 'cine_alarm',
  bell: 'cine_bell',
  door: 'cine_hatch',
  boostUp: 'cine_mech_boost',
  thrBurst: 'cine_mech_boost',
  boom1: 'cine_hit',
  explode: 'cine_explosion',
};

const $ = (id) => document.getElementById(id);
const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const smooth = (x) => x * x * (3 - 2 * x);
const D2R = Math.PI / 180;
// live 的演出要放回的任務欄位（cineStage 與地圖的鏡頭會改的；cineKeepMission）
const CINE_KEEP = [
  'world',
  'worldTheme',
  'worldSeed',
  'player',
  'players',
  'enemies',
  'allies',
  'waves',
  'bosses',
  'boss',
  'isBossLevel',
  'missionT',
  'scaleHp',
  'scaleDmg',
  'bountyPops',
  'mpStats',
  'isClient',
];
// 新建的室內場景（room 的 kind）：[建模, 每格]
const ROOMS = {
  castron: [buildCastronOffice, tickCastronOffice],
  aetheric: [buildAethericLab, tickAethericLab],
  sancta: [buildSanctaStation, () => {}],
  veerwell: [buildVeerwellDispatch, tickVeerwellDispatch],
  council: [buildCouncilChamber, tickCouncilChamber],
  core: [buildOrbitCore, tickOrbitCore],
};
const SKIP_HOLD = 0.8; // 長按幾秒略過
// 字幕名牌的英文小字：陣營的簡稱（CASTRON…），沒有陣營時取名字裡的英文（顯示的名字已經是英文就不加）
function speakerEn(who, S, shown) {
  if (S.faction && FACTIONS[S.faction]) return FACTIONS[S.faction].short;
  const m = (S.name || '').match(/[A-Z][A-Z0-9-]{2,}/);
  return m && !shown.includes(m[0]) ? m[0] : '';
}
// **…** → <em>（其他照常跳脫）
const markEm = (s) =>
  s
    .split('**')
    .map((p, i) => (i % 2 ? `<em>${escHtml(p)}</em>` : escHtml(p)))
    .join('');
if (/[?&]test\b/.test(location.search)) window.__CINES = CINES; // 測試：放臨時的劇本

Object.assign(Game.prototype, {
  // 設定「劇情動畫」：on（預設）／off（改用原本的文字畫面）；多人與文字演出關閉時不播
  cineAllowed() {
    return (this.ctrl.cine || 'on') !== 'off' && !(this.net && this.net.role);
  },
  // 故事畫面的鍵（p1、i1_2、o1_2）有沒有對應的過場動畫
  cineFor(key) {
    return CINES[key] ? key : null;
  },
  // 配樂：第一次播放時以 <script> 載入 lib/cine-music.js（約 19 MB，不內嵌在遊戲的 HTML 裡）
  cineMusicLoad() {
    if (window.MECH_CORDON_MUSIC) return Promise.resolve(true);
    if (this.cineMusicP) return this.cineMusicP;
    this.cineMusicP = new Promise((res) => {
      const s = document.createElement('script');
      s.src = 'lib/cine-music.js';
      s.onload = () => res(!!window.MECH_CORDON_MUSIC);
      s.onerror = () => {
        this.cineMusicP = null;
        res(false);
      };
      document.head.appendChild(s);
      setTimeout(() => res(!!window.MECH_CORDON_MUSIC), 15000);
    });
    return this.cineMusicP;
  },
  // ---------- 播放 ----------
  // key：CINES 的鍵；done：播完或略過後呼叫；opt.ctx：給劇本產生器的資料（周目、抉擇）；opt.at：從第幾秒開始（測試）
  async cinePlay(key, done, opt = {}) {
    if (this.srvGate(() => this.cinePlay(key, done, opt))) return; // 伺服器預設組還在讀：讀完再進來（local-lib.js）
    const make = CINES[key];
    if (!make) return done && done();
    SFX.init();
    if (SFX.ctx && SFX.ctx.state === 'suspended') SFX.ctx.resume();
    // 對白的清晰度（game/voice.js 的 voiceMix）：過場中語音提高
    if (this.voiceMix) SFX.setVoiceBoost(this.voiceMix().boost);
    this.commClear && this.commClear();
    // live：在目前的戰場上拍（抉擇演出）：不清掉任務、遊戲暫停，播完回到原本的狀態
    if (!opt.live) this.clearMission();
    const def = make({ cycle: 1, choices: {}, ...(opt.ctx || {}) });
    if (!def) return done && done();
    const c = (this.cine = {
      key,
      def,
      done,
      live: !!opt.live,
      lib: !!opt.lib, // 過場動畫劇場（game/cine-lib.js）：控制列、暫停、跳鏡頭
      stand: opt.stand || null, // 劇場播抉擇的選前演出時代替目前戰場的地圖主題
      paused: false,
      prevState: this.state,
      t: opt.at || 0,
      t0: 0,
      started: false,
      shot: -1,
      setKey: '',
      set: null,
      sets: new Map(), // 常駐的 3D 場景（鍵＝場景的 JSON；game/cine-prep.js）
      hold: false, // 換鏡頭時建場景中：時鐘停住
      actors: new Map(),
      fired: new Set(),
      shake: 0,
      slow: 0,
      slowK: 1,
      flash: null,
      skipT: 0,
      hintT: 0,
      subT: 0,
      look: new THREE.Vector3(),
      music: [],
      musicOk: false,
      P: { ...this.styleP },
      cam0: { fov: this.camera.fov, near: this.camera.near, far: this.camera.far },
    });
    // live 的演出裡也有別的地圖的鏡頭（最後的抉擇 x_c6_pre 的方舟）：那一鏡的 cineStage 會換掉戰場、清掉玩家，
    // 所以先記下目前的戰場，回到 live 的鏡頭與播完時放回去（不然播完玩家是 null、站不進出口）
    if (c.live) c.keep = this.cineKeepMission();
    this.state = 'cine';
    this.showScreen('cineScr');
    this.cineUi(true);
    if (this.cineLibUi) this.cineLibUi(c);
    $('cineFade').style.background = '#000';
    $('cineFade').style.opacity = 1;
    $('cineLoad').classList.add('on');
    // 配樂與字型：最多等 4 秒（沒有配樂也照樣播）
    // 人物（lib/people-assets.js 與格納庫的素材）：和配樂一起等；沒等到時人物改用程式的小人
    const ppl = Promise.all([
      loadPeopleAssets(),
      loadHangarAssets(),
      this.cine2dPreload(def),
      loadBrandFonts(),
    ]);
    const load = Promise.all([this.cineMusicLoad(), ppl]).then(async ([has]) => {
      if (!has) return false;
      const names = [...new Set(def.music.map((m) => m.track))];
      await Promise.all(names.map((n) => SFX.musicDecode(n, window.MECH_CORDON_MUSIC[n])));
      return true;
    });
    // 等太久（電腦慢、網路慢）就先開始播；配樂好了再從目前的時間接上
    load.then((has) => {
      c.musReady = has;
      if (has && this.cine === c && c.started && !c.musicOk) {
        c.musicOk = true;
        this.cineMusic(c.t);
      }
    });
    const ok = await Promise.race([
      load,
      new Promise((r) => setTimeout(() => r(false), this.cineTest ? 1500 : 6000)),
    ]);
    if (this.cine !== c) return; // 等待中被略過
    // 3D 場景與演員先建好、預熱，台詞的語音先解碼（game/cine-prep.js）
    await this.cinePrep(c);
    if (this.cine !== c) return;
    // 載入畫面底下再等 3 格：預熱排進顯示卡的工作（著色器的連結、貼圖上傳）在第一次把畫面合成出來時才整批做完，
    // 以前會落在開始播放的第一格（卡 0.25～0.75 秒，2026-11-29 量的）；在這裡等掉，開始之後第一格約 20 ms
    for (let i = 0; i < 3 && this.cine === c; i++)
      await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
    if (this.cine !== c) return;
    $('cineLoad').classList.remove('on');
    c.musicOk = ok || !!c.musReady;
    this.cineStartClock(c.t);
  },
  // 從第 t 秒開始：配樂依 ctx 時間排程
  cineStartClock(t) {
    const c = this.cine;
    SFX.musicStop(0.05);
    c.music = [];
    const ctx = SFX.ctx;
    c.clockAudio = !!(ctx && ctx.state === 'running' && !this.cineTest);
    c.t = t;
    c.real0 = performance.now() / 1000;
    c.tBase = t;
    if (ctx) c.t0 = ctx.currentTime - t;
    this.cineMusic(t);
    c.started = true;
    c.fired = new Set();
    // 跳時間（劇場的跳鏡頭、cineSeek）：目前鏡頭的掛勾先收掉
    if (c.shot >= 0) this.cineHookCall(c.def.shots[c.shot], 'exit');
    c.shot = -1;
    this.cineStartReset(c);
  },
  // 配樂：從第 t 秒開始依 ctx 時間排程（c.t0＝第 0 秒的 ctx 時間）
  cineMusic(t) {
    const c = this.cine,
      ctx = SFX.ctx;
    if (ctx && c.musicOk)
      for (const m of c.def.music) {
        const at = c.t0 + m.at;
        const off = Math.max(0, t - m.at) + (m.off || 0);
        const h = SFX.musicPlay(m.track, at, off, m.vol == null ? 1 : m.vol, t > m.at ? 0.3 : m.fadeIn || 0);
        if (h && m.fadeOut) SFX.musicFadeAt(h, c.t0 + m.fadeOut[0], m.fadeOut[1]);
        if (h) c.music.push(h);
      }
  },
  cineStartReset(c) {
    // 跳時間：清掉字幕、機器文字與字卡
    c.subUntil = c.sysUntil = 0;
    c.bub = null;
    c.s2 = null;
    $('cineSub').classList.remove('on');
    if (this.voiceStop) this.voiceStop();
    $('cineSys').innerHTML = '';
    c.bcards = null;
  },
  // 測試用：全部的劇本產生一次（ctx：{ cycle, choices }），回傳 [{ k, n 鏡頭數, dur }]
  cineDefs(ctx) {
    return Object.keys(CINES).map((k) => {
      const d = CINES[k]({ cycle: 1, choices: {}, ...(ctx || {}) });
      return {
        k,
        n: d ? d.shots.length : 0,
        dur: d ? d.dur : 0,
        subs: d ? d.shots.reduce((a, s) => a + (s.ev || []).filter((e) => e.sub).length, 0) : 0,
      };
    });
  },
  // 測試用：跳到第 t 秒
  cineSeek(t) {
    if (!this.cine) return;
    this.cineStartClock(t);
  },
  cineEnd(skipped) {
    const c = this.cine;
    if (!c) return;
    if (c.shot >= 0) this.cineHookCall(c.def.shots[c.shot], 'exit');
    this.cine = null;
    SFX.musicStop(skipped ? 0.25 : 1.2);
    SFX.musicDuckReset();
    SFX.setVoiceBoost(1);
    if (c.hold && SFX.ctx && SFX.ctx.state === 'suspended') SFX.ctx.resume();
    if (skipped && this.voiceStop) this.voiceStop();
    SFX.loopSet('cine', 'engineLoop', 0);
    if (!c.live) SFX.stopLoops();
    this.cineClearSet(c);
    this.cineSetsDispose(c); // 常駐的場景（game/cine-prep.js）
    if (c.live) this.cineBackMission(c); // 目前的戰場放回去（live 的演出裡有別的地圖的鏡頭時）
    this.cineUi(false);
    this.cine2dClear();
    const cam = this.camera;
    cam.fov = c.cam0.fov;
    cam.near = c.cam0.near;
    cam.far = c.cam0.far;
    cam.up.set(0, 1, 0);
    cam.updateProjectionMatrix();
    this.camExtra = 0;
    this.stylePipe.rebase();
    this.stylePipe.resetHistory();
    this.hctx.clearRect(0, 0, innerWidth, innerHeight);
    const cv = $('cineCv');
    if (cv) cv.getContext('2d').clearRect(0, 0, cv.width, cv.height);
    this.state = c.live ? c.prevState : 'title';
    if (c.live) {
      this.showScreen('');
      this.lastT = performance.now();
    }
    if (c.done) c.done(skipped);
  },
  cineUi(on) {
    const el = $('cineScr');
    if (!el) return;
    el.classList.toggle('on', on);
    $('cineSub').classList.remove('on');
    $('cineSys').innerHTML = '';
    $('cineSkip').classList.remove('on');
    el.classList.remove('lib');
    $('cineCtl').classList.remove('on');
    if (!on) {
      $('cineFade').style.opacity = 0;
      $('cineLoad').classList.remove('on');
    }
  },
  // ---------- 場景 ----------
  cineClearSet(c) {
    for (const a of c.actors.values()) if (!a.live) this.cineDropActor(a);
    c.actors.clear();
    const set = c.set;
    if (set && set.extra) for (const o of set.extra) this.scene.remove(o);
    if (set) set.extra = [];
    if (set && set.root) set.root.visible = false; // 常駐的場景：只藏起來（game/cine-prep.js）
    // 不是常駐的（已經從 c.sets 拿掉）：整個釋放
    if (set && set.root && c.sets.get(set.key) !== set) this.cineSetFree(set);
    c.set = null;
    c.setKey = '';
    if (c.live) return; // 目前的戰場：任務保留
    this.world = null; // 常駐的地圖不讓 clearMission 釋放
    this.clearMission();
  },
  // 劇場播選前演出（沒有目前的戰場）：換成那個抉擇的地圖，主角與出口由 cineStandIn 擺
  cineSetSpec(c, S) {
    S = S || { k: 'black' };
    if (S.k === 'live' && !c.live)
      return { k: 'world', theme: c.stand || 'industrial', clear: 30, standIn: true };
    return S;
  },
  cineBuildSet(c, S) {
    S = this.cineSetSpec(c, S);
    const key = JSON.stringify(S);
    if (key === c.setKey && c.set) return;
    this.cineClearSet(c);
    let set = c.sets.get(key);
    if (!set) {
      set = this.cineMakeSet(c, S);
      if (set.root) c.sets.set(key, set);
    }
    this.cineUseSet(c, set);
  },
  // 建場景的幾何（地圖、太空），放在自己的群組 root 裡；光線、鏡頭、聲音在 cineUseSet
  cineMakeSet(c, S) {
    const key = JSON.stringify(S);
    // k：劇本座標的倍率（三倍高改版：劇本照舊尺度寫；目前的戰場 live 也是）
    const set = {
      key,
      spec: S,
      anchor: new THREE.Vector3(),
      extra: [],
      k: S.k === 'black' || S.k === 'room' ? 1 : DS, // 室內（room）照公尺寫，不乘倍率
      root: null,
    };
    if (S.k === 'space') {
      set.root = new THREE.Group();
      this.scene.add(set.root);
      set.space = buildSpaceSet(set.root);
      set.space.station.group.scale.multiplyScalar(set.k); // 軌道站跟著放大（劇本的 st 座標照舊）
      if (S.coral != null) set.space.pu.coral.value = S.coral;
    } else if (S.k === 'room') {
      // 室內：作戰室的指揮室模型（render/hub-room.js），當委託方的辦公室、指揮室；原點＝桌子的中心
      set.root = new THREE.Group();
      this.scene.add(set.root);
      const RB = ROOMS[S.kind];
      if (RB) {
        // 新建的室內（render/cine-office.js 霍斯特的辦公室、cine-lab.js 艾瑟立克的研究所）：程式模型、共用的倒角幾何不釋放
        set.office = RB[0]();
        set.officeTick = RB[1];
        set.keepGeo = true;
        set.root.add(set.office);
        return set;
      }
      const R = (set.room = buildHubRoom(Object.values(FACTIONS).map((f) => [f.color, f.short[0], f.short])));
      if (S.echo === false) R.echo.visible = false;
      // 設施的招牌（機甲庫、存檔…）：借用成別的地方時藏起來
      if (S.signs === false)
        R.root.traverse((o) => {
          const m = o.material;
          if (o.isMesh && m && !Array.isArray(m) && m.map && m.map.userData && m.map.userData.sign)
            o.visible = false;
        });
      hubRoomRich(R);
      set.root.add(R.root);
    } else if (S.k === 'world') {
      set.root = new THREE.Group();
      this.scene.add(set.root);
      // World 的 scene 參數是這個群組：地圖的網格、水面、天氣都在裡面，換場景時整個藏起來
      const w = (set.world = new World(set.root, S.theme, S.seed || 7001, 3, null, {
        variant: S.variant || undefined,
        tod: S.tod || '',
        rail: !!S.rail,
        road: !!S.road,
        bounded: true, // 過場的地圖照舊有邊界（鏡位是照原本的地圖排的；docs/torus-map-design.md）
        zone: 'full',
        noMerge: true, // 常駐好幾張地圖：地圖物件不合併（world.js）
      }));
      // 鐵路對齊：原點放在鐵路上、局部 +X 沿著鐵路
      if (S.align === 'rail' && w.corridor) {
        const p = w.corridorPoint(-w.trackS * 0.25, 0),
          d = w.corridorDir(-w.trackS * 0.25);
        set.anchor.copy(p);
        set.yaw = Math.atan2(-d.y, d.x); // d 是 XZ 平面的 Vector2（y＝z）
      } else {
        const k = set.k;
        const a = this.cineSpot(
          w,
          (S.anchor || [0, 0]).map((v) => v * k),
          (S.clear || 22) * k,
        );
        set.anchor.set(a.x, w.terrainHeight(a.x, a.z), a.z);
      }
    }
    return set;
  },
  // 切換到這個場景：顯示它的群組（其他的藏起來）、光線、鏡頭、聲音、演員要用的任務狀態
  cineUseSet(c, set) {
    for (const s of c.sets.values()) if (s.root) s.root.visible = s === set;
    if (set.root) set.root.visible = true;
    c.set = set;
    c.setKey = set.key;
    const S = set.spec;
    const cam = this.camera;
    if (S.k === 'live') {
      // 目前的戰場：原點＝玩家，玩家是演員 'player'（不受劇本控制、播完不移除）
      this.cineBackMission(c); // 前面有別的地圖的鏡頭：放回目前的戰場
      const p = this.player;
      if (p) {
        set.anchor.copy(p.pos);
        c.actors.set('player', { id: 'player', e: p, spec: {}, pup: {}, live: true, t0: 0, si: 0 });
      }
      cam.updateProjectionMatrix();
      this.stylePipe.resetHistory();
      return;
    }
    if (S.k === 'space') {
      this.scene.background = new THREE.Color(0x000000);
      this.scene.fog = null;
      this.hemi.color.set(0x8090a0);
      this.hemi.groundColor.set(0x101418);
      this.hemi.intensity = 0.34;
      this.sun.color.set(0xfff4e6);
      this.sun.intensity = 1.6;
      cam.near = 1 * set.k;
      cam.far = 9000 * set.k;
      SFX.ambStop();
      SFX.setReverb(3.5, 0.18);
    } else if (S.k === 'room') {
      // 室內：窗外是夜色（S.sky），主光（S.key 顏色、S.keyI）、補光弱；殘響短
      this.scene.background = new THREE.Color(S.sky || 0x05070b);
      this.scene.fog = null;
      this.hemi.color.set(S.hemi || 0x7080a0);
      this.hemi.groundColor.set(S.hemiG ?? 0x0c0a08); // 地面色：朝下的面（帳篷的內側、天花板）吃到的補光
      this.hemi.intensity = S.hemiI ?? 0.35;
      this.sun.color.set(S.key || 0xffb070);
      this.sun.intensity = S.keyI ?? 1.1;
      cam.near = 0.05;
      cam.far = S.far || 200;
      SFX.ambStop();
      SFX.setReverb(0.8, 0.12);
    } else if (S.k === 'world') {
      const w = (this.world = set.world);
      this.worldTheme = S.theme;
      this.worldSeed = S.seed || 7001;
      w.applyLight(this);
      // 夜景的補光（docs/cine-redesign-design.md 第十一節「亮度」）：天光改成藍色調並加強、太陽當月光（冷白、不太弱）；
      // 車頭燈由 cineVehTick 用特效點光照地面
      c.night = w.tod === 'night' || !!(w.theme && w.theme.noTod && !w.theme.roof);
      if (c.night) {
        this.hemi.color.set(0x7088b8);
        this.hemi.intensity = Math.max(this.hemi.intensity, 0.62);
        this.sun.color.set(0xb0c4ff);
        this.sun.intensity = Math.max(this.sun.intensity, 0.95);
      }
      const L = S.light;
      if (L) {
        if (L.sky) this.scene.background = new THREE.Color(L.sky);
        if (L.fog && this.scene.fog) this.scene.fog.color.set(L.fog);
        if (L.near && this.scene.fog) this.scene.fog.near = L.near;
        if (L.far && this.scene.fog) this.scene.fog.far = L.far;
        if (L.sun) this.sun.color.set(L.sun);
        if (L.sunI != null) this.sun.intensity = L.sunI;
        if (L.hemi) this.hemi.color.set(L.hemi);
        if (L.hemiI != null) this.hemi.intensity = L.hemiI;
      }
      cam.near = 0.5 * set.k;
      cam.far = (S.far || 700) * set.k;
      this.audioScene();
      if (this.isClient !== false) this.isClient = false;
      this.cineStage();
      if (S.standIn && this.cineStandIn) this.cineStandIn(c, set);
    } else {
      this.scene.background = new THREE.Color(0x000000);
      this.scene.fog = null;
      SFX.ambStop();
      // 黑畫面也可能拍近距離的人物（駕駛員的手）：近裁切面不能沿用戰場的
      cam.near = 0.05;
      cam.far = 2000;
    }
    cam.updateProjectionMatrix();
    this.stylePipe.rebase();
    this.stylePipe.resetHistory();
  },
  // live 的演出：記下／放回目前的戰場（cineStage 會改的欄位＋地圖）
  cineKeepMission() {
    const k = {};
    for (const f of CINE_KEEP) k[f] = this[f];
    k.spawnReg = this.net && this.net.spawnReg;
    return k;
  },
  cineBackMission(c) {
    const k = c.keep;
    if (!k || (this.world === k.world && this.player === k.player)) return;
    for (const f of CINE_KEEP) this[f] = k[f];
    if (this.net) this.net.spawnReg = k.spawnReg;
    if (this.world) {
      this.world.applyLight(this);
      this.audioScene();
    }
  },
  // 演員要用的任務狀態（和實驗室相同的最小集合）
  cineStage() {
    this.net.spawnReg = {};
    this.mpStats = { 0: { kills: 0, dmg: 0, rev: 0, taken: 0, xp: 0, pf: {} } };
    this.enemies = [];
    this.allies = [];
    this.players = [];
    this.waves = [];
    this.bosses = [];
    this.boss = null;
    this.isBossLevel = false;
    this.missionT = 0;
    this.scaleHp = 1;
    this.scaleDmg = 1;
    this.bountyPops = [];
    this.player = null;
  },
  // 找一塊平坦、沒有障礙物的空地當這個場景的原點
  cineSpot(w, at, R) {
    const ok = (x, z) => {
      if (Math.abs(x) > w.lim - 6 * DS || Math.abs(z) > w.lim - 6 * DS) return false;
      if (w.isVoid && w.isVoid(x, z)) return false;
      const h0 = w.terrainHeight(x, z);
      for (let a = 0; a < 8; a++) {
        const r = R * 0.8,
          px = x + Math.cos(a * 0.785) * r,
          pz = z + Math.sin(a * 0.785) * r;
        if (Math.abs(w.terrainHeight(px, pz) - h0) > 2.5 * DS) return false;
      }
      return !w.obstacles.some((o) =>
        o.kind === 'box'
          ? Math.abs(x - o.x) < o.w / 2 + R * 0.6 && Math.abs(z - o.z) < o.d / 2 + R * 0.6
          : Math.hypot(x - o.x, z - o.z) < (o.r || 2) + R * 0.6,
      );
    };
    // 找不到那麼大的空地時逐步縮小半徑
    const R0 = R;
    for (const k of [1, 0.75, 0.5, 0.3]) {
      R = R0 * k;
      for (let i = 0; i < 400; i++) {
        const r = i * 0.9 * DS,
          a = i * 2.4;
        const x = at[0] + Math.cos(a) * r,
          z = at[1] + Math.sin(a) * r;
        if (ok(x, z)) return { x, z };
      }
    }
    return { x: at[0], z: at[1] };
  },
  // ---------- 座標 ----------
  // 點的寫法：[x, y, z]（相對場景原點）、{ a: 演員, o: [x, y, z], loc: 依演員朝向, at: 'c'|'base'|'head' }、
  // { g: [x, z], h }（貼地，h＝離地高度）
  cinePt(p, out = new THREE.Vector3()) {
    const c = this.cine;
    const A = (c.set && c.set.anchor) || new THREE.Vector3();
    const yaw = (c.set && c.set.yaw) || 0;
    const K = (c.set && c.set.k) || 1; // 劇本座標的倍率
    // 場景的局部座標（可能沿鐵路旋轉）→ 世界
    const rx = (x, z) => (yaw ? x * Math.cos(yaw) + z * Math.sin(yaw) : x),
      rz = (x, z) => (yaw ? -x * Math.sin(yaw) + z * Math.cos(yaw) : z);
    if (!p) return out.copy(A);
    if (Array.isArray(p))
      return out.set(A.x + rx(p[0] * K, p[2] * K), A.y + p[1] * K, A.z + rz(p[0] * K, p[2] * K));
    if (p.ex !== undefined) {
      // 目前戰場的出口（抉擇演出）
      const exs = (c.set && c.set.exits) || (this.camp && this.camp.exits);
      const ex = exs && exs[p.ex];
      out.copy(ex ? ex.pos : A);
      if (p.o) out.add(V(p.o).multiplyScalar(K));
      return out;
    }
    if (p.st) {
      // 軌道站的局部座標（太空場景）
      const st = c.set && c.set.space && c.set.space.station.group;
      out.set(p.st[0], p.st[1], p.st[2]);
      if (st) {
        st.updateMatrixWorld();
        out.applyMatrix4(st.matrixWorld);
      }
      return out;
    }
    if (p.g) {
      const x = A.x + rx(p.g[0] * K, p.g[1] * K),
        z = A.z + rz(p.g[0] * K, p.g[1] * K);
      return out.set(x, (this.world ? this.world.terrainHeight(x, z) : A.y) + (p.h || 0) * K, z);
    }
    if (p.a) {
      const ac = c.actors.get(p.a);
      if (!ac) return out.copy(A);
      let base, ay;
      if (ac.e) {
        const e = ac.e;
        base = p.at === 'base' ? e.pos.clone() : e.center();
        if (p.at === 'head') base.y = e.pos.y + (e.model.height || 4) * 0.92 * (e.scale || 1);
        ay = e.yaw;
      } else {
        base = (p.at === 'base' && ac.hum ? ac.obj : ac.head || ac.obj).getWorldPosition(new THREE.Vector3());
        ay = ac.hum && ac.hum[0] ? ac.hum[0].yaw : ac.obj.rotation.y;
      }
      const o = p.o ? V(p.o).multiplyScalar(K) : new THREE.Vector3();
      o.applyAxisAngle(new THREE.Vector3(0, 1, 0), p.loc ? ay : yaw);
      return out.copy(base).add(o);
    }
    return out.copy(A);
  },
  // ---------- 每格 ----------
  cineTick(dt) {
    const c = this.cine;
    if (!c) return;
    this.cineInput();
    if (!this.cine) return;
    if (!c.started) {
      this.renderer.setClearColor(0x000000);
      this.renderer.clear();
      return;
    }
    if (c.hold) return; // 換鏡頭時建場景中（game/cine-prep.js）：時鐘停住、畫面停在上一格
    // 時間：配樂的 AudioContext 時間（卡住後畫面直接跳過去）；測試時用實際時間×速度
    if (c.paused) {
      // 劇場暫停：時間不動
    } else if (c.clockAudio && SFX.ctx && SFX.ctx.state === 'running') c.t = SFX.ctx.currentTime - c.t0;
    else c.t = c.tBase + (performance.now() / 1000 - c.real0) * (this.cineTest || 1); // 沒有配樂時：實際經過的時間（測試可加速）
    const t = c.t;
    const def = c.def;
    if (t >= def.dur) return this.cineEnd(false);
    // 目前的鏡頭
    let si = 0;
    for (let i = 0; i < def.shots.length; i++) if (def.shots[i].at <= t) si = i;
    if (si !== c.shot) {
      // 下一鏡的場景沒有常駐（記憶體不夠時）：暫停時鐘建好再進去（game/cine-prep.js）
      if (this.cineNeedHold(c, def.shots[si])) return this.cineHoldBuild(c, def.shots[si]);
      this.cineEnterShot(si);
      this.cineSetGc(c, si); // 之後不會再用到的場景釋放
    }
    const S = def.shots[si];
    const lt = t - S.at;
    // 事件
    const evs = S.ev || [];
    for (let i = 0; i < evs.length; i++) {
      const id = si + ':' + i;
      if (evs[i].t <= lt && !c.fired.has(id)) {
        c.fired.add(id);
        // 晚太多（卡住或跳過）的音效與特效不補播，字幕與動作照樣執行
        const late = lt - evs[i].t > 0.6 && (evs[i].sfx || evs[i].fx || evs[i].boom);
        if (!late) this.cineEvent(evs[i], S);
      }
    }
    // 慢動作只影響模擬（鏡頭與配樂照常）
    if (c.slow > 0) {
      c.slow -= dt;
      if (c.slow <= 0) c.slowK = 1;
    }
    let sdt = c.paused ? 0 : Math.min(dt, 0.05) * c.slowK;
    // 一拍二（S.koma＝每個姿勢停幾格，以 24 格／秒算）：演員、模擬、特效累積到一格才一起前進，
    // 鏡頭照常每格移動——日本動畫的「3D 但像手繪」的關鍵（docs/cinematics.md 的「動畫的鏡頭」）
    let step = true;
    if (S.koma && sdt > 0) {
      c.komaAcc = (c.komaAcc || 0) + sdt;
      if (c.komaAcc < S.koma / 24) step = false;
      else {
        sdt = Math.min(c.komaAcc, 0.15);
        c.komaAcc = 0;
      }
    }
    if (step) {
      this.cineActors(sdt, t);
      this.cineSim(sdt);
    }
    this.cineCamera(S, lt, c.paused ? 0 : dt);
    if (c.set && c.set.space) c.set.space.update(t, this.camera);
    if (c.set && c.set.room) tickHubRoom(c.set.room, dt, t); // 室內的燈條、轉動的東西
    if (c.set && c.set.office) c.set.officeTick(c.set.office, t);
    this.cineOverlay(S, lt, dt);
    this.cineAheadTick(c); // 下一個沒有常駐的場景提前建（game/cine-prep.js）
    if (c.lib) this.cineLibTick(c);
    SFX.setListenerCam(this.camera);
    // 各章的掛勾（game/cine-c<章>.js）：S.hook＝每格（'tick'），S.render＝取代一般的渲染（分割畫面、電視牆…）
    this.cineHookCall(S, 'tick', lt, dt);
    const R = S.render && this['cineRender_' + S.render];
    if (R) R.call(this, S, lt, dt);
    else this.renderMain();
    // 2D 舞台（game/cine-2d.js）：在 3D 之後畫，live 的格子拿得到這一格的畫面
    this.cine2dDraw(S, lt, dt);
  },
  // 鏡頭的掛勾：S.hook 可以是字串或陣列，呼叫 this['cineHook_' + 名稱](S, phase, lt, dt)；phase＝enter／tick／exit
  cineHookCall(S, phase, lt, dt) {
    if (!S || !S.hook) return;
    for (const n of [].concat(S.hook)) {
      const h = this['cineHook_' + n];
      if (h) h.call(this, S, phase, lt || 0, dt || 0);
    }
  },
  cineEnterShot(si) {
    const c = this.cine,
      S = c.def.shots[si];
    const prev = c.shot;
    if (prev >= 0 && prev !== si) this.cineHookCall(c.def.shots[prev], 'exit');
    c.shot = si;
    const key0 = c.setKey;
    this.cineBuildSet(c, S.set || { k: 'black' });
    // 場景剛建好（或時間跳過了前面的鏡頭）：同一個場景前面幾鏡的演員也要補上
    const shots = c.def.shots;
    const sk = JSON.stringify(S.set || { k: 'black' });
    if (c.setKey !== key0 || si !== prev + 1) {
      let j = si;
      while (j > 0 && JSON.stringify(shots[j - 1].set || { k: 'black' }) === sk) j--;
      const live = new Map();
      for (let k = j; k < si; k++) {
        for (const id of shots[k].drop || []) live.delete(id);
        for (const a of shots[k].actors || []) live.set(a.id, [a, shots[k].at]);
      }
      for (const id of S.drop || []) live.delete(id);
      for (const [id, [spec, at]] of live) if (!c.actors.has(id)) this.cineAddActor(spec, at);
    }
    // 演員：drop 的移除；新的加入（同一個場景、同 id 的沿用）
    for (const id of S.drop || []) {
      const a = c.actors.get(id);
      if (a) this.cineDropActor(a);
      c.actors.delete(id);
    }
    for (const spec of S.actors || []) if (!c.actors.has(spec.id)) this.cineAddActor(spec, S.at);
    c.P = { ...this.styleP, ...CINE_GRADE, ...(c.def.grade || {}), ...(S.grade || {}) };
    // 亮度：量過的曝光補正（data/cine/exposure.js；暗的 3D 鏡頭調到看得清楚）；cineExpoTest＝量測時的覆寫
    const xk = shotKey(S);
    c.xk = xk;
    // 倍率在 renderMain 套用（地圖的調色還會經過 styleThemed 的依地圖覆寫，覆寫裡也有曝光）
    c.xm = (this.cineExpoTest && this.cineExpoTest[xk]) || (!S.dark && CINE_EXPO[xk]) || 1;
    // 自動的人與載具（data/cine/crowd.js）：上一鏡的拿掉、這一鏡的加上
    for (const id of c.autoIds || []) {
      const a = c.actors.get(id);
      if (a) this.cineDropActor(a);
      c.actors.delete(id);
    }
    c.autoIds = [];
    const crowd = S.crowd === false ? null : (this.cineCrowdTest || CINE_CROWD)[xk];
    for (const [i, spec] of (crowd || []).entries()) {
      const sp = { ...spec, id: `auto${i}_${spec.id || ''}` };
      this.cineAddActor(sp, S.at);
      c.autoIds.push(sp.id);
    }
    // 室內（room）：天空用場景的背景色（窗外的夜色），不畫風格的天空與雲
    if (S.set && S.set.k === 'room') Object.assign(c.P, { sky: 'theme', dust: 0, fogColorK: 0, hfog: 0 });
    if (S.set && S.set.k === 'space') {
      Object.assign(c.P, { sky: 'theme', dust: 0, fogColorK: 0, hfog: 0, ssao: 0 });
      // 太陽方向可以每一鏡不同（S.sun）
      if (c.set.space) c.set.space.pu.sunDir.value.copy(S.sun ? V(S.sun).normalize() : SPACE_SUN);
    }
    if (!S.set || S.set.k === 'black') c.P.mblur = false;
    if (S.cam && S.cam.fog) this.camExtra = S.cam.fog;
    else this.camExtra = 0;
    c.cut = prev !== si;
    this.stylePipe.resetHistory();
    if (prev !== si) this.cineHookCall(S, 'enter');
  },
  // ---------- 演員 ----------
  cineAddActor(spec, shotAt) {
    // 互動小品：展開成子演員（game/cine-scene.js）
    if (spec.k === 'scene') return this.cineSceneAdd(spec, shotAt);
    const c = this.cine;
    const A = {
      id: spec.id,
      spec,
      t0: shotAt,
      si: 0,
      pup: { goal: null, aim: null, fire: {}, hover: false, ab: false },
    };
    const p0 = spec.p || (spec.keys && spec.keys[0].p) || [0, 0, 0];
    const parent = spec.parent === 'station' && c.set && c.set.space ? c.set.space.station.group : null;
    const pos = parent
      ? V(p0)
      : this.cinePt(p0.length === 2 ? { g: p0, h: spec.h || 0 } : p0, new THREE.Vector3());
    A.parent = parent;
    const fyaw = (c.set && c.set.yaw) || 0;
    // 載具（game/cine-scene.js、render/cine-vehicles.js）
    if (spec.k === 'veh') {
      this.cineVehAdd(A, spec, pos, fyaw);
      c.actors.set(spec.id, A);
      return A;
    }
    // 人物（game/cine-people.js）：一個人或一群人
    if (spec.k === 'human' || spec.k === 'people') {
      this.cineHumAdd(A, spec, pos);
      c.actors.set(spec.id, A);
      return A;
    }
    if (
      spec.k === 'model' ||
      spec.k === 'pod' ||
      spec.k === 'crash' ||
      spec.k === 'worm' ||
      spec.k === 'train'
    ) {
      let obj;
      if (spec.k === 'pod') {
        A.pod = buildPod();
        obj = A.pod.group;
        if (!parent) obj.scale.multiplyScalar(c.set.k);
      } else if (spec.k === 'crash') {
        const cs = buildCrashSite();
        A.pod = cs.pod;
        obj = cs.group;
        obj.scale.multiplyScalar(c.set.k);
      } else if (spec.k === 'worm') {
        obj = new THREE.Group();
        const pal = PALETTES[spec.pal || 'boss'] || PALETTES.enemy;
        const SK = (spec.scale || 1) * c.set.k;
        const head = buildBossModel('worm', pal, SK);
        A.head = head.group;
        A.segs = [];
        for (let i = 0; i < (spec.n || 9); i++) {
          const s = buildBossModel('joint', pal, SK * 1.5 * (1 - i * 0.035));
          A.segs.push(s.group);
          this.scene.add(s.group);
        }
        obj.add(A.head);
        A.trail = [];
      } else if (spec.k === 'train') {
        obj = new THREE.Group();
        const pal = PALETTES[spec.pal || 'boss'] || PALETTES.enemy;
        const keys = ['loco', 'car_aa', 'car_ms', 'car_lz', 'car_mine'];
        keys.forEach((k, i) => {
          const m = buildBossModel(k, pal, (spec.scale || 1) * c.set.k);
          m.group.position.z = i * 9.6 * (spec.scale || 1) * c.set.k;
          obj.add(m.group);
        });
      } else {
        // ace：具名 AC 的組裝與配色（data/foes.js 的 ACES；每次組裝不同的 OXIDE 在同一段過場裡固定一組）
        const R = spec.ace && ACES[spec.ace];
        let asm = spec.asm;
        if (!asm && R) {
          c.aceAsm = c.aceAsm || {};
          asm = R.asm || (c.aceAsm[spec.ace] = c.aceAsm[spec.ace] || this.foeRandomAsm());
        }
        const m = spec.mech
          ? buildMech(
              asm || this.save.asm,
              PALETTES[spec.pal || (R && R.pal)] || PALETTES.player,
              ((spec.scale || 1) * (parent ? 1 : c.set.k)) / MB, // 機甲的建模尺寸是新尺度
              {
                // 玩家配色＝玩家的機甲，其他（AEGIS、委託方的代表機、宿敵）照電腦 AC 的規則用內建預設機甲
                source: this.mechSource
                  ? this.mechSource(spec.pal === 'player' ? { team: 'player', slot: 0 } : {})
                  : null,
              },
            )
          : buildBossModel(
              spec.key,
              PALETTES[spec.pal || 'boss'] || PALETTES.enemy,
              ((spec.scale || 1) * (parent ? 1 : c.set.k)) / MB, // 機甲的建模尺寸是新尺度
            );
        obj = m.group;
        A.rig = m;
      }
      obj.position.copy(pos);
      if (spec.yaw != null) obj.rotation.y = spec.yaw * D2R + fyaw;
      if (spec.rot) obj.rotation.set(spec.rot[0] * D2R, spec.rot[1] * D2R + fyaw, spec.rot[2] * D2R);
      A.fyaw = fyaw;
      A.s0 = obj.scale.x; // 建立時的倍率（關鍵影格的 s 乘上它）
      (parent || this.scene).add(obj);
      A.obj = obj;
      c.actors.set(spec.id, A);
      return A;
    }
    // 機甲實體
    let asm, o;
    if (spec.k === 'hero') {
      asm = this.save.asm;
      o = { name: 'R-07', pal: 'player' };
    } else if (spec.k === 'ace') {
      const r = ACES[spec.key];
      asm = r.asm || this.foeRandomAsm();
      o = { name: r.name, pal: r.pal, ai: r.ai, wantDist: r.wantDist, speedMul: r.speedMul };
    } else if (spec.k === 'roster') {
      const r = AC_ROSTER[spec.key];
      asm = r.asm;
      o = { name: r.name, pal: r.pal, ai: r.ai, wantDist: r.wantDist, speedMul: r.speedMul };
    } else {
      const d = ENEMY_TYPES[spec.key] || FOES[spec.key];
      asm = d.gen();
      o = {
        name: d.name,
        pal: d.pal,
        scale: d.scale,
        ai: d.ai,
        flying: d.flying,
        hoverH: d.hoverH,
        modelKind: d.modelKind,
        vehKey: d.vehKey,
        radius: d.radius,
        turnRate: d.turnRate,
        wantDist: d.wantDist,
        speedMul: d.speedMul,
        etype: spec.key,
        grunt: spec.key !== 'ac',
      };
    }
    const team = spec.team || (spec.k === 'hero' ? 'player' : 'enemy');
    const e = new MechEntity(this, asm, PALETTES[spec.pal || o.pal] || PALETTES.enemy, {
      ...o,
      team,
      palKey: spec.pal || o.pal,
      slot: spec.k === 'hero' ? 0 : undefined,
      hpMul: 60,
      allyDur: 1e9,
    });
    e.isPlayer = false;
    e.cine = true;
    e.ai = spec.ai ? o.ai || 'ac' : null;
    e.fpFace = !spec.ai;
    e.pos.copy(pos);
    if (e.flying) e.pos.y += e.hoverH || 6;
    e.yaw = e.aimYaw = (spec.yaw || 0) * D2R + fyaw;
    e.mesh.position.copy(e.pos);
    e.mesh.rotation.y = e.yaw;
    A.e = e;
    if (team === 'player') {
      this.players.push(e);
      if (!this.player) this.player = e;
    } else if (team === 'ally') this.allies.push(e);
    else this.enemies.push(e);
    c.actors.set(spec.id, A);
    return A;
  },
  cineDropActor(A) {
    if (A.dropped) return;
    A.dropped = true;
    // 互動小品：子演員一起移除
    // （過場結束時 this.cine 已經是 null：用小品建立時記下的演員表）
    if (A.kids) {
      const acts = A.acts || (this.cine && this.cine.actors);
      for (const id of A.kids) {
        const k = acts && acts.get(id);
        if (k) this.cineDropActor(k);
        if (acts) acts.delete(id);
      }
    }
    if (A.e) {
      A.e.cleanup && A.e.cleanup();
      this.scene.remove(A.e.mesh);
      for (const L of [this.enemies, this.allies, this.players]) {
        const i = L ? L.indexOf(A.e) : -1;
        if (i >= 0) L.splice(i, 1);
      }
      if (this.player === A.e) this.player = null;
    }
    if (A.hum) this.cineHumDrop(A);
    if (A.obj && A.obj.parent) A.obj.parent.remove(A.obj);
    if (A.segs) for (const s of A.segs) this.scene.remove(s);
  },
  // 劇本的一步（演員的 s 陣列或事件的 a）
  cineDo(A, st) {
    const P = A.pup,
      e = A.e;
    if (st.go) P.goal = this.cinePt({ g: st.go, h: 0 });
    if (st.stop) P.goal = null;
    if (st.aim !== undefined) P.aim = st.aim;
    if (st.fire) {
      const slots = st.fire === 'all' ? ['rarm', 'larm', 'rback', 'lback'] : [].concat(st.fire);
      for (const s of slots) P.fire[s] = (A.lt || 0) + (st.dur || 0.6);
      if (st.at !== undefined) P.aim = st.at;
    }
    if (st.qb) P.qb = st.qb;
    if (st.ab !== undefined) P.ab = st.ab;
    if (st.hover !== undefined) P.hover = st.hover;
    if (st.jump) P.jumpT = 0.12;
    if (st.melee && e) e.startMeleeStage && e.weapons[st.melee] && this.cineMelee(A, st.melee);
    if (st.ai !== undefined && e) {
      e.ai = st.ai ? e.opts.ai || 'ac' : null;
      e.fpFace = !st.ai;
    }
    if (st.warp && e) {
      e.pos.copy(this.cinePt({ g: st.warp, h: 0 }));
      e.vel.set(0, 0, 0);
    }
    if (st.die && e && !e.dead) e.die(null);
    // 從蹲低／埋在坑裡站起來：動作工坊的片段 cineRise（設定「動作的版本」是新的時，片段拉長到 rise 秒），否則整台壓低再升起來
    if (st.rise && !(e && this.cineAnim(A, { anim: 'cineRise', dur: st.rise })))
      A.rise = { t0: A.lt || 0, d: st.rise };
    if (st.anim && e) this.cineAnim(A, st); // 播一段動作（mech-flair.js 的片段：anim＝鍵、mirror、mask、dur＝拉長到幾秒）
    if (st.crouch !== undefined) A.crouch = st.crouch; // 蹲低（休息、跪坐）
    if (st.hide !== undefined) (A.e ? A.e.mesh : A.obj).visible = !st.hide;
    // 小動作（3D 動畫化第 4 期）：look＝頭看哪裡（演員 id／點／null＝跟著瞄準）、scan＝頭左右張望（幅度弧度，0＝停）、
    // lower＝武器垂下（true／'l'／'r'／false）、chk＝舉槍檢查一次（render/mech-model.js 的 gest、mech-ik.js 的 headPt）
    if (e) {
      if (st.look !== undefined) P.look = st.look;
      if (st.scan !== undefined) P.scan = st.scan ? { a: st.scan, t0: A.lt || 0, per: st.per || 3.2 } : null;
      const G = (e.cineGest = e.cineGest || { low: { l: 0, r: 0 }, chk: false });
      if (st.lower !== undefined) {
        const v = st.lower;
        G.low.l = v === true || v === 'l' ? 1 : v === 'r' ? G.low.l : 0;
        G.low.r = v === true || v === 'r' ? 1 : v === 'l' ? G.low.r : 0;
      }
      if (st.chk) G.chk = true;
    }
  },
  // 人形機甲演員播一段動作片段（動作工坊的 MB_CLIPS 或手寫的 FLAIR_CLIPS，docs/motion-workshop-design.md 10.8）；回傳有沒有播
  cineAnim(A, st) {
    const e = A.e;
    if (!e || !e.flairOn || !e.flairOn()) return false;
    if (e.fla === undefined) e.flairAnim();
    const F = e.fla,
      clip = F && e.flairClipOf(st.anim);
    if (!clip || (st.anim === 'cineRise' && !clip.direct)) return false;
    const pc = e.flairClip(F, st.anim, !!st.mirror, {
      mask: st.mask || null,
      spd: st.dur ? (clip.T || 1) / st.dur : st.spd || 1,
    });
    if (pc) pc.fade = false; // 過場的鏡頭一開始就要是片段的姿勢
    return !!pc;
  },
  cineMelee(A, slot) {
    const e = A.e,
      tgt = this.cineAimEnt(A.pup.aim);
    const tp = tgt ? tgt.center() : this.cinePt(A.pup.aim || null);
    try {
      e.startMeleeStage(slot, 0, tp, tgt);
    } catch (err) {
      /* 沒有近戰武器 */
    }
  },
  cineAimEnt(aim) {
    if (typeof aim !== 'string') return null;
    const a = this.cine.actors.get(aim);
    return a && a.e && !a.e.dead ? a.e : null;
  },
  cineAimPt(aim) {
    if (aim == null) return null;
    if (typeof aim === 'string') {
      const a = this.cine.actors.get(aim);
      if (!a) return null;
      return a.e ? a.e.center() : (a.head || a.obj).getWorldPosition(new THREE.Vector3());
    }
    return this.cinePt(aim);
  },
  cineActors(dt, t) {
    const c = this.cine;
    for (const A of c.actors.values()) {
      const lt = (A.lt = t - A.t0);
      const steps = A.spec.s || [];
      while (A.si < steps.length && steps[A.si].t <= lt) this.cineDo(A, steps[A.si++]);
      if (A.live || A.kids) continue;
      if (A.e) this.cinePuppet(A, dt, lt);
      else if (A.veh) this.cineVehTick(A, lt);
      else if (A.hum) this.cineHumTick(A, dt, lt);
      else this.cineModel(A, lt, dt);
    }
  },
  cinePuppet(A, dt, lt) {
    const e = A.e,
      P = A.pup;
    if (e.dead) return;
    if (e.ai) return; // AI 的在 cineSim 裡跑
    const wish = new THREE.Vector3();
    if (P.goal) {
      wish.set(P.goal.x - e.pos.x, 0, P.goal.z - e.pos.z);
      const d = wish.length();
      if (d < 1.2) P.goal = null;
      else wish.multiplyScalar(1 / d);
    }
    let qb = false;
    if (P.qb) {
      const fy = (this.cine.set && this.cine.set.yaw) || 0;
      wish
        .set(P.qb[0], 0, P.qb[1])
        .normalize()
        .applyAxisAngle(new THREE.Vector3(0, 1, 0), fy);
      qb = true;
      P.qb = null;
    }
    let hover = P.hover;
    if (P.jumpT > 0) {
      P.jumpT -= dt;
      hover = true;
    }
    const tgt = this.cineAimEnt(P.aim);
    const ap = this.cineAimPt(P.aim);
    if (ap) e.setAim(ap);
    else if (wish.lengthSq() > 0) e.aimYaw = Math.atan2(-wish.x, -wish.z);
    // 頭看的點（look／scan）：沒有時跟著瞄準
    if (P.look != null || P.scan) {
      let hp = P.look != null ? this.cineAimPt(P.look) : null;
      const c0 = e.center();
      if (!hp)
        hp = c0
          .clone()
          .add(new THREE.Vector3(-Math.sin(e.yaw), 0, -Math.cos(e.yaw)).multiplyScalar(30 * e.dk));
      if (P.scan) {
        const a = P.scan.a * Math.sin(((lt - P.scan.t0) / P.scan.per) * Math.PI * 2);
        hp.sub(c0)
          .applyAxisAngle(new THREE.Vector3(0, 1, 0), a)
          .add(c0);
      }
      e.cineHead = hp;
    } else e.cineHead = null;
    // 先拿掉上一格加的蹲低與前傾（move 沒有重設網格時——例如暫停——才不會一格一格累加）
    if (A.pose) {
      e.mesh.position.y += A.pose[0];
      e.mesh.rotation.x -= A.pose[1];
    }
    e.move(dt, wish, hover, qb, !!P.ab, tgt);
    let dy = 0,
      drx = 0;
    if (A.crouch) {
      dy += 0.9 * (e.scale || 1) * MS;
      drx += 0.22;
    }
    // 站起來：一開始壓低、往前傾，慢慢回到原本的姿勢
    if (A.rise) {
      const k = 1 - smooth(clamp((lt - A.rise.t0) / A.rise.d, 0, 1));
      dy += k * 2.4 * (e.scale || 1) * MS;
      drx += k * 0.5;
      if (k <= 0) A.rise = null;
    }
    e.mesh.position.y -= dy;
    e.mesh.rotation.x += drx;
    A.pose = [dy, drx];
    for (const s in P.fire) {
      if (P.fire[s] < lt) {
        delete P.fire[s];
        continue;
      }
      const w = e.weapons[s];
      if (!w || !w.def) continue;
      if (w.mag !== undefined && usesAmmo(w.def) && w.mag <= 0) w.mag = w.def.mag;
      if (w.ammo !== undefined && w.ammo < 10) w.ammo = w.def.ammo || 999;
      w.reloadT = 0;
      e.fire(s, ap || e.aimPoint(), tgt);
    }
  },
  // 模型演員：關鍵影格 k:[{ t, p, r, s }]（p 相對場景原點；r 角度）＋推力／熱罩
  cineModel(A, lt, dt) {
    const k = A.spec.keys;
    const obj = A.obj;
    // 機甲的模型演員（停著的機體）：動作層的待機（重心晃動、偶爾舉槍檢查）
    if (A.spec.mech && A.rig && dt > 0)
      animateMech(A.rig, dt, {
        moving: false,
        grounded: true,
        hover: false,
        boost: false,
        aimPitch: A.spec.aimPitch || 0,
        t: lt,
      });
    if (k && k.length) {
      let i = 0;
      while (i < k.length - 1 && k[i + 1].t <= lt) i++;
      const a = k[i],
        b = k[Math.min(i + 1, k.length - 1)];
      const u = b === a ? 0 : clamp((lt - a.t) / (b.t - a.t), 0, 1);
      const e = b.lin ? u : smooth(u);
      if (a.p && b.p) {
        // 掛在軌道站上的：p 是軌道站的局部座標
        const pa = A.parent ? V(a.p) : this.cinePt(a.p),
          pb = A.parent ? V(b.p) : this.cinePt(b.p);
        const prev = obj.position.clone();
        obj.position.lerpVectors(pa, pb, e);
        // 鑽地蟲的頭：朝向移動方向
        if (A.head && prev.distanceToSquared(obj.position) > 1e-4) {
          const tgt = obj.position.clone().add(obj.position.clone().sub(prev).normalize());
          obj.lookAt(tgt);
          obj.rotateY(Math.PI); // 模型的正面是 -Z
        }
      }
      if (a.r && b.r)
        obj.rotation.set(
          lerp(a.r[0], b.r[0], e) * D2R,
          lerp(a.r[1], b.r[1], e) * D2R + (A.fyaw || 0),
          lerp(a.r[2], b.r[2], e) * D2R,
        );
      if (a.s != null && b.s != null) obj.scale.setScalar(lerp(a.s, b.s, e) * (A.s0 || 1));
      if (A.pod) {
        const th = lerp(a.thrust || 0, b.thrust || 0, e),
          he = lerp(a.heat || 0, b.heat || 0, e);
        A.pod.setThrust(th, lt);
        A.pod.setHeat(he, lt);
      }
    }
    // 鑽地蟲：身體各節沿頭部的軌跡排列
    if (A.segs) {
      const hp = A.head.getWorldPosition(new THREE.Vector3());
      const tr = A.trail;
      if (!tr.length || tr[0].distanceTo(hp) > 0.6 * this.cine.set.k) tr.unshift(hp.clone());
      if (tr.length > 400) tr.length = 400;
      const gap = 2.1 * (A.spec.scale || 1) * this.cine.set.k;
      let acc = 0,
        j = 0;
      for (let n = 0; n < A.segs.length; n++) {
        const want = gap * (n + 1);
        while (j < tr.length - 1 && acc + tr[j].distanceTo(tr[j + 1]) < want) {
          acc += tr[j].distanceTo(tr[j + 1]);
          j++;
        }
        const p = tr[Math.min(j + 1, tr.length - 1)] || hp;
        const s = A.segs[n];
        s.position.copy(p);
        // 還沒長出軌跡時藏在頭的正下方（地底）
        if (tr.length < 2) s.position.set(hp.x, hp.y - want, hp.z);
        s.lookAt(n ? A.segs[n - 1].position : hp);
      }
    }
  },
  // 模擬：AI、子彈、特效（和實驗室相同，不計入存檔）
  cineSim(dt) {
    if (!this.world || this.cine.live) {
      this.fx.update(dt);
      return;
    }
    this.missionT += dt;
    this.time += dt;
    for (const L of [this.players, this.allies, this.enemies])
      for (const e of L || []) if (!e.dead && e.ai) e.updateAI(dt);
    for (const e of [...(this.players || []), ...(this.allies || []), ...(this.enemies || [])])
      if (!e.dead && e.hp < e.maxHp * 0.5) e.hp = e.maxHp; // 演員不會被打倒（要倒下的用劇本的 die）
    this.separateMechs(dt);
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const q = this.projectiles[i];
      q.update(dt);
      if (q.dead) this.projectiles.splice(i, 1);
    }
    this.updateShocks(dt);
    this.updateSupport(dt);
    this.updateHazards(dt);
    this.fx.update(dt);
    if (this.popups) this.popups.length = 0;
  },
  // ---------- 鏡頭 ----------
  cineCamera(S, lt, dt) {
    const c = this.cine,
      cam = this.camera;
    const C = S.cam || { keys: [{ t: 0, p: [0, 5, 20], l: [0, 2, 0] }] };
    const keys = C.keys;
    let i = 0;
    while (i < keys.length - 1 && keys[i + 1].t <= lt) i++;
    const a = keys[i],
      b = keys[Math.min(i + 1, keys.length - 1)];
    const u = b === a ? 0 : clamp((lt - a.t) / (b.t - a.t), 0, 1);
    const e =
      C.ease === 'lin' || b.lin
        ? u
        : C.ease === 'in'
          ? u * u
          : C.ease === 'out'
            ? 1 - (1 - u) * (1 - u)
            : smooth(u);
    const pa = this.cinePt(a.p),
      pb = this.cinePt(b.p),
      la = this.cinePt(a.l),
      lb = this.cinePt(b.l);
    const pos = pa.lerp(pb, e),
      look = la.lerp(lb, e);
    // 追焦：look 用平滑（演員移動時鏡頭不抖）
    if (c.cut || C.snap) c.look.copy(look);
    else c.look.lerp(look, Math.min(1, dt * (C.follow || 12)));
    // 手持晃動＋事件的震動
    const hand = C.hand == null ? 0.12 : C.hand;
    const tt = c.t;
    const off = new THREE.Vector3(
      Math.sin(tt * 1.3) * 0.6 + Math.sin(tt * 2.9 + 1) * 0.3,
      Math.sin(tt * 1.7 + 2) * 0.5 + Math.sin(tt * 3.7) * 0.2,
      0,
    ).multiplyScalar(hand * 0.25 * ((c.set && c.set.k) || 1));
    c.shake = Math.max(0, c.shake - dt * 1.6);
    const sh = c.shake + (C.shake || 0) + (this.camShake || 0);
    this.camShake = Math.max(0, (this.camShake || 0) - dt * 2);
    if (sh > 0) {
      off.x += (Math.random() * 2 - 1) * sh * 0.5 * ((c.set && c.set.k) || 1);
      off.y += (Math.random() * 2 - 1) * sh * 0.5 * ((c.set && c.set.k) || 1);
    }
    cam.position.copy(pos);
    // 地圖：鏡頭不鑽進地裡，也不卡在建築物裡（在障礙物裡時升到它的頂上）
    if (this.world && !C.free) {
      const cp = cam.position;
      for (const o of this.world.obstacles) {
        if (o.box) {
          const b = o.box;
          if (cp.x > b.min.x - 0.6 && cp.x < b.max.x + 0.6 && cp.z > b.min.z - 0.6 && cp.z < b.max.z + 0.6)
            if (cp.y > b.min.y - 0.5 && cp.y < b.max.y + 0.8 && !o.deck) cp.y = b.max.y + 0.8;
        } else if (o.kind === 'circle' && Math.hypot(cp.x - o.x, cp.z - o.z) < (o.r || 1) + 0.6) {
          const top = o.top != null ? o.top : this.world.terrainHeight(o.x, o.z) + (o.h || 3);
          if (cp.y < top + 0.8) cp.y = top + 0.8;
        }
      }
      const gh = this.world.terrainHeight(cp.x, cp.z);
      if (cp.y < gh + 0.8) cp.y = gh + 0.8;
    }
    cam.up.set(0, 1, 0);
    cam.lookAt(c.look);
    const roll = lerp(a.roll || 0, b.roll || 0, e) * D2R + (sh > 0 ? (Math.random() * 2 - 1) * sh * 0.01 : 0);
    if (roll) cam.rotateZ(roll);
    cam.translateX(off.x);
    cam.translateY(off.y);
    const fov = lerp(a.fov || C.fov || 40, b.fov || C.fov || 40, e);
    if (Math.abs(cam.fov - fov) > 0.01 || cam.aspect !== innerWidth / innerHeight) {
      cam.fov = fov;
      cam.aspect = innerWidth / innerHeight;
      cam.updateProjectionMatrix();
    }
    cam.updateMatrixWorld();
    if (c.cut) {
      this.stylePipe.resetHistory();
      c.cut = false;
    }
    // 景深：焦點＝注視點的距離（或指定）
    const P = c.P;
    if (C.dof) {
      P.dof = C.dof;
      P.dofF = C.focus ? C.focus * ((c.set && c.set.k) || 1) : cam.position.distanceTo(c.look);
      P.dofR = C.range
        ? C.range * ((c.set && c.set.k) || 1)
        : Math.max(1.5 * ((c.set && c.set.k) || 1), P.dofF * 0.12);
    } else P.dof = 0;
    // 太陽與陰影跟著注視點
    const focus = c.look;
    if (c.set && c.set.space) {
      this.sun.position.copy(focus).addScaledVector(c.set.space.pu.sunDir.value, 120 * c.set.k);
      this.sun.target.position.copy(focus);
    } else {
      this.sun.position.copy(focus).add(this.sunOff);
      this.sun.target.position.copy(focus);
    }
    this.camTarget.copy(focus);
    if (this.world) {
      this.world.updateOcclusion(cam.position, focus, dt);
      if (this.world.bLine) this.world.bLine.visible = false; // 作戰區域的邊界線不顯示
    }
  },
  // ---------- 事件 ----------
  cineEvent(ev, S) {
    const c = this.cine;
    if (ev.a) {
      const A = c.actors.get(ev.a);
      if (A) this.cineDo(A, ev);
    }
    if (ev.sfx || ev.ai) {
      const pos = ev.at ? this.cinePt(ev.at) : null;
      const vol = ev.vol == null ? 1 : ev.vol;
      // AI 音效（docs/sfx-inventory/general.md 第 6-C 節）：ev.ai＝這個事件專屬的鍵，沒有時照舊鍵對應（CINE_AI）；
      // aiOff＝那個 AI 音效有的時候這一聲不播（組合音的其他層）。AI 音效照原本的音高做，不套 rate
      const ak = ev.ai || (ev.aiOff ? null : CINE_AI[ev.sfx]);
      const off = ev.aiOff && SFX.aiVar(ev.aiOff).length;
      const ok = !off && ak && SFX.aiPlay(ak, vol, 1, 0.02, 0, pos, pos ? null : 'ui', ev.delay || 0);
      if (!off && !ok && ev.sfx)
        SFX.play(ev.sfx, vol, ev.rate || 1, 0.02, 0, pos, pos ? null : 'ui', ev.delay || 0);
    }
    if (ev.loop !== undefined) {
      // 循環：loopAi＝AI 音效的鍵（有就用它）；停止（loop 0）用開始時的那一個
      if (ev.loop > 0) {
        const ai = ev.loopAi && SFX.aiVar(ev.loopAi).length;
        c.loopK = ai ? '@' + ev.loopAi : ev.loopKey || 'engineLoop';
        c.loopR = ai ? 1 : ev.rate || 1;
      }
      SFX.loopSet('cine', c.loopK || ev.loopKey || 'engineLoop', ev.loop, c.loopR || ev.rate || 1);
    }
    if (ev.boom) {
      const p = this.cinePt(ev.boom);
      const big = !!ev.big;
      this.fx.explosion(p, ev.r || (big ? 3.4 : 2), ev.color || 0xffa040, big);
      if (ev.kill)
        this.fx.killBurst(
          p,
          ev.r ? ev.r / 3 : 1,
          big,
          this.world ? this.world.groundAt(p.x, p.z, p.y) : null,
        );
      if (!SFX.aiPlay('cine_explosion', big ? 1 : 0.8, 1, 0.05, 0, ev.near ? null : p))
        SFX.explode(big ? 'huge' : true, ev.near ? null : p);
      c.shake = Math.max(c.shake, ev.shake == null ? (big ? 0.6 : 0.3) : ev.shake);
    }
    if (ev.fx) this.cineFx(ev);
    if (ev.shake) c.shake = Math.max(c.shake, ev.shake);
    if (ev.slow) {
      c.slowK = ev.slow;
      c.slow = ev.dur || 0.6;
    }
    if (ev.flash)
      c.flash = { color: ev.flash, t0: c.t, in: ev.in || 0.04, hold: ev.hold || 0.08, out: ev.out || 0.5 };
    if (ev.sub !== undefined) this.cineSub(ev.sub, ev.who, ev.dur || 3.2, ev.radio);
    if (ev.badge) {
      // 通訊分割的徽章（旁白的句子也可以掛上委託方）
      c.commWho = ev.badge;
      c.commT = c.t;
    }
    if (ev.card) this.cineCard(ev);
    if (ev.sys) this.cineSys(ev.sys, ev.dur || 4, ev.cls);
    if (ev.call) ev.call(this, c);
  },
  cineFx(ev) {
    const fx = this.fx,
      p = this.cinePt(ev.at);
    const col = ev.color;
    switch (ev.fx) {
      case 'flash':
        fx.flash(p, ev.r || 3, col || 0xffe0b0, ev.life || 0.15);
        fx.flashLight && fx.flashLight(p, col || 0xffc080, ev.i || 6);
        break;
      case 'killBurst':
        fx.killBurst(p, ev.r || 1, !!ev.big, this.world ? this.world.groundAt(p.x, p.z, p.y) : null);
        break;
      case 'shockwave':
        fx.shockwave(p, ev.r || 8, col || 0xffd090, ev.life || 0.5);
        break;
      case 'beam':
        fx.beam(p, this.cinePt(ev.to), col || 0x9fe8ff, ev.w || 0.4);
        break;
      case 'dust':
        fx.dust(p, ev.r || 4, ev.n || 14, col || 0x9aa0a8);
        break;
      case 'smoke':
        fx.smoke(p, ev.r || 2, col || 0x4a4e56, ev.life || 2.5, ev.rise || 3);
        break;
      case 'streaks':
        fx.streaks(
          p,
          ev.n || 20,
          col || 0xffd080,
          ev.speed || 30,
          ev.life || 0.5,
          ev.grav == null ? 20 : ev.grav,
        );
        break;
      case 'pillar':
        fx.pillarStrike(p, ev.r || 4, col || 0x9fe8ff);
        break;
      case 'ring':
        fx.ring(p, ev.r || 6, col || 0xffffff);
        break;
      case 'warnLine':
        fx.warnLine(p, this.cinePt(ev.to), ev.life || 1.2, col || 0xff2020, ev.w || 0.08);
        break;
      case 'pulse':
        fx.pulseShell(p, ev.r || 20, ev.speed || 30, col || 0xff5070);
        break;
      case 'fire':
        fx.firePool(p, ev.r || 4, ev.life || 4, ev.kind || 0);
        break;
      case 'flame':
        fx.flameCone(p, this.cinePt(ev.to).sub(p).normalize(), ev.len || 12, ev.ang || 0.3, ev.n || 10);
        break;
      case 'muzzle':
        fx.muzzle(p, this.cinePt(ev.to).sub(p).normalize(), col || 0xffd080, ev.r || 2);
        break;
      default:
        break;
    }
  },
  // 字幕：說話者（有顏色）＋台詞；who 沒給＝旁白
  // radio：劇本標成通訊的台詞（保留無線電的質感），其他是乾淨的聲音
  cineSub(text, who, dur, radio) {
    const c = this.cine;
    const el = $('cineSub');
    if (!text) {
      el.classList.remove('on');
      return;
    }
    // 強調詞（**…**）：字幕條與氣泡畫成強調色，語音、表情、翻譯一律用去掉標記的句子
    const marked = text;
    text = text.replace(/\*\*/g, '');
    const S = who ? SPEAKERS[who] : null;
    const name = S
      ? who === 'echo'
        ? 'ECHO'
        : who === 'station'
          ? '軌道站'
          : S.name.replace(/（.*）/, '')
      : '';
    // 字幕（game/voice.js）：角色的台詞依設定的語言，旁白照中文；「不顯示」時角色的台詞要唸不出來才顯示
    const voiced = who && who !== 'narr';
    const sub = this.subLang ? this.subLang() : 'zh';
    const shown = voiced && this.subText ? this.subText(text, who) : text;
    const nm = voiced && this.subName ? this.subName(who, name) : name;
    // 文字風格（docs/cinematics.md）：說話者顏色的斜切名牌＋黑膠囊；名牌的小字是陣營的英文簡稱
    const en = S ? speakerEn(who, S, nm) : '';
    const body = shown === text ? markEm(marked) : escHtml(shown);
    el.innerHTML =
      (nm
        ? `<b style="--c:${S.color}"><i>${escHtml(nm)}${en ? `<small>${escHtml(en)}</small>` : ''}</i></b>`
        : '') + `<span>${body}</span>`;
    el.classList.toggle('radio', !!(voiced && radio));
    el.classList.toggle('narr', !nm);
    el.classList.toggle('quiet', !!c.def.quiet);
    // 說話的人在 2D 舞台上：字幕改成他旁邊的氣泡（game/cine-2d.js），字幕條不顯示
    const bub = this.cine2dBubble(who, marked, !!radio);
    if (bub) c.bub.hide = voiced && sub === 'off';
    el.classList.toggle('on', !bub && !(voiced && sub === 'off'));
    if (who) {
      c.commWho = who;
      c.commT = c.t;
      // 通訊分割的立繪（game/portrait-ui.js）：先開始載入，表情依台詞
      if (this.ptPlayer) this.ptPlayer(who, 'p2');
      c.commEx = lineExpr(text, { sp: who });
    }
    if (who && who !== 'station' && radio) SFX.radio();
    else if (who === 'station') SFX.aiPlay('radio_station', 0.45, 1, 0.03, 0.15, null, 'ui'); // 軌道站的機械語音段落
    c.subUntil = c.t + dur;
    // 對白：語音還在解碼時配樂就先開始壓低（唸出來之後由 voicePlay 延長到唸完）
    const M = this.voiceMix ? this.voiceMix() : null;
    if (M && M.k < 1 && who !== 'station' && SFX.ctx && this.voiceFolder && this.voiceFolder(who || 'narr'))
      SFX.musicDuck(M.k, M.eq, SFX.ctx.currentTime + 0.4);
    const vk = radio ? 'comm' : 'cine';
    const tok = (c.subTok = (c.subTok || 0) + 1);
    // 角色的台詞也唸（game/voice.js；沒有這句的語音就只有字幕）：唸得比劇本的時間長時，字幕顯示到唸完
    if (who && this.voiceSay)
      this.voiceSay(text, who, vk).then((d) => {
        if (this.cine !== c || c.subTok !== tok) return;
        if (!d) {
          if (bub) return (c.bub.hide = false);
          return el.classList.add('on');
        }
        c.subUntil = Math.max(c.subUntil, c.t + d + 0.3);
      });
    // 旁白（沒有說話者）：另一個聲音 narr 唸（過場改版第 11 期；設定「其他角色的語音」關掉時不唸，字幕照舊一律繁中）
    else if (!who && this.voiceSay)
      this.voiceSay(text, 'narr', vk).then((d) => {
        if (this.cine !== c || c.subTok !== tok || !d) return;
        c.subUntil = Math.max(c.subUntil, c.t + d + 0.3);
      });
    else if (who === 'station') SFX.play('glitch', 0.3, 0.6, 0.02, 0.1, null, 'ui');
  },
  // 字卡（文字風格，game/cine-type.js）：style＝card 旁白字卡／logo 片名／name 名牌（kind：boss｜rival）／loc 地點／
  // decision 抉擇；畫在疊加畫布。設定「文字演出」關閉時改成字幕
  cineCard(ev) {
    if (this.textfx && this.textfx.on) this.cineCardPush(ev);
    else this.cineSub(ev.card.replace(/\*\*/g, '') + (ev.s ? '　' + ev.s : ''), null, ev.dur || 2.4);
  },
  // 機器文字（左下，系統日誌樣式逐字）
  cineSys(lines, dur, cls) {
    const el = $('cineSys');
    el.className = cls || '';
    el.innerHTML = lines.map((l) => `<p>${escHtml(l)}</p>`).join('');
    revealDom(el, 'briefEcho', { delay: 0.05, limit: Math.max(0.6, dur * 0.45) });
    this.cine.sysUntil = this.cine.t + dur;
  },
  // ---------- 畫面上的疊加：遮幅、淡入淡出、閃白、光暈、訊號波形、駕駛艙開機、突入的速度線 ----------
  cineOverlay(S, lt, dt) {
    const c = this.cine;
    const W = innerWidth,
      H = innerHeight;
    // 遮幅
    const lbA = S.lb === false ? 0 : c.def.lb || 2.39;
    const bar = lbA ? Math.max(0, (H - W / lbA) / 2) : 0;
    c.bar = lerp(c.bar == null ? bar : c.bar, bar, Math.min(1, dt * 4));
    $('cineBarT').style.height = $('cineBarB').style.height = c.bar.toFixed(1) + 'px';
    // 淡入淡出（鏡頭的 fi／fo）＋閃白
    let fade = 0;
    if (S.fi && lt < S.fi) fade = 1 - lt / S.fi;
    const left = (c.def.shots[c.shot + 1] ? c.def.shots[c.shot + 1].at : c.def.dur) - S.at - lt;
    if (S.fo && left < S.fo) fade = Math.max(fade, 1 - left / S.fo);
    let col = S.fc || '#000';
    if (S.fade != null) fade = Math.max(fade, S.fade);
    const F = c.flash;
    if (F) {
      const ft = c.t - F.t0;
      let k = 0;
      if (ft < F.in) k = ft / F.in;
      else if (ft < F.in + F.hold) k = 1;
      else if (ft < F.in + F.hold + F.out) k = 1 - (ft - F.in - F.hold) / F.out;
      else c.flash = null;
      if (k > fade) {
        fade = k;
        col = F.color;
      }
    }
    const fe = $('cineFade');
    fe.style.background = col;
    fe.style.opacity = fade.toFixed(3);
    // 字幕與機器文字的時間（以過場的時間為準）
    if (c.subUntil && c.t >= c.subUntil) {
      c.subUntil = 0;
      $('cineSub').classList.remove('on');
    }
    if (c.sysUntil && c.t >= c.sysUntil) {
      c.sysUntil = 0;
      $('cineSys').classList.add('out');
    }
    // 疊加畫布（在淡入淡出的黑幕之上：駕駛艙開機、訊號波形在黑畫面上也看得到）
    const cv = $('cineCv');
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) {
      cv.width = Math.round(W * dpr);
      cv.height = Math.round(H * dpr);
    }
    const x = cv.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0);
    x.clearRect(0, 0, W, H);
    this.hctx.clearRect(0, 0, W, H);
    if (c.set && c.set.space && fade < 0.95) {
      x.globalAlpha = 1 - fade;
      this.cineFlare(x, W, H);
      x.globalAlpha = 1;
    }
    if (S.ov === 'signal') this.cineSignal(x, W, H, lt);
    if (S.ov === 'boot') this.cineBoot(x, W, H, lt);
    if (S.ov === 'speed') this.cineSpeed(x, W, H, lt);
    if (S.ov === 'scan') this.cineScan(x, W, H, lt);
    if (S.ov === 'lock') this.cineLockHud(x, W, H, lt, S.lock);
    if (S.ov === 'comm') this.cineCommOv(x, W, H, lt);
    if (S.ov === 'choice') this.cineChoiceOv(x, W, H, lt, S);
    // 各章自己的疊加畫面：S.ov＝'名稱' 或陣列 → this['cineOv_' + 名稱](x, W, H, lt, S)
    for (const n of [].concat(S.ov || [])) {
      const o = this['cineOv_' + n];
      if (o) o.call(this, x, W, H, lt, S);
    }
    // 字卡（game/cine-type.js）
    this.cineCardsDraw(x, W, H);
    // 略過的提示
    if (c.hintT > 0) c.hintT -= dt;
    $('cineSkip').classList.toggle('on', c.hintT > 0 || c.skipT > 0);
    $('cineSkipBar').style.width = ((c.skipT / SKIP_HOLD) * 100).toFixed(0) + '%';
  },
  // 太陽的鏡頭光暈（太空場景）
  cineFlare(x, W, H) {
    const cam = this.camera;
    const sd = this.cine.set.space.pu.sunDir.value;
    const p = cam.position.clone().addScaledVector(sd, 4000).project(cam);
    if (p.z > 1 || Math.abs(p.x) > 1.6 || Math.abs(p.y) > 1.6) return;
    const sx = (p.x * 0.5 + 0.5) * W,
      sy = (-p.y * 0.5 + 0.5) * H;
    const vis = clamp(1.4 - Math.hypot(p.x, p.y) * 0.6, 0, 1);
    x.save();
    x.globalCompositeOperation = 'lighter';
    const g = x.createRadialGradient(sx, sy, 0, sx, sy, H * 0.5);
    g.addColorStop(0, `rgba(220,240,255,${0.5 * vis})`);
    g.addColorStop(0.08, `rgba(150,200,255,${0.22 * vis})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    // 橫向的變形鏡頭光條
    const g2 = x.createLinearGradient(sx - W * 0.6, sy, sx + W * 0.6, sy);
    g2.addColorStop(0, 'rgba(80,140,255,0)');
    g2.addColorStop(0.5, `rgba(170,210,255,${0.35 * vis})`);
    g2.addColorStop(1, 'rgba(80,140,255,0)');
    x.fillStyle = g2;
    x.fillRect(sx - W * 0.6, sy - 1.5, W * 1.2, 3);
    // 光斑：沿著太陽 → 畫面中心的直線
    const cx = W / 2,
      cy = H / 2;
    for (const [k, r, a, col] of [
      [0.5, 26, 0.08, '120,180,255'],
      [0.9, 14, 0.12, '160,255,220'],
      [1.3, 46, 0.05, '255,200,140'],
      [1.7, 20, 0.08, '140,160,255'],
    ]) {
      const fx = sx + (cx - sx) * k,
        fy = sy + (cy - sy) * k;
      const gg = x.createRadialGradient(fx, fy, 0, fx, fy, r * (H / 720));
      gg.addColorStop(0, `rgba(${col},${a * vis})`);
      gg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = gg;
      x.fillRect(fx - r * 2, fy - r * 2, r * 4, r * 4);
    }
    x.restore();
  },
  // 訊號：黑畫面中央的波形（越來越亂）
  cineSignal(x, W, H, lt) {
    const cy = H * 0.66; // 字卡在畫面中央，波形在下方
    const amp = H * 0.05 * (0.4 + Math.min(1, lt / 6));
    x.save();
    x.strokeStyle = 'rgba(255,90,70,0.85)';
    x.lineWidth = 1.6;
    x.shadowColor = 'rgba(255,60,40,0.9)';
    x.shadowBlur = 12;
    x.beginPath();
    for (let i = 0; i <= 200; i++) {
      const u = i / 200;
      const px = W * 0.2 + u * W * 0.6;
      const env = Math.sin(u * Math.PI);
      const n =
        Math.sin(u * 40 + lt * 9) * 0.5 +
        Math.sin(u * 97 - lt * 13) * 0.3 +
        (Math.random() * 2 - 1) * 0.25 * Math.min(1, lt / 4);
      const burst = Math.sin(lt * 2.1) > 0.7 ? 1.6 : 1;
      const py = cy + n * amp * env * burst;
      if (i) x.lineTo(px, py);
      else x.moveTo(px, py);
    }
    x.stroke();
    x.restore();
  },
  // 駕駛艙開機：紅色待機燈、HUD 一塊一塊亮起、掃描線
  cineBoot(x, W, H, lt) {
    x.save();
    const s = H / 720;
    // 紅色待機燈
    const blink = Math.sin(lt * 5) > 0 ? 1 : 0.35;
    x.fillStyle = `rgba(255,60,40,${0.9 * blink})`;
    x.shadowColor = '#ff3020';
    x.shadowBlur = 18;
    x.beginPath();
    x.arc(W * 0.5, H * 0.66, 4 * s, 0, 7);
    x.fill();
    x.shadowBlur = 0;
    const on = (t) => clamp((lt - t) / 0.25, 0, 1) * (Math.random() < 0.06 ? 0.3 : 1);
    const cyan = (a) => `rgba(120,220,255,${a})`;
    // 準星
    let a = on(1.0);
    if (a > 0) {
      x.strokeStyle = cyan(0.85 * a);
      x.lineWidth = 1.5 * s;
      x.beginPath();
      x.arc(W / 2, H / 2, 34 * s, 0.3, Math.PI - 0.3);
      x.moveTo(W / 2 + 34 * s * Math.cos(Math.PI + 0.3), H / 2 + 34 * s * Math.sin(Math.PI + 0.3));
      x.arc(W / 2, H / 2, 34 * s, Math.PI + 0.3, Math.PI * 2 - 0.3);
      x.stroke();
    }
    // AP／EN 條
    a = on(1.6);
    if (a > 0) {
      x.fillStyle = cyan(0.25 * a);
      x.fillRect(W * 0.3, H * 0.86, W * 0.4, 6 * s);
      x.fillStyle = cyan(0.85 * a);
      x.fillRect(W * 0.3, H * 0.86, W * 0.4 * clamp((lt - 1.6) / 1.2, 0, 1), 6 * s);
      x.font = `600 ${12 * s}px ${FM}`;
      x.fillText('AP', W * 0.3, H * 0.85);
    }
    a = on(2.2);
    if (a > 0) {
      x.fillStyle = `rgba(255,190,80,${0.8 * a})`;
      x.fillRect(W * 0.3, H * 0.88, W * 0.4 * clamp((lt - 2.2) / 1.0, 0, 1), 3 * s);
    }
    // 雷達
    a = on(2.6);
    if (a > 0) {
      x.strokeStyle = cyan(0.5 * a);
      x.beginPath();
      x.arc(W * 0.12, H * 0.78, 60 * s, 0, 7);
      x.stroke();
      x.beginPath();
      x.moveTo(W * 0.12, H * 0.78);
      x.lineTo(W * 0.12 + Math.cos(lt * 3) * 60 * s, H * 0.78 + Math.sin(lt * 3) * 60 * s);
      x.stroke();
    }
    // 掃描線
    x.fillStyle = 'rgba(0,0,0,0.18)';
    for (let y = 0; y < H; y += 3) x.fillRect(0, y, W, 1);
    x.restore();
  },
  // 大氣層突入：畫面中心往外的速度線＋邊緣的熱光
  cineSpeed(x, W, H, lt) {
    x.save();
    x.globalCompositeOperation = 'lighter';
    const cx = W / 2,
      cy = H * 0.45;
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * Math.PI * 2;
      const r0 = (0.25 + Math.random() * 0.5) * Math.max(W, H);
      const L = (0.06 + Math.random() * 0.2) * Math.max(W, H);
      x.strokeStyle = `rgba(255,${150 + Math.random() * 80},${90 + Math.random() * 60},${0.08 + Math.random() * 0.18})`;
      x.lineWidth = 1 + Math.random() * 2;
      x.beginPath();
      x.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      x.lineTo(cx + Math.cos(a) * (r0 + L), cy + Math.sin(a) * (r0 + L));
      x.stroke();
    }
    const g = x.createRadialGradient(cx, cy, Math.min(W, H) * 0.3, cx, cy, Math.max(W, H) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, `rgba(255,90,30,${0.35 + Math.sin(lt * 20) * 0.05})`);
    x.fillStyle = g;
    x.fillRect(0, 0, W, H);
    x.restore();
  },
  // 機戰傭兵6 式的戰鬥 HUD：中央準星、鎖定框（四角）套住目標、目標的 AP／ACS 條、左下彈數、右下 EN
  cineLockHud(x, W, H, lt, id) {
    const s = H / 720;
    const A = this.cine.actors.get(id);
    x.save();
    x.lineWidth = 1.5 * s;
    // 中央準星
    x.strokeStyle = 'rgba(230,240,250,0.85)';
    x.beginPath();
    x.arc(W / 2, H / 2, 22 * s, 0.25, Math.PI - 0.25);
    x.moveTo(W / 2 + 22 * s * Math.cos(Math.PI + 0.25), H / 2 + 22 * s * Math.sin(Math.PI + 0.25));
    x.arc(W / 2, H / 2, 22 * s, Math.PI + 0.25, Math.PI * 2 - 0.25);
    x.stroke();
    x.fillStyle = 'rgba(230,240,250,0.9)';
    x.fillRect(W / 2 - 1.5 * s, H / 2 - 1.5 * s, 3 * s, 3 * s);
    // 鎖定框
    if (A && A.e && !A.e.dead) {
      const e = A.e;
      const p = e.center().project(this.camera);
      if (p.z < 1 && Math.abs(p.x) < 1.2 && Math.abs(p.y) < 1.2) {
        const sx = (p.x * 0.5 + 0.5) * W,
          sy = (-p.y * 0.5 + 0.5) * H;
        const d = this.camera.position.distanceTo(e.center());
        const r = clamp((420 / Math.max(d, 4)) * s, 26 * s, 140 * s) * (1 + Math.max(0, 0.4 - lt) * 1.5);
        const blink = lt < 0.5 ? (Math.floor(lt * 16) % 2 ? 0.3 : 1) : 1;
        x.strokeStyle = `rgba(255,70,60,${0.95 * blink})`;
        x.lineWidth = 2.2 * s;
        const c = r * 0.38;
        for (const [dx, dy] of [
          [-1, -1],
          [1, -1],
          [1, 1],
          [-1, 1],
        ]) {
          x.beginPath();
          x.moveTo(sx + dx * r, sy + dy * (r - c));
          x.lineTo(sx + dx * r, sy + dy * r);
          x.lineTo(sx + dx * (r - c), sy + dy * r);
          x.stroke();
        }
        x.save();
        x.globalAlpha *= blink;
        capsule(x, 'LOCK', sx + r + 6 * s, sy - r + 8 * s, { size: 12 * s, bw: 2 * s });
        x.restore();
        x.font = `900 ${13 * s}px ${FL}`;
        x.fillStyle = BC.white;
        x.textBaseline = 'alphabetic';
        x.fillText(`${d.toFixed(0)}m`, sx + r + 8 * s, sy - r + 34 * s);
        // 目標的 AP 與 ACS
        const bw = 220 * s,
          by = (this.cine.bar || 0) + 30 * s; // 遮幅下方
        x.fillStyle = 'rgba(0,0,0,0.35)';
        x.fillRect(W / 2 - bw / 2, by, bw, 6 * s);
        x.fillStyle = 'rgba(255,90,80,0.95)';
        x.fillRect(W / 2 - bw / 2, by, bw * clamp(1 - lt * 0.08, 0.3, 1), 6 * s);
        x.fillStyle = 'rgba(255,200,80,0.9)';
        x.fillRect(W / 2 - bw / 2, by + 9 * s, bw * clamp(0.2 + lt * 0.3, 0, 1), 3 * s);
        x.font = `900 ${14 * s}px ${FL}`;
        x.textAlign = 'center';
        x.lineJoin = 'round';
        x.strokeStyle = BC.ink;
        x.lineWidth = 4 * s;
        x.strokeText(e.name, W / 2, by - 6 * s);
        x.fillStyle = BC.white;
        x.fillText(e.name, W / 2, by - 6 * s);
        x.textAlign = 'left';
      }
    }
    // 下方：彈數與 EN
    x.font = `900 ${15 * s}px ${FL}`;
    x.fillStyle = BC.white;
    const ammo = Math.max(0, 420 - Math.floor(lt * 37));
    x.fillText(`R-ARM ${ammo}`, W * 0.36, H * 0.8);
    x.fillText(`L-ARM ${Math.max(0, ammo - 88)}`, W * 0.36, H * 0.8 + 16 * s);
    x.fillStyle = 'rgba(0,0,0,0.35)';
    x.fillRect(W * 0.56, H * 0.8 - 8 * s, 120 * s, 5 * s);
    x.fillStyle = BC.acc;
    x.fillRect(W * 0.56, H * 0.8 - 8 * s, 120 * s * (0.4 + 0.5 * Math.abs(Math.sin(lt * 1.7))), 5 * s);
    x.fillText('EN', W * 0.56, H * 0.8 + 12 * s);
    x.restore();
  },
  // 通訊分割：左側暗下，說話者的徽章、名字、聲紋（字幕播放中才動）
  cineCommOv(x, W, H, lt) {
    const c = this.cine;
    const who = c.commWho;
    const S = who ? SPEAKERS[who] : null;
    if (!S) return;
    const s = H / 720;
    const k = clamp((c.t - (c.commT || 0)) / 0.25, 0, 1);
    const pw = W * 0.34 * k;
    x.save();
    const g = x.createLinearGradient(0, 0, pw, 0);
    g.addColorStop(0, 'rgba(4,8,12,0.88)');
    g.addColorStop(0.8, 'rgba(4,8,12,0.6)');
    g.addColorStop(1, 'rgba(4,8,12,0)');
    x.fillStyle = g;
    x.fillRect(0, 0, pw, H);
    // 掃描線
    x.fillStyle = 'rgba(255,255,255,0.03)';
    for (let y = 0; y < H; y += 3) x.fillRect(0, y, pw, 1);
    const cx = W * 0.11,
      cy = H * 0.42,
      R = 46 * s;
    x.globalAlpha = k;
    // 頭像框（文字風格）：白外框＋黑邊
    x.fillStyle = BC.white;
    x.fillRect(cx - R - 5 * s, cy - R - 5 * s, R * 2 + 10 * s, R * 2 + 10 * s);
    x.fillStyle = BC.ink;
    x.fillRect(cx - R - 2 * s, cy - R - 2 * s, R * 2 + 4 * s, R * 2 + 4 * s);
    x.fillStyle = 'rgba(10,16,24,0.95)';
    x.fillRect(cx - R + 2 * s, cy - R + 2 * s, R * 2 - 4 * s, R * 2 - 4 * s);
    const talking = c.subUntil && c.t < c.subUntil;
    // 有立繪的角色：胸像（通訊姿勢、對口型），沒有的照舊畫字母
    const P = this.ptPlayer ? this.ptPlayer(who, 'p2') : null;
    if (P) {
      const ex = c.commEx || {};
      if (c.ptEx !== ex) {
        c.ptEx = ex;
        P.setExpr(ex.e || 'neutral');
        if (ex.a) P.act(ex.a);
      }
      const lv = this.ptTalk(who, talking);
      P.talkSim(lv === -1);
      P.update(clamp(c.t - (c.ptT ?? c.t), 0, 0.1), lv > 0 ? lv : 0);
      c.ptT = c.t;
      const sz = Math.round(R * 2 - 4 * s);
      const cv = (this.ptCineCv = this.ptCineCv || document.createElement('canvas'));
      if (cv.width !== sz) cv.width = cv.height = sz;
      const g2 = cv.getContext('2d');
      g2.clearRect(0, 0, sz, sz);
      P.draw(g2, sz, sz, { fit: 'bust' });
      x.drawImage(cv, cx - R + 2 * s, cy - R + 2 * s);
      x.fillStyle = 'rgba(0,0,0,0.18)';
      for (let y = cy - R + 2 * s; y < cy + R - 2 * s; y += 3) x.fillRect(cx - R + 2 * s, y, sz, 1);
    } else if (who === 'station') {
      // 軌道站的機械語音：不畫臉，畫聲波（render/portraits.js）
      const sz = Math.round(R * 2 - 4 * s);
      const cv = (this.ptCineCv = this.ptCineCv || document.createElement('canvas'));
      if (cv.width !== sz) cv.width = cv.height = sz;
      const lv = this.ptTalk ? this.ptTalk(who, talking) : null;
      const amp =
        lv === -1 ? 0.35 + 0.35 * Math.abs(Math.sin(c.t * 7.3) * Math.sin(c.t * 2.9)) : lv > 0 ? lv : 0;
      drawStationWave(cv.getContext('2d'), sz, sz, c.t, amp, S.color);
      x.drawImage(cv, cx - R + 2 * s, cy - R + 2 * s);
    } else {
      sticker(x, S.mark, cx, cy + 2 * s, {
        size: 46 * s,
        font: FL,
        align: 'center',
        fill: S.color,
        edgeW: 0,
      });
    }
    // 名字：說話者顏色的斜切名牌；下面一行頻道（黃綠的機器文字）
    const nm = who === 'echo' ? 'ECHO' : who === 'station' ? '軌道站' : S.name.replace(/（.*）/, '');
    slantTag(x, nm, cx - R, cy + R + 26 * s, {
      size: 17 * s,
      bg: S.color,
      sub: S.faction && FACTIONS[S.faction] ? FACTIONS[S.faction].short : '',
    });
    x.fillStyle = BC.acc;
    x.font = `600 ${11 * s}px ${FM}`;
    x.letterSpacing = 2 * s + 'px';
    x.textAlign = 'left';
    x.textBaseline = 'alphabetic';
    x.fillText((S.note || '') + '　// SECURE CHANNEL', cx - R, cy + R + 60 * s);
    x.letterSpacing = '0px';
    // 聲紋（黃綠的圓角條）
    const n = 22;
    const bw = (R * 2) / n;
    x.fillStyle = BC.acc;
    x.globalAlpha = k * 0.9;
    for (let i = 0; i < n; i++) {
      const a = talking ? 0.2 + Math.abs(Math.sin(c.t * 13 + i * 1.7) * Math.sin(c.t * 5.3 + i * 0.6)) : 0.06;
      const h = Math.max(3 * s, a * 34 * s);
      x.beginPath();
      x.roundRect(cx - R + i * bw, cy + R + 84 * s - h / 2, bw - 2.5 * s, h, (bw - 2.5 * s) / 2);
      x.fill();
    }
    x.restore();
  },
  // 抉擇倒數（文字風格）：上方的 DECISION 貼紙字＋警戒斜紋的倒數條（剩三成時換紅黑閃）＋秒數、
  // 各出口的光柱名牌（委託方顏色的斜切名牌＋黑底的代價說明）、四角的準星
  cineChoiceOv(x, W, H, lt, S) {
    const c = this.cine;
    const s = H / 900;
    const next = c.def.shots[c.shot + 1];
    const dur = (next ? next.at : c.def.dur) - S.at;
    const k = clamp(1 - lt / Math.max(0.1, dur), 0, 1);
    x.save();
    const top = (c.bar || 0) + 46 * s;
    const bw = Math.min(W * 0.36, 520 * s),
      bh = 20 * s;
    const lw = measure(x, 'DECISION', { size: 40 * s, font: FL });
    const x0 = W / 2 - (lw + bw + 120 * s) / 2;
    sticker(x, 'DECISION', x0, top, { size: 40 * s, font: FL, fill: BC.yel });
    const bx = x0 + lw + 26 * s;
    const hot = k < 0.3;
    x.beginPath();
    x.roundRect(bx - 3 * s, top - bh / 2 - 3 * s, bw + 6 * s, bh + 6 * s, bh);
    x.fillStyle = BC.white;
    x.fill();
    x.save();
    x.beginPath();
    x.roundRect(bx, top - bh / 2, bw, bh, bh / 2);
    x.fillStyle = '#222';
    x.fill();
    x.clip();
    const blink = hot && Math.floor(c.t * 6) % 2 ? 0.55 : 1;
    x.globalAlpha *= blink;
    hazard(x, bx, top - bh / 2, bw * k, bh, { c1: hot ? BC.red : BC.yel, off: c.t * 30 * s });
    x.restore();
    sticker(x, Math.max(0, dur - lt).toFixed(1), bx + bw + 16 * s, top, {
      size: 34 * s,
      font: FL,
      fill: hot ? BC.red : BC.white,
      edgeW: 0,
      inkW: 7 * s,
      shadow: 0,
    });
    // 出口的名牌
    for (const o of S.opts || []) {
      const p = this.cinePt({ ex: o.ex, o: [0, 6, 0] }).project(this.camera);
      if (p.z > 1 || Math.abs(p.x) > 1.1 || Math.abs(p.y) > 1.1) continue;
      const sx = (p.x * 0.5 + 0.5) * W,
        sy = (-p.y * 0.5 + 0.5) * H;
      const pulse = 1 + Math.sin(c.t * 6 + o.ex) * 0.03;
      x.save();
      x.translate(sx, sy);
      x.rotate(o.ex % 2 ? 0.05 : -0.05);
      x.scale(pulse, pulse);
      slantTag(x, o.name, 0, -16 * s, { size: 24 * s, bg: o.color, font: FL, align: 'center' });
      if (o.sub) {
        x.font = `700 ${15 * s}px ${FB}`;
        x.letterSpacing = '0px';
        const tw = x.measureText(o.sub).width + 24 * s;
        x.beginPath();
        x.roundRect(-tw / 2, 12 * s, tw, 28 * s, 10 * s);
        x.fillStyle = 'rgba(10,10,12,0.9)';
        x.fill();
        x.strokeStyle = o.color;
        x.lineWidth = 2 * s;
        x.stroke();
        x.fillStyle = '#fff';
        x.textAlign = 'center';
        x.textBaseline = 'middle';
        x.fillText(o.sub, 0, 26 * s);
      }
      x.restore();
    }
    // 四角的準星
    const m = 60 * s,
      y0 = (c.bar || 0) + 130 * s,
      y1 = H - (c.bar || 0) - m;
    for (const [px, py] of [
      [m, y0],
      [W - m, y0],
      [W - m, y1],
      [m, y1],
    ])
      cross(x, px, py, 16 * s, { col: 'rgba(255,255,255,0.75)' });
    x.restore();
  },
  // 監視器式的掃描線與雜訊（通訊、回憶）
  cineScan(x, W, H, lt) {
    x.save();
    x.fillStyle = 'rgba(0,0,0,0.16)';
    for (let y = 0; y < H; y += 3) x.fillRect(0, y, W, 1);
    const y = ((lt * 0.4) % 1) * H;
    x.fillStyle = 'rgba(160,220,255,0.05)';
    x.fillRect(0, y, W, H * 0.06);
    x.restore();
  },
  // ---------- 輸入：長按略過 ----------
  cineInput() {
    const c = this.cine;
    // 長按的時間用實際經過的時間（低 FPS 時主迴圈的 dt 有上限）
    const now = performance.now() / 1000;
    const rdt = Math.min(0.5, now - (c.inT || now));
    c.inT = now;
    // 劇場：空白鍵是暫停、Enter 不略過，只有長按 Esc 結束
    let hold = !!(this.keys.Escape || (!c.lib && (this.keys.Enter || this.keys.Space || this.cineTouch)));
    const gps = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const gp of gps || []) {
      if (!gp) continue;
      if ([0, 1, 9].some((i) => gp.buttons[i] && gp.buttons[i].pressed)) hold = true;
    }
    if (hold) {
      c.skipT += rdt;
      c.hintT = 2;
      if (c.skipT >= SKIP_HOLD) {
        c.skipT = 0;
        this.keys.Escape = this.keys.Enter = this.keys.Space = false;
        this.cineTouch = false;
        SFX.ui('back');
        this.cineEnd(true);
      }
    } else c.skipT = Math.max(0, c.skipT - rdt * 3);
  },
  // 劇本用：軌道站艙口的燈換顏色、藏起一個演員（含鑽地蟲的身體）
  cineStationLamps(color) {
    const c = this.cine;
    if (c && c.set && c.set.space) c.set.space.station.lampMat.color.set(color);
  },
  cineHide(id) {
    const A = this.cine && this.cine.actors.get(id);
    if (!A) return;
    if (A.obj) A.obj.visible = false;
    if (A.e) A.e.mesh.visible = false;
    for (const s of A.segs || []) s.visible = false;
  },
  // 點一下畫面：顯示略過的提示（觸控長按＝略過）
  cinePointer(down) {
    if (!this.cine) return;
    this.cine.hintT = 2.5;
    this.cineTouch = !!down;
  },
});
