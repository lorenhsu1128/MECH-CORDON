/* global console */
// batchN.ja.json → src/assets/voice/lines-ja.json（docs/boss-pilot-design.md 第 7 節）。先跑 node scripts/voice-lines.js
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const { vkey } = await import(new URL('../../src/data/voice.js', import.meta.url));
const ZH = JSON.parse(fs.readFileSync(path.join(ROOT, 'src/assets/voice/lines.json'), 'utf8'));
const JP = path.join(ROOT, 'src/assets/voice/lines-ja.json');
const ja = JSON.parse(fs.readFileSync(JP, 'utf8'));
const D = path.dirname(fileURLToPath(import.meta.url));
// 合併前的修正：中文改過、鍵變了的句子（舊鍵 → 新的中文）與用語
const REKEY = { volta: { haaqinm: '老規矩：我拉住你，他從背後咬。別說我們沒先講。' } };
const FIX = [
  ['彼女が背後から噛みつく', '彼が背後から噛みつく'],
  ['どの企業の回線でもない', 'どの勢力の回線でもない'],
];
// 讀音（短的漢字詞常被唸成中文的讀音）：WINCH 的船塢用語
const YOMI = { 船渠: 'せんきょ', 出渠: 'しゅっきょ', 渠門: 'きょもん', 閘門: 'こうもん' };
let n = 0,
  skip = 0;
for (let i = 1; i <= 9; i++) {
  const f = path.join(D, `batch${i}.ja.json`);
  if (!fs.existsSync(f)) continue;
  const B = JSON.parse(fs.readFileSync(f, 'utf8'));
  for (const sp of Object.keys(B))
    for (let [k, t] of Object.entries(B[sp])) {
      if (REKEY[sp] && REKEY[sp][k]) k = vkey(REKEY[sp][k]);
      for (const [a, b] of FIX) t = t.split(a).join(b);
      if (!ZH[sp] || !ZH[sp][k]) {
        skip++;
        continue;
      }
      (ja[sp] = ja[sp] || {})[k] = t;
      n++;
    }
}
ja['@yomi'] = { ...(ja['@yomi'] || {}), ...YOMI };
fs.writeFileSync(JP, JSON.stringify(ja, null, 1) + '\n');
let miss = 0;
for (const sp in ZH) for (const k in ZH[sp]) if (!ja[sp] || !ja[sp][k]) miss++;
console.log(`合併 ${n} 句、略過 ${skip} 句（中文已經沒有）；還缺 ${miss} 句`);
