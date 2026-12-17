// 動作工坊（docs/motion-workshop-design.md）的伺服器端：網頁 /motion/（tools/motion/web/）與 /api/motion/…。
// 只在開發模式＋Windows（和機甲設計圖、模型工坊相同的條件，server-mechsheet.js 的 shared.dev）。
// - 專案：MECH CORDON 內建的 mech_cordon（動作的關鍵姿勢存在 tools/motion/projects/mech_cordon/，進 git），
//   其他專案在 gitignore 的 motion-data/<專案>/（環境變數 MECH_CORDON_MOTION_DIR 可改）；生成的結果一律在 motion-data/<專案>/results/。
// - 推論：WSL 的 ~/motionbricks（uv 的環境）常駐一個 tools/motion/wsl/worker.py，以 stdin／stdout 的 JSON 一行一個工作；
//   第一次生成時啟動（載入約 1 分鐘），閒置 10 分鐘自動結束（放掉顯示卡記憶體）。MECHSHEET_FAKE＝1 時改用 tools/motion/fake-worker.js。
// - 輸出到遊戲：mech_cordon 專案的片段寫進 src/render/mb-clips.js（scripts/mb-clips-io.js），之後要 npm run build。
const fs = require('fs'),
  path = require('path'),
  { spawn } = require('child_process');

const ID_RE = /^[a-z0-9_-]{1,48}$/i;
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.glb': 'model/gltf-binary',
};
const BUILTIN = 'mech_cordon';
const IDLE_MS = 10 * 60 * 1000;

module.exports = function motion({ base, env, readBody, log, mechsheet }) {
  const S = mechsheet.shared;
  const DEV = S.dev,
    FAKE = S.fake;
  const WEB = path.join(base, 'tools', 'motion', 'web');
  const REF = path.join(base, 'tools', 'motion', 'soma-ref.json');
  const WORKER = path.join(base, 'tools', 'motion', 'wsl', 'worker.py');
  const KWORKER = path.join(base, 'tools', 'motion', 'wsl', 'kimodo_worker.py');
  const SWORKER = path.join(base, 'tools', 'motion', 'wsl', 'sam3d_worker.py');
  // 測試的伺服器把內建專案與遊戲的片段檔換到暫存資料夾（MECH_CORDON_MOTION_BUILTIN／MOTION_GAMECLIPS）
  const BUILTIN_DIR = path.resolve(
    env('MOTION_BUILTIN') || path.join(base, 'tools', 'motion', 'projects', BUILTIN),
  );
  const GAME_CLIPS = env('MOTION_GAMECLIPS') ? path.resolve(env('MOTION_GAMECLIPS')) : null;
  const DATA = path.resolve(env('MOTION_DIR') || path.join(base, 'motion-data'));
  const MB_SRC = path.join(base, 'scripts', 'mb-src');
  const DISTRO = env('MECHSHEET_DISTRO') || 'Ubuntu-22.04';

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
  const writeJson = (f, o) => {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const tmp = f + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(o, null, 1));
    fs.renameSync(tmp, f);
  };
  const body = async (req, max = 64 << 20) => {
    const b = await readBody(req, max);
    if (!b) return null;
    try {
      return JSON.parse(b.toString('utf8'));
    } catch (e) {
      return null;
    }
  };
  const clean = (s, n) =>
    String(s == null ? '' : s)
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, n);

  // ───────── 專案 ─────────
  const projDir = (p) => (p === BUILTIN ? BUILTIN_DIR : path.join(DATA, p));
  const motionsDir = (p) => path.join(projDir(p), 'motions');
  const resultFile = (p, id) => path.join(DATA, p, 'results', id + '.json');
  function projMeta(p) {
    const m = readJson(path.join(projDir(p), 'project.json'));
    if (m) return m;
    if (p === BUILTIN) return { id: BUILTIN, name: 'MECH CORDON', rig: { kind: 'mech' }, builtin: true };
    return null;
  }
  function projects() {
    const out = [projMeta(BUILTIN)];
    if (fs.existsSync(DATA))
      for (const d of fs.readdirSync(DATA)) {
        if (d === BUILTIN || !ID_RE.test(d)) continue;
        const m = projMeta(d);
        if (m) out.push(m);
      }
    return out;
  }
  function motions(p) {
    const d = motionsDir(p);
    if (!fs.existsSync(d)) return [];
    return fs
      .readdirSync(d)
      .filter((f) => f.endsWith('.json'))
      .map((f) => {
        const m = readJson(path.join(d, f));
        if (!m) return null;
        const r = fs.existsSync(resultFile(p, m.id)) ? fs.statSync(resultFile(p, m.id)).mtimeMs : 0;
        return { id: m.id, name: m.name, keys: (m.keys || []).length, T: m.T, t: m.t || 0, gen: r };
      })
      .filter(Boolean)
      .sort((a, b) => b.t - a.t);
  }
  // 手寫的關鍵姿勢檔 scripts/mb-src/*.js（module.exports＝{ 鍵: 片段 }）
  function mbSources() {
    const out = {};
    if (!fs.existsSync(MB_SRC)) return out;
    for (const f of fs.readdirSync(MB_SRC)) {
      if (!f.endsWith('.js')) continue;
      const fp = path.join(MB_SRC, f);
      try {
        delete require.cache[require.resolve(fp)];
        out[f.replace(/\.js$/, '')] = require(fp);
      } catch (e) {
        out[f.replace(/\.js$/, '')] = { error: e.message };
      }
    }
    return out;
  }

  // ───────── 推論程序（常駐） ─────────
  // 每一種一個實例：MotionBricks（關鍵姿勢補中間）與 Kimodo（文字描述，11c）。第一次用到時啟動，閒置 10 分鐘結束。
  function makeWorker({ name, wsl, fake, loadMs, jobMs }) {
    const W = {
      proc: null,
      ready: false,
      starting: false,
      err: '',
      buf: '',
      waits: new Map(),
      seq: 1,
      idle: null,
      since: 0,
    };
    function stop() {
      if (!W.proc) return;
      try {
        W.proc.stdin.write(JSON.stringify({ op: 'quit' }) + '\n');
      } catch (e) {}
      const p = W.proc;
      setTimeout(() => {
        try {
          p.kill();
        } catch (e) {}
      }, 3000);
      W.proc = null;
      W.ready = false;
    }
    function idle() {
      clearTimeout(W.idle);
      W.idle = setTimeout(() => {
        log(`[motion] ${name}的推論程序閒置，結束`);
        stop();
      }, IDLE_MS);
    }
    function start() {
      if (W.proc) return;
      W.err = '';
      W.starting = true;
      W.ready = false;
      W.since = Date.now();
      const [cmd, args] = FAKE
        ? [process.execPath, fake]
        : ['wsl.exe', ['-d', DISTRO, '--', 'bash', '-lc', wsl]];
      const p = spawn(cmd, args, { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
      W.proc = p;
      let errTail = '';
      p.stdout.on('data', (d) => {
        W.buf += d.toString('utf8');
        let i;
        while ((i = W.buf.indexOf('\n')) >= 0) {
          const line = W.buf.slice(0, i).replace(/\0/g, '').trim();
          W.buf = W.buf.slice(i + 1);
          if (!line.startsWith('@@')) continue;
          let o;
          try {
            o = JSON.parse(line.slice(2));
          } catch (e) {
            continue;
          }
          if (o.ready) {
            W.ready = true;
            W.starting = false;
            log(`[motion] ${name}的推論程序就緒（${((Date.now() - W.since) / 1000).toFixed(0)} 秒）`);
            continue;
          }
          const w = W.waits.get(o.id);
          if (w) {
            W.waits.delete(o.id);
            w(o);
          }
        }
      });
      p.stderr.on('data', (d) => {
        errTail = (errTail + d.toString('utf8').replace(/\0/g, '')).slice(-3000);
      });
      p.on('exit', (code) => {
        if (W.proc === p) {
          W.proc = null;
          W.ready = false;
          W.starting = false;
          if (code) W.err = `推論程序結束（${code}）：` + errTail.split('\n').slice(-6).join('\n');
        }
        for (const [, w] of W.waits) w({ ok: false, error: W.err || '推論程序結束了' });
        W.waits.clear();
      });
      idle();
    }
    async function call(job) {
      start();
      const t0 = Date.now();
      while (!W.ready) {
        if (!W.proc) throw new Error(W.err || '推論程序沒有啟動');
        if (Date.now() - t0 > loadMs) throw new Error('推論程序啟動逾時');
        await new Promise((r) => setTimeout(r, 200));
      }
      idle();
      const id = W.seq++;
      return new Promise((res, rej) => {
        const tm = setTimeout(() => {
          W.waits.delete(id);
          rej(new Error('生成逾時'));
        }, jobMs);
        W.waits.set(id, (o) => {
          clearTimeout(tm);
          if (o.ok) res(o);
          else rej(new Error(o.error || '生成失敗'));
        });
        W.proc.stdin.write(JSON.stringify({ ...job, id }) + '\n');
      });
    }
    const state = () => ({ up: !!W.proc, ready: W.ready, starting: W.starting, err: W.err });
    return { start, stop, call, state };
  }
  const MB = makeWorker({
    name: 'MotionBricks ',
    wsl: `cd ~/motionbricks && exec ~/.local/bin/uv run python '${S.toWsl(WORKER)}'`,
    fake: [path.join(base, 'tools', 'motion', 'fake-worker.js'), REF],
    loadMs: 180000,
    jobMs: 120000,
  });
  // Kimodo：文字編碼器（Llama 3 8B）載入要 1～3 分鐘；顯示卡記憶體約 17 GB
  const KM = makeWorker({
    name: 'Kimodo ',
    wsl: `cd ~/kimodo && exec .venv/bin/python '${S.toWsl(KWORKER)}'`,
    fake: [path.join(base, 'tools', 'motion', 'fake-kimodo.js'), REF],
    loadMs: 600000,
    jobMs: 300000,
  });
  // SAM 3D Body：照片取姿勢的精準模式（11d）；權重約 2.8 GB
  const SB = makeWorker({
    name: 'SAM 3D Body ',
    wsl: `cd ~/sam3db && exec .venv/bin/python '${S.toWsl(SWORKER)}'`,
    fake: [path.join(base, 'tools', 'motion', 'fake-sam3d.js')],
    loadMs: 300000,
    jobMs: 300000,
  });
  const wStop = () => {
    MB.stop();
    KM.stop();
    SB.stop();
  };

  // ───────── API ─────────
  async function api(req, resp, u, q) {
    const M = req.method;
    const p = q.get('p') || BUILTIN;
    if (!ID_RE.test(p)) return json(resp, { error: '專案名稱不對' }, 400);
    if (u === '/api/motion/state' && M === 'GET') {
      const st = S.state();
      return json(resp, {
        dev: true,
        fake: FAKE,
        worker: MB.state(),
        kimodo: KM.state(),
        sam3d: SB.state(),
        gpuJob: st.job || null,
        projects: projects(),
      });
    }
    // 從照片／影片取姿勢的模型（MediaPipe Pose Landmarker，Apache-2.0；tools/motion/models/CREDITS.txt）
    if (u === '/api/motion/pose-model' && M === 'GET') {
      const f = path.join(base, 'tools', 'motion', 'models', 'pose_landmarker_full.task');
      if (!fs.existsSync(f))
        return json(resp, { error: '沒有 tools/motion/models/pose_landmarker_full.task' }, 404);
      resp.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'max-age=86400' });
      return fs.createReadStream(f).pipe(resp);
    }
    if (u === '/api/motion/soma' && M === 'GET') {
      const r = readJson(REF);
      return r
        ? json(resp, r)
        : json(resp, { error: '沒有 soma-ref.json（tools/motion/wsl/dump_soma.py）' }, 500);
    }
    if (u === '/api/motion/project' && M === 'POST') {
      const b = await body(req);
      const id = clean(b && b.id, 48).toLowerCase();
      if (!ID_RE.test(id) || id === BUILTIN)
        return json(resp, { error: '專案的代號只能用英數字、- 與 _' }, 400);
      if (projMeta(id)) return json(resp, { error: '已經有這個專案' }, 409);
      const m = {
        id,
        name: clean(b.name, 60) || id,
        rig: { kind: b.rig === 'mech' ? 'mech' : 'human' },
        t: Date.now(),
      };
      writeJson(path.join(DATA, id, 'project.json'), m);
      return json(resp, m);
    }
    if (u === '/api/motion/motions' && M === 'GET') return json(resp, { items: motions(p) });
    // 人形專案的角色模型（GLB／VRM，存成 rig.glb）與骨頭對應
    if (u === '/api/motion/rig') {
      const meta = projMeta(p);
      if (!meta) return json(resp, { error: '沒有這個專案' }, 404);
      const f = path.join(projDir(p), 'rig.glb');
      if (M === 'GET') {
        if (!fs.existsSync(f)) return json(resp, { error: '還沒有角色模型' }, 404);
        resp.writeHead(200, { 'Content-Type': 'model/gltf-binary', 'Cache-Control': 'no-store' });
        return fs.createReadStream(f).pipe(resp);
      }
      if (M === 'PUT') {
        if (!meta.rig || meta.rig.kind !== 'human') return json(resp, { error: '這個專案是機甲骨架' }, 400);
        const buf = await readBody(req, 256 << 20);
        if (!buf || buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67)
          return json(resp, { error: '不是 GLB（VRM 也是 GLB 格式）' }, 400);
        fs.mkdirSync(projDir(p), { recursive: true });
        fs.writeFileSync(f + '.tmp', buf);
        fs.renameSync(f + '.tmp', f);
        meta.rig = {
          kind: 'human',
          glb: 'rig.glb',
          name: clean(q.get('name'), 120) || 'rig.glb',
          t: Date.now(),
        };
        writeJson(path.join(projDir(p), 'project.json'), meta);
        return json(resp, { ok: true, rig: meta.rig });
      }
    }
    if (u === '/api/motion/rigmap' && M === 'PUT') {
      const meta = projMeta(p);
      if (!meta || !meta.rig || meta.rig.kind !== 'human')
        return json(resp, { error: '不是人形的專案' }, 400);
      const b = await body(req);
      if (!b || typeof b.map !== 'object') return json(resp, { error: '內容不對' }, 400);
      const map = {};
      for (const k of Object.keys(b.map).slice(0, 64))
        if (/^[A-Za-z]{2,16}$/.test(k) && b.map[k]) map[k] = clean(b.map[k], 120);
      meta.rig.map = map;
      writeJson(path.join(projDir(p), 'project.json'), meta);
      return json(resp, { ok: true });
    }
    // 姿勢庫：{ 名稱: 姿勢 }（專案的資料夾 poses.json）
    if (u === '/api/motion/poses') {
      const f = path.join(projDir(p), 'poses.json');
      if (M === 'GET') return json(resp, { poses: readJson(f, {}) });
      if (M === 'PUT') {
        const b = await body(req, 4 << 20);
        if (!b || typeof b.poses !== 'object') return json(resp, { error: '內容不對' }, 400);
        const out = {};
        for (const n of Object.keys(b.poses).slice(0, 500)) out[clean(n, 40)] = b.poses[n];
        writeJson(f, out);
        return json(resp, { ok: true });
      }
    }
    if (u === '/api/motion/sources' && M === 'GET') return json(resp, { mbsrc: mbSources() });
    if (u === '/api/motion/motion') {
      const id = q.get('id') || '';
      if (!ID_RE.test(id)) return json(resp, { error: '動作的代號不對' }, 400);
      const f = path.join(motionsDir(p), id + '.json');
      if (M === 'GET') {
        const m = readJson(f);
        return m
          ? json(resp, { motion: m, result: readJson(resultFile(p, id)) })
          : json(resp, { error: '找不到' }, 404);
      }
      if (M === 'PUT') {
        const b = await body(req);
        if (!b || !b.motion || !Array.isArray(b.motion.keys)) return json(resp, { error: '內容不對' }, 400);
        const m = { ...b.motion, id, name: clean(b.motion.name, 80) || id, t: Date.now() };
        writeJson(f, m);
        if (b.result) writeJson(resultFile(p, id), b.result);
        return json(resp, { ok: true, t: m.t });
      }
      if (M === 'DELETE') {
        fs.rmSync(f, { force: true });
        fs.rmSync(resultFile(p, id), { force: true });
        return json(resp, { ok: true });
      }
    }
    // 生成：{ start 或 ctx, targets, tok, correct } → { frames, seg, contacts, ms }
    if (u === '/api/motion/gen' && M === 'POST') {
      const b = await body(req);
      if (!b || !Array.isArray(b.targets) || !b.targets.length || !(b.start || b.ctx))
        return json(resp, { error: '要有起點與至少一個目標姿勢' }, 400);
      if (b.targets.length > 64) return json(resp, { error: '目標姿勢太多' }, 400);
      try {
        const r = await MB.call({
          op: 'gen',
          start: b.start,
          ctx: b.ctx,
          targets: b.targets,
          tok:
            Array.isArray(b.tok) && b.tok.length ? b.tok.map((x) => Math.max(6, Math.min(16, x | 0))) : null,
          tokSeg: Array.isArray(b.tokSeg)
            ? b.tokSeg.map((t) =>
                Array.isArray(t) && t.length ? t.map((x) => Math.max(6, Math.min(16, x | 0))) : null,
              )
            : null,
          correct: b.correct !== false,
        });
        return json(resp, { frames: r.frames, seg: r.seg, contacts: r.contacts, ms: r.ms });
      } catch (e) {
        return json(resp, { error: e.message }, 500);
      }
    }
    // 文字描述 → Kimodo（11c）：英文最好；回傳每格 77 個關節的世界位置，網頁照匯入動畫檔的流程挑關鍵姿勢
    if (u === '/api/motion/text' && M === 'POST') {
      const b = await body(req, 1 << 20);
      const prompts = Array.isArray(b && b.prompts)
        ? b.prompts
            .map((t) =>
              String(t || '')
                .trim()
                .slice(0, 400),
            )
            .filter(Boolean)
        : [];
      if (!prompts.length) return json(resp, { error: '要有一句描述' }, 400);
      if (prompts.length > 4) return json(resp, { error: '最多 4 句' }, 400);
      const durs = (Array.isArray(b.durations) ? b.durations : [4]).map((d) =>
        Math.max(1, Math.min(10, +d || 4)),
      );
      try {
        const r = await KM.call({
          op: 'text',
          prompts,
          durations: durs,
          n: Math.max(1, Math.min(4, b.n | 0 || 1)),
          seed: Number.isFinite(b.seed) ? b.seed | 0 : null,
          steps: Math.max(10, Math.min(200, b.steps | 0 || 100)),
        });
        return json(resp, { fps: r.fps, names: r.names, samples: r.samples, ms: r.ms });
      } catch (e) {
        return json(resp, { error: e.message }, 500);
      }
    }
    // 照片 → SAM 3D Body（11d）：{ images: [base64 JPEG／PNG…]（影片最多 120 格）, box, points: { MHR70 編號: [x, y] } }
    // → 每張圖 70 個點的 3D 位置（公尺，x 往右、y 往下、z 往前，以骨盆為原點）與 2D 位置（像素）
    if (u === '/api/motion/photo' && M === 'POST') {
      const b = await body(req, 96 << 20);
      const imgs = Array.isArray(b && b.images)
        ? b.images.filter((x) => typeof x === 'string' && x.length)
        : [];
      if (!imgs.length) return json(resp, { error: '沒有圖' }, 400);
      if (imgs.length > 120) return json(resp, { error: '一次最多 120 張' }, 400);
      const box =
        Array.isArray(b.box) && b.box.length === 4 && b.box.every(Number.isFinite) ? b.box.map(Number) : null;
      const points = {};
      if (b.points && typeof b.points === 'object')
        for (const k in b.points) {
          const v = b.points[k];
          if (
            /^\d{1,2}$/.test(k) &&
            +k < 70 &&
            Array.isArray(v) &&
            v.length === 2 &&
            v.every(Number.isFinite)
          )
            points[k] = v.map(Number);
        }
      try {
        const r = await SB.call({
          op: 'pose',
          images: imgs,
          box,
          points: Object.keys(points).length ? points : null,
          clicks: Math.max(1, Math.min(17, b.clicks | 0 || 8)),
        });
        return json(resp, { results: r.results, ms: r.ms });
      } catch (e) {
        return json(resp, { error: e.message }, 500);
      }
    }
    if (u === '/api/motion/worker' && M === 'POST') {
      const b = (await body(req)) || {};
      const w = b.kind === 'kimodo' ? KM : b.kind === 'sam3d' ? SB : MB;
      if (b.stop) w.stop();
      else w.start();
      return json(resp, { ok: true });
    }
    // 輸出到遊戲（只有 mech_cordon 專案）：{ clips: { 鍵: 片段（工坊的格式） }, step, speed } → src/render/mb-clips.js
    if (u === '/api/motion/export-game' && M === 'POST') {
      if (p !== BUILTIN) return json(resp, { error: '只有 MECH CORDON 專案可以輸出到遊戲' }, 400);
      const b = await body(req);
      if (!b || !b.clips) return json(resp, { error: '沒有片段' }, 400);
      const io = require('./scripts/mb-clips-io.js');
      const all = io.readMbClips(GAME_CLIPS || io.OUT);
      const done = [];
      for (const k in b.clips) {
        if (!/^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(k)) continue;
        all[k] = io.packClip(b.clips[k], {
          step: b.step || 2,
          speed: b.speed || 1,
          mask: Array.isArray(b.mask) ? b.mask.filter((x) => /^(armR|armL|head|torso|legs)$/.test(x)) : null,
          arms: !!b.arms,
        });
        done.push(k);
      }
      const f = await io.writeMbClips(all, GAME_CLIPS || io.OUT);
      log(`[motion] 輸出到遊戲：${done.join('、')}`);
      return json(resp, { ok: true, file: path.relative(base, f), keys: done, all: Object.keys(all) });
    }
    if (u === '/api/motion/game-clips' && M === 'GET') {
      const io = require('./scripts/mb-clips-io.js');
      return json(resp, { clips: io.readMbClips(GAME_CLIPS || io.OUT) });
    }
    return json(resp, { error: '不認得的指令' }, 404);
  }

  function serveWeb(resp, u) {
    let rel = '';
    try {
      rel = decodeURIComponent(u.slice('/motion/'.length));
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

  process.on('exit', () => wStop());
  return {
    stop: wStop,
    handle(req, resp, u) {
      if (u === '/motion') {
        resp.writeHead(301, { Location: '/motion/' });
        resp.end();
        return true;
      }
      if (u.startsWith('/motion/')) {
        serveWeb(resp, u);
        return true;
      }
      if (!u.startsWith('/api/motion/')) return false;
      if (!DEV) {
        json(resp, { dev: false });
        return true;
      }
      const q = new URL(req.url, 'http://x').searchParams;
      api(req, resp, u, q).catch((e) => {
        log('[motion] 錯誤：' + e.message);
        try {
          json(resp, { error: e.message }, 500);
        } catch (e2) {}
      });
      return true;
    },
  };
};
