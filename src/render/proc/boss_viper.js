// VIPER 高速突擊機的新模型（Boss 改版的樣板，2026-12-10；docs/boss-remodel-design.md）。
// 做法＝拼裝＋手寫：機身＝四足砲車的核心（左右對稱化）、機腹的主砲＝四足砲擊機的主砲（倒掛，後面的兩支桿變成腹鰭）、
// 翼下的機砲莢艙＝四足砲擊機的手臂砲、引擎艙＝六足砲車的主砲（轉向後面）；機翼、前翼、垂尾、噴嘴、導彈、油壓桿是手寫的。
// 座標：glTF（+Z 正面、+Y 上、+X＝機體的左側），原點＝機身中心（遊戲裡的 torso）；單位和舊模型相同（整台乘 Boss 的倍率）。
import { symmetrizePrims } from '../proc-prims.js';
import { box, cyl, hull, lathe, piston } from './beast_kit.js';
import { kit, pieces, plate, xfAll } from './boss_kit.js';
import { projectEyes } from './head_eyes.js';
import { PROC_SHELLS } from './index.js';

const MAIN = 0,
  SUB = 1,
  JOINT = 2,
  ACC = 3,
  EYE = 4,
  GUN = 6,
  STEEL = 7,
  BURN = 8,
  WAR = 9,
  NAV = 10;
// 感測器的光（橘紅）、玻璃、槍鐵、亮鋼、噴嘴的火光、彈頭、翼尖的航行燈
export const VIPER_COLS = ['#ff5a2a!', '#0e1319', '#3a3d45', '#8d939c', '#ffb060!', '#d8342c', '#ff4030!'];

// 噴嘴的中心（rig 的噴焰用）與主砲的砲口
export const VIPER_NOZ = [
  [1.25, 0.72, -8.45],
  [-1.25, 0.72, -8.45],
];
export const VIPER_MUZZLE = [0, -1.42, 8.8];

// ---------- 機翼（左側，x > 0）----------
const WR = 2.3, // 翼根的 x
  WT = 7.4; // 翼尖的 x
const wy = (x) => 0.15 - (x - WR) * 0.08; // 下反角
const xu = (u) => WR + (WT - WR) * u;
const zle = (u) => 1.6 - 4.8 * u, // 前緣
  zte = (u) => -5.0 + 0.5 * u; // 後緣
const P = (u, v) => [xu(u), zle(u) + (zte(u) - zle(u)) * v];
const quad = (u0, u1, v0, v1) => [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
const off = (d) => (x) => wy(x) + d;

function wing() {
  const out = [];
  // 骨架（深色）：整片
  out.push(plate(JOINT, quad(0, 1, 0.02, 0.98), wy, 0.22, 0.05));
  // 上面的裝甲板：翼展方向三片，中間留縫
  for (const [u0, u1] of [
    [0.03, 0.33],
    [0.36, 0.67],
    [0.7, 0.97],
  ]) {
    out.push(plate(MAIN, quad(u0, u1, 0.1, 0.4), off(0.15), 0.1, 0.035));
    out.push(plate(MAIN, quad(u0, u1, 0.43, 0.68), off(0.15), 0.1, 0.035));
    // 下面
    out.push(plate(SUB, quad(u0, u1, 0.1, 0.68), off(-0.15), 0.08, 0.03));
  }
  // 前緣：內外兩段是裝甲色、中間一段是點綴色
  out.push(plate(MAIN, quad(0.02, 0.34, 0, 0.085), wy, 0.2, 0.07));
  out.push(plate(ACC, quad(0.36, 0.68, 0, 0.085), wy, 0.2, 0.07));
  out.push(plate(MAIN, quad(0.7, 0.98, 0, 0.085), wy, 0.18, 0.06));
  // 襟副翼：兩片，稍微下垂
  out.push(plate(SUB, quad(0.05, 0.48, 0.72, 1.0), off(-0.04), 0.1, 0.035));
  out.push(plate(SUB, quad(0.52, 0.95, 0.72, 1.0), off(-0.04), 0.1, 0.035));
  // 襟副翼的作動筒整流罩（上面三個）
  for (const u of [0.16, 0.5, 0.84]) {
    const [x, z] = P(u, 0.69);
    out.push(box(JOINT, [x, wy(x) + 0.2, z], [0.22, 0.16, 0.9], null, 0.05));
  }
  // 翼刀：中段的垂直小翼
  {
    const [x, z] = P(0.345, 0.12);
    out.push(
      hull(MAIN, [
        [x - 0.04, wy(x) + 0.18, z],
        [x + 0.04, wy(x) + 0.18, z],
        [x - 0.04, wy(x) + 0.18, z - 2.3],
        [x + 0.04, wy(x) + 0.18, z - 2.3],
        [x - 0.02, wy(x) + 0.62, z - 1.0],
        [x + 0.02, wy(x) + 0.62, z - 1.0],
        [x - 0.02, wy(x) + 0.7, z - 2.2],
        [x + 0.02, wy(x) + 0.7, z - 2.2],
      ]),
    );
  }
  // 翼尖：軌條、前端的尖錐、航行燈
  {
    const x = WT + 0.12,
      y = wy(WT);
    out.push(cyl(JOINT, [x, y, zle(1) + 0.5], [x, y, zte(1) - 0.3], 0.17, 8));
    out.push(cyl(STEEL, [x, y, zle(1) + 0.5], [x, y, zle(1) + 1.5], 0.15, 8, false, 0.02));
    out.push(box(NAV, [x + 0.12, y, -3.85], [0.1, 0.12, 1.1], null, 0.03));
    out.push(box(SUB, [x, y, zte(1) - 0.45], [0.42, 0.1, 0.5], null, 0.03));
  }
  // 翼根的關節：軸沿前後的圓筒＋外罩
  out.push(cyl(JOINT, [WR - 0.05, 0.15, -3.9], [WR - 0.05, 0.15, 0.9], 0.36, 12));
  out.push(cyl(SUB, [WR - 0.05, 0.15, 0.9], [WR - 0.05, 0.15, 1.15], 0.27, 12, false, 0.16));
  for (const z of [-3.2, -1.5, 0.2]) out.push(box(MAIN, [WR + 0.2, 0.2, z], [0.7, 0.62, 0.9], null, 0.12));
  // 翼下的導彈：掛架＋彈體＋紅色彈頭＋尾翼
  for (const u of [0.56, 0.8]) {
    const [x, zc] = P(u, 0.5);
    const y = wy(x) - 0.52;
    out.push(box(JOINT, [x, wy(x) - 0.27, zc + 0.1], [0.14, 0.3, 1.3], null, 0.04));
    out.push(
      lathe(
        STEEL,
        [x, y, zc - 1.2],
        [0, 0, 1],
        [
          [0, 0.1],
          [0.08, 0.17],
          [2.0, 0.17],
        ],
        10,
      ),
    );
    out.push(
      lathe(
        WAR,
        [x, y, zc + 0.8],
        [0, 0, 1],
        [
          [0, 0.17],
          [0.3, 0.15],
          [0.52, 0.09],
          [0.62, 0.02],
        ],
        10,
      ),
    );
    for (const r of [45, 135]) out.push(box(GUN, [x, y, zc - 0.95], [0.02, 0.62, 0.42], [0, 0, r]));
  }
  // 翼下的機砲莢艙（四足砲擊機的手臂砲：砲管朝前）＋掛架
  out.push(
    kit(PROC_SHELLS.quadcannon.prims.r_fore, { s: 0.5, rot: [-90, 0, 0], pos: [4.3, wy(3.9) - 0.82, -1.3] }),
  );
  out.push(box(JOINT, [3.9, wy(3.9) - 0.3, -1.6], [0.3, 0.4, 1.6], null, 0.06));
  return out;
}

// ---------- 機身 ----------
function body() {
  const out = [];
  // 機身：四足砲車的核心（座艙窗、感測圓頂、兩側的進氣艙），以機體右側為準左右對稱
  const fus = kit(symmetrizePrims(PROC_SHELLS.quadcart.prims.core, -1), { s: 0.85, pos: [0, -1.35, 0.3] });
  out.push(fus);
  // 眼睛：機首上面兩塊深色面板上各一道斜的發光細縫（從斜上方投影，只貼在深色的面上；內側在前＝兇狠的眼神）
  out.push(
    ...projectEyes(
      [fus],
      [
        [
          [0.2, -2.4],
          [1.6, -1.45],
          [1.6, -1.0],
          [0.2, -1.95],
        ],
      ],
      { dir: [0, 1, 0.2], slots: [JOINT], minFacing: 0.25 },
    ),
  );
  // 引擎艙：六足砲車的主砲轉向後面，左右各一
  out.push(
    kit(PROC_SHELLS.hexcart.prims.head, { s: 1.45, rot: [0, 180, 0], pos: [1.25, 0.9, -3.4], mir: true }),
  );
  for (const s of [1, -1]) {
    const c = [1.25 * s, 0.72, 0];
    // 噴嘴：外環、收斂段、八片噴嘴瓣、裡面的火光
    out.push(
      lathe(
        JOINT,
        [c[0], c[1], -7.75],
        [0, 0, -1],
        [
          [0, 0.74],
          [0.25, 0.76],
          [0.4, 0.66],
          [0.85, 0.56],
        ],
        14,
      ),
    );
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * 360;
      const r = 0.62,
        ar = (a * Math.PI) / 180;
      out.push(
        box(
          SUB,
          [c[0] + Math.cos(ar) * r, c[1] + Math.sin(ar) * r, -8.42],
          [0.09, 0.44, 0.7],
          [0, 0, a - 90],
          0.025,
        ),
      );
    }
    out.push(cyl(BURN, [c[0], c[1], -8.5], [c[0], c[1], -8.62], 0.5, 14));
    // 引擎艙上的散熱片
    for (const z of [-4.6, -5.2, -5.8, -6.4])
      out.push(box(GUN, [c[0], 1.56, z], [0.7, 0.06, 0.34], [-18, 0, 0], 0.015));
  }
  // 外傾的雙垂尾：骨架＋兩片裝甲板＋尖端的點綴色
  for (const s of [1, -1]) {
    const fin = [];
    const yf = () => 0;
    const Q = (h, z) => [h, z];
    fin.push(plate(JOINT, [Q(0, -4.3), Q(2.5, -7.0), Q(2.5, -8.2), Q(0, -7.7)], yf, 0.14, 0.04));
    fin.push(
      plate(MAIN, [Q(0.1, -4.75), Q(1.15, -5.85), Q(1.15, -7.75), Q(0.1, -7.55)], () => 0.09, 0.07, 0.03),
    );
    fin.push(
      plate(MAIN, [Q(1.25, -5.95), Q(2.0, -6.75), Q(2.0, -7.95), Q(1.25, -7.8)], () => 0.09, 0.07, 0.03),
    );
    fin.push(
      plate(MAIN, [Q(0.1, -4.75), Q(1.15, -5.85), Q(1.15, -7.75), Q(0.1, -7.55)], () => -0.09, 0.07, 0.03),
    );
    fin.push(
      plate(MAIN, [Q(1.25, -5.95), Q(2.0, -6.75), Q(2.0, -7.95), Q(1.25, -7.8)], () => -0.09, 0.07, 0.03),
    );
    fin.push(plate(ACC, [Q(2.08, -6.85), Q(2.5, -7.05), Q(2.5, -8.15), Q(2.08, -8.0)], () => 0, 0.18, 0.05));
    // 板在 XZ 平面（x＝高度）→ 繞 Z 轉成直立、外傾 24°
    out.push(...xfAll(fin, [0, 0, s > 0 ? 66 : 114], [1.5 * s, 1.55, 0]));
    // 垂尾的基座
    out.push(box(JOINT, [1.45 * s, 1.55, -6.0], [0.5, 0.34, 3.0], null, 0.08));
  }
  // 前翼
  for (const s of [1, -1]) {
    const pl = [
      [1.7, 4.1],
      [3.7, 2.95],
      [3.7, 2.55],
      [1.7, 2.5],
    ].map(([x, z]) => [x * s, z]);
    if (s < 0) pl.reverse();
    out.push(plate(MAIN, pl, (x) => -0.1 - Math.abs(x) * 0.05, 0.12, 0.04));
    out.push(cyl(JOINT, [1.3 * s, -0.17, 3.2], [1.9 * s, -0.2, 3.2], 0.2, 10));
  }
  // 翼根的油壓桿（機身 → 機翼上面），左右各兩支
  for (const s of [1, -1])
    for (const z of [-0.5, -2.7])
      out.push(...piston(STEEL, GUN, [1.9 * s, 1.15, z], [3.5 * s, wy(3.5) + 0.22, z - 0.2], 0.08));
  // 背上的天線與資料鏈的刀型天線
  out.push(cyl(GUN, [0.5, 1.9, -1.2], [0.6, 3.2, -1.9], 0.035, 5, false, 0.015));
  out.push(
    hull(SUB, [
      [-0.03, 1.8, -2.6],
      [0.03, 1.8, -2.6],
      [-0.03, 1.8, -3.5],
      [0.03, 1.8, -3.5],
      [-0.015, 2.45, -3.3],
      [0.015, 2.45, -3.3],
      [-0.015, 2.45, -3.6],
      [0.015, 2.45, -3.6],
    ]),
  );
  return out;
}

// 機腹的主砲：四足砲擊機的主砲倒掛（後面的兩支桿朝斜下後方＝腹鰭）＋兩個吊架
function gun() {
  const out = [];
  out.push(kit(PROC_SHELLS.quadcannon.prims.head, { s: 0.6, rot: [0, 0, 180], pos: [0, -1.25, 3.4] }));
  for (const z of [1.2, 3.0]) out.push(box(JOINT, [0, -1.25, z], [0.5, 0.36, 0.6], null, 0.08));
  return out;
}

let DEF = null;
export function viperDef() {
  if (DEF) return DEF;
  const A = pieces();
  A.add('body', null, [0, 0, 0], body());
  A.add('gun', 'body', [0, -1.25, 2.0], gun());
  A.pair('wing_l', 'wing_r', 'body', [WR, 0.15, -1.5], wing());
  return (DEF = A.done(VIPER_COLS, 'viper'));
}
