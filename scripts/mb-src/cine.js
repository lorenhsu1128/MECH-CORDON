// MotionBricks 的來源：過場動畫的人形機甲（docs/motion-workshop-design.md 第 10 節的第 4 期）。
// 格式同 collapse.js：角度用度、drop 是舊尺度的公尺（往下壓），t＝進度 0～1。
// 腿：thigh 正值＝往前抬，knee 負值＝彎；foot 自動保持腳掌平（−(大腿＋膝)）。torso[0] 負值＝前傾。
const K = (t, p) => ({ t, e: 'io', p });
const leg = (s, th, kn, ab = 0) => ({
  ['thigh' + s]: [th, 0, s === 'R' ? ab : -ab],
  ['knee' + s]: [kn],
  ['foot' + s]: [-(th + kn)],
});
const legs = (r, l) => ({ ...leg('R', ...r), ...leg('L', ...l) });
const arms = (ur, fr, ul, fl) => ({ upR: ur, foreR: [fr, 0], upL: ul, foreL: [fl, 0] });
const STAND = {
  drop: [0.04],
  torso: [-3, 0],
  twist: [0],
  head: [0, 0],
  ...arms([20, 0, 22], 66, [20, 0, -22], 66),
  ...legs([5, -12, 5], [5, -12, 5]),
};

module.exports = {
  // 序章：墜落之後從坑裡站起來（3.2 秒）：左膝跪地、右手撐著地、頭垂著 → 頭抬起來 → 右手推地、右腳踩實 →
  // 左腳收回來、身體往上 → 站直、手回到持槍
  cineRise: {
    name: '過場：從跪地站起來',
    T: 3.2,
    keys: [
      K(0, {
        drop: [0.78],
        torso: [-34, 4],
        twist: [-4],
        head: [30, 0],
        ...arms([70, 0, 14], 10, [10, 0, -24], 40),
        ...legs([70, -100, 8], [-8, -112, 6]),
      }),
      K(0.25, {
        drop: [0.74],
        torso: [-28, 4],
        twist: [-4],
        head: [-6, 0],
        ...arms([66, 0, 14], 14, [12, 0, -24], 44),
        ...legs([70, -100, 8], [-6, -110, 6]),
      }),
      K(0.5, {
        drop: [0.5],
        torso: [-30, 2],
        twist: [-2],
        head: [-4, 0],
        ...arms([40, 0, 18], 30, [14, 0, -24], 50),
        ...legs([60, -80, 8], [20, -95, 6]),
      }),
      K(0.75, {
        drop: [0.2],
        torso: [-14, 0],
        twist: [0],
        head: [-2, 0],
        ...arms([22, 0, 20], 56, [18, 0, -22], 60),
        ...legs([24, -38, 6], [16, -34, 6]),
      }),
      K(1, STAND),
    ],
  },
};
