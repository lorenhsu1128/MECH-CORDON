// ============================================================
//  MECH BUILDER v3 — 硬表面分層裝甲 / 面板法線貼圖 / 墨線描邊 / 貼花
// ============================================================
import { rnd, rndi } from '../core/math.js';

function makeWearTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = '#d4d4d4';
  x.fillRect(0, 0, 256, 256);
  const img = x.getImageData(0, 0, 256, 256),
    d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const n = 200 + Math.random() * 55;
    d[i] = d[i + 1] = d[i + 2] = n;
  }
  x.putImageData(img, 0, 0);
  x.globalAlpha = 0.35;
  for (let i = 0; i < 90; i++) {
    x.strokeStyle = Math.random() < 0.5 ? '#5a5a5a' : '#f8f8f8';
    x.lineWidth = rnd(0.5, 1.5);
    x.beginPath();
    const sx = rnd(0, 256),
      sy = rnd(0, 256);
    x.moveTo(sx, sy);
    x.lineTo(sx + rnd(-30, 30), sy + rnd(-30, 30));
    x.stroke();
  }
  for (let i = 0; i < 50; i++) {
    x.fillStyle = 'rgba(50,42,34,' + rnd(0.05, 0.3) + ')';
    x.beginPath();
    x.arc(rnd(0, 256), rnd(0, 256), rnd(3, 28), 0, 7);
    x.fill();
  }
  // edge grime along panel borders
  x.globalAlpha = 1;
  x.strokeStyle = 'rgba(30,30,30,.55)';
  x.lineWidth = 2;
  x.strokeRect(2, 2, 252, 252);
  x.strokeStyle = 'rgba(255,255,255,.35)';
  x.lineWidth = 1;
  x.strokeRect(5, 5, 246, 246);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// panel-line normal map: bevelled rectangles + rivets + grooves
function makePanelNormal() {
  const S = 512;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const x = c.getContext('2d');
  x.fillStyle = 'rgb(128,128,255)';
  x.fillRect(0, 0, S, S);
  const bevel = (px, py, w, h, t) => {
    x.fillStyle = 'rgb(128,' + (128 + 62) + ',255)';
    x.fillRect(px, py, w, t);
    x.fillStyle = 'rgb(128,' + (128 - 62) + ',255)';
    x.fillRect(px, py + h - t, w, t);
    x.fillStyle = 'rgb(' + (128 - 62) + ',128,255)';
    x.fillRect(px, py, t, h);
    x.fillStyle = 'rgb(' + (128 + 62) + ',128,255)';
    x.fillRect(px + w - t, py, t, h);
  };
  // outer bevel of the whole tile (every face gets an edge highlight)
  bevel(0, 0, S, S, 7);
  // a few inset panels
  const panels = [
    [40, 40, 200, 150],
    [280, 60, 190, 120],
    [60, 230, 150, 220],
    [250, 220, 220, 110],
    [260, 360, 200, 110],
  ];
  for (const [px, py, w, h] of panels) {
    x.fillStyle = 'rgb(128,128,255)';
    x.fillRect(px, py, w, h);
    bevel(px, py, w, h, 4);
    x.fillStyle = 'rgba(128,128,255,1)';
  }
  // grooves (thin line pairs)
  x.lineWidth = 2;
  for (let i = 0; i < 14; i++) {
    const sx = rnd(20, S - 20),
      sy = rnd(20, S - 20),
      L = rnd(40, 160),
      vert = Math.random() < 0.5;
    x.strokeStyle = vert ? 'rgb(96,128,255)' : 'rgb(128,160,255)';
    x.beginPath();
    x.moveTo(sx, sy);
    x.lineTo(vert ? sx : sx + L, vert ? sy + L : sy);
    x.stroke();
    x.strokeStyle = vert ? 'rgb(160,128,255)' : 'rgb(128,96,255)';
    x.beginPath();
    x.moveTo(vert ? sx + 2 : sx, vert ? sy : sy + 2);
    x.lineTo(vert ? sx + 2 : sx + L, vert ? sy + L : sy + 2);
    x.stroke();
  }
  // rivets
  for (let i = 0; i < 60; i++) {
    const rx = rnd(10, S - 10),
      ry = rnd(10, S - 10),
      r = rnd(3, 6);
    const g = x.createRadialGradient(rx - r * 0.4, ry - r * 0.4, 0, rx, ry, r);
    g.addColorStop(0, 'rgb(150,150,255)');
    g.addColorStop(0.6, 'rgb(110,110,255)');
    g.addColorStop(1, 'rgb(128,128,255)');
    x.fillStyle = g;
    x.beginPath();
    x.arc(rx, ry, r, 0, 7);
    x.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}
// decal atlas: 4x2 tiles — warning triangle, number, hazard stripes, unit mark, arrow, "NO STEP", dot code, blank
function makeDecalTexture() {
  const S = 512,
    T = 128;
  const c = document.createElement('canvas');
  c.width = S;
  c.height = 256;
  const x = c.getContext('2d');
  x.clearRect(0, 0, S, 256);
  const tile = (i, fn) => {
    x.save();
    x.translate((i % 4) * T, Math.floor(i / 4) * T);
    fn();
    x.restore();
  };
  tile(0, () => {
    x.fillStyle = '#ffc21a';
    x.beginPath();
    x.moveTo(64, 14);
    x.lineTo(118, 110);
    x.lineTo(10, 110);
    x.closePath();
    x.fill();
    x.fillStyle = '#111';
    x.font = 'bold 64px sans-serif';
    x.textAlign = 'center';
    x.fillText('!', 64, 100);
  });
  tile(1, () => {
    x.fillStyle = '#e8e2d0';
    x.font = 'bold 84px Chakra Petch, sans-serif';
    x.textAlign = 'center';
    x.fillText(String(rndi(10, 99)), 64, 96);
  });
  tile(2, () => {
    x.fillStyle = '#ffc21a';
    x.fillRect(0, 40, 128, 48);
    x.fillStyle = '#111';
    for (let i = -1; i < 8; i++) {
      x.beginPath();
      x.moveTo(i * 24, 88);
      x.lineTo(i * 24 + 16, 88);
      x.lineTo(i * 24 + 40, 40);
      x.lineTo(i * 24 + 24, 40);
      x.closePath();
      x.fill();
    }
  });
  tile(3, () => {
    x.fillStyle = '#e8e2d0';
    x.font = 'bold 46px Chakra Petch, sans-serif';
    x.textAlign = 'center';
    x.fillText('MC', 64, 56);
    x.font = 'bold 26px Chakra Petch, sans-serif';
    x.fillText('MC-01', 64, 96);
    x.fillRect(16, 64, 96, 3);
  });
  tile(4, () => {
    x.fillStyle = '#ff5a2a';
    x.beginPath();
    x.moveTo(20, 64);
    x.lineTo(80, 20);
    x.lineTo(80, 46);
    x.lineTo(112, 46);
    x.lineTo(112, 82);
    x.lineTo(80, 82);
    x.lineTo(80, 108);
    x.closePath();
    x.fill();
  });
  tile(5, () => {
    x.fillStyle = '#e8e2d0';
    x.font = 'bold 34px Chakra Petch, sans-serif';
    x.textAlign = 'center';
    x.fillText('POWER', 64, 58);
    x.font = 'bold 24px Chakra Petch, sans-serif';
    x.fillText('UNIT-5', 64, 92);
    x.fillRect(16, 66, 96, 3);
  });
  tile(6, () => {
    x.fillStyle = '#e8e2d0';
    for (let i = 0; i < 5; i++) {
      x.fillRect(14 + i * 22, 40, 10, 48);
    }
    x.fillStyle = '#ff5a2a';
    x.fillRect(14, 96, 108, 8);
  });
  tile(7, () => {
    x.fillStyle = '#e8e2d0';
    x.font = 'bold 74px Chakra Petch, sans-serif';
    x.textAlign = 'center';
    x.fillText('01', 64, 92);
  });
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
  return t;
}
export let WEAR = null,
  PANEL = null,
  DECAL = null;
// 配色槽位的實際顏色（含未設定時的回退）：程式模型與 GLB 換色共用
export function palColor(pal, slot) {
  switch (slot) {
    case 'main2':
      return pal.main2 || pal.main;
    case 'main3':
      return pal.main3 || pal.main2 || pal.main;
    case 'gun':
      return pal.gun || 0x34373c;
    case 'grey':
      return pal.grey || 0x8a8f95;
    case 'glow':
      return pal.glow || 0x9ff0ff;
    default:
      return pal[slot];
  }
}
export function mechMats(pal) {
  if (!WEAR) {
    WEAR = makeWearTexture();
    PANEL = makePanelNormal();
    DECAL = makeDecalTexture();
  }
  const mk = (color, o) =>
    new THREE.MeshStandardMaterial(
      Object.assign(
        {
          color,
          map: WEAR,
          roughnessMap: WEAR,
          normalMap: PANEL,
          normalScale: new THREE.Vector2(0.55, 0.55),
          roughness: 0.72,
          metalness: 0.38,
          flatShading: true,
        },
        o || {},
      ),
    );
  const M = {
    main: mk(pal.main),
    main2: mk(palColor(pal, 'main2'), { roughness: 0.78 }),
    main3: mk(palColor(pal, 'main3'), { roughness: 0.7, metalness: 0.45 }),
    sub: mk(pal.sub, { metalness: 0.55, roughness: 0.5 }),
    acc: mk(pal.acc, { metalness: 0.3, normalScale: new THREE.Vector2(0.3, 0.3) }),
    joint: new THREE.MeshStandardMaterial({
      color: pal.joint,
      roughness: 0.55,
      metalness: 0.75,
      flatShading: true,
    }),
    gun: new THREE.MeshStandardMaterial({
      color: palColor(pal, 'gun'),
      roughness: 0.5,
      metalness: 0.7,
      flatShading: true,
      map: WEAR,
      normalMap: PANEL,
      normalScale: new THREE.Vector2(0.4, 0.4),
    }),
    grey: mk(palColor(pal, 'grey'), { roughness: 0.7, metalness: 0.35 }),
    visor: new THREE.MeshStandardMaterial({
      color: pal.visor,
      emissive: pal.visor,
      emissiveIntensity: 2.2,
      roughness: 0.3,
    }),
    lens: new THREE.MeshStandardMaterial({ color: 0x222a33, roughness: 0.15, metalness: 0.9 }),
    rubber: new THREE.MeshStandardMaterial({
      color: 0x1c1e21,
      roughness: 0.95,
      metalness: 0.05,
      flatShading: true,
    }),
  };
  for (const k in M) M[k].name = k; // 材質名稱＝配色槽位（匯出 GLB 範本時保留）
  return M;
}
// 玩家機甲可選的配色（機甲庫的「機體配色」，存檔的 mechPal；第一個是預設）
export const MECH_COLORS = [
  ['white', '白（預設）'],
  ['player', '橄欖綠'],
  ['ally', '綠'],
  ['enemy', '沙灰'],
  ['p3', '橘'],
  ['p4', '紫'],
  ['castron', '棕'],
];
// 機獸的配色提案（2026-11-19；docs/beast-design.md 的「配色」）：編號＝基礎色（十位：1 黑、2 深灰、3 淺灰、4 白）＋點綴色（個位：敵對 AC 用的顏色）
export const BEAST_BASES = {
  1: { name: '黑', main: 0x24262b, main2: 0x1b1d21, main3: 0x30333a, sub: 0x45484f, joint: 0x101114 },
  2: { name: '深灰', main: 0x474b53, main2: 0x383b42, main3: 0x565a63, sub: 0x1d1f23, joint: 0x15161a },
  3: { name: '淺灰', main: 0x959aa3, main2: 0x7b808a, main3: 0xa9adb5, sub: 0x2e3138, joint: 0x1c1d21 },
  4: { name: '白', main: 0xc9ccd2, main2: 0xadb1b9, main3: 0xd9dbe0, sub: 0x363a42, joint: 0x1e2025 },
};
export const BEAST_ACCENTS = {
  1: { name: '紅', from: 'LONGSHOT', acc: 0xd83030 },
  2: { name: '黃', from: 'BERSERKER', acc: 0xf0d040 },
  3: { name: '藍', from: 'RAIN', acc: 0x2f7bd9 },
  4: { name: '橘', from: 'BASTION', acc: 0xe87a20 },
  5: { name: '青', from: 'NIGHTFALL', acc: 0x60d0ff },
  6: { name: '紫', from: 'BRANT', acc: 0xc080ff },
  7: { name: '青綠', from: 'MARSH', acc: 0x20c8b8 },
  8: { name: '金', from: 'ZENITH', acc: 0xd8b040 },
};
export const beastPal = (n) => {
  const b = BEAST_BASES[Math.floor(n / 10)],
    a = BEAST_ACCENTS[n % 10];
  return { ...b, acc: a.acc, visor: a.acc, glow: a.acc };
};
// 八隻機獸定案的配色編號（2026-11-19 使用者定案；有兩個候選的與猛禽由 Claude 挑）
export const BEAST_PALS = {
  scorpion: 12,
  turtle: 27,
  tiger: 35,
  gorilla: 14,
  raptor: 33,
  mantis: 46,
  bear: 21,
  lion: 48,
};
export const PALETTES = {
  // 內建的玩家預設機甲的原色（src/assets/player-mech/ 的色槽 × 灰階貼圖 ≈ 原本的彩色貼圖）
  white: {
    main: 0xa8afbb,
    main2: 0x878f9c,
    main3: 0xc0c3cc,
    sub: 0x333741,
    acc: 0x87551e,
    joint: 0x1a1c21,
    visor: 0x5fc8ff,
    glow: 0x7fe8ff,
  },
  player: {
    main: 0x4b5a3f,
    main2: 0x2b3a5c,
    main3: 0x5d6c4d,
    sub: 0x1e2430,
    acc: 0xe0b23c,
    joint: 0x2a2d33,
    visor: 0xff3020,
    glow: 0x7fe8ff,
  },
  enemy: {
    main: 0x8a8a76,
    main2: 0x6c6b5a,
    main3: 0x9c9d88,
    sub: 0x3b3c36,
    acc: 0xc26a2d,
    joint: 0x2a2c2c,
    visor: 0xff5040,
    glow: 0xffa050,
  },
  longshot: {
    main: 0x3a3d44,
    main2: 0x2a2c32,
    main3: 0x4a4e58,
    sub: 0x1b1c20,
    acc: 0xd83030,
    joint: 0x232426,
    visor: 0xff2020,
    glow: 0xff5050,
  },
  berserker: {
    main: 0x8a1a22,
    main2: 0x5e1016,
    main3: 0xa4262f,
    sub: 0x1a1214,
    acc: 0xf0d040,
    joint: 0x201c1c,
    visor: 0xffd040,
    glow: 0xff6030,
  },
  rain: {
    main: 0xe4e6ea,
    main2: 0xbfc4cc,
    main3: 0xf4f5f7,
    sub: 0x2b3a52,
    acc: 0x2f7bd9,
    joint: 0x2a2d33,
    visor: 0x50c0ff,
    glow: 0x8fd8ff,
  },
  bastion: {
    main: 0x5a6238,
    main2: 0x444b2a,
    main3: 0x6c7546,
    sub: 0x2a2d20,
    acc: 0xe87a20,
    joint: 0x232522,
    visor: 0xffa040,
    glow: 0xffa050,
  },
  duelist: {
    main: 0x4a2d7a,
    main2: 0x35205a,
    main3: 0x5d3d96,
    sub: 0x1c1626,
    acc: 0xc8ccd6,
    joint: 0x26242c,
    visor: 0xd070ff,
    glow: 0xe090ff,
  },
  gravel: {
    main: 0x6b5a3a,
    main2: 0x4a3f2a,
    main3: 0x84704a,
    sub: 0x2a241c,
    acc: 0xe0c060,
    joint: 0x232222,
    visor: 0xffa040,
    glow: 0xffb060,
  },
  nightfall: {
    main: 0x1f2a44,
    main2: 0x152036,
    main3: 0x2c3b5c,
    sub: 0x0f1420,
    acc: 0x60d0ff,
    joint: 0x1c2028,
    visor: 0x80e0ff,
    glow: 0x90e8ff,
  },
  hornet: {
    main: 0xd8b020,
    main2: 0x2a2622,
    main3: 0xf0c830,
    sub: 0x1c1a16,
    acc: 0x202020,
    joint: 0x26241f,
    visor: 0xff8020,
    glow: 0xffc040,
  },
  // 主題專屬敵人與專屬 AC（data/foes.js）
  scav: {
    main: 0x7a5a3e,
    main2: 0x5a4434,
    main3: 0x8c7050,
    sub: 0x3a2e26,
    acc: 0xc8702a,
    joint: 0x2a2420,
    visor: 0xffb060,
    glow: 0xffa050,
  },
  // 宿敵 AC 的配色照立繪的服裝（2026-11-15）；和雜兵或其他 AC 共用名稱的另開一組
  whiteout_ace: {
    main: 0x3e465c,
    main2: 0x2a3040,
    main3: 0xe8ecf0,
    sub: 0x8a9098,
    acc: 0x7fb8e8,
    joint: 0x262c38,
    visor: 0x9fd8ff,
    glow: 0x9fd8ff,
  },
  specimen_ace: {
    main: 0xe4e4e8,
    main2: 0x2c2c30,
    main3: 0xffffff,
    sub: 0x1a1a1e,
    acc: 0xd02a2a,
    joint: 0x222226,
    visor: 0xff3030,
    glow: 0xff3030,
  },
  kestrel: {
    main: 0xe07a28,
    main2: 0x2c2c30,
    main3: 0xf0a050,
    sub: 0x1e1e20,
    acc: 0xe8e8e0,
    joint: 0x242426,
    visor: 0xff9a40,
    glow: 0xff9a40,
  },
  brant: {
    main: 0x7a3ab0,
    main2: 0x2c2632,
    main3: 0xa060d8,
    sub: 0x1a161e,
    acc: 0xc080ff,
    joint: 0x262230,
    visor: 0xd090ff,
    glow: 0xc080ff,
  },
  rust: {
    main: 0x6e6a60,
    main2: 0x4e4e36,
    main3: 0x8a8478,
    sub: 0x2a2824,
    acc: 0xd8502a,
    joint: 0x2a2622,
    visor: 0xff7a30,
    glow: 0xff7a30,
  },
  yard: {
    main: 0xd8a020,
    main2: 0x3a3e44,
    main3: 0xe8c050,
    sub: 0x2a2c30,
    acc: 0x2b4fb0,
    joint: 0x26282c,
    visor: 0xffb040,
    glow: 0xffc060,
  },
  orbitbot: {
    main: 0xe6e8ea,
    main2: 0xd8a020,
    main3: 0xffffff,
    sub: 0x2a2e34,
    acc: 0x1d3a6a,
    joint: 0x262a30,
    visor: 0x9fe8ff,
    glow: 0x9fe8ff,
  },
  zenith: {
    main: 0xeef0f2,
    main2: 0x3a3e46,
    main3: 0xffffff,
    sub: 0x22262c,
    acc: 0xd8b040,
    joint: 0x262a30,
    visor: 0xffc040,
    glow: 0xffd060,
  },
  xylemdrone: {
    main: 0xd8dce0,
    main2: 0x5aa0d0,
    main3: 0xf0f4f8,
    sub: 0x2a3038,
    acc: 0x3a7ab0,
    joint: 0x262c34,
    visor: 0x60e0ff,
    glow: 0x60e0ff,
  },
  // 第 8 章的專屬 AC KEEL（方舟的守衛：深灰的船殼、警示紅）
  keel: {
    main: 0x3a3638,
    main2: 0x242224,
    main3: 0xb02a2a,
    sub: 0x161416,
    acc: 0xe8e4e0,
    joint: 0x2a2628,
    visor: 0xff3a30,
    glow: 0xff3a30,
  },
  // 第 7 章的專屬 AC KILN（熔爐的守衛：焦黑的裝甲、熔融的橘色）
  kiln: {
    main: 0x38343a,
    main2: 0x242226,
    main3: 0x585258,
    sub: 0x161418,
    acc: 0xff7a20,
    joint: 0x262428,
    visor: 0xffa040,
    glow: 0xff7a20,
  },
  // 過場特寫用（KEEL／KILN 的配色太深，色彩管理下近景整台變黑）：同色相、亮一階
  keel_lit: {
    main: 0x6a6468,
    main2: 0x4a4648,
    main3: 0xc83a34,
    sub: 0x2e2a2c,
    acc: 0xf0ece8,
    joint: 0x46424a,
    visor: 0xff3a30,
    glow: 0xff3a30,
  },
  kiln_lit: {
    main: 0x6a646c,
    main2: 0x4a464e,
    main3: 0x8a8288,
    sub: 0x2e2a30,
    acc: 0xff7a20,
    joint: 0x46424a,
    visor: 0xffa040,
    glow: 0xff7a20,
  },
  undertow: {
    main: 0x2a9a90,
    main2: 0x1a5a56,
    main3: 0x48c0b4,
    sub: 0x1e2224,
    acc: 0xe0e0d8,
    joint: 0x1c2224,
    visor: 0x40ffe0,
    glow: 0x40ffe0,
  },
  crawler: {
    main: 0x5a524a,
    main2: 0x3a342e,
    main3: 0x8a7a68,
    sub: 0x221e1a,
    acc: 0xd06a20,
    joint: 0x2a2620,
    visor: 0xffa040,
    glow: 0xffa040,
  },
  spire: {
    main: 0x3c3c42,
    main2: 0x6a6a5e,
    main3: 0x56565c,
    sub: 0x18181a,
    acc: 0xe0b030,
    joint: 0x222226,
    visor: 0xffd040,
    glow: 0xffd040,
  },
  spacemt: {
    main: 0xd8d8d0,
    main2: 0x8a8c90,
    main3: 0xf0f0e8,
    sub: 0x2e3034,
    acc: 0xd85a20,
    joint: 0x2a2c30,
    visor: 0x60c0ff,
    glow: 0x60c0ff,
  },
  countdown: {
    main: 0x3a3a40,
    main2: 0x26262a,
    main3: 0x52525a,
    sub: 0x161618,
    acc: 0xff7a20,
    joint: 0x222226,
    visor: 0xff8a20,
    glow: 0xff7a20,
  },
  specimen: {
    main: 0x8a3a3e,
    main2: 0x4a2226,
    main3: 0xc8686a,
    sub: 0x241416,
    acc: 0xff3a30,
    joint: 0x2a1a1c,
    visor: 0xff5040,
    glow: 0xff3a30,
  },
  snowcamo: {
    main: 0xd8dee4,
    main2: 0x8a96a2,
    main3: 0xeef2f6,
    sub: 0x3a4048,
    acc: 0xc8322a,
    joint: 0x2a3038,
    visor: 0xff6040,
    glow: 0xffa060,
  },
  whiteout: {
    main: 0xe8eef4,
    main2: 0xa8b4c0,
    main3: 0xffffff,
    sub: 0x2e343c,
    acc: 0x7fb8e8,
    joint: 0x262c34,
    visor: 0x9fd8ff,
    glow: 0x9fd8ff,
  },
  toxic: {
    main: 0x5a6a3a,
    main2: 0x3a4228,
    main3: 0x8a9a4a,
    sub: 0x22281a,
    acc: 0xb0d030,
    joint: 0x242a1e,
    visor: 0x9aff40,
    glow: 0x9aff40,
  },
  marsh: {
    main: 0x3a4244,
    main2: 0x24292a,
    main3: 0x56605f,
    sub: 0x141818,
    acc: 0x20c8b8,
    joint: 0x1c2020,
    visor: 0x40ffd8,
    glow: 0x40ffd8,
  },
  sluice: {
    main: 0x3e4e66,
    main2: 0x2a3448,
    main3: 0x5e6e84,
    sub: 0x1a2030,
    acc: 0xe8eef4,
    joint: 0x1e2430,
    visor: 0x9fd8ff,
    glow: 0x9fd8ff,
  },
  stevedore: {
    main: 0xf09a20,
    main2: 0x2e2e30,
    main3: 0xf4c060,
    sub: 0x1e1e20,
    acc: 0xe8e8e0,
    joint: 0x242426,
    visor: 0xff8a20,
    glow: 0xffa030,
  },
  sirocco: {
    main: 0xd8c8a8,
    main2: 0x9c8a68,
    main3: 0xece0c4,
    sub: 0x2e4a6a,
    acc: 0x3a78b0,
    joint: 0x2a2824,
    visor: 0xffd060,
    glow: 0xffd060,
  },
  prospector: {
    main: 0x8a8a88,
    main2: 0x5a5a5a,
    main3: 0xd8d8d4,
    sub: 0x222224,
    acc: 0xc8c8cc,
    joint: 0x262626,
    visor: 0xd0e0ff,
    glow: 0xc0d8ff,
  },
  piledriver: {
    main: 0x7a7a7a,
    main2: 0x5a5a5a,
    main3: 0x909090,
    sub: 0x262626,
    acc: 0xff5020,
    joint: 0x202020,
    visor: 0xff3020,
    glow: 0xff7040,
  },
  volker: {
    main: 0x3f4a3a,
    main2: 0x2c3428,
    main3: 0x52604a,
    sub: 0x1e221c,
    acc: 0xc8c0a0,
    joint: 0x232522,
    visor: 0xffb040,
    glow: 0xffb060,
  },
  helios: {
    main: 0x3a3f47,
    main2: 0x2b2f36,
    main3: 0x4a5058,
    sub: 0x1c1e22,
    acc: 0xff6a2a,
    joint: 0x232426,
    visor: 0xff3020,
    glow: 0xff6040,
  },
  vehicle: {
    main: 0x6b6f5a,
    main2: 0x565a48,
    main3: 0x7d8169,
    sub: 0x2c2e26,
    acc: 0xc9a03a,
    joint: 0x232522,
    visor: 0xff5040,
    glow: 0xffb060,
  },
  kami: {
    main: 0xb03a2a,
    main2: 0x8a2a1e,
    main3: 0xc8503c,
    sub: 0x2a1a18,
    acc: 0xffd040,
    joint: 0x232222,
    visor: 0xffff60,
    glow: 0xff8030,
  },
  ac: {
    main: 0x6f6a60,
    main2: 0x55514a,
    main3: 0x84806f,
    sub: 0x2b2926,
    acc: 0xd9b25c,
    joint: 0x262828,
    visor: 0xff8040,
    glow: 0xffc060,
  },
  mt: {
    main: 0x9ea08c,
    main2: 0x7f8270,
    main3: 0xb0b29c,
    sub: 0x43463f,
    acc: 0xd8a437,
    joint: 0x2a2c2a,
    visor: 0xff6040,
    glow: 0xffb060,
  },
  p3: {
    main: 0x9a5a2a,
    main2: 0x7a4520,
    main3: 0xb56c34,
    sub: 0x2a1e18,
    acc: 0xffd070,
    joint: 0x2a2626,
    visor: 0xffb060,
    glow: 0xffc080,
  },
  p4: {
    main: 0x5a3a8a,
    main2: 0x452c6a,
    main3: 0x6f4aa6,
    sub: 0x1e1826,
    acc: 0xd0c0ff,
    joint: 0x26242c,
    visor: 0xd070ff,
    glow: 0xe0a0ff,
  },
  // 委託方的配色（過場動畫的陣營介紹；data/story.js 的 FACTIONS 色）
  castron: {
    main: 0x8a6a3a,
    main2: 0x5e4626,
    main3: 0xa07a40,
    sub: 0x2a241c,
    acc: 0xd8903a,
    joint: 0x2a2620,
    visor: 0xffa040,
    glow: 0xffb060,
  },
  aetheric: {
    main: 0xc8d2dc,
    main2: 0x8a96a4,
    main3: 0xe0e6ec,
    sub: 0x1e2632,
    acc: 0x5ab8ff,
    joint: 0x262c34,
    visor: 0x5ab8ff,
    glow: 0x8fd8ff,
  },
  veerwell: {
    main: 0x3a4a34,
    main2: 0x26321f,
    main3: 0x4c5e44,
    sub: 0x1a1e18,
    acc: 0x9be070,
    joint: 0x22261f,
    visor: 0xb0ff80,
    glow: 0xc8ff9a,
  },
  // 聖域互助同盟：褪色米白、灰褐、淺米、深底、鏽紅、暖色燈（不用黃色）
  sancta: {
    main: 0xa89c7e,
    main2: 0x5e5848,
    main3: 0xc0b494,
    sub: 0x2a2620,
    acc: 0x9a4a32,
    joint: 0x2a2620,
    visor: 0xffd890,
    glow: 0xffd890,
  },
  ally: {
    main: 0x3f7f5a,
    main2: 0x2e5f44,
    main3: 0x4f966a,
    sub: 0x1c2620,
    acc: 0xe8d08a,
    joint: 0x262a28,
    visor: 0x80ffb0,
    glow: 0x9fffc8,
  },
  boss: {
    main: 0x4a2a2e,
    main2: 0x321c20,
    main3: 0x5e3238,
    sub: 0x1c1416,
    acc: 0xff6a2a,
    joint: 0x201c1c,
    visor: 0xff3020,
    glow: 0xff6040,
  },
  heavy: {
    main: 0x4d5b4a,
    main2: 0x3a4638,
    main3: 0x5f6d5b,
    sub: 0x252a24,
    acc: 0xe86a1e,
    joint: 0x222522,
    visor: 0xffb040,
    glow: 0xffa050,
  },
  // 支援型敵人（修理無人機、護盾產生器）：淺灰＋綠
  support: {
    main: 0xb4b8b0,
    main2: 0x8e948c,
    main3: 0xc8ccc2,
    sub: 0x3a403a,
    acc: 0x3ccf6a,
    joint: 0x2a2e2a,
    visor: 0x60ff9a,
    glow: 0x7dffb0,
  },
  // 鑽地蟲：沙土色＋橘色感測器
  worm: {
    main: 0x8a7458,
    main2: 0x5e4c38,
    main3: 0x9e8668,
    sub: 0x2e261e,
    acc: 0xc8743a,
    joint: 0x2a241e,
    visor: 0xff8a2a,
    glow: 0xffa050,
  },
  // 電磁狩獵機：黑＋電藍
  hunter: {
    main: 0x24282e,
    main2: 0x181b20,
    main3: 0x343a42,
    sub: 0x0e1014,
    acc: 0x3aa8ff,
    joint: 0x1a1c20,
    visor: 0x60c8ff,
    glow: 0x7fd8ff,
  },
  // 指揮官 MT：深藍＋金
  command: {
    main: 0x2c3448,
    main2: 0x1e2434,
    main3: 0x3c4660,
    sub: 0x15181f,
    acc: 0xf0c040,
    joint: 0x1c1e24,
    visor: 0xffd060,
    glow: 0xffc860,
  },
  // 複製 AC：鏡面般的銀灰（適應裝甲依傷害類型發出不同顏色的光）
  mirror: {
    main: 0x9aa0aa,
    main2: 0x6c727c,
    main3: 0xb4bac4,
    sub: 0x2a2e34,
    acc: 0xe8eef8,
    joint: 0x24272c,
    visor: 0xffffff,
    glow: 0xd8e8ff,
  },
  // 光學迷彩電戰機：暗紫＋青
  phantom: {
    main: 0x3a3448,
    main2: 0x282334,
    main3: 0x4a4460,
    sub: 0x15131c,
    acc: 0x40f0e0,
    joint: 0x1c1a22,
    visor: 0x60fff0,
    glow: 0x80fff0,
  },
  // 浮游砲指揮機：白＋金
  seraph: {
    main: 0xd8d4c8,
    main2: 0xb0aca0,
    main3: 0xe8e4d8,
    sub: 0x3a3830,
    acc: 0xf0b030,
    joint: 0x2c2a26,
    visor: 0x60d0ff,
    glow: 0xffd070,
  },
  // 三機合體：紅＋黑
  trinity: {
    main: 0x9a2a24,
    main2: 0x2a2a2e,
    main3: 0xb83a30,
    sub: 0x18181a,
    acc: 0xf0d040,
    joint: 0x202022,
    visor: 0x60ff80,
    glow: 0xff7040,
  },
  // 高速突擊機：灰藍迷彩
  viper: {
    main: 0x5a6878,
    main2: 0x3e4a58,
    main3: 0x6e7e90,
    sub: 0x1e242c,
    acc: 0xff4030,
    joint: 0x22262c,
    visor: 0xffa040,
    glow: 0xffa060,
  },
  // 脈衝刃翼：深紅＋珊瑚色光
  ibis: {
    main: 0x5a1c28,
    main2: 0x3a121a,
    main3: 0x702634,
    sub: 0x140a0e,
    acc: 0xff5070,
    joint: 0x1c1014,
    visor: 0xff3060,
    glow: 0xff6080,
  },
  // 熔爐清掃機：鏽蝕的黃黑工程色
  furnace: {
    main: 0x8a6a2a,
    main2: 0x5a4420,
    main3: 0xa07e34,
    sub: 0x241c14,
    acc: 0x1e1e1e,
    joint: 0x2a221a,
    visor: 0xff6a20,
    glow: 0xff8a30,
  },
  // 第 7 章的新 Boss（boss-models4.js）
  anvil: {
    main: 0x4a4440,
    main2: 0x2e2a28,
    main3: 0x7a3a22,
    sub: 0x1a1614,
    acc: 0xd08a20,
    joint: 0x262220,
    visor: 0xff8a30,
    glow: 0xff7a20,
  },
  salamander: {
    main: 0x3a1e18,
    main2: 0x2a1410,
    main3: 0x6a2a18,
    sub: 0x140a08,
    acc: 0xff6a20,
    joint: 0x1e1210,
    visor: 0xffd060,
    glow: 0xff6a20,
  },
  gantry: {
    main: 0xc8a020,
    main2: 0x8a7020,
    main3: 0xd8b030,
    sub: 0x2a2a2a,
    acc: 0x8a2a22,
    joint: 0x3a3a3a,
    visor: 0x80d0ff,
    glow: 0x80d0ff,
  },
  // 第 8 章的新 Boss
  deckgun: {
    main: 0x4a4e54,
    main2: 0x34383e,
    main3: 0x8a2a22,
    sub: 0x1c1e22,
    acc: 0xd8a020,
    joint: 0x2a2c30,
    visor: 0xffb040,
    glow: 0xffb040,
  },
  reactor: {
    main: 0x3a4248,
    main2: 0x262c32,
    main3: 0x5a6670,
    sub: 0x14181c,
    acc: 0x80e0ff,
    joint: 0x22282e,
    visor: 0x80e0ff,
    glow: 0x80e0ff,
  },
  sovereign: {
    main: 0xd8d4c8,
    main2: 0x9a968c,
    main3: 0x2a2c34,
    sub: 0x16181e,
    acc: 0xd8a020,
    joint: 0x30323a,
    visor: 0x80d0ff,
    glow: 0x80d0ff,
  },
};
for (const [k, n] of Object.entries(BEAST_PALS)) PALETTES['beast_' + k] = beastPal(n);
// 逆足步行機的配色：主色（裝甲）＋點綴色，深淺兩階由主色算
function gw(main, acc, joint = 0x33353a) {
  const sh = (k) => {
    const c = [(main >> 16) & 255, (main >> 8) & 255, main & 255].map((v) =>
      Math.max(0, Math.min(255, Math.round(v * k))),
    );
    return (c[0] << 16) | (c[1] << 8) | c[2];
  };
  return { main, main2: sh(0.8), main3: sh(1.14), sub: sh(0.55), acc, joint, visor: acc, glow: acc };
}
// 重裝機甲 MAULER 的五種變化型（data/enemies.js 的 mauler_*）：突擊＝鐵灰藍、砲擊＝沙黃、格鬥＝暗紅、光束＝白與青、導彈＝橄欖綠
Object.assign(PALETTES, {
  // 逆足的步行機（外殼 gunwalker）＝所有種類的步行機（MT；data/enemies.js 的 walker）：裝甲整台同一個色系 main、
  // 機械結構與關節 joint、標示 acc。輕型＝灰白＋黃（來源 GLB 原本的顏色）、重型＝軍綠＋橘、突擊＝紅＋白、榴彈＝沙黃＋紅、
  // 盾牌＝鋼藍＋黃、迫擊砲＝土褐＋青、重踏＝紫灰＋橘、指揮官＝黑＋金
  gw_mt: gw(0xa9aba6, 0xe0b020),
  gw_mth: gw(0x556238, 0xf08a20),
  gw_shot: gw(0x9c3228, 0xf0f0ea),
  gw_gren: gw(0xb0935a, 0xd83a20),
  gw_shield: gw(0x44648a, 0xffc020),
  gw_mortar: gw(0x76604a, 0x40c8f0),
  gw_stomp: gw(0x5c4c70, 0xff8a20),
  gw_cmd: gw(0x2e3036, 0xe8b830, 0x15161a),
  // 組合機體接成敵人的配色（data/foe-mix.js）：每種一組，同一張地圖同色系
  mx_heli: gw(0x5e6468, 0xff5040, 0x1a1c1e),
  mx_drop: gw(0x4a4e54, 0xff7a20, 0x17181a),
  mx_junk: gw(0x7c5a40, 0xd8a020, 0x241d18),
  mx_sand: gw(0x9c8658, 0xe06a20, 0x2a2418),
  mx_dune: gw(0x8e7a52, 0x70c0e0, 0x262018),
  mx_twist: gw(0x8a8474, 0x60e0ff, 0x24221e),
  mx_mine: gw(0xa8882a, 0xff5a20, 0x24201a),
  mx_blast: gw(0xb0602a, 0xffd020, 0x241a14),
  mx_lamp: gw(0x4c4e52, 0xffe060, 0x17181a),
  mx_crane: gw(0xb0922c, 0xff5020, 0x24221a),
  mx_gate: gw(0x8a8c86, 0xe0b020, 0x26282a),
  mx_turb: gw(0x4a7a9c, 0x9fe0ff, 0x16202a),
  mx_boat: gw(0x4a6a3a, 0x9fff40, 0x161c14),
  mx_buoy: gw(0x3e5a34, 0xff3020, 0x141a12),
  mx_cryo: gw(0x7fa8c4, 0xc8f4ff, 0x1e2a34),
  mx_ice: gw(0x9aa6b0, 0x6fc0e8, 0x343c46),
  mx_blob: gw(0x9c9498, 0xff8090, 0x2a2224),
  mx_laser: gw(0x9a9ca0, 0xff3030, 0x24262a),
  mx_holo: gw(0x7a9aa0, 0x60ffe8, 0x1a2426),
  mx_para: gw(0x4a3a5a, 0xd060ff, 0x18121e),
  mx_crawl: gw(0x486888, 0x60e0ff, 0x161c24),
  mx_under: gw(0x2e4468, 0xffd020, 0x12161e),
  mx_anchor: gw(0x5c5470, 0xb080ff, 0x1a1822),
  mx_zip: gw(0x3a3c40, 0xff7a20, 0x141516),
  mx_rig: gw(0xa29e94, 0xff6a20, 0x26241f),
  mx_rack: gw(0x9e9a90, 0xff3020, 0x26241f),
  mx_flak: gw(0x2e4468, 0xffd020, 0x12161e),
  mx_sat: gw(0x9c9a8e, 0xffd060, 0x2a2824),
  mx_mirror: gw(0x9aa0a8, 0xa0e8ff, 0x24282e),
  mx_focus: gw(0x7c8ea8, 0x60c8ff, 0x1a2028),
  mx_slag: gw(0x3a2e2a, 0xff6a10, 0x140f0e),
  mx_bellow: gw(0x6a3a30, 0xff8a20, 0x1a1210),
  mx_pop: gw(0x566a80, 0x60c8ff, 0x161b22),
  // 組合機體的新敵人：重型砲擊平台（鐵灰橘）、四足戰車（橄欖）、高腳偵察機（沙灰青）、三足哨戒機（白紅）、爬行雷（黑紅）、前線指揮車（深藍金）
  mx_siege: gw(0x4c5058, 0xff7a20, 0x17181b),
  mx_qtank: gw(0x5a6040, 0xe0a020, 0x1c1e18),
  mx_scout: gw(0x8a8674, 0x60e0ff, 0x24221e),
  mx_patrol3: gw(0x9a9c9e, 0xe03020, 0x222426),
  mx_cmine: gw(0x2c2c30, 0xff3020, 0x101012),
  mx_cmd: gw(0x2c3c5c, 0xffc840, 0x12151c),
  // 組合機體（模型庫的分類 mix：各機型的部位互相組合）：中性的灰藍
  mix_a: gw(0x7d8590, 0xe0a020, 0x1c1e22),
  // 三足的機體 trike（暫時：模型庫的暫時分類）：來源 GLB 原本的外觀——白色的裝甲、深色的輪胎與管線、紅色的警示條紋
  tk_a: gw(0xa9aba6, 0xd83020, 0x1c1d20),
  // 三足機換掉的步行機與作業機，各自的配色（data/foe-trike.js）：拾荒（廢鐵棕）、叉架（工地黃）、鉚釘槍（橘）、電焊（鋼藍）、
  // 汙染噴射（毒綠）、雪中潛伏（冷灰）、舊式宇宙用（米白橘）、真空作業（藍灰）、耐熱重裝（暗紅）
  tk_scav: gw(0x7a5a40, 0xffb020, 0x241e1a),
  tk_yard: gw(0xb0922c, 0xff5020, 0x24221a),
  tk_rivet: gw(0xb0622a, 0xffd020, 0x241c16),
  tk_weld: gw(0x486888, 0x60e0ff, 0x161c24),
  tk_toxic: gw(0x58783a, 0xb0ff40, 0x161c14),
  tk_snow: gw(0xaab4bc, 0x6fc0e8, 0x38404a),
  tk_space: gw(0xa29e94, 0xff6a20, 0x26241f),
  tk_orbit: gw(0x8e9aac, 0x60c8ff, 0x1c2028),
  tk_heat: gw(0x6a3a30, 0xff6a10, 0x1a1210),
  // 四足的小型機 quaddrone（暫時：模型庫的暫時分類）：來源 GLB 原本的外觀——灰色的裝甲、黑色的機械結構、黃色的警示
  qd_a: gw(0x70747a, 0xe8b818, 0x17181b),
  // 各種無人機（data/foe-drone.js）：偵察機、導彈（紅）、布雷（暗黃）、修理（白綠）、沙暴干擾機（沙色）、結晶寄生（紫）、
  // 電鰻（毒綠）、拋網（青）、迴旋刃（白橘）、衝撞（深藍）、艦橋觀測（藍灰）、熔岩潛行（焦黑橘）
  qd_scout: gw(0x6a5a5a, 0xff5040, 0x1c1718),
  qd_swarm: gw(0x8c2a22, 0xffc020, 0x1e1514),
  qd_mine: gw(0x7a6a2a, 0xff7a20, 0x1c1a14),
  qd_repair: gw(0x8a968a, 0x40e080, 0x1c2420),
  qd_sand: gw(0x9c8658, 0xe06a20, 0x2a2418),
  qd_crystal: gw(0x5a4a78, 0xc070ff, 0x1a1624),
  qd_eel: gw(0x4a6a3a, 0x9fff40, 0x161c14),
  qd_net: gw(0x3a7a80, 0xe8f4f4, 0x14201f),
  qd_blade: gw(0x868c8c, 0xff8020, 0x1e2022),
  qd_ram: gw(0x2e4468, 0xffd020, 0x12161e),
  qd_ark: gw(0x566a80, 0x60c8ff, 0x161b22),
  qd_magma: gw(0x3a2e2a, 0xff6a10, 0x140f0e),
  // 六足的砲車 hexcart（暫時：模型庫的暫時分類）：來源 GLB 原本的外觀——深灰的裝甲（槍鐵灰）、更暗的機械結構
  hk_a: gw(0x5a606a, 0xe0b020, 0x1e2024),
  // 六足的砲車換掉的大台輪式敵人，各自的配色：裝甲車（軍綠）、壩頂巡邏砲車（混凝土灰綠）、高壓水砲車（藍灰）、魚叉拖車（鏽棕）
  hk_tank: gw(0x4e5a40, 0xe0a020, 0x1c1e1a),
  hk_dam: gw(0x8f927f, 0xe0b020, 0x2a2c2e),
  hk_water: gw(0x4f6f8c, 0x9fd0f0, 0x1e242a),
  hk_rust: gw(0x8a5f3c, 0xff5a20, 0x2a2624),
  // 四足的砲車 quadcart（各地圖專屬的砲車，data/foe-cart.js）：qk_a＝來源 GLB 原本的外觀（白色的裝甲、深灰的機械結構；
  // 模型庫的暫時分類），其他是各地圖的——水壩的混凝土灰綠、水砲車的藍灰、冰原的冷灰（純白會過曝）
  qk_a: gw(0xa9aba6, 0xe0b020, 0x2c2e33),
  qk_dam: gw(0x8f927f, 0xe0b020, 0x2a2c2e),
  qk_water: gw(0x6f8496, 0x9fd0f0, 0x23282e),
  qk_snow: gw(0xaab4bc, 0x6fc0e8, 0x38404a),
  // 荒野的魚叉拖車（鏽棕）與煙幕投射車（灰）、宇宙港的燃料洩漏車（警示黃）、礦坑的炸藥礦車（紅）
  qk_rust: gw(0x8a5f3c, 0xff5a20, 0x2a2624),
  qk_ash: gw(0x7c7f80, 0xd0d4dc, 0x26282a),
  qk_fuel: gw(0xb08a2c, 0xff5020, 0x2a2824),
  qk_bomb: gw(0x9a3428, 0xffd020, 0x241c1a),
  // 步行砲台（四足的砲擊機，外殼 quadcannon；data/enemies.js 的 strider.looks）：雷射型＝深灰＋紅（來源 GLB 原本的顏色）、
  // 導彈型＝沙黃＋橘紅、榴彈型＝軍綠＋黃、加特林型＝藍灰＋青
  qc_a: gw(0x54575e, 0xd8261c, 0x17181b),
  qc_b: gw(0xa68c58, 0xd84a1c, 0x1d1b18),
  qc_c: gw(0x4c5a38, 0xe8c020, 0x181a16),
  qc_d: gw(0x3e5670, 0x30d8f0, 0x15181c),
  // 步兵機甲 HOPLITE 的五種變化型（data/enemies.js 的 hoplite_*；外殼 trooper：裝甲整台同一個色系 main、關節 joint、頭罩後半 acc）：
  // 步槍＝橄欖綠（來源 GLB 原本的顏色）、機槍＝鏽褐、斬擊＝灰黑＋橘、電戰＝海軍藍＋青、飛彈＝雪白＋紅
  hoplite_a: {
    main: 0x6b6a42,
    main2: 0x54532f,
    main3: 0x807f55,
    sub: 0x3a3a28,
    acc: 0xc8241c,
    joint: 0x1b1c1f,
    visor: 0xfff0a0,
    glow: 0xffe890,
  },
  hoplite_b: {
    main: 0x8a5a38,
    main2: 0x6c4429,
    main3: 0xa06e48,
    sub: 0x3a2a20,
    acc: 0xf0c040,
    joint: 0x1d1a18,
    visor: 0xffd060,
    glow: 0xffe090,
  },
  hoplite_c: {
    main: 0x474c54,
    main2: 0x353940,
    main3: 0x596068,
    sub: 0x202226,
    acc: 0xff7a1a,
    joint: 0x141518,
    visor: 0xff9030,
    glow: 0xffb060,
  },
  hoplite_d: {
    main: 0x2f4a78,
    main2: 0x233a60,
    main3: 0x3d5c90,
    sub: 0x1c2638,
    acc: 0x40e0ff,
    joint: 0x161a22,
    visor: 0x60e8ff,
    glow: 0x90f0ff,
  },
  hoplite_e: {
    main: 0xd4d8dc,
    main2: 0xb0b6bc,
    main3: 0xe6eaee,
    sub: 0x6a7078,
    acc: 0xd02828,
    joint: 0x22252a,
    visor: 0xff5050,
    glow: 0xff8080,
  },
  mauler_a: {
    main: 0x5a6a7e,
    main2: 0x44505f,
    main3: 0x6e7f94,
    sub: 0x252b34,
    acc: 0xe8c030,
    joint: 0x1d2026,
    visor: 0xffc040,
    glow: 0xffd070,
  },
  mauler_b: {
    main: 0xa68d58,
    main2: 0x826d42,
    main3: 0xbda470,
    sub: 0x3a3226,
    acc: 0xd0481e,
    joint: 0x26221c,
    visor: 0xff6030,
    glow: 0xff9050,
  },
  mauler_c: {
    main: 0x7c2026,
    main2: 0x58161b,
    main3: 0x982c33,
    sub: 0x1c1416,
    acc: 0xf0e2c0,
    joint: 0x1e1a1b,
    visor: 0xfff0a0,
    glow: 0xff5030,
  },
  mauler_d: {
    main: 0xd6dbe4,
    main2: 0xaab2c0,
    main3: 0xeceff4,
    sub: 0x2a3644,
    acc: 0x28c4d8,
    joint: 0x22262c,
    visor: 0x60e8ff,
    glow: 0x80f0ff,
  },
  mauler_e: {
    main: 0x586238,
    main2: 0x414a28,
    main3: 0x6c7748,
    sub: 0x24281c,
    acc: 0xf08020,
    joint: 0x1e201a,
    visor: 0xffa030,
    glow: 0xffb050,
  },
});

// 有立繪的宿敵 AC 的配色（照駕駛員的服裝）：渲染風格的「敵人配色」不換它們，人和機體看起來是一套
export const RIVAL_PALS = new Set(
  [
    'sirocco',
    'rust',
    'prospector',
    'stevedore',
    'sluice',
    'marsh',
    'whiteout_ace',
    'specimen_ace',
    'spire',
    'countdown',
    'undertow',
    'zenith',
    'kiln',
    'keel',
    'kiln_lit',
    'keel_lit',
    'kestrel',
    'brant',
  ].map((k) => PALETTES[k]),
);
// 機獸用定案的配色（docs/beast-design.md），不換成敵人配色
for (const k of Object.keys(BEAST_PALS)) RIVAL_PALS.add(PALETTES['beast_' + k]);
// 重裝機甲 MAULER：變化型靠配色分辨（使用者要求每種不同配色），也不換成敵人配色
for (const k of ['a', 'b', 'c', 'd', 'e']) RIVAL_PALS.add(PALETTES['mauler_' + k]);
// 步兵機甲 HOPLITE、逆足的步行機（各種 MT）、步行砲台也一樣
for (const k of ['a', 'b', 'c', 'd']) RIVAL_PALS.add(PALETTES['qc_' + k]);
for (const k of ['a', 'tank', 'dam', 'water', 'rust']) RIVAL_PALS.add(PALETTES['hk_' + k]);
for (const k of 'a scout swarm mine repair sand crystal eel net blade ram ark magma'.split(' '))
  RIVAL_PALS.add(PALETTES['qd_' + k]);
for (const k of 'a scav yard rivet weld toxic snow space orbit heat'.split(' '))
  RIVAL_PALS.add(PALETTES['tk_' + k]);
for (const k in PALETTES) if (k.startsWith('mx_')) RIVAL_PALS.add(PALETTES[k]);
for (const k of ['a', 'dam', 'water', 'snow', 'rust', 'ash', 'fuel', 'bomb'])
  RIVAL_PALS.add(PALETTES['qk_' + k]);
for (const k of ['mt', 'mth', 'shot', 'gren', 'shield', 'mortar', 'stomp', 'cmd'])
  RIVAL_PALS.add(PALETTES['gw_' + k]);
for (const k of ['a', 'b', 'c', 'd', 'e']) RIVAL_PALS.add(PALETTES['hoplite_' + k]);

// 顏色的大致名稱（模型庫的配色選單用）：依色值（設計時挑的顏色）的色相／彩度／亮度命名；
// 彩度低的叫「沙灰、藍灰…」這類偏色的灰
export function colorName(hex) {
  const r = ((hex >> 16) & 255) / 255,
    g = ((hex >> 8) & 255) / 255,
    b = (hex & 255) / 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    l = (max + min) / 2,
    d = max - min,
    s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  if (l < 0.09) return '黑';
  if (l > 0.85 && s < 0.4) return '白';
  if (s < 0.06 || d < 0.03) return l > 0.62 ? '白' : l > 0.45 ? '淺灰' : l > 0.2 ? '灰' : '深灰';
  let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  h = (h * 60 + 360) % 360;
  if (s < 0.15) {
    if (l > 0.65) return '白';
    const t =
      h < 15 || h >= 340
        ? '紅灰'
        : h < 68
          ? l > 0.4
            ? '沙灰'
            : '褐灰'
          : h < 165
            ? '綠灰'
            : h < 255
              ? '藍灰'
              : '紫灰';
    return l < 0.2 ? '深' + t : l > 0.62 ? '淺' + t : t;
  }
  let n;
  if (h < 15 || h >= 340) n = '紅';
  else if (h < 45) n = l < 0.45 ? '棕' : s < 0.3 ? '米' : '橘';
  else if (h < 68) n = l < 0.4 ? '土黃' : s < 0.4 ? '米' : '黃';
  else if (h < 95) n = l < 0.45 ? '橄欖綠' : '黃綠';
  else if (h < 165) n = '綠';
  else if (h < 195) n = '青';
  else if (h < 255) n = '藍';
  else if (h < 300) n = '紫';
  else n = '洋紅';
  if (/棕|土黃|橄欖|米/.test(n)) return l < 0.15 ? '深' + n : n;
  return l < 0.2 ? '深' + n : l > 0.7 ? '淺' + n : n;
}
// 配色的說明文字：「主：X／副：Y」
export function palDesc(key) {
  const p = PALETTES[key];
  return p ? `主：${colorName(p.main)}／副：${colorName(p.sub)}` : '';
}
