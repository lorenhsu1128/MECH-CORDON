// 模型工坊的假工作（自動化測試用：MECH_CORDON_MECHSHEET_FAKE=1 時 server-forge.js 改跑這個，不呼叫 WSL 與顯示卡）。
// 和 wsl/job.sh 一樣的輸出：stdout 的「@@ 」進度行、out/o<n>.png＋.json、<引擎>/result.json、result.json。
// 每一步等 MECH_CORDON_MECHSHEET_FAKE_MS 毫秒（預設 150）。提示詞含「FAIL」＝失敗；引擎 charactergen＝那個引擎失敗。
'use strict';
const fs = require('fs'),
  path = require('path'),
  zlib = require('zlib');

const [op, D] = process.argv.slice(2);
const MS = +(process.env.MECH_CORDON_MECHSHEET_FAKE_MS || 150);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const say = (o) => console.log('@@ ' + JSON.stringify(o));
const GLB = path.join(__dirname, '..', '..', 'src', 'assets', 'hangar', 'barrel_01.glb');
const R = JSON.parse(fs.readFileSync(path.join(D, 'req.json'), 'utf8'));
const mk = (f) => fs.mkdirSync(path.dirname(f), { recursive: true });

function png(w, h, rgb) {
  const T = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    T[n] = c >>> 0;
  }
  const crc = (b) => {
    let c = 0xffffffff;
    for (const x of b) c = T[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t, d) => {
    const l = Buffer.alloc(4);
    l.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([l, td, c]);
  };
  const raw = Buffer.alloc((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      const inside = x > w * 0.25 && x < w * 0.75 && y > h * 0.1 && y < h * 0.9;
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
const put = (rel, buf) => {
  const f = path.join(D, rel);
  mk(f);
  fs.writeFileSync(f, buf);
};
const putJson = (rel, o) => put(rel, Buffer.from(JSON.stringify(o)));

async function img() {
  if (/FAIL/.test(R.prompt || '')) {
    say({ stage: 'error', msg: '假的失敗' });
    process.exit(1);
  }
  const n = ['rmbg', 'up'].includes(R.mode) ? R.inputs.length : R.n || 1;
  for (let i = 0; i < n; i++) {
    await sleep(MS);
    const w = R.mode === 'up' ? 256 * (R.scale || 2) : 256,
      h = R.mode === 'up' ? 256 * (R.scale || 2) : 256;
    put(`out/o${i}.png`, png(w, h, [40 + i * 30, 120, 200]));
    const meta = { mode: R.mode, seed: R.seed + i, prompt: R.prompt, sec: 0.1, w, h };
    if (R.mode === 'angle') meta.view = R.views[i % R.views.length];
    if (R.mode === 'tile') {
      for (const k of ['n', 'r', 't']) put(`out/o${i}_${k}.png`, png(128, 128, [128, 128, 255]));
      Object.assign(meta, { seam_before: 2.4, seam: 1.1 });
    }
    putJson(`out/o${i}.json`, meta);
    say({ stage: 'img', msg: `第 ${i + 1}／${n} 張`, i: i + 1, n });
  }
}

async function bench() {
  const engs = R.engines || [];
  const glbIn = path.join(D, 'in', 'mesh.glb');
  let i = 0;
  for (const e of engs) {
    i++;
    say({ stage: 'eng', msg: `${e}（${i}／${engs.length}）`, i, n: engs.length });
    putJson(`${e}/status.json`, { state: 'running' });
    await sleep(MS);
    if (e === 'charactergen') {
      putJson(`${e}/status.json`, { state: 'failed', rc: 1 });
      continue;
    }
    const vs = [];
    for (const v of R.proj ? ['trellis', 'mva', 'proj'] : ['trellis']) {
      fs.mkdirSync(path.join(D, e, 'sheet'), { recursive: true });
      fs.copyFileSync(
        fs.existsSync(glbIn) ? glbIn : GLB,
        path.join(D, e, 'sheet', v === 'trellis' ? 'trellis.glb' : v + '.glb'),
      );
      const views = ['front', 'right', 'back', 'left'].map((k) => {
        put(`${e}/sheet/views_${v}/${k}.png`, png(128, 128, [200, 90, 40]));
        return `${e}/sheet/views_${v}/${k}.png`;
      });
      put(`${e}/sheet/sheet_${v}.png`, png(256, 128, [90, 90, 90]));
      vs.push({
        v,
        name: v,
        glb: `${e}/sheet/${v === 'trellis' ? 'trellis' : v}.glb`,
        views,
        sheet: `${e}/sheet/sheet_${v}.png`,
        m:
          R.mode === 'front'
            ? { iou: 0.8 + i / 100, dE: 10 - i, dino: 0.7, head_dino: 0.6, lpips: 0.3 }
            : null,
      });
    }
    putJson(`${e}/result.json`, {
      engine: e,
      sec: 12,
      peak_gb: 20,
      rc: 0,
      times: {},
      variants: vs,
      proj_skip: '',
    });
    putJson(`${e}/status.json`, { state: 'done', sec: 12, peak: 20000, rc: 0 });
  }
}
const pickOf = () => {
  try {
    return JSON.parse(fs.readFileSync(path.join(D, 'pick.json'), 'utf8'));
  } catch (e) {
    return { engine: R.engines[0], v: R.proj ? 'proj' : 'trellis' };
  }
};
async function shell() {
  await sleep(MS);
  const pick = pickOf();
  fs.mkdirSync(path.join(D, 'shell'), { recursive: true });
  fs.copyFileSync(GLB, path.join(D, 'shell', 'source.glb'));
  put('shell/preview.png', png(256, 256, [150, 150, 160]));
  put('shell/cfg.mjs', Buffer.from('// 假的草稿 __NAME__\nexport const X0 = 0;\n'));
  putJson('result.json', {
    pick,
    source: 'shell/source.glb',
    cfg: 'shell/cfg.mjs',
    preview: 'shell/preview.png',
    tris: 12345,
    size: [0.7, 1, 0.4],
    t: Date.now(),
    cfg_info: {
      X0: 0.001,
      symErr: 0.004,
      shoulder: 0.78,
      waist: 0.55,
      hip: 0.5,
      knee: 0.27,
      slots: [0.5, 0.4, 0.1],
    },
  });
}
async function game() {
  await sleep(MS);
  const pick = pickOf();
  const x = R.extra || {};
  fs.mkdirSync(path.join(D, 'game'), { recursive: true });
  fs.copyFileSync(GLB, path.join(D, 'game', 'game.glb'));
  put('game/preview.png', png(256, 256, [120, 160, 120]));
  if (x.redraw) put('in/redraw.png', png(256, 256, [160, 160, 120]));
  putJson('result.json', {
    pick,
    glb: 'game/game.glb',
    preview: 'game/preview.png',
    redraw: x.redraw ? 'in/redraw.png' : '',
    tris: Math.min(x.budget || 2000, 1500),
    size: x.size || [1, 1, 1],
    tex: '1024×1024 WebP',
    mats: x.tint === 'slots' ? 'main／sub／joint／acc' : '保留貼圖',
    bytes: fs.statSync(GLB).size,
    t: Date.now(),
    check: { ok: true },
  });
}

// 減面：每一級複製輸入的 GLB、四方位的圖、和 dec.sh＋decmetrics.py 一樣的 result.json
async function dec() {
  const glbIn = path.join(D, 'in', 'mesh.glb');
  if (!fs.existsSync(glbIn)) {
    say({ stage: 'error', msg: '沒有輸入的 GLB' });
    process.exit(1);
  }
  const T = R.targets || [20000];
  const vw = (k, md) => 'fqsb'.split('').map((v) => `dec/${k}_${md}_${v}.png`);
  for (const k of ['orig', ...T.map((n) => 'l' + n)])
    for (const md of ['color', 'clay'])
      for (const f of vw(k, md)) put(f, png(96, 96, md === 'color' ? [200, 120, 90] : [150, 150, 150]));
  const levels = [];
  for (let i = 0; i < T.length; i++) {
    const n = T[i];
    say({ stage: 'dec', msg: `減到 ${n} 面（${i + 1}／${T.length}）`, i: i + 1, n: T.length });
    await sleep(MS);
    fs.copyFileSync(glbIn, path.join(D, 'dec', `l${n}.glb`));
    put(`dec/l${n}_col.png`, png(64, 64, [200, 120, 90]));
    if (R.nrm) put(`dec/l${n}_nrm.png`, png(64, 64, [128, 128, 255]));
    levels.push({
      n,
      tris: Math.round(n * 0.99),
      glb: `dec/l${n}.glb`,
      col: `dec/l${n}_col.png`,
      nrm: R.nrm ? `dec/l${n}_nrm.png` : '',
      views: vw('l' + n, 'color'),
      clay: vw('l' + n, 'clay'),
      tex: R.tex,
      ss_color: 0.99 - i * 0.02,
      ss_clay: 0.99 - i * 0.02,
      cham: 0.12 + i * 0.02,
      uv: { out: 0, overlap: 0.0001, cover: 0.55 },
      miss: 0,
      bytes: fs.statSync(glbIn).size,
      check: { ok: true, msgs: [] },
    });
  }
  putJson('result.json', {
    orig: {
      tris: 300000,
      bytes: fs.statSync(glbIn).size,
      views: vw('orig', 'color'),
      clay: vw('orig', 'clay'),
    },
    levels,
    targets: T,
    tex: R.tex,
    nrm: !!R.nrm,
    sec: 1,
    t: Date.now(),
  });
}

(async () => {
  if (op === 'img') await img();
  else if (op === 'bench' || op === 'retex') await bench();
  else if (op === 'shell') {
    await bench();
    await shell();
  } else if (op === 'shellmk') await shell();
  else if (op === 'game') {
    await bench();
    await game();
  } else if (op === 'gamemk') await game();
  else if (op === 'dec') await dec();
  else {
    say({ stage: 'error', msg: '不認得的工作' });
    process.exit(2);
  }
  say({ stage: 'done', msg: '完成' });
})();
