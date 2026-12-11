// 機甲設計圖（tools/mechsheet/README.md）的伺服器端：server.js 載入。網頁在 /mechsheet/（tools/mechsheet/web/）。
// 文字（＋參考圖）→ 主圖候選（WSL 的 ComfyUI：Qwen-Image 2512／Qwen-Image-Edit 2511）→ 使用者挑一張 →
// 流程 B：TRELLIS.2 產生 3D → Blender 正交四視圖（原貼圖版）→ MV-Adapter 依幾何重新上貼圖 → 四視圖（MV-Adapter 版）。
// 全部在 WSL 裡跑（tools/mechsheet/wsl/）：只在開發模式（從專案執行 server.js、沒有用 MECH_CORDON_MODELS_DIR）而且是 Windows。
// 設計的資料在 mechsheet-data/<id>/（gitignore；MECH_CORDON_MECHSHEET_DIR 可改），同時只跑一個工作、其他排隊。
// - GET  /api/mechsheet/state：環境、顯示卡、ComfyUI、目前的工作與排隊、設計清單
// - GET  /api/mechsheet/project?id=：一個設計的候選、主圖、四面圖的進度與結果、記錄
// - GET  /api/mechsheet/file?id=&f=[&dl=1]：圖片與 GLB（f 只接受固定的幾種路徑）
// - POST /api/mechsheet/new { name, kind, sub, prompt, ref?, main?, n }：建立設計（ref＝參考圖、main＝直接當主圖，PNG 的 data URL）
// - POST /api/mechsheet/cands { id, n, prompt, kind, useRef, ref? }：再產生一批候選
// - POST /api/mechsheet/pick { id, idx }、/main { id, main }：選定主圖（候選或上傳）並開始產生四面圖
// - POST /api/mechsheet/sheet { id, resume }：重新產生（resume＝接著上次停下來的地方）
// - POST /api/mechsheet/orient { id, turn|tilt|set }：四面圖的方向（左右轉幾度、俯仰幾度，或 set＝重設），只重新算繪
// - POST /api/mechsheet/stop、/delete { id }、/rename { id, name }、/comfy-stop、/recheck
// 環境變數 MECH_CORDON_MECHSHEET_DISTRO（預設 Ubuntu-22.04）、MECH_CORDON_MECHSHEET_TRELLIS（TRELLIS.2 原始碼的 Windows 路徑）、
// MECH_CORDON_MECHSHEET＝1：強制開放（測試）；MECH_CORDON_MECHSHEET_FAKE＝1：不呼叫 WSL，改跑 tools/mechsheet/fake-job.js（自動化測試）。
'use strict';
const fs = require('fs'),
  path = require('path'),
  { spawn, spawnSync } = require('child_process');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json; charset=utf-8',
};
// 可以讀的檔案（設計資料夾裡的相對路徑）
const FILE_RE =
  /^(main\.png|ref\.png|cands\/c\d{1,4}\.png|sheet\/(trellis|mva|proj)\.glb|sheet\/sheet_(trellis|mva|proj|2d)\.png|sheet\/views_(trellis|mva|proj|2d)\/(front|right|back|left)\.png|sheet\/main_rgba\.png|sheet\/(mva|proj)_views6\.png)$/;
const ID_RE = /^ms[a-z0-9]{6,20}$/;
// 種類與子類型（網頁、wsl/cands.py、wsl/render4.py 共用）
// （exe 版沒有這個檔案，也不開放這個工具：讀不到時用只有機甲的預設，不能讓伺服器啟動失敗）
let TYPES = { mech: { label: '機甲', orient: 'front' } };
try {
  TYPES = JSON.parse(
    fs.readFileSync(path.join(__dirname, 'tools', 'mechsheet', 'web', 'types.json'), 'utf8'),
  ).kinds;
} catch (e) {}
const KINDS = Object.keys(TYPES);
// 3D 形狀的引擎（wsl/engines.sh；trellis2＝預設的 TRELLIS.2、trellis2mv＝TRELLIS.2 輪流吃主圖＋2D 四面圖，job.sh 自己處理）。實際裝了哪些由 check.sh 回報（check 的 eng_<引擎>）
const ENGINES = ['trellis2', 'trellis2mv', 'hunyuan21', 'step1x3d', 'stdgen', 'charactergen'];
const subOf = (kind, sub) => {
  const subs = TYPES[kind].subs;
  if (!subs) return '';
  return Object.prototype.hasOwnProperty.call(subs, sub) ? sub : Object.keys(subs)[0];
};
// GLB 套上方向（繞垂直軸轉 deg 度）：場景外面包一個旋轉的節點（只改 JSON 區塊）
// 四面圖的方向（orient.json：auto＋user 繞垂直軸、pitch 使用者調的俯仰，繞左右軸）→ glTF 的四元數（Blender 的 Z＝glTF 的 Y、X＝X）
// 順序和 render4.py 相同：先 auto、再 pitch、最後 user；沒有轉時回傳 null
function orientQuat(o) {
  if (!o) return null;
  const qy = (d) => [0, Math.sin((d * Math.PI) / 360), 0, Math.cos((d * Math.PI) / 360)];
  const qx = (d) => [Math.sin((d * Math.PI) / 360), 0, 0, Math.cos((d * Math.PI) / 360)];
  const mul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
    a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
    a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
  ];
  const a = +o.auto || 0,
    p = +o.pitch || 0,
    u = +o.user || 0;
  if (!a && !p && !u) return null;
  return mul(mul(qy(u), qx(p)), qy(a));
}
// 送出的 GLB：套上方向（q，null＝不轉），並把金屬度歸零（TRELLIS.2 常把整個物體判成金屬，看起來發黑；
// 四面圖的算繪 render4.py 也是這樣處理）。都不用改時原樣回傳
function glbPatch(buf, q) {
  if (buf.readUInt32LE(0) !== 0x46546c67) return buf;
  const jl = buf.readUInt32LE(12);
  const J = JSON.parse(buf.slice(20, 20 + jl).toString('utf8'));
  const metal = (J.materials || []).filter(
    (m) => m.pbrMetallicRoughness && m.pbrMetallicRoughness.metallicFactor !== 0,
  );
  if (!q && !metal.length) return buf;
  for (const m of metal) m.pbrMetallicRoughness.metallicFactor = 0;
  if (q) {
    const sc = J.scenes[J.scene || 0];
    J.nodes = J.nodes || [];
    J.nodes.push({
      name: 'mechsheet_orient',
      rotation: q,
      children: sc.nodes || [],
    });
    sc.nodes = [J.nodes.length - 1];
  }
  let js = Buffer.from(JSON.stringify(J), 'utf8');
  const pad = (4 - (js.length % 4)) % 4;
  js = Buffer.concat([js, Buffer.alloc(pad, 0x20)]);
  const rest = buf.slice(20 + jl);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + js.length + rest.length, 8);
  head.writeUInt32LE(js.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, js, rest]);
}
const STAGES = {
  comfy: '啟動 ComfyUI',
  cand: '產生候選',
  trellis_load: '載入 TRELLIS.2',
  trellis_gen: 'TRELLIS.2 產生 3D',
  trellis_export: '輸出 GLB',
  render_trellis: '算繪原貼圖版',
  mva_load: '載入 MV-Adapter',
  mva_mv: 'MV-Adapter 六視角',
  mva_bake: '烘焙貼圖',
  render_mva: '算繪 MV-Adapter 版',
  views2d: '2D 四面圖',
  proj: '投影貼圖',
  render_proj: '算繪投影版',
  done: '完成',
  error: '錯誤',
};
// Windows 的系統程式用完整路徑：有些環境（例如從 Git Bash 啟動）的 PATH 沒有 System32，taskkill 會找不到、停止工作沒有作用
const SYS32 = path.join(process.env.SystemRoot || process.env.windir || 'C:/Windows', 'System32');
const sysExe = (n) => (fs.existsSync(path.join(SYS32, n + '.exe')) ? path.join(SYS32, n + '.exe') : n);
const TASKKILL = sysExe('taskkill'),
  WSL = sysExe('wsl');
const killTree = (pid) =>
  spawnSync(TASKKILL, ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
const COMFY_IDLE = 15 * 60 * 1000; // 候選做完、閒置這麼久就關掉 ComfyUI（讓出顯示卡記憶體）

module.exports = function mechsheet({ base, env, readBody, writeAtomic, log }) {
  const WIN = process.platform === 'win32';
  const FAKE = env('MECHSHEET_FAKE') === '1';
  // MECH_CORDON_MECHSHEET＝1：測試的伺服器（指定了別的模型資料夾）也開放
  const DEV = (env('MECHSHEET') === '1' || (!process.pkg && !env('MODELS_DIR'))) && (WIN || FAKE);
  const WEB = path.join(base, 'tools', 'mechsheet', 'web');
  const WSLD = path.join(base, 'tools', 'mechsheet', 'wsl');
  const DATA = path.resolve(env('MECHSHEET_DIR') || path.join(base, 'mechsheet-data'));
  const DISTRO = env('MECHSHEET_DISTRO') || 'Ubuntu-22.04';
  const TRELLIS = env('MECHSHEET_TRELLIS');
  // WSL 的 ComfyUI 的 port（wsl/env.sh 的 COMFY_PORT；和 Windows 的 ComfyUI 分開）
  const COMFY_PAT = 'main.py --listen 127.0.0.1 --port 18288';
  let job = null; // 目前或上一個工作 { type, id, proc, start, end, code, stage, msg, stages, lines }
  const queue = [];
  let check = null,
    checking = false;
  let comfy = null; // { proc, start, ext }
  let comfyTimer = null;
  let gpuAt = 0,
    gpu = null;

  const toWsl = (p) => {
    const m = /^([a-zA-Z]):[\\/](.*)$/.exec(p);
    if (!m) throw new Error('資料夾要在磁碟機上（WSL 以 /mnt/<槽>/ 讀取）：' + p);
    return '/mnt/' + m[1].toLowerCase() + '/' + m[2].replace(/\\/g, '/');
  };
  const pdir = (id) => path.join(DATA, id);
  const json = (resp, o, code = 200) => {
    resp.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    resp.end(JSON.stringify(o));
  };
  const readJson = (f, d = null) => {
    try {
      return JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      return d;
    }
  };
  const body = async (req) => {
    const b = await readBody(req, 40 << 20);
    if (!b) return null;
    try {
      return JSON.parse(b.toString('utf8'));
    } catch (e) {
      return null;
    }
  };
  // PNG 的 data URL → Buffer（網頁先以 canvas 轉成 PNG、限制大小）
  function pngOf(u) {
    if (typeof u !== 'string') return null;
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(u);
    if (!m) return null;
    const b = Buffer.from(m[1], 'base64');
    if (b.length < 64 || b.readUInt32BE(0) !== 0x89504e47) return null;
    const w = b.readUInt32BE(16),
      h = b.readUInt32BE(20);
    if (w < 64 || h < 64 || w > 4096 || h > 4096) return null;
    return b;
  }
  const clean = (s, n) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ') // 換行、跳格等一律變成一個空白（ComfyUI 的提示詞與檔名都是一行）
      .trim()
      .slice(0, n);

  function wslArgs(script, args) {
    const a = ['-d', DISTRO, '--exec', 'env'];
    if (TRELLIS) a.push('TRELLIS_DIR=' + toWsl(TRELLIS));
    return a.concat(['bash', toWsl(path.join(WSLD, script))], args);
  }
  // 其他工具（模型工坊 server-forge.js）的腳本：絕對路徑
  function wslArgsAbs(script, args) {
    const a = ['-d', DISTRO, '--exec', 'env'];
    if (TRELLIS) a.push('TRELLIS_DIR=' + toWsl(TRELLIS));
    return a.concat(['bash', toWsl(script)], args);
  }
  function wslRun(args, timeout = 30000) {
    return spawnSync(WSL, ['-d', DISTRO, '--exec', ...args], {
      encoding: 'utf8',
      timeout,
      windowsHide: true,
    });
  }

  // ── 環境與顯示卡 ──
  function recheck() {
    if (checking) return;
    if (FAKE) {
      check = { ok: true, fake: true };
      return;
    }
    checking = true;
    const p = spawn(WSL, wslArgs('check.sh', []), { windowsHide: true });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    const done = (err) => {
      checking = false;
      try {
        check = JSON.parse(out.trim().split('\n').pop());
      } catch (e) {
        check = { ok: false, error: err || '讀不到 WSL 的環境（' + DISTRO + '）：' + out.slice(-300) };
      }
    };
    p.on('error', (e) => done('執行 wsl.exe 失敗：' + e.message));
    p.on('close', () => done());
  }
  function gpuInfo() {
    if (Date.now() - gpuAt < 4000) return gpu;
    gpuAt = Date.now();
    try {
      const r = spawnSync(
        sysExe('nvidia-smi'),
        ['--query-gpu=name,memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
        { encoding: 'utf8', timeout: 3000, windowsHide: true },
      );
      const [name, used, total, util] = (r.stdout || '').trim().split('\n')[0].split(', ');
      gpu = name ? { name, used: +used, total: +total, util: +util } : null;
    } catch (e) {
      gpu = null;
    }
    return gpu;
  }

  // ── ComfyUI（產生候選用；一直開著的 wsl.exe，結束它 ComfyUI 也跟著結束）──
  function comfyStart() {
    clearTimeout(comfyTimer);
    if (FAKE || (comfy && !comfy.exited)) return;
    fs.mkdirSync(DATA, { recursive: true });
    const lf = fs.openSync(path.join(DATA, 'comfy.log'), 'w');
    const proc = spawn(WSL, wslArgs('comfy.sh', []), { windowsHide: true, stdio: ['ignore', lf, lf] });
    const c = (comfy = { proc, start: Date.now(), exited: false });
    proc.on('error', () => (c.exited = true));
    proc.on('close', (code) => {
      c.exited = true;
      c.code = code;
      fs.closeSync(lf);
      // 已經有 WSL 的 ComfyUI 在聽同一個 port：comfy.sh 馬上結束，照樣用它；
      // 結束碼 4＝port 被別的程式（Windows 的 ComfyUI）佔住：不能用，重新檢查環境讓網頁顯示
      if (code === 0 && Date.now() - c.start < 20000) c.ext = true;
      if (code === 4) {
        log('[mechsheet] WSL 的 ComfyUI 的 port 被別的程式佔用');
        check = null;
        recheck();
      }
    });
    log('[mechsheet] 啟動 WSL 的 ComfyUI');
  }
  function comfyStop() {
    clearTimeout(comfyTimer);
    if (FAKE) return;
    if (comfy && !comfy.exited) killTree(comfy.proc.pid);
    comfy = null;
    wslRun(['pkill', '-f', COMFY_PAT]);
  }
  const comfyUp = () => !!(comfy && (!comfy.exited || comfy.ext));

  // ── 設計 ──
  function meta(id) {
    return readJson(path.join(pdir(id), 'meta.json'));
  }
  function saveMeta(id, m) {
    writeAtomic(path.join(pdir(id), 'meta.json'), JSON.stringify(m, null, 1));
  }
  function cands(id) {
    const d = path.join(pdir(id), 'cands');
    if (!fs.existsSync(d)) return [];
    return fs
      .readdirSync(d)
      .filter((f) => /^c\d+\.png$/.test(f))
      .map((f) => {
        const idx = +f.slice(1, -4);
        return Object.assign({ idx, file: 'cands/' + f }, readJson(path.join(d, `c${idx}.json`), {}));
      })
      .sort((a, b) => a.idx - b.idx);
  }
  const has = (id, f) => fs.existsSync(path.join(pdir(id), f));
  function inQueue(id, type) {
    return queue.some((q) => q.id === id && (!type || q.type === type));
  }
  const runningOn = (id, type) => !!(job && !job.end && job.id === id && (!type || job.type === type));
  function sheetInfo(id) {
    const files = {};
    for (const k of [
      'trellis.glb',
      'sheet_trellis.png',
      'mva.glb',
      'sheet_mva.png',
      'mva_views6.png',
      'main_rgba.png',
      'proj.glb',
      'sheet_proj.png',
      'sheet_2d.png',
    ])
      files[k] = has(id, 'sheet/' + k) ? fs.statSync(path.join(pdir(id), 'sheet', k)).size : 0;
    const times = {};
    try {
      for (const l of fs.readFileSync(path.join(pdir(id), 'sheet', 'time.jsonl'), 'utf8').split('\n'))
        if (l.trim()) {
          const r = JSON.parse(l);
          times[r.stage] = r.sec;
        }
    } catch (e) {}
    const last = readJson(path.join(pdir(id), 'last_sheet.json'));
    const orient = readJson(path.join(pdir(id), 'sheet', 'orient.json'));
    // 投影版略過（主圖和 3D 形狀的輪廓對不上）：proj.json 的 skipped／reason
    const pj = readJson(path.join(pdir(id), 'sheet', 'proj.json'));
    const projSkip = pj && pj.skipped ? String(pj.reason || '投影版略過') : '';
    let status = 'none';
    if (runningOn(id, 'sheet')) status = 'running';
    else if (inQueue(id, 'sheet')) status = 'queued';
    else if (
      files['sheet_mva.png'] &&
      files['sheet_trellis.png'] &&
      // 投影版只有正面的主圖才有（載具、武器的主圖是 3/4 斜角）
      (files['sheet_proj.png'] || projSkip || (orient && orient.mode !== 'front'))
    )
      status = 'done';
    else if (last && last.code !== 0)
      status = files['sheet_trellis.png'] || files['sheet_2d.png'] ? 'partial' : 'failed';
    else if (files['trellis.glb'] || files['sheet_trellis.png']) status = 'incomplete';
    return { status, files, times, last, orient, projSkip };
  }
  function summary(id) {
    const m = meta(id);
    if (!m) return null;
    const cs = cands(id);
    const sh = sheetInfo(id);
    const lc = readJson(path.join(pdir(id), 'last_cands.json'));
    return {
      id,
      name: m.name,
      kind: m.sheetKind || m.kind,
      sub: m.sheetKind ? m.sheetSub : m.sub,
      created: m.created,
      main: has(id, 'main.png'),
      nCands: cs.length,
      thumb: has(id, 'main.png') ? 'main.png' : cs.length ? cs[cs.length - 1].file : null,
      sheet: sh.status,
      cands: runningOn(id, 'cands')
        ? 'running'
        : inQueue(id, 'cands')
          ? 'queued'
          : lc && lc.code
            ? 'failed'
            : 'idle',
      rev: m.rev || 0,
    };
  }
  function list() {
    if (!fs.existsSync(DATA)) return [];
    return fs
      .readdirSync(DATA)
      .filter((f) => ID_RE.test(f))
      .map(summary)
      .filter(Boolean)
      .sort((a, b) => b.created - a.created);
  }
  function tail(f, n) {
    try {
      const s = fs.readFileSync(f, 'utf8');
      return s
        .split('\n')
        .slice(-n - 1)
        .join('\n');
    } catch (e) {
      return '';
    }
  }
  function project(id) {
    const m = meta(id);
    if (!m) return null;
    return {
      meta: m,
      summary: summary(id),
      ref: has(id, 'ref.png'),
      main: has(id, 'main.png'),
      cands: cands(id),
      sheet: sheetInfo(id),
      lastCands: readJson(path.join(pdir(id), 'last_cands.json')),
      job: job && job.id === id ? jobView() : null,
      log: tail(path.join(pdir(id), 'job.log'), 60),
    };
  }

  // ── 工作 ──
  function jobView() {
    if (!job) return null;
    return {
      type: job.type,
      id: job.id,
      name: job.ext ? job.ext.name : (meta(job.id) || {}).name || job.id,
      tool: job.ext ? job.ext.tool : 'mechsheet',
      start: job.start,
      end: job.end || 0,
      code: job.code,
      running: !job.end,
      stage: job.stage,
      stageName: STAGES[job.stage] || job.stage,
      msg: job.msg,
      i: job.i,
      n: job.n,
      stages: job.stages,
    };
  }
  function enqueue(type, id, opt = {}) {
    if (inQueue(id, type) || runningOn(id, type)) return false;
    queue.push(Object.assign({ type, id }, opt));
    setImmediate(runNext);
    return true;
  }
  function runNext() {
    if (job && !job.end) return;
    const q = queue.shift();
    if (!q) return;
    if (!q.ext && !meta(q.id)) return runNext();
    startJob(q);
  }
  function startJob(q) {
    const X = q.ext; // 其他工具的工作：{ tool, name, dir, script, args, comfy, fake, onDone }
    const d = X ? X.dir : pdir(q.id);
    if (X) {
      // 用 ComfyUI 的工作先開它；用 3D 引擎的關掉（讓出顯示卡記憶體）
      if (X.comfy) comfyStart();
      else comfyStop();
    } else if (q.type === 'cands') {
      comfyStart();
      writeAtomic(path.join(d, 'req.json'), JSON.stringify(q.req));
    } else {
      comfyStop();
      if (!q.resume) fs.rmSync(path.join(d, 'sheet'), { recursive: true, force: true });
      // 四面圖的轉正方式依主圖的種類（選的那張候選的種類、上傳時選的種類）
      const of = path.join(d, 'sheet', 'orient.json');
      if (!fs.existsSync(of)) {
        const m = meta(q.id) || {};
        const k = TYPES[m.sheetKind] ? m.sheetKind : TYPES[m.kind] ? m.kind : 'mech';
        fs.mkdirSync(path.dirname(of), { recursive: true });
        fs.writeFileSync(
          of,
          JSON.stringify({
            mode: TYPES[k].orient,
            user: 0,
            pitch: 0,
            tex: TYPES[k].tex || '',
            // 動漫人物：2D 四面圖（換視角）＋算繪平塗；3D 形狀的引擎（types.json 的 engine，網頁可以換）
            v2d: TYPES[k].v2d ? 1 : 0,
            // 2D 四面圖的側面臉朝向檢查（膚色，只適合人物；機甲關掉）、側面同時參考背面
            face: TYPES[k].face === 0 ? 0 : 1,
            refback: TYPES[k].refback ? 1 : 0,
            unlit: TYPES[k].unlit || '',
            engine: ENGINES.includes(m.engine) ? m.engine : TYPES[k].engine || 'trellis2',
          }),
        );
      }
      try {
        fs.unlinkSync(path.join(d, 'last_sheet.json'));
      } catch (e) {}
    }
    let proc;
    if (X)
      proc = FAKE
        ? spawn(process.execPath, [X.fake, ...X.args])
        : spawn(WSL, wslArgsAbs(X.script, X.args), { windowsHide: true });
    else if (FAKE)
      proc = spawn(process.execPath, [path.join(base, 'tools', 'mechsheet', 'fake-job.js'), q.type, d]);
    else proc = spawn(WSL, wslArgs('job.sh', [q.type, toWsl(d)]), { windowsHide: true });
    const j = (job = {
      ext: X,
      type: q.type,
      id: q.id,
      proc,
      start: Date.now(),
      stage: '',
      msg: '開始',
      stages: [],
      err: '',
    });
    const lf = path.join(d, 'job.log');
    fs.appendFileSync(
      lf,
      `\n==== ${new Date().toLocaleString()} ${q.type}${q.resume ? '（接著跑）' : ''} ====\n`,
    );
    let buf = '';
    const onData = (chunk) => {
      buf += chunk.toString('utf8');
      const parts = buf.split(/\r?\n|\r/);
      buf = parts.pop();
      const keep = [];
      for (const l of parts) {
        if (!l.trim()) continue;
        if (l.startsWith('@@ ')) {
          let o = null;
          try {
            o = JSON.parse(l.slice(3));
          } catch (e) {}
          if (o) {
            if (o.stage !== j.stage)
              j.stages.push({ stage: o.stage, name: STAGES[o.stage] || o.stage, t: Date.now() });
            j.stage = o.stage;
            j.msg = o.msg || '';
            if (o.n) [j.i, j.n] = [o.i, o.n];
            if (o.stage === 'error') j.err = o.msg;
            keep.push(`[${new Date().toLocaleTimeString()}] ${o.msg || o.stage}`);
            continue;
          }
        }
        if (/\d+%\|/.test(l)) continue; // tqdm 的進度條不記
        keep.push(l.slice(0, 400));
      }
      if (keep.length) fs.appendFileSync(lf, keep.join('\n') + '\n');
    };
    proc.stdout.on('data', onData);
    proc.stderr.on('data', onData);
    const finish = (code, emsg) => {
      if (j.end) return;
      j.end = Date.now();
      j.code = j.stopped ? -1 : code;
      if (emsg) j.err = emsg;
      if (j.stopped) j.err = '已停止';
      else if (code !== 0 && !j.err) j.err = `結束碼 ${code}（看記錄）`;
      fs.appendFileSync(
        lf,
        `==== 結束：${j.code === 0 ? '完成' : j.err}（${((j.end - j.start) / 1000).toFixed(0)} 秒）====\n`,
      );
      try {
        writeAtomic(
          path.join(d, `last_${j.type}.json`),
          JSON.stringify({
            code: j.code,
            error: j.code ? j.err : '',
            start: j.start,
            end: j.end,
            stages: j.stages,
          }),
        );
      } catch (e) {}
      if (X && X.onDone)
        try {
          X.onDone(j);
        } catch (e) {
          log('[forge] ' + e.message);
        }
      if (j.type === 'cands' || (X && X.comfy)) {
        clearTimeout(comfyTimer);
        comfyTimer = setTimeout(() => {
          if (
            !queue.some((x) => x.type === 'cands' || (x.ext && x.ext.comfy)) &&
            !(job && !job.end && (job.type === 'cands' || (job.ext && job.ext.comfy)))
          )
            comfyStop();
        }, COMFY_IDLE);
      }
      log(`[${X ? X.tool : 'mechsheet'}] ${j.type} ${j.id} ${j.code === 0 ? '完成' : '結束：' + j.err}`);
      setImmediate(runNext);
    };
    proc.on('error', (e) => finish(-2, '無法執行：' + e.message));
    proc.on('close', (code) => finish(code));
    log(`[mechsheet] 開始 ${q.type} ${q.id}`);
  }
  function stopAll() {
    queue.length = 0;
    if (!job || job.end) return false;
    job.stopped = true;
    if (WIN) killTree(job.proc.pid);
    else job.proc.kill('SIGTERM');
    // 結束 wsl.exe 不一定會結束 WSL 裡的程序：把這個工具的腳本（Python、Blender）也結束
    if (!FAKE) {
      wslRun(['pkill', '-f', 'tools/mechsheet/wsl/']);
      wslRun(['pkill', '-f', 'tools/forge/wsl/']);
      wslRun(['pkill', '-f', 'mechsheet/engines/']);
    }
    return true;
  }
  process.on('exit', () => {
    try {
      if (job && !job.end) killTree(job.proc.pid);
      if (comfy && !comfy.exited) killTree(comfy.proc.pid);
    } catch (e) {}
  });

  function candReq(id, m, n, opt = {}) {
    const cs = cands(id);
    const round = cs.reduce((r, c) => Math.max(r, c.round || 0), 0) + 1;
    return {
      n,
      seed: Math.floor(Math.random() * 1e9),
      prompt: opt.prompt != null ? opt.prompt : m.prompt,
      kind: opt.kind || m.kind,
      sub: opt.kind ? opt.sub : m.sub,
      ref: opt.useRef !== false && has(id, 'ref.png') ? 'ref.png' : null,
      start: cs.reduce((x, c) => Math.max(x, c.idx + 1), 0),
      round,
    };
  }

  // ── 請求 ──
  async function api(req, resp, u, q) {
    const M = req.method;
    if (u === '/api/mechsheet/state' && M === 'GET') {
      if (!check && !checking) recheck();
      return json(resp, {
        dev: true,
        fake: FAKE,
        data: DATA,
        distro: DISTRO,
        check,
        checking,
        gpu: FAKE ? null : gpuInfo(),
        comfy: { up: comfyUp(), ext: !!(comfy && comfy.ext), since: comfy ? comfy.start : 0 },
        job: jobView(),
        queue: queue.map((x) => ({
          type: x.type,
          id: x.id,
          tool: x.ext ? x.ext.tool : 'mechsheet',
          name: x.ext ? x.ext.name : (meta(x.id) || {}).name || x.id,
        })),
        projects: list(),
      });
    }
    if (u === '/api/mechsheet/project' && M === 'GET') {
      const id = q.get('id');
      const p = ID_RE.test(id || '') && project(id);
      return p ? json(resp, p) : json(resp, { error: '找不到這個設計' }, 404);
    }
    if (u === '/api/mechsheet/file' && M === 'GET') {
      const id = q.get('id'),
        f = q.get('f') || '';
      if (!ID_RE.test(id || '') || !FILE_RE.test(f)) return json(resp, { error: '不能讀這個檔案' }, 400);
      const fp = path.join(pdir(id), ...f.split('/'));
      if (!fs.existsSync(fp)) return json(resp, { error: '還沒有這個檔案' }, 404);
      const h = {
        'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
      };
      if (q.get('dl')) {
        const m = meta(id) || {};
        const nm = `${m.name || id}_${f.replace(/^sheet\//, '').replace(/\//g, '_')}`.replace(
          /[\\/:*?"<>|]/g,
          '_',
        );
        h['Content-Disposition'] =
          `attachment; filename="${id}.${path.extname(fp).slice(1)}"; filename*=UTF-8''${encodeURIComponent(nm)}`;
      }
      // GLB：套上四面圖的方向（自動轉正＋使用者轉的角度）、金屬度歸零，下載與 3D 檢視都和四面圖一致
      if (fp.endsWith('.glb')) {
        const out = glbPatch(
          fs.readFileSync(fp),
          orientQuat(readJson(path.join(pdir(id), 'sheet', 'orient.json'))),
        );
        h['Content-Length'] = out.length;
        resp.writeHead(200, h);
        resp.end(out);
        return;
      }
      h['Content-Length'] = fs.statSync(fp).size;
      resp.writeHead(200, h);
      fs.createReadStream(fp).pipe(resp);
      return;
    }
    if (M !== 'POST') return json(resp, { error: '不支援' }, 405);
    const b = (await body(req)) || {};
    const cmd = u.slice('/api/mechsheet/'.length);
    if (cmd === 'recheck') {
      check = null;
      recheck();
      return json(resp, { ok: true });
    }
    if (cmd === 'stop') return json(resp, { ok: stopAll() });
    if (cmd === 'comfy-stop') {
      if (job && !job.end && job.type === 'cands') return json(resp, { error: '正在產生候選' }, 409);
      comfyStop();
      return json(resp, { ok: true });
    }
    if (cmd === 'new') {
      const name = clean(b.name, 60) || '未命名設計';
      const prompt = clean(b.prompt, 2000);
      const kind = KINDS.includes(b.kind) ? b.kind : 'mech';
      const sub = subOf(kind, b.sub);
      const ref = b.ref ? pngOf(b.ref) : null;
      const main = b.main ? pngOf(b.main) : null;
      if (b.ref && !ref) return json(resp, { error: '參考圖要是 64～4096 像素的 PNG' }, 400);
      if (b.main && !main) return json(resp, { error: '主圖要是 64～4096 像素的 PNG' }, 400);
      if (!main && !prompt && !ref) return json(resp, { error: '請輸入文字描述或放一張參考圖' }, 400);
      const n = Math.max(1, Math.min(8, +b.n || 4));
      const id = 'ms' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      fs.mkdirSync(pdir(id), { recursive: true });
      const m = { id, name, kind, sub, prompt, created: Date.now(), rev: 1 };
      if (ref) fs.writeFileSync(path.join(pdir(id), 'ref.png'), ref);
      if (main) {
        fs.writeFileSync(path.join(pdir(id), 'main.png'), main);
        Object.assign(m, { mainFrom: 'upload', sheetKind: kind, sheetSub: sub });
      }
      saveMeta(id, m);
      if (main) enqueue('sheet', id);
      else enqueue('cands', id, { req: candReq(id, m, n) });
      return json(resp, { ok: true, id });
    }
    const id = b.id;
    if (!ID_RE.test(id || '') || !meta(id)) return json(resp, { error: '找不到這個設計' }, 404);
    const m = meta(id);
    if (cmd === 'cands') {
      if (inQueue(id, 'cands') || runningOn(id, 'cands'))
        return json(resp, { error: '這個設計已經在產生候選' }, 409);
      if (b.ref) {
        const ref = pngOf(b.ref);
        if (!ref) return json(resp, { error: '參考圖要是 64～4096 像素的 PNG' }, 400);
        fs.writeFileSync(path.join(pdir(id), 'ref.png'), ref);
      }
      const prompt = b.prompt != null ? clean(b.prompt, 2000) : m.prompt;
      const kind = KINDS.includes(b.kind) ? b.kind : m.kind;
      const sub = subOf(kind, b.sub != null ? b.sub : m.sub);
      if (!prompt && !(b.useRef !== false && has(id, 'ref.png')))
        return json(resp, { error: '請輸入文字描述或使用參考圖' }, 400);
      Object.assign(m, { prompt, kind, sub, rev: (m.rev || 0) + 1 });
      saveMeta(id, m);
      const n = Math.max(1, Math.min(8, +b.n || 4));
      enqueue('cands', id, { req: candReq(id, m, n, { prompt, kind, sub, useRef: b.useRef }) });
      return json(resp, { ok: true });
    }
    if (cmd === 'pick' || cmd === 'main') {
      if (runningOn(id, 'sheet')) return json(resp, { error: '正在產生四面圖，先停止再換主圖' }, 409);
      if (cmd === 'pick') {
        const c = cands(id).find((x) => x.idx === +b.idx);
        if (!c) return json(resp, { error: '找不到這張候選' }, 404);
        fs.copyFileSync(path.join(pdir(id), c.file), path.join(pdir(id), 'main.png'));
        const ck = TYPES[c.kind] ? c.kind : m.kind;
        Object.assign(m, { mainFrom: 'cand', mainIdx: c.idx, sheetKind: ck, sheetSub: subOf(ck, c.sub) });
      } else {
        const main = pngOf(b.main);
        if (!main) return json(resp, { error: '主圖要是 64～4096 像素的 PNG' }, 400);
        fs.writeFileSync(path.join(pdir(id), 'main.png'), main);
        const uk = KINDS.includes(b.kind) ? b.kind : m.kind;
        Object.assign(m, {
          mainFrom: 'upload',
          mainIdx: null,
          sheetKind: uk,
          sheetSub: subOf(uk, b.sub != null ? b.sub : m.sub),
        });
      }
      m.rev = (m.rev || 0) + 1;
      saveMeta(id, m);
      const i = queue.findIndex((x) => x.id === id && x.type === 'sheet');
      if (i >= 0) queue.splice(i, 1);
      enqueue('sheet', id);
      return json(resp, { ok: true });
    }
    if (cmd === 'sheet') {
      if (!has(id, 'main.png')) return json(resp, { error: '還沒有選主圖' }, 400);
      // 3D 引擎：從頭產生時可以換（記在 meta，之後的重新產生沿用）
      if (b.engine && !b.resume) {
        if (!ENGINES.includes(b.engine)) return json(resp, { error: '不認得的 3D 引擎' }, 400);
        m.engine = b.engine;
        saveMeta(id, m);
      }
      if (!enqueue('sheet', id, { resume: !!b.resume }))
        return json(resp, { error: '已經在產生或排隊中' }, 409);
      return json(resp, { ok: true });
    }
    if (cmd === 'orient') {
      // 四面圖的方向：轉 b.turn 度（相對）或設成 b.set 度（使用者的部分），只重新算繪（GLB 不重做）
      if (runningOn(id, 'sheet') || inQueue(id, 'sheet'))
        return json(resp, { error: '四面圖還在產生中' }, 409);
      const S = path.join(pdir(id), 'sheet');
      if (!has(id, 'sheet/trellis.glb')) return json(resp, { error: '還沒有 3D 模型' }, 400);
      const of = path.join(S, 'orient.json');
      const o = readJson(of) || { mode: 'front' };
      let u = b.set != null ? +b.set : (+o.user || 0) + (+b.turn || 0);
      // 俯仰（繞左右軸，正＝機頭往下）：重設（set）時一起歸零，最多 ±45°
      const pt = b.set != null ? 0 : (+o.pitch || 0) + (+b.tilt || 0);
      if (!Number.isFinite(u) || !Number.isFinite(pt)) return json(resp, { error: '角度不對' }, 400);
      o.pitch = Math.max(-45, Math.min(45, Math.round(pt)));
      u = Math.round((((u + 180) % 360) + 360) % 360) - 180;
      o.user = u;
      fs.writeFileSync(of, JSON.stringify(o));
      for (const k of ['trellis', 'mva', 'proj']) {
        fs.rmSync(path.join(S, 'views_' + k), { recursive: true, force: true });
        fs.rmSync(path.join(S, 'sheet_' + k + '.png'), { force: true });
      }
      enqueue('sheet', id, { resume: true });
      return json(resp, { ok: true, user: u });
    }
    if (cmd === 'rename') {
      m.name = clean(b.name, 60) || m.name;
      m.rev = (m.rev || 0) + 1;
      saveMeta(id, m);
      return json(resp, { ok: true });
    }
    if (cmd === 'delete') {
      if (runningOn(id)) return json(resp, { error: '這個設計的工作還在跑，先停止' }, 409);
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].id === id) queue.splice(i, 1);
      fs.rmSync(pdir(id), { recursive: true, force: true });
      // 參考圖模式時複製進 WSL 的 ComfyUI/input 的那一份也刪掉（id 已經過 ID_RE 檢查）
      if (!FAKE) wslRun(['bash', '-c', `rm -f "$HOME/mechsheet/ComfyUI/input/ms_${id}_ref.png"`]);
      return json(resp, { ok: true });
    }
    return json(resp, { error: '不認得的指令' }, 404);
  }

  function serveWeb(resp, u) {
    let rel = '';
    try {
      rel = decodeURIComponent(u.slice('/mechsheet/'.length));
    } catch (e) {
      rel = '\0';
    }
    const f = path.resolve(WEB, rel || 'index.html');
    if (!f.startsWith(WEB + path.sep) || !fs.existsSync(f) || !fs.statSync(f).isFile()) {
      resp.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return resp.end('not found');
    }
    resp.writeHead(200, {
      'Content-Type': MIME[path.extname(f)] || 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    fs.createReadStream(f).pipe(resp);
  }

  // 給模型工坊（server-forge.js）共用：同一個佇列（一次一個工作、顯示卡輪流）、同一個 WSL 的 ComfyUI
  const shared = {
    dev: DEV,
    fake: FAKE,
    toWsl,
    wslRun,
    // 排一個工作：opt.ext＝{ tool, name, dir, script（WSL 的腳本的 Windows 路徑）, args, comfy, fake（假工作的 .js）, onDone }
    enqueueExt(type, id, ext) {
      if (queue.some((x) => x.id === id && x.type === type) || runningOn(id, type)) return false;
      queue.push({ type, id, ext });
      setImmediate(runNext);
      return true;
    },
    // 這個工具的工作：running／queued／''
    statusOf(id) {
      if (job && !job.end && job.id === id) return 'running';
      return queue.some((x) => x.id === id) ? 'queued' : '';
    },
    jobOf(id) {
      return job && job.id === id ? jobView() : null;
    },
    dequeue(id) {
      for (let i = queue.length - 1; i >= 0; i--) if (queue[i].id === id) queue.splice(i, 1);
    },
    stopAll,
    state() {
      if (!check && !checking) recheck();
      return {
        check,
        checking,
        gpu: FAKE ? null : gpuInfo(),
        comfy: { up: comfyUp(), ext: !!(comfy && comfy.ext), since: comfy ? comfy.start : 0 },
        job: jobView(),
        queue: queue.map((x) => ({
          type: x.type,
          id: x.id,
          tool: x.ext ? x.ext.tool : 'mechsheet',
          name: x.ext ? x.ext.name : (meta(x.id) || {}).name || x.id,
        })),
      };
    },
  };
  return {
    shared,
    handle(req, resp, u) {
      if (u === '/mechsheet') {
        resp.writeHead(301, { Location: '/mechsheet/' });
        resp.end();
        return true;
      }
      if (u.startsWith('/mechsheet/')) {
        serveWeb(resp, u);
        return true;
      }
      if (!u.startsWith('/api/mechsheet/')) return false;
      if (!DEV) {
        json(resp, { dev: false });
        return true;
      }
      const q = new URL(req.url, 'http://x').searchParams;
      api(req, resp, u, q).catch((e) => {
        log('[mechsheet] 錯誤：' + e.message);
        try {
          json(resp, { error: e.message }, 500);
        } catch (e2) {}
      });
      return true;
    },
  };
};
