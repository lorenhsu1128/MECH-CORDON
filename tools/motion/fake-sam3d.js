// 動作工坊的假 SAM 3D Body（測試用：MECHSHEET_FAKE＝1 時 server-motion.js 用它代替 WSL 的 sam3d_worker.py）：
// 協定相同；不看圖，一律回傳同一個姿勢（右腳往前抬、右膝彎、右手往前伸，正面朝鏡頭），2D 點照圖的大小投影；
// 有修正的點時，用到的點照使用者的位置回傳（used 列出來），並把右手往上抬，讓測試看得出「重推」有效。
//   node tools/motion/fake-sam3d.js
const readline = require('readline');
const say = (o) => process.stdout.write('@@' + JSON.stringify(o) + '\n');

// MHR70 的編號（只填用得到的；公尺，x 往右（畫面）、y 往下、z 往前＝離開鏡頭；人面向鏡頭，所以人的右邊在畫面左邊）
function pose(lift) {
  const P = {};
  const set = (i, x, y, z) => (P[i] = [x, y, z]);
  set(0, 0, -0.62, -0.08); // 鼻子
  set(1, 0.03, -0.66, -0.05);
  set(2, -0.03, -0.66, -0.05);
  set(3, 0.07, -0.64, 0.02);
  set(4, -0.07, -0.64, 0.02);
  set(69, 0, -0.48, 0); // 脖子
  set(5, 0.18, -0.45, 0); // 左肩
  set(6, -0.18, -0.45, 0); // 右肩
  set(7, 0.24, -0.18, 0.02); // 左肘
  set(62, 0.26, 0.08, 0.02); // 左腕
  set(46, 0.27, 0.16, 0);
  set(58, 0.28, 0.14, 0.02);
  set(42, 0.25, 0.14, -0.02);
  // 右手往前伸（lift＝往上抬）
  set(8, -0.2, -0.3 - lift * 0.15, -0.22);
  set(41, -0.2, -0.24 - lift * 0.35, -0.48);
  set(25, -0.2, -0.24 - lift * 0.37, -0.56);
  set(37, -0.18, -0.22 - lift * 0.37, -0.55);
  set(21, -0.22, -0.24 - lift * 0.37, -0.54);
  set(9, 0.1, 0, 0); // 左髖
  set(10, -0.1, 0, 0); // 右髖
  set(11, 0.11, 0.42, 0.02); // 左膝
  set(13, 0.11, 0.84, 0.04); // 左踝
  set(17, 0.11, 0.9, 0.09);
  set(15, 0.12, 0.92, -0.1);
  set(16, 0.15, 0.92, -0.08);
  // 右腳往前抬、膝蓋彎
  set(12, -0.11, 0.25, -0.33); // 右膝
  set(14, -0.11, 0.62, -0.25); // 右踝
  set(20, -0.11, 0.68, -0.21);
  set(18, -0.12, 0.66, -0.4);
  set(19, -0.15, 0.66, -0.38);
  const out = [];
  for (let i = 0; i < 70; i++) out.push(P[i] || [0, 0, 0]);
  return out;
}
setTimeout(() => say({ ready: true, model: 'fake', device: 'cpu' }), 150);
readline.createInterface({ input: process.stdin }).on('line', (line) => {
  let job;
  try {
    job = JSON.parse(line);
  } catch (e) {
    return;
  }
  if (job.op === 'quit') process.exit(0);
  if (job.op === 'ping') return say({ id: job.id, ok: true });
  if (job.op !== 'pose') return say({ id: job.id, ok: false, error: '不認得的工作' });
  const res = (job.images || []).map((b64, n) => {
    const buf = Buffer.from(b64, 'base64');
    // 圖的大小：PNG 的 IHDR 或 JPEG 的 SOF
    let w = 600,
      h = 800;
    if (buf[0] === 0x89) ((w = buf.readUInt32BE(16)), (h = buf.readUInt32BE(20)));
    else
      for (let i = 2; i < buf.length - 9;) {
        if (buf[i] !== 0xff) break;
        const m = buf[i + 1],
          L = buf.readUInt16BE(i + 2);
        if (m >= 0xc0 && m <= 0xc3) {
          h = buf.readUInt16BE(i + 5);
          w = buf.readUInt16BE(i + 7);
          break;
        }
        i += 2 + L;
      }
    const pts = n === 0 && job.points ? job.points : null;
    const k3 = pose(pts ? 1 : 0);
    const s = (h * 0.8) / 1.6;
    const k2 = k3.map((p) => [+(w / 2 + p[0] * s).toFixed(1), +(h * 0.45 + p[1] * s).toFixed(1)]);
    const used = [];
    if (pts)
      for (const k of Object.keys(pts).slice(0, job.clicks || 8)) {
        k2[+k] = pts[k].slice();
        used.push(+k);
      }
    return { k3, k2, w, h, box: job.box || [0, 0, w, h], used };
  });
  setTimeout(() => say({ id: job.id, ok: true, results: res, ms: 20 }), 60);
});
