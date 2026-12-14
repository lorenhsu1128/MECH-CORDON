// Game：主線任務模式（設計見 docs/campaign-design.md）
// 出擊狀態集中在 this.camp（之後多人由房主持有）：區段鏈、地圖上的出口、轉場、轉場整備、紀錄點、狀態延續（第 1 期）；
// 區段類型、主題變體／地標／時間與天候／深度／作戰區域形狀的排程、跨主題入口（第 2 期）
import { deepFoeK } from '../world/deep.js';
import { SFX } from '../audio/audio.js';
import { escHtml } from '../core/html.js';
import { clamp, pick, rnd } from '../core/math.js';
import {
  CHOICES,
  EXIT_REWARDS,
  SEG_TYPES,
  SORTIES,
  SORTIE_DEFAULT,
  TRANSITIONS,
  sortieBoss,
  transList,
  transMode,
} from '../data/campaign.js';
import { TOD_NAMES, planKeys, planSortie } from '../data/campaign-plan.js';
import { boardRegister } from '../data/board.js';
import { AC_ROSTER, ENEMY_TYPES, PART_DEFS, enemyScale } from '../data/enemies.js';
import { campaignTier } from '../data/boss-tier.js';
import { ACES, THEME_ACE } from '../data/foes.js';
import { BRIEFINGS, briefClient, FACTIONS, MEM_N, MEMORIES, speakerBadge, SPEAKERS } from '../data/story.js';
import { partById } from '../data/parts.js';
import { MechEntity } from '../entities/mech-entity.js';
import { PALETTES } from '../render/materials.js';
import { VARIANTS } from '../world/variants.js';
import { THEMES, World, corridorSpec } from '../world/world.js';
import { Game } from './game.js';
import { DS, MS } from '../core/scale.js';

const TRANS_T = 2.4; // 轉場演出秒數
const EXIT_R = 4 * MS; // 出口的觸發半徑
const EXIT_HOLD = 0.8; // 站進出口多久才出發
import { buildCampRing } from '../render/ground-marks.js';

const PAD_R = 3.5 * MS; // 補給台、資料終端的半徑
// 推進型的區段（docs/map-pacing-design.md）：大地圖、從作戰區域一側進場、敵人分成幾群、出口在另一側
const ADVANCE = ['battle', 'destroy', 'intel', 'breakthrough', 'extract', 'front'];
const WSLOTS = ['rarm', 'larm', 'rback', 'lback'];
const clone = (o) => JSON.parse(JSON.stringify(o));
// 紀錄點保存的欄位（this.camp 裡其餘的是執行中的狀態）
const CK_KEYS = [
  'sid',
  'seg',
  'seeds',
  'plan',
  'types',
  'trans',
  'usedTrans',
  'carry',
  'pending',
  'stats',
  'xpBonus',
  'earned',
  'time',
  'fails',
  'mods',
  'mods0',
  'modNext',
  'carryBy',
  'replay',
  'raid', // 獅型亂入（game/beast-raid.js）：這一場有沒有抽中、已經出現過
  'raidUsed',
  'heat',
  'rmods',
  'choice',
  'wingHire', // 委託板雇用的僚機（board.js）
  'wingK',
];
// 情報區段下載到的內容（第 3 期換成劇情資料表）
const INTEL = {
  wasteland: ['補給線的排程表：礦坑方面每 6 小時有一批運輸車', '舊企業的通訊紀錄：礦坑深處有東西被封存'],
  desert: ['礦坑結構圖：深層有大型空洞', '砲兵陣地的配置：砲台由周圍的發電機供電'],
  snow: ['冰原基地的巡邏表：暴風雪時哨兵會撤回室內', '舊觀測站的紀錄：冰層下有大型的熱源'],
  institute: ['研究紀錄：鑰匙計畫的第 7 號受試者還在運作', '深脈收容槽的讀數：濃度正在上升'],
  orbit: ['軌道站的日誌：「它」還在等待命令', '舊時代的設計圖：最上層有一台艦載機動兵器'],
  xylem: ['都市的管理日誌：最後一位居民在 30 年前離開', '海底電纜的配置：都市的電力來自軌道'],
  grid086: ['掘骸者的物資清單：他們在囤積燃料', '構造體的結構圖：底層有一座沒有登記的發電機'],
  spaceport: ['發射排程：最後一班火箭在 20 年前', '軌道站的座標：它還在上面'],
  industrial: ['集散場的貨運排程：武裝列車每天經過調度場兩次', '卡斯特隆的出貨清單：大量的重型榴彈'],
  dam: ['水壩的閘門控制碼：主壩的閘門可以從下游開啟', '艾瑟立克的電力需求表：數字大得不像是研究用的'],
  flooded: ['舊研究所的平面圖：地下有一層沒有登記的實驗室', '水質報告：汙染源在研究所的排水口'],
  ark: [
    '方舟的航行紀錄：它已經在這顆星球上繞了不知道幾千圈',
    '核心的存取紀錄：上一次的存取者，登錄號 KEY-06',
  ],
  volcano: [
    '方舟的補給排程：每個週期的終點，它都會開上軌道電梯的基座',
    '簽署者名冊：第一行是卡斯特隆的創辦人，最後一行的墨水還沒乾',
  ],
};

Object.assign(Game.prototype, {
  campStory() {
    const S = this.save;
    if (!S.story || typeof S.story !== 'object') S.story = {};
    if (!S.story.done || typeof S.story.done !== 'object') S.story.done = {};
    if (!Array.isArray(S.story.recent)) S.story.recent = [];
    if (!S.story.choices || typeof S.story.choices !== 'object') S.story.choices = {}; // 陣營抉擇（data/campaign.js 的 CHOICES）
    boardRegister(S.story); // 委託板的出擊（data/board.js）：紀錄點的檢查之前登記
    const ck = S.story.sortie;
    if (ck && (!SORTIES[ck.sid] || !Array.isArray(ck.plan) || !Array.isArray(ck.types)))
      S.story.sortie = null; // 舊版紀錄點
    return S.story;
  },
  campSortie() {
    return SORTIES[this.camp.sid];
  },
  // 紀錄點：主線寫在存檔的 story.sortie；自由出擊（camp.free，docs/free-sortie-design.md）只放在記憶體
  campCkGet() {
    return this.camp && this.camp.free ? this.freeCk || null : this.campStory().sortie;
  },
  campCkSet(ck) {
    if (this.camp && this.camp.free) this.freeCk = ck;
    else this.campStory().sortie = ck;
  },
  // 通訊的條件（data/story.js 的 COMMS）
  campCtx(extra = {}) {
    const c = this.camp,
      so = this.campSortie();
    return {
      sid: c.sid,
      seg: c.seg,
      type: this.campSegType(),
      theme: so.segs[c.seg].theme,
      chapter: so.chapter,
      fails: c.fails,
      ace: (c.ss && c.ss.ace) || '',
      cycle: this.campStory().cycle || 1,
      pick: (c.choice && c.choice.key) || this.campLastPick(so.chapter),
      ...this.campPickCtx(),
      ...this.campPrevCtx(),
      truth: this.campTruth().ok,
      wing: c.wingK || '', // 僚機（wing.js）
      bondHi: !!(c.wingK && this.wingBond(c.wingK) >= 3),
      raidWon: !!(this.campStory().raid && Object.keys(this.campStory().raid.won || {}).length), // docs/beast-script.md
      ...extra,
    };
  },
  // 這一周目的抉擇 1／抉擇 2（通訊的條件 c2／c4）：存檔裡的，或這次出擊中選的
  campPickCtx() {
    const ch = this.campStory().choices || {},
      cc = this.camp && this.camp.choice;
    const of = (id) => ch[id] || (cc && cc.id === id ? cc.key : '');
    return { c2: of('c2'), c4: of('c4') };
  },
  // 區段指定的專屬 AC：字串、{ 選項: AC }（依這一章為止最近的抉擇）或 { 抉擇 id: { 選項: AC } }
  campSegAce(seg) {
    const a = seg.ace;
    if (!a) return '';
    if (typeof a === 'string') return a;
    const pc = this.campPickCtx();
    for (const k in a) if (/^c\d$/.test(k) && typeof a[k] === 'object') return a[k][pc[k]] || '';
    return a[this.campCtx().pick] || '';
  },
  // 到這一章為止最近的陣營抉擇（第 3 章看第 2 章的抉擇 1）
  campLastPick(chapter) {
    const ch = this.campStory().choices;
    for (let k = chapter; k >= 1; k--) if (ch['c' + k]) return ch['c' + k];
    return '';
  },
  campLevel() {
    return this.campSortie().level + Math.floor(this.camp.seg / 2);
  },
  campSegType(i = this.camp.seg) {
    return this.camp.types[i] || this.campSortie().segs[i].pool[0];
  },
  // 區段的顯示名稱：主題・變體（時間）
  campSegName(i = this.camp.seg) {
    const seg = this.campSortie().segs[i],
      p = this.camp.plan[i] || {};
    if (this.campSegType(i) === 'air') return THEMES.airspace.name; // 空戰區段（seg-air.js）
    const v = p.variant && VARIANTS[seg.theme] ? VARIANTS[seg.theme][p.variant] : null;
    const roof = (v && v.theme && v.theme.roof) || THEMES[seg.theme].roof;
    return `${THEMES[seg.theme].name}${v ? '・' + v.name : ''}${p.tod && !roof ? `（${TOD_NAMES[p.tod]}）` : ''}`;
  },
  // 區段的 World 參數（campEnterSeg 與作戰室的全像地形 hub-holo.js 共用，地形才會一致）
  campSegWorld(so, i, type, p = {}, tr = {}) {
    const seg = so.segs[i];
    const bd = sortieBoss(seg, type);
    p = p || {};
    // 作戰區域：Boss、護送、防衛、補給用全區，精英用小型戰場，其餘照排程
    const zone = ['boss', 'escort', 'defend', 'supply', 'chase', 'colossus'].includes(type)
      ? 'full'
      : type === 'elite'
        ? 'arena'
        : p.zone || 'full';
    return {
      rail: !!(bd && bd.rail),
      road: type === 'escort' || type === 'chase',
      variant: p.variant,
      landmark: p.landmark,
      tod: p.tod,
      weather: p.weather,
      depth: p.depth,
      zone,
      zoneAxis: p.zoneAxis,
      entry: (tr || {}).entry,
      open: type === 'boss' || type === 'colossus' ? 1 : undefined, // Boss 與大型兵器的區段：地圖物件少一點（World.openArena）
      // 大地圖與邊緣進場（docs/map-pacing-design.md）：一般戰鬥、摧毀、情報、突破
      big: ADVANCE.includes(type) ? 1 : undefined,
      edge: ADVANCE.includes(type) ? 1 : undefined,
    };
  },
  // 預排的出擊（docs/hub-ui.md）：可以接的委託先排好種子、排程與第一段的類型，作戰室的全像戰略桌顯示的就是
  // 第一段真的地圖；campBegin 照它出擊（重打、危險條款不用）
  hubPrePlan(sid) {
    const st = this.campStory();
    st.pre = st.pre || {};
    if (st.pre[sid]) return st.pre[sid];
    const so = SORTIES[sid];
    const plan = planSortie(so, Math.random, st.recent);
    const seeds = so.segs.map(() => Math.floor(Math.random() * 1e9));
    const c0 = this.camp;
    this.camp = { sid, plan, seg: 0 };
    const pool0 = so.segs[0].pool.filter((t) => this.campTypeOk(t, 0));
    this.camp = c0;
    st.pre[sid] = { plan, seeds, type0: pick(pool0.length ? pool0 : ['battle']) };
    return st.pre[sid];
  },
  // 這個區段能不能是某種類型（護送要有公路）
  campTypeOk(type, i) {
    // 空戰：2026-12-03 起多人也有（seg-air.js、mp-host.js 的 hostAirInput、mp-client.js 的 airClientBegin）
    if (type !== 'escort' && type !== 'chase') return true;
    const seg = this.campSortie().segs[i],
      p = this.camp.plan[i] || {};
    const v = p.variant && VARIANTS[seg.theme] ? VARIANTS[seg.theme][p.variant] : null;
    const T = v && v.theme ? { ...THEMES[seg.theme], ...v.theme } : THEMES[seg.theme];
    return corridorSpec(T).kinds.includes('road');
  },

  // ---------- 出擊開始／紀錄點 ----------
  // o.replay＝從作戰紀錄重打（模組從零開始、不影響這一章持有的）、o.heat＝危險條款
  campBegin(sid = SORTIE_DEFAULT, o = {}) {
    if (this.srvGate(() => this.campBegin(sid, o))) return; // 伺服器預設組還在讀：讀完再進來（local-lib.js）
    const so = SORTIES[sid],
      st = this.campStory();
    {
      // 語音包先載入（轉場畫面與建地圖的時間），第一句通訊就不用等
      const B = BRIEFINGS[sid];
      if (this.voicePrefetch) this.voicePrefetch(B ? [B.speaker || briefClient(B, st.choices || {})] : []);
    }
    this.bossRank = null; // Boss 擊破評價（boss-tier.js）
    this.tierPartsBroken = 0;
    this.hkReset(); // 人員擊殺數（crowd.js）
    this.lootReset(); // 這次出擊拿到的素材與零件（loot.js）
    // 作戰室預排的（全像戰略桌顯示的第一段地圖）；重打、危險條款另外排
    // 自由出擊（o.free＝作戰設定，game/free-ops.js）：排程由作戰設定決定、不寫 recent
    const pre = !o.free && !o.replay && !(o.heat && Object.keys(o.heat).length) && st.pre && st.pre[sid];
    if (st.pre && !o.free) delete st.pre[sid];
    const plan = o.plan ? o.plan : pre ? pre.plan : planSortie(so, Math.random, st.recent);
    if (!o.free) st.recent = [...st.recent, ...planKeys(so, plan)].slice(-40);
    this.camp = {
      sid,
      seg: 0,
      seeds: pre ? pre.seeds.slice() : so.segs.map(() => Math.floor(Math.random() * 1e9)),
      plan,
      types: [],
      trans: [TRANSITIONS.drop],
      usedTrans: [],
      carry: { hp: 1, kits: null, ammo: {} },
      pending: null,
      stats: { 0: { kills: 0, dmg: 0, rev: 0, taken: 0, xp: 0, pf: {} } },
      xpBonus: 0,
      earned: 0,
      time: 0,
      fails: 0,
      replay: !!(o.replay || o.free), // 自由出擊沿用重打的隔離（模組從零開始、抉擇不寫進存檔）
      heat: o.heat || {},
      rmods: [],
    };
    this.raidRoll(so, o); // 獅型亂入：這一場有沒有（game/beast-raid.js）
    if (o.free) {
      this.camp.free = o.free;
      if (o.free.wing) {
        this.camp.wingHire = true; // 僚機（wing.js）：照委託板的雇用
        this.camp.wingK = o.free.wing;
      }
    }
    // 指定各段的類型（自由出擊的作戰設定；量測腳本 perf-campaign.js 的 --types 也用）
    if (Array.isArray(o.types)) this.camp.types = o.types.slice();
    // 戰術模組：這一章持有的（換章時清空）；放棄出擊時退回出擊開始時的狀態
    this.camp.mods0 = this.campMods(so.chapter).map((m) => ({ ...m }));
    const pool0 = so.segs[0].pool.filter(
      (t) => this.campTypeOk(t, 0) && !(o.heat && o.heat.nosupply && t === 'supply'),
    );
    if (!this.camp.types[0])
      this.camp.types[0] =
        pre && pool0.includes(pre.type0) ? pre.type0 : pick(pool0.length ? pool0 : ['battle']);
    this.campCheckpoint();
    this.campShowTrans(TRANSITIONS.drop, true);
  },
  // 從存檔的紀錄點還原（車庫的「繼續主線出擊」、失敗後重試）
  campRestore() {
    const ck = this.campCkGet();
    if (!ck) return false;
    const fails = this.camp ? this.camp.fails : ck.fails || 0;
    const free = this.camp && this.camp.free;
    this.camp = clone(ck);
    this.camp.fails = fails;
    // 拿掉的區段類型（2026-11-09 的潛入）：舊紀錄點裡已經決定的段改成情報（同樣是資料終端）
    if (Array.isArray(this.camp.types))
      this.camp.types = this.camp.types.map((t) => (t && !SEG_TYPES[t] ? 'intel' : t));
    if (free) this.camp.free = free;
    if (ck.mods) this.campSetMods(ck.mods); // 紀錄點之後拿到的模組不算
    return true;
  },
  campCheckpoint() {
    this.camp.mods = this.campMods().map((m) => ({ ...m }));
    const ck = {};
    for (const k of CK_KEYS) ck[k] = this.camp[k];
    this.campCkSet(clone(ck));
    if (!this.camp.free) this.writeSave();
    if (this.camp.seg > 0) SFX.aiPlay('checkpoint_saved', 0.5, 1, 0.02, 0.5, null, 'ui'); // 紀錄點記下
    // 多人：紀錄點也給客機一份（房主遷移時由新房主接手）
    // 自由出擊：臨時出擊的定義與作戰設定也給（新房主接手時要用）
    if (this.campMp())
      this.net.tr.broadcast({
        t: 'cck',
        ck: clone(ck),
        free: this.camp.free || null,
        fr: this.camp.sid === 'fr' ? SORTIES.fr : null,
      });
  },

  // ---------- 區段 ----------
  campEnterSeg() {
    const c = this.camp,
      so = this.campSortie(),
      seg = so.segs[c.seg],
      S = this.save;
    const type = this.campSegType();
    const L = this.campLevel();
    const bd = sortieBoss(seg, type);
    const seed = c.seeds[c.seg];
    // 空戰區段（seg-air.js）：這一段的地圖換成空域
    const air = type === 'air';
    const theme = air ? 'airspace' : seg.theme;
    const W = air ? {} : this.campSegWorld(so, c.seg, type, c.plan[c.seg], c.trans[c.seg]);
    // 轉場畫面時先建好的地圖（campPrebuild）：同一段、同樣的參數就沿用，不讓 clearMission 丟掉
    const pre = this.campPreTake(c.seg, JSON.stringify([theme, seed, L, W]));
    const wb = pre && this.warmBusy; // 預建地圖的預熱還在進行：clearMission 會清掉，接著用
    this.clearMission();
    if (wb) this.warmBusy = wb;
    this.worldSeed = seed;
    this.worldTheme = theme;
    this.styleRefresh();
    this.world = pre || new World(this.scene, theme, seed, L, null, W);
    if (pre) {
      // 地圖的著色器與資源在轉場時已經做過；機體、敵人、裝置是現在才加的，照樣再預熱一次（大多已編好，只剩上傳）。
      // 轉場時的預熱還沒做完：等它做完再補一次（render-setup.js 的 warmAgain），不中斷重來
      if (this.warmBusy) this.warmAgain = true;
      else {
        this.warmWorld = this.warmNote = null;
        this.warmExtra = null;
        this.warmLite = pre.warmPrimed ? pre : null; // 這次的 warmPrime 只上傳新加的東西
      }
    }
    this.isClient = false;
    this.net.spawnReg = {};
    this.mpStats = c.stats;
    this.world.applyLight(this);
    this.campRuleFog(); // 委託板的「濃霧」
    this.sun.position.set(40, 80, 30);
    const mp = this.campMp();
    if (mp)
      this.campMpSpawn(); // 多人：每位玩家各自的模組與上一段的狀態（campaign-mp.js）
    else {
      // 委託板的「借用的機體」：用委託方準備的組裝（board.js）
      const loan = this.campRule('loaner') && (so.asm || (c.free && c.free.asm));
      this.player = new MechEntity(this, loan || S.asm, this.myPal(), {
        team: 'player',
        name: 'KEYSTONE',
        palKey: this.myPalKey(),
        slot: 0,
        pilot: this.campPilotPm(), // 駕駛員（PvE）＋戰術模組
      });
      this.placeStart(this.player); // 邊緣進場時在作戰區域的一側（mission.js）
      this.players = [this.player];
      this.campApplyCarry(this.player);
    }
    const np = mp ? this.players.length : 1;
    this.enemies = [];
    this.waves = [];
    this.missionT = 0;
    this.boss = null;
    this.bosses = [];
    this.bossDef = null;
    this.missionEarned = 0;
    this.bountyPops = [];
    this.levelName = this.campSegName();
    this.isBossLevel = !!bd;
    this.enemyPointsTotal = 0;
    const sc = enemyScale(L, np),
      dk = bd ? { hp: 1, dmg: 1 } : deepFoeK(this.world), // 垂直主題的深層：一般敵人每層加強（world/deep.js）
      scaleHp = sc.hp * (c.heat && c.heat.shield ? 1.35 : 1) * dk.hp,
      scaleDmg = sc.dmg * dk.dmg;
    this.scaleHp = scaleHp;
    this.scaleDmg = scaleDmg;
    c.cleared = false;
    c.exits = [];
    c.hint = '';
    c.vote = null;
    c.ss = { type, np }; // 這個區段執行中的狀態（不進紀錄點）
    document.getElementById('bossBar').style.display = 'none';
    this.campSpawnType(type, L, bd);
    this.wingSpawn(); // 僚機（wing.js；多人也有：跟著房主）
    this.nemPlan(type); // 宿敵闖入（nemesis.js；多人時從全員的宿敵抽）
    c.ss.n0 = this.enemies.length;
    if (['battle', 'destroy', 'intel', 'breakthrough'].includes(c.ss.type || type)) this.outpostsPlan(L); // 據點與補給箱
    if (c.ss.type !== 'supply') this.devPlan(); // 地圖互動裝置（devices.js）
    this.crowdPlan(); // 地圖上的小人（crowd.js；人員擊殺數整次出擊累計，campBegin 歸零）
    this.waveAlerted = false;
    this.planVehicles();
    if ((bd && bd.rail) || type === 'escort' || type === 'chase') this.vehPlan = [];
    const post = this.segH('Post', type);
    if (post) post.call(this); // 新的區段類型：裝置與掉落物之後的擺放（seg-ops.js；devPlan、planVehicles 會清掉它們）
    if (mp) {
      this.net.tr.broadcast(this.campStartMsg());
      this.netEvents = [];
      this.snapAcc = 0;
    }
    this.state = 'play';
    this.showScreen('');
    this.lastT = performance.now();
    this.camZoom = this.camBase();
    this.camCU = null;
    this.camSnap(); // 鏡頭直接到起點
    this.renderWeaponHud(true);
    this.viewReset();
    const segTxt = `區段 ${c.seg + 1}／${so.segs.length}【${SEG_TYPES[type].name}】`;
    this.flashMsg(
      segTxt + this.levelName,
      0xffb020,
      2.6,
      c.seg === 0
        ? { k: 'start', m: '作戰開始', s: `${so.name}　${segTxt}` }
        : { k: 'seg', m: this.levelName, s: segTxt },
    );
    this.goalIntro();
    // 沿用轉場時預建的地圖：一按出擊就蓋上載入畫面（預熱還在進行時主迴圈停住，不會走到 renderMain 蓋上）
    if (pre) this.loadCover(true);
    const lm = this.world.landmark && this.world.landmark.name;
    if (lm) setTimeout(() => this.camp && this.state === 'play' && this.flashAlert(`地標：${lm}`), 2800);
    // 通訊（data/story.js）
    const ctx = this.campCtx();
    if (c.seg === 0 && !c.started) {
      c.started = true;
      this.campComm('sortieStart', ctx);
    }
    this.campComm('segStart', ctx);
    // 突破區段沒清除就離開時，選模組延到這一段開始
    if (c.modNext) {
      const f = c.modNext;
      c.modNext = null;
      setTimeout(() => this.camp && this.state === 'play' && this.campOpenPick(f), 600);
    }
  },
  // 依區段類型生成敵人與目標物
  campSpawnType(type, L, bd) {
    const c = this.camp,
      ss = c.ss,
      sh = this.scaleHp,
      sd = this.scaleDmg;
    const seg = this.campSortie().segs[c.seg],
      p = c.plan[c.seg] || {};
    // 一般敵人＋主題專屬敵人（data/foes.js）
    const comp = (lv) => this.foeMix(this.rollComp(Math.max(1, lv), ss.np || 1), seg.theme, p.depth || 0);
    if (type === 'boss') {
      // Boss 改版的刁鑽度：出擊所在的章＋周目，殘響 Boss 固定 8（data/boss-tier.js）
      const tier = campaignTier(this.campSortie().chapter, (this.save.story || {}).cycle || 1, bd.echo);
      this.spawnBossDef(bd, sh, sd, tier);
      if (bd.kind) this.simMark('bosses', bd.kind, tier);
      // 危險條款：Boss 一開始就是第二型態
      // 殘響化的 Boss（第 3 周目的 ECHO 委託，data/campaign.js 的 echoBoss）也是
      if ((c.heat && c.heat.p2) || bd.echo) for (const b of this.bosses) b.forceP2 = true;
      document.getElementById('bossBar').style.display = 'block';
      document.getElementById('bossName').textContent = bd.name;
    } else if (type === 'elite') {
      // 具名 AC（強化）＋少數護衛
      // 主題的專屬 AC（劇情角色）；沒有時用一般的具名 AC
      // 區段指定的（依抉擇）＞主題的；別的主題的專屬 AC 是跨章節再登場（強化）
      const ace = seg.acr ? '' : this.campSegAce(seg) || THEME_ACE[seg.theme];
      const key = ace || (AC_ROSTER[seg.acr] ? seg.acr : pick(Object.keys(AC_ROSTER))); // acr：自由出擊指定的具名 AC
      const r = ace ? ACES[ace] : AC_ROSTER[key];
      const up = ace && ACES[ace].theme !== seg.theme ? 1.15 : 1;
      if (ace) {
        ss.ace = ace;
        this.simMark('aces', ace);
      }
      const e = this.spawnEnemy({
        name: r.name,
        asm: r.randomAsm ? this.foeRandomAsm() : r.asm,
        pal: r.pal,
        scale: 1,
        hpMul: r.hpMul * sh * 1.3 * up,
        dmgMul: r.dmgMul * sd * (up > 1 ? 1.1 : 1),
        stabMul: r.stabMul * 1.3,
        ai: r.ai,
        wantDist: r.wantDist,
        speedMul: r.speedMul,
        turnRate: r.turnRate,
        amphib: r.amphib,
        ace: true,
      });
      this.bosses = [e];
      ss.elite = e;
      e.isElite = true; // 精英區段的具名 AC：掉能量核心（loot.js）
      for (const t of comp(L - 2).slice(0, 2)) this.spawnType(t, sh, sd);
      document.getElementById('bossBar').style.display = 'block';
      document.getElementById('bossName').textContent = `敵對機甲「${r.name}」`;
      this.flashAlert(r.intro || `敵對機甲「${r.name}」`);
    } else if (type === 'destroy') {
      const n = 3 + (L >= 4 ? 1 : 0);
      this.spawnComp(comp(L - 1), 1, sh, sd);
      // 推進型（docs/map-pacing-design.md）：目標設施放在各敵群那裡，由敵群守著
      ss.targets = this.campAtGroups(n).map((pos) => this.campObjective(pos, 'enemy'));
    } else if (type === 'defend') {
      const pos = this.campSpots(1, 'near')[0];
      ss.defend = this.campObjective(pos, 'ally');
      // 一般戰鬥的 1.4 倍、照一般的分波（3～5 波，敵對機甲在最後一波），一開始就交戰。以前是三整組編成、
      // 第一組一開場全部上場：編成隨等級變大，第 6 章一開場約 20 台、總共約 60 台＋3 台機甲，守不住（2026-11-17 使用者回報）
      const base = comp(L);
      const body = base.filter((t) => t !== 'ac' && !(ENEMY_TYPES[t] || {}).roster);
      const extra = body.slice(0, Math.round(body.length * 0.4));
      this.spawnComp([...extra, ...base], ss.np || 1, sh, sd, false);
      setTimeout(() => SFX.aiPlay('objective_alarm', 0.7, 1, 0.02, 1, null, 'ui'), 1500);
      this.flashAlert('防衛目標遭到攻擊 — 擊退所有敵軍');
    } else if (type === 'escort' && this.world.corridor) {
      this.campConvoy();
    } else if (type === 'breakthrough') {
      ss.brk = { t: 75, waveT: 10 };
      this.spawnComp(comp(L), 1, sh, sd, false); // 突破：一開始就在交戰
      this.campSpawnExits();
      this.flashAlert('突破任務：不必全滅，抵達任一出口即可');
    } else if (type === 'supply') {
      const pos = this.campSpots(1, 'near')[0];
      ss.pad = { pos, t: 0, used: false, group: this.campRing(pos, 0x7ee081, '補給') };
    } else if (type === 'intel') {
      this.spawnComp(comp(L - 1), 1, sh, sd);
      // 推進型：資料終端在最深的敵群那裡
      const pos = this.campAtGroups(1, true)[0];
      ss.intel = { pos, t: 0, done: false, group: this.campRing(pos, 0x7fc8ff, '資料終端') };
    } else if (this.segH('Spawn', type)) {
      this.segH('Spawn', type).call(this, L, comp); // 主線擴充的新區段類型（seg-ops.js）
    } else {
      ss.type = 'battle';
      this.spawnComp(comp(L), 1, sh, sd);
    }
  },
  // 目標物：敵方設施（摧毀）或友方據點（防衛），外觀用發生器模型、不動不開火
  campObjective(pos, team) {
    const P = PART_DEFS.pylon;
    const o = {
      name: team === 'ally' ? '防衛目標' : '目標設施',
      asm: P.asm,
      pal: team === 'ally' ? 'ally' : 'enemy',
      scale: 1.3,
      hpMul: (team === 'ally' ? 2.4 : 0.9) * this.scaleHp,
      dmgMul: 0,
      stabMul: 99,
      ai: 'objective',
      modelKind: 'part',
      vehKey: 'pylon',
      radius: 1.8,
      flying: true,
      hoverH: 0,
      at: pos,
    };
    if (team === 'enemy') {
      const e = this.spawnEnemy(o);
      e.noPush = true;
      return e;
    }
    o.palKey = o.pal;
    o.team = 'ally';
    const a = new MechEntity(this, o.asm, PALETTES[o.pal], o);
    a.pos.copy(pos);
    a.mesh.position.copy(pos);
    a.allyT = 1e9;
    a.noPush = true;
    this.registerSpawn(a);
    this.allies.push(a);
    return a;
  },
  // 護送：三台友方裝甲車沿公路從一端開到另一端，玩家從車隊旁出發
  campConvoy() {
    const w = this.world,
      c = this.camp;
    const S = w.trackS * 0.8;
    const dirS = Math.random() < 0.5 ? 1 : -1;
    const path = w.corridorPath(-S * dirS, S * dirS, 8 * DS);
    const start = path[0];
    const sp = w.corridorPoint(-S * dirS + dirS * 10 * DS, 9 * DS);
    this.player.pos.set(sp.x, w.terrainHeight(sp.x, sp.z), sp.z);
    let leader = null;
    c.ss.convoy = [];
    for (let i = 0; i < 3; i++) {
      const at = w.corridorPoint((-S - i * 9 * DS) * dirS, 0); // 起點後方依序排開
      const o = {
        name: '護送車輛',
        asm: {
          head: 'h_hv',
          core: 'c_hv',
          arms: 'a_hv',
          legs: 'l_tk',
          booster: 'b_std',
          generator: 'g_std',
          fcs: 'f_std',
          rarm: 'w_none',
          larm: 'w_none',
          rback: 'bw_none',
          lback: 'bw_none',
        },
        pal: 'ally',
        palKey: 'ally',
        team: 'ally',
        scale: 0.9,
        hpMul: 1.8 * this.scaleHp,
        dmgMul: 0,
        stabMul: 99,
        ai: 'convoy',
        modelKind: 'vehicle',
        radius: 2,
        speedMul: 0.8,
        path,
        convoySpeed: 0.32,
        leader,
      };
      const a = new MechEntity(this, o.asm, PALETTES.ally, o);
      a.pos.set(at.x, at.y, at.z);
      a.mesh.position.copy(a.pos);
      a.yaw = a.aimYaw = Math.atan2(-(path[1].x - start.x), -(path[1].z - start.z));
      a.allyT = 1e9;
      this.registerSpawn(a);
      this.allies.push(a);
      c.ss.convoy.push(a);
      leader = a;
    }
    c.ss.waveT = 6;
    this.flashAlert('護送任務：保護車隊抵達公路的另一端');
  },
  // 帶進下一段的狀態：AP 比例、修復套件、各武器槽的彈藥比例（換武器時沿用被換下那把的比例）
  campCaptureEnt(p, prev) {
    const cy = { hp: 1, kits: null, ammo: { ...((prev && prev.ammo) || {}) } };
    cy.hp = p.dead ? 0.01 : clamp(p.hp / p.maxHp, 0.01, 1);
    cy.kits = p.kits;
    for (const s of WSLOTS) {
      const w = p.weapons[s];
      if (w && !w.dropped && w.def.ammo > 0) cy.ammo[s] = clamp(w.ammo / w.def.ammo, 0, 1);
    }
    return cy;
  },
  campCapture() {
    if (this.player) this.camp.carry = this.campCaptureEnt(this.player, this.camp.carry);
  },
  campApplyCarry(p, cy = this.camp.carry) {
    p.hp = Math.max(1, Math.round(p.maxHp * clamp(cy.hp == null ? 1 : cy.hp, 0, 1)));
    if (cy.kits != null) p.kits = clamp(cy.kits, 0, p.kitsMax);
    for (const s of WSLOTS) {
      const w = p.weapons[s];
      if (!w || !(w.def.ammo > 0) || cy.ammo[s] == null) continue;
      w.ammo = Math.round(w.def.ammo * cy.ammo[s]);
      if (w.def.mag) w.mag = Math.min(w.def.mag, w.ammo);
    }
  },
  // 目標還沒完成時，敵人全滅也不算清除（護送、情報、突破）
  campBlockClear() {
    const ss = this.camp.ss || {};
    if (ss.convoy && !ss.convoyDone) return true;
    if (ss.intel && !ss.intel.done) return true;
    if (ss.brk) return true;
    const blk = this.segH('Block');
    return !!(blk && blk.call(this));
  },
  // 區段清除：發放上一個出口選的獎勵；最後一段就結束出擊，否則開出口
  campCleared() {
    const c = this.camp,
      so = this.campSortie();
    if (this.campBlockClear()) return;
    c.cleared = true;
    SFX.cue('clear');
    if ((c.ss && c.ss.type) !== 'supply') this.flairFinishAll('clear'); // 收尾姿勢（entities/mech-flair.js）
    const last = c.seg >= so.segs.length - 1;
    // 最後一段的模組獎勵在結果畫面選
    if (c.pending && last && EXIT_REWARDS[c.pending].faction) c.endPick = EXIT_REWARDS[c.pending].faction;
    else if (c.pending) this.campGrant(c.pending);
    c.pending = null;
    // 傳說模組（主線擴充 B3）：精英、大型兵器擊破後的三選一固定有一個；最後一段（含 Boss）在結果畫面
    const lgSeg = ['elite', 'colossus', 'boss'].includes((c.ss && c.ss.type) || this.campSegType());
    if (lgSeg && last) c.legendEnd = true;
    else if (lgSeg) {
      setTimeout(() => this.camp && this.campQueuePick(null, '擊破獎勵：含傳說模組', true), 900);
      if (this.campMp()) this.campMpPick(null, true, '擊破獎勵：含傳說模組'); // 客機各自選（campaign-mp.js）
    }
    if (last) {
      this.state = 'ending';
      this.flashMsg('作戰目標達成', 0x7ee081, 2, { k: 'clear', m: '作戰目標達成', s: 'OBJECTIVE COMPLETE' });
      setTimeout(() => this.state === 'ending' && this.campEnd(true, false), 1800);
      return;
    }
    if (this.world.zoneShape === 'staged' && !c.ss.expanded) {
      c.ss.expanded = true;
      this.world.expandZone();
    }
    if (!c.exits.length) this.campSpawnExits();
    this.segAirExits(); // 空戰區段：出口浮在飛行高度（seg-air.js）
    this.flashMsg('區段清除 — 選擇出口前往下一區', 0x7ee081, 2.4, {
      k: 'clear',
      m: '區段清除',
      s: 'AREA CLEAR — 選擇出口前往下一區',
    });
    SFX.ui(null, 'exit_open');
    // 這一段沒有專屬的通訊時，ECHO 以系統提示說出口開了（輪流換說法）
    if (!this.campComm('exitsOpen', this.campCtx())) this.voiceCue('exits');
  },
  campGrant(k) {
    const p = this.player,
      L = this.campLevel();
    if (k === 'coam') {
      const v = Math.round((4000 + L * 1500) / 100) * 100;
      this.save.coam += v;
      this.missionEarned = (this.missionEarned || 0) + v;
      this.bountyPops.push({ txt: '+' + v.toLocaleString() + ' SP', life: 2.2, y: 0 });
      this.writeSave();
      this.flashMsg(`出口獎勵：資金 +${v.toLocaleString()}`, 0xffc040, 2);
      if (this.campMp()) this.campMpCoam(v); // 每位玩家各自入帳
    } else if (k === 'repair' && p) {
      for (const q of this.campMp() ? this.players : [p]) {
        if (q.dead) continue;
        q.hp = Math.min(q.maxHp, q.hp + Math.round(q.maxHp * 0.35));
        for (const s of WSLOTS) {
          const w = q.weapons[s];
          if (w && !w.dropped && w.def.ammo > 0)
            w.ammo = Math.min(w.def.ammo, w.ammo + Math.ceil(w.def.ammo * 0.35));
        }
        this.fx.ring(q.center(), 5, 0x7ee081);
      }
      this.flashMsg('出口獎勵：修理與補給', 0x7ee081, 2);
    } else if (k === 'gear') {
      this.gearReward('出口獎勵'); // 零件品級（gear-loot.js）：多人時每位玩家各自一件
    } else if (k === 'xp') {
      const v = 120 + L * 30;
      this.camp.xpBonus += v;
      this.flashMsg(`出口獎勵：駕駛員經驗 +${v}`, 0x7fc8ff, 2);
    } else if (EXIT_REWARDS[k] && EXIT_REWARDS[k].faction) {
      // 戰術模組：三選一（單人暫停遊戲；多人每人各自選、不暫停）
      if (this.state === 'play') {
        this.campOpenPick(EXIT_REWARDS[k].faction);
        if (this.campMp()) this.campMpPick(EXIT_REWARDS[k].faction);
      } else this.camp.modNext = EXIT_REWARDS[k].faction;
    }
  },

  // ---------- 位置 ----------
  // 推進型區段的機能物件：放在敵群旁邊的空地（deep＝從最深的開始）；沒有分群或不夠時用 campSpots 補
  campAtGroups(n, deep = false) {
    const w = this.world,
      out = [];
    const gs = (this.encGroups || []).map((g) => g.pos);
    if (deep) gs.reverse();
    for (const a of gs) {
      if (out.length >= n) break;
      const sp = w.spawnPoint(this.player.pos, this.enemies.map((e) => e.pos).concat(out), a, 20 * DS);
      out.push(new THREE.Vector3(sp.x, w.terrainHeight(sp.x, sp.z), sp.z));
    }
    if (out.length < n) out.push(...this.campSpots(n - out.length, 'inner'));
    return out;
  },
  // 在作戰區域裡找 n 個空地：edge＝靠近作戰區域邊緣（接力型出口）、inner＝場內、near＝出生點附近（12～22 m）
  campSpots(n, kind) {
    const w = this.world,
      p = this.player.pos,
      Z = w.zoneHome, // 相接的地圖：這一段開始時的那一格（出口在起點的另一側；玩家走到別格時結果搬到他附近的那一份）
      out = [];
    const ex = Math.min(Z[1] - Z[0], Z[3] - Z[2]);
    const free = (x, z) =>
      w.slopeOK(x, z) &&
      !w.isVoid(x, z) &&
      !w.isReserved(x, z, 3 * MS) &&
      !w.offLimits(x, z) &&
      !w.onCorridor(x, z, 2 * MS) &&
      // 上方有橋面、甲板、高台（出口照地形的高度擺，會在它們底下，從上面那層踩不到；完整遊玩測試約 1～3%）
      !(w.groundAt(x, z, w.terrainHeight(x, z) + 200) > w.terrainHeight(x, z) + 1.5) &&
      !w.obstacles.some((o) =>
        o.kind === 'box'
          ? Math.abs(x - o.x) < o.w / 2 + 4 * MS && Math.abs(z - o.z) < o.d / 2 + 4 * MS
          : Math.hypot(x - o.x, z - o.z) < o.r + 4 * MS,
      ) &&
      // 機體站得進去：用機體的碰撞試一次，會被推開的不要（上面只看沒有旋轉的方塊與圓柱；2026-12-14 完整遊玩量測：
      // 研究特區的洞窟變體出口在障礙物裡，機體走到旁邊就被推回 12 m 外，那一段永遠出不去）
      standable(x, z);
    const standable = (x, z) => {
      const y = w.terrainHeight(x, z);
      const [cx, cz] = w.collide(x, z, y, 1.4 * MS);
      return Math.hypot(cx - x, cz - z) < 0.3;
    };
    const gap = kind === 'near' ? 0 : ex * 0.35;
    // 推進型區段（邊緣進場）：出口在起點的另一側（往前的深度 60% 以後）
    const s = w.start,
      adv = kind !== 'near' && s && ADVANCE.includes((this.camp && this.camp.ss && this.camp.ss.type) || '');
    const D = adv ? (s.fx ? (s.fx > 0 ? Z[1] - s.x : s.x - Z[0]) : s.fz > 0 ? Z[3] - s.z : s.z - Z[2]) : 0;
    // 找不到時分段放寬：450 次之後間距減半、離玩家的距離不限；推進型區段 700 次之後邊緣與間距不限，
    // 但一直要求在前方（深度 55% 以後），不退回 spawnPoint（那會把出口放在起點附近）
    const T = adv ? 1100 : 600;
    for (let t = 0; t < T && out.length < n; t++) {
      let x, z;
      if (kind === 'near') {
        const a = Math.random() * Math.PI * 2,
          r = rnd(12, 22) * DS;
        x = p.x + Math.cos(a) * r;
        z = p.z + Math.sin(a) * r;
      } else {
        x = rnd(Z[0] + 6 * MS, Z[1] - 6 * MS);
        z = rnd(Z[2] + 6 * MS, Z[3] - 6 * MS);
      }
      if (!w.inZone(x, z, 5 * MS) && !w.zoneGoal) continue;
      if (kind === 'edge' && !(adv && t >= 700)) {
        const de = Math.min(x - Z[0], Z[1] - x, z - Z[2], Z[3] - z);
        if (de > ex * (t < 450 ? 0.2 : 0.3)) continue;
      }
      if (adv && (x - s.x) * s.fx + (z - s.z) * s.fz < D * (t < 450 ? 0.6 : 0.55)) continue;
      if (!free(x, z)) continue;
      if (kind !== 'near' && t < 450 && Math.hypot(x - p.x, z - p.z) < ex * 0.3) continue;
      if (
        out.some(
          (q) => Math.hypot(q.x - x, q.z - z) < Math.max(gap, 10 * DS) * (t < 450 ? 1 : t < 700 ? 0.5 : 0.25),
        )
      )
        continue;
      out.push(new THREE.Vector3(x, w.terrainHeight(x, z), z));
    }
    if (w.torus && kind !== 'near') for (const q of out) w.img(q);
    while (out.length < n) {
      const sp = w.spawnPoint(p, out);
      out.push(new THREE.Vector3(sp.x, w.terrainHeight(sp.x, sp.z), sp.z));
    }
    return out;
  },
  // 地面光環＋光柱＋標籤（出口、補給台、資料終端共用；不碰撞、不投影）
  campRing(pos, color, title, sub, r = PAD_R) {
    if (this.world) (this.world.protect = this.world.protect || []).push(pos.clone()); // 地圖物件的局部打穿避開（destruct.js）
    const g = buildCampRing(pos, color, title, sub, r);
    this.scene.add(g);
    return g;
  },
  campDisposeGroup(g) {
    if (!g) return;
    this.scene.remove(g);
    g.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
  },

  // ---------- 出口 ----------
  campSpawnExits() {
    const c = this.camp,
      so = this.campSortie(),
      cur = so.segs[c.seg],
      ni = c.seg + 1,
      next = so.segs[ni];
    if (!next) return;
    const mode = transMode(cur, next);
    const Ln = so.level + Math.floor(ni / 2); // 下一段的等級（出口獎勵的資金與經驗）
    let types = next.pool.filter(
      (t) => this.campTypeOk(t, ni) && !(c.heat && c.heat.nosupply && t === 'supply'),
    );
    if (!types.length) types = ['battle'];
    types = types.sort(() => Math.random() - 0.5);
    // 獎勵：一般獎勵與委託方的戰術模組混合，至少一個出口是模組
    const mods = Object.keys(EXIT_REWARDS)
      .filter((k) => EXIT_REWARDS[k].faction)
      .sort(() => Math.random() - 0.5);
    const plain = Object.keys(EXIT_REWARDS)
      .filter((k) => !EXIT_REWARDS[k].faction)
      .sort(() => Math.random() - 0.5);
    const rewards = [mods[0], ...[mods[1], plain[0], plain[1], mods[2]].sort(() => Math.random() - 0.5)];
    const n = Math.min(3, Math.max(2, types.length), rewards.length);
    // 陣營抉擇：這一段的出口換成互斥的抉擇出口（每個選項一個，獎勵是該委託方的模組）
    const CH = cur.choice && CHOICES[cur.choice];
    if (CH) {
      // 周目限定的選項（真結局）
      const cyc = this.campStory().cycle || 1;
      // 周目限定的選項（真結局）；need: 'truth' 另外要完成全部的紫色委託
      const truth = this.campTruth().ok;
      const opts = CH.opts.filter((o) => (!o.cycle || cyc >= o.cycle) && (o.need !== 'truth' || truth));
      const spots = this.campSpots(opts.length, mode === 'relay' ? 'edge' : 'inner');
      const trs = transList(next.theme, mode).slice();
      c.exits = spots.map((pos, i) => {
        const o = opts[i],
          type = types[i % types.length],
          tr = trs[i % trs.length];
        const L = this.campExitLabel('mod_' + o.faction, type, tr.title, o.key, cur.choice, Ln);
        const group = this.campRing(pos, L.color, L.label, L.sub, EXIT_R);
        this.fx.ring(pos.clone().setY(pos.y + 0.2), 6, 0xff5050);
        return { pos, reward: 'mod_' + o.faction, type, mode, tr, t: 0, group, choice: o.key, lab: L };
      });
      this.flashMsg(CH.name, 0xff8a50, 3, { k: 'choice', m: '抉擇', s: CH.name });
      this.campComm('choice', this.campCtx());
      const card = () =>
        this.campChoiceCard(
          cur.choice,
          opts.map((o) => o.key),
        ); // 說明卡：各選項的獎勵、路線、宿敵（guide.js）
      // 抉擇演出（選前，在目前的戰場上播；game/cine.js）播完再顯示說明卡
      if (!this.campChoiceCine(cur.choice, 'pre', card, opts)) card();
      return;
    }
    const spots = this.campSpots(n, mode === 'relay' ? 'edge' : 'inner');
    // 轉場演出：同一次出擊盡量不重複
    let trs = transList(next.theme, mode).filter((t) => !c.usedTrans.includes(t.title));
    if (!trs.length) trs = transList(next.theme, mode).slice();
    trs = trs.sort(() => Math.random() - 0.5);
    c.exits = spots.map((pos, i) => {
      const reward = rewards[i % rewards.length],
        type = types[i % types.length],
        tr = trs[i % trs.length];
      const L = this.campExitLabel(reward, type, tr.title, null, null, Ln);
      const group = this.campRing(pos, L.color, L.label, L.sub, EXIT_R);
      this.fx.ring(pos.clone().setY(pos.y + 0.2), 6, 0xffb020);
      return { pos, reward, type, mode, tr, t: 0, group, lab: L };
    });
  },
  // 出口光環的顏色與文字（房主與客機共用）：獎勵的效果、下一段要做什麼；抉擇出口顯示選項與後果
  // L＝下一段的等級（資金與經驗的數值）
  campExitLabel(reward, type, trTitle, choice, chId, L) {
    const R = EXIT_REWARDS[reward] || EXIT_REWARDS.coam;
    const o = choice && chId && CHOICES[chId] ? CHOICES[chId].opts.find((q) => q.key === choice) : null;
    if (o) {
      const I = this.campChoiceInfo(chId, choice);
      const r = I.routes.length
        ? `開放「${SORTIES[I.routes[0]].name.split(' — ')[1] || SORTIES[I.routes[0]].name}」`
        : I.ending
          ? '決定結局'
          : '';
      return {
        color: FACTIONS[o.faction].color,
        label: `⚑ ${o.name}`,
        sub: `${FACTIONS[o.faction].name}模組${r ? '・' + r : ''}\n⚠ 選了不能更改`,
      };
    }
    const T = SEG_TYPES[type] || SEG_TYPES.battle;
    let sub = `下一段：${T.name}（${T.goal}）`;
    if (R.faction) {
      const miss = this.guideFactionMiss(R.faction);
      if (miss) sub += `\n⚠ 其中 ${miss} 種模組你的武器用不到`;
    }
    return { color: R.color, label: this.guideReward(reward, L), sub };
  },
  campClearExits() {
    const c = this.camp;
    if (!c) return;
    for (const ex of c.exits || []) this.campDisposeGroup(ex.group);
    c.exits = [];
    const ss = c.ss || {};
    if (ss.pad) this.campDisposeGroup(ss.pad.group);
    if (ss.intel) this.campDisposeGroup(ss.intel.group);
    if (ss.pad) ss.pad.group = null;
    if (ss.intel) ss.intel.group = null;
    const clr = this.segH('Clear');
    if (clr) clr.call(this);
    this.segClearRings(); // 新的區段類型的光環（seg-ops.js）
  },
  // 站在光環裡累計秒數（離開就歸零：reset）
  campStand(o, dt, r, reset = true) {
    const p = this.player;
    const on = Math.hypot(p.pos.x - o.pos.x, p.pos.z - o.pos.z) < r && Math.abs(p.pos.y - o.pos.y) < 8 * MS;
    if (on) o.t += dt;
    else if (reset) o.t = 0;
    return on;
  },
  // 每格：作戰區域、各類型的目標、出口動畫與觸發
  campTick(dt) {
    const c = this.camp,
      ss = c.ss || {},
      w = this.world;
    c.time += dt;
    c.hint = '';
    const p = this.player;
    if (!p) return;
    this.wingTick(dt); // 僚機的指令與救援（wing.js）
    if (c.raid) this.raidTick(dt); // 獅型亂入（beast-raid.js）
    this.nemTick(dt); // 宿敵闖入（nemesis.js）
    this.boardRuleTick(dt); // 委託板的「只有空中跳」（board.js）
    w.tickZone(dt);
    // 危險條款：限時 25 分鐘
    // 委託板的「限時作戰」：5 分鐘
    if (this.campRule('timed') && c.time > 300 && this.state === 'play') {
      this.flashMsg('超過作戰時限', 0xff4d4d, 3);
      this.state = 'ending';
      return this.campDead(true, '超過作戰時限');
    }
    if (c.heat && c.heat.timed && c.time > 1500 && this.state === 'play') {
      this.flashMsg('超過作戰時限', 0xff4d4d, 3);
      this.state = 'ending';
      return this.campDead(true, '超過作戰時限');
    }
    // Boss 剩一半時的通訊
    if (this.bosses && this.bosses.length && this.isBossLevel && !ss.half) {
      const hp = this.bosses.reduce((a, b) => a + Math.max(0, b.hp), 0),
        mx = this.bosses.reduce((a, b) => a + b.maxHp, 0);
      if (hp < mx * 0.5) {
        ss.half = true;
        this.campComm('bossHalf', this.campCtx());
      }
    }
    // 分段開放：擊破一半的敵人後擴大作戰區域
    if (w.zoneShape === 'staged' && !ss.expanded) {
      const dead = this.enemies.filter((e) => e.dead && !e.decoy).length;
      if (dead >= Math.ceil((ss.n0 || 1) / 2)) {
        ss.expanded = true;
        w.expandZone();
        SFX.aiPlay('zone_expand', 0.7, 1, 0.02, 0.5, null, 'ui');
        this.flashAlert('作戰區域擴大');
      }
    }
    for (const g of [ss.pad && ss.pad.group, ss.intel && ss.intel.group])
      if (g) g.userData.ring.rotation.z += dt * 0.8;
    if (ss.defend && ss.defend.dead && this.state === 'play') {
      this.flashMsg('防衛目標被摧毀', 0xff4d4d, 3);
      this.state = 'ending';
      return this.campDead(true, '防衛目標被摧毀');
    }
    if (ss.convoy) this.campConvoyTick(dt);
    if (this.state !== 'play') return;
    const mp = this.campMp();
    if (ss.pad && !ss.pad.used) {
      const who = mp
        ? this.campStandAny(ss.pad, dt, PAD_R)
        : !p.dead && this.campStand(ss.pad, dt, PAD_R)
          ? p
          : null;
      if (who && who === p) {
        c.hint = '補給中…';
        SFX.loopAt('campPad', '@supply_pad_progress', 0.5, 1, p.pos); // 站著補給中（離開就淡出）
      }
      if (ss.pad.t >= 1.5 && who) {
        ss.pad.used = true;
        const p = who;
        p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.5));
        p.kits = Math.min(p.kitsMax, p.kits + 1);
        for (const s of WSLOTS) {
          const wp = p.weapons[s];
          if (wp && !wp.dropped && wp.def.ammo > 0)
            wp.ammo = Math.min(wp.def.ammo, wp.ammo + Math.ceil(wp.def.ammo * 0.5));
        }
        this.fx.ring(p.center(), 6, 0x7ee081);
        if (!SFX.aiPlay('supply_pad_done', 0.8, 1, 0.03, 0.1, null, 'ui')) SFX.kit();
        this.flashMsg('補給完成：AP 50%、彈藥 50%、修復套件 +1', 0x7ee081, 2.4);
        this.campDisposeGroup(ss.pad.group);
        ss.pad.group = null;
        if (who === this.player)
          setTimeout(() => this.camp && this.state === 'play' && this.campOpenShop(), 900);
        else if (mp) this.campMpShop(who);
      }
    }
    if (ss.intel && !ss.intel.done) {
      if (
        mp
          ? this.campStandAny(ss.intel, dt, PAD_R, false)
          : !p.dead && this.campStand(ss.intel, dt, PAD_R, false)
      ) {
        c.hint = `下載情報… ${Math.min(100, Math.round((ss.intel.t / 4) * 100))}%`;
        if (!p.dead) SFX.loopAt('campIntel', '@intel_download_loop', 0.5, 1, p.pos); // 下載中（離開就淡出）
      }
      if (ss.intel.t >= 4) {
        ss.intel.done = true;
        SFX.aiPlay('intel_done', 0.7, 1, 0.02, 0.2, null, 'ui');
        const v = 150 + this.campLevel() * 30;
        c.xpBonus += v;
        const seg = this.campSortie().segs[c.seg];
        this.flashAlert('取得情報：' + pick(INTEL[seg.theme] || ['作戰區域的配置圖']));
        this.flashMsg(`情報下載完成（經驗 +${v}）`, 0x7fc8ff, 2.4);
        this.campDisposeGroup(ss.intel.group);
        ss.intel.group = null;
        const done = this.segH('IntelDone');
        if (done) done.call(this, v); // 區段類型自己的處理（seg-ops.js 的 segIntelDone_<類型>，目前沒有）
      }
    }
    const tick = this.segH('Tick');
    if (tick) tick.call(this, dt); // 主線擴充的新區段類型（seg-ops.js）
    this.segRingSpin(dt);
    if (this.state !== 'play') return;
    if (ss.brk) {
      ss.brk.t -= dt;
      ss.brk.waveT -= dt;
      if (ss.brk.waveT <= 0) {
        ss.brk.waveT = ss.brk.t > 0 ? 14 : 7;
        this.spawnLater(this.rollComp(Math.max(1, this.campLevel() - 1), ss.np || 1).slice(0, 3)); // 一格一台
        this.flashAlert(ss.brk.t > 0 ? '敵方增援抵達' : '時間超過 — 增援加劇');
      }
    }
    if (!c.exits || !c.exits.length) return;
    if (mp) return this.campVoteTick(dt); // 多人：出口投票（campaign-mp.js）
    if (p.dead) return;
    for (const ex of c.exits) {
      ex.group.userData.ring.rotation.z += dt * 0.8;
      if (ex.pos) SFX.loopAt('exitRing' + c.exits.indexOf(ex), '@exit_ring_loop', 0.35, 1, ex.pos); // 出口光環的持續聲
      if (this.campStand(ex, dt, EXIT_R)) {
        c.hint = `進入出口：${SEG_TYPES[ex.type].name}・${EXIT_REWARDS[ex.reward].name}…`;
        if (ex.t >= EXIT_HOLD) return this.campLeave(ex);
      }
    }
  },
  // 護送：車隊全滅＝失敗；全部抵達＝清除（剩下的敵軍撤退）；途中定時在車隊前方出現敵軍
  campConvoyTick(dt) {
    const c = this.camp,
      ss = c.ss;
    if (ss.convoyDone) return;
    const alive = ss.convoy.filter((a) => !a.dead);
    // 車隊的引擎（有位置的循環；AI 音效）
    for (const a of alive) if (!a.arrived) SFX.loopAt('convoy' + a.id, '@convoy_engine_loop', 0.6, 1, a.pos);
    if (!alive.length && this.state === 'play') {
      this.flashMsg('護送車隊全滅', 0xff4d4d, 3);
      this.state = 'ending';
      return this.campDead(true, '護送車隊全滅');
    }
    if (alive.length && alive.every((a) => a.arrived)) {
      ss.convoyDone = true;
      this.waves = [];
      let n = 0;
      for (const e of this.enemies)
        if (!e.dead) {
          e.dead = true;
          e.mesh.visible = false;
          n++;
        }
      SFX.aiPlay('convoy_arrive', 0.7, 1, 0.02, 0.5, null, 'ui');
      if (n) this.flashAlert('車隊抵達 — 敵軍撤退');
      return;
    }
    ss.waveT -= dt;
    if (ss.waveT <= 0 && alive.length) {
      ss.waveT = 16;
      const lead = alive[0];
      const w = this.world;
      const i = Math.min((lead.pathI || 0) + 4, lead.opts.path.length - 1);
      const q = lead.opts.path[i];
      const side = Math.random() < 0.5 ? 1 : -1;
      const at = new THREE.Vector3(q.x + side * rnd(12, 20), 0, q.z + side * rnd(-6, 6));
      const [x, z] = w.nearSolid(w.clampX(at.x, 4), w.clampZ(at.z, 4));
      at.set(x, w.terrainHeight(x, z), z);
      this.spawnLater(this.rollComp(Math.max(1, this.campLevel() - 1), 1).slice(0, 3), at); // 一格一台
      SFX.aiPlay('objective_alarm', 0.7, 1, 0.02, 1, null, 'ui');
      this.flashAlert('敵軍襲擊車隊');
    }
  },
  campLeave(ex) {
    const c = this.camp;
    SFX.ui(null, 'exit_enter');
    if (!c.cleared && c.pending) {
      this.state = 'leaving';
      this.campGrant(c.pending); // 突破：沒有全滅也發放（模組延到下一段選）
      this.state = 'play';
      c.pending = null;
    }
    this.wingCapture(); // 僚機的 AP（wing.js）
    if (this.campMp()) this.campCaptureAll();
    else this.campCapture();
    c.earned += this.missionEarned || 0;
    c.pending = ex.reward;
    if (ex.choice) {
      // 陣營抉擇：出擊完成時寫進存檔（紀錄點也記著）
      c.choice = { id: this.campSortie().segs[c.seg].choice, key: ex.choice };
      const o = CHOICES[c.choice.id].opts.find((q) => q.key === ex.choice);
      this.flashMsg(`抉擇：${o.name}（${FACTIONS[o.faction].name}）`, 0xff8a50, 3, { k: 'sys' });
    }
    c.seg++;
    c.types[c.seg] = ex.type;
    c.trans[c.seg] = ex.tr;
    c.usedTrans.push(ex.tr.title);
    this.clearMission();
    this.campCheckpoint(); // 紀錄點＝這次轉場的起點（整備後再記一次）
    // 抉擇演出（選後的代價蒙太奇）播完再到轉場畫面
    if (ex.choice && this.campChoiceCine(c.choice.id, ex.choice, () => this.campShowTrans(ex.tr, false)))
      return;
    this.campShowTrans(ex.tr, false);
  },
  // 抉擇演出：x_<抉擇>_pre（選前，live）、x_<抉擇>_<選項>（選後）；單人、劇情動畫開啟時才播。回傳 true＝播放中
  campChoiceCine(id, key, done, opts) {
    const k = `x_${id}_${key}`;
    if (this.camp.free || this.campMp() || !this.cineAllowed() || !this.storyAuto() || !this.cineFor(k))
      return false;
    const st = this.campStory();
    const o = (opts || []).map((q) => {
      const F = FACTIONS[q.faction] || {};
      return {
        name: q.name,
        sub: F.name || '',
        color: F.color || '#ffffff',
        hex: parseInt((F.color || '#ffffff').slice(1), 16),
      };
    });
    this.cinePlay(k, () => done(), {
      live: key === 'pre',
      ctx: { cycle: st.cycle || 1, choices: { ...(st.choices || {}), [id]: key }, opts: o },
    });
    return true;
  },

  // ---------- 轉場畫面 ----------
  campShowTrans(tr, first) {
    const c = this.camp,
      so = this.campSortie();
    const $ = (id) => document.getElementById(id);
    this.state = 'camptrans';
    this.showScreen('campTrans');
    SFX.aiPlay('seg_transition', 0.7, 1, 0.02, 0.5, null, 'ui'); // 轉場演出
    $('ctTitle').textContent = tr.title;
    $('ctSub').textContent = tr.sub;
    this.campTransInfo({
      so: so.name,
      seg: c.seg + 1,
      n: so.segs.length,
      type: SEG_TYPES[this.campSegType()].name,
      area: this.campSegName(),
      rw: c.pending ? EXIT_REWARDS[c.pending].name : '',
      rwd: c.pending ? EXIT_REWARDS[c.pending].desc : '',
    });
    $('ctMods').innerHTML = this.campModsHtml();
    $('ctBtns').style.visibility = 'hidden';
    const bar = $('ctBar');
    bar.style.transition = 'none';
    bar.style.width = '0%';
    void bar.offsetWidth;
    const T = first === 'resume' ? 0 : TRANS_T;
    bar.style.transition = `width ${T}s linear`;
    bar.style.width = '100%';
    clearTimeout(this.campTransTo);
    this.campTransTo = setTimeout(() => {
      if (this.state === 'camptrans') $('ctBtns').style.visibility = 'visible';
    }, T * 1000);
    if (first !== 'resume' && c.seg > 0) this.campComm('trans', this.campCtx());
    $('ctWait').textContent = '';
    this.tfxTrans(tr, first); // 文字演出：標題、說明逐字、章名卡
    this.tipStart('ctTip'); // 提示（game/tips.js）：下一段的情境
    if (this.campMp()) this.campMpTrans(tr, first);
    else this.campPreSched();
  },
  // ---------- 轉場時先建下一段的地圖 ----------
  // 2026-11-16 使用者回報每次進區段都會頓：建地圖（0.8～2.2 秒，主執行緒一口氣做完）＋預熱。單人時在轉場畫面
  // 就先建好下一段的 World 並預熱它的著色器、上傳資源（renderMain 在 camptrans 也會做，只是不畫、不蓋載入畫面），
  // 按「直接出擊」時 campEnterSeg 沿用（campPreTake）。多人不做（客機照房主的開局訊息建，房主停住會讓客機以為失聯）。
  // 等轉場畫面的進場動畫與章名卡播完才開始（建地圖時主執行緒停住，畫布上的動畫會卡）
  campPreSched() {
    clearTimeout(this.campPreTo);
    const t0 = performance.now();
    const tick = () => {
      if (this.state !== 'camptrans' || !this.camp || this.campMp()) return;
      const busy = this.textfx && this.textfx.items.length;
      if (busy && performance.now() - t0 < 6000) return (this.campPreTo = setTimeout(tick, 200));
      this.campPrebuild();
    };
    this.campPreTo = setTimeout(tick, 450);
  },
  campPrebuild() {
    const c = this.camp;
    if (!c || this.state !== 'camptrans' || this.campMp() || this.world) return;
    const so = this.campSortie(),
      seg = so.segs[c.seg];
    if (!seg) return;
    const type = this.campSegType();
    if (type === 'air') return; // 空戰區段的空域有自己的進場（seg-air.js）
    const L = this.campLevel(),
      seed = c.seeds[c.seg];
    const W = this.campSegWorld(so, c.seg, type, c.plan[c.seg], c.trans[c.seg]);
    const key = JSON.stringify([seg.theme, seed, L, W]);
    this.worldSeed = seed;
    this.worldTheme = seg.theme;
    this.styleRefresh();
    const w = new World(this.scene, seg.theme, seed, L, null, W);
    w.applyLight(this); // 霧與光線照這張地圖（著色器的鍵含霧）
    this.world = w;
    this.campPre = { seg: c.seg, key, world: w };
  },
  // 進區段時取用先建好的地圖：同一段、同樣的參數才算；否則丟掉（clearMission 會釋放 this.world）
  campPreTake(seg, key) {
    const pre = this.campPre;
    this.campPre = null;
    clearTimeout(this.campPreTo);
    if (!pre || pre.world !== this.world || pre.seg !== seg || pre.key !== key) return null;
    this.world = null;
    return pre.world;
  },
  // 不出擊了（進機甲庫整備等）：丟掉先建好的地圖
  campPreDrop() {
    clearTimeout(this.campPreTo);
    const pre = this.campPre;
    this.campPre = null;
    if (!pre || pre.world !== this.world) return;
    if (this.warmBusy) this.warmBusy = null;
    this.warmExtra = null;
    this.world.dispose();
    this.world = null;
  },
  // 轉場畫面的英文標籤與「下一段」資訊卡（docs/zzz-ui-design.md 的轉場）。ni＝{ so 出擊名, seg 第幾段, n 共幾段,
  // type 區段類型, area 地區與變體, rw 清除獎勵, rwd 獎勵說明 }；多人時房主隨 ctrans 送給客機（campaign-mp.js），所以一律跳脫
  campTransInfo(ni) {
    const $ = (id) => document.getElementById(id);
    const E = (s) => escHtml(String(s == null ? '' : s));
    this.campTransNi = ni;
    const pad = (v) => String(v).padStart(2, '0');
    $('ctKick').textContent = ni.seg ? `TRANSIT · SEG ${pad(ni.seg)} / ${pad(ni.n)}` : 'TRANSIT';
    $('ctNext').innerHTML =
      `<div class="ctnTop"><span class="ctnLbl">NEXT</span><span class="ctnSo">${E(ni.so)}</span>` +
      `<span class="ctnSeg">區段 <b>${E(ni.seg)}</b>／${E(ni.n)}</span></div>` +
      `<div class="ctnMain"><span class="ctnType">${E(ni.type)}</span><span class="ctnArea">${E(ni.area)}</span></div>`;
    $('ctReward').innerHTML = ni.rw
      ? `<span class="ctnLbl">清除獎勵</span><b>${E(ni.rw)}</b><span class="dim">${E(ni.rwd)}</span>`
      : '';
  },
  campGo() {
    if (this.campIsClient()) return this.campClientReady();
    if (!this.camp) return;
    SFX.ui(null, 'sortie_go');
    if (this.campMp()) {
      // 多人：等全員準備（campaign-mp.js 的 campWaitCheck 開始下一段）
      document.getElementById('ctBtns').style.visibility = 'hidden';
      if (this.state === 'garage') {
        this.state = 'camptrans';
        this.showScreen('campTrans');
      }
      return this.campMarkReady(this.net.me);
    }
    this.campCheckpoint();
    this.campEnterSeg();
  },
  // 進車庫整備：沿用車庫畫面，按鈕換成「繼續作戰」
  campGarage() {
    if (this.campIsClient()) return this.campClientGarage();
    if (!this.camp) return;
    SFX.ui();
    // 返回：回到轉場畫面或失敗／撤退畫面，不出擊（nav.js）
    this.navSet('garage', this.state === 'campfail' ? 'campfail' : 'camptrans');
    this.campPreDrop(); // 轉場時先建好的地圖（機甲庫有自己的場景）
    this.camp.inGarage = true;
    this.openGarage();
  },
  // 機甲庫：依從哪裡進來切換按鈕與整備面板（renderGarage 結尾呼叫）。
  // 自由出擊（標題／結果畫面進來）：「自由出擊」「前往作戰室」「回標題」；
  // 主線整備（從作戰室進來）：只有「返回作戰室」，沒有自由出擊（避免按錯）；轉場整備：只有「繼續作戰」；多人：「返回大廳」
  campGarageUi(warn) {
    const $ = (id) => document.getElementById(id);
    const box = $('gCamp');
    if (!box) return;
    // 場合與返回鍵照返回路徑（nav.js 的 garageMode／navLabel）
    const mode = this.garageMode();
    // 轉場整備（多人時場合是 mp，但整備面板照樣要顯示：客機的 campC.inGarage 也算）
    const inG = !!((this.camp && this.camp.inGarage) || (this.campC && this.campC.inGarage)),
      hub = mode === 'hub',
      lvg = mode === 'lv';
    const ctx = $('gCtx');
    if (ctx) {
      const free = !!(this.camp && this.camp.free);
      ctx.textContent = {
        mp: '多人',
        trans: free ? '自由出擊・轉場整備' : '主線・轉場整備',
        hub: '主線整備',
        lv: '自訂關卡整備',
        free: '自由出擊',
      }[mode];
      ctx.className = 'gCtx ' + mode;
    }
    $('btnCamp').style.display = mode === 'free' ? '' : 'none';
    const tt = $('btnToTitle');
    tt.textContent = this.navLabel('garage');
    tt.classList.toggle('primary', hub || lvg);
    // 返回作戰室／簡報／關卡選單是這時的主要按鈕：放到右下（docs/garage-ui.md），其他時候是底部列的小按鈕
    const ttBox = document.querySelector(hub || lvg ? '#gActions .gMain' : '#gActions .gSub');
    if (ttBox && tt.parentElement !== ttBox) ttBox.appendChild(tt);
    if (inG || hub || lvg) $('btnSortie').style.display = 'none';
    // 轉場整備：單人可以返回轉場畫面（不出擊）；多人（含客機）照舊只有「繼續作戰」
    if (inG) tt.style.display = mode === 'mp' || this.campMp() || this.campIsClient() ? 'none' : '';
    $('gMap').style.display = inG || hub || lvg ? 'none' : ''; // 主線的地圖由出擊決定
    if (hub) {
      $('mcTitle').textContent = '主線整備';
      $('mcDesc').textContent =
        this.navOf('garage').to === 'brief'
          ? '在這裡組裝與換裝。完成後按「返回簡報」，回到剛才的委託出擊。'
          : '在這裡組裝與換裝。完成後按「返回作戰室」，從戰區總覽圖選委託出擊。';
    }
    box.style.display = inG ? '' : 'none';
    // 轉場整備面板比作戰卡高：右翼的部位格依它縮小（styles.css 的 --wingRes）
    document.getElementById('garage').classList.toggle('gTrans', inG);
    if (!inG) return;
    const cl = this.campIsClient();
    const T = cl ? this.campC.trans || {} : null;
    $('mcTitle').textContent =
      `${this.camp && this.camp.free ? '自由出擊' : '主線出擊'}｜${cl ? T.so || '' : this.campSortie().name}`;
    $('mcDesc').textContent =
      `轉場整備中：${cl ? T.next || '' : `下一個是區段 ${this.camp.seg + 1}／${this.campSortie().segs.length}【${SEG_TYPES[this.campSegType()].name}】${this.campSegName()}`}。換裝時 AP 依比例換算，換上的武器沿用該武器槽的剩餘彈藥比例。`;
    const cost = this.campCosts();
    const cy = this.campCarry();
    $('gCampInfo').innerHTML =
      `AP <b>${Math.round((cy.hp == null ? 1 : cy.hp) * 100)}%</b>　彈藥 <b>${Math.round(cost.ammoPct * 100)}%</b>　修復套件 <b>${cost.kitsN}／${cost.kitsMax}</b><div class="gCampMods">${cl ? '' : this.campModsHtml()}</div>`;
    $('btnCampRepair').textContent = cost.repair
      ? `修理 AP（${cost.repair.toLocaleString()} SP）`
      : 'AP 已滿';
    $('btnCampRepair').disabled = !cost.repair || this.save.coam < cost.repair;
    $('btnCampAmmo').textContent = cost.ammo ? `補充彈藥（${cost.ammo.toLocaleString()} SP）` : '彈藥已滿';
    $('btnCampAmmo').disabled = !cost.ammo || this.save.coam < cost.ammo;
    $('btnCampKits').textContent = cost.kits
      ? `補充修復套件（${cost.kits.toLocaleString()} SP）`
      : '修復套件已滿';
    $('btnCampKits').disabled = !cost.kits || this.save.coam < cost.kits;
    $('btnCampGo2').disabled = warn.length > 0;
  },
  // 整備的花費：修理到滿、補彈到滿（以目前裝備的實彈武器平均缺少比例計）
  // 整備用的「自己的狀態」：房主／單人在 camp.carry，客機在 campC.carry
  campCarry() {
    if (this.campIsClient()) return (this.campC.carry = this.campC.carry || { hp: 1, kits: null, ammo: {} });
    return this.camp.carry;
  },
  campCosts() {
    const cy = this.campCarry(),
      L = this.campIsClient() ? 3 : this.campLevel();
    const miss = 1 - (cy.hp == null ? 1 : cy.hp);
    const rows = WSLOTS.filter((s) => {
      const d = this.campWeaponDef(s);
      return d && d.ammo > 0;
    }).map((s) => (cy.ammo[s] == null ? 1 : cy.ammo[s]));
    const ammoPct = rows.length ? rows.reduce((a, b) => a + b, 0) / rows.length : 1;
    const r100 = (v) => Math.round(v / 100) * 100;
    const kMax = this.campKitsMax(),
      kits = cy.kits == null ? kMax : Math.min(cy.kits, kMax);
    return {
      repair: miss > 0.005 ? Math.max(100, r100(miss * (9000 + L * 1500))) : 0,
      ammo: ammoPct < 0.995 ? Math.max(100, r100((1 - ammoPct) * (6000 + L * 1000))) : 0,
      ammoPct,
      kits: kits < kMax ? r100((kMax - kits) * (1500 + L * 250)) : 0,
      kitsN: kits,
      kitsMax: kMax,
    };
  },
  // 修復套件的上限：3＋駕駛員技能與戰術模組（MechEntity 的 kitsMax 同一個算法）
  campKitsMax() {
    const pm = this.campIsClient() ? this.pilotLocalMods('pve') || {} : this.campPilotPm();
    return 3 + Math.round(pm.kits || 0);
  },
  campKits() {
    const c = this.campCosts();
    if (!c.kits || this.save.coam < c.kits) return;
    this.save.coam -= c.kits;
    this.campCarry().kits = c.kitsMax;
    if (!this.campIsClient()) this.campCheckpoint();
    else this.writeSave();
    SFX.ui();
    this.renderGarage();
    this.hangarSupply('kits'); // 修復套件車（hangar.js）
  },
  campWeaponDef(s) {
    return partById(s.endsWith('arm') ? 'arm' : 'back', this.save.asm[s]);
  },
  campRepair() {
    const k = this.campCosts().repair;
    if (!k || this.save.coam < k) return;
    this.save.coam -= k;
    this.campCarry().hp = 1;
    if (!this.campIsClient()) this.campCheckpoint();
    else this.writeSave();
    SFX.ui();
    this.renderGarage();
    this.hangarRepairStart(); // 維修無人機（hangar.js）
  },
  campAmmo() {
    const k = this.campCosts().ammo;
    if (!k || this.save.coam < k) return;
    this.save.coam -= k;
    for (const s of WSLOTS) this.campCarry().ammo[s] = 1;
    if (!this.campIsClient()) this.campCheckpoint();
    else this.writeSave();
    SFX.ui();
    this.renderGarage();
    this.hangarSupply('ammo'); // 彈藥車（hangar.js）
  },
  campGarageGo() {
    if (this.campIsClient()) return this.campClientReady();
    if (!this.camp) return;
    this.camp.inGarage = false;
    this.campGo();
  },

  // ---------- 失敗／結束 ----------
  // 陣亡或目標失敗（obj：防衛目標被毀、車隊全滅，這時 state 已是 ending）
  // why：失敗畫面的標題（目標失敗的原因；沒給＝機體被擊破）
  campDead(obj, why = '') {
    this.campKilledBy = obj ? '' : (this.player && this.player.lastHitBy) || '';
    this.campFailWhy = why;
    setTimeout(() => {
      if ((this.state === 'play' || (obj && this.state === 'ending')) && this.camp) this.campFail();
    }, 2600);
  },
  campFail() {
    const c = this.camp;
    c.fails++;
    this.clearMission();
    this.campClearExits();
    SFX.aiPlay('mission_fail', 0.8, 1, 0.02, 0.5, null, 'ui');
    this.state = 'campfail';
    this.showScreen('campFail');
    const so = this.campSortie(),
      ck = this.campCkGet();
    document.getElementById('cfTitle').textContent = this.campFailWhy || '機體已被擊破';
    this.campFailWhy = '';
    document.getElementById('cfInfo').textContent =
      `${so.name}　紀錄點：區段 ${ck.seg + 1}／${so.segs.length} 的轉場起點（失敗 ${c.fails} 次）`;
    document.getElementById('ctBtns2').style.display = '';
    this.campFailBtns();
    // 失敗的通訊（依擊破你的敵人、失敗次數）直接顯示在失敗畫面
    this.commClear();
    const e = this.campComm('fail', this.campCtx({ killedBy: this.campKilledBy }), false);
    document.getElementById('cfComm').innerHTML = e
      ? e.lines
          .map(([sp, text]) => {
            const S = SPEAKERS[sp] || SPEAKERS.echo;
            return `<div class="cLine">${speakerBadge(sp)}<div><b style="color:${S.color}">${escHtml(S.name)}</b><span>${escHtml(text)}</span></div></div>`;
          })
          .join('')
      : '';
    this.ptBadges(document.getElementById('cfComm'), 44);
    if (this.campMp()) {
      c.lastFail = {
        t: 'cfail',
        title: document.getElementById('cfTitle').textContent,
        info: document.getElementById('cfInfo').textContent,
        lines: e ? e.lines : [],
      };
      this.net.tr.broadcast(c.lastFail);
    }
  },
  // 暫停選單的「撤退到紀錄點」（單人）：這一段的進度不算、紀錄點保留，不算失敗次數；
  // 之後和失敗畫面一樣可以從紀錄點繼續、整備後繼續、回作戰室（作戰室的「繼續出擊」接回）或放棄出擊
  campRetreat() {
    const c = this.camp,
      ck = this.campCkGet();
    if (!c || !ck) return this.campEnd(false, true);
    SFX.ui();
    this.clearMission();
    this.campClearExits();
    this.commClear();
    this.state = 'campfail';
    this.showScreen('campFail');
    const so = this.campSortie();
    document.getElementById('cfTitle').textContent = '撤退到紀錄點';
    document.getElementById('cfInfo').textContent =
      `${so.name}　紀錄點：區段 ${ck.seg + 1}／${so.segs.length} 的轉場起點（這一段的進度不保留）`;
    document.getElementById('cfComm').innerHTML = '';
    document.getElementById('ctBtns2').style.display = '';
    this.campFailBtns();
  },
  // 失敗／撤退畫面的按鈕：自由出擊沒有「回作戰室」（紀錄點不保留），放棄的文字改成回機甲庫
  campFailBtns() {
    const free = !!(this.camp && this.camp.free);
    const b = document.getElementById('btnCampHubKeep');
    b.style.display = this.campMp() || free ? 'none' : '';
    const q = document.getElementById('btnCampQuit');
    if (q) q.textContent = free ? '結束出擊（回機甲庫）' : '放棄出擊';
  },
  // 回作戰室、保留紀錄點（作戰室的「繼續出擊」從那一段的開頭接回）
  campHubKeep() {
    const ck = this.campCkGet();
    SFX.ui();
    if (ck && ck.mods) this.campSetMods(ck.mods); // 紀錄點之後拿到的模組不算（接回時同樣以紀錄點為準）
    this.clearMission();
    this.campClearExits();
    this.camp = null;
    this.writeSave();
    this.openHub();
  },
  // 失敗／撤退畫面的「放棄出擊」：紀錄點會被刪除，先確認（多人照舊直接放棄）
  campQuitAsk() {
    if (this.campMp()) return this.campEnd(false, true);
    if (this.camp && this.camp.free) return this.campEnd(false, true); // 自由出擊：沒有存檔裡的紀錄點
    this.uiConfirm(
      '放棄這次出擊？紀錄點會被刪除，下次要從第一段重新開始。',
      () => this.campEnd(false, true),
      '放棄出擊',
      '取消',
    );
  },
  campRetry(toGarage) {
    SFX.ui();
    this.campRestore();
    if (toGarage) return this.campGarage();
    this.campShowTrans(this.camp.trans[this.camp.seg] || TRANSITIONS.drop, 'resume');
  },
  // 機庫的「繼續出擊」：從存檔的紀錄點接回
  campResume() {
    if (this.srvGate(() => this.campResume())) return; // 伺服器預設組還在讀：讀完再進來（local-lib.js）
    this.voicePrefetch([]); // ECHO 的語音包先載入
    SFX.ui();
    if (this.campCkGet() && this.campRestore())
      this.campShowTrans(this.camp.trans[this.camp.seg] || TRANSITIONS.drop, 'resume');
  },
  // 放棄存檔裡的紀錄點（車庫）
  campDrop(ok) {
    const st = this.campStory();
    if (!st.sortie) return;
    if (!ok) return this.uiConfirm('放棄目前的主線出擊？紀錄點會被刪除。', () => this.campDrop(true), '放棄');
    st.sortie = null;
    this.camp = null;
    this.writeSave();
    if (this.state === 'hub') this.renderHub();
    else this.renderGarage();
  },
  campEnd(success, aborted) {
    const c = this.camp,
      so = this.campSortie(),
      S = this.save,
      st = this.campStory();
    const $ = (id) => document.getElementById(id);
    if (this.state === 'play' || this.state === 'ending') {
      c.earned += this.missionEarned || 0;
    }
    if (success && !aborted) SFX.aiPlay('sortie_complete', 0.8, 1, 0.02, 0.5, null, 'ui'); // 整個出擊完成
    this.wingSortieEnd(success); // 僚機的好感度（wing.js）
    this.boardEnd(success); // 委託板：素材、零件、換新的委託（board.js）
    this.mpStats = c.stats;
    this.missionT = c.time;
    this.isBossLevel = true; // 經驗基準以決戰計
    const mp = this.campMp();
    // 多人：結果畫面時 camp 已經清掉，客機的三選一（campMpPick／campOnPicked）照這兩個找章與出擊
    this.campEndCh = so.chapter;
    this.campEndSid = c.sid;
    let chDone = false;
    const xpAll = this.pilotEndXpPve(success, aborted);
    for (const k in xpAll) {
      xpAll[k].x += c.xpBonus;
      xpAll[k].m += c.xpBonus;
    }
    const e = xpAll[mp ? this.net.me : 0];
    let bonus = 0;
    const free = c.free; // 自由出擊（docs/free-sortie-design.md）：只給報酬與經驗，不寫主線進度
    if (success && free) {
      bonus = Math.round((so.reward * this.heatMul(c.heat) * this.tierPartsK()) / 100) * 100;
      S.coam += bonus;
    } else if (success) {
      bonus = Math.round((so.reward * this.heatMul(c.heat) * this.tierPartsK()) / 100) * 100; // 危險條款的報酬加成、打壞的 Boss 部位（boss-tier.js）
      S.coam += bonus;
      st.done[c.sid] = (st.done[c.sid] || 0) + 1;
      if (c.choice && !c.replay) st.choices[c.choice.id] = c.choice.key; // 陣營抉擇（重打不改）
      // 第 3 周目的 ECHO 委託：回收記憶片段（作戰室的「ECHO 的紀錄」）
      if (so.memory) {
        st.memories = st.memories || {};
        // 文字演出：回憶的樣式蓋在結果畫面上（關閉時是中央訊息）
        if (
          !st.memories[so.memory] &&
          !this.tfx('memory', MEMORIES[so.memory].title, `MEMORY ${so.memory}／${MEM_N}`, {
            states: ['play', 'result'],
          })
        )
          this.flashMsg(`記憶片段 ${so.memory}／${MEM_N}「${MEMORIES[so.memory].title}」回收`, 0xffd060, 4);
        st.memories[so.memory] = 1;
      }
      // 終章：依最後的抉擇進入結局（結果畫面按確定之後；多人時隊友也看，見 clientEnd）
      if (so.final && !c.replay) {
        const key = (c.choice && c.choice.key) || 'open';
        st.endings = st.endings || {};
        st.endings[key] = (st.endings[key] || 0) + 1;
        this.campEnding = key;
        this.campEndingCycle = st.cycle || 1;
      }
      this.campComm('sortieEnd', this.campCtx());
      // 整章都完成時戰術模組清空（重打不影響）
      if (!c.replay && this.campChapterCheck(so.chapter)) {
        c.endPick = null; // 整章完成：模組重置，不再選
        chDone = true;
        if (!mp && !so.final) this.storyOutro = so.chapter; // 結果畫面之後播章末（game/story.js）
        this.flashMsg('章節完成：戰術模組重置', 0xffd060, 3);
      }
    } else if (c.mods0) this.campSetMods(c.mods0); // 失敗／放棄：退回出擊開始時的模組
    this.campResultHub = !mp && !free; // 結果畫面的「確定」回到機庫（多人回大廳；自由出擊回機甲庫）
    if (free) this.freeCk = null;
    else st.sortie = null;
    this.writeSave();
    const segsDone = success ? so.segs.length : c.seg;
    this.clearMission();
    this.campClearExits();
    this.camp = null;
    this.state = 'result';
    this.pilotRenderResult(this.pilotGrant('pve', e));
    const ttl = free ? '自由出擊' : '主線出擊';
    $('rTitle').textContent = ttl + (success ? ' 完成' : aborted ? ' 結束' : ' 失敗');
    const rank = success ? (c.fails === 0 ? 'S' : c.fails <= 1 ? 'A' : c.fails <= 3 ? 'B' : 'C') : '—';
    $('rRank').textContent = rank;
    $('rRank').style.color = success ? '' : '#8a97a6';
    const mm = Math.floor(c.time / 60),
      ss = Math.floor(c.time % 60);
    const rows = [
      ['作戰', so.name],
      ['完成區段', `${segsDone} / ${so.segs.length}`],
      ['作戰時間', `${mm} 分 ${String(ss).padStart(2, '0')} 秒`],
      ['重試次數', String(c.fails)],
      ...(c.replay
        ? [[free ? '危險條款' : '作戰紀錄', this.heatNames(c.heat).join('、') || '無危險條款']]
        : []),
      // 擊破、破壞、取得的各項在下方的「戰果」（loot.js 的 spoilsHtml）
      // Boss 改版：最後一段 Boss 的擊破評價（S＝多一個戰術模組三選一）
      ...(this.bossRank && success ? [['Boss 擊破評價', this.tierRankTxt(this.bossRank)]] : []),
      ...(this.tierPartsBroken && success
        ? [['部位破壞', `${this.tierPartsBroken} 個（完成報酬 ×${this.tierPartsK().toFixed(2)}）`]]
        : []),
      ['報酬（已即時入帳）', '+' + c.earned.toLocaleString()],
      ['作戰完成報酬', '+' + bonus.toLocaleString()],
      ['SP 結餘', S.coam.toLocaleString()],
    ];
    $('resultGrid').innerHTML = rows
      .map((r) => `<span class="dim">${escHtml(r[0])}</span><span>${escHtml(r[1])}</span>`)
      .join('');
    $('rSpoils').innerHTML = this.spoilsHtml();
    // 作戰紀錄的重打：結果之後回作戰紀錄的清單（input.js 的 btnResultOk）
    const rec = !mp && !free && c.replay;
    this.resultNav = rec ? 'record' : null;
    $('btnResultOk').textContent = mp
      ? '返回大廳'
      : free
        ? '返回機甲庫'
        : rec
          ? '返回作戰紀錄'
          : '返回作戰室';
    this.showScreen('result');
    if (mp) {
      // 多人：經驗依每位玩家、作戰完成報酬各自入帳（clientEnd）
      clearInterval(this.campWaitIv);
      if (aborted) this.net.tr.broadcast({ t: 'abort', pvp: false, xpBySlot: xpAll });
      else
        this.net.tr.broadcast({
          t: 'end',
          success,
          title: $('rTitle').textContent,
          rank,
          bonus: success ? so.reward : 0,
          ending: (success && this.campEnding) || null,
          cycle: this.campEndingCycle || 1,
          xpBySlot: xpAll,
          tl: this.tl, // 戰果的擊破與破壞（客機的取得、人員、載具用自己的）
          rows: rows.filter((r) => r[0] !== 'SP 結餘'),
        });
      for (const x of this.net.players) x.ready = false;
    }
    // Boss 擊破評價 S：多一個戰術模組三選一（單人與房主；有 endPick 時排在它之後）
    const sPick = success && c.bossS && !c.replay ? this.tierPickFaction(so) : null;
    if (success && c.endPick) {
      this.campOpenPick(c.endPick);
      if (sPick) this.modPickQ = [sPick];
    } else if (sPick) this.campOpenPick(sPick, 'Boss 擊破評價 S 的獎勵');
    // 最後一段擊破（含 Boss）：傳說模組（整章完成時模組會清空，所以只在還沒完成整章時；多人 2026-12-03 起也有）
    const lgEnd = success && c.legendEnd && !c.replay && !chDone;
    if (lgEnd) this.campQueuePick(null, '擊破獎勵：含傳說模組', true);
    // 多人：客機也各自選（最後一段的模組獎勵、Boss 擊破評價 S、傳說模組；客機那邊排隊一個一個開）
    if (mp && !aborted && success) {
      if (c.endPick) this.campMpPick(c.endPick);
      if (sPick) this.campMpPick(sPick, false, 'Boss 擊破評價 S 的獎勵');
      if (lgEnd) this.campMpPick(null, true, '擊破獎勵：含傳說模組');
    }
  },

  // ---------- HUD ----------
  campHudTop() {
    return this.campHudHtml(this.campView());
  },
  // HUD 上方的作戰資訊（房主與單人由 campView 產生，客機用快照帶來的同一份資料）
  campHudHtml(v) {
    return `<b>${v.free ? '' : '主線｜'}${escHtml(v.so)}</b> ｜ 區段 ${v.seg + 1}／${v.n}<span class="hudX">【${escHtml((SEG_TYPES[v.type] || SEG_TYPES.battle).name)}】${escHtml(v.name)}</span><div id="objective">${escHtml(v.goal)} ｜ ${Math.floor(v.time / 60)} 分</div><div class="hudX" style="color:var(--acc)">SP ${this.save.coam.toLocaleString()}${v.pend ? ` <span class="dim">（清除後：${escHtml(v.pend)}）</span>` : ''}</div>`;
  },
  campGoal(alive, wavesLeft) {
    const c = this.camp,
      ss = c.ss || {};
    let goal;
    if (c.cleared) goal = c.hint || '前往出口（站進光環）';
    else if (c.hint) goal = c.hint;
    else if (this.segH('Goal') && this.segH('Goal').call(this, alive))
      goal = this.segH('Goal').call(this, alive); // 新的區段類型（seg-ops.js）
    else if (ss.targets)
      goal = `摧毀目標 ${ss.targets.filter((e) => e.dead).length}／${ss.targets.length} ｜ 殘存敵軍 ${alive}`;
    else if (ss.defend)
      goal = `防衛目標 AP ${Math.round((Math.max(0, ss.defend.hp) / ss.defend.maxHp) * 100)}% ｜ 殘存敵軍 ${alive}${wavesLeft ? '（尚有增援）' : ''}`;
    else if (ss.convoy)
      goal = ss.convoyDone
        ? '車隊已抵達'
        : `護送車隊 ${ss.convoy.filter((a) => !a.dead).length}／${ss.convoy.length} 台 ｜ 敵軍 ${alive}`;
    else if (ss.brk)
      goal = ss.brk.t > 0 ? `突破：前往出口（${Math.ceil(ss.brk.t)} 秒）` : '突破：增援加劇，盡快抵達出口';
    else if (ss.intel && !ss.intel.done) goal = `前往資料終端下載情報 ｜ 殘存敵軍 ${alive}`;
    else
      goal = `${SEG_TYPES[ss.type || 'battle'].goal} ｜ 殘存敵軍 ${alive}${wavesLeft ? '（尚有增援）' : ''}`;
    return goal;
  },
  // 出口、補給台、資料終端、區段的光環（回收地點、逃脫點…）的導航標記（2026-11-15 改版：以前是「圖示＋距離」的文字，
  // 和敵人的箭頭、增援、補給箱的標示混在一起）。一律是「白邊的定位針」——敵人＝三角箭頭、增援＝菱形、補給箱＝方塊，
  // 只有導航目標用這個形狀：針頭填目標的顏色、中間是圖示，下面的膠囊寫種類與距離，外圈一直往外擴散的光環。
  // 畫面內：針尖往下一條虛線接到地面的位置；畫面外：貼在比敵人箭頭內側一圈的軌道上，外側的雙箭頭指向它，
  // 同一側的標記互相推開不重疊。
  campDrawHud(ctx) {
    const c = this.camp;
    if (!this.player) return;
    const marks = [];
    const mk = (pos, reward, color, icon, lab, kind) =>
      marks.push({
        pos,
        color: lab ? lab.color : reward ? EXIT_REWARDS[reward].color : color,
        icon: reward ? EXIT_REWARDS[reward].icon : icon,
        lab,
        kind,
      });
    const add = (exits, pad, intel) => {
      for (const ex of exits || []) mk(ex.pos, ex.reward, null, null, ex.lab, '出口');
      if (pad) mk(pad.pos, null, '#7ee081', '補', null, '補給台');
      if (intel) mk(intel.pos, null, '#7fc8ff', '情', null, '資料終端');
      for (const [pos, col, icon, label] of this.segMarks()) mk(pos, null, col, icon, null, label || '目標');
    };
    if (c) {
      const ss = c.ss || {};
      add(c.exits, ss.pad && ss.pad.group && ss.pad, ss.intel && ss.intel.group && ss.intel);
    } else if (this.campC && this.campC.vis) {
      const V = this.campC.vis;
      add(V.exits, V.pad, V.intel);
    }
    if (!marks.length) return;
    const W = innerWidth,
      H = innerHeight;
    const small = H < 540;
    const S = small ? 0.72 : clamp(H / 900, 1, 1.5);
    const R = 15 * S; // 針頭的半徑
    const FT = "'Rubik', 'Noto Sans TC', sans-serif";
    const cx = W / 2,
      cy = H / 2;
    // 畫面外的軌道（針頭的中心）：畫面內側的橢圓——敵人、敵群、增援的畫面外箭頭貼著畫面的矩形邊緣，
    // 導航標記在裡面一圈，而且橢圓避開四個角落的 HUD 面板（左上的狀態欄、右下的武器欄）
    // 觸控（body.vpad）：下方是搖桿與按鈕、敵群標示也比較高，所以橢圓的中心往上移、下緣收高
    const touch = document.body.classList.contains('vpad');
    const ey = touch ? H * 0.45 : cy;
    const rx = Math.max(W * 0.22, W / 2 - (small ? 150 : 200 * S));
    let ry = Math.max(H * 0.2, H / 2 - (small ? 105 : 170 * S));
    if (touch) ry = Math.max(H * 0.16, Math.min(ry, H - (small ? 150 : 250 * S) - ey));
    const onE = (f) => [cx + Math.cos(f) * rx, ey + Math.sin(f) * ry];
    const tm = this.time || 0;
    const pl = this.player.pos;
    const up = 5 * MS; // 針尖在目標上方多高
    const mg = 40 * S;
    for (const m of marks) {
      m.d = Math.round(Math.hypot(pl.x - m.pos.x, pl.z - m.pos.z));
      const g = this.proj(m.pos);
      const tp = this.proj(m.pos.clone().setY(m.pos.y + up));
      const inG = g.in && g.x > mg && g.x < W - mg && g.y > mg * 1.5 && g.y < H - mg;
      if (inG && tp.in) {
        m.edge = false;
        m.gx = g.x;
        m.gy = g.y;
        m.x = tp.x;
        m.y = Math.max(mg, Math.min(tp.y, g.y - 12 * S) - R * 1.9); // 針頭的中心（針尖在 tp）
        continue;
      }
      let dx = g.x - cx,
        dy = g.y - cy;
      if (!g.in) {
        dx = -dx;
        dy = -dy;
      }
      const a = Math.atan2(dy, dx);
      m.edge = true;
      m.a = a;
      m.f = Math.atan2(rx * Math.sin(a), ry * Math.cos(a)); // 這個方向的射線碰到橢圓的參數角
      [m.x, m.y] = onE(m.f);
    }
    // 畫面外的標記沿著橢圓互相推開（同一個方向的出口常常有兩三個）
    const ed = marks.filter((m) => m.edge);
    const gap = R * 2 + 52 * S;
    const rAvg = (rx + ry) / 2;
    for (let it = 0; it < 8; it++)
      for (let i = 0; i < ed.length; i++)
        for (let j = i + 1; j < ed.length; j++) {
          const p = ed[i],
            q = ed[j];
          const dd = Math.hypot(q.x - p.x, q.y - p.y);
          if (dd >= gap) continue;
          let df = Math.atan2(Math.sin(q.f - p.f), Math.cos(q.f - p.f));
          if (Math.abs(df) < 1e-4) df = i % 2 ? -1e-4 : 1e-4;
          const push = ((gap - dd) / 2 / rAvg) * Math.sign(df);
          p.f -= push;
          q.f += push;
          [p.x, p.y] = onE(p.f);
          [q.x, q.y] = onE(q.f);
        }
    // 遠的先畫，近的疊在上面
    marks.sort((p, q) => q.d - p.d);
    const th = Math.acos(1 / 1.9);
    for (const m of marks) {
      const { x, y, color } = m;
      ctx.save();
      // 畫面內：針尖到地面的虛線＋地面的小圓點
      if (!m.edge) {
        ctx.strokeStyle = 'rgba(0,0,0,0.55)';
        ctx.lineWidth = 4 * S;
        ctx.beginPath();
        ctx.moveTo(x, y + R * 1.9);
        ctx.lineTo(m.gx, m.gy);
        ctx.stroke();
        ctx.strokeStyle = color;
        ctx.lineWidth = 2 * S;
        ctx.setLineDash([5 * S, 4 * S]);
        ctx.lineDashOffset = -tm * 18;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.arc(m.gx, m.gy, 3.5 * S, 0, Math.PI * 2);
        ctx.fill();
      }
      // 往外擴散的光環
      const ph = (tm * 0.9 + m.d * 0.013) % 1;
      ctx.globalAlpha = (1 - ph) * 0.7;
      ctx.strokeStyle = color;
      ctx.lineWidth = 2.5 * S;
      ctx.beginPath();
      ctx.arc(x, y, R * (1.15 + ph * 1.1), 0, Math.PI * 2);
      ctx.stroke();
      ctx.globalAlpha = 1;
      // 畫面外：外側的雙箭頭指向目標
      if (m.edge) {
        const bob = Math.sin(tm * 6) * 2.5 * S;
        ctx.save();
        ctx.translate(x, y);
        ctx.rotate(m.a);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        for (let i = 0; i < 2; i++) {
          const ox = R + (10 + i * 8) * S + bob,
            h = 7 * S;
          ctx.beginPath();
          ctx.moveTo(ox, -h);
          ctx.lineTo(ox + h, 0);
          ctx.lineTo(ox, h);
          ctx.lineWidth = 5.5 * S;
          ctx.strokeStyle = 'rgba(0,0,0,0.6)';
          ctx.stroke();
          ctx.lineWidth = 2.8 * S;
          ctx.strokeStyle = i ? color : '#ffffff';
          ctx.stroke();
        }
        ctx.restore();
      }
      // 定位針：深色外框 → 填色 → 白邊 → 中間的深色圓與圖示
      ctx.beginPath();
      ctx.arc(x, y, R, Math.PI / 2 + th, Math.PI / 2 - th + Math.PI * 2);
      ctx.lineTo(x, y + R * 1.9);
      ctx.closePath();
      ctx.lineJoin = 'round';
      ctx.lineWidth = 6 * S;
      ctx.strokeStyle = 'rgba(0,0,0,0.6)';
      ctx.stroke();
      ctx.fillStyle = color;
      ctx.fill();
      ctx.lineWidth = 2.6 * S;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = 'rgba(8,12,18,0.88)';
      ctx.beginPath();
      ctx.arc(x, y, R * 0.68, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = color;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `bold ${Math.round(14 * S)}px ${FT}`;
      ctx.fillText(m.icon || '●', x, y + 1);
      // 膠囊：種類＋距離（畫面外在下半部時放在針的上方）
      const kind = String(m.kind).slice(0, 8);
      const dist = `${m.d}m`;
      const fk = `bold ${Math.round(12 * S)}px ${FT}`,
        fd = `${Math.round(12 * S)}px ${FT}`;
      ctx.font = fk;
      const kw = ctx.measureText(kind).width;
      ctx.font = fd;
      const dw = ctx.measureText(dist).width;
      const cw = kw + dw + 22 * S,
        ch = 18 * S;
      const above = m.edge && y > cy + 20;
      const by = above ? y - R - 8 * S - ch : y + R * 1.9 + 6 * S;
      const bx = clamp(x - cw / 2, 6, W - 6 - cw);
      ctx.fillStyle = 'rgba(8,12,18,0.85)';
      ctx.beginPath();
      ctx.roundRect(bx, by, cw, ch, ch / 2);
      ctx.fill();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.5 * S;
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillStyle = color;
      ctx.font = fk;
      ctx.fillText(kind, bx + 8 * S, by + ch / 2 + 1);
      ctx.fillStyle = '#ffffff';
      ctx.font = fd;
      ctx.fillText(dist, bx + 14 * S + kw, by + ch / 2 + 1);
      // 畫面內的出口：膠囊下方寫出獎勵與下一段（光環上的招牌在遠的鏡頭看不清楚）
      if (!m.edge && m.lab) {
        const lines = [
          m.lab.label,
          ...String(m.lab.sub || '')
            .split('\n')
            .filter(Boolean),
        ];
        const f0 = `bold ${Math.round(14 * S)}px ${FT}`,
          f1 = `${Math.round(12 * S)}px ${FT}`,
          lh = 17 * S;
        ctx.font = f0;
        let w = ctx.measureText(lines[0]).width;
        ctx.font = f1;
        for (const ln of lines.slice(1)) w = Math.max(w, ctx.measureText(ln).width);
        const bh = 8 * S + lines.length * lh;
        const ty = by + ch + 4 * S;
        const tx = clamp(x - w / 2 - 8 * S, 6, W - 6 - w - 16 * S);
        ctx.fillStyle = 'rgba(8,12,18,0.78)';
        ctx.fillRect(tx, ty, w + 16 * S, bh);
        ctx.fillStyle = color;
        ctx.fillRect(tx, ty, 3 * S, bh);
        ctx.textAlign = 'center';
        lines.forEach((ln, i) => {
          ctx.font = i ? f1 : f0;
          ctx.fillStyle = i ? (ln.startsWith('⚠') ? '#ffb070' : '#d8e2ec') : color;
          ctx.fillText(ln, tx + w / 2 + 8 * S, ty + 4 * S + lh * (i + 0.5));
        });
      }
      ctx.restore();
    }
  },
});
