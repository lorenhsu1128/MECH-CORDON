// MotionBricks 的來源：地上的受身（失衡快結束時按 QB）——從失衡的蹲姿手撐地往後蹬、落地、回到戰鬥站姿。
// 格式同 collapse.js：角度用度、drop 是舊尺度的公尺（往下壓），t＝進度 0～1；root＝[往前, 往右, 轉向]（人體尺度的公尺）。
// 動作工坊：node scripts/motion.js new ukemiUp --keys=scripts/mb-src/ukemi.js:ukemiUp → gen → check → out --game=ukemiUp
const K = (t, p, root) => ({ t, e: 'io', p, ...(root ? { root } : {}) });
const leg = (s, th, kn, ab = 0) => ({
  ['thigh' + s]: [th, 0, s === 'R' ? ab : -ab],
  ['knee' + s]: [kn],
  ['foot' + s]: [-(th + kn)],
});
const legs = (r, l) => ({ ...leg('R', ...r), ...leg('L', ...l) });
const arms = (ur, fr, ul, fl) => ({ upR: ur, foreR: [fr, 0], upL: ul, foreL: [fl, 0] });

module.exports = {
  ukemiUp: {
    name: '受身：撐地往後蹬起',
    T: 1.25,
    keys: [
      // 失衡的蹲姿：上身垂著、膝彎
      K(
        0,
        {
          drop: [0.35],
          torso: [-22, 4],
          twist: [4],
          head: [14, 0],
          ...arms([10, 0, 18], 30, [10, 0, -18], 30),
          ...legs([38, -72, 6], [22, -62, 6]),
        },
        [0, 0, 0],
      ),
      // 壓到最低、左手往後下撐地
      K(
        0.3,
        {
          drop: [0.62],
          torso: [-10, -6],
          twist: [-8],
          head: [6, 0],
          ...arms([-20, 0, 30], 40, [40, 0, -20], 10),
          ...legs([55, -110, 8], [40, -105, 8]),
        },
        [-0.25, 0, 0],
      ),
      // 往後蹬：腿伸直、上身後仰
      K(
        0.55,
        {
          drop: [0.05],
          torso: [12, 0],
          twist: [0],
          head: [-6, 0],
          ...arms([-30, 0, 34], 30, [-25, 0, -34], 30),
          ...legs([10, -12, 6], [-6, -18, 6]),
        },
        [-1.0, 0, 0],
      ),
      // 落地：蹲低吸收
      K(
        0.78,
        {
          drop: [0.42],
          torso: [-14, 0],
          twist: [0],
          head: [8, 0],
          ...arms([0, 0, 26], 50, [0, 0, -26], 50),
          ...legs([42, -78, 8], [32, -70, 8]),
        },
        [-1.5, 0, 0],
      ),
      // 戰鬥站姿
      K(
        1,
        {
          drop: [0.06],
          torso: [-4, 0],
          twist: [0],
          head: [0, 0],
          ...arms([20, 0, 22], 66, [20, 0, -22], 66),
          ...legs([6, -14, 4], [6, -14, 4]),
        },
        [-1.6, 0, 0],
      ),
    ],
  },
};
