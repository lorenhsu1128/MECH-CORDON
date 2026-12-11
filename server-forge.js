// 模型工坊（docs/model-forge-design.md）的伺服器端：server.js 載入。網頁在 /forge/（tools/forge/web/）。
// 和機甲設計圖（server-mechsheet.js）共用工作佇列（一次一個、顯示卡輪流）與 WSL 的 ComfyUI；WSL 的腳本在 tools/forge/wsl/。
// 只在開發模式＋Windows（和機甲設計圖相同的條件）。資料在 forge-data/<id>/（gitignore；MECH_CORDON_FORGE_DIR 可改）。
// 一個「項目」＝一次工作：kind＝img（圖文生圖）／bench（引擎比較台）／shell（機甲整台 → 外殼）／game（槽位素材化）／retex（重新上貼圖）／dec（減面）
// - GET  /api/forge/state：環境、顯示卡、佇列、引擎登記表、項目清單
// - GET  /api/forge/item?id=：一個項目的請求、輸出、記錄
// - GET  /api/forge/file?id=&f=[&dl=1]：項目資料夾裡的圖片、GLB、JSON
// - POST /api/forge/new { kind, name, req, images: [PNG data URL…]｜srcs: [{ id, f }…], mask? }：建立並排進佇列
// - POST /api/forge/rerun { id }、/stop、/delete { id }、/rename { id, name }、/pick { id, pick }
// - POST /api/forge/cine { id, f, ch, key }：選定成過場插畫（src/assets/cine-art/<章>/<key>.webp＋tools/cine-art/scenes.json）
// - POST /api/forge/mech-src { id, name }：外殼的結果寫進 tools/mech-src/<名稱>/（source.glb＋cfg.mjs 的草稿）
// MECH_CORDON_MECHSHEET_FAKE＝1：不呼叫 WSL，改跑 tools/forge/fake-job.js（自動化測試）。
'use strict';
const fs = require('fs'),
  path = require('path');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.glb': 'model/gltf-binary',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.mjs': 'text/plain; charset=utf-8',
  '.log': 'text/plain; charset=utf-8',
};
// 送出的 GLB：金屬度歸零（TRELLIS.2 常把整個物體判成金屬、看起來發黑；四面圖的算繪也是這樣處理）
function glbNoMetal(buf) {
  if (buf.length < 20 || buf.readUInt32LE(0) !== 0x46546c67) return buf;
  const jl = buf.readUInt32LE(12);
  const J = JSON.parse(buf.slice(20, 20 + jl).toString('utf8'));
  const metal = (J.materials || []).filter(
    (m) => m.pbrMetallicRoughness && m.pbrMetallicRoughness.metallicFactor !== 0,
  );
  if (!metal.length) return buf;
  for (const m of metal) m.pbrMetallicRoughness.metallicFactor = 0;
  let js = Buffer.from(JSON.stringify(J), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const rest = buf.slice(20 + jl);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + js.length + rest.length, 8);
  head.writeUInt32LE(js.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, js, rest]);
}
const ID_RE = /^fg[a-z0-9]{6,20}$/;
// 項目資料夾裡可以讀的檔案：最多三層、只有英數與 _ . -、固定的副檔名
const FILE_RE =
  /^[a-z0-9_-]+(\/[a-z0-9_.-]+){0,3}\.(png|jpg|webp|glb|json|txt|mjs|log)$|^[a-z0-9_.-]+\.(png|jpg|webp|glb|json|txt|mjs|log)$/i;
const KINDS = ['img', 'bench', 'shell', 'game', 'retex', 'dec'];
const KIND_NAME = {
  img: '圖文生圖',
  bench: '引擎比較',
  shell: '機甲 → 外殼',
  game: '槽位素材',
  retex: '重新上貼圖',
  dec: '減面',
};
const MODES = ['t2i', 'noob', 'edit', 'angle', 'inpaint', 'rmbg', 'up', 'tile'];
const MODE_NAME = {
  t2i: '文生圖',
  noob: '動漫畫風',
  edit: '改圖',
  angle: '換視角',
  inpaint: '局部重畫',
  rmbg: '去背',
  up: '放大',
  tile: '無縫貼圖',
};
// 用 ComfyUI 的工作（其他的用 3D 引擎或 Blender，先關掉 ComfyUI 讓出顯示卡記憶體）
const COMFY_OPS = { img: true };

module.exports = function forge({ base, env, readBody, writeAtomic, log, mechsheet }) {
  const S = mechsheet.shared;
  const DEV = S.dev;
  const FAKE = S.fake;
  const WEB = path.join(base, 'tools', 'forge', 'web');
  const WSLD = path.join(base, 'tools', 'forge', 'wsl');
  const DATA = path.resolve(env('FORGE_DIR') || path.join(base, 'forge-data'));
  const MECH_SRC = path.resolve(env('FORGE_MECHSRC') || path.join(base, 'tools', 'mech-src'));
  const CINE_ART = path.resolve(env('FORGE_CINEART') || path.join(base, 'src', 'assets', 'cine-art'));
  const CINE_JSON = path.resolve(
    env('FORGE_CINEJSON') || path.join(base, 'tools', 'cine-art', 'scenes.json'),
  );
  let ENG = { order: [], engines: {} };
  try {
    ENG = JSON.parse(fs.readFileSync(path.join(base, 'tools', 'forge', 'engines.json'), 'utf8'));
  } catch (e) {}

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
    const b = await readBody(req, 80 << 20);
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
  // PNG 的 data URL → Buffer（網頁以 canvas 轉成 PNG）
  function pngOf(u) {
    if (typeof u !== 'string') return null;
    const m = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(u);
    if (!m) return null;
    const b = Buffer.from(m[1], 'base64');
    if (b.length < 64 || b.readUInt32BE(0) !== 0x89504e47) return null;
    const w = b.readUInt32BE(16),
      h = b.readUInt32BE(20);
    if (w < 16 || h < 16 || w > 4096 || h > 4096) return null;
    return b;
  }
  function glbOf(u) {
    if (typeof u !== 'string') return null;
    const m = /^data:[a-z/-]*;base64,([A-Za-z0-9+/=]+)$/.exec(u);
    if (!m) return null;
    const b = Buffer.from(m[1], 'base64');
    return b.length > 20 && b.readUInt32LE(0) === 0x46546c67 ? b : null;
  }
  // 其他項目（或機甲設計圖）的檔案當輸入：{ id, f } 或 { ms, f }
  function srcFile(s) {
    if (!s || typeof s.f !== 'string' || !FILE_RE.test(s.f) || s.f.includes('..')) return null;
    let d = null;
    if (ID_RE.test(s.id || '')) d = pdir(s.id);
    else if (/^ms[a-z0-9]{6,20}$/.test(s.ms || ''))
      d = path.resolve(env('MECHSHEET_DIR') || path.join(base, 'mechsheet-data'), s.ms);
    if (!d) return null;
    const f = path.join(d, ...s.f.split('/'));
    return fs.existsSync(f) ? f : null;
  }
  const meta = (id) => readJson(path.join(pdir(id), 'meta.json'));
  const saveMeta = (id, m) => writeAtomic(path.join(pdir(id), 'meta.json'), JSON.stringify(m, null, 1));

  function outputs(id) {
    const d = path.join(pdir(id), 'out');
    if (!fs.existsSync(d)) return [];
    return fs
      .readdirSync(d)
      .filter((f) => /^o\d+\.png$/.test(f))
      .map((f) => {
        const idx = +f.slice(1, -4);
        const o = Object.assign({ idx, file: 'out/' + f }, readJson(path.join(d, `o${idx}.json`), {}));
        for (const k of ['n', 'r', 't'])
          if (fs.existsSync(path.join(d, `o${idx}_${k}.png`))) o[k] = `out/o${idx}_${k}.png`;
        return o;
      })
      .sort((a, b) => a.idx - b.idx);
  }
  // 3D 的結果（引擎比較台、外殼、重新上貼圖）：<引擎>/ 底下的 GLB、四面圖、指標
  // 3D 的結果（引擎比較台、外殼、槽位素材）：<引擎>/result.json（WSL 的 result.py 整理）與 status.json（執行中、失敗）
  function engResults(id) {
    const d = pdir(id);
    const r = {};
    for (const e of ENG.order) {
      const ed = path.join(d, e);
      if (!fs.existsSync(ed)) continue;
      r[e] = Object.assign({ id: e }, readJson(path.join(ed, 'result.json'), {}), {
        status: readJson(path.join(ed, 'status.json')),
      });
    }
    return r;
  }
  function status(id, m) {
    const s = S.statusOf(id);
    if (s) return s;
    const last = readJson(path.join(pdir(id), `last_${m.op || m.kind}.json`));
    if (!last) return 'none';
    return last.code === 0 ? 'done' : 'failed';
  }
  function summary(id) {
    const m = meta(id);
    if (!m) return null;
    const outs = outputs(id);
    const d = pdir(id);
    let thumb = outs.length ? outs[outs.length - 1].file : null;
    if (!thumb)
      for (const f of ['in/i0.png', 'in.png', 'dec/orig_color_q.png'])
        if (fs.existsSync(path.join(d, f))) thumb = f;
    return {
      id,
      kind: m.kind,
      kindName: KIND_NAME[m.kind],
      mode: m.req && m.req.mode,
      modeName: m.req && MODE_NAME[m.req.mode],
      name: m.name,
      created: m.created,
      status: status(id, m),
      n: outs.length,
      thumb,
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
      return fs
        .readFileSync(f, 'utf8')
        .split('\n')
        .slice(-n - 1)
        .join('\n');
    } catch (e) {
      return '';
    }
  }
  function item(id) {
    const m = meta(id);
    if (!m) return null;
    const d = pdir(id);
    const ins = fs.existsSync(path.join(d, 'in'))
      ? fs
          .readdirSync(path.join(d, 'in'))
          .filter((f) => /\.(png|glb)$/.test(f))
          .map((f) => 'in/' + f)
      : [];
    return {
      meta: m,
      summary: summary(id),
      inputs: ins,
      outputs: outputs(id),
      engines: engResults(id),
      result: readJson(path.join(d, 'result.json')),
      last: readJson(path.join(d, `last_${m.op || m.kind}.json`)),
      job: S.jobOf(id),
      log: tail(path.join(d, 'job.log'), 80),
    };
  }
  // op：WSL 的 job.sh 的工作（預設＝項目的種類；shellmk／gamemk＝換了選定的引擎後只重做整理的部分）
  function enqueue(id, op) {
    const m = meta(id);
    op = op || m.kind;
    m.op = op;
    saveMeta(id, m);
    return S.enqueueExt(op, id, {
      tool: 'forge',
      name: `${KIND_NAME[m.kind]}：${m.name}`,
      dir: pdir(id),
      script: path.join(WSLD, 'job.sh'),
      args: FAKE ? [op, pdir(id)] : [op, S.toWsl(pdir(id))],
      fake: path.join(base, 'tools', 'forge', 'fake-job.js'),
      comfy: !!COMFY_OPS[m.kind],
    });
  }

  // ── 各種項目的請求（整理成 req.json）──
  function imgReq(b) {
    const r = b.req || {};
    const mode = MODES.includes(r.mode) ? r.mode : 't2i';
    const q = {
      mode,
      prompt: clean(r.prompt, 2000),
      neg: clean(r.neg, 1000),
      n: Math.max(1, Math.min(8, +r.n || 1)),
      seed: Number.isFinite(+r.seed) && +r.seed > 0 ? Math.floor(+r.seed) : Math.floor(Math.random() * 1e9),
      w: Math.max(256, Math.min(2048, +r.w || 1328)),
      h: Math.max(256, Math.min(2048, +r.h || 1328)),
      pose: ['t', 'a'].includes(r.pose) ? r.pose : '',
      style: r.style !== false,
      scale: [2, 4].includes(+r.scale) ? +r.scale : 2,
      k: Math.max(0, Math.min(64, +r.k || 8)),
      preset: clean(r.preset, 40),
    };
    const V = (v) => ({ az: clean(v && v.az, 60), el: clean(v && v.el, 40), dist: clean(v && v.dist, 40) });
    if (mode === 'angle')
      q.views = (Array.isArray(r.views) && r.views.length ? r.views : [r.view || {}]).slice(0, 8).map(V);
    if (['t2i', 'noob', 'edit', 'angle', 'inpaint', 'tile'].includes(mode) && !q.prompt && mode !== 'angle')
      return { error: '請輸入文字描述' };
    return { req: q };
  }
  function benchReq(b) {
    const r = b.req || {};
    const engines = (Array.isArray(r.engines) ? r.engines : []).filter((e) => ENG.engines[e]);
    if (!engines.length) return { error: '請至少選一個引擎' };
    return {
      req: {
        engines: [...new Set(engines)],
        kind: clean(r.kind, 20) || 'mech',
        mode: ['front', 'long', 'auto'].includes(r.mode) ? r.mode : 'front',
        unlit: ['', '1', 'toon'].includes(r.unlit) ? r.unlit : 'toon',
        proj: r.proj !== false,
        h21views: Math.max(4, Math.min(8, +r.h21views || 6)),
      },
    };
  }

  // 減面（tools/forge/wsl/dec.sh）：目標三角形數（最多 6 級）、貼圖邊長、要不要法線貼圖
  function decReq(b) {
    const r = b.req || {};
    const targets = [
      ...new Set(
        (Array.isArray(r.targets) ? r.targets : [])
          .map((x) => Math.round(+x))
          .filter((x) => x >= 100 && x <= 500000),
      ),
    ]
      .sort((a, c) => c - a)
      .slice(0, 6);
    if (!targets.length) return { error: '請輸入目標面數（100～500000）' };
    return {
      req: {
        targets,
        tex: [1024, 2048, 4096].includes(+r.tex) ? +r.tex : 2048,
        nrm: r.nrm !== false,
        kind: clean(r.kind, 20),
      },
    };
  }

  // ── 請求 ──
  async function api(req, resp, u, q) {
    const M = req.method;
    if (u === '/api/forge/state' && M === 'GET')
      return json(
        resp,
        Object.assign({ dev: true, fake: FAKE, data: DATA, engines: ENG }, S.state(), { items: list() }),
      );
    if (u === '/api/forge/item' && M === 'GET') {
      const id = q.get('id');
      const p = ID_RE.test(id || '') && item(id);
      return p ? json(resp, p) : json(resp, { error: '找不到這個項目' }, 404);
    }
    if (u === '/api/forge/file' && M === 'GET') {
      const id = q.get('id'),
        f = q.get('f') || '';
      if (!ID_RE.test(id || '') || !FILE_RE.test(f) || f.includes('..'))
        return json(resp, { error: '不能讀這個檔案' }, 400);
      const fp = path.join(pdir(id), ...f.split('/'));
      if (!fp.startsWith(pdir(id) + path.sep) || !fs.existsSync(fp))
        return json(resp, { error: '還沒有這個檔案' }, 404);
      const h = {
        'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream',
        'Cache-Control': 'no-cache',
        'Content-Length': fs.statSync(fp).size,
      };
      if (q.get('dl')) {
        const m = meta(id) || {};
        const nm = `${m.name || id}_${f.replace(/\//g, '_')}`.replace(/[\\/:*?"<>|]/g, '_');
        h['Content-Disposition'] =
          `attachment; filename="${id}${path.extname(fp)}"; filename*=UTF-8''${encodeURIComponent(nm)}`;
      }
      if (fp.endsWith('.glb')) {
        const out = glbNoMetal(fs.readFileSync(fp));
        h['Content-Length'] = out.length;
        resp.writeHead(200, h);
        resp.end(out);
        return;
      }
      resp.writeHead(200, h);
      fs.createReadStream(fp).pipe(resp);
      return;
    }
    if (M !== 'POST') return json(resp, { error: '不支援' }, 405);
    const b = (await body(req)) || {};
    const cmd = u.slice('/api/forge/'.length);
    if (cmd === 'stop') return json(resp, { ok: S.stopAll() });
    if (cmd === 'new') {
      const kind = KINDS.includes(b.kind) ? b.kind : 'img';
      const R = kind === 'img' ? imgReq(b) : kind === 'dec' ? decReq(b) : benchReq(b);
      if (R.error) return json(resp, { error: R.error }, 400);
      // 輸入圖：上傳的（PNG data URL）或其他項目的檔案
      const files = [];
      for (const u2 of (Array.isArray(b.images) ? b.images : []).slice(0, 8)) {
        const p = pngOf(u2);
        if (!p) return json(resp, { error: '輸入圖要是 16～4096 像素的 PNG' }, 400);
        files.push({ buf: p, ext: '.png' });
      }
      for (const s of (Array.isArray(b.srcs) ? b.srcs : []).slice(0, 8)) {
        const f = srcFile(s);
        if (!f) return json(resp, { error: '找不到來源的檔案' }, 400);
        files.push({ file: f, ext: path.extname(f) });
      }
      if (b.glb) {
        const g = glbOf(b.glb);
        if (!g) return json(resp, { error: '模型要是 GLB' }, 400);
        files.push({ buf: g, ext: '.glb' });
      }
      const mode = R.req.mode;
      const needIn =
        (kind === 'img' && ['edit', 'angle', 'inpaint', 'rmbg', 'up'].includes(mode)) || kind !== 'img';
      if (needIn && !files.length) return json(resp, { error: '這個模式要輸入圖' }, 400);
      if (kind === 'dec' && !files.some((x) => x.ext === '.glb'))
        return json(resp, { error: '減面要一個 GLB' }, 400);
      let mask = null;
      if (kind === 'img' && mode === 'inpaint') {
        mask = pngOf(b.mask);
        if (!mask) return json(resp, { error: '局部重畫要先塗出要改的地方' }, 400);
      }
      const id = 'fg' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
      const d = pdir(id);
      fs.mkdirSync(path.join(d, 'in'), { recursive: true });
      const inputs = [];
      files.forEach((x, i) => {
        const rel = x.ext === '.glb' ? 'in/mesh.glb' : `in/i${i}.png`;
        if (x.buf) fs.writeFileSync(path.join(d, rel), x.buf);
        else fs.copyFileSync(x.file, path.join(d, rel));
        inputs.push(rel);
      });
      if (mask) fs.writeFileSync(path.join(d, 'in', 'mask.png'), mask);
      // 來源是機甲設計圖、而且已經畫好 2D 四面圖：一起帶過來（多視角引擎 trellis2mv 直接用，不再重畫）
      const ms0 = !files[0] || files[0].buf ? null : (Array.isArray(b.srcs) ? b.srcs : [])[0];
      let views = false;
      if (kind !== 'img' && ms0 && ms0.ms) {
        const V = path.join(path.dirname(files[0].file), 'sheet', 'views_2d');
        const want = ['front', 'right', 'back', 'left'].flatMap((v) => [v + '.png', v + '_rgba.png']);
        if (want.every((f) => fs.existsSync(path.join(V, f)) || f === 'front_rgba.png')) {
          const O = path.join(d, 'in', 'views_2d');
          fs.mkdirSync(O, { recursive: true });
          for (const f of want)
            if (fs.existsSync(path.join(V, f))) fs.copyFileSync(path.join(V, f), path.join(O, f));
          views = true;
        }
      }
      const rq = Object.assign(
        R.req,
        { inputs },
        mask ? { mask: 'in/mask.png' } : {},
        views ? { views: 'in/views_2d' } : {},
      );
      // 其他欄位（槽位的外框、預算、外殼的名稱…）原樣帶著（之後的工作讀）
      if (b.extra && typeof b.extra === 'object')
        rq.extra = JSON.parse(JSON.stringify(b.extra).slice(0, 20000));
      writeAtomic(path.join(d, 'req.json'), JSON.stringify(rq));
      const name =
        clean(b.name, 60) ||
        (kind === 'img' ? MODE_NAME[mode] + '：' + (rq.prompt || '').slice(0, 24) : KIND_NAME[kind]);
      saveMeta(id, { id, kind, name, created: Date.now(), req: rq, from: b.from || null });
      enqueue(id);
      return json(resp, { ok: true, id });
    }
    const id = b.id;
    if (!ID_RE.test(id || '') || !meta(id)) return json(resp, { error: '找不到這個項目' }, 404);
    const m = meta(id);
    if (cmd === 'rerun') {
      if (S.statusOf(id)) return json(resp, { error: '已經在跑或排隊中' }, 409);
      if (b.fresh) {
        fs.rmSync(path.join(pdir(id), 'out'), { recursive: true, force: true });
        for (const e of ENG.order) fs.rmSync(path.join(pdir(id), e), { recursive: true, force: true });
      }
      enqueue(id);
      return json(resp, { ok: true });
    }
    if (cmd === 'rename') {
      m.name = clean(b.name, 60) || m.name;
      saveMeta(id, m);
      return json(resp, { ok: true });
    }
    if (cmd === 'pick') {
      // 選定的引擎與版本（{ engine, v }）：外殼與槽位素材換了選定的就重做整理（不重跑引擎）
      const e = clean(b.engine, 20),
        v = clean(b.v, 10);
      if (!ENG.engines[e] || !['trellis', 'mva', 'proj'].includes(v))
        return json(resp, { error: '選的引擎不對' }, 400);
      if (S.statusOf(id)) return json(resp, { error: '還在執行中' }, 409);
      m.pick = { engine: e, v };
      saveMeta(id, m);
      writeAtomic(path.join(pdir(id), 'pick.json'), JSON.stringify(m.pick));
      if (m.kind === 'shell' || m.kind === 'game') enqueue(id, m.kind + 'mk');
      return json(resp, { ok: true });
    }
    if (cmd === 'delete') {
      if (S.statusOf(id) === 'running') return json(resp, { error: '這個項目的工作還在跑，先停止' }, 409);
      S.dequeue(id);
      fs.rmSync(pdir(id), { recursive: true, force: true });
      if (!FAKE) S.wslRun(['bash', '-c', `rm -f "$HOME/mechsheet/ComfyUI/input/fg_${id}_"*`]);
      return json(resp, { ok: true });
    }
    if (cmd === 'cine') {
      // 選定成過場插畫：轉 WebP（Windows 的 node 沒有影像程式庫：交給 WSL 的 Python；假工作時直接複製）
      const f = srcFile({ id, f: b.f });
      const ch = clean(b.ch, 10),
        key = clean(b.key, 40);
      if (!f || !/^[a-z0-9]+$/i.test(ch) || !/^[a-z0-9_-]+$/i.test(key))
        return json(resp, { error: '章與名稱只能用英數字' }, 400);
      const dst = path.join(CINE_ART, ch, key + '.webp');
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (FAKE) fs.copyFileSync(f, dst);
      else {
        const r = S.wslRun(
          [
            'bash',
            '-c',
            `$HOME/miniconda3/envs/mva/bin/python -c "from PIL import Image;import sys;Image.open(sys.argv[1]).convert('RGB').save(sys.argv[2],'WEBP',quality=88)" "${S.toWsl(f)}" "${S.toWsl(dst)}"`,
          ],
          120000,
        );
        if (r.status !== 0 || !fs.existsSync(dst))
          return json(resp, { error: '轉 WebP 失敗：' + (r.stderr || '') }, 500);
      }
      // 寫進 scenes.json（之後可以用 scripts/cine-art.js 重做；forge 欄位記來源）
      const sc = readJson(CINE_JSON, {});
      sc[key] = Object.assign(sc[key] || {}, {
        ch,
        prompt: (m.req && m.req.prompt) || '',
        forge: `${id}/${b.f}`,
      });
      writeAtomic(CINE_JSON, JSON.stringify(sc, null, 2) + '\n');
      return json(resp, { ok: true, file: path.relative(base, dst).replace(/\\/g, '/') });
    }
    if (cmd === 'mech-src') {
      // 外殼的結果 → tools/mech-src/<名稱>/：source.glb（＋cfg.mjs 的草稿，已經有 cfg.mjs 時另存 cfg.draft.mjs）
      const name = clean(b.name, 30);
      if (!/^[a-z][a-z0-9_]{1,29}$/.test(name))
        return json(resp, { error: '名稱只能用小寫英數字與底線、英文字母開頭' }, 400);
      const res = readJson(path.join(pdir(id), 'result.json'));
      const src = res && res.source && path.join(pdir(id), res.source);
      if (!src || !fs.existsSync(src)) return json(resp, { error: '還沒有整理好的外殼來源' }, 400);
      const od = path.join(MECH_SRC, name);
      if (fs.existsSync(path.join(od, 'source.glb')) && !b.force)
        return json(resp, { error: `tools/mech-src/${name}/ 已經有 source.glb`, exists: true }, 409);
      fs.mkdirSync(od, { recursive: true });
      fs.copyFileSync(src, path.join(od, 'source.glb'));
      const cfg = res.cfg && path.join(pdir(id), res.cfg);
      let cfgName = '';
      if (cfg && fs.existsSync(cfg)) {
        cfgName = fs.existsSync(path.join(od, 'cfg.mjs')) ? 'cfg.draft.mjs' : 'cfg.mjs';
        fs.writeFileSync(path.join(od, cfgName), fs.readFileSync(cfg, 'utf8').replace(/__NAME__/g, name));
      }
      return json(resp, { ok: true, dir: `tools/mech-src/${name}/`, cfg: cfgName });
    }
    return json(resp, { error: '不認得的指令' }, 404);
  }

  function serveWeb(resp, u) {
    let rel = '';
    try {
      rel = decodeURIComponent(u.slice('/forge/'.length));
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

  return {
    handle(req, resp, u) {
      if (u === '/forge') {
        resp.writeHead(301, { Location: '/forge/' });
        resp.end();
        return true;
      }
      if (u.startsWith('/forge/')) {
        serveWeb(resp, u);
        return true;
      }
      if (!u.startsWith('/api/forge/')) return false;
      if (!DEV) {
        json(resp, { dev: false });
        return true;
      }
      const q = new URL(req.url, 'http://x').searchParams;
      api(req, resp, u, q).catch((e) => {
        log('[forge] 錯誤：' + e.message);
        try {
          json(resp, { error: e.message }, 500);
        } catch (e2) {}
      });
      return true;
    },
  };
};
