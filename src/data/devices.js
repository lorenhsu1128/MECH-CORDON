// 地圖互動裝置的定義（docs/map-devices-design.md）。距離一律是機甲尺度（MS）的倍數，在使用的地方乘。
// hold：按住互動鍵幾秒完成（0＝持續型，按住期間一直作用）；r：互動距離（× MS）；once：完成後不能再用。
export const DEVICES = {
  recharge: {
    name: '回復站',
    color: 0x7ee081,
    r: 6,
    hold: 0,
    verb: '回復',
    tip: '回復站：站在上面按住互動鍵回復 AP 與 EN，總量有上限。回復時的聲音會把敵人引過來。',
    hpRate: 0.16, // 每秒回復最大 AP 的比例（2026-11-15 加快一倍）
    enRate: 0.4,
    cap: 0.9, // 整場的回復總量（最大 AP 的比例；多人每多一人 +capMp；2026-11-15 加倍）
    capMp: 0.4,
    noise: 45,
  },
};
// ---------- C 環境陷阱（game/devices-traps.js） ----------
// trig：shoot＝打壞弱點（hp、弱點的位置 wp＝舊尺度、轉 yaw）／use＝控制台按住互動（use＝控制台的位置、cd 冷卻）。
// 第二版（2026-11-15）：陷阱一律是圓形擴散的波 fx.wave（一圈或多圈的陣列）——warn 預警秒數（地上的預警圈，之後波才出發）、
// at 中心（舊尺度、轉 yaw）、每一圈 { R 半徑, sp 擴散速度, t0 比 warn 晚幾秒出發, h 打得到的離地高度（數字＝地面型、跳起來
// 躲得掉；'all'＝爆風型、上下都打）, frac 傷害（目標最大 AP 的比例，中心 100%、邊緣 50%）, imp, attr, en 扣 EN, slow 緩速,
// emp EMP 封鎖秒數, push 往外推的速度, water 只打站在水裡的, vis 外觀 }；波走完之後才開始 zone（一律圓形 R）。
// fx：delay 秒後的一次性打擊（blast 爆炸半徑＋frac（目標最大 AP 的比例）、line 倒下的直線 [長, 寬]、cover 留下的掩體）
// 與持續的區域 zone（R 圓、sq 正方形的半邊、line 直線；frac 每 0.25 秒、en 扣 EN、slow 緩速、water 只打水裡的、dur 秒）。
// 距離都是舊尺度（× MS）。frac 對玩家與友軍減半、對 Boss ×0.08（devHurt）。
const TRAP_TIP = '（陷阱敵我不分：自己也會受傷）';
Object.assign(DEVICES, {
  crane: {
    solid: [
      [-4.2, 0, 1.4, 1.8, 8.6],
      [4.2, 0, 1.4, 1.8, 8.6],
    ],
    name: '吊掛的貨櫃',
    color: 0xffb040,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 7.55, 0],
    wpR: 0.9,
    hideWp: true,
    act: '鋼索斷了！',
    tip:
      '吊掛的貨櫃：打斷發光的吊鉤，貨櫃砸到地上，衝擊波往四周擴散（跳起來躲得掉），之後留下掩體。' + TRAP_TIP,
    fx: {
      warn: 0.55, // 貨櫃落地的時間
      wave: { R: 8, sp: 26, h: 1.6, frac: 0.7, imp: 1400, attr: 'kin', push: 4, vis: 'shock' },
      cover: [{ kind: 'crate', at: [0, 0, 0], w: 4.1, h: 1.8, d: 1.9 }],
    },
  },
  mine: {
    solid: [[0, -2.5, 6, 2.2, 3.4]],
    name: '坍方點',
    color: 0xff6a3a,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 0.6, 0.2],
    wpR: 1,
    hideWp: true,
    act: '坍方！',
    tip: '坍方點：打爆支撐木下的炸藥箱，爆風往四周擴散（躲不掉），崩落的碎石會擋住路。' + TRAP_TIP,
    dustColor: 0x8a7a64,
    fx: {
      wave: { R: 7, sp: 30, h: 'all', frac: 0.65, imp: 1200, attr: 'exp', vis: 'blast' },
      at: [0, 0, 1.5],
      cover: [
        { kind: 'rubble', at: [-2.4, 0, 2.2], w: 2.4, h: 1.2, d: 1.6, yaw: 0.6 },
        { kind: 'rubble', at: [0.4, 0, 3.4], w: 2.8, h: 1.4, d: 1.6 },
        { kind: 'rubble', at: [2.8, 0, 1.6], w: 2.2, h: 1.1, d: 1.5, yaw: -0.5 },
      ],
    },
  },
  ice: {
    name: '冰面裂縫',
    color: 0x9fe8ff,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 0.6, 0],
    wpR: 0.9,
    hideWp: true,
    act: '冰面碎裂',
    tip:
      '冰面裂縫：打碎發光的冰晶，裂痕從中心往外爬（QB 跑得贏），之後整片冰面破洞，裡面的機體落水（持續受損、行動遲緩）8 秒。' +
      TRAP_TIP,
    dustColor: 0xd8f0ff,
    holeK: 1.8, // 破洞的模型是半徑 5，放大到 9
    fx: {
      wave: { R: 9, sp: 10, h: 1.6, frac: 0.12, imp: 300, attr: 'kin', slow: 0.45, vis: 'crack' },
      zone: { R: 9, dur: 8, frac: 0.03, slow: 0.45, vis: 'ice', attr: 'kin' },
    },
  },
  gas: {
    solid: [[0, 0, 2.4, 2.4, 2.6]],
    name: '天然氣井',
    color: 0xff8a30,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [-1.3, 1.1, 0.6],
    wpR: 1,
    act: '氣井噴火',
    tip:
      '天然氣井：打爆發光的壓力槽，噴出火柱、火焰環往四周擴散（低空懸浮也燒得到），之後附近燒成一片火海 10 秒。' +
      TRAP_TIP,
    boomColor: 0xff7a20,
    fx: {
      wave: { R: 8, sp: 18, h: 4, frac: 0.55, imp: 900, attr: 'exp', vis: 'fire' },
      pool: true,
      pillar: 4,
      zone: { R: 6, dur: 10, frac: 0.03, attr: 'exp' },
    },
  },
  cable: {
    solid: [[0, 0, 0.6, 0.6, 7.6]],
    name: '斷掉的電纜',
    color: 0x8fd8ff,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 5.7, 0.45],
    wpR: 0.9,
    act: '水面通電',
    tip:
      '斷掉的電纜：打壞電線桿上的變壓器，電流沿著水面往四周擴散，之後水面通電 4 秒（只電到站在水裡的）。' +
      TRAP_TIP,
    fx: {
      wave: { R: 10, sp: 22, h: 1.6, water: true, frac: 0.25, en: 0.25, imp: 200, attr: 'en', vis: 'elec' },
      zone: { R: 7, dur: 4, frac: 0.05, en: 0.08, water: true, vis: 'elec', attr: 'en' },
    },
  },
});
// 第 3 期：後 6 個主題。zone.push＝往 +Z（裝置的前方）推的速度（舊尺度／秒，MechEntity.move 的 devPush）；
// faceOut＝放的時候前方朝向作戰區域的外側（把機體推出去）
Object.assign(DEVICES, {
  scrap: {
    name: '吊掛的廢料',
    color: 0xffa040,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 8.3, 0],
    wpR: 0.9,
    hideWp: true,
    solid: [[-4.2, 0, 1.8, 1.8, 9.2]],
    act: '鋼索斷了！',
    tip: '吊掛的廢料：打斷發光的吊鉤，廢料砸碎、碎片往四周飛散（躲不掉），之後留下掩體。' + TRAP_TIP,
    dustColor: 0x7a6a58,
    fx: {
      warn: 0.55,
      wave: { R: 7, sp: 30, h: 'all', frac: 0.7, imp: 1400, attr: 'kin', vis: 'blast' },
      cover: [{ kind: 'rubble', at: [0, 0, 0], w: 3.4, h: 1.6, d: 2.2 }],
    },
  },
  coral: {
    name: '深脈收容槽',
    color: 0xff4a5a,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 1.8, 0],
    wpR: 1.2,
    hideWp: true,
    solid: [[0, 0, 2.8, 2.8, 3.6]],
    act: '深脈爆發',
    tip:
      '深脈收容槽：打破玻璃筒，深脈的能量球殼往四周擴散（QB 的無敵時間可以穿過），之後附近 6 秒扣 EN。' +
      TRAP_TIP,
    boomColor: 0xff3a5a,
    dustColor: 0x8a3a4a,
    fx: {
      wave: { R: 9, sp: 14, h: 'all', frac: 0.45, en: 0.3, imp: 600, attr: 'en', vis: 'energy' },
      zone: { R: 6, dur: 6, frac: 0.025, en: 0.12, vis: 'coral', attr: 'en' },
    },
  },
});
// ---------- 第二版（2026-11-15）：換成圓形擴散的新陷阱（docs/map-devices-design.md 的「第二版」第四節） ----------
Object.assign(DEVICES, {
  testrig: {
    name: '垂直試車台',
    color: 0xff9a40,
    trap: true,
    trig: 'use',
    r: 3,
    use: [-4.5, 0, -1.5],
    hold: 1.5,
    cd: 30,
    solid: [
      [0, 0, 3, 3, 5.6],
      [-4.5, -1.5, 0.9, 0.7, 1.4],
    ],
    verb: '點火',
    act: '推進器點火',
    tip:
      '垂直試車台：按住互動鍵點火，朝下的引擎噴到地面，火焰環往四周翻滾、把機體往外推（跳高一點躲得掉）。' +
      TRAP_TIP,
    fx: {
      warn: 1.0,
      wave: { R: 9, sp: 20, h: 3, frac: 0.5, imp: 900, attr: 'exp', push: 10, vis: 'fire' },
      zone: { R: 4, dur: 3, frac: 0.04, vis: 'burn', attr: 'exp' },
    },
  },
  valve: {
    name: '高壓海水閥',
    color: 0x6ad8ff,
    trap: true,
    trig: 'use',
    r: 3,
    use: [0, 0, -4.5],
    hold: 1.5,
    cd: 30,
    solid: [
      [0, 0, 2.4, 2.4, 2.8],
      [0, -4.5, 0.7, 0.9, 1.4],
    ],
    verb: '開閥',
    act: '海水噴出',
    tip:
      '高壓海水閥：按住互動鍵開閥，水柱衝上天、落下成環狀的浪，把四周的機體往外推（可能推下去）。' + TRAP_TIP,
    fx: {
      warn: 0.8,
      wave: { R: 10, sp: 16, h: 2, frac: 0.1, imp: 200, attr: 'none', push: 14, vis: 'water' },
    },
  },
  pulse: {
    name: '脈衝發生器',
    color: 0x7fc8ff,
    trap: true,
    trig: 'use',
    r: 3,
    use: [4.5, 0, 0],
    hold: 1.5,
    cd: 30,
    solid: [
      [0, 0, 2.4, 2.4, 4.6],
      [4.5, 0, 0.9, 0.7, 1.4],
    ],
    verb: '啟動',
    act: 'EMP 脈衝',
    tip:
      '脈衝發生器：按住互動鍵，線圈充能後放出 EMP 環：扣 EN，打到的 1.5 秒不能 QB、不能跳（上下都打得到）。' +
      TRAP_TIP,
    fx: {
      warn: 0.8,
      wave: { R: 10, sp: 20, h: 'all', frac: 0.15, en: 0.4, emp: 1.5, imp: 200, attr: 'en', vis: 'elec' },
    },
  },
  substation: {
    name: '廢棄變電站',
    color: 0xffe060,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [1.9, 1.0, 0],
    wpR: 0.9,
    hideWp: true,
    solid: [[0, 0, 3.2, 2.4, 2.8]],
    act: '變壓器爆炸',
    tip:
      '廢棄變電站：打爆側面的冷卻油槽，變壓器爆炸、電弧沿地面往四周擴散（跳起來躲得掉），之後地面放電 5 秒。' +
      TRAP_TIP,
    boomColor: 0xffe080,
    fx: {
      wave: { R: 9, sp: 24, h: 1.6, frac: 0.5, en: 0.15, imp: 800, attr: 'en', vis: 'elec' },
      zone: { R: 5, dur: 5, frac: 0.035, en: 0.05, vis: 'elec', attr: 'en' },
    },
  },
  watertower: {
    name: '壩頂蓄水塔',
    color: 0x7fd0ff,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0.45, 1.0, 0.45],
    wpR: 0.9,
    hideWp: true,
    solid: [
      [-1.4, -1.4, 0.5, 0.5, 6],
      [1.4, -1.4, 0.5, 0.5, 6],
      [-1.4, 1.4, 0.5, 0.5, 6],
      [1.4, 1.4, 0.5, 0.5, 6],
    ],
    act: '水槽破裂',
    tip:
      '壩頂蓄水塔：打壞豎管底部的洩壓閥，水槽破裂、水牆往四周潑出，把機體往外推並受損，之後一片濕地讓機體變慢 4 秒。' +
      TRAP_TIP,
    dustColor: 0xb8dcf0,
    fx: {
      wave: { R: 10, sp: 18, h: 2.5, frac: 0.15, imp: 400, attr: 'none', push: 12, vis: 'water' },
      zone: { R: 8, dur: 4, frac: 0, slow: 0.6, vis: 'wet', attr: 'none' },
    },
  },
  o2tank: {
    name: '高壓氣瓶組',
    color: 0xffd060,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 2.7, 0],
    wpR: 0.9,
    hideWp: true,
    solid: [[0, 0, 3.0, 2.0, 2.6]],
    act: '氣瓶爆裂',
    tip:
      '高壓氣瓶組：打爆頂上的主閥，爆炸減壓的氣浪往四周擴散，把附近的機體往外吹（懸浮中也一樣，可能吹下去）。' +
      TRAP_TIP,
    boomColor: 0xfff0c0,
    fx: { wave: { R: 10, sp: 28, h: 'all', frac: 0.35, imp: 1000, attr: 'exp', push: 16, vis: 'blast' } },
  },
  slagpot: {
    name: '熔渣釜',
    color: 0xff6a20,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 4.1, 0.7],
    wpR: 1.0,
    hideWp: true,
    solid: [
      [-2.2, 0, 0.8, 1.9, 4.6],
      [2.2, 0, 0.8, 1.9, 4.6],
    ],
    act: '熔渣傾倒',
    tip:
      '熔渣釜：打壞傾倒用的齒輪箱，熔渣倒出、熔岩波往四周流（慢，跑得掉；跳起來也躲得掉），之後燒 8 秒。' +
      TRAP_TIP,
    boomColor: 0xff6a20,
    dustColor: 0x3a2a22,
    fx: {
      wave: { R: 8, sp: 12, h: 1.6, frac: 0.4, imp: 600, attr: 'exp', vis: 'lava' },
      pool: true,
      zone: { R: 7, dur: 8, frac: 0.03, vis: 'lava', attr: 'exp' },
    },
  },
  ammorack: {
    name: '甲板彈藥架',
    color: 0xff7a40,
    trap: true,
    trig: 'shoot',
    hp: 330,
    wp: [0, 1.0, 1.0],
    wpR: 0.9,
    hideWp: true,
    solid: [[0, 0, 3.6, 2.0, 2.4]],
    act: '連鎖殉爆',
    tip:
      '甲板彈藥架：打爆前面的引信盒，砲彈連鎖殉爆：三圈接連變大的爆風（躲不掉，站在外圈也會被最後一圈打到）。' +
      TRAP_TIP,
    boomColor: 0xff8a40,
    fx: {
      wave: [
        { R: 6, sp: 30, h: 'all', frac: 0.25, imp: 600, attr: 'exp', vis: 'blast' },
        { t0: 0.4, R: 8, sp: 30, h: 'all', frac: 0.25, imp: 600, attr: 'exp', vis: 'blast' },
        { t0: 0.8, R: 10, sp: 30, h: 'all', frac: 0.25, imp: 600, attr: 'exp', vis: 'blast' },
      ],
    },
  },
});
// ---------- F 大型地形事件（game/devices-traps.js：和陷阱同一套流程，ev＝大型事件） ----------
// 一次性（once）；solidOff＝觸發後拿掉的碰撞（solid 的索引）；倒下的結構留下的掩體在 fx.cover
const EV_TIP = '（大型事件：一場只有一次）';
Object.assign(DEVICES, {
  gantry: {
    name: '大型龍門吊',
    color: 0xffb040,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 2400,
    wp: [7, 1.2, -1.2],
    wpR: 1.6,
    hideWp: true,
    solid: [
      [-7, 0, 2.6, 2.6, 12],
      [7, 0, 2.6, 2.6, 12],
    ],
    solidOff: [0, 1],
    act: '龍門吊倒塌！',
    tip: '大型龍門吊：打爆一隻腳底座的炸藥，整座龍門吊往前倒，砸中底下的一大片，倒下後變成長掩體。' + EV_TIP,
    fx: {
      delay: 1.0,
      line: [13.5, 16],
      frac: 0.85,
      imp: 1500,
      cover: [
        { kind: 'slab', at: [-7, 0, 6], w: 1.4, h: 1.4, d: 12 },
        { kind: 'slab', at: [7, 0, 6], w: 1.4, h: 1.4, d: 12 },
        { kind: 'slab', at: [0, 0, 12.4], w: 16, h: 1.6, d: 1.8 },
      ],
    },
  },
  reshape: {
    name: '場地重組控制台',
    color: 0x7fc8ff,
    trap: true,
    ev: true,
    once: true,
    trig: 'use',
    r: 3,
    use: [0, 0, -5.2],
    hold: 3,
    verb: '啟動',
    solid: [
      [0, 6, 10, 1, 4],
      [-6, 0, 1, 8, 4],
      [6, -2, 1, 6, 4],
      [0, -4, 1.2, 0.9, 1.6],
    ],
    solidOff: [0, 1, 2],
    act: '場地重組',
    tip: '場地重組控制台：按住互動鍵 3 秒，這裡的牆沉下去、別處升起新的牆，改變掩護的位置。' + EV_TIP,
    fx: {
      cover: [
        { kind: 'slab', at: [-4, 0, -10], w: 8, h: 4, d: 1 },
        { kind: 'slab', at: [10, 0, 4], w: 1, h: 4, d: 8 },
        { kind: 'slab', at: [-10, 0, 8], w: 1, h: 4, d: 6 },
        { kind: 'slab', at: [2, 0, 14], w: 6, h: 4, d: 1 },
      ],
    },
  },
  tunnel: {
    name: '封住的坑道',
    color: 0xff6a3a,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 1600,
    wp: [0.5, 1.4, 2.4],
    wpR: 1.6,
    hideWp: true,
    solid: [
      [-5.5, 0, 1.4, 1.4, 6],
      [5.5, 0, 1.4, 1.4, 6],
      [0, 0, 9, 3.4, 6],
    ],
    solidOff: [2],
    act: '坑道炸開',
    dustColor: 0x8a7a64,
    tip: '封住的坑道：打爆埋在岩石裡的炸藥，坑道炸開、開出一條路，爆炸把附近的敵人炸飛。' + EV_TIP,
    fx: { blast: 8, at: [0, 0, 4], frac: 0.75, imp: 1400 },
  },
  avalanche: {
    name: '冰崖',
    color: 0x9fe8ff,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 2000,
    wp: [0, 1.2, 0.4],
    wpR: 1.8,
    hideWp: true,
    solid: [[0, -2.5, 14, 5, 7]],
    solidOff: [0],
    act: '雪崩！',
    dustColor: 0xf0f6fa,
    tip: '冰崖：打碎底部的裂縫核心，冰崖崩落成雪崩，往前掃過一大片，之後雪地行動遲緩 12 秒。' + EV_TIP,
    fx: {
      delay: 0.6,
      line: [24, 14],
      frac: 0.7,
      imp: 1200,
      attr: 'kin',
      zone: { line: [24, 14], dur: 12, frac: 0.004, slow: 0.4, vis: 'ice', attr: 'kin' },
      cover: [
        { kind: 'berm', at: [-4, 0, 16], w: 5, h: 1.2, d: 3 },
        { kind: 'berm', at: [4, 0, 21], w: 5, h: 1.2, d: 3 },
      ],
    },
  },
  chimney: {
    name: '大煙囪',
    color: 0xff8a40,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 2400,
    wp: [0, 1.5, 2.0],
    wpR: 1.6,
    hideWp: true,
    solid: [[0, 0, 4.2, 4.2, 16]],
    solidOff: [0],
    act: '煙囪倒塌！',
    tip: '大煙囪：打爆底部的炸藥，煙囪往前倒，砸中一整排，倒下後變成長掩體。' + EV_TIP,
    fx: {
      delay: 1.1,
      line: [17, 5],
      frac: 0.85,
      imp: 1500,
      cover: [{ kind: 'slab', at: [0, 0, 9], w: 3, h: 2.4, d: 15 }],
    },
  },
  sinkhole: {
    name: '抽沙機',
    color: 0xffb060,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 1400,
    wp: [1.4, 0.9, 0.4],
    wpR: 1.4,
    hideWp: true,
    solid: [[0, 0, 3, 3, 7]],
    act: '地面塌陷',
    dustColor: 0xc0a070,
    tip: '抽沙機：打壞馬達，附近的地面塌陷成流沙 30 秒，踩進去行動遲緩。' + EV_TIP,
    fx: {
      blast: 4,
      frac: 0.3,
      imp: 600,
      zone: { R: 13, dur: 30, frac: 0.006, slow: 0.35, vis: 'sand', attr: 'none' },
    },
  },
  pump: {
    name: '抽水站',
    color: 0x6ad8ff,
    trap: true,
    ev: true,
    once: true,
    trig: 'use',
    r: 3,
    use: [3.8, 0, 1.5],
    hold: 3,
    verb: '逆轉',
    solid: [
      [0, -1, 6, 5, 4.2],
      [3.8, 1.5, 1, 0.8, 1.4],
    ],
    act: '水位上升',
    tip: '抽水站：按住互動鍵 3 秒逆轉抽水，附近的水位上升 40 秒，低處的機體行動遲緩。' + EV_TIP,
    fx: { zone: { R: 20, dur: 40, frac: 0, slow: 0.5, vis: 'water', attr: 'none' } },
  },
});
// 第 6 期：後 6 個主題
Object.assign(DEVICES, {
  spillway: {
    name: '主壩洩洪閘',
    color: 0x7fd0ff,
    trap: true,
    ev: true,
    once: true,
    trig: 'use',
    r: 3,
    use: [8.4, 0, -2],
    hold: 3,
    verb: '開啟',
    solid: [
      [-6, -1, 2, 4, 7],
      [6, -1, 2, 4, 7],
      [0, -0.6, 10, 0.8, 7],
      [8.4, -2, 1.1, 0.9, 1.5],
    ],
    solidOff: [2],
    act: '主壩洩洪',
    tip: '主壩洩洪閘：按住互動鍵 3 秒開閘，下游淹水 25 秒：被水沖、行動遲緩。' + EV_TIP,
    fx: { zone: { line: [28, 18], dur: 25, frac: 0.003, slow: 0.5, push: 3, vis: 'water', attr: 'none' } },
  },
  launchtower: {
    name: '火箭發射架',
    color: 0xff9a40,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 2400,
    wp: [0, 1.4, 2.6],
    wpR: 1.6,
    hideWp: true,
    solid: [[0, 0, 5, 5, 18]],
    solidOff: [0],
    act: '發射架倒塌！',
    tip: '火箭發射架：打爆底座的固定夾，發射架往前倒，砸中一整排，倒下後變成長掩體。' + EV_TIP,
    fx: {
      delay: 1.1,
      line: [19, 6],
      frac: 0.85,
      imp: 1500,
      cover: [{ kind: 'slab', at: [0, 0, 10], w: 4, h: 2.2, d: 16 }],
    },
  },
  drawbridge: {
    name: '收起的吊橋',
    color: 0xffc060,
    trap: true,
    ev: true,
    once: true,
    trig: 'use',
    r: 3,
    use: [6.6, 0, -3],
    hold: 2.5,
    verb: '放下',
    solid: [
      [0, 0, 8, 1, 15],
      [-4.8, -0.6, 1.2, 1.6, 3],
      [4.8, -0.6, 1.2, 1.6, 3],
      [6.6, -3, 1.1, 0.9, 1.5],
    ],
    solidOff: [0],
    act: '吊橋放下',
    tip: '收起的吊橋：按住互動鍵放下吊橋，壓扁底下的敵人，放下後變成一道低矮的掩體。' + EV_TIP,
    fx: {
      delay: 1.0,
      line: [15, 8],
      frac: 0.8,
      imp: 1300,
      cover: [{ kind: 'slab', at: [0, 0, 7.5], w: 8, h: 1.0, d: 15 }],
    },
  },
  seawall: {
    name: '防波閘',
    color: 0x6ad8ff,
    trap: true,
    ev: true,
    once: true,
    trig: 'use',
    r: 3,
    use: [0, 0, -3.2],
    hold: 2.5,
    verb: '升起',
    solid: [
      [-9.4, 0, 0.8, 1.6, 5],
      [9.4, 0, 0.8, 1.6, 5],
      [0, -3.2, 1.1, 0.9, 1.5],
    ],
    act: '防波閘升起',
    tip: '防波閘：按住互動鍵升起一道長牆，閘前的機體被浪推出去。' + EV_TIP,
    fx: {
      cover: [{ kind: 'slab', at: [0, 0, 0], w: 18, h: 4.5, d: 1.4 }],
      zone: { line: [14, 18], dur: 2.5, frac: 0.01, push: 12, vis: 'water', attr: 'none' },
    },
  },
  dock: {
    name: '對接艙',
    color: 0xffd060,
    trap: true,
    ev: true,
    trig: 'shoot',
    hp: 2000,
    wp: [3.4, 3.4, -0.4],
    wpR: 1.4,
    hideWp: true,
    faceOut: true,
    solid: [[0, 4, 6, 9, 6]],
    solidOff: [0],
    act: '對接艙脫離',
    tip: '對接艙：打壞固定夾，整個對接艙脫離滑出，附近的機體被減壓的氣流往外吸。' + EV_TIP,
    fx: {
      delay: 0.4,
      line: [12, 8],
      frac: 0.5,
      imp: 1200,
      zone: { R: 12, dur: 3.5, frac: 0.02, push: 12, vis: 'wind', attr: 'none', air: 20 },
    },
  },
  blastdoor: {
    name: '防爆門',
    color: 0xff6a6a,
    trap: true,
    ev: true,
    once: true,
    trig: 'use',
    r: 3,
    use: [10.2, 0, -2.4],
    hold: 3,
    verb: '打開',
    solid: [
      [-7.5, 0, 3, 3, 9],
      [7.5, 0, 3, 3, 9],
      [0, 0, 12, 1.4, 9],
      [10.2, -2.4, 1.1, 0.9, 1.5],
    ],
    solidOff: [2],
    act: '防爆門打開',
    tip: '防爆門：按住互動鍵 3 秒打開，門後有補給箱，也有一群敵人（風險換獎勵）。' + EV_TIP,
    fx: { cache: [0, 0, 7], squad: { at: [0, 0, 12], n: 3 } },
  },
});
export const EVENT_CHANCE = 0.5; // 一般戰鬥的大型事件出現機率（2026-11-04 使用者定案：先一半）
// ---------- G1 固定砲台（game/devices-guns.js） ----------
// 武器的數值是舊尺度（距離、彈速、爆炸半徑 × DS／MS）。heat＝每發的熱量（滿 1 過熱，OVERHEAT_T 秒不能開火）。
const GUN_TIP = '按住互動鍵上砲台（機體不能移動、敵人會集火），射擊鍵開火、會過熱，再按一次互動鍵離開。';
const gun = (name, color, w, extra = '') => ({
  name,
  color,
  gun: true,
  trig: 'use',
  r: 4,
  use: [0, 0, -3.2],
  hold: 1,
  hp: 9000,
  solid: [[0, 0, 2.6, 2.6, 2.2]],
  verb: '上',
  tip: name + '：' + GUN_TIP + extra,
  w,
});
Object.assign(DEVICES, {
  gun_hmg: gun('重機砲台', 0xffc060, {
    kind: 'bullet',
    dmg: 95,
    imp: 90,
    rof: 0.07,
    speed: 150,
    spread: 0.022,
    range: 110,
    heat: 0.012,
    attr: 'kin',
  }),
  gun_rail: gun(
    '電磁砲台',
    0x8fd8ff,
    {
      kind: 'shell',
      dmg: 2600,
      imp: 1600,
      rof: 1.6,
      speed: 420,
      spread: 0.002,
      range: 160,
      heat: 0.24,
      splash: 2,
      attr: 'kin',
    },
    '一發很痛，間隔長。',
  ),
  gun_msl: gun(
    '導彈陣列',
    0xff8a5a,
    {
      kind: 'missile',
      dmg: 380,
      imp: 300,
      rof: 2.6,
      speed: 70,
      range: 130,
      heat: 0.28,
      splash: 3,
      n: 6,
      turn: 2.6,
      attr: 'exp',
    },
    '一次 6 發，會追鎖定的目標。',
  ),
  gun_flak: gun(
    '防空砲台',
    0xb0ff8a,
    {
      kind: 'shell',
      dmg: 260,
      imp: 220,
      rof: 0.32,
      speed: 140,
      spread: 0.01,
      range: 120,
      heat: 0.06,
      splash: 3.2,
      turn: 0.8,
      attr: 'exp',
    },
    '砲彈會往鎖定的目標偏，打空中的特別好用。',
  ),
});
export const OVERHEAT_T = 3; // 過熱後不能開火的秒數
export const GUN_COOL = 0.32; // 每秒散熱
export const GUN_BOSS_K = 0.5; // 固定砲台對 Boss（本體與部位）的傷害
export const GUN_MOUNT_ABSORB = 0.5; // 上砲台時受到的傷害由砲台分擔的比例
export const GUN_NPC = { rof: 1.7, dmg: 0.55 }; // 敵人操作砲台時：射速變慢、傷害變低
// 依主題的砲台（每場 1～2 座：一座敵人佔著、一座中立）
export const GUNS_BY_THEME = {
  industrial: ['gun_hmg', 'gun_msl'],
  grid: ['gun_hmg', 'gun_rail'],
  desert: ['gun_hmg', 'gun_msl'],
  snow: ['gun_rail', 'gun_hmg'],
  wasteland: ['gun_msl', 'gun_hmg'],
  dunes: ['gun_rail', 'gun_msl'],
  flooded: ['gun_hmg', 'gun_flak'],
  dam: ['gun_rail', 'gun_hmg'],
  spaceport: ['gun_flak', 'gun_msl'],
  grid086: ['gun_rail', 'gun_flak'],
  xylem: ['gun_flak', 'gun_hmg'],
  orbit: ['gun_flak', 'gun_rail'],
  institute: ['gun_rail', 'gun_msl'],
  volcano: ['gun_hmg', 'gun_msl'],
  ark: ['gun_flak', 'gun_rail'],
};
// ---------- G2 撿重武器 ----------
// 掛在右手、自動對鎖定目標發射（沒有鎖定時按射擊鍵才往準星發射），彈藥打完就丟掉
export const HEAVY_WEAPONS = {
  hw_cannon: {
    name: '巨型加農砲',
    color: 0xffb040,
    kind: 'shell',
    dmg: 1500,
    imp: 1600,
    rof: 1.8,
    speed: 160,
    range: 120,
    splash: 4,
    ammo: 10,
    attr: 'exp',
  },
  hw_flame: {
    name: '火焰放射器',
    color: 0xff7a20,
    flame: true,
    dmg: 70,
    imp: 20,
    rof: 0.1,
    range: 15, // 舊尺度 × MS
    ang: 0.35,
    ammo: 160,
    attr: 'exp',
  },
  hw_pod: {
    name: '導彈莢艙',
    color: 0xff6a8a,
    kind: 'missile',
    dmg: 360,
    imp: 280,
    rof: 3,
    speed: 75,
    range: 140,
    splash: 3,
    n: 4,
    turn: 2.6,
    ammo: 8,
    attr: 'exp',
  },
};
// 重武器的掉落：會掉的敵人與機率（ENEMY_TYPES 的鍵；具名 AC 與 Boss 的部位另外算）
export const HW_DROP = {
  mth: 0.3,
  tank: 0.3,
  strider: 0.35,
  mt_stomp: 0.35,
  mt_shield: 0.25,
  mt_cmd: 0.3,
  mauler_a: 0.3,
  mauler_b: 0.3,
  mauler_c: 0.3,
  mauler_d: 0.3,
  mauler_e: 0.3,
  hoplite_a: 0.2,
  hoplite_b: 0.25,
  hoplite_c: 0.2,
  hoplite_d: 0.2,
  hoplite_e: 0.25,
};
export const HW_DROP_ACE = 0.5;
export const HW_DROP_PART = 0.3;
Object.assign(DEVICES, {
  hwpick: {
    name: '重武器',
    color: 0xffd060,
    trig: 'use',
    r: 3.5,
    hold: 0.6,
    verb: '撿起',
    tip: '重武器：按住互動鍵撿起，掛在右手、自動攻擊鎖定的目標，彈藥打完就丟掉。',
  },
});
// 互動中斷時進度退回的速度（相對於按住的速度）
export const DEV_DECAY = 0.6;
// HUD：畫面外的箭頭只畫這個距離以內的（× DS）
export const DEV_MARK_R = 110;
