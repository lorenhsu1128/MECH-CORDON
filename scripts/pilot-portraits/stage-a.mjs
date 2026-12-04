/* global process, console */
// 立繪第一段：建立角色卡、寫外觀與招牌表情、產主圖候選 8 張、拼總表（docs/boss-pilot-design.md 第 6 節）
// node scripts/pilot-portraits/stage-a.mjs [id,id…]（沒給＝全部；已經有候選的略過）
import { spawnSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { LOOKS, cardLook } from './looks.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const only = process.argv[2] ? process.argv[2].split(',') : null;
const log = (s) => {
  const line = `[${new Date().toTimeString().slice(0, 8)}] ${s}`;
  console.log(line);
  fs.appendFileSync(path.join(ROOT, 'tools/charwork/_pilots-stageA.log'), line + '\n');
};
const run = (args) => {
  const r = spawnSync('node', ['scripts/studio.js', ...args], {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 << 20,
  });
  if (r.status !== 0)
    log(
      `  失敗：${args.slice(0, 3).join(' ')}\n${(r.stdout || '').slice(-600)}${(r.stderr || '').slice(-600)}`,
    );
  return r.status === 0;
};
fs.mkdirSync(path.join(ROOT, 'tools/charwork'), { recursive: true });
for (const L of LOOKS) {
  const c = cardLook(L);
  if (only && !only.includes(c.id)) continue;
  const cardP = path.join(ROOT, 'src/assets/characters', c.id, 'card.json');
  const workD = path.join(ROOT, 'tools/charwork', c.id);
  const hasCand = fs.existsSync(workD) && fs.readdirSync(workD).some((f) => /^cand|master|p1_c/.test(f));
  if (hasCand) {
    log(`${c.id}：已經有候選，略過`);
    continue;
  }
  log(`${c.id}：開始`);
  if (!fs.existsSync(cardP))
    run([
      'char',
      c.id,
      'new',
      `--name=${c.name}`,
      `--sex=${c.sex}`,
      `--age=${c.age}`,
      `--color=${c.color}`,
      `--note=${c.note}`,
      '--no-extra',
    ]);
  run(['char', c.id, 'look', `--prompt=${c.look.prompt}`, `--neg=${c.look.neg}`, `--zh=${c.look.zh}`]);
  const card = JSON.parse(fs.readFileSync(cardP, 'utf8'));
  card.extraExprs = c.extraExprs;
  fs.writeFileSync(cardP, JSON.stringify(card, null, 1));
  const t0 = Date.now();
  run(['char', c.id, 'cand', '--n=8']);
  run(['char', c.id, 'sheet', 'masters']);
  log(`${c.id}：主圖候選完成（${((Date.now() - t0) / 1000).toFixed(0)} 秒）`);
}
log('第一段全部完成');
