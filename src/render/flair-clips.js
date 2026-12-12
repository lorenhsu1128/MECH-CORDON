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

export const FLAIR_CLIPS = {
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
