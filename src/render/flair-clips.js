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

export const FLAIR_CLIPS = {
  land3: LAND3,
  land3w: LAND3W,
};
