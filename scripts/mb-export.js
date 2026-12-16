// MotionBricks 的片段（scripts/mb-retarget.js 輸出的 test-results/mb/clips.json）→ 遊戲的資料檔 src/render/mb-clips.js。
//   node scripts/mb-export.js [--in=test-results/mb/clips.json] [--step=2] [--speed=1.25] [名稱…]
// 每 step 格取一個關鍵影格（等速）、角度取到 0.1 度；speed＝播放加快的倍數（T 除以它）。
// 已經在 mb-clips.js 裡、這次沒有指定的片段保留。動作工坊（tools/motion/）的「輸出到遊戲」用同一套（scripts/mb-clips-io.js）。
const path = require('path');
const fs = require('fs');
const { readMbClips, packClip, writeMbClips } = require('./mb-clips-io.js');

const argS = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const IN = path.resolve(argS('in', path.join('test-results', 'mb', 'clips.json')));
const STEP = +argS('step', 2),
  SPEED = +argS('speed', 1);
const src = JSON.parse(fs.readFileSync(IN, 'utf8'));
let names = process.argv.slice(2).filter((a) => !a.startsWith('--'));
if (!names.length) names = Object.keys(src);

(async () => {
  const old = readMbClips();
  for (const n of names) {
    const c = src[n];
    if (!c) {
      console.log(`${n}：clips.json 裡沒有`);
      continue;
    }
    old[n] = packClip(c, { step: STEP, speed: SPEED });
    console.log(`${n}：${old[n].keys.length} 個關鍵影格、${old[n].T} 秒`);
  }
  console.log('→ ' + (await writeMbClips(old)));
})();
