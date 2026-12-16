// 動作工坊的假推論程序（測試用：MECHSHEET_FAKE＝1 時 server-motion.js 用它代替 WSL 的 worker.py）：
// 協定相同（stdin 一行一個 JSON、stdout 以 "@@" 開頭回覆），每段在起點與目標之間做球面內插，格數＝4×token−3。
//   node tools/motion/fake-worker.js <soma-ref.json>
const readline = require('readline');
const fs = require('fs');
const ref = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const say = (o) => process.stdout.write('@@' + JSON.stringify(o) + '\n');
function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
  if (d < 0) {
    b = b.map((x) => -x);
    d = -d;
  }
  const r = a.map((x, i) => x + (b[i] - x) * t);
  const l = Math.hypot(...r) || 1;
  return r.map((x) => x / l);
}
const lerpPose = (A, B, t) =>
  A.map((L, j) => [
    ...L.slice(0, 3).map((x, i) => x + (B[j][i] - x) * t),
    ...slerp(L.slice(3), B[j].slice(3), t),
  ]);
setTimeout(() => say({ ready: true, joints: ref.joints.length }), 200);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let job;
  try {
    job = JSON.parse(line);
  } catch (e) {
    return;
  }
  if (job.op === 'quit') process.exit(0);
  if (job.op === 'ping') return say({ id: job.id, ok: true });
  let cur = job.ctx ? job.ctx[job.ctx.length - 1] : job.start;
  const frames = [cur],
    contacts = [[1, 1, 1, 1]],
    seg = [];
  job.targets.forEach((tg, si) => {
    const tl = (job.tokSeg && job.tokSeg[si]) || job.tok;
    const n = 4 * (tl && tl.length ? Math.min(...tl) : 8) - 3;
    for (let i = 1; i <= n; i++) {
      const u = i / n;
      frames.push(lerpPose(cur, tg, u * u * (3 - 2 * u)));
      contacts.push([1, 1, 1, 1]);
    }
    seg.push(n);
    cur = tg;
  });
  say({ id: job.id, ok: true, frames, seg, contacts, ms: 1 });
});
