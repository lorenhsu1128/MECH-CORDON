// 人形機甲的一般動作片段（docs/mech-flair-design.md）：不是近戰招式的整台姿勢（重落地、收尾姿勢、翻越…）。
// 格式和近戰的關鍵影格相同（render/melee-anim.js：角度用度、drop／root 用舊尺度的公尺，進度 0～1），
// 由 animateMech 的 st.pc＝{ clip, ph, mirror } 播放；片段是右撇子的版本，mirror 時左右對調。
const K = (t, e, p) => ({ t, e, p });
const leg = (s, th, kn, ab = 0) => ({
  ['thigh' + s]: [th, 0, s === 'R' ? ab : -ab],
  ['knee' + s]: [kn],
  ['foot' + s]: [-(th + kn)],
});
const legs = (r, l) => ({ ...leg('R', ...r), ...leg('L', ...l) });
const STAND = legs([5, -12, 4], [5, -12, 4]);

// 重落地（三點著地）：右膝跪、左腳踩在前面、右拳撐地、左手往後張開，低頭 → 抬頭 → 站起來
const LAND3 = {
  name: '三點著地',
  T: 0.95, // 秒
  keys: [
    K(0, 'out', {
      drop: [0.25],
      torso: [-10, 0],
      twist: [0],
      head: [-10, 0],
      upR: [30, 0, 30],
      foreR: [40, 0],
      upL: [10, 0, -40],
      foreL: [40, 0],
      ...legs([25, -50, 8], [40, -70, 8]),
    }),
    K(0.13, 'out', {
      drop: [0.66],
      torso: [-34, 4],
      twist: [14],
      head: [-28, 0],
      upR: [46, 0, 10],
      foreR: [6, 0],
      upL: [-86, 0, -52],
      foreL: [14, 0],
      ...legs([-4, -112, 6], [78, -104, 14]),
    }),
    K(0.3, 'io', { drop: [0.6], torso: [-30, 4], head: [-22, 0] }),
    K(0.52, 'io', {
      drop: [0.6],
      torso: [-26, 3],
      twist: [14],
      head: [20, 0],
      upR: [44, 0, 10],
      foreR: [6, 0],
      upL: [-82, 0, -52],
      foreL: [14, 0],
      ...legs([-4, -112, 6], [78, -104, 14]),
    }),
    K(0.8, 'io', {
      drop: [0.3],
      torso: [-10, 0],
      twist: [4],
      head: [4, 0],
      upR: [24, 0, 22],
      foreR: [50, 0],
      upL: [5, 0, -28],
      foreL: [55, 0],
      ...legs([20, -45, 5], [30, -55, 6]),
    }),
    K(1, 'io', {
      drop: [0.03],
      torso: [0, 0],
      twist: [0],
      head: [0, 0],
      upR: [20, 0, 22],
      foreR: [66, 0],
      upL: [20, 0, -22],
      foreL: [66, 0],
      ...STAND,
    }),
  ],
};

// 兩手都拿著武器的重落地：不撐地，兩手往外後方張開（武器朝外）、單膝跪下
const ARMS_W = { upR: [-12, 0, 58], foreR: [62, 0], upL: [-38, 0, -72], foreL: [30, 0] };
const LAND3W = {
  name: '重落地（持械）',
  T: 0.95,
  keys: [
    K(0, 'out', {
      drop: [0.25],
      torso: [-10, 0],
      twist: [0],
      head: [-10, 0],
      upR: [10, 0, 40],
      foreR: [50, 0],
      upL: [0, 0, -45],
      foreL: [45, 0],
      ...legs([25, -50, 8], [40, -70, 8]),
    }),
    K(0.13, 'out', {
      drop: [0.66],
      torso: [-30, 3],
      twist: [16],
      head: [-26, 0],
      ...ARMS_W,
      ...legs([-4, -112, 6], [78, -104, 14]),
    }),
    K(0.3, 'io', { drop: [0.6], torso: [-27, 3], head: [-20, 0] }),
    K(0.52, 'io', {
      drop: [0.6],
      torso: [-22, 2],
      twist: [16],
      head: [20, 0],
      ...ARMS_W,
      ...legs([-4, -112, 6], [78, -104, 14]),
    }),
    K(0.8, 'io', {
      drop: [0.3],
      torso: [-10, 0],
      twist: [5],
      head: [4, 0],
      upR: [10, 0, 34],
      foreR: [60, 0],
      upL: [5, 0, -34],
      foreL: [58, 0],
      ...legs([20, -45, 5], [30, -55, 6]),
    }),
    K(1, 'io', {
      drop: [0.03],
      torso: [0, 0],
      twist: [0],
      head: [0, 0],
      upR: [20, 0, 22],
      foreR: [66, 0],
      upL: [20, 0, -22],
      foreL: [66, 0],
      ...STAND,
    }),
  ],
};

// ===== 只寫手臂（與頭）的片段（arms: true）：走路、跳起來照播，腳與身體照程式算；開火就中斷 =====
const REST_R = { upR: [20, 0, 22], foreR: [66, 0], wpnR: [0, 0, 0] };
const REST_L = { upL: [20, 0, -22], foreL: [66, 0] };

// 連射之後停手：把槍往外下方一甩、再往上一挑（散熱），看一眼
const VENT = {
  name: '甩槍散熱',
  T: 1.5,
  arms: true,
  keys: [
    K(0, 'io', { ...REST_R, head: [0, 0] }),
    K(0.22, 'out', { upR: [-8, 0, 34], foreR: [10, 0], wpnR: [34, 0, 0], head: [-12, -16] }), // 槍口朝下往外甩
    K(0.46, 'back', { upR: [54, 0, 24], foreR: [104, 0], wpnR: [-38, 0, 0], head: [-2, -16] }), // 往上一挑
    K(0.72, 'io', { upR: [42, 0, 24], foreR: [92, 0], wpnR: [-22, 0, 0], head: [-4, -12] }),
    K(1, 'io', { ...REST_R, head: [0, 0] }),
  ],
};
// 彈藥用完：把槍拿到面前看、搖兩下（tap2：另一隻手空著時，用那隻手拍槍身）
const TAP = {
  name: '沒彈敲槍',
  T: 1.4,
  arms: true,
  keys: [
    K(0, 'io', { ...REST_R, head: [0, 0], torso: [0, 0] }),
    K(0.2, 'out', { upR: [48, 0, 14], foreR: [98, 0], wpnR: [0, 0, -22], head: [-18, -14], torso: [-6, 0] }),
    K(0.34, 'out', { wpnR: [-8, 0, 22] }),
    K(0.47, 'out', { wpnR: [4, 0, -22] }),
    K(0.6, 'out', { upR: [50, 0, 14], wpnR: [-6, 0, 16] }),
    K(0.8, 'io', { upR: [32, 0, 20], foreR: [78, 0], wpnR: [0, 0, 0], head: [-6, -4], torso: [-2, 0] }),
    K(1, 'io', { ...REST_R, head: [0, 0], torso: [0, 0] }),
  ],
};
const TAP2 = {
  name: '沒彈拍槍',
  T: 1.4,
  arms: true,
  keys: TAP.keys.map((k, i) => ({
    ...k,
    p: {
      ...k.p,
      ...[
        REST_L,
        { upL: [56, 0, 12], foreL: [84, 0] },
        { upL: [62, 0, 22], foreL: [58, 0] },
        { upL: [52, 0, 10], foreL: [80, 0] },
        { upL: [62, 0, 22], foreL: [58, 0] },
        { upL: [34, 0, -10], foreL: [72, 0] },
        REST_L,
      ][i],
    },
  })),
};

// ===== 收尾姿勢（區段清除、Boss 擊破、處決結束；2 秒左右，之後照常操作）=====
const STAND0 = { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...STAND };
// 單手拿槍：槍舉到肩旁、槍口朝上，另一手扠腰，兩腳站開、抬頭
const FIN_GUN_P = {
  drop: [0.06],
  torso: [5, -3],
  twist: [-14],
  head: [9, 12],
  upR: [8, 0, 34],
  foreR: [122, 0],
  wpnR: [-18, 0, 0],
  upL: [-14, 0, -34],
  foreL: [78, 0],
  ...legs([10, -18, 12], [-8, -14, 10]),
};
const FIN_GUN = {
  name: '收尾：舉槍',
  T: 2.1,
  keys: [
    K(0, 'io', { ...STAND0, ...REST_R, ...REST_L }),
    K(0.16, 'back', FIN_GUN_P),
    K(0.72, 'io', { ...FIN_GUN_P, torso: [4, -3], head: [7, 14] }),
    K(1, 'io', { ...STAND0, ...REST_R, ...REST_L }),
  ],
};
// 刀：往外下方甩一下刀（甩掉血），刀尖斜指地面、身體側過去
const FIN_BLADE_P = {
  drop: [0.18],
  torso: [-4, 2],
  twist: [22],
  head: [2, -16],
  upR: [-18, 0, 48],
  foreR: [14, 0],
  wpnR: [36, 0, 0],
  upL: [6, 0, -26],
  foreL: [70, 0],
  ...legs([22, -38, 12], [-14, -22, 10]),
};
const FIN_BLADE = {
  name: '收尾：甩刀',
  T: 2.3,
  keys: [
    K(0, 'io', { ...STAND0, ...REST_R, ...REST_L }),
    K(0.1, 'out', { upR: [30, 0, 20], foreR: [70, 0], wpnR: [-30, 0, 0], twist: [-10], drop: [0.08] }),
    K(0.24, 'back', FIN_BLADE_P),
    K(0.74, 'io', { ...FIN_BLADE_P, head: [4, -18] }),
    K(1, 'io', { ...STAND0, ...REST_R, ...REST_L }),
  ],
};
// 兩手都拿槍（或都空著）：兩把槍往外下方放下、挺胸抬頭
const FIN_DUAL_P = {
  drop: [0.04],
  torso: [7, 0],
  twist: [0],
  head: [12, 0],
  upR: [-6, 0, 40],
  foreR: [22, 0],
  wpnR: [16, 0, 0],
  upL: [-6, 0, -40],
  foreL: [22, 0],
  ...legs([6, -10, 14], [6, -10, 14]),
};
const FIN_DUAL = {
  name: '收尾：放下雙槍',
  T: 2.1,
  keys: [
    K(0, 'io', { ...STAND0, ...REST_R, ...REST_L }),
    K(0.18, 'back', FIN_DUAL_P),
    K(0.72, 'io', { ...FIN_DUAL_P, head: [10, 6] }),
    K(1, 'io', { ...STAND0, ...REST_R, ...REST_L }),
  ],
};
// 收刀：停手幾秒之後把刀往外一甩，再垂下來收在身側（收著的姿勢由 mech-flair-pose.js 接手）
const SHEATH = {
  name: '收刀',
  T: 1.2,
  arms: true,
  keys: [
    K(0, 'io', { upR: [20, 0, 22], foreR: [66, 0], wpnR: [0, 0, 0] }),
    K(0.3, 'out', { upR: [-12, 0, 46], foreR: [14, 0], wpnR: [40, 0, 0] }),
    K(0.55, 'io', { upR: [-16, 0, 30], foreR: [20, 0], wpnR: [70, 0, 0] }),
    K(1, 'io', { upR: [-10, 0, 18], foreR: [26, 0], wpnR: [90, 0, 0] }),
  ],
};

// ===== 踢擊（docs/mech-flair-design.md 第 2a 期；進度照 mech-kick.js 的 kick.t／T）=====
// 推進踢：整台往後仰、右腳往前伸直，左腳收在後面，兩手往後張開；踢完收腳落下
const KICK_FLY_P = {
  drop: [0],
  torso: [20, 0],
  twist: [-8],
  head: [-16, 0],
  upR: [-34, 0, 42],
  foreR: [34, 0],
  upL: [-26, 0, -50],
  foreL: [40, 0],
  ...legs([88, -3, 6], [-22, -96, 4]),
};
const KICK_FLY = {
  name: '推進踢',
  T: 0.62,
  keys: [
    K(0, 'out', {
      drop: [0.05],
      torso: [-6, 0],
      twist: [6],
      head: [-6, 0],
      upR: [10, 0, 30],
      foreR: [60, 0],
      upL: [10, 0, -30],
      foreL: [60, 0],
      ...legs([66, -104, 6], [14, -40, 4]),
    }),
    K(0.17, 'back', KICK_FLY_P),
    K(0.66, 'io', { ...KICK_FLY_P, torso: [16, 0], head: [-12, 0] }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...STAND }),
  ],
};
// 前踢：抬膝 → 往前蹬直 → 收回
const KICK_FRONT_P = {
  drop: [0.04],
  torso: [14, 0],
  twist: [-6],
  head: [-10, 0],
  upR: [-10, 0, 34],
  foreR: [50, 0],
  upL: [16, 0, -34],
  foreL: [70, 0],
  ...legs([84, -4, 4], [-6, -18, 6]),
};
const KICK_FRONT = {
  name: '前踢',
  T: 0.5,
  keys: [
    K(0, 'out', { drop: [0.03], torso: [-4, 0], ...legs([70, -110, 4], [4, -20, 6]) }),
    K(0.28, 'back', KICK_FRONT_P),
    K(0.6, 'io', KICK_FRONT_P),
    K(0.8, 'io', { torso: [4, 0], ...legs([50, -86, 4], [4, -16, 6]) }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...STAND }),
  ],
};

// 踢到重裝、大型的：腳被彈回來，整台往後仰、兩手往外甩、退兩步穩住（空中也播）
const KICK_RECOIL = {
  name: '踢擊被彈回',
  T: 0.8,
  air: true,
  keys: [
    K(0, 'out', {
      drop: [0],
      torso: [16, 0],
      twist: [-6],
      head: [-10, 0],
      upR: [-20, 0, 40],
      foreR: [30, 0],
      upL: [-20, 0, -40],
      foreL: [30, 0],
      ...legs([60, -20, 6], [-10, -30, 6]),
    }),
    K(0.22, 'out', {
      drop: [0.12],
      torso: [24, -6],
      twist: [10],
      head: [14, 0],
      upR: [-50, 0, 70],
      foreR: [40, 0],
      upL: [-40, 0, -76],
      foreL: [50, 0],
      ...legs([-14, -40, 10], [30, -60, 8]),
    }),
    K(0.5, 'io', {
      drop: [0.22],
      torso: [-6, 3],
      twist: [4],
      head: [4, 0],
      upR: [10, 0, 36],
      foreR: [60, 0],
      upL: [6, 0, -40],
      foreL: [60, 0],
      ...legs([30, -64, 8], [-10, -40, 8]),
    }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...REST_R, ...REST_L, ...STAND }),
  ],
};

// ===== 和地形互動（docs/mech-flair-design.md 第 2b 期，entities/mech-terrain.js）=====
// 空中的中立姿勢（片段收尾：腳微彎，落地由落地的變化接手）
const AIR0 = {
  drop: [0],
  torso: [0, 0],
  twist: [0],
  head: [0, 0],
  ...REST_R,
  ...REST_L,
  ...legs([24, -40, 8], [10, -30, 8]),
};
// 側面蹬牆（牆在右邊）：右腳往外踩在牆上、膝蓋彎 → 蹬直，身體往左甩、右手往上張、左手往前
const WALLKICK_S = {
  name: '蹬牆跳（側面）',
  T: 0.55,
  air: true,
  keys: [
    K(0, 'out', {
      drop: [0],
      torso: [0, -10],
      twist: [8],
      head: [0, -14],
      upR: [10, 0, 50],
      foreR: [50, 0],
      upL: [30, 0, -30],
      foreL: [60, 0],
      ...legs([30, -96, 52], [50, -90, 4]),
    }),
    K(0.3, 'back', {
      torso: [6, 16],
      twist: [-10],
      head: [4, 12],
      upR: [-10, 0, 84],
      foreR: [20, 0],
      upL: [50, 0, -40],
      foreL: [40, 0],
      ...legs([10, -6, 64], [64, -100, 12]),
    }),
    K(0.62, 'io', {
      torso: [4, 6],
      twist: [-4],
      head: [0, 4],
      upR: [10, 0, 50],
      foreR: [50, 0],
      upL: [30, 0, -36],
      foreL: [56, 0],
      ...legs([50, -90, 20], [40, -70, 10]),
    }),
    K(1, 'io', AIR0),
  ],
};
// 往後蹬牆（牆在背後）：兩腳收起來踩在牆上 → 右腳往後蹬直、上身往前撲、兩手往前甩
const WALLKICK_B = {
  name: '蹬牆跳（往後蹬）',
  T: 0.55,
  air: true,
  keys: [
    K(0, 'out', {
      drop: [0],
      torso: [10, 0],
      twist: [0],
      head: [-6, 0],
      upR: [-20, 0, 40],
      foreR: [40, 0],
      upL: [-20, 0, -40],
      foreL: [40, 0],
      ...legs([-30, -100, 8], [10, -110, 8]),
    }),
    K(0.3, 'back', {
      torso: [-26, 0],
      twist: [8],
      head: [14, 0],
      upR: [70, 0, 30],
      foreR: [30, 0],
      upL: [60, 0, -34],
      foreL: [40, 0],
      ...legs([-62, -8, 6], [50, -100, 6]),
    }),
    K(0.62, 'io', {
      torso: [-10, 0],
      twist: [2],
      head: [6, 0],
      upR: [40, 0, 30],
      foreR: [50, 0],
      upL: [36, 0, -30],
      foreL: [56, 0],
      ...legs([-10, -60, 8], [50, -90, 8]),
    }),
    K(1, 'io', AIR0),
  ],
};
// 翻越（右手撐在障礙上）：往前伸手 → 撐住、兩腳收起往左邊甩過去 → 放手、腳往前伸準備落地
const VAULT = {
  name: '翻越',
  T: 0.55,
  air: true,
  keys: [
    K(0, 'out', {
      drop: [0.1],
      torso: [-24, 0],
      twist: [10],
      head: [-14, 0],
      upR: [70, 0, 14],
      foreR: [14, 0],
      upL: [10, 0, -40],
      foreL: [50, 0],
      ...legs([40, -70, 6], [-10, -40, 6]),
    }),
    K(0.32, 'out', {
      drop: [0],
      hip: [-38],
      torso: [-14, -16],
      twist: [24],
      head: [-6, 10],
      upR: [26, 0, 4],
      foreR: [0, 0],
      upL: [-14, 0, -76],
      foreL: [24, 0],
      ...legs([82, -112, -18], [70, -116, 38]),
    }),
    K(0.66, 'io', {
      hip: [-10],
      torso: [6, -4],
      twist: [6],
      head: [4, 2],
      upR: [-6, 0, 50],
      foreR: [30, 0],
      upL: [10, 0, -50],
      foreL: [40, 0],
      ...legs([40, -40, 8], [26, -30, 10]),
    }),
    K(1, 'io', { hip: [0], ...AIR0 }),
  ],
};
// 落下攻擊：武器舉過頭、兩腳收起、低頭看著下面（停在最後一格直到落地）
const PLUNGE_FALL = {
  name: '落下攻擊（落下）',
  T: 0.25,
  air: true,
  keys: [
    K(0, 'out', {
      drop: [0],
      torso: [8, 0],
      twist: [-8],
      head: [-8, 0],
      upR: [120, 0, 30],
      foreR: [50, 0],
      wpnR: [-20, 0, 0],
      upL: [20, 0, -40],
      foreL: [60, 0],
      ...legs([60, -100, 8], [30, -70, 8]),
    }),
    K(1, 'back', {
      torso: [16, 0],
      twist: [-14],
      head: [-30, 0],
      upR: [168, 0, 16],
      foreR: [26, 0],
      wpnR: [-46, 0, 0],
      upL: [44, 0, -56],
      foreL: [56, 0],
      ...legs([66, -118, 10], [34, -84, 10]),
    }),
  ],
};
// 落地：往下劈進地面、單膝跪地、上身前壓 → 停一下 → 站起來
const PLUNGE_STRIKE = {
  drop: [0.82],
  torso: [-40, 0],
  twist: [16],
  head: [-8, 0],
  upR: [30, 0, 8],
  foreR: [4, 0],
  wpnR: [64, 0, 0],
  upL: [-60, 0, -60],
  foreL: [20, 0],
  ...legs([-4, -112, 6], [78, -104, 14]),
};
const PLUNGE_LAND = {
  name: '落下攻擊（落地）',
  T: 0.85,
  keys: [
    K(0, 'out', {
      drop: [0.2],
      torso: [10, 0],
      twist: [-10],
      head: [-24, 0],
      upR: [150, 0, 18],
      foreR: [26, 0],
      wpnR: [-40, 0, 0],
      upL: [40, 0, -50],
      foreL: [56, 0],
      ...legs([40, -80, 8], [40, -80, 8]),
    }),
    K(0.1, 'out', PLUNGE_STRIKE),
    K(0.55, 'io', { ...PLUNGE_STRIKE, head: [10, 0], drop: [0.76] }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...REST_R, ...REST_L, ...STAND }),
  ],
};

// ===== 抓取與投擲（docs/mech-flair-design.md 第 3a 期，entities/mech-grab.js）=====
// 舉起來：兩手往前下方抓住 → 舉過頭、兩腳撐開（停在最後一格直到丟出去）
const GRAB_UP = {
  drop: [0.15],
  torso: [12, 0],
  twist: [0],
  head: [12, 0],
  upR: [172, 0, 18],
  foreR: [30, 0],
  upL: [172, 0, -18],
  foreL: [30, 0],
  ...legs([16, -30, 16], [-8, -20, 16]),
};
const GRAB_LIFT = {
  name: '抓取（舉起來）',
  T: 0.45,
  keys: [
    K(0, 'out', {
      drop: [0.5],
      torso: [-34, 0],
      twist: [0],
      head: [-10, 0],
      upR: [70, 0, 22],
      foreR: [20, 0],
      upL: [70, 0, -22],
      foreL: [20, 0],
      ...legs([50, -80, 14], [10, -60, 14]),
    }),
    K(0.3, 'io', {
      drop: [0.45],
      torso: [-20, 0],
      head: [0, 0],
      upR: [100, 0, 20],
      foreR: [40, 0],
      upL: [100, 0, -20],
      foreL: [40, 0],
      ...legs([46, -76, 14], [8, -56, 14]),
    }),
    K(0.75, 'out', GRAB_UP),
    K(1, 'io', GRAB_UP),
  ],
};
// 丟出去：舉在頭上往後拉一下 → 整個上身往前甩下去、前腳跨出 → 站回去
const GRAB_THROW = {
  name: '投擲',
  T: 0.6,
  keys: [
    K(0, 'in', { ...GRAB_UP, torso: [22, 0], upR: [188, 0, 18], upL: [188, 0, -18] }),
    K(0.25, 'out', {
      drop: [0.4],
      torso: [-40, 0],
      twist: [0],
      head: [-6, 0],
      upR: [30, 0, 20],
      foreR: [10, 0],
      upL: [30, 0, -20],
      foreL: [10, 0],
      ...legs([64, -70, 10], [-24, -14, 10]),
    }),
    K(0.55, 'io', {
      drop: [0.3],
      torso: [-24, 0],
      head: [0, 0],
      upR: [10, 0, 24],
      foreR: [30, 0],
      upL: [10, 0, -24],
      foreL: [30, 0],
      ...legs([50, -60, 10], [-14, -20, 10]),
    }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...REST_R, ...REST_L, ...STAND }),
  ],
};

// ===== 拼刀與情境處決（docs/mech-flair-design.md 第 3b 期，entities/mech-clash.js）=====
// 拼刀：兩手握著武器往前頂、上身前壓、前腳弓步後腳蹬直（整段停在這個姿勢，結束時換片段）
const LOCK = {
  drop: [0.35],
  torso: [-22, 0],
  twist: [-12],
  head: [6, 0],
  upR: [70, 0, 10],
  foreR: [40, 0],
  wpnR: [20, 0, 0],
  upL: [60, 0, -6],
  foreL: [70, 0],
  ...legs([46, -58, 8], [-30, -6, 10]),
};
const CLASH_LOCK = {
  name: '拼刀僵持',
  T: 3,
  keys: [
    K(0, 'out', { ...LOCK, torso: [6, 0], upR: [120, 0, 10], upL: [110, 0, -8] }),
    K(0.06, 'out', LOCK),
    K(0.5, 'io', { ...LOCK, torso: [-26, 0], drop: [0.4] }),
    K(1, 'io', LOCK),
  ],
};
// 拼刀贏：往前推出去、武器往外撥開
const CLASH_PUSH = {
  name: '拼刀（推開）',
  T: 0.6,
  keys: [
    K(0, 'in', LOCK),
    K(0.3, 'out', {
      ...LOCK,
      torso: [-30, 0],
      twist: [24],
      upR: [100, 0, 50],
      foreR: [10, 0],
      upL: [30, 0, -30],
      foreL: [40, 0],
      ...legs([60, -50, 8], [-40, -4, 10]),
    }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...REST_R, ...REST_L, ...STAND }),
  ],
};
// 情境處決：背後＝左手勒住、右手往前刺穿（兩下）
const SX_BACK = {
  name: '處決（背後）',
  T: 1.15,
  keys: [
    K(0, 'out', {
      drop: [0.2],
      torso: [-10, 0],
      twist: [0],
      head: [-6, 0],
      upR: [40, 0, 30],
      foreR: [80, 0],
      upL: [80, 0, -10],
      foreL: [100, 0],
      ...legs([20, -40, 8], [-10, -20, 8]),
    }),
    K(0.28, 'in', { upR: [20, 0, 40], foreR: [110, 0], torso: [6, 0], twist: [-20] }),
    K(0.34, 'out', { upR: [86, 0, 6], foreR: [4, 0], torso: [-20, 0], twist: [16] }),
    K(0.6, 'io', { upR: [10, 0, 44], foreR: [120, 0], torso: [8, 0], twist: [-26] }),
    K(0.79, 'out', {
      drop: [0.4],
      upR: [92, 0, 0],
      foreR: [0, 0],
      torso: [-34, 0],
      twist: [20],
      ...legs([50, -70, 8], [-20, -20, 8]),
    }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...REST_R, ...REST_L, ...STAND }),
  ],
};
// 空中：蹲在對方身上 → 右腳踩下去 → 兩腳一起跺下 → 蹬開
const SX_AIR = {
  name: '處決（踩踏）',
  T: 1.0,
  air: true,
  keys: [
    K(0, 'out', {
      drop: [0],
      torso: [-14, 0],
      twist: [0],
      head: [-24, 0],
      upR: [40, 0, 40],
      foreR: [50, 0],
      upL: [40, 0, -40],
      foreL: [50, 0],
      ...legs([70, -120, 10], [60, -110, 10]),
    }),
    K(0.22, 'in', { ...legs([96, -130, 10], [50, -100, 10]) }),
    K(0.3, 'out', { torso: [-24, 0], ...legs([10, -10, 6], [60, -110, 10]) }),
    K(0.55, 'in', {
      torso: [10, 0],
      upR: [80, 0, 60],
      upL: [80, 0, -60],
      ...legs([90, -130, 10], [90, -130, 10]),
    }),
    K(0.68, 'out', {
      torso: [-30, 0],
      head: [-30, 0],
      upR: [20, 0, 50],
      upL: [20, 0, -50],
      ...legs([6, -8, 6], [6, -8, 6]),
    }),
    K(0.85, 'io', { torso: [10, 0], head: [0, 0], ...legs([60, -110, 10], [40, -90, 10]) }),
    K(1, 'io', { torso: [0, 0], head: [0, 0], ...REST_R, ...REST_L, ...legs([24, -40, 8], [10, -30, 8]) }),
  ],
};
// 靠牆：左手按住對方、右手連打兩下（最後一下整個身體壓上去）
const SX_WALL = {
  name: '處決（靠牆）',
  T: 1.15,
  keys: [
    K(0, 'out', {
      drop: [0.25],
      torso: [-24, 0],
      twist: [10],
      head: [0, 0],
      upR: [50, 0, 30],
      foreR: [90, 0],
      upL: [88, 0, -4],
      foreL: [4, 0],
      ...legs([46, -60, 8], [-24, -10, 10]),
    }),
    K(0.3, 'in', { upR: [20, 0, 50], foreR: [120, 0], twist: [-24] }),
    K(0.38, 'out', { upR: [90, 0, 4], foreR: [2, 0], twist: [22], torso: [-30, 0] }),
    K(0.6, 'io', { upR: [30, 0, 60], foreR: [130, 0], twist: [-30], torso: [-10, 0] }),
    K(0.8, 'out', {
      drop: [0.45],
      upR: [96, 0, 0],
      foreR: [0, 0],
      twist: [30],
      torso: [-40, 0],
      ...legs([64, -76, 8], [-36, -6, 10]),
    }),
    K(1, 'io', { drop: [0], torso: [0, 0], twist: [0], head: [0, 0], ...REST_R, ...REST_L, ...STAND }),
  ],
};

export const FLAIR_CLIPS = {
  clashLock: CLASH_LOCK,
  clashPush: CLASH_PUSH,
  sx_back: SX_BACK,
  sx_air: SX_AIR,
  sx_wall: SX_WALL,
  grabLift: GRAB_LIFT,
  grabThrow: GRAB_THROW,
  wallKickS: WALLKICK_S,
  wallKickB: WALLKICK_B,
  vault: VAULT,
  plungeFall: PLUNGE_FALL,
  plungeLand: PLUNGE_LAND,
  kickRecoil: KICK_RECOIL,
  kickFly: KICK_FLY,
  kickFront: KICK_FRONT,
  finGun: FIN_GUN,
  finBlade: FIN_BLADE,
  finDual: FIN_DUAL,
  sheath: SHEATH,
  land3: LAND3,
  land3w: LAND3W,
  vent: VENT,
  tap: TAP,
  tap2: TAP2,
};
