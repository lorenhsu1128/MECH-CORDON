// 模型目錄：遊戲中每個 3D 模型的「模型槽」。模型庫用它逐一顯示，之後換成 GLB 時也以槽位 id 對應檔案：
//   src/assets/models/<槽位 id>.glb（例如 head/h_std.glb、arms/a_std/r_fore.glb、weapon/w_rifle/l.glb）
// 機甲拆成可以單獨替換的「區塊」（mech-model.js 的 partPieces）：手臂左右各 上臂／前臂／手，腳分襠部與左右
// 大腿／小腿／腳掌，武器分左右。完整機甲只用來預覽區塊組合的結果，不接受整台的 GLB。
// build(palKey) 一律回傳原始比例的模型與遊戲中的縮放：
//   { obj 加進場景的根物件（單位矩陣）, scaleNode 承載遊戲縮放的節點, scale 遊戲縮放（Vector3）, rig 可給 animateMech 驅動的機體,
//     piece 區塊資訊（機甲區塊才有） }
import { withRng } from '../core/math.js';
import { DEVICES, HEAVY_WEAPONS } from '../data/devices.js';
import { buildHwMesh } from './gun-models.js';
import { DEVICE_BUILDERS } from './device-models.js';
import { WS } from '../core/scale.js';
import { AC_ROSTER, BOSS_DEFS, DUO_BOSS, ENEMY_TYPES, PART_DEFS } from '../data/enemies.js';
import { buildBossModel, BP_CATALOG } from './boss-models.js';
import { buildViper2 } from './boss-remake.js';
import { buildPod, buildStation } from './cine-sets.js';
import { buildCineVeh } from './cine-vehicles.js';
import { FOE_CATALOG } from './foe-models.js';
import { FOES } from '../data/foes.js';
import { PARTS, START_ASM } from '../data/parts.js';
import { BEAST_SCALE } from '../data/beasts.js';
import { PALETTES, mechMats } from './materials.js';
import { PIECE_NAMES, SIDE_NAMES, buildMech, buildPiece, partPieces, procPrimPiece } from './mech-model.js';
import { PROC_SHELLS } from './proc/index.js';
import { animateBeast, clipDur } from './beast-anim.js';
import {
  LION_POSES,
  buildBear,
  buildGorilla,
  buildLion,
  buildMantis,
  buildRaptor,
  buildScorpion,
  buildTiger,
  buildTurtle,
} from './beast-lion.js';
import { THEMES } from '../world/world.js';
import { LANDMARKS } from '../world/landmarks.js';
import { VARIANT_CATALOG } from '../world/variants.js';
import { WRECK_NAME, WRECK_REF, wreckPreview } from '../world/prop-wreck.js';
import {
  box,
  ISO,
  buildContainer,
  buildContainerStack,
  buildCorridorSegment,
  buildDebris,
  buildDeck,
  buildGridPillar,
  buildLampPost,
  buildPillar,
  buildRock,
  buildTunnelPortal,
  buildDerrick,
  buildMiningRig,
  buildPipeSegment,
  buildPipeSupport,
  buildWreckArch,
  buildWreckHull,
  buildFloodlight,
  buildMtWreck,
  buildOreHopper,
  buildRockSpire,
  buildSandFence,
  buildSandstone,
  buildScrap,
  buildStorageTank,
  buildBeacon,
  buildIceChunk,
  buildIceShard,
  buildObsDome,
  buildQuonset,
  buildRadarDish,
  buildThemeDeck,
  buildThemePillar,
  buildThemePlatform,
  buildThemeRamp,
  buildThemeTunnel,
  buildThemeWall,
  deckMats,
  featureStyles,
  mat,
} from '../world/prop-models.js';
import { PICKUP_DEFS } from '../world/map-extras.js';
import {
  BUS,
  CAR,
  SEMI,
  TWALL,
  buildBus,
  buildCar,
  buildJersey,
  buildRetainWall,
  buildSemiTruck,
  buildTWall,
  buildWarehouse,
} from '../world/cover-models.js';
import {
  buildBomberMesh,
  buildCacheMesh,
  buildPickupMesh,
  buildProjectileMesh,
  buildTransport,
} from './extra-models.js';
import {
  VEHICLE_PIECES,
  VEHICLE_PIECE_NAMES,
  VEHICLE_PIECE_ORIGIN,
  buildDrone,
  buildHeli,
  buildVehicle,
} from './vehicle-models.js';

export const CATEGORIES = [
  { id: 'head', name: '頭部' },
  { id: 'core', name: '核心' },
  { id: 'arms', name: '手臂' },
  { id: 'legs', name: '腳部' },
  { id: 'booster', name: '推進器（背包）' },
  { id: 'weapon', name: '手持武器' },
  { id: 'back', name: '背部武器' },
  { id: 'temp', name: '暫時（等檢查的程式模型與動作）' },
  { id: 'mix', name: '組合機體（各機型的部位互相組合）' },
  { id: 'mech', name: '完整機甲' },
  { id: 'vehicle', name: '非機甲／載具' },
  { id: 'prop', name: '地圖物件' },
  { id: 'device', name: '地圖裝置' },
  { id: 'small', name: '小物件' },
];

const v3 = (s) => (s && s.isVector3 ? s.clone() : new THREE.Vector3(s, s, s));
const pal = (key) => PALETTES[key] || PALETTES.player;
// 整台機體：scale 放在 group 上
function wholeRig(rig, scale) {
  rig.group.scale.copy(v3(scale));
  return { obj: rig.group, scaleNode: rig.group, scale: v3(scale), rig };
}

const entries = [];
const add = (e) => entries.push({ pal: 'player', scaleNote: '', ...e });

// ---------- 機甲區塊（依零件編號逐一列出，每個零件再拆成區塊）----------
// 規格類別：頭／核心／背包／襠部與主體為 part，四肢的每一節為 piece，武器為 weapon
const SPEC = { head: 'part', core: 'part', booster: 'part', pelvis: 'part', body: 'part' };
function pieceName(p, info) {
  if (info.cat === 'weapon' || info.cat === 'back') return `${p.name}（${SIDE_NAMES[info.key]}）`;
  if (!info.key && (info.kind === info.cat || info.cat !== 'legs')) return p.name;
  return `${p.name}・${info.key ? SIDE_NAMES[info.key] : ''}${PIECE_NAMES[info.kind]}`;
}
const PART_LISTS = [
  ['head', PARTS.head],
  ['core', PARTS.core],
  ['arms', PARTS.arms],
  ['legs', PARTS.legs],
  ['booster', PARTS.booster],
  ['weapon', PARTS.arm],
  ['back', PARTS.back],
];
for (const [cat, list] of PART_LISTS)
  for (const p of list)
    for (const info of partPieces(cat, p))
      add({
        id: info.slot,
        cat,
        part: p.id,
        piece: info,
        name: pieceName(p, info),
        note: info.kind === 'booster' ? '噴焰是粒子特效' : '',
        spec: cat === 'weapon' || cat === 'back' ? 'weapon' : SPEC[info.kind] || 'piece',
        build: (k) => {
          const wrap = new THREE.Group();
          wrap.add(buildPiece(info, pal(k)));
          return { obj: wrap, scaleNode: wrap, scale: v3(1), rig: null, piece: info };
        },
      });

// ---------- 暫時：Boss 改版的樣板（docs/boss-remodel-design.md；等使用者檢查方向，可以了才換進遊戲）----------
add({
  id: 'temp/boss_viper2',
  cat: 'temp',
  name: 'VIPER 高速突擊機（新模型的樣板）',
  note: '暫時：Boss 改版的樣板。機身＝四足砲車的核心、機腹主砲＝四足砲擊機的主砲、翼下＝它的手臂砲、引擎艙＝六足砲車的主砲；機翼、垂尾、噴嘴、導彈手寫。舊的在「載具」的 VIPER 高速突擊機',
  pal: 'viper',
  gameScale: BOSS_DEFS.find((b) => b.vehKey === 'jet').scale,
  spec: 'vehicle-boss',
  noGlb: true,
  build: (k) => wholeRig(buildViper2(pal(k), 1), BOSS_DEFS.find((b) => b.vehKey === 'jet').scale),
});

{
  const B = BOSS_DEFS.find((b) => b.name.startsWith('MONOLITH'));
  add({
    id: 'temp/boss_monolith2',
    cat: 'temp',
    name: 'MONOLITH 戰略級移動要塞（專屬外裝的樣板）',
    note: '暫時：Boss 改版的樣板。機甲型的 Boss 骨架與動作照舊，加一套專屬的外裝（衝角、側裙、副砲塔、垂直發射箱、砲塔環的城垛、引擎甲板與排氣管、胸甲、雷達桅、頭冠、肩盾）。舊的在「完整機甲」的 MONOLITH',
    pal: B.pal || 'boss',
    gameScale: B.scale,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => wholeRig(buildMech(B.asm, pal(k), 1, { dress: 'monolith' }), B.scale),
  });
}

// ---------- 暫時：獅型機獸（原創設計，之後當敵人／Boss；等使用者檢查品質）----------
for (const [key, label, palKey] of [
  ['stand', '站姿', 'beast_lion'],
  ['roar', '咆哮（檢查關節）', 'beast_lion'],
]) {
  add({
    id: 'temp/lion_' + key,
    cat: 'temp',
    name: '獅型機獸（' + label + '）',
    note: '暫時：原創設計的獅型機獸，29 個區塊（頭、下顎、頸、胸、腰臀、四肢各 4 節、尾 6 節、砲塔）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildLion(pal(k), BEAST_SCALE.lion, LION_POSES[key.split('_')[0]]);
      return { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.lion), rig: null };
    },
  });
}

// 動作片段的預覽：重複播放（片段之間停一下），片段的位移直接套在整隻上
const lionClip = (name, gap = 0.9, st = {}) => {
  const dur = clipDur(name) + gap;
  return (t) => {
    const u = t % dur;
    return { ...st, root: true, act: u < dur - gap ? { name, t: u } : null };
  };
};
// 暫時：劍齒虎型機獸（原創設計；四肢與尾巴的節沿用獅型的零件，身體、頭、劍齒、武裝另外做）
for (const [key, label, palKey, st] of [
  ['stand', '站姿', 'beast_tiger', null],
  ['anim_idle', '動作：待機', 'beast_tiger', { v: 0 }],
  ['anim_stalk', '動作：潛行', 'beast_tiger', { v: 2.4, stalk: true }],
  ['anim_walk', '動作：走', 'beast_tiger', { v: 5 }],
  ['anim_trot', '動作：小跑', 'beast_tiger', { v: 11 }],
  ['anim_run', '動作：奔跑', 'beast_tiger', { v: 26 }],
  [
    'anim_dodge',
    '動作：側跳（左、右輪流）',
    'beast_tiger',
    (t) => {
      const u = t % 3.2;
      return { root: true, act: { name: u < 1.6 ? 'tDodgeR' : 'tDodgeL', t: u % 1.6 } };
    },
  ],
  ['anim_spin', '動作：甩身急轉', 'beast_tiger', lionClip('tSpinL', 1.2)],
  ['anim_fang', '攻擊：劍齒下刺', 'beast_tiger', lionClip('tFang')],
  ['anim_lunge', '攻擊：撲咬', 'beast_tiger', lionClip('tLunge', 1.2)],
  ['anim_claw3', '攻擊：連續爪擊', 'beast_tiger', lionClip('tClaw3')],
  ['anim_dodgeclaw', '攻擊：側跳接爪擊', 'beast_tiger', lionClip('tDodgeClawR')],
  ['anim_volley', '攻擊：飛彈齊射（邊小跑邊放）', 'beast_tiger', lionClip('tVolley', 1.2, { v: 10 })],
  ['anim_snarl', '短吼（威嚇）', 'beast_tiger', lionClip('tSnarl')],
  ['anim_hit', '受擊', 'beast_tiger', lionClip('tHit', 0.8)],
  ['anim_stagger', '失衡', 'beast_tiger', lionClip('tStagger')],
  ['anim_death', '擊破', 'beast_tiger', lionClip('tDeath', 2)],
]) {
  add({
    id: 'temp/tiger_' + key,
    cat: 'temp',
    name: '劍齒虎型機獸（' + label + '）',
    note: '暫時：原創設計的劍齒虎型機獸（低伏的身形、重裝甲的頭、長劍齒、肩上的飛彈莢艙）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildTiger(pal(k), BEAST_SCALE.tiger);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.tiger), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 暫時：鱷龜型機獸（原創設計；第 2 章的大 Boss）
for (const [key, label, palKey, st] of [
  ['stand', '站姿', 'beast_turtle', null],
  ['anim_idle', '動作：待機', 'beast_turtle', { v: 0 }],
  ['anim_crawl', '動作：爬行', 'beast_turtle', { v: 2.2 }],
  ['anim_turn', '動作：原地轉身', 'beast_turtle', { v: 0, w: 0.35, spin: true }],
  ['anim_hide', '動作：潛伏 → 伸出來', 'beast_turtle', lionClip('uHide')],
  ['anim_snap', '攻擊：瞬間咬合', 'beast_turtle', lionClip('uSnap')],
  [
    'anim_shake',
    '攻擊：咬合 → 咬住甩動',
    'beast_turtle',
    (t) => {
      const u = t % 3.6;
      return {
        root: true,
        act: u < 1.0 ? { name: 'uSnap', t: u } : u < 2.5 ? { name: 'uShake', t: u - 1.0 } : null,
      };
    },
  ],
  ['anim_spin', '攻擊：縮殼旋轉', 'beast_turtle', lionClip('uSpin', 1.2)],
  ['anim_tail', '攻擊：甩尾', 'beast_turtle', lionClip('uTail')],
  ['anim_stomp', '攻擊：踏地', 'beast_turtle', lionClip('uStomp')],
  ['anim_fire', '攻擊：砲擊（邊爬邊打）', 'beast_turtle', lionClip('uFire', 1.2, { v: 2.2 })],
  ['anim_hit', '受擊', 'beast_turtle', lionClip('uHit', 0.8)],
  ['anim_stagger', '失衡：咬合撲空', 'beast_turtle', lionClip('uStagger')],
  ['anim_flip', '失衡：四腳朝天', 'beast_turtle', lionClip('uFlip')],
  ['anim_death', '擊破', 'beast_turtle', lionClip('uDeath', 2)],
]) {
  add({
    id: 'temp/turtle_' + key,
    cat: 'temp',
    name: '鱷龜型機獸（' + label + '）',
    note: '暫時：原創設計的鱷龜型機獸（三道稜狀的背甲、鉤狀的喙、嘴裡的發光誘餌、往外撐的粗短四肢、背甲上的雙管砲塔）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildTurtle(pal(k), BEAST_SCALE.turtle);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.turtle), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 暫時：熊型機獸（原創設計；第 7 章火山熔爐帶的大 Boss）
for (const [key, label, palKey, st] of [
  ['stand', '站姿', 'beast_bear', null],
  ['anim_idle', '動作：待機', 'beast_bear', { v: 0 }],
  ['anim_walk', '動作：走', 'beast_bear', { v: 3 }],
  ['anim_trot', '動作：小跑', 'beast_bear', { v: 8 }],
  ['anim_turn', '動作：原地轉身', 'beast_bear', { v: 0, w: 0.6, spin: true }],
  ['anim_stand', '動作：站起 → 落回四足', 'beast_bear', lionClip('bStand')],
  ['anim_standwalk', '動作：站著走', 'beast_bear', (t) => ({ v: 1.6, act: { name: 'bStandWalk', t } })],
  ['anim_slam3', '攻擊：掌擊連打', 'beast_bear', lionClip('bSlam3')],
  ['anim_ground', '攻擊：雙掌拍地', 'beast_bear', lionClip('bGround')],
  ['anim_hug', '攻擊：熊抱', 'beast_bear', lionClip('bHug')],
  ['anim_charge', '攻擊：衝撞', 'beast_bear', lionClip('bCharge', 1.2)],
  ['anim_flame', '攻擊：噴火', 'beast_bear', lionClip('bFlame')],
  ['anim_lava', '攻擊：丟熔岩塊', 'beast_bear', lionClip('bLava')],
  ['anim_roar', '咆哮', 'beast_bear', lionClip('bRoar')],
  ['anim_hit', '受擊', 'beast_bear', lionClip('bHit', 0.8)],
  ['anim_sit', '失衡：站立時往後坐下', 'beast_bear', lionClip('bSit')],
  ['anim_kneel', '失衡：四足時前腳跪下', 'beast_bear', lionClip('bKneel')],
  ['anim_death', '擊破', 'beast_bear', lionClip('bDeath', 2)],
]) {
  add({
    id: 'temp/bear_' + key,
    cat: 'temp',
    name: '熊型機獸（' + label + '）',
    note: '暫時：原創設計的熊型機獸（高聳的肩峰與排煙管、桶狀的身軀、寬顱與方吻、巨掌、胸口與喉嚨的爐火）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildBear(pal(k), BEAST_SCALE.bear);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.bear), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 暫時：猩猩型機獸（原創設計；第 4 章 Lattice-9／舊宇宙港的大 Boss）
for (const [key, label, palKey, pose, st] of [
  ['stand', '站姿（指節著地）', 'beast_gorilla', null, null],
  [
    'open',
    '張嘴、轉頭（檢查關節）',
    'beast_gorilla',
    { jaw: [-30, 0, 0], neck: [4, 14, 0], head: [8, 12, 0] },
    null,
  ],
  ['anim_idle', '動作：待機', 'beast_gorilla', null, { v: 0 }],
  ['anim_walk', '動作：指節步行', 'beast_gorilla', null, { v: 3.5 }],
  ['anim_trot', '動作：快走', 'beast_gorilla', null, { v: 7.5 }],
  ['anim_run', '動作：躍進奔跑', 'beast_gorilla', null, { v: 16 }],
  ['anim_turn', '動作：原地轉身', 'beast_gorilla', null, { v: 0, w: 0.7, spin: true }],
  ['anim_stand', '動作：站起 → 落回', 'beast_gorilla', null, lionClip('gStand')],
  [
    'anim_standwalk',
    '動作：站著走',
    'beast_gorilla',
    null,
    (t) => ({ v: 1.8, act: { name: 'gStandWalk', t } }),
  ],
  ['anim_jump', '動作：跳上高處', 'beast_gorilla', null, lionClip('gJump', 1.2)],
  ['anim_swing', '動作：鉤索擺盪', 'beast_gorilla', null, lionClip('gSwing', 1.2)],
  ['anim_drum', '搥胸（威嚇）', 'beast_gorilla', null, lionClip('gDrum')],
  ['anim_slam', '攻擊：雙拳搥地', 'beast_gorilla', null, lionClip('gSlam')],
  ['anim_leap', '攻擊：噴射跳躍搥地', 'beast_gorilla', null, lionClip('gLeap', 1.2)],
  ['anim_sweep', '攻擊：長臂橫掃', 'beast_gorilla', null, lionClip('gSweepL')],
  ['anim_throw', '攻擊：投擲', 'beast_gorilla', null, lionClip('gThrow')],
  ['anim_hook', '攻擊：鉤索拉扯', 'beast_gorilla', null, lionClip('gHook')],
  ['anim_hit', '受擊', 'beast_gorilla', null, lionClip('gHit', 0.8)],
  ['anim_kneel', '失衡：指節著地時趴下', 'beast_gorilla', null, lionClip('gKneel')],
  ['anim_sit', '失衡：站立時往後坐下', 'beast_gorilla', null, lionClip('gSit')],
  ['anim_death', '擊破', 'beast_gorilla', null, lionClip('gDeath', 2)],
]) {
  add({
    id: 'temp/gorilla_' + key,
    cat: 'temp',
    name: '猩猩型機獸（' + label + '）',
    note: '暫時：原創設計的猩猩型機獸（指節著地、斜背與銀背、半球形的肩罩、長而粗的前肢與絞盤、矢狀嵴與厚眉骨、背上的噴射筒）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildGorilla(pal(k), BEAST_SCALE.gorilla, pose);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.gorilla), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 暫時：蠍型機獸（原創設計；第 1 章荒野／沙丘／礦坑的大 Boss）
for (const [key, label, palKey, pose, st] of [
  ['stand', '站姿', 'beast_scorpion', null, null],
  [
    'open',
    '張螯、尾前刺（檢查關節）',
    'beast_scorpion',
    {
      cl_finger: [0, 28, 0],
      cr_finger: [0, -28, 0],
      cl_arm: [0, 18, 0],
      cr_arm: [0, -18, 0],
      tail3: [14, 0, 0],
      tail4: [16, 0, 0],
      tail5: [14, 0, 0],
      sting: [18, 0, 0],
      chel_l: [-14, 0, 0],
      chel_r: [10, 0, 0],
    },
    null,
  ],
  ['anim_idle', '動作：待機', 'beast_scorpion', null, { v: 0 }],
  ['anim_walk', '動作：走', 'beast_scorpion', null, { v: 4 }],
  ['anim_run', '動作：疾走', 'beast_scorpion', null, { v: 13 }],
  ['anim_back', '動作：後退', 'beast_scorpion', null, { v: -3 }],
  ['anim_turn', '動作：原地轉身', 'beast_scorpion', null, { v: 0, w: 0.8, spin: true }],
  ['anim_threat', '威嚇', 'beast_scorpion', null, lionClip('sThreat')],
  ['anim_sting', '攻擊：尾刺', 'beast_scorpion', null, lionClip('sSting')],
  ['anim_tailsweep', '攻擊：尾橫掃', 'beast_scorpion', null, lionClip('sTailSweep')],
  ['anim_pinch', '攻擊：單螯夾擊', 'beast_scorpion', null, lionClip('sPinchL')],
  ['anim_grab', '攻擊：雙螯鉗制接尾刺', 'beast_scorpion', null, lionClip('sGrab')],
  ['anim_cutter', '攻擊：電漿切割', 'beast_scorpion', null, lionClip('sCutter')],
  ['anim_venom', '攻擊：毒液噴射', 'beast_scorpion', null, lionClip('sVenom')],
  ['anim_burrow', '動作：鑽進沙裡', 'beast_scorpion', null, lionClip('sBurrow', 1.2)],
  ['anim_emerge', '攻擊：從地下鑽出', 'beast_scorpion', null, lionClip('sEmerge', 1.2)],
  ['anim_hit', '受擊', 'beast_scorpion', null, lionClip('sHit', 0.8)],
  ['anim_stagger', '失衡', 'beast_scorpion', null, lionClip('sStagger')],
  ['anim_death', '擊破', 'beast_scorpion', null, lionClip('sDeath', 2)],
]) {
  add({
    id: 'temp/scorpion_' + key,
    cat: 'temp',
    name: '蠍型機獸（' + label + '）',
    note: '暫時：原創設計的蠍型機獸（低扁的身體與疊瓦的背板、一對大螯與電漿切割器、四對往兩側張開的步足、捲過背的五節尾與毒針）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildScorpion(pal(k), BEAST_SCALE.scorpion, pose);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.scorpion), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 暫時：螳螂型機獸（原創設計；第 6 章高空軌道的大 Boss）
for (const [key, label, palKey, pose, st] of [
  ['stand', '站姿（鐮刀收在胸前）', 'beast_mantis', null, null],
  [
    'open',
    '張鐮、展翅、轉頭（檢查關節）',
    'beast_mantis',
    {
      sl_coxa: [45, 0, 0],
      sl_femur: [-60, 0, 0],
      sl_blade: [100, 0, 0],
      sr_coxa: [10, 0, 0],
      sr_blade: [40, 0, 0],
      wing_l: [-20, 0, -40],
      wing_r: [-20, 0, 40],
      fan_l: [-12, 0, -68],
      fan_r: [-12, 0, 68],
      head: [0, 30, 0],
      abdomen: [-8, 0, 0],
    },
    null,
  ],
  ['anim_idle', '動作：待機（前後搖晃、轉頭）', 'beast_mantis', null, { v: 0 }],
  ['anim_walk', '動作：走', 'beast_mantis', null, { v: 4 }],
  ['anim_run', '動作：快跑', 'beast_mantis', null, { v: 12 }],
  ['anim_turn', '動作：原地轉身', 'beast_mantis', null, { v: 0, w: 0.8, spin: true }],
  ['anim_threat', '威嚇（展翅）', 'beast_mantis', null, lionClip('mThreat')],
  ['anim_slash', '攻擊：單鐮斬', 'beast_mantis', null, lionClip('mSlashL')],
  ['anim_cross', '攻擊：雙鐮交叉斬', 'beast_mantis', null, lionClip('mCross')],
  ['anim_grab', '攻擊：捕捉', 'beast_mantis', null, lionClip('mGrab')],
  ['anim_wave', '攻擊：斬擊波', 'beast_mantis', null, lionClip('mWave')],
  ['anim_hover', '動作：升空懸停', 'beast_mantis', null, lionClip('mHover')],
  ['anim_dive', '攻擊：俯衝斬', 'beast_mantis', null, lionClip('mDive', 1.2)],
  ['anim_hit', '受擊', 'beast_mantis', null, lionClip('mHit', 0.8)],
  ['anim_stagger', '失衡', 'beast_mantis', null, lionClip('mStagger')],
  ['anim_death', '擊破', 'beast_mantis', null, lionClip('mDeath', 2)],
]) {
  add({
    id: 'temp/mantis_' + key,
    cat: 'temp',
    name: '螳螂型機獸（' + label + '）',
    note: '暫時：原創設計的螳螂型機獸（斜舉的細長前胸、倒三角頭與大複眼、收在胸前的一對能量鐮刀、兩對細長的步足、長腹與翅鞘、發光的推進翼）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildMantis(pal(k), BEAST_SCALE.mantis, pose);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.mantis), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 暫時：猛禽型機獸（原創設計；第 5 章洋上都市的大 Boss）
const RAPTOR_FOLD = {
  wl_arm: [0, 62, 18],
  wr_arm: [0, -62, -18],
  wl_fore: [0, -150, 0],
  wr_fore: [0, 150, 0],
  wl_hand: [0, 158, 0],
  wr_hand: [0, -158, 0],
};
for (const [key, label, palKey, pose, st] of [
  ['spread', '展翼（模型的原始姿勢）', 'beast_raptor', null, null],
  ['perch', '收翼站姿', 'beast_raptor', RAPTOR_FOLD, null],
  [
    'open',
    '張喙、抓握、轉頭（檢查關節）',
    'beast_raptor',
    {
      jaw: [-28, 0, 0],
      head: [0, 30, 0],
      neck: [10, 0, 0],
      l_toes: [-40, 0, 0],
      l_thigh: [35, 0, 0],
      l_tarsus: [-30, 0, 0],
      tail: [-15, 0, 0],
    },
    null,
  ],
  ['anim_idle', '動作：待機（收翼、轉頭）', 'beast_raptor', null, { v: 0 }],
  ['anim_walk', '動作：走', 'beast_raptor', null, { v: 2.2 }],
  ['anim_turn', '動作：原地轉身', 'beast_raptor', null, { v: 0, w: 0.8, spin: true }],
  ['anim_fly', '動作：飛行（拍翼）', 'beast_raptor', null, { fly: true, alt: 7 }],
  ['anim_takeoff', '動作：起飛', 'beast_raptor', null, lionClip('rTakeoff', 1.2)],
  ['anim_land', '動作：降落', 'beast_raptor', null, lionClip('rLand', 1.2)],
  ['anim_screech', '鳴叫（威嚇）', 'beast_raptor', null, lionClip('rScreech')],
  ['anim_peck', '攻擊：啄擊', 'beast_raptor', null, lionClip('rPeck')],
  ['anim_wingslash', '攻擊：翼刃斬', 'beast_raptor', null, lionClip('rWingSlashL')],
  ['anim_kick', '攻擊：爪踢', 'beast_raptor', null, lionClip('rKick')],
  ['anim_gust', '攻擊：振翅強風', 'beast_raptor', null, lionClip('rGust')],
  ['anim_feather', '攻擊：羽刃齊射', 'beast_raptor', null, lionClip('rFeather')],
  ['anim_dive', '攻擊：俯衝爪擊（飛行中）', 'beast_raptor', null, lionClip('rDive', 1.2, { alt: 8 })],
  ['anim_hit', '受擊', 'beast_raptor', null, lionClip('rHit', 0.8)],
  ['anim_stagger', '失衡', 'beast_raptor', null, lionClip('rStagger')],
  ['anim_death', '擊破', 'beast_raptor', null, lionClip('rDeath', 2)],
]) {
  add({
    id: 'temp/raptor_' + key,
    cat: 'temp',
    name: '猛禽型機獸（' + label + '）',
    note: '暫時：原創設計的猛禽型機獸（鉤喙與眉骨、平展的長翼與一片片的羽、翼尖的鋼刃、羽褲與大鉤爪、扇形的尾、翼下與背上的推進器）',
    pal: palKey,
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildRaptor(pal(k), BEAST_SCALE.raptor, pose);
      const out = { obj: rig.group, scaleNode: rig.group, scale: v3(BEAST_SCALE.raptor), rig: null };
      if (st)
        out.tick = (dt, t) =>
          animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt);
      return out;
    },
  });
}

// 獅型機獸的動作預覽（原地播放，built.tick 由檢視窗與格狀檢視每格呼叫）：st＝狀態，或 (t) => 狀態；clip＝重複播放的動作片段
for (const [key, label, st] of [
  ['idle', '待機', { v: 0 }],
  ['walk', '走（5 m/s）', { v: 5 }],
  ['trot', '小跑（11 m/s）', { v: 11 }],
  ['run', '奔跑（24 m/s）', { v: 24 }],
  ['turn', '原地轉身', { v: 0, w: 0.9, spin: true }],
  [
    'brake',
    '奔跑 → 急停',
    (t) => {
      const u = t % 3.2;
      return { v: u < 1.6 ? 24 : 0, act: u >= 1.6 && u < 2.35 ? { name: 'brake', t: u - 1.6 } : null };
    },
  ],
  ['jump', '跳躍與落地', lionClip('jump')],
  [
    'terrain',
    '走在起伏的地面（腳掌貼地，地面沒有畫出來）',
    (t) => ({
      v: 5,
      gy: {
        fl: 0.5 * Math.sin(t * 0.9),
        fr: 0.5 * Math.sin(t * 0.9 + 1.2),
        bl: 0.5 * Math.sin(t * 0.9 - 1.6),
        br: 0.5 * Math.sin(t * 0.9 - 0.4),
      },
    }),
  ],
  ['pounce', '攻擊：撲擊', lionClip('pounce', 1.2)],
  ['claw_l', '攻擊：爪擊（左）', lionClip('clawL')],
  ['claw_r', '攻擊：爪擊（右）', lionClip('clawR')],
  ['bite', '攻擊：咬', lionClip('bite')],
  ['tail', '攻擊：甩尾', lionClip('tail')],
  ['roar', '攻擊：咆哮', lionClip('roar')],
  [
    'hit',
    '受擊（左、右輪流）',
    (t) => ({ act: { name: Math.floor(t / 1.2) % 2 ? 'hitR' : 'hitL', t: t % 1.2 } }),
  ],
  ['stagger', '失衡', lionClip('stagger')],
  ['death', '擊破', lionClip('death', 2)],
]) {
  add({
    id: 'temp/lion_anim_' + key,
    cat: 'temp',
    name: '獅型機獸・動作：' + label,
    note: '暫時：動作預覽（關掉「旋轉」比較好看；側面看步伐、斜前方看攻擊）',
    pal: 'beast_lion',
    spec: 'mech-boss',
    noGlb: true,
    build: (k) => {
      const rig = buildLion(pal(k), BEAST_SCALE.lion);
      return {
        obj: rig.group,
        scaleNode: rig.group,
        scale: v3(BEAST_SCALE.lion),
        rig: null,
        tick: (dt, t) => animateBeast(rig, typeof st === 'function' ? { ...st(t), t } : { ...st, t }, dt),
      };
    },
  });
}

// ---------- 暫時：整台的外殼（PROC_SHELLS：整台 GLB 切成區塊再重建的機型）的各區塊與空手、持武器的整台 ----------
// 整台以現有的零件當骨架（buildMech 的 opts.shell）；變成敵人的配色與武器在「完整機甲」的量產敵機
// 第 4 個＝預設的配色（接近來源 GLB 原本的外觀；沒給＝玩家的）、第 5 個＝整台的倍率（步行機這種比機甲小的）
for (const [key, label, carrier, palKey = 'player', sc = 1] of [
  ['heavy2', '重裝機型（第二台）', { head: 'h_hv', core: 'c_hv', arms: 'a_hv', legs: 'l_hv' }],
  ['trooper', '迷彩機型', { head: 'h_hv', core: 'c_hv', arms: 'a_hv', legs: 'l_hv' }, 'hoplite_a'],
  // 逆足的步行機：骨架借逆足機型的零件；區塊照建模尺寸（機槍轉正之後高 10.17 m），整台 ×0.59＝使用者指定的 6 m
  ['gunwalker', '逆足步行機', { head: 'h_scan', core: 'c_nat', arms: 'a_ml', legs: 'l_rj' }, 'gw_mt', 0.59],
  // 四足的砲擊機：骨架借四足的零件；區塊照建模尺寸（高 10 m），整台 ×0.8＝使用者指定的 8 m。手臂本身是砲（外殼的 armGun）
  ['quadcannon', '四足砲擊機', { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' }, 'qc_a', 0.8],
  // 四足的砲車：骨架借四足的零件；區塊照建模尺寸（高 10 m），整台 ×0.6＝使用者指定的 6 m。沒有手臂；機身的主砲（頭）可以換
  ['quadcart', '四足砲車', { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' }, 'qk_a', 0.6],
  // 六足的砲車：骨架借四足的零件（中間那一對腳是外殼自己多建的）；區塊照建模尺寸（高 10 m），整台 ×0.6＝使用者指定的 6 m
  ['hexcart', '六足砲車', { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' }, 'hk_a', 0.6],
  // 四足的小型機：骨架借四足的零件；區塊照建模尺寸（高 10 m），整台 ×0.4＝使用者指定的 4 m。機身兩側的莢艙可以換成武器或設備
  ['quaddrone', '四足小型機', { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' }, 'qd_a', 0.4],
  // 三足的機體：骨架借四足的零件（前面兩隻腳；後面中央那一隻是外殼自己多建的）；區塊照建模尺寸（高 10 m），整台 ×0.5＝使用者指定的 5 m
  ['trike', '三足機', { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' }, 'tk_a', 0.5],
]) {
  const T = PROC_SHELLS[key];
  // o＝buildMech 另外的選項（shellHead：頭換掉或拆下來）
  const mk = (id, name, note, asm, o = {}) =>
    add({
      id: `temp/${key}_${id}`,
      cat: 'temp',
      name: `${label}・${name}`,
      note: '使用者提供的整台 GLB 重建的程式模型，' + note,
      pal: palKey,
      spec: 'mech',
      noGlb: true,
      asm,
      build: (k) => wholeRig(buildMech(asm, pal(k), 1, { shell: key, ...o }), sc),
    });
  // 各區塊（右側與中央的；左側是右側的鏡像）
  const PN = {
    pelvis: '襠部',
    core: '核心',
    head: '頭',
    upper: '上臂',
    fore: '前臂',
    hand: '手',
    thigh: '大腿',
    shin: '小腿',
    meta: '蹠骨',
    foot: '腳掌',
    body: '主體',
    qshin: '小腿',
    qfoot: '腳掌',
  };
  const SIDE = { r: '右', fr: '右前', br: '右後' };
  // 左側（l_、四足的 fl_／bl_）是右側的鏡像，不另外列；空的區塊（只是骨架的一節）也不列
  for (const pk of Object.keys(T.prims).filter((x) => !/^(l|fl|bl)_/.test(x) && T.prims[x].length))
    add({
      id: `temp/${key}_${pk}`,
      cat: 'temp',
      name: `${label}・${SIDE[pk.split('_')[0]] || ''}${PN[pk.replace(/^(r|fr|br)_/, '')]}`,
      note: '重建的區塊（原點＝旋轉中心）',
      pal: palKey,
      spec: SPEC[pk] || 'piece',
      noGlb: true,
      build: (k) => {
        const wrap = new THREE.Group();
        wrap.add(procPrimPiece(T.prims[pk], mechMats(pal(k)), 'shell/' + key));
        return { obj: wrap, scaleNode: wrap, scale: v3(1), rig: null };
      },
    });
  const bare = {
    ...START_ASM,
    ...carrier,
    rarm: 'w_none',
    larm: 'w_none',
    rback: 'bw_none',
    lback: 'bw_none',
  };
  // 三足的機體：配件裝在身體左右（手上的武器）與上方（肩上的武器）；三隻腳靠輪子滾動
  if (T.tri) {
    mk('mech', '整台（沒有配件）', '三隻腳靠輪子滾動；下方的動作按鈕可以看目前的機甲動作', bare);
    mk('armed', '整台（左右與上方的配件）', '右側機槍、左側雷射步槍、上方導彈莢艙與榴彈砲', {
      ...bare,
      rarm: 'w_mg',
      larm: 'w_lr',
      rback: 'bw_ms',
      lback: 'bw_gr',
    });
    continue;
  }
  // 兩側可以換的外殼（四足的小型機）：原本的莢艙、兩側換成武器（拿著武器的那一側莢艙不建，武器掛在那個位置）、
  // 一側武器一側設備、兩側都拆下來
  if (T.sideMount) {
    mk('mech', '整台（兩側的莢艙）', '下方的動作按鈕可以看目前的機甲動作', bare);
    mk('armed', '整台（兩側換成武器）', '右側機槍、左側雷射步槍：武器掛在莢艙的位置、朝正前方', {
      ...bare,
      rarm: 'w_mg',
      larm: 'w_lr',
    });
    mk(
      'mixed',
      '整台（右側武器、左側設備）',
      '右側榴彈槍、左側換成設備（電磁脈衝的發射器）',
      { ...bare, rarm: 'w_gl' },
      {
        shellSide: { l: 'emp' },
      },
    );
    mk('nopod', '整台（拆下兩側）', '兩側的莢艙是獨立的區塊：這是拆下來之後的機身', bare, {
      shellSide: { r: 'none', l: 'none' },
    });
    continue;
  }
  // 沒有手臂的外殼（四足的砲車）：只有整台；另外列一台拆下主砲的（主砲可以換成各地圖專屬的武器：看機身上接武器的位置）
  if (T.noArms) {
    mk('mech', '整台（主砲）', '沒有手臂；下方的動作按鈕可以看目前的機甲動作', bare);
    mk(
      'nogun',
      '整台（拆下主砲）',
      '主砲是獨立的區塊，可以換成各地圖專屬的武器：這是拆下來之後的機身',
      bare,
      {
        shellHead: 'none',
      },
    );
    continue;
  }
  // 手臂本身是砲的外殼：兩隻手都是那門砲（敵人專用的武器，沒有模型），不另外列持武器的
  if (T.armGun) {
    mk('mech', '整台', '手臂是砲；下方的動作按鈕可以看目前的機甲動作', {
      ...bare,
      rarm: T.armGun,
      larm: T.armGun,
    });
    continue;
  }
  mk('mech', '整台（空手）', '下方的動作按鈕可以看目前的機甲動作', bare);
  mk('armed', '整台（持武器）', '看握點與射擊、近戰的動作', {
    ...START_ASM,
    ...carrier,
    rarm: 'w_rifle',
    larm: 'w_blade',
    rback: 'bw_none',
    lback: 'bw_none',
  });
}

// ---------- 組合機體（2026-12-09 使用者要求：各機型的部位互相組合成新機體，放一個分類一一觀看）----------
// buildMech 的 opts.shell＝{ legs, core, head, arms }：A＝上下半身互換（下半身 × 上半身）、B＝換頭、換手臂（在自己的腳上）。
// 整台的倍率＝下半身那一台實際的倍率；上半身、頭、手臂依兩台的比例縮放（mech-model.js 的 shellMixScale）
{
  const S = PROC_SHELLS;
  // 重裝機甲 heavy2、迷彩機甲 trooper 不列（2026-12-09 使用者看過：人形的這兩台不適合和其他機體組裝）
  const ALL = ['gunwalker', 'quadcannon', 'quadcart', 'hexcart', 'quaddrone', 'trike'];
  const hasPrims = (k, pk) => (S[k].prims[pk] || []).length > 0;
  const UPPER = ALL.filter((k) => hasPrims(k, 'core')); // 能當上半身的：有機身的（三足機的機身和腳是一體的）
  const HEADS = ALL.filter((k) => hasPrims(k, 'head')); // 能提供頭的
  const ARMS = ALL.filter((k) => hasPrims(k, 'r_fore')); // 能提供手臂的（人形的手臂、砲臂、兩側的莢艙）
  const mix = (id, name, note, sh) => {
    const asm = {
      ...START_ASM,
      ...S[sh.core].carrier,
      legs: S[sh.legs].carrier.legs,
      rarm: 'w_none',
      larm: 'w_none',
      rback: 'bw_none',
      lback: 'bw_none',
    };
    add({
      id: 'mix/' + id,
      cat: 'mix',
      name,
      note,
      pal: 'mix_a',
      spec: 'mech',
      noGlb: true,
      asm,
      build: (k) => wholeRig(buildMech(asm, pal(k), 1, { shell: sh }), S[sh.legs].size),
    });
  };
  // A：上下半身互換
  for (const L of ALL)
    for (const U of UPPER)
      if (L !== U)
        mix(
          `a_${L}_${U}`,
          `${S[L].name}的腳＋${S[U].name}的上半身`,
          '上下半身互換；下方的動作按鈕可以看動作',
          { legs: L, core: U, head: U, arms: U },
        );
  // B：換頭（機身與腳是同一台）
  for (const U of UPPER)
    for (const H of HEADS)
      if (H !== U)
        mix(`h_${U}_${H}`, `${S[U].name}＋${S[H].name}的頭`, '換頭；下方的動作按鈕可以看動作', {
          legs: U,
          core: U,
          head: H,
          arms: U,
        });
  // B：換手臂
  for (const U of UPPER)
    for (const A of ARMS)
      if (A !== U)
        mix(`r_${U}_${A}`, `${S[U].name}＋${S[A].name}的手臂`, '換手臂；下方的動作按鈕可以看動作', {
          legs: U,
          core: U,
          head: U,
          arms: A,
        });
}

// ---------- 完整機甲 ----------
const addMech = (
  key,
  name,
  asm,
  palKey,
  scale,
  note = '',
  boss = false,
  shell = null,
  shellHead,
  shellSide,
  shellFlip,
) =>
  add({
    id: `mech/${key}`,
    cat: 'mech',
    name,
    note,
    pal: palKey,
    asm,
    shell, // 整台的外殼（模型庫的檢視窗照零件組合重組時要帶上：library/stage.js 的 prepareMech）
    shellHead, // 外殼的頭換成別的武器（四足的砲車）
    shellSide, // 外殼的兩側換成別的設備（四足的小型機）
    shellFlip, // 倒掛（平台底部砲塔）
    gameScale: scale,
    spec: boss ? 'mech-boss' : 'mech',
    noGlb: true,
    build: (k) =>
      wholeRig(buildMech(asm, pal(k), 1, shell ? { shell, shellHead, shellSide, shellFlip } : {}), scale),
  });
addMech('player', 'KEYSTONE（玩家初始機）', START_ASM, 'player', 1);
for (const [key, r] of Object.entries(AC_ROSTER)) {
  const t = ENEMY_TYPES['ac_' + key];
  addMech('ac_' + key, r.name, r.asm, r.pal, t ? t.scale : 1, '具名機甲');
}
const duo = BOSS_DEFS.find((b) => b.kind === 'duo');
for (const D of DUO_BOSS)
  addMech(
    'boss_' + D.name.toLowerCase(),
    D.name,
    D.asm,
    D.pal,
    duo ? duo.scale : 1,
    'Boss（雙機小隊）',
    true,
  );
BOSS_DEFS.forEach((b) => {
  if (b.kind && !b.mech) return; // 雙 AC 另外列；直升機與程式模型的 Boss 在「非機甲／載具」
  const key = b.name.split(' ')[0].toLowerCase();
  addMech('boss_' + key, b.name, b.asm, b.pal || 'boss', b.scale, 'Boss', true);
});
// 量產敵機：組裝由 gen() 產生（可能含隨機），以固定種子取得代表性的一台
Object.entries(ENEMY_TYPES).forEach(([key, d], i) => {
  if (d.roster || d.modelKind || !d.gen) return;
  const asm = withRng(1000 + i, () => d.gen());
  addMech(
    'enemy_' + key,
    d.name,
    asm,
    d.pal,
    d.scale,
    '量產敵機',
    false,
    d.shell || null,
    d.shellHead,
    d.shellSide,
    d.shellFlip,
  );
  // 外觀的變化（looks：配色與肩上的武器；步行砲台）各列一台
  for (const lk of d.looks || [])
    addMech(
      `enemy_${key}_${lk.key}`,
      lk.name,
      d.gen(lk),
      lk.pal,
      d.scale,
      '量產敵機（外觀的變化）',
      false,
      d.shell || null,
    );
});

// 地圖專屬敵人裡用整台外殼的（四足的砲車：壩頂巡邏砲車、冰面滑行砲車、高壓水砲車）
for (const [key, d] of Object.entries(FOES))
  if (d.shell && d.gen)
    addMech(
      'foe_' + key,
      d.name,
      d.gen(),
      d.pal,
      d.scale,
      '地圖專屬敵人',
      false,
      d.shell,
      d.shellHead,
      d.shellSide,
      d.shellFlip,
    );

// ---------- 非機甲敵人／載具 ----------
// 會動的部位拆成區塊（vehicle-models.js）：完整載具只預覽區塊組合的結果（parts），GLB 放到各區塊的格子
// 區塊的程式模型：從整台拆出那個節點，原點移到它的旋轉中心
function vehiclePiece(rig, pc) {
  const node = pc === 'hull' ? rig.legsG : pc === 'rotor' ? rig.rotor : pc === 'tail' ? rig.tail : rig.torso;
  if (node === rig.torso) for (const c of [rig.rotor, rig.tail]) if (c) node.remove(c);
  node.parent.remove(node);
  node.position.set(0, 0, 0);
  node.rotation.set(0, 0, 0);
  node.scale.set(1, 1, 1);
  const wrap = new THREE.Group();
  wrap.add(node);
  return { obj: wrap, scaleNode: wrap, scale: v3(1), rig: null };
}
const addVeh = (key, name, fn, palKey, scale, note, spec, kind) => {
  const parts = VEHICLE_PIECES[kind].map((pc) => `vehicle/${key}/${pc}`);
  add({
    id: `vehicle/${key}`,
    cat: 'vehicle',
    name,
    note: note + '（由區塊組成）',
    pal: palKey,
    gameScale: scale,
    spec,
    noGlb: true,
    parts,
    build: (k) => wholeRig(fn(pal(k), 1, key), scale),
  });
  for (const pc of VEHICLE_PIECES[kind])
    add({
      id: `vehicle/${key}/${pc}`,
      cat: 'vehicle',
      name: `${name}・${VEHICLE_PIECE_NAMES[pc]}`,
      note: pc === 'turret' || pc === 'rotor' || pc === 'tail' ? '會旋轉的區塊' : '',
      pal: palKey,
      gameScale: scale,
      spec,
      origin: VEHICLE_PIECE_ORIGIN[pc],
      build: (k) => {
        const b = vehiclePiece(fn(pal(k), 1, key), pc);
        b.obj.scale.copy(v3(scale));
        return { ...b, scale: v3(scale) };
      },
    });
};
addVeh(
  'tank',
  ENEMY_TYPES.tank.name,
  buildVehicle,
  ENEMY_TYPES.tank.pal,
  ENEMY_TYPES.tank.scale,
  '敵人',
  'vehicle',
  'tank',
);
addVeh(
  'heli',
  ENEMY_TYPES.heli.name,
  buildHeli,
  'enemy', // 原本的配色與倍率（類型已經換成組合機體）
  0.9,
  '敵人',
  'vehicle',
  'heli',
);
addVeh('dropship', ENEMY_TYPES.dropship.name, buildHeli, 'vehicle', 1.3, '敵人', 'vehicle', 'heli');
{
  const h = BOSS_DEFS.find((b) => b.kind === 'heli');
  if (h) addVeh('boss_helios', h.name, buildHeli, 'helios', h.scale, 'Boss', 'vehicle-boss', 'heli');
}
// 無人機只有一塊（尾焰是程式特效）：原點在機身中心
for (const key of ['swarm', 'minelayer', 'repair']) {
  const d = ENEMY_TYPES[key];
  add({
    id: `vehicle/${key}`,
    cat: 'vehicle',
    name: d.name,
    note: '敵人；尾焰是程式特效',
    pal: d.pal,
    gameScale: d.scale,
    spec: 'vehicle',
    origin: VEHICLE_PIECE_ORIGIN.drone,
    build: (k) => {
      const b = vehiclePiece(buildDrone(pal(k), 1, key), 'body');
      const sc = v3(d.scale);
      b.obj.scale.copy(sc);
      return { ...b, scale: sc };
    },
  });
}

// 新 Boss 的程式模型與附屬部位（render/boss-models.js）：目前只預覽，不接受 GLB
for (const b of BOSS_DEFS) {
  if (b.modelKind !== 'boss') continue;
  add({
    id: `vehicle/boss_${b.vehKey}`,
    cat: 'vehicle',
    name: b.name,
    note: b.vehKey === 'worm' ? 'Boss；身體各節在遊戲中跟著頭部的軌跡排列' : 'Boss',
    pal: b.pal || 'boss',
    gameScale: b.scale,
    spec: 'vehicle-boss',
    noGlb: true,
    build: (k) => wholeRig(buildBossModel(b.vehKey, pal(k), 1), b.scale),
  });
}
for (const [key, d] of Object.entries(PART_DEFS))
  add({
    id: `vehicle/bosspart_${key}`,
    cat: 'vehicle',
    name: `Boss 部位・${d.name}`,
    note: '附屬部位（獨立血量）',
    pal: 'boss',
    gameScale: 1,
    spec: 'vehicle-boss',
    noGlb: true,
    build: (k) => wholeRig(buildBossModel(key, pal(k), 1), 1),
  });

// Boss 改版的部位（docs/boss-design.md 的 J；render/boss-models.js 的 BP）：目前只預覽，不接受 GLB
for (const [key, name] of BP_CATALOG)
  add({
    id: `vehicle/bpart_${key}`,
    cat: 'vehicle',
    name: `Boss 部位・${name}`,
    note: 'Boss 改版的部位（可以打壞、獨立血量）',
    pal: 'boss',
    gameScale: 1,
    spec: 'vehicle-boss',
    noGlb: true,
    build: (k) => wholeRig(buildBossModel('bp_' + key, pal(k), 1), 1),
  });

// 主題專屬敵人的程式模型（render/foe-models.js）：目前只預覽，不接受 GLB
for (const [key, name, note] of FOE_CATALOG)
  add({
    id: `vehicle/foe_${key}`,
    cat: 'vehicle',
    name,
    note,
    pal: 'enemy',
    gameScale: 1,
    spec: 'vehicle-boss',
    noGlb: true,
    build: (k) => wholeRig(buildBossModel(key, pal(k), 1), 1),
  });

// 其他載具（不屬於敵人、沒有配色）
const plain = (obj) => {
  const wrap = new THREE.Group();
  wrap.add(obj);
  return { obj: wrap, scaleNode: wrap, scale: v3(1), rig: null };
};
const addPlain = (cat, key, name, note, build, extra = {}) =>
  add({
    id: `${cat}/${key}`,
    cat,
    name,
    note,
    noPal: true,
    spec: cat,
    build: () => plain(build()),
    ...extra,
  });
addPlain('vehicle', 'transport_truck', '運輸貨車', '沿公路行駛的可破壞車輛', () =>
  buildTransport('truck', 1, 8),
);
addPlain(
  'vehicle',
  'transport_train',
  '運輸列車',
  '機車頭＋3 節車廂（遊戲中 3–5 節；由區塊組成）',
  () => buildTransport('train', 4, 7.5),
  { noGlb: true, parts: ['vehicle/transport_train/loco', 'vehicle/transport_train/car'] },
);
addPlain('vehicle', 'transport_train/loco', '運輸列車・機車頭', '地面中心為這一節的底面中心', () =>
  buildTransport('train', 1, 7.5),
);
addPlain('vehicle', 'transport_train/car', '運輸列車・車廂', '遊戲中依節數重複', () =>
  buildTransport('train', 2, 7.5, 1),
);
addPlain('vehicle', 'bomber', '空襲轟炸機', '消耗品 AIRSTRIKE', () => buildBomberMesh(), {
  origin: '機身中心（機頭朝正面）',
});
// 過場動畫的模型（render/cine-sets.js）：只預覽，不接受 GLB
addPlain(
  'vehicle',
  'cine_pod',
  '空降艙（過場）',
  '序章：軌道站投放的空降艙，熱罩朝下',
  () => buildPod().group,
  {
    noGlb: true,
    origin: '艙體中心',
  },
);
addPlain(
  'vehicle',
  'cine_station',
  '軌道站（過場）',
  '序章：軌道站的脊柱、居住環、散熱板與投放艙口',
  () => buildStation().group,
  {
    noGlb: true,
    origin: '脊柱中心',
  },
);

// 過場動畫的載具（render/cine-vehicles.js，docs/cine-redesign-design.md 第十一節）：真實尺寸、車頭朝正面，只預覽
for (const [k, name, note] of [
  ['forklift', '堆高機', '貨叉會升降、有駕駛；互動小品「裝卸」'],
  ['pallet', '棧板貨物', '木棧板＋紙箱＋收縮膜'],
  ['pickup', '皮卡', '長 5.3 m，貨斗開放'],
  ['ambulance', '救護車', '長 6.4 m，車頂紅藍警示燈'],
  ['jeep', '吉普車（軍用）', '長 4.3 m，敞篷、防滾架、備胎'],
  ['apc', '裝甲運兵車', '8 輪、長 7.4 m，小砲塔'],
  ['snowcat', '雪地車', '履帶、推雪鏟、車頂燈'],
  ['tanker', '油罐車（加注車）', '長 9.6 m，罐頂走道、管線捲盤'],
  ['hauler', '礦用卡車', '長 9.2 m，車斗會翻起（parts.bed）'],
  ['excavator', '挖土機', '履帶；上部旋轉、動臂、斗桿、挖斗都會動'],
  ['crane', '移動式吊車', '4 軸、長 12.4 m，伸縮吊臂、吊鉤朝下'],
  ['lavahauler', '熔岩運輸車', '3 軸，發光的熔岩坩堝、隔熱板'],
  ['tug', '甲板牽引車', '低矮、拖桿、警示燈、斜紋'],
  ['lowboy', '機甲運輸拖車', '全長 19.6 m，低床可以放機甲'],
  ['newsvan', '轉播車', '車頂的衛星碟與伸縮桅杆'],
  ['lighttower', '移動照明塔', '拖車式，桅杆 8 m；夜景的工地與營地'],
  ['patrolboat', '巡邏小艇', '長 12 m，原點＝吃水線'],
  ['cargoship', '貨輪', '長 61 m，甲板上的貨櫃、上層建築、吊桿'],
  ['lander', '登陸艇', '長 22 m，艏門會放下（parts.ramp）'],
  ['shuttle', '穿梭機', '長 24.5 m，貨艙門（parts.bay）'],
  ['workpod', '太空作業艇', '作業球＋兩支機械臂'],
  ['cargopod', '貨物吊艙', '太空用的八角筒貨櫃'],
  ['bulldozer', '推土機', '履帶；推土鏟會升降（parts.blade）、後面的松土器'],
  ['mixer', '水泥攪拌車', '3 軸、長 9.2 m，攪拌筒會轉（parts.drum）'],
  ['firetruck', '消防車', '長 9.4 m，車頂的雲梯、警示燈條（parts.lbR／lbB）'],
  ['police', '警車', '長 4.8 m，黑白車身、警示燈條（parts.lbR／lbB）'],
  ['moto', '越野機車', '長 2.2 m，騎士；轉彎時整台傾斜'],
  ['hovercraft', '氣墊船', '長 11 m，裙圍、客艙、兩個導管風扇（parts.propL／propR）'],
])
  addPlain('vehicle', 'cine_' + k, name + '（過場）', note, () => buildCineVeh(k).group, {
    noGlb: true,
    origin: '底面中心（車頭朝正面）',
  });

// ---------- 地圖物件（遊戲中尺寸為隨機，這裡取代表值，備註列出範圍）----------
// GLB 以這裡的代表尺寸製作，遊戲依每個物件的隨機尺寸分別縮放長寬高（prop-models.js 的 propGlb）；
// 由其他物件拼成或沿路線產生的（疊放貨櫃、掩體、高台、公路、鐵路）只預覽，不接受 GLB
const PROP_SCALED = '；GLB 依隨機尺寸縮放長寬高';
const COMPOSED = { noGlb: true, parts: [] };
const T = THEMES.industrial;
const clear = (m) => {
  const c = m.clone();
  c.transparent = true;
  return c;
};
const containerOf = (stack) => () => {
  const frame = mat(0x2a2d31);
  if (!stack) return buildContainer(ISO.L40, ISO.H, ISO.W, false, clear(mat(T.container2)), clear(frame));
  const cms = [T.container2, T.container, 0x8a3a2a, 0x2b4fb0, 0x6b7d6a].map((c) => clear(mat(c)));
  return buildContainerStack(ISO.L40, 3, 4, cms, clear(frame), [4, 3, 2]).group;
};
addPlain(
  'prop',
  'container',
  '貨櫃',
  '現實尺寸：40 呎 12.19 × 2.59 × 2.44 m（20 呎長 6.06 m）' + PROP_SCALED + '；main 材質為貨櫃顏色',
  containerOf(false),
);
addPlain(
  'prop',
  'container_stack',
  '疊放貨櫃',
  '貨櫃堆：並排 1–4 排 × 疊 1–5 層（疊 2＝半身掩體、疊 4＝全身掩體；使用貨櫃的 GLB）',
  containerOf(true),
  {
    noGlb: true,
    parts: ['prop/container'],
  },
);
addPlain(
  'prop',
  'rock',
  '岩石',
  '巨石半徑 1–3 m（雜物）、岩塊半徑 6–14 m（掩體），各軸隨機縮放與旋轉' + PROP_SCALED,
  () => {
    const r = buildRock(3, mat(T.rock, { roughness: 1 }));
    r.scale.set(1.15, 0.75, 1.15);
    return r;
  },
  { origin: '物件中心（岩石中心）' },
);
addPlain(
  'prop',
  'lamp_post',
  '柱子／路燈桿',
  '照明桿高 10–14 m（雜物，細柱不擋視線判定）' + PROP_SCALED,
  () => {
    const m = buildLampPost(7, mat(0x33373c));
    m.position.y = 3.5;
    return m;
  },
);
addPlain('prop', 'debris', '散落碎塊', '純裝飾，0.3–1.2 m' + PROP_SCALED, () => {
  const m = buildDebris(0.75, 0.35, 0.75, mat(0x55595e));
  m.position.y = 0.175;
  return m;
});
addPlain(
  'prop',
  'parked_truck',
  '聯結車',
  `現實尺寸 ${SEMI[2]} × ${SEMI[1]} × ${SEMI[0]} m（曳引車＋40 呎貨櫃拖車），雜物`,
  () => buildSemiTruck(clear(mat(0xd8d8d8))),
);
addPlain(
  'prop',
  't_wall',
  '防爆 T 型牆',
  `每片 ${TWALL.w} × ${TWALL.h} m，成排（低掩體）；GLB 以 4 片製作，依長度縮放`,
  () => buildTWall(4),
);
addPlain(
  'prop',
  'barrier_row',
  '紐澤西護欄',
  '每段長 3.0、高 0.81 m（雜物；使用 barrier 的 GLB）',
  () => buildJersey(2),
  {
    noGlb: true,
    parts: ['prop/barrier'],
  },
);
addPlain(
  'prop',
  'warehouse',
  '倉庫／廠房',
  '寬 30–60 × 深 20–40 × 簷高 10–14 m（全身掩體）；捲門 5 × 5 m、人用門與爬梯照人的尺寸；GLB 以 40 × 13 × 24 m 製作',
  () => buildWarehouse(40, 24, 11),
);
addPlain(
  'prop',
  'retain_wall',
  '混凝土擋牆',
  '長 10–30、高 4–6 m（半身掩體），背面扶壁、頂部欄杆；GLB 以 20 × 5 m 製作',
  () => buildRetainWall(20, 5),
);
addPlain('prop', 'car', '小客車', `現實尺寸 ${CAR[2]} × ${CAR[1]} × ${CAR[0]} m（雜物）`, () =>
  buildCar(0x8a2a2a),
);
addPlain('prop', 'bus', '公車', `現實尺寸 ${BUS[2]} × ${BUS[1]} × ${BUS[0]} m（雜物）`, () =>
  buildBus(0xd8a020),
);
addPlain(
  'prop',
  'grid_pillar',
  '方格高柱',
  '模擬訓練場（虛擬空間，機甲的尺寸），寬 9–21、高 7.5–54 m' + PROP_SCALED,
  () => buildGridPillar(5, 13, 5, mat(0xc9cdd5, { roughness: 0.9, metalness: 0.05 })).mesh,
);
addPlain(
  'prop',
  'deck',
  '橋面板',
  '橋梁／高架橋／掩體頂共用；護欄沿 X' + PROP_SCALED,
  () => buildDeck(8, 20, 0.7, false, deckMats()).group,
  { origin: '橋面板頂面中心' },
);
addPlain('prop', 'pillar', '支柱', '橋梁、高架橋、掩體下方' + PROP_SCALED, () =>
  buildPillar(0.6, 6, deckMats().pillar),
);
addPlain(
  'prop',
  'bunker',
  '掩體',
  '頂板＋四支柱＋一面牆；寬 27–42、高 15–19.5 m，機甲可以躲進頂板下（頂板與支柱使用橋面板、支柱的 GLB）',
  () => {
    const M = deckMats();
    const w = 11,
      d = 11,
      h = 5.8;
    const g = new THREE.Group();
    const top = buildDeck(w, d, 0.8, false, M).group;
    top.position.y = h;
    g.add(top);
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const p = buildPillar(0.5, h - 0.3, M.pillar);
        p.position.set(sx * (w / 2 - 1), -0.5 + (h - 0.3) / 2, sz * (d / 2 - 1));
        g.add(p);
      }
    g.add(box(w - 2, h - 0.8, 0.8, clear(M.pillar), 0, (h - 0.8) / 2, d / 2 - 0.4));
    return g;
  },
  { noGlb: true, parts: ['prop/deck', 'prop/pillar'] },
);
addPlain(
  'prop',
  'platform',
  '高台＋坡道',
  '寬 30–54、高 12–21 m（程式模型）',
  () => {
    const pm = mat(0x7a7f88, { roughness: 0.8 });
    const w = 14,
      d = 14,
      h = 5.5,
      rl = h * 2.2;
    const g = new THREE.Group();
    g.add(box(w, h, d, clear(pm), 0, h / 2 - 0.5, 0));
    const ramp = box(rl, 0.4, 6, pm, w / 2 + rl / 2, h / 2 - 0.7, 0);
    ramp.rotation.z = -Math.atan2(h - 0.5, rl);
    g.add(ramp);
    return g;
  },
  COMPOSED,
);
addPlain(
  'prop',
  'mining_rig',
  '斗輪採掘機殘骸',
  '荒涼工業荒野的地標；現實尺寸長約 140、高約 44 m，斗輪臂朝 −Z，機身頂的欄杆與爬梯照人的尺寸；main 材質為機身顏色',
  () => buildMiningRig(0xc8a040),
);
addPlain(
  'prop',
  'pipeline',
  '輸送管線（一段）',
  '荒涼工業荒野；長 9 m、沿 Z，遊戲中排成約 300 m 的高架管線，管底離地 12 m 以上（機甲從底下通過）',
  () => buildPipeSegment(0xb89a5a),
  { origin: '管子中心' },
);
addPlain('prop', 'pipe_support', '管線支架', '高架管線下方，高度依地形' + PROP_SCALED, () =>
  buildPipeSupport(6, 0x5a4a3a),
);
addPlain(
  'prop',
  'derrick',
  '鑽井架',
  '荒涼工業荒野；現實高 30–45 m（地標），底寬依高度，作業平台的爬梯與欄杆照人的尺寸，可破壞；GLB 以高 36 m 製作' +
    PROP_SCALED,
  () => buildDerrick(36, 0x9a6a3a),
);
addPlain(
  'prop',
  'wreck_hull',
  '艦體殘骸',
  '沙丘地帶的地標；現實尺寸長約 84 m 的貨輪殘骸，艦首朝 −Z，遊戲中埋入地面 8.4 m',
  () => buildWreckHull(0x7d7466),
);
addPlain('prop', 'wreck_arch', '拱形殘骸', '沙丘地帶；跨距 54 m 的巨大構造殘骸，沿 X', () =>
  buildWreckArch(0x6f675c),
);
addPlain(
  'prop',
  'ore_hopper',
  '礦石料斗',
  '荒涼工業荒野的全身掩體；現實尺寸 12 × 14.9 × 12 m，爬梯照人的尺寸，可破壞；main 材質為機身顏色',
  () => buildOreHopper(0xb08a3e),
);
addPlain(
  'prop',
  'storage_tank',
  '鏽蝕儲槽',
  '荒涼工業荒野的全身掩體；半徑 5–12、高 10–18 m，可破壞' + PROP_SCALED,
  () => buildStorageTank(3, 6, 0x8a5a3a),
);
addPlain('prop', 'rock_spire', '岩柱', '荒涼工業荒野的岩石；半徑 4–9、高 15–35 m，可破壞' + PROP_SCALED, () =>
  buildRockSpire(2, 7, 0x4e3e33),
);
addPlain(
  'prop',
  'floodlight',
  '照明塔',
  '荒涼工業荒野；現實高 20–35 m，燈數依高度，可破壞；GLB 以高 25 m 製作' + PROP_SCALED,
  () => buildFloodlight(25, 0x4a4540),
);
addPlain('prop', 'scrap', '廢鐵板', '荒涼工業荒野與沙丘地帶的裝飾，0.8–2 m' + PROP_SCALED, () =>
  buildScrap(1.5, 0.8, 1.2, 0x5a4a3e),
);
addPlain(
  'prop',
  'mt_wreck',
  '步行機殘骸',
  '沙丘地帶的掩體；步行機也放大 3 倍，約 12.6 × 9.6 × 12.6 m，遊戲中埋入 1.8 m，可破壞',
  () => buildMtWreck(0x6a6f66),
);
addPlain('prop', 'sandstone', '風蝕砂岩', '沙丘地帶的岩石；半徑 6–10、高 15–25 m，可破壞' + PROP_SCALED, () =>
  buildSandstone(3, 7, 0x7a5a3c),
);
addPlain(
  'prop',
  'sand_fence',
  '防風牆',
  '沙丘地帶的低掩體；現實的防風牆高 3 m、長 20–40 m，沿 X，可破壞' + PROP_SCALED,
  () => buildSandFence(8, 0x9a8a72),
);
addPlain(
  'prop',
  'quonset',
  '半圓拱屋',
  '冰原的半身掩體；現實尺寸 12 × 6.8 × 18 m，長沿 Z，車輛大門旁另有人用門，可破壞；main 材質為外殼顏色',
  () => buildQuonset(0x8a949e),
);
addPlain('prop', 'ice_chunk', '冰塊', '冰原的岩石；冰塊半徑 2–5 m、冰丘 7–12 m，可破壞' + PROP_SCALED, () =>
  buildIceChunk(2.5),
);
addPlain('prop', 'beacon', '信號燈桿', '冰原；高 10–15 m，可破壞' + PROP_SCALED, () => buildBeacon(8));
addPlain(
  'prop',
  'radar_dish',
  '雷達天線',
  '冰原；現實尺寸高約 17 m（碟面直徑約 12 m），爬梯與門照人的尺寸，可破壞',
  () => buildRadarDish(0xd8dde2),
);
addPlain(
  'prop',
  'obs_dome',
  '舊時代觀測圓頂',
  '冰原的大型建築；現實尺寸基座半徑 18 m 的雷達罩，走道欄杆與入口照人的尺寸；承重柱全壞時往下塌',
  () => buildObsDome(0xc8d0d8),
);
addPlain('prop', 'ice_shard', '碎冰', '冰原的裝飾，0.6–1.6 m' + PROP_SCALED, () =>
  buildIceShard(1.2, 0.4, 1),
);
// 地圖物件的殘骸與重損（docs/destruction-design.md 第 7 期）：每一類一個 GLB 槽位（同一類的種類共用）
{
  const SRC = {
    container: 'prop/container',
    car: 'prop/car',
    bus: 'prop/bus',
    truck: 'prop/parked_truck',
    lamppost: 'prop/lamp_post',
    tank: 'prop/storage_tank',
    twall: 'prop/t_wall',
    pine: 'prop/pine',
  };
  for (const slot of Object.keys(WRECK_REF)) {
    addPlain(
      'prop',
      'wreck_' + slot,
      '殘骸：' + WRECK_NAME[slot],
      '完全損毀後留在原地的殘骸；GLB 水平縮放到物件的外框、高度等比例（最多是殘骸碰撞高度的 1.6 倍）',
      () => wreckPreview(slot),
    );
    const src = SRC[slot];
    add({
      id: 'prop/dmg_' + slot,
      cat: 'prop',
      name: '重損：' + WRECK_NAME[slot],
      note: '血量 25% 以下時換上的造型（預覽是完好的程式模型）；GLB 縮放到物件原本的外框',
      noPal: true,
      spec: 'prop',
      build: () => {
        const e = entries.find((x) => x.id === src);
        return e ? e.build() : wreckPreview(slot);
      },
    });
  }
}
// 主題版的地形特徵（荒野／沙丘／冰原的橋面板、支柱、掩體牆、高台、坡道、隧道口；尺寸與原點同程式模型）
// 主題模組（world/themes/*.js）登記的物件：theme.catalog＝[[key, 名稱, 備註, build, extra?]]
for (const T of Object.values(THEMES))
  for (const [key, name, note, build, extra] of T.catalog || [])
    addPlain('prop', key, name, note, build, extra);
// 主題變體的物件與主線的入口結構（world/variants.js）、地標（world/landmarks.js）
for (const [key, name, note, build] of VARIANT_CATALOG) addPlain('prop', key, name, note, build);
for (const th in LANDMARKS)
  for (const key in LANDMARKS[th]) {
    const L = LANDMARKS[th][key];
    addPlain(
      'prop',
      `lm_${th}_${key}`,
      `地標：${L.name}`,
      `${THEMES[th].name}；主線區段的大型地標（遊戲中以舊尺度的造型放大 ${WS} 倍）；承重柱全壞時倒塌`,
      () => {
        const o = new THREE.Group();
        const g = L.build();
        g.scale.multiplyScalar(WS);
        o.add(g);
        return o;
      },
    );
  }
const STYLE_LABEL = Object.fromEntries(
  Object.values(THEMES)
    .filter((T) => T.props)
    .map((T) => [T.props, T.name]),
);
for (const [style, label] of featureStyles().map((st) => [st, STYLE_LABEL[st] || st])) {
  addPlain(
    'prop',
    style + '_deck',
    `橋面板（${label}）`,
    '橋梁／高架橋／掩體頂；護欄沿 X' + PROP_SCALED,
    () => buildThemeDeck(style, 8, 20, 0.7, false),
    { origin: '橋面板頂面中心' },
  );
  addPlain('prop', style + '_pillar', `支柱（${label}）`, '橋梁、高架橋、掩體下方' + PROP_SCALED, () => {
    const g = buildThemePillar(style, 0.6, 6);
    g.position.y = 3;
    return g;
  });
  addPlain(
    'prop',
    style + '_wall',
    `掩體牆（${label}）`,
    '掩體的一面牆；長 7–12、高 4–6 m，沿 X' + PROP_SCALED,
    () => {
      const g = buildThemeWall(style, 10, 5, 0.8);
      g.position.y = 2.5;
      return g;
    },
  );
  addPlain('prop', style + '_platform', `高台（${label}）`, '寬 10–18、高 4–7 m' + PROP_SCALED, () =>
    buildThemePlatform(style, 14, 5.5, 14),
  );
  addPlain('prop', style + '_ramp', `坡道（${label}）`, '高台的坡道；長沿 X' + PROP_SCALED, () => {
    const g = buildThemeRamp(style, 12, 6);
    g.position.y = 0.2;
    return g;
  });
  addPlain('prop', style + '_tunnel', `隧道口（${label}）`, '公路／鐵路兩端；開口朝 −Z', () =>
    buildThemeTunnel(style),
  );
}
addPlain(
  'prop',
  'tunnel_portal',
  '隧道口',
  '公路／鐵路兩端；現實尺寸（開口 8 × 6.5 m），開口朝 −Z；main 材質為主題的岩石色',
  () => buildTunnelPortal(T.rock),
);
addPlain(
  'prop',
  'road',
  '穿越公路（一段）',
  '寬 10 m，遊戲中沿路線產生、貫穿整張地圖（程式模型）',
  () => buildCorridorSegment('road', 24),
  COMPOSED,
);
addPlain(
  'prop',
  'rail',
  '穿越鐵路（一段）',
  '寬 9 m，遊戲中沿路線產生、貫穿整張地圖（程式模型）',
  () => buildCorridorSegment('rail', 24),
  COMPOSED,
);

// ---------- 小物件：掉落物、彈體 ----------
const CENTER = '物件中心';
for (const [k, d] of Object.entries(PICKUP_DEFS))
  addPlain(
    'small',
    'pickup_' + k,
    '掉落物：' + d.name,
    '浮動旋轉、依種類的造型（約 1 m）；底下的光環是程式特效',
    () => buildPickupMesh(d.color, null, false, k),
    { origin: CENTER },
  );
addPlain(
  'small',
  'cache',
  '據點的補給箱',
  '寬 1.8 m；命名為 glow 的材質改成獎勵種類的顏色，光柱與光環是程式特效',
  () => buildCacheMesh(0xffd060, false),
);
// ---------- 地圖互動裝置（game/devices.js、docs/map-devices-design.md） ----------
for (const [k, d] of Object.entries(DEVICES))
  addPlain(
    'device',
    k,
    d.name,
    d.gun
      ? '固定砲台；原點在基座中心；名為 head 的節點是砲塔（繞 Y 轉、砲口朝 +Z），操作台在後方（−Z）；命名為 glow 的材質依狀態變色'
      : k === 'hwpick'
        ? '撿起的重武器（台座＋浮在上面的武器，武器的模型另外在 device/hw_*）'
        : d.trap
          ? '環境陷阱（' +
            (d.trig === 'shoot' ? '打弱點' : '控制台') +
            '）；原點＝效果範圍的中心（地面）；命名為 glow 的材質依狀態發光；' +
            '名為 wp（弱點）、load（吊掛物）、tower（會倒下的塔，繞原點轉）、hole（破洞）、grid（通電地板）的節點有動作'
          : '原點在底面中心（約 3.6～5 m 寬）；命名為 glow 的材質依狀態發光，' +
            '名為 core 的節點會轉動與上下浮動' +
            '；地面的互動範圍光環是程式特效',
    () => DEVICE_BUILDERS[k](d.color),
  );
for (const [k, h] of Object.entries(HEAVY_WEAPONS))
  addPlain('device', k, '重武器：' + h.name, '掛在玩家的右肩外側、沿 +Z 朝瞄準方向（約 2～3 m 長）', () =>
    buildHwMesh(k, h.color),
  );
const proj = (kind) => {
  const m = buildProjectileMesh(kind, 0xffd080, 95);
  if (kind === 'missile') m.rotation.x = -Math.PI / 2; // 彈頭朝 −Z
  return m;
};
const PROJ_NOTE = '；命名為 glow 的材質改成武器的彈色';
addPlain(
  'small',
  'proj_bullet',
  '子彈',
  '發光彈道（長度隨彈速 0.9–2.0 倍，GLB 以 0.9 倍製作）' + PROJ_NOTE,
  () => proj('bullet'),
  { measureFx: true, origin: '彈體中心' },
);
addPlain('small', 'proj_missile', '飛彈', '彈體（尾焰是程式特效）', () => proj('missile'), {
  origin: '彈體中心',
});
addPlain('small', 'proj_shell', '砲彈／榴彈', '發光彈體' + PROJ_NOTE, () => proj('shell'), {
  measureFx: true,
  origin: '彈體中心',
});

// Boss 的身體區域（data/boss-body.js 的 BODY 的種類）：檢視窗的「受損狀態」預覽用
{
  const byMech = {};
  for (const b of BOSS_DEFS) {
    const key = b.name.split(' ')[0];
    if (b.mech || !b.kind) byMech['mech/boss_' + key.toLowerCase()] = b.kind || key;
    if (b.modelKind === 'boss') byMech['vehicle/boss_' + b.vehKey] = b.kind;
  }
  for (const D of DUO_BOSS) byMech['mech/boss_' + D.name.toLowerCase()] = 'duo';
  for (const e of entries) {
    const m = /^temp\/(lion|tiger|turtle|bear|gorilla|scorpion|mantis|raptor)_/.exec(e.id);
    const k = m ? 'beast_' + m[1] : byMech[e.id];
    if (k) e.body = k;
  }
}

// ---------- 遊戲不再使用的模型（2026-12-09 使用者要求在模型庫標出來）----------
// 敵人換成照整台 GLB 重建的程式機甲（外殼）之後，原本的模型還留在模型庫，但遊戲裡不會出現。
// entry.retired＝說明（被什麼取代）；模型庫的格子與檢視窗顯示「遊戲不再使用」的標籤。
// 鍵＝槽位 id（底下的區塊 id/… 一起標）。換掉更多敵人、或把舊模型接回遊戲時同步改這張表
const RETIRED = {
  'vehicle/tank': '裝甲車的敵人換成六足砲車（mech/enemy_tank）；這個載具模型只剩過場動畫在用',
  'vehicle/foe_patrol_cart': '壩頂巡邏砲車換成六足砲車（mech/foe_patrol）',
  'vehicle/foe_water_cannon': '高壓水砲車換成六足砲車（mech/foe_watercannon）',
  'vehicle/foe_harpoon': '魚叉拖車換成六足砲車（mech/foe_harpoon）',
  'vehicle/foe_skater': '冰面滑行砲車換成四足砲車（mech/foe_skater）',
  'vehicle/foe_smoker': '煙幕投射車換成四足砲車（mech/foe_smoker）',
  'vehicle/foe_fueler': '燃料洩漏車換成四足砲車（mech/foe_fueler）',
  'vehicle/foe_cart': '炸藥礦車換成四足砲車（mech/foe_cart）',
  // 無人機換成四足的小型機（data/foe-drone.js）
  'vehicle/swarm': '導彈無人機換成四足小型機（mech/enemy_swarm）',
  'vehicle/minelayer': '布雷無人機換成四足小型機（mech/enemy_minelayer）',
  'vehicle/repair': '修理無人機換成四足小型機（mech/enemy_repair）',
  'vehicle/foe_jammer': '沙暴干擾機換成四足小型機（mech/foe_jammer）',
  'vehicle/foe_crystal_drone': '結晶寄生無人機換成四足小型機（mech/foe_crystal）',
  'vehicle/foe_eel_drone': '電鰻無人機換成四足小型機（mech/foe_eel）',
  'vehicle/foe_netter': '拋網無人機換成四足小型機（mech/foe_netter）',
  'vehicle/foe_boomer': '迴旋刃無人機換成四足小型機（mech/foe_boomer）',
  'vehicle/foe_rammer': '衝撞無人機換成四足小型機（mech/foe_rammer）',
  'vehicle/foe_spotter': '艦橋觀測無人機換成四足小型機（mech/foe_spotter）',
  'vehicle/foe_magmadrone': '熔岩潛行無人機換成四足小型機（mech/foe_magmadrone）',
  // 非機甲／載具類的敵人換成組合機體（data/foe-mix.js）
  'vehicle/foe_junk': '廢鐵合成體換成組合機體',
  'vehicle/foe_crane': '起重機砲台換成組合機體',
  'vehicle/foe_gate_turret': '閘門砲台換成組合機體',
  'vehicle/foe_gunboat': '潛航砲艇換成組合機體',
  'vehicle/foe_blob': '實驗體換成組合機體',
  'vehicle/foe_chimera': '融合實驗體換成組合機體',
  'vehicle/foe_laserpost': '保全雷射網換成組合機體',
  'vehicle/foe_crawler': '構造體爬行機換成組合機體',
  'vehicle/foe_underturret': '平台底部砲塔換成組合機體',
  'vehicle/foe_testrig': '推進器試車台換成組合機體',
  'vehicle/foe_flak': '艦載防空砲換成組合機體',
  'vehicle/foe_marker': '軌道標定衛星換成組合機體',
  'vehicle/foe_burrower': '沙中伏擊者換成組合機體',
  'vehicle/foe_driller': '鑽頭採礦機換成組合機體',
  'vehicle/foe_ridgesniper': '沙脊狙擊機換成組合機體',
  'vehicle/foe_twister': '旋風產生機換成組合機體',
  'vehicle/foe_blaster': '坍方爆破手換成組合機體',
  'vehicle/foe_lamp': '礦燈哨兵換成組合機體',
  'vehicle/foe_turbine': '渦輪吸入機換成組合機體',
  'vehicle/foe_mine_buoy': '漂流水雷浮標換成組合機體',
  'vehicle/foe_cryo': '冷凍噴霧機換成組合機體',
  'vehicle/foe_icemortar': '冰錐迫擊砲換成組合機體',
  'vehicle/foe_holoproj': '全像投影器換成組合機體',
  'vehicle/foe_parasite': '寄生纏附體換成組合機體',
  'vehicle/foe_anchor': '重力錨換成組合機體',
  'vehicle/foe_zipline': '滑索突擊兵換成組合機體',
  'vehicle/foe_missilerack': '誘導飛彈架換成組合機體',
  'vehicle/foe_mirror': '反射鏡衛星換成組合機體',
  'vehicle/foe_focus': '聚光鏡陣列換成組合機體',
  'vehicle/foe_slagger': '熔渣投擲機換成組合機體',
  'vehicle/foe_bellows': '熱風鼓風機換成組合機體',
  'vehicle/foe_popturret': '甲板升降砲塔換成組合機體',
  'vehicle/heli': '武裝直升機換成組合機體（mech/enemy_heli）；直升機 Boss 用的是另一個模型',
  'vehicle/dropship': '運輸機換成組合機體（mech/enemy_dropship）',
  // 步行機與作業機換成三足的機體（data/foe-trike.js）
  'vehicle/foe_forklift': '叉架步行機換成三足機（mech/foe_forklift）',
  'vehicle/foe_sprayer': '汙染噴射步行機換成三足機（mech/foe_sprayer）',
  'vehicle/foe_lurker': '雪中潛伏步行機換成三足機（mech/foe_lurker）',
  'vehicle/foe_spacemt': '舊式宇宙用步行機換成三足機（mech/foe_spacemt）',
  'vehicle/foe_riveter': '鉚釘槍步行機換成三足機（mech/foe_riveter）',
  'vehicle/foe_welder': '電焊步行機換成三足機（mech/foe_welder）',
  'vehicle/foe_vacuum': '真空作業機換成三足機（mech/foe_vacuum）',
};
for (const e of entries) {
  const k = Object.keys(RETIRED).find((id) => e.id === id || e.id.startsWith(id + '/'));
  if (k) e.retired = RETIRED[k];
}
// 已經接進遊戲的外殼（暫時分類裡的來源模型）：標出現在用在哪些敵人
const SHELL_USE = {
  heavy2: '重裝機甲 MAULER',
  trooper: '步兵機甲 HOPLITE',
  gunwalker: '所有種類的步行機',
  quadcannon: '步行砲台',
  quadcart: '冰面滑行砲車、煙幕投射車、燃料洩漏車、炸藥礦車',
  hexcart: '裝甲車、壩頂巡邏砲車、高壓水砲車、魚叉拖車',
  quaddrone: '偵察機、導彈／布雷／修理無人機與各地圖專屬的無人機（共 12 種）',
  trike: '各地圖專屬的步行機與作業機（共 9 種）；組合機體的下半身與方頭',
};
for (const e of entries) {
  const m = /^temp\/([a-z0-9]+)_/.exec(e.id);
  if (m && SHELL_USE[m[1]]) e.inUse = SHELL_USE[m[1]];
}

export const MODEL_CATALOG = entries;
