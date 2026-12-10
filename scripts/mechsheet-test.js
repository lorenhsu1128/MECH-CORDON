// 機甲設計圖（tools/mechsheet/README.md）的測試：自己開一個測試用的區網伺服器（暫存資料夾），測 API 與網頁。
//   node scripts/mechsheet-test.js            假工作（MECH_CORDON_MECHSHEET_FAKE）：全部的 API 流程與錯誤處理＋網頁的操作，約 1 分鐘
//   node scripts/mechsheet-test.js --real     真的在 WSL 跑（ComfyUI、TRELLIS.2、MV-Adapter、Blender）：網頁操作的完整流程、計時，約 15～25 分鐘
//   --keep：留下暫存資料夾（印出路徑）；--only=api|ui：只跑一部分
// 截圖存到 test-results/mechsheet/。要先 npm run build（網頁的 3D 檢視用 dist/lib/three/three.js）。
/* global window, document, location -- page.evaluate 的回呼在瀏覽器端執行 */
'use strict';
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  zlib = require('zlib'),
  { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const REAL = args.includes('--real');
const KEEP = args.includes('--keep');
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7);
const SHOTS = path.join(ROOT, 'test-results', 'mechsheet');
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'mechsheet-test-'));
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

// ── 測試用的 PNG（白底＋中央色塊）──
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

// ── 伺服器 ──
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
    MECH_CORDON_MECHSHEET_DIR: path.join(WORK, 'data'),
  };
  if (!REAL) {
    env.MECH_CORDON_MECHSHEET_FAKE = '1';
    env.MECH_CORDON_MECHSHEET_FAKE_MS = '150';
  }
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
async function api(method, u, body) {
  const r = await fetch(SRV.url + 'api/mechsheet/' + u, {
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
const proj = async (id) => (await api('GET', 'project?id=' + id)).j;
async function until(fn, sec, what) {
  const t0 = Date.now();
  while (Date.now() - t0 < sec * 1000) {
    const v = await fn();
    if (v) return v;
    await wait(REAL ? 2000 : 100);
  }
  throw new Error('逾時：' + what);
}
const idle = async () => {
  const s = (await api('GET', 'state')).j;
  return !(s.job && s.job.running) && !s.queue.length;
};

// ── API（假工作）──
async function testApi() {
  console.log('API 與錯誤處理（假工作）');
  let s = (await api('GET', 'state')).j;
  check(
    s.dev === true && s.fake === true && Array.isArray(s.projects) && !s.projects.length,
    '狀態：開發模式、測試模式、沒有設計',
  );
  let r = await api('POST', 'new', { name: 'x' });
  check(r.status === 400, `沒有文字也沒有參考圖 → 400（${r.j.error}）`);
  r = await api('POST', 'new', { prompt: 'a', ref: 'data:image/png;base64,AAAA' });
  check(r.status === 400, `參考圖不是 PNG → 400（${r.j.error}）`);
  r = await api('POST', 'new', { prompt: 'a', ref: dataUrl(png(32, 32, [0, 0, 0])) });
  check(r.status === 400, '參考圖太小 → 400');
  // 只有文字
  r = await api('POST', 'new', { name: '文字機', kind: 'mech', prompt: '重裝二足機甲，橄欖綠', n: 4 });
  check(r.status === 200 && /^ms/.test(r.j.id), '建立只有文字的設計');
  const A = r.j.id;
  await until(idle, 30, '候選');
  let p = await proj(A);
  check(
    p.cands.length === 4 && p.cands.every((c) => c.round === 1 && !c.ref),
    `候選 4 張、第 1 批、沒有參考圖（${p.cands.length}）`,
  );
  check(!p.ref && !p.main && p.sheet.status === 'none', '還沒有主圖、四面圖');
  const seeds = p.cands.map((c) => c.seed);
  check(new Set(seeds).size === 4, '每張的種子不同');
  // 文字＋參考圖、機獸
  r = await api('POST', 'new', {
    name: '參考圖獸',
    kind: 'beast',
    prompt: '',
    ref: dataUrl(png(200, 160, [200, 80, 40])),
    n: 2,
  });
  const B = r.j.id;
  check(r.status === 200, '建立只有參考圖的機獸設計（文字空白）');
  await until(idle, 30, '候選 B');
  p = await proj(B);
  check(
    p.ref && p.cands.length === 2 && p.cands.every((c) => c.ref && c.kind === 'beast'),
    '參考圖存下、候選標記用了參考圖與機獸',
  );
  const refRes = await fetch(SRV.url + `api/mechsheet/file?id=${B}&f=ref.png`);
  check(refRes.ok && refRes.headers.get('content-type') === 'image/png', '讀得到參考圖');
  // 再一批：改文字、不用參考圖
  r = await api('POST', 'cands', { id: B, prompt: '獅型機獸', kind: 'beast', n: 3, useRef: false });
  check(r.status === 200, '再產生一批（改文字、不用參考圖）');
  r = await api('POST', 'cands', { id: B, n: 1 });
  check(r.status === 409, '同一個設計已經在產生候選 → 409');
  await until(idle, 30, '候選 B2');
  p = await proj(B);
  const r2 = p.cands.filter((c) => c.round === 2);
  check(
    p.cands.length === 5 && r2.length === 3 && r2.every((c) => !c.ref && c.text === '獅型機獸'),
    '第 2 批 3 張、編號接續、沒用參考圖',
  );
  check(r2.map((c) => c.idx).join() === '2,3,4', `第 2 批的編號是 2,3,4（${r2.map((c) => c.idx)}）`);
  check(p.meta.prompt === '獅型機獸', '設計的描述更新');
  // 檔案的路徑限制
  for (const [f, why] of [
    ['../meta.json', '上一層'],
    ['meta.json', '不在清單'],
    ['cands/c1.json', '候選的 json'],
    ['sheet/blender.log', '記錄檔'],
  ]) {
    const x = await fetch(SRV.url + `api/mechsheet/file?id=${A}&f=${encodeURIComponent(f)}`);
    check(x.status === 400, `不能讀 ${f}（${why}）→ ${x.status}`);
  }
  const x404 = await fetch(SRV.url + `api/mechsheet/file?id=${A}&f=main.png`);
  check(x404.status === 404, '還沒有主圖 → 404');
  const xid = await fetch(SRV.url + `api/mechsheet/file?id=..%2Fx&f=main.png`);
  check(xid.status === 400, '不合法的設計 id → 400');
  // 選主圖 → 四面圖
  r = await api('POST', 'pick', { id: A, idx: 99 });
  check(r.status === 404, '選不存在的候選 → 404');
  r = await api('POST', 'pick', { id: A, idx: 1 });
  check(r.status === 200, '選第 1 號候選當主圖');
  await until(async () => (await proj(A)).sheet.status === 'running', 10, '四面圖開始');
  r = await api('POST', 'pick', { id: A, idx: 2 });
  check(r.status === 409, '四面圖產生中不能換主圖 → 409');
  r = await api('POST', 'delete', { id: A });
  check(r.status === 409, '工作中不能刪除 → 409');
  await until(idle, 30, '四面圖');
  p = await proj(A);
  check(p.sheet.status === 'done', `四面圖完成（${p.sheet.status}）`);
  check(p.meta.mainFrom === 'cand' && p.meta.mainIdx === 1, '記下主圖來自第 1 號候選');
  const mainBuf = Buffer.from(
    await (await fetch(SRV.url + `api/mechsheet/file?id=${A}&f=main.png`)).arrayBuffer(),
  );
  const candBuf = fs.readFileSync(path.join(WORK, 'data', A, 'cands', 'c1.png'));
  check(mainBuf.equals(candBuf), '主圖＝選的那一張');
  const F = p.sheet.files;
  check(
    F['trellis.glb'] > 0 && F['mva.glb'] > 0 && F['sheet_trellis.png'] > 0 && F['sheet_mva.png'] > 0,
    '兩個 GLB 與兩張設定表都有（大小 > 0）',
  );
  check(
    ['trellis', 'render_trellis', 'mva', 'render_mva'].every((k) => p.sheet.times[k] != null),
    '各階段的時間都有記錄',
  );
  check(
    p.sheet.last && p.sheet.last.code === 0 && p.sheet.last.end > p.sheet.last.start,
    '上一次工作的結果：成功、有起訖時間',
  );
  for (const f of ['sheet/views_mva/front.png', 'sheet/views_trellis/left.png', 'sheet/mva.glb']) {
    const x = await fetch(SRV.url + `api/mechsheet/file?id=${A}&f=${encodeURIComponent(f)}&dl=1`);
    const cd = x.headers.get('content-disposition') || '';
    check(
      x.ok && /attachment/.test(cd) && /filename\*=UTF-8''/.test(cd),
      `下載 ${f}：attachment＋UTF-8 檔名`,
    );
    if (f.endsWith('.glb'))
      check(x.headers.get('content-type') === 'model/gltf-binary', 'GLB 的 Content-Type');
  }
  check(
    /%E6%96%87%E5%AD%97%E6%A9%9F/.test(
      (await fetch(SRV.url + `api/mechsheet/file?id=${A}&f=sheet%2Fmva.glb&dl=1`)).headers.get(
        'content-disposition',
      ),
    ),
    '下載的檔名用設計的名稱（文字機）',
  );
  check(/==== 結束：完成/.test(p.log), '工作記錄有寫結束');
  // 停止與接著跑
  r = await api('POST', 'sheet', { id: A });
  await until(
    async () => {
      const q = await proj(A);
      return q.job && q.job.running && q.job.stage === 'trellis_export' && q;
    },
    15,
    '跑到輸出 GLB',
  );
  r = await api('POST', 'stop', {});
  check(r.j.ok === true, '停止工作');
  await until(idle, 10, '停止後閒置');
  p = await proj(A);
  check(
    p.sheet.status === 'incomplete' ||
      p.sheet.status === 'failed' ||
      // 動漫人物先做 2D 四面圖：停在 3D 時已經有一個版本
      (p.sheet.status === 'partial' && p.sheet.files['sheet_2d.png'] > 0),
    `停止後的狀態：${p.sheet.status}（${p.sheet.last && p.sheet.last.error}；${Object.keys(p.sheet.files)
      .filter((k) => p.sheet.files[k])
      .join(',')}）`,
  );
  check(p.sheet.last && p.sheet.last.code === -1 && p.sheet.last.error === '已停止', '記成「已停止」');
  r = await api('POST', 'sheet', { id: A, resume: true });
  check(r.status === 200, '接著跑');
  r = await api('POST', 'sheet', { id: A, resume: true });
  check(r.status === 409, '重複排同一個工作 → 409');
  await until(idle, 30, '接著跑完成');
  p = await proj(A);
  check(p.sheet.status === 'done', '接著跑之後完成');
  // 上貼圖失敗＝只完成原貼圖版
  r = await api('POST', 'new', {
    name: 'MVAFAIL 測試',
    prompt: 'x',
    main: dataUrl(png(120, 160, [90, 90, 90])),
  });
  const C = r.j.id;
  check(r.status === 200, '直接上傳主圖建立設計');
  await until(idle, 30, 'MVAFAIL');
  p = await proj(C);
  check(p.cands.length === 0 && p.main && p.meta.mainFrom === 'upload', '上傳的主圖：沒有候選、主圖來自上傳');
  check(
    p.sheet.status === 'partial' && /MV-Adapter/.test(p.sheet.last.error),
    `上貼圖失敗 → 只完成原貼圖版（${p.sheet.last.error}）`,
  );
  check(
    p.sheet.files['sheet_trellis.png'] > 0 && !p.sheet.files['sheet_mva.png'],
    '原貼圖版的設定表在、MV-Adapter 版沒有',
  );
  // 投影版略過（主圖和 3D 形狀對不上）＝照樣完成
  r = await api('POST', 'new', {
    name: 'PROJSKIP 測試',
    prompt: 'x',
    main: dataUrl(png(120, 160, [90, 90, 90])),
  });
  const PS = r.j.id;
  await until(idle, 30, 'PROJSKIP');
  p = await proj(PS);
  check(
    p.sheet.status === 'done' && /對不上/.test(p.sheet.projSkip) && !p.sheet.files['proj.glb'],
    `投影版略過 → 其他版本完成（${p.sheet.status}，${p.sheet.projSkip}）`,
  );
  await api('POST', 'delete', { id: PS });
  // 換主圖（上傳）→ 重新產生
  await api('POST', 'rename', { id: C, name: '換主圖測試' });
  r = await api('POST', 'main', { id: C, main: dataUrl(png(130, 170, [10, 100, 10])) });
  check(r.status === 200, '上傳新的主圖');
  await until(idle, 30, '換主圖');
  p = await proj(C);
  check(p.meta.name === '換主圖測試' && p.sheet.status === 'done', '改名、換主圖之後重新產生並完成');
  // 候選失敗
  r = await api('POST', 'new', { name: '失敗', prompt: 'FAIL 測試', n: 2 });
  const D = r.j.id;
  await until(idle, 30, '失敗');
  p = await proj(D);
  check(
    p.summary.cands === 'failed' && /失敗/.test(p.lastCands.error),
    `候選失敗的狀態與訊息（${p.lastCands.error}）`,
  );
  // 排隊
  const q1 = (await api('POST', 'new', { name: '排隊1', prompt: 'a', n: 4 })).j.id;
  const q2 = (await api('POST', 'new', { name: '排隊2', prompt: 'b', n: 4 })).j.id;
  await wait(50);
  s = (await api('GET', 'state')).j;
  check(
    s.job && s.job.running && s.job.id === q1 && s.queue.length === 1 && s.queue[0].id === q2,
    '第二個工作排在後面',
  );
  check((await proj(q2)).summary.cands === 'queued', '排隊中的設計顯示「排隊」');
  await until(idle, 30, '排隊');
  check((await proj(q2)).cands.length === 4, '排隊的工作之後也完成');
  // 停止也清掉排隊
  await api('POST', 'cands', { id: q1, n: 8 });
  await api('POST', 'cands', { id: q2, n: 8 });
  await wait(100);
  await api('POST', 'stop', {});
  await until(idle, 10, '停止全部');
  s = (await api('GET', 'state')).j;
  check(!s.queue.length, '停止時排隊的也清掉');
  // 刪除
  r = await api('POST', 'delete', { id: D });
  check(r.status === 200 && !fs.existsSync(path.join(WORK, 'data', D)), '刪除設計（資料夾移除）');
  check((await api('GET', 'project?id=' + D)).status === 404, '刪除後讀不到');
  s = (await api('GET', 'state')).j;
  check(
    s.projects.length === 5 && s.projects[0].created >= s.projects[4].created,
    `清單 5 個、新的在前（${s.projects.length}）`,
  );
  // 伺服器重新啟動：資料保留
  SRV.proc.kill();
  await wait(800);
  SRV = await startServer();
  s = (await api('GET', 'state')).j;
  check(s.projects.length === 5 && (await proj(A)).sheet.status === 'done', '伺服器重新啟動後設計與結果都在');
  const st = (await api('GET', 'state')).j;
  check(!st.job && !st.queue.length, '重新啟動後沒有殘留的工作');
}

// ── 種類、子類型與四面圖的方向（假工作）──
const glbJson = (b) => JSON.parse(b.slice(20, 20 + b.readUInt32LE(12)).toString('utf8'));
async function testKinds() {
  console.log('種類、子類型、方向（假工作）');
  const types = await (await fetch(SRV.url + 'mechsheet/types.json')).json();
  check(
    types.order.length === 7 && types.kinds.vehicle.subs.heli && types.kinds.anime.subs.tpose,
    `網頁讀得到 types.json（${types.order.join('、')}）`,
  );
  let r = await api('POST', 'new', {
    name: '直升機',
    kind: 'vehicle',
    sub: 'heli',
    prompt: '雙旋翼運輸直升機',
    n: 2,
  });
  const H = r.j.id;
  await until(idle, 30, '直升機候選');
  let p = await proj(H);
  check(p.meta.kind === 'vehicle' && p.meta.sub === 'heli', '設計記下種類與子類型（載具・直升機）');
  check(
    p.cands.every((c) => c.kind === 'vehicle' && c.sub === 'heli'),
    '候選記下種類與子類型',
  );
  r = await api('POST', 'new', { name: '錯的子類型', kind: 'weapon', sub: '../x', prompt: 'a', n: 1 });
  const W = r.j.id;
  await until(idle, 30, '武器');
  p = await proj(W);
  check(p.meta.sub === 'gun' && p.cands[0].sub === 'gun', `不認得的子類型改成第一個（${p.meta.sub}）`);
  r = await api('POST', 'new', { name: '不限', kind: 'free', sub: 'heli', prompt: '機械蜻蜓', n: 1 });
  const F = r.j.id;
  await until(idle, 30, '不限');
  p = await proj(F);
  check(p.meta.kind === 'free' && p.meta.sub === '', '不限種類沒有子類型');
  r = await api('POST', 'new', { name: 'x', kind: 'nope', prompt: 'a', n: 1 });
  await until(idle, 30, 'nope');
  check((await proj(r.j.id)).meta.kind === 'mech', '不認得的種類改成機甲');
  await api('POST', 'delete', { id: r.j.id });
  // 同一個設計換種類再產生一批：四面圖照選的那張的種類
  await api('POST', 'cands', { id: H, kind: 'mech', prompt: '機器人', n: 1 });
  await until(idle, 30, '換種類');
  p = await proj(H);
  check(
    p.meta.kind === 'mech' && p.cands.find((c) => c.round === 2).kind === 'mech',
    '換種類再產生一批（第 2 批是機甲）',
  );
  r = await api('POST', 'pick', { id: H, idx: 0 });
  await until(idle, 30, '直升機四面圖');
  p = await proj(H);
  check(
    p.meta.sheetKind === 'vehicle' && p.meta.sheetSub === 'heli',
    '四面圖照選的候選的種類（載具・直升機）',
  );
  check(
    p.sheet.status === 'done' && p.sheet.orient && p.sheet.orient.mode === 'long',
    `載具的轉正方式＝long（${JSON.stringify(p.sheet.orient)}）`,
  );
  check(p.sheet.orient.auto === 30 && p.sheet.orient.user === 0, '寫下自動轉正的角度');
  // GLB 套上方向
  const raw = fs.readFileSync(path.join(WORK, 'data', H, 'sheet', 'mva.glb'));
  let g = Buffer.from(
    await (await fetch(SRV.url + `api/mechsheet/file?id=${H}&f=sheet%2Fmva.glb`)).arrayBuffer(),
  );
  let J = glbJson(g);
  let root = J.nodes[J.scenes[J.scene || 0].nodes[0]];
  check(
    root.name === 'mechsheet_orient' && Math.abs(root.rotation[1] - Math.sin(Math.PI / 12)) < 1e-6,
    'GLB 包一個轉 30° 的節點',
  );
  check(
    g.length >= raw.length && g.slice(-1000).equals(raw.slice(-1000)) && g.length % 4 === 0,
    'GLB 的二進位部分不變、長度是 4 的倍數',
  );
  // 手動轉
  const t0 = (await proj(H)).sheet.last.end;
  r = await api('POST', 'orient', { id: H, turn: 90 });
  check(r.status === 200 && r.j.user === 90, '轉 90°');
  r = await api('POST', 'orient', { id: H, turn: 90 });
  check(r.status === 409, '重新算繪中不能再轉 → 409');
  await until(idle, 30, '重新算繪');
  p = await proj(H);
  check(
    p.sheet.status === 'done' &&
      p.sheet.last.end > t0 &&
      p.sheet.orient.user === 90 &&
      p.sheet.orient.auto === 30,
    '只重新算繪：完成、自動角度保留',
  );
  check(
    p.sheet.files['trellis.glb'] > 0 && p.sheet.files['sheet_mva.png'] > 0,
    'GLB 沒有重做、設定表重新產生',
  );
  check(!/trellis_load/.test(p.log.split('====').pop()), '重新算繪沒有跑 TRELLIS');
  await api('POST', 'orient', { id: H, turn: 180 });
  await until(idle, 30, '轉 180');
  p = await proj(H);
  check(p.sheet.orient.user === -90, `角度維持在 −180～180（90＋180 → ${p.sheet.orient.user}）`);
  g = Buffer.from(
    await (await fetch(SRV.url + `api/mechsheet/file?id=${H}&f=sheet%2Ftrellis.glb&dl=1`)).arrayBuffer(),
  );
  root = glbJson(g).nodes.find((n) => n.name === 'mechsheet_orient');
  check(
    Math.abs(root.rotation[1] - Math.sin((-60 * Math.PI) / 360)) < 1e-6,
    '下載的 GLB 是合計的角度（30 − 90 ＝ −60°）',
  );
  await api('POST', 'orient', { id: H, tilt: -10 });
  await until(idle, 30, '俯仰');
  p = await proj(H);
  check(p.sheet.orient.pitch === -10 && p.sheet.orient.user === -90, '機頭抬高 10°（左右的角度保留）');
  g = Buffer.from(
    await (await fetch(SRV.url + `api/mechsheet/file?id=${H}&f=sheet%2Fmva.glb`)).arrayBuffer(),
  );
  root = glbJson(g).nodes.find((n) => n.name === 'mechsheet_orient');
  check(
    Math.abs(Math.hypot(...root.rotation) - 1) < 1e-9 && Math.abs(root.rotation[0]) > 0.01,
    'GLB 的旋轉包含俯仰（單位四元數）',
  );
  await api('POST', 'orient', { id: H, tilt: 100 });
  await until(idle, 30, '俯仰上限');
  check((await proj(H)).sheet.orient.pitch === 45, '俯仰最多 ±45°');
  await api('POST', 'orient', { id: H, set: 0 });
  await until(idle, 30, '重設');
  p = await proj(H);
  check(p.sheet.orient.user === 0 && p.sheet.orient.pitch === 0, '重設（左右與俯仰都歸零）');
  r = await api('POST', 'orient', { id: F, turn: 90 });
  check(r.status === 400, '還沒有 3D 模型不能轉 → 400');
  // 機甲：不轉、GLB 原樣
  r = await api('POST', 'new', {
    name: '機甲上傳',
    kind: 'mech',
    main: dataUrl(png(120, 160, [90, 90, 90])),
  });
  await until(idle, 30, '機甲上傳');
  p = await proj(r.j.id);
  check(p.sheet.orient.mode === 'front' && p.sheet.orient.auto === 0, '機甲：正面、不轉');
  g = Buffer.from(
    await (await fetch(SRV.url + `api/mechsheet/file?id=${r.j.id}&f=sheet%2Fmva.glb`)).arrayBuffer(),
  );
  {
    const J = glbJson(g);
    check(
      !J.nodes.some((n) => n.name === 'mechsheet_orient') &&
        J.materials.every((m) => m.pbrMetallicRoughness.metallicFactor === 0) &&
        g.length >= raw.length - 64,
      '角度是 0 時 GLB 不加旋轉節點、金屬度歸零（TRELLIS 常把整個物體判成金屬，看起來發黑）',
    );
  }
  // 上傳主圖時選的種類
  r = await api('POST', 'main', {
    id: W,
    main: dataUrl(png(160, 120, [90, 90, 90])),
    kind: 'vehicle',
    sub: 'tracked',
  });
  await until(idle, 30, '上傳換種類');
  p = await proj(W);
  check(
    p.meta.sheetKind === 'vehicle' && p.meta.sheetSub === 'tracked' && p.sheet.orient.mode === 'long',
    '上傳主圖照選的種類（履帶）',
  );
  // 動漫人物：姿勢（T／A pose）、正面不轉、MV-Adapter 用動漫的提示詞
  const up = r.j.id;
  r = await api('POST', 'new', {
    name: '動漫',
    kind: 'anime',
    sub: 'apose',
    prompt: '1girl, silver hair',
    n: 1,
  });
  const A = r.j.id;
  await until(idle, 30, '動漫候選');
  p = await proj(A);
  check(
    p.meta.kind === 'anime' && p.meta.sub === 'apose' && p.cands[0].sub === 'apose',
    '動漫人物記下姿勢（A pose）',
  );
  r = await api('POST', 'main', {
    id: A,
    main: dataUrl(png(120, 160, [200, 180, 170])),
    kind: 'anime',
    sub: 'tpose',
  });
  await until(idle, 30, '動漫上傳');
  p = await proj(A);
  const ao = JSON.parse(fs.readFileSync(path.join(WORK, 'data', A, 'sheet', 'orient.json'), 'utf8'));
  check(
    p.sheet.orient.mode === 'front' && p.sheet.orient.auto === 0 && /anime/.test(ao.tex),
    `動漫人物：正面不轉、貼圖的提示詞是動漫（${ao.tex}）`,
  );
  for (const id of [H, W, F, up, A]) await api('POST', 'delete', { id });
}

// 網頁：類型的選擇與方向的按鈕
async function testKindsUi(browser) {
  console.log(`網頁：類型與方向（${REAL ? 'WSL 實際執行' : '假工作'}）`);
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  await page.goto(SRV.url + 'mechsheet/#new');
  await page.waitForSelector('#fKind [data-k="vehicle"]');
  check((await page.$$('#fKind [data-k]')).length === 7, '七種類型');
  await page.click('#fKind [data-k="anime"]');
  check(
    (await page.isVisible('#fKind .subLb')) && (await page.textContent('#fKind .subLb')) === '姿勢',
    '動漫人物：出現「姿勢」選單',
  );
  check(
    JSON.stringify(await page.$$eval('#fKind select option', (o) => o.map((x) => x.textContent))) ===
      '["T pose","A pose"]',
    '姿勢有 T pose 與 A pose',
  );
  await page.fill('#fPrompt', '銀髮的女孩');
  check(await page.isVisible('.cjkWarn'), '動漫人物的文字寫中文時提醒用英文');
  await page.fill('#fPrompt', '1girl, silver hair');
  check(await page.isHidden('.cjkWarn'), '英文時不提醒');
  await page.click('#fKind [data-k="mech"]');
  await page.fill('#fPrompt', '銀色的機甲');
  check(
    (await page.isHidden('.cjkWarn')) && (await page.isHidden('#fKind .subLb')),
    '機甲寫中文不提醒、沒有姿勢選單',
  );
  check(await page.isHidden('#fKind select'), '機甲沒有子類型的選單');
  await page.click('#fKind [data-k="vehicle"]');
  check(await page.isVisible('#fKind select'), '載具：出現子類型的選單');
  await page.selectOption('#fKind select', 'heli');
  check(/直升機/.test(await page.getAttribute('#fPrompt', 'placeholder')), '文字描述的範例跟著類型換');
  await page.fill('#fName', REAL ? '實測 直升機' : '網頁直升機');
  await page.fill(
    '#fPrompt',
    '雙旋翼的重型運輸直升機，機身下方吊著一個貨櫃，機首有探照燈與機砲，沙色與深灰色塗裝',
  );
  await page.selectOption('#fN', '2');
  await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-k1-new.png`) });
  await page.click('#fGo');
  await page.waitForFunction(() => /^#ms/.test(location.hash), null, { timeout: 10000 });
  const id = await page.evaluate(() => location.hash.slice(1));
  await page.waitForFunction(() => document.querySelectorAll('#pCandGrid .cand').length >= 2, null, {
    timeout: REAL ? 600000 : 30000,
  });
  check(/載具・直升機/.test(await page.textContent('#pCandGrid .round')), '候選的標題寫出「載具・直升機」');
  check(/載具・直升機/.test(await page.textContent('#pHead')), '設計的標題寫出類型');
  check((await page.$eval('#cKind select', (e) => e.value)) === 'heli', '設計頁的類型選單停在直升機');
  await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-k2-cands.png`), fullPage: true });
  await (await page.$$('#pCandGrid [data-pick]'))[0].click();
  const st = await until(
    async () => {
      const q = await proj(id);
      return ['done', 'partial', 'failed'].includes(q.sheet.status) && q.sheet.status;
    },
    REAL ? 900 : 30,
    '直升機四面圖',
  );
  check(st === 'done', `直升機的四面圖：${st}`);
  await page.waitForSelector('.orient', { timeout: 10000 });
  const note = await page.textContent('.orient');
  check(/自動轉正|沒有自動轉正/.test(note), `方向列：${note.replace(/\s+/g, ' ').slice(0, 80)}`);
  await page.screenshot({
    path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-k3-result.png`),
    fullPage: true,
  });
  const before = (await proj(id)).sheet.last.end;
  await page.click('.orient [data-turn="180"]');
  await until(
    async () => (await proj(id)).sheet.orient.user === 180 || (await proj(id)).sheet.orient.user === -180,
    10,
    '轉',
  );
  await until(
    async () => {
      const q = await proj(id);
      return q.sheet.status === 'done' && q.sheet.last.end > before;
    },
    REAL ? 300 : 30,
    '重新算繪',
  );
  await page.waitForFunction(
    () => document.querySelector('.orient button') && !document.querySelector('.orient button').disabled,
    null,
    { timeout: 15000 },
  );
  check(/手動/.test(await page.textContent('.orient')), '轉 180° 之後顯示手動的角度');
  const b4 = (await proj(id)).sheet.last.end;
  await page.click('.orient [data-turn="t-5"]');
  await until(
    async () => {
      const q = await proj(id);
      return q.sheet.status === 'done' && q.sheet.last.end > b4;
    },
    REAL ? 300 : 30,
    '俯仰重新算繪',
  );
  await page.waitForFunction(
    () => /機頭抬高 5°/.test((document.querySelector('.orient') || {}).textContent || ''),
    null,
    {
      timeout: 15000,
    },
  );
  check(true, '「機頭抬高 5°」之後顯示俯仰');
  await page.screenshot({
    path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-k4-turned.png`),
    fullPage: true,
  });
  check(!errs.length, `頁面沒有錯誤${errs.length ? '：' + errs.join('｜') : ''}`);
  await ctx.close();
  return id;
}

// ── 網頁 ──
async function testUi(browser) {
  console.log(`網頁的操作（${REAL ? 'WSL 實際執行' : '假工作'}）`);
  fs.mkdirSync(SHOTS, { recursive: true });
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
  const page = await ctx.newPage();
  const errs = [];
  page.on('pageerror', (e) => errs.push('pageerror: ' + e.message));
  page.on(
    'console',
    (m) => m.type() === 'error' && !/404|409/.test(m.text()) && errs.push('console: ' + m.text()),
  );
  await page.goto(SRV.url + 'mechsheet/');
  await page.waitForSelector('#fGo');
  check(await page.isVisible('#fName'), '打開網頁就是「新設計」');
  const hd = await page.textContent('#hdStatus');
  check(REAL ? /WSL 環境 OK|檢查/.test(hd) : /測試模式/.test(hd), `上方的狀態：${hd.trim().slice(0, 60)}`);
  if (REAL) {
    await page.waitForFunction(
      () => /WSL 環境 OK|缺|讀不到/.test(document.getElementById('hdStatus').textContent),
      null,
      { timeout: 60000 },
    );
    check(/WSL 環境 OK/.test(await page.textContent('#hdStatus')), 'WSL 環境檢查全部通過');
  }
  const T = Date.now();
  const times = {};
  // 1. 文字＋參考圖（參考圖用選檔）
  const refFile = REAL
    ? path.join(ROOT, 'mechsheet-data', 't_sheet', 'main.png')
    : path.join(WORK, 'ref.png');
  if (!REAL) fs.writeFileSync(refFile, png(240, 320, [60, 90, 40]));
  await page.fill('#fName', REAL ? '實測 砲擊型改' : '網頁測試機');
  await page.fill(
    '#fPrompt',
    '以參考圖為基礎，改成沙漠迷彩的長程砲擊型：雙肩各一門長砲管，頭部改成單眼感測器，米色與棕色裝甲',
  );
  const [fc] = await Promise.all([page.waitForEvent('filechooser'), page.click('#fDrop')]);
  await fc.setFiles(refFile);
  await page.waitForSelector('#fDrop img');
  check(true, '選檔放進參考圖並顯示預覽');
  await page.selectOption('#fN', REAL ? '2' : '4');
  await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-1-new.png`) });
  await page.click('#fGo');
  await page.waitForFunction(() => /^#ms/.test(location.hash), null, { timeout: 10000 });
  const id = await page.evaluate(() => location.hash.slice(1));
  check(true, `產生候選後切到設計頁（${id}）`);
  const nC = REAL ? 2 : 4;
  let t0 = Date.now();
  await page.waitForFunction((n) => document.querySelectorAll('#pCandGrid .cand').length >= n, nC, {
    timeout: REAL ? 600000 : 30000,
  });
  times.cands1 = (Date.now() - t0) / 1000;
  check(true, `候選 ${nC} 張出現在畫面上（${times.cands1.toFixed(0)} 秒，含啟動 ComfyUI）`);
  check(/文字＋參考圖|測試/.test(await page.textContent('#pCandGrid .round')), '候選的分批標題寫出產生方式');
  check(await page.isVisible('#cUseRef'), '設計頁顯示參考圖與「用這張參考圖」');
  await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-2-cands.png`), fullPage: true });
  // 2. 再一批：只有文字（取消參考圖）、機獸
  await page.fill('#cPrompt', '獅型的四足機獸，鬃毛是放熱鰭片，背上一門雙聯砲，深紅與黑色裝甲');
  await page.click('#cKind button[data-k="beast"]');
  await page.uncheck('#cUseRef');
  await page.selectOption('#cN', '2');
  await page.click('#cGo');
  t0 = Date.now();
  await page.waitForFunction((n) => document.querySelectorAll('#pCandGrid .cand').length >= n, nC + 2, {
    timeout: REAL ? 600000 : 30000,
  });
  times.cands2 = (Date.now() - t0) / 1000;
  const rounds = await page.$$eval('#pCandGrid .round', (els) => els.map((e) => e.textContent));
  check(
    rounds.length === 2 &&
      /第 2 批/.test(rounds[0]) &&
      /只有文字|測試/.test(rounds[0]) &&
      /機獸/.test(rounds[0]),
    `第 2 批排在最上面、只有文字、機獸（${times.cands2.toFixed(0)} 秒）`,
  );
  // 放大圖
  await page.click('#pCandGrid .cand img');
  check(await page.isVisible('#lightbox img'), '點候選放大');
  await page.keyboard.press('Escape');
  check(!(await page.isVisible('#lightbox')), 'Esc 關閉放大');
  // 3. 選第 1 批的第一張 → 四面圖
  const pickBtns = await page.$$('#pCandGrid [data-pick]');
  await pickBtns[pickBtns.length - nC].click();
  t0 = Date.now();
  await page.waitForSelector('#pSheetStatus .steps', { timeout: 30000 });
  check(true, '選定主圖後出現四面圖的進度');
  check(await page.isVisible('#pCandGrid .cand.main'), '選的那張標成「目前的主圖」');
  await page.screenshot({
    path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-3-progress.png`),
    fullPage: true,
  });
  await page.waitForSelector('#pResult .sheetImg', { timeout: REAL ? 900000 : 30000 });
  // 原貼圖版先完成時畫面就有結果：以伺服器的狀態等整個工作結束，再等畫面更新（每 2 秒輪詢）
  const st = await until(
    async () => {
      const q = await proj(id);
      return ['done', 'partial', 'failed'].includes(q.sheet.status) && q.sheet.status;
    },
    REAL ? 900 : 30,
    '四面圖結束',
  );
  check(st === 'done', `伺服器的狀態：${st}`);
  await page.waitForFunction(() => document.querySelectorAll('#pResult [data-tab]').length >= 3, null, {
    timeout: 10000,
  });
  times.sheet = (Date.now() - t0) / 1000;
  check(true, `四面圖完成（${times.sheet.toFixed(0)} 秒）`);
  const tabs = await page.$$eval('#pResult [data-tab]', (els) => els.map((e) => e.textContent));
  check(
    tabs.length >= 3 &&
      /投影|2D/.test(tabs[0]) &&
      tabs.some((t) => /MV-Adapter/.test(t)) &&
      /原貼圖/.test(tabs[tabs.length - 1]),
    `各版本的分頁：${tabs.join('／')}`,
  );
  check((await page.$$('#pResult .views img')).length === 4, '四張單面圖');
  const imgsOk = await page.$$eval('#pResult img', (els) =>
    els.every((e) => e.complete && e.naturalWidth > 0),
  );
  check(imgsOk, '結果的圖片都讀得到');
  check(/整個工作/.test(await page.textContent('#pSheetStatus')), '顯示各階段與整個工作的時間');
  await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-4-result.png`), fullPage: true });
  // 4. 3D 檢視
  await page.click('#r3d');
  await page.waitForFunction(() => window.__ms.viewer && window.__ms.viewer.loaded, null, { timeout: 60000 });
  const info = await page.textContent('.viewer .vInfo');
  check(/三角形/.test(info), `3D 檢視載入 GLB（${info.trim()}）`);
  const box = await page.$('.viewer canvas');
  await box.scrollIntoViewIfNeeded();
  const bb = await box.boundingBox();
  await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
  await page.mouse.down();
  await page.mouse.move(bb.x + bb.width / 2 + 200, bb.y + bb.height / 2, { steps: 8 });
  await page.mouse.up();
  await wait(400);
  const camMoved = await page.evaluate(() => Math.abs(window.__ms.viewer.camera.position.x) > 0.3);
  check(camMoved, '拖曳可以轉動');
  await page.click('.vTools [data-v="180"]');
  await wait(200);
  const back = await page.evaluate(() => window.__ms.viewer.camera.position.z < 0);
  check(back, '「背面」按鈕把鏡頭轉到背後');
  const px = await page.evaluate(() => {
    const v = window.__ms.viewer;
    v.renderer.render(v.scene, v.camera);
    const c = v.renderer.domElement;
    const g = v.renderer.getContext();
    const p = new Uint8Array(4);
    g.readPixels(Math.floor(c.width / 2), Math.floor(c.height / 2), 1, 1, g.RGBA, g.UNSIGNED_BYTE, p);
    return [...p];
  });
  check(px[3] > 0, `畫面中央畫到模型（${px}）`);
  await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-5-3d.png`) });
  // 換分頁：3D 跟著換
  await page.click('#pResult [data-tab="trellis"]');
  await page.waitForFunction(
    () => window.__ms.viewer && window.__ms.viewer.loaded && window.__ms.tab === 'trellis',
    null,
    { timeout: 60000 },
  );
  check(/原貼圖/.test(await page.textContent('.viewer .vInfo')), '切到原貼圖版，3D 換成它的 GLB');
  check(/sheet_trellis/.test(await page.getAttribute('#pResult .sheetImg', 'src')), '設定表換成原貼圖版');
  // 下載
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#pResult a.btn >> nth=1')]);
  const dlPath = path.join(WORK, 'dl.glb');
  await dl.saveAs(dlPath);
  const glbHead = fs.readFileSync(dlPath).slice(0, 4).toString();
  check(glbHead === 'glTF' && /\.glb$/.test(dl.suggestedFilename()), `下載 GLB（${dl.suggestedFilename()}）`);
  // 5. 清單
  const items = await page.$$eval('#list .item', (els) => els.map((e) => e.textContent));
  check(
    items.some((t) => /四面圖完成/.test(t)),
    '左邊清單顯示「四面圖完成」',
  );
  let upId = null;
  // 6. 直接上傳主圖（新設計頁的第二個按鈕）
  if (!REAL || args.includes('--upload')) {
    await page.click('#btnNew');
    await page.waitForSelector('#fMain');
    await page.fill('#fName', '上傳主圖');
    const [fc2] = await Promise.all([page.waitForEvent('filechooser'), page.click('#fMain')]);
    await fc2.setFiles(refFile);
    await page.waitForFunction(() => /^#ms/.test(location.hash), null, { timeout: 10000 });
    upId = await page.evaluate(() => location.hash.slice(1));
    await page.waitForSelector('#pResult .sheetImg', { timeout: REAL ? 900000 : 30000 });
    check(
      /主圖是上傳的/.test(await page.textContent('#pCandGrid')),
      '直接上傳主圖：沒有候選、直接產生四面圖',
    );
  }
  // 7. 停止（只在假工作測：真的的停止另外測）
  if (!REAL) {
    await page.evaluate((x) => (location.hash = x), upId);
    await page.waitForFunction(
      () =>
        /上傳主圖/.test((document.getElementById('pHead') || {}).textContent || '') &&
        document.getElementById('sRedo'),
      null,
      { timeout: 10000 },
    );
    page.once('dialog', (d) => d.accept());
    await page.click('#sRedo');
    await page.waitForSelector('#btnStop', { timeout: 10000 });
    await page.click('#btnStop');
    await page.waitForSelector('#sResume', { timeout: 10000 }).catch(async (e) => {
      console.log(
        'DEBUG',
        await page.evaluate(
          () =>
            location.hash +
            ' | ' +
            document.getElementById('pSheetStatus').innerText +
            ' | ' +
            document.getElementById('hdJob').innerText,
        ),
      );
      throw e;
    });
    check(true, '狀態列的「停止」→ 出現「接著跑」');
    await page.click('#sResume');
    await page.waitForFunction(
      () => /完成。/.test(document.getElementById('pSheetStatus').textContent),
      null,
      {
        timeout: 30000,
      },
    );
    check(true, '「接著跑」之後完成');
    // 刪除
    const n0 = (await page.$$('#list .item')).length;
    page.once('dialog', (d) => d.accept());
    await page.click('#pDel');
    await page.waitForFunction((n) => document.querySelectorAll('#list .item').length === n - 1, n0, {
      timeout: 10000,
    });
    check(true, '刪除設計後清單少一個');
  }
  // 版面：幾種視窗大小
  for (const [w, h] of [
    [1280, 720],
    [1920, 1080],
    [1000, 626],
    [844, 390],
  ]) {
    await page.setViewportSize({ width: w, height: h });
    await page.goto(SRV.url + 'mechsheet/#' + id);
    await page.waitForSelector('#pResult .sheetImg', { timeout: 20000 });
    const over = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
    check(!over, `${w}×${h}：沒有橫向捲軸`);
    await page.screenshot({ path: path.join(SHOTS, `${REAL ? 'real' : 'fake'}-size-${w}x${h}.png`) });
  }
  check(!errs.length, `頁面沒有錯誤${errs.length ? '：' + errs.slice(0, 5).join('｜') : ''}`);
  console.log('  時間：', JSON.stringify(times), `總共 ${((Date.now() - T) / 1000).toFixed(0)} 秒`);
  await ctx.close();
  return { id, times };
}

// 標題「工具與其他」的按鈕
async function testTitle(browser) {
  console.log('遊戲標題的「機甲設計圖」按鈕');
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  await page.goto(SRV.url);
  await page.waitForSelector('#btnTitleTools', { state: 'visible', timeout: 60000 });
  await page.click('#btnTitleTools');
  await page.waitForSelector('#btnMechSheet', { state: 'visible', timeout: 5000 });
  check(true, '從伺服器開啟時顯示按鈕');
  const [pop] = await Promise.all([ctx.waitForEvent('page'), page.click('#btnMechSheet')]);
  await pop.waitForLoadState();
  check(/\/mechsheet\/$/.test(pop.url()), `開新分頁到 /mechsheet/（${pop.url()}）`);
  await pop.waitForSelector('#btnNew');
  await ctx.close();
}

(async () => {
  console.log(`暫存資料夾：${WORK}`);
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
    if (!REAL && ONLY !== 'ui' && ONLY !== 'kinds') await testApi();
    if (!REAL && ONLY !== 'ui') await testKinds();
    if (ONLY === 'kinds' || (ONLY !== 'api' && !REAL)) await testKindsUi(browser);
    if (ONLY === 'kinds') return;
    if (ONLY !== 'api') await testUi(browser);
    if (ONLY !== 'api') await testTitle(browser);
  } catch (e) {
    check(false, '例外：' + (e.stack || e.message).split('\n').slice(0, 3).join(' '));
    console.log(SRV.log().slice(-3000));
  } finally {
    await browser.close();
    if (REAL) await api('POST', 'comfy-stop', {}).catch(() => {});
    SRV.proc.kill();
    await wait(500);
    if (!KEEP) fs.rmSync(WORK, { recursive: true, force: true });
  }
  console.log(`\n通過 ${pass}、失敗 ${fail}`);
  for (const f of fails) console.log('  ✗ ' + f);
  process.exit(fail ? 1 : 0);
})();
