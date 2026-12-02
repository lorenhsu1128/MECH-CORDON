// Boss 的身體部位破壞（docs/boss-part-break-design.md，2026-11-21 使用者定案）：
// 和 Boss 改版的外掛部位（data/boss-kit.js 的 parts：可以鎖定的獨立實體）不同，身體區域不是實體、不用鎖定——
// 打在哪一塊（render/hit-parts.js 的外框）就把這一下的傷害記到那個區域，累積到門檻就壞：
// 能拆的節點拆掉（cut）、之後一直冒火花與煙、那一塊變成弱點、每個區域一個輕量的削弱（flag，各 Boss 的 AI 看 bodyFlag）。
// 不重建、換型態也不修。判定與效果在 entities/mech-body.js。
//
// BODY[種類]＝區域的清單（種類＝MechEntity.boss3Key()，和 BOSS_KIT 相同）：
//   id     旗標的名稱（bodyFlag(id)）
//   name   畫面上的名稱
//   區域的範圍三種寫法（可以並用，依序判斷）：
//   nodes  屬於這個區域的節點（名稱；節點底下的外框都算，子節點另外屬於別的區域時以最近的祖先為準）——機獸
//   parts  人形機甲的部位（render/hit-parts.js 的 HP：0 核心 1 頭 2 腰 3 右臂 4 左臂 5 右腳 6 左腳 7／8 肩上武器 9 背包）
//   frac   模型座標裡的範圍，寫成全部外框範圍的比例 { x: [a, b], y: [a, b], z: [a, b] }（沒寫的軸＝全部）：
//          x 0＝機體的右側（−x）、1＝左側；y 0＝底、1＝頂；z 0＝正面（−z）、1＝背面——程式模型的 Boss 不會動的機身
//   cut    打壞時拆掉的節點（nodes 的子集合或它們的子節點；沒有＝只有火花與煙）
//   at     冒火花與煙的節點（預設 nodes[0]）
//   weak   打壞之後這一塊的傷害倍率（預設 BODY_WEAK）
//   tip    打壞時畫面上寫的效果
//   fx     削弱（AI 端以 bodyMeleeK／bodyOff／bodyK／bodyOf 讀）：
//          melee { 招式: 傷害倍率 }、off [停用的招式]、spd 移動速度倍率、reach { 招式: 出手距離倍率 }、gunN { 武器 id: 發數 }（機獸的 AI 讀）；
//          dmg 火力倍率（打壞時乘進 dmgMul）、tempo 節奏倍率（bossTempo：AI、武器冷卻、預警都變慢）、
//          spread 武器擴散倍率（MechEntity.fire）、lead 預判準度倍率（leadK）——所有 Boss 通用；
//          各 Boss 自己的 AI 讀的（2026-11-29）：k { 名稱: 倍率 }（bodyOf('k', 名稱, 1)：轉向、充能、冷卻、範圍…）、
//          prep { 名稱: 多幾秒 }（bodyOf('prep', 名稱, 0)）——名稱寫在各區域的註解，AI 端以同一個名稱讀
export const BODY_WEAK = 1.25;
// 耐久＝本體最大 AP 的比例（刁鑽度 1～4／5～8；沒有刁鑽度時用前者）
export const BODY_HP = [0.09, 0.11];
export const BODY_STUN = 1.2; // 打壞的那一刻的硬直（秒）
export const BODY_SMOKE_DT = 0.35; // 壞掉的區域每隔幾秒冒一次火花與煙

// 人形的 Boss 共用的四個區域（腿的名稱依腳部類型；戰車腳、懸浮腳是單一區塊、歸在腰，所以腰也算腿部）
function human(legs) {
  return [
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '頭部是大弱點' },
    { id: 'armR', name: '右臂', parts: [3], tip: '火力下降', fx: { dmg: 0.93 } },
    { id: 'armL', name: '左臂', parts: [4], tip: '火力下降', fx: { dmg: 0.93 } },
    { id: 'legs', name: legs, parts: [2, 5, 6], tip: '動作變慢', fx: { tempo: 0.93 } },
  ];
}

export const BODY = {
  // 獅型（樣本）：鬃甲的外環、前爪、後腿、尾巴
  beast_lion: [
    {
      id: 'mane',
      name: '鬃甲',
      nodes: ['mane_a', 'mane_b'],
      cut: ['mane_b'],
      at: 'mane_a',
      tip: '鬃甲的雷射減少',
      fx: { gunN: { mane: 3 } }, // 雷射扇形 5 道 → 3 道
    },
    {
      id: 'claw',
      name: '前爪',
      nodes: ['fl_meta', 'fl_paw', 'fr_meta', 'fr_paw'],
      at: 'fl_paw',
      at2: 'fr_paw',
      tip: '爪擊變弱',
      fx: { melee: { clawL: 0.75, clawR: 0.75 } },
    },
    {
      id: 'hind',
      name: '後腿',
      nodes: ['bl_thigh', 'bl_shin', 'bl_meta', 'bl_paw', 'br_thigh', 'br_shin', 'br_meta', 'br_paw'],
      at: 'bl_shin',
      at2: 'br_shin',
      tip: '撲擊與衝刺變慢',
      fx: { spd: 0.8, reach: { pounce: 0.8 } },
    },
    {
      id: 'tail',
      name: '尾巴',
      nodes: ['tail3', 'tail4', 'tail5', 'tail_tip'],
      cut: ['tail4'],
      at: 'tail3',
      tip: '掃尾停用',
      fx: { off: ['tail'] },
    },
  ],
  // 劍齒虎：頭（劍齒）、前肢、後腿、尾巴
  beast_tiger: [
    { id: 'fang', name: '劍齒', nodes: ['head'], at: 'head', tip: '咬擊變弱', fx: { melee: { tFang: 0.7 } } },
    {
      id: 'fore',
      name: '前肢',
      nodes: ['fl_fore', 'fl_meta', 'fl_paw', 'fr_fore', 'fr_meta', 'fr_paw'],
      at: 'fl_paw',
      at2: 'fr_paw',
      tip: '爪擊變弱',
      fx: { melee: { tDodgeClawL: 0.75, tDodgeClawR: 0.75 } },
    },
    {
      id: 'hind',
      name: '後腿',
      nodes: ['bl_thigh', 'bl_shin', 'bl_meta', 'bl_paw', 'br_thigh', 'br_shin', 'br_meta', 'br_paw'],
      at: 'bl_shin',
      at2: 'br_shin',
      tip: '突進與衝刺變慢',
      fx: { spd: 0.8, reach: { tLunge: 0.8 } },
    },
    {
      id: 'tail',
      name: '尾巴',
      nodes: ['tail3', 'tail4', 'tail5', 'tail_tip'],
      cut: ['tail4'],
      at: 'tail3',
      tip: '迴旋變弱',
      fx: { melee: { tSpinL: 0.7, tSpinR: 0.7 } },
    },
  ],
  // 熊：頭甲（大弱點）、前掌、後腿
  beast_bear: [
    { id: 'head', name: '頭甲', nodes: ['head'], at: 'head', weak: 1.4, tip: '頭部是大弱點' },
    {
      id: 'paw',
      name: '前掌',
      nodes: ['fl_meta', 'fl_paw', 'fr_meta', 'fr_paw'],
      at: 'fl_paw',
      at2: 'fr_paw',
      tip: '拍擊變弱',
      fx: { melee: { bSlam3: 0.75, bGround: 0.75 } },
    },
    {
      id: 'hind',
      name: '後腿',
      nodes: ['bl_thigh', 'bl_shin', 'bl_meta', 'bl_paw', 'br_thigh', 'br_shin', 'br_meta', 'br_paw'],
      at: 'bl_shin',
      at2: 'br_shin',
      tip: '衝撞與移動變慢',
      fx: { spd: 0.8, reach: { bCharge: 0.8 } },
    },
  ],
  // 鱷龜：頭頸（顎）、前肢、後肢、尾巴
  beast_turtle: [
    {
      id: 'jaw',
      name: '頭頸',
      nodes: ['neck', 'neck2', 'head'],
      at: 'head',
      tip: '咬合變弱',
      fx: { melee: { uSnap: 0.7 } },
    },
    {
      id: 'fore',
      name: '前肢',
      nodes: ['fl_fore', 'fl_meta', 'fl_paw', 'fr_fore', 'fr_meta', 'fr_paw'],
      at: 'fl_paw',
      at2: 'fr_paw',
      tip: '踩踏變弱',
      fx: { melee: { uStomp: 0.75 } },
    },
    {
      id: 'hind',
      name: '後肢',
      nodes: ['bl_thigh', 'bl_shin', 'bl_meta', 'bl_paw', 'br_thigh', 'br_shin', 'br_meta', 'br_paw'],
      at: 'bl_shin',
      at2: 'br_shin',
      tip: '移動變慢',
      fx: { spd: 0.8 },
    },
    {
      id: 'tail',
      name: '尾巴',
      nodes: ['tail3', 'tail4', 'tail5', 'tail_tip'],
      cut: ['tail4'],
      at: 'tail3',
      tip: '尾掃停用',
      fx: { off: ['uTail'] },
    },
  ],
  // 猩猩：左拳、右拳、下顎（頭是大弱點）、後腿
  beast_gorilla: [
    {
      id: 'fistL',
      name: '左拳',
      nodes: ['fl_meta', 'fl_paw'],
      at: 'fl_paw',
      tip: '左手的橫掃與捶地變弱',
      fx: { melee: { gSweepL: 0.7, gSlam: 0.85 } },
    },
    {
      id: 'fistR',
      name: '右拳',
      nodes: ['fr_meta', 'fr_paw'],
      at: 'fr_paw',
      tip: '右手的橫掃與捶地變弱',
      fx: { melee: { gSweepR: 0.7, gSlam: 0.85 } },
    },
    {
      id: 'head',
      name: '頭部',
      nodes: ['head', 'jaw'],
      cut: ['jaw'],
      at: 'head',
      weak: 1.4,
      tip: '頭部是大弱點',
    },
    {
      id: 'hind',
      name: '後腿',
      nodes: ['bl_thigh', 'bl_shin', 'bl_meta', 'bl_paw', 'br_thigh', 'br_shin', 'br_meta', 'br_paw'],
      at: 'bl_shin',
      at2: 'br_shin',
      tip: '跳躍砸地與移動變慢',
      fx: { spd: 0.8, reach: { gLeap: 0.8 } },
    },
  ],
  // 蠍：左螯、右螯、尾針、步足
  beast_scorpion: [
    {
      id: 'chelL',
      name: '左螯',
      nodes: ['cl_hand', 'cl_finger'],
      cut: ['cl_finger'],
      at: 'cl_hand',
      tip: '左螯的夾擊變弱',
      fx: { melee: { sPinchL: 0.7, sGrab: 0.85 } },
    },
    {
      id: 'chelR',
      name: '右螯',
      nodes: ['cr_hand', 'cr_finger'],
      cut: ['cr_finger'],
      at: 'cr_hand',
      tip: '右螯的夾擊變弱',
      fx: { melee: { sPinchR: 0.7, sGrab: 0.85 } },
    },
    {
      id: 'sting',
      name: '尾針',
      nodes: ['tail4', 'tail5', 'sting'],
      cut: ['sting'],
      at: 'tail5',
      tip: '尾刺停用',
      fx: { off: ['sSting'] },
    },
    {
      id: 'legs',
      name: '步足',
      nodes: [
        'l1_a',
        'l1_b',
        'l1_c',
        'l2_a',
        'l2_b',
        'l2_c',
        'l3_a',
        'l3_b',
        'l3_c',
        'l4_a',
        'l4_b',
        'l4_c',
        'r1_a',
        'r1_b',
        'r1_c',
        'r2_a',
        'r2_b',
        'r2_c',
        'r3_a',
        'r3_b',
        'r3_c',
        'r4_a',
        'r4_b',
        'r4_c',
      ],
      at: 'l2_b',
      at2: 'r2_b',
      tip: '移動變慢',
      fx: { spd: 0.8 },
    },
  ],
  // 螳螂：左鐮、右鐮、翅、腹部（大弱點）
  beast_mantis: [
    {
      id: 'scyL',
      name: '左鐮',
      nodes: ['sl_femur', 'sl_blade'],
      at: 'sl_blade',
      tip: '左鐮的斬擊變弱、變短',
      fx: { melee: { mSlashL: 0.8, mCross: 0.9 }, reach: { mSlashL: 0.7 } },
    },
    {
      id: 'scyR',
      name: '右鐮',
      nodes: ['sr_femur', 'sr_blade'],
      at: 'sr_blade',
      tip: '右鐮的斬擊變弱、變短',
      fx: { melee: { mSlashR: 0.8, mCross: 0.9 }, reach: { mSlashR: 0.7 } },
    },
    {
      id: 'wing',
      name: '翅',
      nodes: ['wing_l', 'wing_r', 'fan_l', 'fan_r'],
      cut: ['wing_l', 'wing_r'],
      at: 'fan_l',
      at2: 'fan_r',
      tip: '滑翔突進變短',
      fx: { reach: { mDive: 0.7 } },
    },
    { id: 'abdomen', name: '腹部', nodes: ['abdomen'], at: 'abdomen', weak: 1.4, tip: '腹部是大弱點' },
  ],
  // 猛禽：左翼、右翼、尾舵、腳爪
  beast_raptor: [
    {
      id: 'wingL',
      name: '左翼',
      nodes: ['wl_fore', 'wl_hand'],
      cut: ['wl_hand'],
      at: 'wl_fore',
      tip: '左翼的斬擊變弱、飛得慢一點',
      fx: { melee: { rWingSlashL: 0.7 }, spd: 0.9 },
    },
    {
      id: 'wingR',
      name: '右翼',
      nodes: ['wr_fore', 'wr_hand'],
      cut: ['wr_hand'],
      at: 'wr_fore',
      tip: '右翼的斬擊變弱、飛得慢一點',
      fx: { melee: { rWingSlashR: 0.7 }, spd: 0.9 },
    },
    { id: 'tail', name: '尾舵', nodes: ['tail'], at: 'tail', tip: '飛得慢一點', fx: { spd: 0.9 } },
    {
      id: 'talon',
      name: '腳爪',
      nodes: ['l_tarsus', 'l_foot', 'l_toes', 'r_tarsus', 'r_foot', 'r_toes'],
      cut: ['l_toes', 'r_toes'],
      at: 'l_foot',
      at2: 'r_foot',
      tip: '踢擊與俯衝變弱',
      fx: { melee: { rKick: 0.7, rDive: 0.8 } },
    },
  ],
  // ---------- 人形的 Boss（機甲模型）：頭部、左右臂、腿部 ----------
  // MONOLITH：頭部（正面裝甲）→ 正面變成弱點、手臂 → 擴散、履帶與腰（砲塔環）→ 轉向變慢
  MONOLITH: [
    // k.front：正面（±60°）來的攻擊倍率（mech-boss.js 的 bossDefense）
    { id: 'head', name: '頭部', parts: [1], tip: '正面變成弱點', fx: { k: { front: 1.25 } } },
    { id: 'armR', name: '右臂', parts: [3], tip: '射擊的擴散變大', fx: { spread: 1.3 } },
    { id: 'armL', name: '左臂', parts: [4], tip: '射擊的擴散變大', fx: { spread: 1.3 } },
    // k.turn：轉向速度（mech-boss.js 的 bodyBossTick → yawRate）
    { id: 'legs', name: '履帶', parts: [2, 5, 6], tip: '轉向變慢', fx: { k: { turn: 0.7 } } },
  ],
  // TETRARCH：頭部（機身前緣）→ 正面變成弱點、手臂 → 擴散、腳部（後腳）→ 橫移變慢、前腳全毀時跪下更久
  TETRARCH: [
    { id: 'head', name: '頭部', parts: [1], tip: '正面變成弱點', fx: { k: { front: 1.25 } } },
    { id: 'armR', name: '右臂', parts: [3], tip: '射擊的擴散變大', fx: { spread: 1.15 } },
    { id: 'armL', name: '左臂', parts: [4], tip: '射擊的擴散變大', fx: { spread: 1.15 } },
    // k.move：移動速度（speedMul）、k.kneel：跪下的時間倍率（都在 mech-boss.js 的 bodyBossTick）
    {
      id: 'legs',
      name: '腳部',
      parts: [2, 5, 6],
      tip: '移動變慢、跪下更久',
      fx: { k: { move: 0.8, kneel: 2 } },
    },
  ],
  // ARCHON：頭部（胸部裝甲）→ 正面變成弱點、手臂（肩甲）→ 斥力裝甲的時間變短、腿部 → 突進變短
  ARCHON: [
    { id: 'head', name: '頭部', parts: [1], tip: '正面變成弱點', fx: { k: { front: 1.25 } } },
    // k.pa：斥力裝甲的持續時間（mech-boss.js 的 bodyBossTick 縮短 bt.pa.t；兩邊都壞＝−30%）
    { id: 'armR', name: '右臂', parts: [3], tip: '斥力裝甲的時間變短', fx: { k: { pa: 0.84 } } },
    { id: 'armL', name: '左臂', parts: [4], tip: '斥力裝甲的時間變短', fx: { k: { pa: 0.84 } } },
    // k.dash：突進（bossAI 的 pattern 3）的時間＝距離（mech-boss.js 的 bodyBossTick 縮短 rushT）
    { id: 'legs', name: '腿部', parts: [2, 5, 6], tip: '突進的距離變短', fx: { k: { dash: 0.8 } } },
  ],
  // 複製 AC（AI 是一般 AC；打壞任一區域時 mech-boss2.js 的 boss2BodyBreak 把適應裝甲累積的抗性清掉一半）
  mirror: [
    // lead：通用（MechEntity.leadK）
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '預判變差、抗性減半', fx: { lead: 0.8 } },
    // spread：通用（MechEntity.fire，整台的：兩臂各 ×1.3）
    { id: 'armR', name: '右臂', parts: [3], tip: '武器擴散變大、抗性減半', fx: { spread: 1.3 } },
    { id: 'armL', name: '左臂', parts: [4], tip: '武器擴散變大、抗性減半', fx: { spread: 1.3 } },
    // k.qb：mech-boss2.js 的 bodyQbTick（QB 的時間＝距離）
    { id: 'legs', name: '腿部', parts: [2, 5, 6], tip: 'QB 變短、抗性減半', fx: { k: { qb: 0.8 } } },
  ],
  // AEGIS：頭部（艦橋）→ 呼叫運輸機變慢、左右臂（左右舷）→ 那一側肩上的副砲停火、腿部 → 動作變慢
  flagship: [
    // k.drop：呼叫運輸機的間隔（mech-boss.js 的 flagshipAI）
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '運輸機來得慢', fx: { k: { drop: 1.4 } } },
    // 右臂＝右肩的副砲 rback、左臂＝左肩的副砲 lback 一半的時間停火（flagshipAI 看 bodyFlag 設 bodyOff；
    // 原本整個停火，2026-12-02 校正量到一邊就少 3 成的威脅，太強）
    { id: 'armR', name: '右臂', parts: [3], tip: '右肩的副砲時打時停' },
    { id: 'armL', name: '左臂', parts: [4], tip: '左肩的副砲時打時停' },
    { id: 'legs', name: '腿部', parts: [2, 5, 6], tip: '動作變慢', fx: { tempo: 0.93 } },
  ],
  // 浮游砲指揮機（背部收納翼沒有獨立的區塊：回收充能的削弱放在頭部＝指揮感測器）
  funnel: [
    // prep.recall：mech-boss2.js 的 funnelAI（回收充能＝破綻的時間）
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '回收充能變久', fx: { prep: { recall: 1.5 } } },
    { id: 'armR', name: '右臂', parts: [3], tip: '武器擴散變大', fx: { spread: 1.3 } },
    { id: 'armL', name: '左臂', parts: [4], tip: '武器擴散變大', fx: { spread: 1.3 } },
    // k.qb：mech-boss2.js 的 bodyQbTick
    { id: 'legs', name: '腿部', parts: [2, 5, 6], tip: 'QB 變短', fx: { k: { qb: 0.8 } } },
  ],
  // 雙機小隊（AI 在 mech-entity.js 的一般 AC，只用通用的削弱）
  duo: [
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '感測器外露：預判變差', fx: { lead: 0.8 } },
    { id: 'armR', name: '右臂', parts: [3], tip: '武器擴散變大', fx: { spread: 1.3 } }, // 通用的擴散是整台的：兩臂各 ×1.3
    { id: 'armL', name: '左臂', parts: [4], tip: '武器擴散變大', fx: { spread: 1.3 } },
    { id: 'legs', name: '腿部', parts: [2, 5, 6], tip: '動作變慢', fx: { tempo: 0.9 } },
  ],
  // 光學迷彩電戰機（左右肩甲＝左右臂；迷彩中原本就不減傷，改成被打中後現形得更久）
  phantom: [
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '頭部是大弱點' },
    // prep.hitRev：mech-boss2.js 的 boss2Defense（被打中後現形的秒數）
    { id: 'armR', name: '右肩甲', parts: [3], tip: '被打中現形更久', fx: { prep: { hitRev: 0.6 } } },
    { id: 'armL', name: '左肩甲', parts: [4], tip: '被打中現形更久', fx: { prep: { hitRev: 0.6 } } },
    // k.qb：mech-boss2.js 的 bodyQbTick（後撤＝QB）
    { id: 'legs', name: '腿部推進器', parts: [2, 5, 6], tip: '後撤變短', fx: { k: { qb: 0.7 } } },
  ],
  // 三機合體（合體接合部＝左右臂的肩部鎖扣；本體胸甲＝腰，歸在腿部）
  trinity: [
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: '頭部是大弱點' },
    // k.merge：mech-boss2.js 的 trinityAI（合體回復的 AP：兩邊都壞 25% → 15%）
    { id: 'armR', name: '右接合部', parts: [3], tip: '合體回復變少', fx: { k: { merge: 0.775 } } },
    { id: 'armL', name: '左接合部', parts: [4], tip: '合體回復變少', fx: { k: { merge: 0.775 } } },
    // k.frontM：mech-boss2.js 的 boss2Defense（合體狀態從正面打的倍率）
    {
      id: 'legs',
      name: '胸甲與腿部',
      parts: [2, 5, 6],
      tip: '合體時正面變脆弱',
      fx: { k: { frontM: 1.25 } },
    },
  ],
  // NULLIFIER：頭部（感測器罩）→ EMP 的預警變長、手臂 → 擴散、腿部（腿甲）→ 追擊的突進變少
  hunter: [
    // prep.emp：EMP 充能（預警圈）多幾秒（mech-boss.js 的 hunterAI）
    { id: 'head', name: '頭部', parts: [1], weak: 1.4, tip: 'EMP 的預警變長', fx: { prep: { emp: 0.4 } } },
    // 爪子的近戰是主要的傷害，擴散沒有作用（2026-12-02 校正）：改成火力
    { id: 'armR', name: '右臂', parts: [3], tip: '攻擊力下降', fx: { dmg: 0.93 } },
    { id: 'armL', name: '左臂', parts: [4], tip: '攻擊力下降', fx: { dmg: 0.93 } },
    // k.dash：追擊的突擊推進的頻率（＝總距離，mech-boss.js 的 hunterAI）
    { id: 'legs', name: '腿部', parts: [2, 5, 6], tip: '追擊的突進變短', fx: { k: { dash: 0.8 } } },
  ],
  // 主權者：王冠裝甲（頭）、左右披甲（手臂與肩）、下身裙甲
  sovereign: [
    { id: 'head', name: '王冠裝甲', parts: [1], weak: 1.4, tip: '頭部是大弱點' },
    // prep.blades：mech-boss4.js 的 sovereignAI（浮游刃之後的冷卻多幾秒）
    { id: 'armR', name: '右披甲', parts: [3], tip: '浮游刃回收變慢', fx: { prep: { blades: 0.8 } } },
    { id: 'armL', name: '左披甲', parts: [4], tip: '浮游刃回收變慢', fx: { prep: { blades: 0.8 } } },
    // k.strafe：sovereignAI 的橫移
    { id: 'legs', name: '下身裙甲', parts: [2, 5, 6], tip: '橫移變慢', fx: { k: { strafe: 0.85 } } },
  ],
  // ---------- 程式模型的 Boss：機身上的範圍 ----------
  interceptor: [
    // k.aim：mech-boss2.js 的 interceptorAI（掃射的瞄準散布）；spread 通用
    {
      id: 'nose',
      name: '機鼻',
      frac: { z: [0, 0.25] },
      tip: '掃射變不準',
      fx: { k: { aim: 1.6 }, spread: 1.15 },
    },
    // prep.turn：interceptorAI 的掉頭（破綻）多幾秒
    { id: 'tail', name: '尾噴口', frac: { z: [0.75, 1] }, tip: '掉頭變慢', fx: { prep: { turn: 0.8 } } },
  ],
  railgun: [
    // prep.rail：mech-boss2.js 的 railgunAI（貫穿砲擊的充能多幾秒）
    {
      id: 'barrel',
      name: '砲管護套',
      frac: { z: [0, 0.4], y: [0.4, 1] },
      tip: '充能變慢',
      fx: { prep: { rail: 0.6 } },
    },
    // k.turn：railgunAI 的瞄準點跟上目標的速度（＝轉向）
    { id: 'base', name: '基座', frac: { y: [0, 0.3] }, tip: '轉向變慢', fx: { k: { turn: 0.75 } } },
  ],
  worm: [
    // prep.stay：鑽出後停在空中的時間多幾秒（mech-boss.js 的 wormAI 的 rise → up）
    {
      id: 'front',
      name: '前段體節',
      frac: { z: [0, 0.33] },
      tip: '鑽出後停留更久',
      fx: { prep: { stay: 0.8 } },
    },
    {
      id: 'rear',
      name: '後段體節',
      frac: { z: [0.33, 0.67] },
      tip: '鑽出後停留更久',
      fx: { prep: { stay: 0.8 } },
    },
    // k.burrow：地下移動的速度（wormAI 的 burrow）
    { id: 'tail', name: '尾節', frac: { z: [0.67, 1] }, tip: '潛地移動變慢', fx: { k: { burrow: 0.85 } } },
  ],
  // HELIOS（AI 在 mech-entity.js 的 heliBossAI，只用通用的削弱）
  heli: [
    { id: 'cockpit', name: '座艙', frac: { z: [0, 0.25] }, tip: '玻璃碎裂：預判變差', fx: { lead: 0.75 } },
    { id: 'boom', name: '尾桁', frac: { z: [0.6, 1] }, tip: '機身不穩：機槍擴散變大', fx: { spread: 1.3 } },
  ],
  furnace: [
    // k.heat：mech-boss2.js 的 furnaceAI（對空熱浪的範圍）
    { id: 'top', name: '爐頂', frac: { y: [0.7, 1] }, tip: '熱浪範圍變小', fx: { k: { heat: 0.7 } } },
    // k.move：furnaceAI 的移動（兩邊都壞 −15%）
    {
      id: 'skirtL',
      name: '左履帶裙',
      frac: { x: [0.7, 1], y: [0, 0.4] },
      tip: '移動變慢',
      fx: { k: { move: 0.92 } },
    },
    {
      id: 'skirtR',
      name: '右履帶裙',
      frac: { x: [0, 0.3], y: [0, 0.4] },
      tip: '移動變慢',
      fx: { k: { move: 0.92 } },
    },
  ],
  artillery: [
    // k.scatter：砲擊彈幕與迫擊砲雨的落點散布（mech-boss.js 的 artilleryAI、mech-boss3.js 的 b3Rain）
    {
      id: 'tower',
      name: '指揮塔',
      frac: { y: [0.6, 1] },
      tip: '砲擊的落點更分散',
      fx: { k: { scatter: 1.3 } },
    },
    // k.reload：四座砲台（部位 cannon）的裝填間隔（mech-boss.js 的 partAI 讀本體的）
    {
      id: 'ammo',
      name: '彈藥庫',
      frac: { z: [0.6, 1], y: [0, 0.6] },
      tip: '砲台的裝填變慢',
      fx: { k: { reload: 1.25 } },
    },
  ],
  rampart: [
    // k.steer：mech-boss2.js 的 rampartAim（衝撞方向只轉到目標的一部分）；兩邊都壞時 rampartAI 撞牆硬直多 1 秒（bodyFlag）
    {
      id: 'skirtL',
      name: '左履帶護甲',
      frac: { x: [0.75, 1] },
      tip: '衝撞的轉向變差',
      fx: { k: { steer: 0.85 } },
    },
    {
      id: 'skirtR',
      name: '右履帶護甲',
      frac: { x: [0, 0.25] },
      tip: '衝撞的轉向變差',
      fx: { k: { steer: 0.85 } },
    },
    // k.back：mech-boss2.js 的 boss2Defense（背後的倍率再乘上去）
    {
      id: 'engine',
      name: '背部引擎蓋',
      frac: { z: [0.7, 1], x: [0.25, 0.75] },
      weak: 1.4,
      tip: '背後更脆弱',
      fx: { k: { back: 1.2 } },
    },
  ],
  spider: [
    // spread：通用的武器擴散（MechEntity.fire）——正面的機砲打得散
    {
      id: 'front',
      name: '前裝甲',
      frac: { z: [0, 0.3], y: [0.3, 0.8] },
      tip: '機砲的擴散變大',
      fx: { spread: 1.3 },
    },
    {
      id: 'belly',
      name: '腹部裝甲',
      frac: { x: [0.3, 0.7], y: [0.25, 0.55], z: [0.3, 0.7] },
      weak: 1.4,
      tip: '腹部是大弱點',
    },
  ],
  orbital: [
    // k.track：mech-boss2.js 的 orbitalAI（追蹤光柱的轉彎上限）
    {
      id: 'mid',
      name: '塔身中段',
      frac: { y: [0.35, 0.65] },
      tip: '光柱轉彎變慢',
      fx: { k: { track: 0.8 } },
    },
    // prep.cool：orbitalAI 的導引鏡冷卻（破綻）多幾秒
    { id: 'base', name: '基座冷卻器', frac: { y: [0, 0.2] }, tip: '冷卻變久', fx: { prep: { cool: 1.5 } } },
  ],
  train: [
    // k.ram：mech-boss2.js 的 trainAI（衝撞與撞擊的傷害）
    {
      id: 'plow',
      name: '排障器',
      frac: { z: [0, 0.18], y: [0, 0.5] },
      tip: '衝撞變弱',
      fx: { k: { ram: 0.75 } },
    },
    // prep.hot：trainAI 的鍋爐過熱（破綻）多幾秒
    {
      id: 'boiler',
      name: '鍋爐外殼',
      frac: { z: [0.2, 0.7], y: [0.4, 1] },
      tip: '過熱變久',
      fx: { prep: { hot: 1.5 } },
    },
  ],
  fortress: [
    { id: 'belly', name: '機腹裝甲', frac: { x: [0.3, 0.7], y: [0, 0.35] }, weak: 1.4, tip: '機腹是大弱點' },
    // k.turn：轉向與繞圈的速度（mech-boss.js 的 fortressAI；空域不套用）
    { id: 'tail', name: '尾翼', frac: { z: [0.8, 1] }, tip: '轉向變慢', fx: { k: { turn: 0.7 } } },
  ],
  ibis: [
    // k.dash：mech-boss2.js 的 ibisAI（直線突刺的速度）
    { id: 'pack', name: '背部推進器', frac: { z: [0.6, 1] }, tip: '突刺變慢', fx: { k: { dash: 0.85 } } },
    // prep.fan：ibisAI 的雷射扇形（預警變長＝掃描變慢）
    {
      id: 'head',
      name: '頭部',
      frac: { z: [0, 0.3], y: [0.6, 1] },
      tip: '雷射扇形變慢',
      fx: { prep: { fan: 0.4 } },
    },
  ],
  // 鍛造巨人：鎚頭、持鎚臂（rig.extra 的 hammer／arm、fore 跟著舉鎚的動作）
  anvil: [
    // k.slamR：mech-boss4.js 的 anvilHit_（砸下與連續鎚擊的衝擊波半徑）
    {
      id: 'hammer',
      name: '鎚頭',
      nodes: ['hammer'],
      tip: '衝擊波的範圍變小',
      fx: { k: { slamR: 0.7 } },
    },
    // prep.lift：anvilAI 的 slam／march（舉鎚的預備多幾秒）
    {
      id: 'arm',
      name: '持鎚臂',
      nodes: ['arm', 'fore'],
      at: 'fore',
      tip: '舉鎚變慢',
      fx: { prep: { lift: 0.5 } },
    },
  ],
  // 熔岩潛龍：尾巴、左右前肢（身體前段）；身體節會沿軌跡排列，範圍照第一次被打中時的位置分
  salamander: [
    // off tail：salaAI 的甩尾（bodyOff('tail')）
    { id: 'tail', name: '尾巴', frac: { z: [0.7, 1] }, tip: '掃尾停用', fx: { off: ['tail'] } },
    // k.burrow：salaAI 潛在地下時的移動
    {
      id: 'fore',
      name: '左右前肢',
      frac: { z: [0.18, 0.45] },
      tip: '潛行變慢',
      fx: { k: { burrow: 0.8 } },
    },
  ],
  // 起重要塞：橫樑、操作室（吊車）
  gantry: [
    // k.crane：mech-boss4.js 的 gantryAI（橫樑與吊車追目標的速度）
    { id: 'beam', name: '橫樑', nodes: ['beam'], tip: '吊臂移動變慢', fx: { k: { crane: 0.75 } } },
    // k.dropAim：gantryAI 的追蹤目標加上誤差（1－倍率越大誤差越大）
    {
      id: 'cab',
      name: '操作室',
      nodes: ['trolley'],
      tip: '落貨變得不準',
      fx: { k: { dropAim: 0.7 } },
    },
  ],
  // 主砲塔：主砲防盾（砲塔正面）、砲座環
  deckgun: [
    {
      id: 'shield',
      name: '主砲防盾',
      nodes: ['guns'],
      frac: { z: [0, 0.35], y: [0.3, 1] },
      weak: 1.4,
      tip: '正面變成弱點',
    },
    // k.turn：mech-boss4.js 的 deckgunAI（砲塔的轉向速度）
    { id: 'ring', name: '砲座環', frac: { y: [0, 0.3] }, tip: '轉向變慢', fx: { k: { turn: 0.7 } } },
  ],
  // 機關心臟：外殼上段、下段；兩段都壞時 reactorAI 讓能量環的間隔變長（bodyFlag）
  reactor: [
    { id: 'upper', name: '外殼上段', frac: { y: [0.55, 1] }, tip: '上段變成弱點' },
    { id: 'lower', name: '外殼下段', frac: { y: [0, 0.45] }, tip: '下段變成弱點' },
  ],
};
