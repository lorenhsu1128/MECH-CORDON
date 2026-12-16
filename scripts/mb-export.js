// MotionBricks 的片段（scripts/mb-retarget.js 輸出的 test-results/mb/clips.json）→ 遊戲的資料檔 src/render/mb-clips.js。
//   node scripts/mb-export.js [--in=test-results/mb/clips.json] [--step=2] [--speed=1.25] [名稱…]
// 每 step 格取一個關鍵影格（等速）、角度取到 0.1 度；speed＝播放加快的倍數（T 除以它）。
// 已經在 mb-clips.js 裡、這次沒有指定的片段保留。
const path = require('path');
const fs = require('fs');

const argS = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const IN = path.resolve(argS('in', path.join('test-results', 'mb', 'clips.json')));
const STEP = +argS('step', 2),
  SPEED = +argS('speed', 1);
const OUT = path.join(__dirname, '..', 'src', 'render', 'mb-clips.js');
const src = JSON.parse(fs.readFileSync(IN, 'utf8'));
let names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!names.length) names = Object.keys(src);

// 現有的片段（重新匯出時保留沒指定的）
let old = {};
if (fs.existsSync(OUT)) {
  const m = fs.readFileSync(OUT, 'utf8').match(/export const MB_CLIPS = (\{[\s\S]*\});/);
  if (m) old = JSON.parse(m[1]);
}
const r = (v, d) => +v.toFixed(d);
for (const n of names) {
  const c = src[n];
  if (!c) {
    console.log(`${n}：clips.json 裡沒有`);
    continue;
  }
  const keys = [];
  for (let i = 0; i < c.keys.length; i += STEP) keys.push(c.keys[i]);
  if (keys[keys.length - 1] !== c.keys[c.keys.length - 1]) keys.push(c.keys[c.keys.length - 1]);
  old[n] = {
    name: c.name,
    T: r(c.T / SPEED, 3),
    air: !!c.air,
    direct: true,
    keys: keys.map((k) => ({
      t: r(k.t, 4),
      e: 'lin',
      p: Object.fromEntries(
        Object.entries(k.p).map(([j, v]) => [j, v.map((x) => r(x, j === 'drop' || j === 'root' ? 3 : 1))]),
      ),
    })),
  };
  console.log(`${n}：${keys.length} 個關鍵影格、${old[n].T} 秒`);
}
fs.writeFileSync(
  OUT,
  '// MotionBricks 產生的動作片段（tools/motionbricks、scripts/mb-export.js 自動產生，不要手改）：\n' +
    '// 格式同 render/flair-clips.js，direct＝不經過彈簧直接套角度。來源的關鍵姿勢在 scripts/mb-src/。\n' +
    'export const MB_CLIPS = ' +
    JSON.stringify(old) +
    ';\n',
);
console.log('→ ' + OUT);
