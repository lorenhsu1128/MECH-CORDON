// MotionBricks 的片段檔 src/render/mb-clips.js 的讀寫（scripts/mb-export.js 與動作工坊的伺服器 server-motion.js 共用）。
// 寫入時照專案的 Prettier 設定排版（format:check 才會過）；讀取時把檔案當 JS 物件求值（排版後的鍵沒有引號，不能用 JSON.parse）。
const path = require('path');
const fs = require('fs');

const OUT = path.join(__dirname, '..', 'src', 'render', 'mb-clips.js');
const HEAD =
  '// MotionBricks 產生的動作片段（動作工坊／scripts/mb-export.js 自動產生，不要手改）：\n' +
  '// 格式同 render/flair-clips.js，direct＝不經過彈簧直接套角度。來源的關鍵姿勢在動作工坊（tools/motion/）與 scripts/mb-src/。\n';

function readMbClips(file = OUT) {
  if (!fs.existsSync(file)) return {};
  const m = fs.readFileSync(file, 'utf8').match(/export const MB_CLIPS = (\{[\s\S]*\});/);
  if (!m) return {};
  return new Function('return ' + m[1])();
}
const r = (v, d) => +v.toFixed(d);
// 片段整理成檔案裡的樣子：每 step 格取一個關鍵影格、角度 0.1 度、長度 0.001 m；speed＝播放加快的倍數；
// mask＝遊戲播的時候不播的群組（armR／armL／head／torso／legs：改用同名的手寫片段，沒有時照程式算的姿勢），arms＝只動手臂的片段
function packClip(c, { step = 2, speed = 1, mask = null, arms = false } = {}) {
  const keys = [];
  for (let i = 0; i < c.keys.length; i += step) keys.push(c.keys[i]);
  if (keys[keys.length - 1] !== c.keys[c.keys.length - 1]) keys.push(c.keys[c.keys.length - 1]);
  return {
    name: c.name,
    T: r(c.T / speed, 3),
    air: !!c.air,
    direct: true,
    ...(mask && mask.length ? { mask } : {}),
    ...(arms ? { arms: true } : {}),
    // 循環、動作串的下一段、根節點的路線 [t, 前, 右, 轉向]（MB 人體尺度的公尺；遊戲端之後才用）
    ...(c.loop ? { loop: true } : {}),
    ...(c.next ? { next: c.next } : {}),
    ...(c.rootPath
      ? {
          rootPath: c.rootPath
            .filter((_, i) => i % step === 0 || i === c.rootPath.length - 1)
            .map((x) => x.map((v, n) => r(v, n ? 3 : 4))),
        }
      : {}),
    keys: keys.map((k) => ({
      t: r(k.t, 4),
      e: 'lin',
      p: Object.fromEntries(
        Object.entries(k.p).map(([j, v]) => [j, v.map((x) => r(x, j === 'drop' || j === 'root' ? 3 : 1))]),
      ),
    })),
  };
}
async function writeMbClips(clips, file = OUT) {
  let txt = HEAD + 'export const MB_CLIPS = ' + JSON.stringify(clips) + ';\n';
  try {
    const prettier = require('prettier');
    const cfg = (await prettier.resolveConfig(file)) || {};
    txt = await prettier.format(txt, { ...cfg, filepath: file });
  } catch (e) {
    // 沒有 prettier（不是開發環境）：照原樣寫
  }
  fs.writeFileSync(file, txt);
  return file;
}
module.exports = { OUT, readMbClips, packClip, writeMbClips };
