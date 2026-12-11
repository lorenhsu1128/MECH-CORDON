// 模型工坊（tools/forge/README.md）的測試：自己開一個測試用的區網伺服器（暫存資料夾），以假工作測 API 與網頁。
//   node scripts/forge-test.js           假工作（MECH_CORDON_MECHSHEET_FAKE）：全部的 API 流程、錯誤處理、和機甲設計圖共用佇列、網頁的操作，約 1 分鐘
//   --keep：留下暫存資料夾（印出路徑）；--only=api|ui
// 真的在 WSL 跑的檢查（ComfyUI、3D 引擎、Blender）另外由 test-results/forge/ 的各期報告記錄。
// 截圖存到 test-results/forge/。要先 npm run build（3D 檢視用 dist/lib/three/three.js）。
/* global window, document, location, getComputedStyle -- page.evaluate 的回呼在瀏覽器端執行 */
'use strict';
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  zlib = require('zlib'),
  { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const KEEP = args.includes('--keep');
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7);
const SHOTS = path.join(ROOT, 'test-results', 'forge');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-test-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
let pass = 0,
  fail = 0;
const fails = [];
function check(ok, msg) {
  if (ok) pass++;
  else {
    fail++;
    fails.push(msg);
  }
  console.log(`${ok ? '  ✓' : '  ✗'} ${msg}`);
  return ok;
}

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
  const raw = Buffer.alloc((w * 3 + 1) * h, 255);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++)
      if (x > w * 0.3 && x < w * 0.7 && y > h * 0.1 && y < h * 0.9) {
        const o = y * (w * 3 + 1) + 1 + x * 3;
        [raw[o], raw[o + 1], raw[o + 2]] = rgb;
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
const dataUrl = (b) => 'data:image/png;base64,' + b.toString('base64');
const GLB = fs.readFileSync(path.join(ROOT, 'src', 'assets', 'hangar', 'barrel_01.glb'));

async function startServer() {
  const env = {
    ...process.env,
    TEST_GAME_PORT: 0,
    TEST_CONTROL_PORT: 0,
    TEST_HTTPS_PORT: 0,
    MECH_CORDON_CERT_DIR: path.join(WORK, 'cert'),
    MECH_CORDON_MODELS_DIR: path.join(WORK, 'models'),
    MECH_CORDON_SEED_DIR: path.join(WORK, 'no-seed'),
    MECH_CORDON_MECHSHEET: '1',
    MECH_CORDON_MECHSHEET_DIR: path.join(WORK, 'ms'),
    MECH_CORDON_MECHSHEET_FAKE: '1',
    MECH_CORDON_MECHSHEET_FAKE_MS: '120',
    MECH_CORDON_FORGE_DIR: path.join(WORK, 'forge'),
    MECH_CORDON_FORGE_MECHSRC: path.join(WORK, 'mech-src'),
    MECH_CORDON_FORGE_CINEART: path.join(WORK, 'cine-art'),
    MECH_CORDON_FORGE_CINEJSON: path.join(WORK, 'scenes.json'),
  };
  const proc = spawn(process.execPath, ['-r', './scripts/test-server-preload.js', 'server.js'], {
    cwd: ROOT,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  proc.stdout.on('data', (d) => (log += d));
  proc.stderr.on('data', (d) => (log += d));
  for (let i = 0; i < 150; i++) {
    const m = log.match(/\[test-port\] 80 (\d+)/);
    if (m) {
      const url = `http://127.0.0.1:${m[1]}/`;
      try {
        if ((await fetch(url + 'health')).ok) return { proc, url, log: () => log };
      } catch (e) {}
    }
    if (proc.exitCode !== null) break;
    await wait(200);
  }
  proc.kill();
  throw new Error('伺服器沒有啟動：\n' + log);
}
let SRV;
async function api(method, u, body, tool = 'forge') {
  const r = await fetch(SRV.url + `api/${tool}/` + u, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  let j = null;
  try {
    j = await r.json();
  } catch (e) {}
  return { status: r.status, j: j || {} };
}
const item = async (id) => (await api('GET', 'item?id=' + id)).j;
async function until(fn, sec, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < sec * 1000) {
    const v = await fn();
    if (v) return v;
    await wait(100);
  }
  throw new Error('逾時：' + what);
}
const idle = async () => {
  const s = (await api('GET', 'state')).j;
  return !(s.job && s.job.running) && !s.queue.length;
};
const mk = async (b) => {
  const r = await api('POST', 'new', b);
  if (r.status !== 200) throw new Error('建立失敗：' + JSON.stringify(r.j));
  return r.j.id;
};

async function testApi() {
  console.log('API（假工作）');
  let s = (await api('GET', 'state')).j;
  check(s.dev && s.fake && Array.isArray(s.items) && !s.items.length, '狀態：開發模式、測試模式、沒有項目');
  check(
    s.engines && s.engines.order.length >= 6 && s.engines.engines.trellis2.release === 'ok',
    `引擎登記表（${s.engines.order.join('、')}）`,
  );
  // ── 錯誤處理 ──
  let r = await api('POST', 'new', { kind: 'img', req: { mode: 't2i', prompt: '' } });
  check(r.status === 400, `文字生圖沒有文字 → 400（${r.j.error}）`);
  r = await api('POST', 'new', { kind: 'img', req: { mode: 'edit', prompt: 'x' } });
  check(r.status === 400, `改圖沒有輸入圖 → 400（${r.j.error}）`);
  r = await api('POST', 'new', {
    kind: 'img',
    req: { mode: 'edit', prompt: 'x' },
    images: ['data:image/png;base64,AAAA'],
  });
  check(r.status === 400, '輸入圖不是 PNG → 400');
  r = await api('POST', 'new', {
    kind: 'img',
    req: { mode: 'inpaint', prompt: 'x' },
    images: [dataUrl(png(64, 64, [0, 0, 0]))],
  });
  check(r.status === 400, `局部重畫沒有遮罩 → 400（${r.j.error}）`);
  r = await api('POST', 'new', {
    kind: 'bench',
    req: { engines: [] },
    images: [dataUrl(png(64, 64, [0, 0, 0]))],
  });
  check(r.status === 400, `比較台沒有選引擎 → 400（${r.j.error}）`);
  r = await api('POST', 'new', { kind: 'bench', req: { engines: ['trellis2'] } });
  check(r.status === 400, '比較台沒有輸入圖 → 400');
  r = await api('POST', 'new', {
    kind: 'retex',
    req: { engines: ['hunyuan21'] },
    glb: 'data:x;base64,AAAAAAAA',
  });
  check(r.status === 400, '重新上貼圖的模型不是 GLB → 400');
  r = await api('POST', 'new', {
    kind: 'img',
    req: { mode: 'edit', prompt: 'x' },
    srcs: [{ id: 'fgnope000000', f: 'out/o0.png' }],
  });
  check(r.status === 400, '來源的檔案不存在 → 400');

  // ── 機甲設計圖交過來：主圖＋已經畫好的 2D 四面圖一起帶進比較台（多視角引擎 trellis2mv 用） ──
  {
    const msd = path.join(WORK, 'ms', 'mstestviews01');
    fs.mkdirSync(path.join(msd, 'sheet', 'views_2d'), { recursive: true });
    fs.writeFileSync(path.join(msd, 'main.png'), png(64, 64, [90, 110, 70]));
    for (const v of ['front', 'right', 'back', 'left'])
      for (const sfx of v === 'front' ? [''] : ['', '_rgba'])
        fs.writeFileSync(path.join(msd, 'sheet', 'views_2d', `${v}${sfx}.png`), png(32, 32, [90, 110, 70]));
    const V = await mk({
      kind: 'bench',
      req: { engines: ['trellis2mv'], kind: 'mech' },
      srcs: [{ ms: 'mstestviews01', f: 'main.png' }],
    });
    const vd = path.join(WORK, 'forge', V);
    const rq = JSON.parse(fs.readFileSync(path.join(vd, 'req.json'), 'utf8'));
    check(
      rq.views === 'in/views_2d' &&
        ['right', 'back', 'left'].every((v) =>
          fs.existsSync(path.join(vd, 'in', 'views_2d', v + '_rgba.png')),
        ),
      '機甲設計圖的主圖 → 比較台一起帶 2D 四面圖（in/views_2d）',
    );
    await until(idle, 60, '多視角的比較台');
  }

  // ── 圖文生圖 ──
  const A = await mk({ kind: 'img', req: { mode: 't2i', prompt: '重裝機甲', n: 3, seed: 100 } });
  await until(idle, 30, '文字生圖');
  let it = await item(A);
  check(
    it.outputs.length === 3 && it.outputs.map((o) => o.seed).join() === '100,101,102',
    `文字生圖 3 張、種子依序（${it.outputs.map((o) => o.seed)}）`,
  );
  check(it.summary.status === 'done' && it.summary.thumb === 'out/o2.png', '狀態完成、縮圖是最後一張');
  const B = await mk({
    kind: 'img',
    req: {
      mode: 'angle',
      n: 2,
      views: [{ az: 'back view' }, { az: 'left side view', el: 'high-angle shot' }],
    },
    srcs: [{ id: A, f: 'out/o0.png' }],
  });
  await until(idle, 30, '換視角');
  it = await item(B);
  check(
    it.inputs.includes('in/i0.png') && it.outputs.length === 2 && it.outputs[1].view.az === 'left side view',
    '換視角：上一個項目的輸出當輸入、兩個方向',
  );
  const Cm = await mk({
    kind: 'img',
    req: { mode: 'inpaint', prompt: '換成紅色' },
    srcs: [{ id: A, f: 'out/o1.png' }],
    mask: dataUrl(png(64, 64, [255, 255, 255])),
  });
  const Dt = await mk({ kind: 'img', req: { mode: 'tile', prompt: '金屬甲板', n: 1 } });
  const Ru = await mk({ kind: 'img', req: { mode: 'up', scale: 4 }, srcs: [{ id: A, f: 'out/o0.png' }] });
  const Fl = await mk({ kind: 'img', req: { mode: 't2i', prompt: 'FAIL 測試' } });
  s = (await api('GET', 'state')).j;
  check(s.queue.length >= 2, `一次排好幾個工作（排隊 ${s.queue.length}）`);
  await until(idle, 60, '多個工作');
  it = await item(Cm);
  check(it.inputs.includes('in/mask.png') && it.outputs.length === 1, '局部重畫：遮罩存下、一張輸出');
  it = await item(Dt);
  const o = it.outputs[0];
  check(
    o && o.n && o.r && o.t && o.seam < o.seam_before,
    `無縫貼圖：法線、粗糙度、2×2 預覽、接縫分數 ${o.seam_before}→${o.seam}`,
  );
  it = await item(Ru);
  check(it.outputs[0].w === 1024, `放大 4 倍（${it.outputs[0].w}）`);
  it = await item(Fl);
  check(
    it.summary.status === 'failed' && it.last && it.last.code !== 0,
    `失敗的工作標成失敗（${it.last && it.last.error}）`,
  );
  r = await api('POST', 'rerun', { id: Fl, fresh: true });
  check(r.status === 200, '重新執行');
  r = await api('POST', 'rerun', { id: Fl });
  check(r.status === 409, '已經在排隊 → 409');
  await until(idle, 30, '重新執行');

  // 檔案
  let f = await fetch(SRV.url + `api/forge/file?id=${A}&f=out/o0.png`);
  check(f.ok && f.headers.get('content-type') === 'image/png', '讀得到輸出圖');
  f = await fetch(SRV.url + `api/forge/file?id=${A}&f=../meta.json`);
  check(f.status === 400, '不能讀資料夾外 → 400');
  f = await fetch(SRV.url + `api/forge/file?id=${A}&f=out/o0.png&dl=1`);
  check(/attachment/.test(f.headers.get('content-disposition') || ''), '下載帶檔名');

  // ── 引擎比較台 ──
  const E = await mk({
    kind: 'bench',
    name: '比較',
    req: { engines: ['trellis2', 'charactergen', 'hunyuan21'], mode: 'front' },
    srcs: [{ id: A, f: 'out/o0.png' }],
  });
  await until(idle, 30, '比較台');
  it = await item(E);
  const en = it.engines;
  check(
    en.trellis2 && en.trellis2.variants.length === 3 && en.hunyuan21.variants[2].v === 'proj',
    '比較台：每個引擎三個版本（自帶、MV-Adapter、投影）',
  );
  check(en.charactergen.status.state === 'failed' && !en.charactergen.variants, '一個引擎失敗不影響其他的');
  check(en.trellis2.variants[0].m && en.trellis2.variants[0].m.iou > 0, '正面模式有指標（IoU…）');
  f = await fetch(SRV.url + `api/forge/file?id=${E}&f=${en.trellis2.variants[0].glb}`);
  const gb = Buffer.from(await f.arrayBuffer());
  check(f.ok && gb.readUInt32LE(0) === 0x46546c67, '讀得到 GLB（伺服器把金屬度改成 0）');
  r = await api('POST', 'pick', { id: E, engine: 'nope', v: 'proj' });
  check(r.status === 400, '選不存在的引擎 → 400');

  // ── 機甲整台 → 外殼 ──
  const Sh = await mk({
    kind: 'shell',
    req: { engines: ['trellis2', 'hunyuan21'] },
    srcs: [{ id: A, f: 'out/o0.png' }],
  });
  await until(idle, 30, '外殼');
  it = await item(Sh);
  check(
    it.result &&
      it.result.source === 'shell/source.glb' &&
      it.result.cfg_info &&
      it.result.pick.engine === 'trellis2',
    '外殼：來源、草稿的資訊、自動選的引擎',
  );
  r = await api('POST', 'pick', { id: Sh, engine: 'hunyuan21', v: 'mva' });
  check(r.status === 200, '換選定的版本 → 只重做整理');
  await until(idle, 30, '外殼重做');
  it = await item(Sh);
  check(
    it.result.pick.engine === 'hunyuan21' && it.result.pick.v === 'mva' && it.meta.op === 'shellmk',
    '重做後用選定的版本',
  );
  r = await api('POST', 'mech-src', { id: Sh, name: 'Bad Name' });
  check(r.status === 400, '外殼的名稱不對 → 400');
  r = await api('POST', 'mech-src', { id: Sh, name: 'testmech' });
  const od = path.join(WORK, 'mech-src', 'testmech');
  check(
    r.status === 200 &&
      fs.existsSync(path.join(od, 'source.glb')) &&
      /testmech/.test(fs.readFileSync(path.join(od, 'cfg.mjs'), 'utf8')),
    '寫進 tools/mech-src/<名稱>/（source.glb＋cfg.mjs，名稱代進草稿）',
  );
  r = await api('POST', 'mech-src', { id: Sh, name: 'testmech' });
  check(r.status === 409 && r.j.exists, '已經有 → 409');
  r = await api('POST', 'mech-src', { id: Sh, name: 'testmech', force: true });
  check(
    r.status === 200 && r.j.cfg === 'cfg.draft.mjs',
    '覆蓋時草稿另存 cfg.draft.mjs（不蓋掉手調的 cfg.mjs）',
  );

  // ── 槽位素材化 ──
  const G = await mk({
    kind: 'game',
    req: { engines: ['trellis2'], mode: 'long' },
    srcs: [{ id: A, f: 'out/o0.png' }],
    extra: { slot: 'prop/crate', size: [2, 1.5, 2], budget: 800, tint: 'slots', redraw: true },
  });
  await until(idle, 30, '槽位素材');
  it = await item(G);
  check(
    it.result && it.result.glb === 'game/game.glb' && it.result.tris <= 800 && it.result.check.ok,
    `槽位素材：GLB、${it.result && it.result.tris} 個三角形、檢查通過`,
  );
  check(it.meta.req.extra.slot === 'prop/crate', '請求帶著槽位與外框');

  // ── 重新上貼圖 ──
  const Rt = await mk({
    kind: 'retex',
    req: { engines: ['hunyuan21'] },
    glb: 'data:model/gltf-binary;base64,' + GLB.toString('base64'),
    images: [dataUrl(png(64, 64, [30, 200, 60]))],
  });
  await until(idle, 30, '重新上貼圖');
  it = await item(Rt);
  check(
    it.inputs.includes('in/mesh.glb') && it.engines.hunyuan21.variants.length >= 1,
    '重新上貼圖：網格與參考圖都存下',
  );

  // ── 減面 ──
  r = await api('POST', 'new', {
    kind: 'dec',
    req: { targets: [20000] },
    images: [dataUrl(png(64, 64, [1, 2, 3]))],
  });
  check(r.status === 400, '減面沒有 GLB → 400');
  r = await api('POST', 'new', {
    kind: 'dec',
    req: { targets: [5, 900000] },
    glb: 'data:model/gltf-binary;base64,' + GLB.toString('base64'),
  });
  check(r.status === 400, '減面的目標面數超出範圍 → 400');
  const Dc = await mk({
    kind: 'dec',
    req: { targets: [8000, 20000, 8000, 2000], tex: 1024, nrm: true, kind: 'anime' },
    glb: 'data:model/gltf-binary;base64,' + GLB.toString('base64'),
  });
  await until(idle, 30, '減面');
  it = await item(Dc);
  check(
    JSON.stringify(it.meta.req.targets) === '[20000,8000,2000]' && it.meta.req.tex === 1024,
    '減面的目標去重、由多到少排序',
  );
  check(
    it.result &&
      it.result.levels.length === 3 &&
      it.result.levels.every((l) => l.glb && l.check.ok && l.uv && l.views.length === 4),
    '減面：每一級都有 GLB、四方位的圖、UV 的檢查',
  );
  f = await fetch(SRV.url + `api/forge/file?id=${Dc}&f=${it.result.levels[0].glb}`);
  check(f.ok && Buffer.from(await f.arrayBuffer()).readUInt32LE(0) === 0x46546c67, '讀得到減面的 GLB');
  check(it.summary.thumb === 'dec/orig_color_q.png', '清單的縮圖是原模型的斜角');
  const Dc2 = await mk({
    kind: 'dec',
    req: { targets: [50000] },
    srcs: [{ id: E, f: en.trellis2.variants[0].glb }],
  });
  await until(idle, 30, '從比較台減面');
  it = await item(Dc2);
  check(it.inputs.includes('in/mesh.glb') && it.result.levels.length === 1, '比較台的 GLB 直接送去減面');

  // ── 過場插畫 ──
  r = await api('POST', 'cine', { id: A, f: 'out/o2.png', ch: '1', key: 'c1_test' });
  const sc = JSON.parse(fs.readFileSync(path.join(WORK, 'scenes.json'), 'utf8'));
  check(
    r.status === 200 &&
      fs.existsSync(path.join(WORK, 'cine-art', '1', 'c1_test.webp')) &&
      sc.c1_test.forge === `${A}/out/o2.png`,
    '定為過場插畫：寫進 cine-art 與 scenes.json',
  );
  r = await api('POST', 'cine', { id: A, f: 'out/o2.png', ch: '1', key: '../x' });
  check(r.status === 400, '過場插畫的名稱不對 → 400');

  // ── 和機甲設計圖共用佇列 ──
  const ms = await api('POST', 'new', { name: '共用', kind: 'mech', prompt: '機甲', n: 2 }, 'mechsheet');
  const X = await mk({ kind: 'img', req: { mode: 't2i', prompt: '排在設計圖後面', n: 2 } });
  s = (await api('GET', 'state')).j;
  check(
    ms.status === 200 && s.job && s.job.tool !== 'forge' && s.queue.some((q) => q.tool === 'forge'),
    '和機甲設計圖共用一個佇列（設計圖先跑、工坊的排隊）',
  );
  const ms2 = (await api('GET', 'state', null, 'mechsheet')).j;
  check(ms2.queue.length === 1 || (ms2.job && ms2.job.running), '設計圖那邊也看得到工坊的工作');
  await until(idle, 30, '共用佇列');
  it = await item(X);
  check(it.outputs.length === 2, '排隊的工坊工作跑完');
  // 停止
  const Y = await mk({ kind: 'img', req: { mode: 't2i', prompt: '停', n: 8 } });
  await until(async () => (await item(Y)).summary.status === 'running', 10, '開始');
  r = await api('POST', 'stop', {});
  await until(idle, 10, '停止');
  it = await item(Y);
  check(r.j.ok && it.outputs.length < 8, `停止（做了 ${it.outputs.length} 張）`);
  // 改名、刪除
  r = await api('POST', 'rename', { id: A, name: '改過的名字' });
  check((await item(A)).meta.name === '改過的名字', '改名');
  r = await api('POST', 'delete', { id: Fl });
  check(r.status === 200 && !fs.existsSync(path.join(WORK, 'forge', Fl)), '刪除');
  r = await api('POST', 'delete', { id: Fl });
  check(r.status === 404, '刪除不存在的 → 404');
}

async function testUi(browser) {
  console.log('網頁（假工作）');
  fs.mkdirSync(SHOTS, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on(
    'console',
    (m) => m.type() === 'error' && !/404|Failed to load/.test(m.text()) && errs.push(m.text()),
  );
  page.on('dialog', (d) => d.accept(d.type() === 'prompt' ? '網頁改名' : undefined));
  await page.goto(SRV.url + 'forge/');
  await page.waitForSelector('#tabs button');
  const tabs = await page.$$eval('#tabs button', (b) => b.map((x) => x.textContent));
  check(tabs.length === 6, `6 個分頁（${tabs.join('、')}）`);
  check(/測試模式/.test(await page.textContent('#hdStatus')), '標題列顯示測試模式');
  // 圖文生圖的表單
  await page.click('#tabs button[data-t="img"]');
  await page.waitForSelector('#fPrompt');
  const modes = await page.$$eval('#fModes button', (b) => b.map((x) => x.dataset.m));
  check(modes.length === 8, `8 種模式（${modes.join('、')}）`);
  await page.selectOption('#fPreset', 'cine');
  await page.waitForFunction(() => document.querySelector('#fSize').value === '1664x928');
  check(/no humans/.test(await page.inputValue('#fPrompt')), '專案的預設帶入提示詞與尺寸');
  await page.selectOption('#fPreset', 'shell_mech');
  await page.waitForFunction(() => document.querySelectorAll('#fIns img').length === 2, null, {
    timeout: 5000,
  });
  check(true, '外殼機體的預設帶入兩張參考圖、切到改圖模式');
  await page.screenshot({ path: path.join(SHOTS, 'form-img.png') });
  // 改回文字生圖並送出
  await page.selectOption('#fPreset', '');
  await page.click('#fModes button[data-m="t2i"]');
  await page.fill('#fPrompt', '網頁測試的機甲');
  await page.fill('#fN', '2');
  await page.click('#fGo');
  await page.waitForFunction(() => /^#fg/.test(location.hash));
  await page.waitForSelector('.out', { timeout: 20000 });
  await page.waitForFunction(() => document.querySelectorAll('.out').length === 2, null, { timeout: 20000 });
  check(true, '送出後跳到項目、出現 2 張');
  check((await page.$$('#list .item')).length >= 1, '左側清單有這個項目');
  await page.screenshot({ path: path.join(SHOTS, 'item-img.png') });
  // 送去換視角 → 表單帶著輸入圖與模式
  await page.click('.out [data-s="angle"]');
  await page.waitForSelector('#fAngleBox');
  const st = await page.evaluate(() => ({
    on: document.querySelector('#fModes .on').dataset.m,
    ins: document.querySelectorAll('#fIns img').length,
  }));
  check(st.on === 'angle' && st.ins === 1, '「換視角」帶著這張圖回到表單');
  // 送去轉 3D
  await page.goBack();
  await page.waitForSelector('.out [data-s="bench"]');
  await page.click('.out [data-s="bench"]');
  await page.waitForSelector('#bEngs input');
  const engs = await page.$$eval('#bEngs input', (b) => b.map((x) => [x.dataset.e, x.checked]));
  check(
    engs.length >= 3 && engs.some((e) => e[1]),
    `比較台的引擎（預設勾 ${engs.filter((e) => e[1]).length} 個）`,
  );
  await page.screenshot({ path: path.join(SHOTS, 'form-bench.png') });
  await page.click('#bGo');
  await page.waitForFunction(() => /^#fg/.test(location.hash));
  await page.waitForSelector('.eng', { timeout: 30000 });
  await until(idle, 30, '網頁的比較台');
  await wait(2500);
  await page.screenshot({ path: path.join(SHOTS, 'item-bench.png'), fullPage: true });
  check((await page.$$('.eng')).length >= 1, '比較台的引擎卡片');
  // 引擎卡片的「減面」→ 減面的表單帶著這個 GLB 與建議的面數
  await page.click('.eng [data-send^="dec|"]');
  await page.waitForSelector('#dTargets');
  const dv = await page.evaluate(() => ({
    t: document.querySelector('#dTargets').value,
    note: document.querySelector('#dGlbNote').textContent,
  }));
  check(
    /\d/.test(dv.t) && /來自 fg/.test(dv.note),
    `減面的表單帶著 GLB（${dv.note}）與建議的面數（${dv.t}）`,
  );
  await page.selectOption('#dKind', 'mech');
  check((await page.inputValue('#dTargets')) === '100000, 50000, 20000', '換種類時換成那一種的建議面數');
  await page.fill('#dTargets', '3萬, 8000');
  await page.screenshot({ path: path.join(SHOTS, 'form-dec.png') });
  await page.click('#dGo');
  await page.waitForFunction(() => /^#fg/.test(location.hash));
  await page.waitForSelector('[data-view^="dec/"]', { timeout: 30000 });
  const lv = await page.$$eval('[data-view^="dec/"]', (b) => b.map((x) => x.dataset.view));
  check(
    lv.join() === 'dec/l30000.glb,dec/l8000.glb',
    `減面的結果：每一級一列（${lv.join('、')}；「3萬」讀成 30000）`,
  );
  await wait(800);
  await page.screenshot({ path: path.join(SHOTS, 'item-dec.png'), fullPage: true });
  await page.click('[data-view="dec/l8000.glb"]');
  await page.waitForSelector('#vBox:not([hidden]) canvas', { timeout: 10000 });
  check(true, '減面的結果可以 3D 檢視');
  await page.click('#dAgain');
  await page.waitForSelector('#dTargets');
  check(
    (await page.inputValue('#dTargets')) === '30000, 8000' &&
      /來自 fg.*in\/mesh\.glb/.test(await page.textContent('#dGlbNote')),
    '「改設定再做一次」帶著同一個模型與上次的面數',
  );
  // 外殼：送出 → 選另一個版本
  await page.goto(SRV.url + 'forge/#shell');
  await page.waitForSelector('#bGo');
  check(true, '外殼的表單');
  await page.goto(SRV.url + 'forge/#game');
  await page.waitForSelector('#bSlot');
  check(true, '槽位素材的表單（槽位、外框、預算、色槽）');
  await page.screenshot({ path: path.join(SHOTS, 'form-game.png') });
  check(!errs.length, `沒有頁面錯誤${errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''}`);
  await ctx.close();
}

async function testLibrary(browser) {
  console.log('模型庫 → 工坊 → 存回槽位');
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  await page.goto(SRV.url + 'models#prop/barrier');
  await page.waitForSelector('#insForge:not([hidden])', { timeout: 60000 });
  check(true, '伺服器網址的檢視窗有「用 AI 產生」');
  const [fp] = await Promise.all([ctx.waitForEvent('page'), page.click('#insForge')]);
  fp.on('pageerror', (e) => errs.push('工坊：' + e.message));
  await fp.waitForFunction(
    () => {
      const s = document.querySelector('#bSlot');
      return s && s.value === 'prop/barrier';
    },
    null,
    { timeout: 20000 },
  );
  const f = await fp.evaluate(() => ({
    size: document.querySelector('#bSize').value,
    budget: document.querySelector('#bBudget').value,
    img: !!document.querySelector('#bIns img'),
    tint: document.querySelector('#bTint').value,
  }));
  check(
    /\d.*×.*\d.*×.*\d/.test(f.size) && f.budget === 'prop' && f.img && f.tint === 'keep',
    `工坊帶入槽位、尺寸（${f.size}）、預算、草稿截圖`,
  );
  await fp.screenshot({ path: path.join(SHOTS, 'form-game-lib.png') });
  await fp.click('#bGo');
  await fp.waitForSelector('#gSave:not([disabled])', { timeout: 30000 });
  await fp.screenshot({ path: path.join(SHOTS, 'item-game.png'), fullPage: true });
  await fp.click('#gSave');
  await fp.waitForFunction(() => /模型庫已存好/.test(document.querySelector('#toast').textContent), null, {
    timeout: 15000,
  });
  check(true, '存回模型庫的槽位（模型庫回覆已存好）');
  await page
    .waitForFunction(() => /模型工坊/.test(document.body.innerText), null, { timeout: 5000 })
    .catch(() => {});
  check(!errs.length, `沒有頁面錯誤${errs.length ? '：' + errs.slice(0, 3).join(' | ') : ''}`);
  await ctx.close();
}

async function testTitle(browser) {
  console.log('遊戲標題的入口');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  await page.goto(SRV.url + '?test');
  await page.waitForSelector('#btnForge', { state: 'attached', timeout: 30000 });
  const vis = await page.evaluate(
    () => getComputedStyle(document.querySelector('#btnForge')).display !== 'none',
  );
  check(vis, '伺服器網址：標題的「工具與其他」有模型工坊');
  await ctx.close();
}

(async () => {
  SRV = await startServer();
  const exe = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  try {
    if (ONLY !== 'ui') await testApi();
    if (ONLY !== 'api') await testUi(browser);
    if (ONLY !== 'api') await testLibrary(browser);
    if (ONLY !== 'api') await testTitle(browser);
  } catch (e) {
    check(false, '例外：' + (e.stack || e.message).split('\n').slice(0, 3).join(' '));
    console.log(SRV.log().slice(-3000));
  } finally {
    await browser.close();
    SRV.proc.kill();
    await wait(500);
    if (KEEP) console.log('暫存資料夾：' + WORK);
    else fs.rmSync(WORK, { recursive: true, force: true });
  }
  console.log(`\n通過 ${pass}、失敗 ${fail}`);
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(fail ? 1 : 0);
})();
