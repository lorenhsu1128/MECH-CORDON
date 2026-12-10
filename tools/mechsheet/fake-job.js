// 機甲設計圖的假工作（自動化測試用：MECH_CORDON_MECHSHEET_FAKE=1 時 server-mechsheet.js 改跑這個，不呼叫 WSL 與顯示卡）。
// 和 wsl/job.sh 一樣的輸出：stdout 的「@@ 」進度行、cands/c<n>.png＋.json、sheet/ 的 GLB、四視圖、設定表、time.jsonl。
// 每一步等 MECH_CORDON_MECHSHEET_FAKE_MS 毫秒（預設 150）。提示詞含「FAIL」＝候選失敗；設計名稱含「MVAFAIL」＝上貼圖失敗。
'use strict';
const fs = require('fs'),
  path = require('path'),
  zlib = require('zlib');

const [type, D] = process.argv.slice(2);
const MS = +(process.env.MECH_CORDON_MECHSHEET_FAKE_MS || 150);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (o) => console.log('@@ ' + JSON.stringify(o));
const GLB = path.join(__dirname, '..', '..', 'src', 'assets', 'hangar', 'barrel_01.glb');

// 單色＋中央方塊的 PNG
function png(w, h, rgb) {
  const crcT = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crcT[n] = c >>> 0;
  }
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(t), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const inside = x > w * 0.3 && x < w * 0.7 && y > h * 0.1 && y < h * 0.9;
      const o = y * (w * 3 + 1) + 1 + x * 3;
      raw[o] = inside ? rgb[0] : 255;
      raw[o + 1] = inside ? rgb[1] : 255;
      raw[o + 2] = inside ? rgb[2] : 255;
    }
  }
  const ih = Buffer.alloc(13);
  ih.writeUInt32BE(w, 0);
  ih.writeUInt32BE(h, 4);
  ih[8] = 8;
  ih[9] = 2;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ih),
    chunk('IDAT', zlib.deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

async function cands() {
  const req = JSON.parse(fs.readFileSync(path.join(D, 'req.json'), 'utf8'));
  const out = path.join(D, 'cands');
  fs.mkdirSync(out, { recursive: true });
  say({ stage: 'comfy', msg: '等待 ComfyUI 啟動' });
  await sleep(MS);
  if (/FAIL/.test(req.prompt || '')) {
    say({ stage: 'error', msg: '產生候選失敗（測試）' });
    process.exit(1);
  }
  for (let i = 0; i < req.n; i++) {
    const idx = req.start + i;
    say({ stage: 'cand', msg: `產生第 ${i + 1}／${req.n} 張`, i, n: req.n });
    await sleep(MS);
    fs.writeFileSync(path.join(out, `c${idx}.png`), png(96, 128, [40 + idx * 20, 90, 160]));
    fs.writeFileSync(
      path.join(out, `c${idx}.json`),
      JSON.stringify({
        idx,
        seed: req.seed + i,
        round: req.round,
        kind: req.kind,
        sub: req.sub || '',
        text: req.prompt,
        ref: !!req.ref,
        model: 'fake',
        sec: MS / 1000,
        t: Date.now(),
      }),
    );
    say({ stage: 'cand', msg: `第 ${i + 1}／${req.n} 張完成`, i: i + 1, n: req.n });
  }
  say({ stage: 'done', msg: '候選完成' });
}

async function sheet() {
  const S = path.join(D, 'sheet');
  fs.mkdirSync(S, { recursive: true });
  const name = JSON.parse(fs.readFileSync(path.join(D, 'meta.json'), 'utf8')).name || '';
  const tl = (stage) =>
    fs.appendFileSync(path.join(S, 'time.jsonl'), JSON.stringify({ stage, sec: MS / 1000 }) + '\n');
  const of0 = path.join(S, 'orient.json');
  const ori = fs.existsSync(of0) ? JSON.parse(fs.readFileSync(of0, 'utf8')) : {};
  // 0. 2D 四面圖（動漫人物）
  if (ori.v2d && !fs.existsSync(path.join(S, 'sheet_2d.png'))) {
    say({ stage: 'views2d', msg: '2D 四面圖', i: 1, n: 3 });
    await sleep(MS);
    fs.mkdirSync(path.join(S, 'views_2d'), { recursive: true });
    for (const v of ['front', 'right', 'back', 'left'])
      fs.writeFileSync(path.join(S, 'views_2d', v + '.png'), png(128, 128, [200, 120, 160]));
    fs.writeFileSync(path.join(S, 'sheet_2d.png'), png(400, 120, [200, 120, 160]));
    tl('views2d');
  }
  if (!fs.existsSync(path.join(S, 'trellis.glb'))) {
    for (const st of ['trellis_load', 'trellis_gen', 'trellis_export']) {
      say({ stage: st, msg: st });
      await sleep(MS);
    }
    fs.writeFileSync(path.join(S, 'main_rgba.png'), png(96, 128, [10, 10, 10]));
    fs.copyFileSync(GLB, path.join(S, 'trellis.glb'));
    tl('trellis');
  }
  const views = async (k, col) => {
    say({ stage: 'render_' + k, msg: '算繪四視圖' });
    // 和 render4.py 一樣：第一次算繪時寫下自動轉正的角度（假工作：long＝30 度、其他 0）
    const of = path.join(S, 'orient.json');
    const o = fs.existsSync(of) ? JSON.parse(fs.readFileSync(of, 'utf8')) : { mode: 'front' };
    if (o.auto == null)
      fs.writeFileSync(of, JSON.stringify(Object.assign(o, { auto: o.mode === 'long' ? 30 : 0, ratio: 1 })));
    await sleep(MS);
    fs.mkdirSync(path.join(S, 'views_' + k), { recursive: true });
    for (const v of ['front', 'right', 'back', 'left'])
      fs.writeFileSync(path.join(S, 'views_' + k, v + '.png'), png(128, 128, col));
    fs.writeFileSync(path.join(S, `sheet_${k}.png`), png(400, 120, col));
    tl('render_' + k);
  };
  if (!fs.existsSync(path.join(S, 'sheet_trellis.png'))) await views('trellis', [120, 60, 60]);
  if (!fs.existsSync(path.join(S, 'mva.glb'))) {
    for (const st of ['mva_load', 'mva_mv', 'mva_bake']) {
      say({ stage: st, msg: st });
      await sleep(MS);
      if (st === 'mva_mv' && /MVAFAIL/.test(name)) {
        say({ stage: 'error', msg: 'MV-Adapter 上貼圖失敗（原貼圖版已經完成）' });
        process.exit(3);
      }
    }
    fs.writeFileSync(path.join(S, 'mva_views6.png'), png(384, 64, [60, 120, 60]));
    fs.copyFileSync(GLB, path.join(S, 'mva.glb'));
    tl('mva');
  }
  if (!fs.existsSync(path.join(S, 'sheet_mva.png'))) await views('mva', [60, 60, 120]);
  // 投影貼圖（只有正面的主圖）
  if (ori.mode && ori.mode !== 'front') return say({ stage: 'done', msg: '四面圖完成' });
  const pj = path.join(S, 'proj.json');
  if (fs.existsSync(pj) && JSON.parse(fs.readFileSync(pj, 'utf8')).skipped)
    return say({ stage: 'done', msg: '四面圖完成（投影版略過）' });
  if (!fs.existsSync(path.join(S, 'proj.glb'))) {
    say({ stage: 'proj', msg: '投影貼圖' });
    await sleep(MS);
    if (/PROJSKIP/.test(name)) {
      const r = '主圖和 3D 形狀的輪廓對不上（重疊 45%）';
      fs.writeFileSync(path.join(S, 'proj.json'), JSON.stringify({ skipped: true, reason: r }));
      return say({ stage: 'done', msg: '四面圖完成（投影版略過）' });
    }
    if (/PROJFAIL/.test(name)) {
      say({ stage: 'error', msg: '投影貼圖失敗（其他版本已經完成）' });
      process.exit(3);
    }
    fs.writeFileSync(path.join(S, 'proj_views6.png'), png(384, 64, [120, 120, 60]));
    fs.copyFileSync(GLB, path.join(S, 'proj.glb'));
    tl('proj');
  }
  if (!fs.existsSync(path.join(S, 'sheet_proj.png'))) await views('proj', [120, 120, 60]);
  say({ stage: 'done', msg: '四面圖完成' });
}

(type === 'cands' ? cands : sheet)().catch((e) => {
  say({ stage: 'error', msg: e.message });
  process.exit(1);
});
