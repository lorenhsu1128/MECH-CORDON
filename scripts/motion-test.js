// 動作工坊（docs/motion-workshop-design.md）的測試：自己開一個測試用的區網伺服器（暫存資料夾），以假推論測 API 與網頁。
//   node scripts/motion-test.js          假推論（MECH_CORDON_MECHSHEET_FAKE）：API、網頁的建立／生成／播放／輸出，約 1 分鐘
//   --real：用 WSL 真的跑 MotionBricks（第一次載入約 1 分鐘）
//   --keep：留下暫存資料夾
// 截圖存到 test-results/motion/。要先 npm run build（dist/lib/three/three.js、dist/lib/motion-rig.js）。
/* global window, document, THREE, MediaRecorder, requestAnimationFrame -- page.evaluate 的回呼在瀏覽器端執行 */
'use strict';
const fs = require('fs'),
  os = require('os'),
  path = require('path'),
  { spawn } = require('child_process');
const { chromium } = require('playwright-core');

const ROOT = path.join(__dirname, '..');
const args = process.argv.slice(2);
const KEEP = args.includes('--keep'),
  REAL = args.includes('--real');
// --only=testText,testImport：只跑這幾項（testApi 一定跑）
const ONLY = (args.find((a) => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const want = (n) => !ONLY.length || ONLY.includes(n);
const SHOTS = path.join(ROOT, 'test-results', 'motion');
fs.mkdirSync(SHOTS, { recursive: true });
const WORK = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-test-'));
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

async function startServer() {
  const GAME = path.join(WORK, 'mb-clips.js');
  fs.copyFileSync(path.join(ROOT, 'src', 'render', 'mb-clips.js'), GAME);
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
    MECH_CORDON_FORGE_DIR: path.join(WORK, 'forge'),
    MECH_CORDON_MOTION_DIR: path.join(WORK, 'motion'),
    MECH_CORDON_MOTION_BUILTIN: path.join(WORK, 'builtin'),
    MECH_CORDON_MOTION_GAMECLIPS: GAME,
  };
  if (!REAL) env.MECH_CORDON_MECHSHEET_FAKE = '1';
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
        if ((await fetch(url + 'health')).ok) return { proc, url, log: () => log, GAME };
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
  const r = await fetch(SRV.url + 'api/motion/' + u, {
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

async function testApi() {
  console.log('API');
  const s = await api('GET', 'state');
  check(
    s.j.dev && s.j.projects.some((p) => p.id === 'mech_cordon'),
    '狀態：開發模式、有內建的 MECH CORDON 專案',
  );
  const ref = await api('GET', 'soma');
  check(ref.j.joints && ref.j.joints.length === 77 && ref.j.P4 === 4, 'SOMA 骨架的參考資料（77 個關節）');
  const src = await api('GET', 'sources');
  check(
    src.j.mbsrc && src.j.mbsrc.collapse && src.j.mbsrc.collapse.dieFwd,
    '手寫的關鍵姿勢檔 scripts/mb-src/ 列得出來',
  );
  const bad = await api('POST', 'project', { id: '中文' });
  check(bad.status === 400, '專案的代號不合法時拒絕');
  const pj = await api('POST', 'project', { id: 'othergame', name: '別的遊戲' });
  check(pj.j.id === 'othergame', '建立別的專案');
  const dup = await api('POST', 'project', { id: 'othergame' });
  check(dup.status === 409, '重複的專案拒絕');
  // 生成：起點＝參考姿勢（局部變換），目標＝髖往上 0.3 m（只看格式與段數）
  const L = ref.j.local.map((x) => x.slice());
  const T = L.map((x) => x.slice());
  T[0][1] += 0.3;
  const g = await api('POST', 'gen', { start: L, targets: [T, L], tokSeg: [[6], null] });
  check(
    g.status === 200 && g.j.seg && g.j.seg.length === 2 && g.j.frames.length === 1 + g.j.seg[0] + g.j.seg[1],
    `生成：兩段（${g.j.seg && g.j.seg.join('／')} 格）、每格 77 個關節`,
  );
  check(
    g.j.frames && g.j.frames[0].length === 77 && g.j.contacts.length === g.j.frames.length,
    '生成：腳的著地預測和格數一樣多',
  );
  const ge = await api('POST', 'gen', { start: L, targets: [] });
  check(ge.status === 400, '沒有目標姿勢時拒絕');
}

async function testUi(browser) {
  console.log('網頁');
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  page.on('response', (r) => r.status() === 404 && errs.push('404 ' + r.url()));
  await page.goto(SRV.url + 'motion/');
  await page.waitForFunction(() => window.__motion && window.__motion.soma, null, { timeout: 30000 });
  await page.evaluate(() => {
    // 側欄的「進階」全部展開（記在瀏覽器，重新整理也保留）
    window.__motion.st.adv = { key: 1, gen: 1, fix: 1, out: 1 };
    window.localStorage.setItem('mech_cordon_motion_adv', JSON.stringify(window.__motion.st.adv));
  });
  check(true, '網頁載入（three.js、機甲骨架、SOMA）');
  // 從遊戲的片段建立：翻越 vault
  await page.click('#btnNew');
  await page.click('.card[data-k="copy"]');
  await page.fill('#nmId', 'vaultTest');
  await page.fill('#nmName', '翻越（測試）');
  await page.selectOption('#nmSrc', 'flair');
  await page.selectOption('#nmClip', 'vault');
  await page.click('#modal [data-ok]');
  await page.waitForFunction(
    () => window.__motion.st.cur && window.__motion.st.cur.motion.id === 'vaultTest',
  );
  const nk = await page.evaluate(() => window.__motion.st.cur.motion.keys.length);
  check(nk >= 3, `從遊戲的片段建立動作（${nk} 個關鍵影格）`);
  check(fs.existsSync(path.join(WORK, 'builtin', 'motions', 'vaultTest.json')), '動作存進專案的資料夾');
  // 生成
  await page.click('#btnGen');
  await page.waitForFunction(() => window.__motion.st.cur.result && !window.__motion.st.busy, null, {
    timeout: REAL ? 240000 : 30000,
  });
  const r = await page.evaluate(() => {
    const c = window.__motion.st.cur;
    return {
      n: c.result.frames.length,
      seg: c.result.seg,
      keys: c.result.clip.keys.length,
      err: c.result.err,
      T: c.result.clip.T,
    };
  });
  check(
    r.n > 10 && r.keys === r.n && r.seg.length === nk - 1,
    `生成並擬合：${r.n} 格、每段 ${r.seg.join('／')}、誤差 ${r.err}`,
  );
  check(r.err < 0.5, '擬合誤差在合理範圍');
  // 播放
  await page.click('#btnPlay');
  await wait(600);
  const ph = await page.evaluate(() => window.__motion.st.ph);
  check(ph > 0, '播放：進度往前');
  await page.click('#btnPlay');
  await page.evaluate(() => (window.__motion.st.ph = 0.5));
  await page.check('#vGhost');
  await wait(300);
  await page.screenshot({ path: path.join(SHOTS, 'workshop.png') });
  // 改一個關鍵影格之後標成要重新生成
  await page.click('#btnMirror');
  const stale = await page.evaluate(() => window.__motion.st.stale && window.__motion.st.mode === 'keys');
  check(stale, '改了關鍵影格：結果標成過期、切回關鍵影格的預覽');
  await page.click('#btnGen');
  await page.waitForFunction(() => !window.__motion.st.stale && !window.__motion.st.busy, null, {
    timeout: REAL ? 240000 : 30000,
  });
  // 每段的 token
  await page.click('#tl .seg[data-i="1"]');
  await page.selectOption('#tokSel', '6');
  await page.click('#modal [data-ok]');
  await page.click('#btnGen');
  await page.waitForFunction(() => !window.__motion.st.stale && !window.__motion.st.busy, null, {
    timeout: REAL ? 240000 : 30000,
  });
  const seg0 = await page.evaluate(() => window.__motion.st.cur.result.seg[0]);
  check(REAL ? seg0 > 0 && seg0 <= 24 : seg0 === 21, `第 1 段指定 6 個 token（${seg0} 格）`);
  // 輸出到遊戲
  await page.fill('#oKey', 'wsTest');
  await page.dispatchEvent('#oKey', 'change');
  await page.click('#btnOutGame');
  await wait(800);
  const game = fs.readFileSync(SRV.GAME, 'utf8');
  check(/wsTest:/.test(game) && /dieFwd:/.test(game), '輸出到遊戲：寫進片段檔、原本的片段保留');
  const MB = new Function('return ' + game.match(/export const MB_CLIPS = (\{[\s\S]*\});/)[1])();
  check(MB.wsTest && MB.wsTest.direct && MB.wsTest.keys.length > 3, '輸出的片段是 direct、有關鍵影格');
  // 重新整理後還在
  await page.reload();
  await page.waitForFunction(
    () => window.__motion && window.__motion.st.cur && window.__motion.st.cur.result,
    null,
    { timeout: 30000 },
  );
  check(true, '重新整理後打開同一個動作與結果');
  // ── 第 2 期：三個版本、並排比較 ──
  await page.click('#btnGen3');
  await page.waitForFunction(
    () => !window.__motion.st.busy && window.__motion.st.cur.versions.length >= 3,
    null,
    {
      timeout: REAL ? 240000 : 30000,
    },
  );
  const vs = await page.evaluate(() =>
    window.__motion.st.cur.versions.map((v) => v.label + ':' + v.frames.length),
  );
  check(vs.length >= 3, `三個版本：${vs.slice(-3).join('／')}`);
  await wait(300);
  check(await page.evaluate(() => window.__motion.rig2.root.visible), '並排比較：第二台機甲顯示另一個版本');
  await page.screenshot({ path: path.join(SHOTS, 'versions.png') });
  // 遮罩：右手用手寫的
  await page.selectOption('select[data-mask="armR"]', 'keys');
  const mk = await page.evaluate(() => {
    const W = window.__motion,
      c = W.st.cur;
    const fin = W.finalOf(c.result).clip;
    const i = Math.floor(fin.keys.length / 2);
    const t = fin.keys[i].t;
    const H = window.MotionRig.clipPose({ T: c.motion.T, keys: c.motion.keys.map((k) => ({ ...k })) }, t);
    const want = H.upR ? (H.upR[0] * 180) / Math.PI : null;
    const gen = c.result.clip.keys[i].p.upR[0];
    return { got: fin.keys[i].p.upR[0], want, gen };
  });
  check(
    mk.want !== null && Math.abs(mk.got - mk.want) < 0.6,
    `遮罩：右手換成手寫的內插（${mk.got.toFixed(1)}，生成的是 ${mk.gen.toFixed(1)}）`,
  );
  await page.selectOption('select[data-mask="armR"]', 'gen');
  // ── 擺姿勢：滑桿、旋轉、IK ──
  await page.click('#btnPose');
  await page.dispatchEvent('#tl .key[data-i="1"]', 'pointerdown');
  await page.mouse.up();
  await page.evaluate(() => window.__motion.pe.select('kneeR'));
  await page.waitForSelector('#pePanel input[type=range]');
  await page.fill('#pePanel input[type=number][data-n="0"]', '-95');
  await page.dispatchEvent('#pePanel input[type=number][data-n="0"]', 'input');
  const kn = await page.evaluate(() => window.__motion.st.cur.motion.keys[1].p.kneeR);
  check(kn && kn[0] === -95, '擺姿勢：滑桿改右膝寫進選中的關鍵影格');
  check(await page.evaluate(() => window.__motion.st.stale), '擺姿勢之後標成要重新生成');
  const ik = await page.evaluate(() => {
    const W = window.__motion,
      pe = W.pe;
    pe.tick();
    const h = pe.handles.handR;
    const before = h.position.clone();
    h.position.y += 2.5;
    h.position.x += 1;
    pe.solveIk('handR');
    const e = pe.eff('handR').getWorldPosition(new THREE.Vector3());
    return {
      d0: before.distanceTo(h.position),
      d: e.distanceTo(h.position),
      up: W.st.cur.motion.keys[1].p.upR,
    };
  });
  check(ik.d < ik.d0 * 0.35 && ik.up, `IK：拖右手的把手，手跟過去（剩 ${ik.d.toFixed(2)} m）`);
  const ikL = await page.evaluate(() => {
    const W = window.__motion,
      pe = W.pe;
    const h = pe.handles.footL;
    h.position.y += 2;
    h.position.z += 0;
    pe.solveIk('footL');
    const p = W.st.cur.motion.keys[1].p;
    return { foot: p.footL[0], sum: p.thighL[0] + p.kneeL[0] + p.footL[0] };
  });
  check(Math.abs(ikL.sum) < 0.3, `IK：拖左腳，腳掌保持水平（大腿＋膝＋腳掌＝${ikL.sum.toFixed(1)}）`);
  await page.screenshot({ path: path.join(SHOTS, 'posing.png') });
  // 旋轉環：直接轉物件、觸發 objectChange
  const gz = await page.evaluate(() => {
    const W = window.__motion,
      pe = W.pe;
    pe.select('torso');
    pe.obj.torso.rotation.x = -0.5;
    pe.obj.torso.rotation.y = 0.3; // 片段的 torso 沒有 y：會歸零
    pe.fromGizmo();
    return W.st.cur.motion.keys[1].p.torso;
  });
  check(
    gz && Math.abs(gz[0] + 28.6) < 0.2 && gz.length === 2,
    `旋轉環：上身前傾寫回（${gz && gz.join(', ')}）`,
  );
  // 姿勢庫
  await page.selectOption('#plSel', '單膝跪地');
  await page.click('#plUse');
  const pl = await page.evaluate(() => window.__motion.st.cur.motion.keys[1].p.kneeL);
  check(pl && pl[0] === -110, '姿勢庫：套用內建的「單膝跪地」');
  await page.click('#plSave');
  await page.fill('#plName', '測試姿勢');
  await page.click('#modal [data-ok]');
  await wait(300);
  const poses = await (await fetch(SRV.url + 'api/motion/poses?p=mech_cordon')).json();
  check(poses.poses && poses.poses['測試姿勢'] && poses.poses['測試姿勢'].kneeL, '姿勢庫：存成專案的姿勢');
  await page.click('#btnPose');
  await page.click('#btnGen');
  await page.waitForFunction(() => !window.__motion.st.stale && !window.__motion.st.busy, null, {
    timeout: REAL ? 240000 : 30000,
  });
  check(true, '擺好姿勢之後重新生成');
  // 從手寫檔建立
  await page.click('#btnNew');
  await page.click('.card[data-k="copy"]');
  await page.fill('#nmId', 'dieTest');
  await page.selectOption('#nmSrc', 'src:collapse');
  await page.selectOption('#nmClip', 'dieBack');
  await page.click('#modal [data-ok]');
  await page.waitForFunction(() => window.__motion.st.cur.motion.id === 'dieTest');
  check(true, '從 scripts/mb-src/ 的手寫檔建立');
  // 刪除
  await page.click('#btnDel');
  await page.click('#modal [data-ok]');
  await page.waitForFunction(() => !window.__motion.st.cur);
  check(!fs.existsSync(path.join(WORK, 'builtin', 'motions', 'dieTest.json')), '刪除動作');
  check(!errs.length, '沒有頁面錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''));
  await page.close();
}

// ───────── 第 3 期：人形 GLB ─────────
// GLB 的 JSON 區塊改寫（骨頭改名、加 VRM 的擴充）→ 新的 GLB
function glbEdit(buf, fn) {
  const jl = buf.readUInt32LE(12);
  const json = JSON.parse(buf.slice(20, 20 + jl).toString('utf8'));
  const rest = buf.slice(20 + jl);
  fn(json);
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  const pad = (4 - (js.length % 4)) % 4;
  js = Buffer.concat([js, Buffer.alloc(pad, 0x20)]);
  const head = Buffer.alloc(20);
  head.writeUInt32LE(0x46546c67, 0);
  head.writeUInt32LE(2, 4);
  head.writeUInt32LE(20 + js.length + rest.length, 8);
  head.writeUInt32LE(js.length, 12);
  head.writeUInt32LE(0x4e4f534a, 16);
  return Buffer.concat([head, js, rest]);
}
const MIXAMO = {
  Hips: 'Hips',
  Abdomen: 'Spine',
  Torso: 'Spine1',
  Chest: 'Spine2',
  Neck: 'Neck',
  Head: 'Head',
};
for (const [q, m] of [
  ['Shoulder', 'Shoulder'],
  ['UpperArm', 'Arm'],
  ['LowerArm', 'ForeArm'],
  ['Wrist', 'Hand'],
  ['UpperLeg', 'UpLeg'],
  ['LowerLeg', 'Leg'],
  ['Foot', 'Foot'],
]) {
  MIXAMO[q + '.L'] = 'Left' + m;
  MIXAMO[q + '.R'] = 'Right' + m;
}
async function putRig(p, buf, name) {
  const r = await fetch(SRV.url + `api/motion/rig?p=${p}&name=${name}`, { method: 'PUT', body: buf });
  return { status: r.status, j: await r.json() };
}
async function testHuman(browser) {
  console.log('人形 GLB（第 3 期）');
  const src = fs.readFileSync(path.join(ROOT, 'src', 'assets', 'people', 'biz.glb'));
  const mixamo = glbEdit(src, (j) => {
    for (const n of j.nodes) if (MIXAMO[n.name]) n.name = 'mixamorig:' + MIXAMO[n.name];
  });
  const vrm = glbEdit(src, (j) => {
    const ix = (n) => j.nodes.findIndex((x) => x.name === n);
    const hb = {};
    const V = {
      hips: 'Hips',
      spine: 'Abdomen',
      chest: 'Torso',
      upperChest: 'Chest',
      neck: 'Neck',
      head: 'Head',
    };
    for (const [s, q] of [
      ['Left', 'L'],
      ['Right', 'R'],
    ])
      Object.assign(V, {
        [s.toLowerCase() + 'Shoulder']: 'Shoulder.' + q,
        [s.toLowerCase() + 'UpperArm']: 'UpperArm.' + q,
        [s.toLowerCase() + 'LowerArm']: 'LowerArm.' + q,
        [s.toLowerCase() + 'Hand']: 'Wrist.' + q,
        [s.toLowerCase() + 'UpperLeg']: 'UpperLeg.' + q,
        [s.toLowerCase() + 'LowerLeg']: 'LowerLeg.' + q,
        [s.toLowerCase() + 'Foot']: 'Foot.' + q,
      });
    for (const k in V) hb[k] = { node: ix(V[k]) };
    // 名稱改成對不上的，確定是照 VRM 的設定
    for (const n of j.nodes)
      if (n.name && /Leg|Arm|Wrist|Foot/.test(n.name)) n.name = 'b_' + n.name.length + '_' + n.name;
    j.extensions = {
      ...(j.extensions || {}),
      VRMC_vrm: { specVersion: '1.0', humanoid: { humanBones: hb } },
    };
    j.extensionsUsed = [...(j.extensionsUsed || []), 'VRMC_vrm'];
  });
  const noHead = glbEdit(src, (j) => {
    for (const n of j.nodes) if (n.name === 'Head') n.name = 'Kopf';
  });
  check(
    (await api('POST', 'project', { id: 'hgame', name: '人形', rig: 'human' })).j.rig.kind === 'human',
    '建立人形的專案',
  );
  const bad = await putRig('hgame', Buffer.from('hello world, not a glb'), 'x.glb');
  check(bad.status === 400, '上傳不是 GLB 的檔案時拒絕');
  const up = await putRig('hgame', mixamo, 'mixamo.glb');
  check(up.status === 200 && up.j.rig.glb === 'rig.glb', '上傳角色模型（Mixamo 命名）');
  check((await putRig('othergame', mixamo, 'x.glb')).status === 200, '別的人形專案也可以上傳');
  await api('POST', 'project', { id: 'vgame', name: 'VRM', rig: 'human' });
  await putRig('vgame', vrm, 'avatar.vrm');
  await api('POST', 'project', { id: 'kgame', name: '缺頭', rig: 'human' });
  await putRig('kgame', noHead, 'nohead.glb');

  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await page.goto(SRV.url + 'motion/');
  await page.waitForFunction(() => window.__motion && window.__motion.soma, null, { timeout: 30000 });
  await page.evaluate(() => {
    // 側欄的「進階」全部展開（記在瀏覽器，重新整理也保留）
    window.__motion.st.adv = { key: 1, gen: 1, fix: 1, out: 1 };
    window.localStorage.setItem('mech_cordon_motion_adv', JSON.stringify(window.__motion.st.adv));
  });
  const sel = async (p) => {
    await page.selectOption('#projSel', p);
    await page.waitForFunction((p) => window.__motion.st.proj === p && !window.__motion.st.switching, p, {
      timeout: 30000,
    });
    await page.waitForTimeout(300);
  };
  // 名稱的自動對應（UE、Unity、Rigify、Quaternius）
  const names = await page.evaluate(() => {
    const { detectByName } = window.__motion.mods;
    const mk = (spec) => {
      // spec：[名稱, 父的索引]
      const os = spec.map(([n]) => Object.assign(new THREE.Bone(), { name: n }));
      spec.forEach(([, p], i) => p >= 0 && os[p].add(os[i]));
      return os;
    };
    const ue = mk([
      ['pelvis', -1],
      ['spine_01', 0],
      ['spine_02', 1],
      ['spine_03', 2],
      ['neck_01', 3],
      ['head', 4],
      ['clavicle_l', 3],
      ['upperarm_l', 6],
      ['lowerarm_l', 7],
      ['hand_l', 8],
      ['clavicle_r', 3],
      ['upperarm_r', 10],
      ['lowerarm_r', 11],
      ['hand_r', 12],
      ['thigh_l', 0],
      ['calf_l', 14],
      ['foot_l', 15],
      ['ball_l', 16],
      ['thigh_r', 0],
      ['calf_r', 18],
      ['foot_r', 19],
      ['ball_r', 20],
      ['calf_twist_01_l', 15],
    ]);
    const rig = mk([
      ['DEF-spine', -1],
      ['DEF-spine001', 0],
      ['DEF-spine002', 1],
      ['DEF-spine004', 2],
      ['DEF-spine006', 3],
      ['DEF-upper_armL', 2],
      ['DEF-forearmL', 5],
      ['DEF-handL', 6],
      ['DEF-thighL', 0],
      ['DEF-shinL', 8],
      ['DEF-footL', 9],
    ]);
    const uni = mk([
      ['Hips', -1],
      ['Spine', 0],
      ['Chest', 1],
      ['Neck', 2],
      ['Head', 3],
      ['Left_Upper_Leg', 0],
      ['Left_Lower_Leg', 5],
      ['LeftFoot', 6],
      ['RightUpperArm', 2],
      ['RightLowerArm', 8],
      ['RightHand', 9],
    ]);
    return { ue: detectByName(ue), rig: detectByName(rig), uni: detectByName(uni) };
  });
  check(
    names.ue.hips === 'pelvis' &&
      names.ue.spine === 'spine_01' &&
      names.ue.chest === 'spine_02' &&
      names.ue.upperChest === 'spine_03' &&
      names.ue.lLowerLeg === 'calf_l' &&
      names.ue.rToes === 'ball_r' &&
      names.ue.lShoulder === 'clavicle_l' &&
      names.ue.neck === 'neck_01',
    'UE 的命名自動對應（pelvis、spine_01～03、calf_l、ball_r；twist 骨不算）',
  );
  check(
    names.rig.lUpperArm === 'DEF-upper_armL' &&
      names.rig.lLowerLeg === 'DEF-shinL' &&
      names.rig.lHand === 'DEF-handL',
    'Rigify 的命名（three.js 拿掉點之後的 DEF-upper_armL）',
  );
  check(
    names.uni.lUpperLeg === 'Left_Upper_Leg' &&
      names.uni.rLowerArm === 'RightLowerArm' &&
      names.uni.chest === 'Chest',
    'Unity Humanoid 的命名',
  );
  // Mixamo 的專案
  await sel('hgame');
  const info = await page.evaluate(() => ({
    kind: window.__motion.sk && window.__motion.sk.kind,
    i: window.__motion.st.rigInfo,
    setup: window.__motion.st.rigSetup,
  }));
  check(
    info.kind === 'human' &&
      info.i.src === 'Mixamo' &&
      !info.setup &&
      info.i.map.lUpperLeg === 'mixamorigLeftUpLeg',
    `Mixamo 的骨頭自動對應（${info.i && info.i.src}；${info.i && Object.keys(info.i.map).length} 個槽位）`,
  );
  // 量測 → SOMA → 擬合 的一致性：幾個姿勢套上去、解成人體、再擬合回來，四肢方向的誤差
  const cons = await page.evaluate(() => {
    const W = window.__motion,
      rig = W.rig,
      soma = W.soma,
      sk = W.sk;
    const poses = [
      {},
      {
        drop: [0.55],
        spine: [-14, 0, 0],
        thighR: [55, 0, 0],
        kneeR: [-100, 0, 0],
        thighL: [55, 0, 0],
        kneeL: [-100, 0, 0],
      },
      { upR: [0, 0, -70], upL: [40, 0, 70], foreL: [-60, 0, 0], head: [10, 20, 0], hips: [0, 25, 0] },
      { thighR: [80, 0, 0], kneeR: [-80, 0, 0], thighL: [-10, 0, 0], kneeL: [-110, 0, 0], spine: [-8, 0, 5] },
    ];
    const frames = poses.map((p) => {
      rig.apply(sk.toRad(p));
      return soma.world(soma.solve(rig.measure()));
    });
    const fit = rig.fit(frames, soma.refPos(), { names: soma.names, hz: 30, ts: 1 });
    // 擬合的結果套回去，和原本的姿勢比較骨頭方向
    const wp = (o) => o.getWorldPosition(new THREE.Vector3());
    const PAIRS = [
      ['rUpperArm', 'rLowerArm'],
      ['rLowerArm', 'rHand'],
      ['lUpperArm', 'lLowerArm'],
      ['lLowerArm', 'lHand'],
      ['rUpperLeg', 'rLowerLeg'],
      ['rLowerLeg', 'rFoot'],
      ['lUpperLeg', 'lLowerLeg'],
      ['lLowerLeg', 'lFoot'],
    ];
    const dirs = () => PAIRS.map(([a, b]) => wp(rig.B[b]).sub(wp(rig.B[a])).normalize());
    let worst = 0;
    poses.forEach((p, i) => {
      rig.apply(sk.toRad(p));
      const a = dirs();
      rig.apply(sk.toRad(fit.clip.keys[i].p));
      const b = dirs();
      a.forEach((v, n) => (worst = Math.max(worst, (Math.acos(Math.min(1, v.dot(b[n]))) * 180) / Math.PI)));
    });
    rig.zero();
    return { err: fit.err, worst, keys: fit.clip.keys.length, drop: fit.clip.keys[1].p.drop[0] };
  });
  check(
    cons.keys === 4 && cons.worst < 12 && cons.err < 0.03,
    `量測 → 人體 → 擬合回來（四肢最差 ${cons.worst.toFixed(1)}°、誤差 ${cons.err}、蹲低的 drop ${cons.drop}）`,
  );
  // 新的動作（空白）→ 中間加一格蹲低 → 生成
  await page.click('#btnNew');
  await page.click('.card[data-k="copy"]');
  await page.fill('#nmId', 'squat');
  check(
    (await page.$$eval('#nmSrc option', (o) => o.length)) === 1,
    '人形的專案沒有遊戲的片段來源（只有空白）',
  );
  await page.click('#modal [data-ok]');
  await page.waitForFunction(() => window.__motion.st.cur && window.__motion.st.cur.motion.id === 'squat');
  await page.evaluate(() => {
    const m = window.__motion.st.cur.motion;
    m.keys.splice(1, 0, {
      t: 0.5,
      e: 'io',
      p: {
        drop: [0.55],
        spine: [-14, 0, 0],
        thighR: [55, 0, 0],
        kneeR: [-100, 0, 0],
        footR: [45, 0, 0],
        thighL: [55, 0, 0],
        kneeL: [-100, 0, 0],
        footL: [45, 0, 0],
      },
    });
  });
  await page.click('#btnGen');
  await page.waitForFunction(() => window.__motion.st.cur.result && !window.__motion.st.busy, null, {
    timeout: 120000,
  });
  const g = await page.evaluate(() => {
    const r = window.__motion.st.cur.result;
    return { n: r.frames.length, err: r.err, ks: Object.keys(r.clip.keys[0].p).sort().join(',') };
  });
  check(
    g.n > 10 && g.ks.includes('thighR') && g.ks.includes('hips'),
    `人形：生成並擬合（${g.n} 格、誤差 ${g.err}）`,
  );
  await page.click('#modeSeg button[data-m="gen"]');
  await page.evaluate(() => (window.__motion.st.ph = 0.5));
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(SHOTS, 'human.png') });
  // 擺姿勢：IK 與旋轉環（代理物件）
  await page.click('#btnPose');
  const pose = await page.evaluate(() => {
    const W = window.__motion,
      pe = W.pe;
    W.st.sel = 1;
    pe.tick();
    const h = pe.handles.handR;
    const before = h.position.clone();
    h.position.y += 2.5;
    h.position.z += 1.5;
    pe.solveIk('handR');
    const e = pe.eff('handR').getWorldPosition(new THREE.Vector3());
    const r1 = { d0: before.distanceTo(h.position), d: e.distanceTo(h.position) };
    // 旋轉環：上身的代理物件轉 −0.4（往前彎）
    pe.select('spine');
    const o = pe.obj.spine;
    o.rotation.set(-0.4, 0, 0);
    pe.fromGizmo();
    const sp = W.st.cur.motion.keys[1].p.spine;
    // 頭的世界位置應該往前（身體的前方）
    const head = W.rig.B.head.getWorldPosition(new THREE.Vector3());
    const hip = W.rig.B.hips.getWorldPosition(new THREE.Vector3());
    const fwd = head.sub(hip).dot(W.rig.ax.mF);
    return { ...r1, sp, fwd, up: W.st.cur.motion.keys[1].p.upR };
  });
  check(pose.d < pose.d0 * 0.35 && pose.up, `人形的 IK：拖右手（剩 ${pose.d.toFixed(2)}）`);
  check(
    pose.sp && Math.abs(pose.sp[0] + 22.9) < 0.6 && pose.fwd > 0.3,
    `人形的旋轉環：上身前彎（${pose.sp}，頭往前 ${pose.fwd.toFixed(2)}）`,
  );
  await page.screenshot({ path: path.join(SHOTS, 'human-posing.png') });
  await page.click('#btnPose');
  // 鏡像
  const mir = await page.evaluate(() => {
    const W = window.__motion;
    const k = W.st.cur.motion.keys[1];
    k.p = { upR: [10, 20, -30] };
    document.querySelector('#btnMirror').click();
    return k.p;
  });
  check(
    mir.upL && mir.upL.join() === '10,-20,30' && !mir.upR,
    '人形的左右鏡像（上臂 10,20,-30 → 左 10,-20,30）',
  );
  // 重新生成後輸出：GLB（讀回來播放比對）、BVH、JSON
  await page.evaluate(() => {
    const k = window.__motion.st.cur.motion.keys[1];
    k.p = {
      drop: [0.55],
      spine: [-14, 0, 0],
      thighR: [55, 0, 0],
      kneeR: [-100, 0, 0],
      thighL: [55, 0, 0],
      kneeL: [-100, 0, 0],
    };
  });
  await page.click('#btnGen');
  await page.waitForFunction(() => !window.__motion.st.busy && !window.__motion.st.stale, null, {
    timeout: 120000,
  });
  const ex = await page.evaluate(async () => {
    const W = window.__motion,
      { exportGlb, exportBvh, exportJson } = W.mods;
    const clip = W.finalOf(W.st.cur.result).clip;
    const glb = await exportGlb(W.rig, W.sk, clip, 30);
    const bvh = await exportBvh(W.rig, W.sk, clip, 30);
    const js = JSON.parse(await exportJson(W.rig, W.sk, clip, 30));
    // 帶位移：假的根節點路線往前 2 m（人體尺度）
    const fake = clip.keys.map((k) => [k.t * 2, 0, 0]);
    const jm = JSON.parse(
      await exportJson(W.rig, W.sk, clip, 30, { move: true, root: fake, keys: clip.keys, k: 1 }),
    );
    const hp = (J, i) => J.hipsPosition.slice(i * 3, i * 3 + 3);
    // GLB 讀回來播到最後：骨盆的世界位置比原地版多走的距離（原本的單位）÷（2 ÷ 顯示的倍率）
    const gm = await exportGlb(W.rig, W.sk, clip, 30, { move: true, root: fake, keys: clip.keys, k: 1 });
    const endHip = async (buf) => {
      const G = await new Promise((res, rej) => new THREE.GLTFLoader().parse(buf.slice(0), '', res, rej));
      const mx = new THREE.AnimationMixer(G.scene);
      mx.clipAction(G.animations[0]).play();
      mx.setTime(G.animations[0].duration - 1e-4);
      G.scene.updateMatrixWorld(true);
      return G.scene.getObjectByName(W.rig.B.hips.name).getWorldPosition(new THREE.Vector3());
    };
    const mvd = (await endHip(gm)).distanceTo(await endHip(glb)) / (2 / W.rig.showK);
    const g = await new Promise((res, rej) => new THREE.GLTFLoader().parse(glb.slice(0), '', res, rej));
    const an = g.animations[0];
    // 讀回來的模型播到一半，和工坊的骨架比：右膝相對骨盆的位置（原本的單位）
    const mixer = new THREE.AnimationMixer(g.scene);
    mixer.clipAction(an).play();
    mixer.setTime(an.duration * 0.5);
    g.scene.updateMatrixWorld(true);
    const wp = (o) => o.getWorldPosition(new THREE.Vector3());
    const nm = (s) => W.rig.B[s].name;
    const a = wp(g.scene.getObjectByName(nm('rLowerLeg'))).sub(wp(g.scene.getObjectByName(nm('hips'))));
    W.rig.apply(W.sk.pose(clip, 0.5));
    const b = wp(W.rig.B.rLowerLeg).sub(wp(W.rig.B.hips)).divideScalar(W.rig.showK);
    const hipDrop = wp(W.rig.B.hips).y;
    W.rig.zero();
    const hip0 = wp(W.rig.B.hips).y;
    return {
      magic: new DataView(glb).getUint32(0, true),
      tracks: an.tracks.length,
      dur: an.duration,
      T: clip.T,
      diff: a.distanceTo(b),
      len: b.length(),
      down: hip0 - hipDrop,
      bvh: bvh.slice(0, 9),
      bvhFrames: +(/Frames: (\d+)/.exec(bvh) || [])[1],
      jsFrames: js.frames,
      jsBones: js.bones.length,
      jsRot: js.rotations[0].length,
      mvd,
      mv0: Math.hypot(...hp(jm, 0).map((x, n) => x - hp(js, 0)[n])),
    };
  });
  check(
    ex.magic === 0x46546c67 && ex.tracks > 20 && Math.abs(ex.dur - ex.T) < 0.05,
    `輸出 GLB（${ex.tracks} 條軌跡、${ex.dur.toFixed(2)} 秒）`,
  );
  check(
    ex.diff < ex.len * 0.03 && ex.down > 0.5,
    `GLB 讀回來播到一半和工坊的姿勢一樣（差 ${ex.diff.toFixed(4)}／${ex.len.toFixed(3)}，骨盆壓低 ${ex.down.toFixed(2)}）`,
  );
  check(ex.bvh === 'HIERARCHY' && ex.bvhFrames === ex.jsFrames, `輸出 BVH（${ex.bvhFrames} 格）`);
  check(ex.jsBones > 20 && ex.jsRot === ex.jsFrames * 4, `輸出動畫 JSON（${ex.jsBones} 根骨頭）`);
  check(
    Math.abs(ex.mvd - 1) < 0.05 && ex.mv0 < 1e-4,
    `帶位移的輸出：GLB 的骨盆照路線走（${(ex.mvd * 100).toFixed(1)}%）、第一格不變`,
  );
  await page.evaluate(() => window.__motion.save(true));
  // VRM：照擴充對應
  await sel('vgame');
  const v = await page.evaluate(() => ({ src: window.__motion.st.rigInfo.src, ok: !!window.__motion.sk }));
  check(v.ok && v.src === 'VRM 1.0', `VRM 的 humanBones 對應（${v.src}）`);
  // 缺頭：設定頁、手動選、套用
  await sel('kgame');
  const k0 = await page.evaluate(() => ({
    setup: window.__motion.st.rigSetup,
    sk: !!window.__motion.sk,
    miss: window.__motion.st.rigInfo.missing,
  }));
  check(k0.setup && !k0.sk && k0.miss.join() === 'head', `缺骨頭時開設定頁（缺 ${k0.miss}）`);
  await page.selectOption('select[data-slot="head"]', 'Kopf');
  await page.screenshot({ path: path.join(SHOTS, 'human-rig.png') });
  await page.click('#rigSave');
  await page.waitForFunction(() => window.__motion.sk && !window.__motion.st.rigSetup, null, {
    timeout: 30000,
  });
  const meta = JSON.parse(fs.readFileSync(path.join(WORK, 'motion', 'kgame', 'project.json'), 'utf8'));
  check(meta.rig.map.head === 'Kopf', '手動對應存進專案（重新整理之後照樣）');
  // 回到機甲的專案
  await sel('mech_cordon');
  check(await page.evaluate(() => window.__motion.sk.kind === 'mech'), '切回 MECH CORDON 專案是機甲骨架');
  check(!errs.length, '人形：沒有頁面錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''));
  await page.close();
}

// 第 4 期：根節點路線、循環、腳底鎖定、轉場、動作串、分段輸出
async function testFlow(browser) {
  console.log('連續動作（第 4 期）');
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  await page.goto(SRV.url + 'motion/#mech_cordon');
  await page.waitForFunction(
    () => window.__motion && window.__motion.sk && window.__motion.sk.kind === 'mech',
    null,
    {
      timeout: 30000,
    },
  );
  const GT = REAL ? 240000 : 30000;
  const mk = async (id, name, src, extra) => {
    await page.click('#btnNew');
    await page.click('.card[data-k="copy"]');
    await page.fill('#nmId', id);
    await page.fill('#nmName', name);
    await page.selectOption('#nmSrc', src);
    if (extra) await extra();
    await page.click('#modal [data-ok]');
    await page.waitForFunction((x) => window.__motion.st.cur && window.__motion.st.cur.motion.id === x, id, {
      timeout: 30000,
    });
  };
  const gen = async () => {
    await page.click('#btnGen');
    await page.waitForFunction(
      () => window.__motion.st.cur.result && !window.__motion.st.busy && !window.__motion.st.stale,
      null,
      {
        timeout: GT,
      },
    );
  };
  // 走一步的循環：空白動作，中間一個關鍵影格抬右腿，循環＋往前 1.2 m 的步幅
  await mk('walkLoop', '走路循環（測試）', '');
  await page.evaluate(() => {
    const M = window.__motion,
      m = M.st.cur.motion;
    m.T = 1.2;
    m.keys = [
      {
        t: 0,
        e: 'io',
        p: { thighR: [25, 0, 0], kneeR: [-10, 0, 0], thighL: [-20, 0, 0], kneeL: [-15, 0, 0] },
      },
      {
        t: 0.5,
        e: 'io',
        p: { thighR: [-20, 0, 0], kneeR: [-15, 0, 0], thighL: [25, 0, 0], kneeL: [-10, 0, 0] },
        root: [0.6, 0, 0],
      },
      { t: 1, e: 'io', p: {} },
    ];
    M.st.dirty = true;
  });
  await page.evaluate(() => window.__motion.save(false).then(() => window.__motion.open('walkLoop')));
  await page.waitForFunction(() => window.__motion.st.cur && window.__motion.st.cur.motion.id === 'walkLoop');
  await page.click('#gLoop');
  await page.waitForFunction(() => (window.__motion.st.cur.motion.gen || {}).loop);
  await page.fill('.gSd[data-n="0"]', '1.2');
  await page.dispatchEvent('.gSd[data-n="0"]', 'change');
  const kp = await page.evaluate(() => {
    const M = window.__motion,
      m = M.st.cur.motion;
    const P = M.keyPoses(m);
    const s = M.soma;
    return {
      same: JSON.stringify(m.keys[2].p) === JSON.stringify(m.keys[0].p),
      p0: P[0][0].slice(0, 3),
      p1: P[1][0].slice(0, 3),
      p2: P[2][0].slice(0, 3),
      h: [s.heading(P[0]), s.heading(P[2])],
    };
  });
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  check(kp.same, '循環：最後一個關鍵影格換成第一個姿勢');
  check(
    Math.abs(dist(kp.p0, kp.p1) - 0.6) < 0.02 && Math.abs(dist(kp.p0, kp.p2) - 1.2) < 0.02,
    `根節點路線：目標姿勢往前 ${dist(kp.p0, kp.p1).toFixed(2)}／${dist(kp.p0, kp.p2).toFixed(2)} m`,
  );
  check(Math.abs(kp.h[0] - kp.h[1]) < 1e-3, '步幅沒有轉向時朝向不變');
  await gen();
  const g1 = await page.evaluate(() => {
    const M = window.__motion,
      r = M.st.cur.result;
    const f = M.finalOf(r);
    const ks = f.clip.keys;
    return {
      loop: r.loop && f.clip.loop,
      seam: JSON.stringify(ks[0].p) === JSON.stringify(ks[ks.length - 1].p),
      root: r.root.length === r.frames.length,
      fwd: r.root[r.root.length - 1][0],
      side: r.root[r.root.length - 1][1],
      path: (f.clip.rootPath || []).length,
    };
  });
  check(g1.loop && g1.seam, '循環的結果：頭尾同一個姿勢、片段標成循環');
  check(
    g1.root && Math.abs(g1.fwd - 1.2) < 0.15 && Math.abs(g1.side) < 0.15,
    `生成的根節點軌跡：最後往前 ${g1.fwd.toFixed(2)} m、往右 ${g1.side.toFixed(2)} m`,
  );
  check(
    g1.path === (await page.evaluate(() => window.__motion.st.cur.result.frames.length)),
    '片段帶根節點的路線',
  );
  // 位移的預覽
  await page.evaluate(() => (window.__motion.st.ph = 0.9));
  await page.check('#vRoot');
  await wait(300);
  const moved = await page.evaluate(() => window.__motion.rig.root.position.length());
  check(moved > 1, `預覽顯示位移：角色移動 ${moved.toFixed(2)}`);
  await page.screenshot({ path: path.join(SHOTS, 'flow-loop.png') });
  await page.uncheck('#vRoot');
  // 腳底鎖定：著地的期間腳不滑（假推論與 WSL 都有著地預測）
  // 假推論的著地全是 1：換成走路的樣子（前半段右腳著地、後半段左腳）
  if (!REAL)
    await page.evaluate(() => {
      const r = window.__motion.st.cur.result,
        n = r.frames.length;
      r.contacts = r.frames.map((_, i) => (i < n / 2 ? [0, 0, 1, 1] : [1, 1, 0, 0]));
    });
  await page.check('#gFoot');
  await wait(200);
  const fl = await page.evaluate(() => {
    const M = window.__motion,
      f = M.finalOf(M.st.cur.result);
    return f.slide;
  });
  check(
    // 假推論的著地是人為的（前半右腳、後半左腳），解腿加重高度之後（docs 10.6 的 H_W）只要求變少；WSL 的實測照舊要少 3 成
    fl && (REAL ? fl[1] <= fl[0] * 0.7 + 0.05 : fl[1] < fl[0]),
    `腳底鎖定：著地的腳滑動 ${fl && fl[0].toFixed(2)} → ${fl && fl[1].toFixed(2)}`,
  );
  check(/著地的腳滑動/.test(await page.textContent('#overStat')), '修整的統計顯示滑動距離');
  // 品質指標：每格的等級、色帶；故意在一格加抖動，那一格要標出來
  const qa = await page.evaluate(() => {
    const M = window.__motion,
      r = M.st.cur.result,
      f = M.finalOf(r);
    const q = f.q;
    const cv = document.querySelector('#qStrip');
    const clip = JSON.parse(JSON.stringify(f.clip));
    const mid = Math.floor(clip.keys.length / 2);
    clip.keys[mid].p.thighR = clip.keys[mid].p.thighR.map((v, i) => (i ? v : v + 30));
    const q2 = M.quality.quality(M.rig, M.sk, clip, clip, r);
    return {
      ok: !!q && q.n === f.clip.keys.length && q.score >= 0 && q.score <= 100,
      score:
        q &&
        q.score +
          ' ' +
          Object.entries(q.sum)
            .map(([k, v]) => k + ':' + v.max.toFixed(3) + '/' + v.bad)
            .join(' '),
      errs: (r.errs || []).length === r.frames.length,
      strip: cv && cv.width > 0,
      jit: q2.per[mid].jit,
      lv: q2.lv[mid],
      txt: document.querySelector('#overStat').textContent,
    };
  });
  check(qa.ok && qa.errs && qa.strip, `品質指標：每格的等級與色帶（分數 ${qa.score}）`);
  check(qa.jit >= 0.05 && qa.lv === 2, `故意加的抖動被標成嚴重（${(qa.jit * 100).toFixed(1)}% 身高）`);
  check(/品質/.test(qa.txt) && /抖動/.test(qa.txt), '修整的統計列出各項品質');
  await page.click('#btnSave');
  // 轉場：walkLoop 的結尾 → vaultTest 的開頭
  await mk('walkToVault', '走 → 翻越（測試）', '@trans', async () => {
    await page.selectOption('#nmA', 'walkLoop');
    await page.selectOption('#nmB', 'vaultTest');
  });
  const tr = await page.evaluate(() => window.__motion.st.cur.motion);
  check(tr.trans && tr.trans.a === 'walkLoop' && tr.keys.length === 2, '建立轉場（A 的結尾 → B 的開頭）');
  await gen();
  const tg = await page.evaluate(() => {
    const M = window.__motion,
      r = M.st.cur.result;
    return { n: r.frames.length, f0: r.frames[0][0].slice(0, 3) };
  });
  const aEnd = await page.evaluate(async () => {
    const r = await window.__motion.api(`/api/motion/motion?p=mech_cordon&id=walkLoop`);
    const R = r.result.versions[r.result.pick || 0];
    return R.frames[R.frames.length - 1][0].slice(0, 3);
  });
  check(tg.n > 4 && dist(tg.f0, aEnd) < 0.01, `轉場從 A 的最後一格接下去（${tg.n} 格）`);
  // 動作串：walkLoop → vaultTest
  await mk('chainTest', '動作串（測試）', '@chain', async () => {
    await page.fill('#nmChain', 'walkLoop, vaultTest');
    await page.fill('#nmGap', '0.4');
  });
  const ch = await page.evaluate(() => window.__motion.st.cur.motion);
  check(
    ch.chain && ch.chain.length === 2 && ch.chain[1].t0 > ch.chain[0].t1 && ch.T > 1.6 + 0.3,
    `動作串：${ch.chain && ch.chain.length} 段、${ch.keys.length} 個關鍵影格、${ch.T} 秒`,
  );
  await gen();
  const sp = await page.evaluate(() => {
    const M = window.__motion,
      c = M.st.cur;
    const parts = M.splitClip(M.finalOf(c.result).clip, c.motion.chain);
    return parts.map((x) => ({
      n: x.clip.keys.length,
      t0: x.clip.keys[0].t,
      t1: x.clip.keys[x.clip.keys.length - 1].t,
      T: x.clip.T,
    }));
  });
  check(
    sp.length === 2 && sp.every((x) => x.n >= 2 && x.t0 === 0 && x.t1 === 1 && x.T > 0.3),
    `分段：${sp.map((x) => `${x.n} 格 ${x.T.toFixed(2)} 秒`).join('／')}`,
  );
  // 分段輸出到遊戲的片段
  await page.evaluate(() => {
    const g = window.__motion.st.cur.motion.gen;
    g.outKey = 'mbChainTest';
  });
  await page.waitForSelector('#btnOutSplit', { timeout: 5000 }).catch(() => {});
  if (await page.$('#btnOutSplit')) {
    await page.click('#btnOutSplit');
    await wait(1500);
  }
  const game = fs.readFileSync(SRV.GAME, 'utf8');
  if (!/mbChainTest_2/.test(game)) console.log('    toast：' + (await page.textContent('#toast')));
  const MBc = new Function('return ' + game.match(/export const MB_CLIPS = (\{[\s\S]*\});/)[1])();
  check(
    MBc.mbChainTest_1 &&
      MBc.mbChainTest_2 &&
      MBc.mbChainTest_1.next === 'mbChainTest_2' &&
      !MBc.mbChainTest_2.next,
    '分段輸出：每段一個遊戲片段，第一段的 next 指到第二段',
  );
  check(/rootPath/.test(game), '遊戲片段帶根節點的路線');
  await page.screenshot({ path: path.join(SHOTS, 'flow-chain.png') });
  check(!errs.length, '連續動作：沒有頁面錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''));
  await page.close();
}

// 第 5 期：從照片取姿勢（MediaPipe Pose）。照片＝人形模型（src/assets/people/biz.glb，CC0）擺好姿勢算繪出來的，
// 所以知道正確答案：抓到的骨頭方向和模型自己量的比
// ── 第 11 節的 11a：起始畫面、步驟列、進階收起、白話的檢查、導覽、姿勢庫 ──
async function testGuide(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => check(false, '頁面錯誤：' + e.message));
  await page.goto(SRV.url + 'motion/#mech_cordon');
  await page.waitForFunction(() => window.__motion && window.__motion.sk, null, { timeout: 30000 });
  await page.evaluate(() => window.localStorage.removeItem('mech_cordon_motion_adv'));
  await page.reload();
  await page.waitForFunction(() => window.__motion && window.__motion.sk, null, { timeout: 30000 });
  // 起始畫面：五張卡片（兩張即將加入）
  await page.click('#btnNew').catch(() => {});
  await page.waitForSelector('.start .cards');
  const cards = await page.evaluate(() =>
    [...document.querySelectorAll('.card')].map((c) => c.dataset.k + (c.disabled ? '-' : '')),
  );
  check(
    cards.length === 5 && cards.includes('pose') && cards.includes('copy'),
    `起始畫面：五種開始的方式（${cards.join(',')}）`,
  );
  await page.screenshot({ path: path.join(SHOTS, 'guide-start.png') });
  // 導覽：「？」打開、下一步、略過
  await page.click('#btnHelp');
  await page.waitForSelector('.tourBub');
  const t1 = await page.textContent('.tourBub .tt');
  await page.click('.tourBub [data-a="next"]');
  const t2 = await page.textContent('.tourBub .tt');
  await page.screenshot({ path: path.join(SHOTS, 'guide-tour.png') });
  await page.click('.tourBub [data-a="skip"]');
  check(t1 !== t2 && !(await page.$('.tourBub')), `導覽：一步一步、可以略過（${t1} → ${t2}）`);
  // 擺姿勢開始：名稱、開始／中間／結束的姿勢 → 建立（代號自動）
  await page.fill('#sName', '引導測試');
  await page.click('.card[data-k="pose"]');
  await page.selectOption('#sP0', '持槍待機');
  await page.selectOption('#sP1', '單膝跪地');
  await page.selectOption('#sP2', '站立');
  await page.click('#sGo');
  await page.waitForFunction(
    () => window.__motion.st.cur && window.__motion.st.cur.motion.name === '引導測試',
  );
  await page.waitForSelector('#steps .on');
  const mk = await page.evaluate(() => {
    const m = window.__motion.st.cur.motion;
    return { id: m.id, n: m.keys.length, mid: m.keys[1].p.drop, foot: !!m.gen.footLock };
  });
  check(
    /^m[0-9a-z]+$/.test(mk.id) && mk.n === 3 && mk.mid && mk.mid[0] > 0.9 && mk.foot,
    `擺姿勢開始：自動代號 ${mk.id}、三個關鍵姿勢、中間＝單膝跪地、預設鎖腳底`,
  );
  // 步驟列：還沒生成時在「生成」，進階收起來
  const s0 = await page.evaluate(() => ({
    on: document.querySelector('#steps .on').textContent,
    tip: document.querySelector('#steps .tip').textContent,
    adv: [...document.querySelectorAll('#side details.adv')].filter((d) => !d.open).length,
    tok: !!document.querySelector('#gTok') && !document.querySelector('#gTok').checkVisibility(),
  }));
  check(
    /生成/.test(s0.on) && s0.adv >= 4 && s0.tok,
    `步驟列：現在該「${s0.on.trim()}」、進階的 ${s0.adv} 組收起來（token 看不到：${s0.tok}）`,
  );
  await page.click('#btnGen');
  await page.waitForFunction(() => window.__motion.st.cur.result && !window.__motion.st.busy, null, {
    timeout: REAL ? 240000 : 30000,
  });
  const s1 = await page.evaluate(() => ({
    on: document.querySelector('#steps .on').textContent,
    done: document.querySelectorAll('#steps .done').length,
    adv: document.querySelector('#advice').textContent,
  }));
  check(
    s1.done >= 2 && /品質 \d+ 分/.test(s1.adv),
    `生成之後：步驟完成 ${s1.done} 個、現在「${s1.on.trim()}」、檢查：${s1.adv.slice(0, 40)}…`,
  );
  await page.click('#steps button[data-s="2"]');
  await page.screenshot({ path: path.join(SHOTS, 'guide-edit.png') });
  // 白話的建議：腳底沒鎖時提示勾「腳底」
  const adv = await page.evaluate(() => {
    const { qualityAdvice } = window.__motion.qa;
    const q = {
      score: 70,
      n: 10,
      sum: {
        err: { max: 0, bad: 0 },
        slide: { max: 0.07, bad: 4 },
        pen: { max: 0, bad: 0 },
        over: { max: 0, bad: 0 },
        jit: { max: 0.03, bad: 2 },
      },
    };
    return [qualityAdvice(q, {}), qualityAdvice(q, { footLock: true })].map((a) =>
      a.map((x) => x.lv + x.t).join('|'),
    );
  });
  check(
    /勾下面的「腳底」/.test(adv[0]) && /多加一個關鍵影格/.test(adv[1]) && /三個版本/.test(adv[0]),
    '檢查：白話的建議依設定改變（腳滑、抖動）',
  );
  // 姿勢庫：分類、約 30 個；套用
  const lib = await page.evaluate(() => ({
    g: document.querySelectorAll('#plSel optgroup').length,
    n: document.querySelectorAll('#plSel option').length,
  }));
  check(lib.g >= 7 && lib.n >= 30, `姿勢庫：${lib.g} 類、${lib.n} 個`);
  // 姿勢庫的總表（POSE_SHEET=1）：每個姿勢套到第 1 個關鍵影格、拍檢視區，拼成一張
  if (process.env.POSE_SHEET) {
    await page.evaluate(() => (window.__motion.st.mode = 'keys'));
    await page.dispatchEvent('#tl .key[data-i="0"]', 'pointerdown');
    await page.evaluate(() => {
      window.__motion.st.mode = 'keys';
      window.__motion.st.ph = 0;
    });
    const names = await page.evaluate(() =>
      [...document.querySelectorAll('#plSel optgroup:not([label="我的姿勢"]) option')].map((o) => o.value),
    );
    const imgs = [];
    for (const n of names) {
      await page.selectOption('#plSel', n);
      await page.click('#plUse');
      await wait(250);
      const b = await page.locator('#vp canvas').screenshot();
      imgs.push([n, b.toString('base64')]);
    }
    const sp = await browser.newPage({ viewport: { width: 1600, height: 1200 } });
    await sp.setContent(
      '<body style="margin:0;background:#111;color:#eee;font:14px sans-serif;display:grid;grid-template-columns:repeat(6,1fr)">' +
        imgs
          .map(
            ([n, b]) =>
              `<div><img src="data:image/png;base64,${b}" style="width:100%"><div style="text-align:center">${n}</div></div>`,
          )
          .join('') +
        '</body>',
    );
    await sp.screenshot({ path: path.join(SHOTS, 'pose-sheet.png'), fullPage: true });
    await sp.close();
    check(imgs.length >= 30, `姿勢庫的總表：${imgs.length} 個`);
  }
  // 人形的專案：機甲格式的姿勢經過骨頭方向換算
  await page.selectOption('#projSel', 'hgame');
  await page.waitForFunction(
    () => window.__motion.sk && window.__motion.sk.kind === 'human' && !window.__motion.st.switching,
    null,
    { timeout: 30000 },
  );
  const hp = await page.evaluate(() => {
    const p = window.__motion.libPose('揮刀蓄力');
    return p ? Object.keys(p).length + ':' + JSON.stringify(p.upR || p.upperArmR || null) : null;
  });
  check(hp && +hp.split(':')[0] > 5, `人形：姿勢庫的姿勢換算成角色的格式（${hp && hp.slice(0, 60)}）`);
  await page.close();
}

// ── 第 11 節的 11b：匯入動畫檔（GLB：Quaternius 的 CC0 動作庫；FBX／BVH：scripts/fixtures/ 從它轉出來的）──
async function testImport(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => check(false, '頁面錯誤：' + e.message));
  await page.goto(SRV.url + 'motion/#mech_cordon');
  await page.waitForFunction(
    () => window.__motion && window.__motion.sk && window.__motion.sk.kind === 'mech',
    null,
    {
      timeout: 30000,
    },
  );
  const files = [
    [path.join(ROOT, 'src/assets/people/anims/ual.glb'), /walk/i],
    [path.join(ROOT, 'scripts/fixtures/anim-walk.fbx'), null],
    [path.join(ROOT, 'scripts/fixtures/anim-walk.bvh'), null],
  ].filter(([p]) => fs.existsSync(p));
  for (const [file, want] of files) {
    const ext = path.extname(file).slice(1).toUpperCase();
    await page.click('#btnNew');
    await page.click('.card[data-k="file"]');
    await page.setInputFiles('#anFile', file);
    await page.waitForFunction(
      () => /關鍵姿勢|失敗|找不到|沒有動畫/.test(document.querySelector('#anMsg').textContent),
      null,
      {
        timeout: 30000,
      },
    );
    if (want) {
      const v = await page.evaluate((re) => {
        const o = [...document.querySelectorAll('#anClip option')].find((x) =>
          new RegExp(re, 'i').test(x.textContent),
        );
        return o ? o.value : null;
      }, want.source);
      if (v) {
        await page.selectOption('#anClip', v);
        await page.waitForFunction(() => /關鍵姿勢/.test(document.querySelector('#anMsg').textContent));
      }
    }
    const msg = await page.textContent('#anMsg');
    check(/關鍵姿勢/.test(msg), `${ext}：讀檔與骨頭對應（${msg}）`);
    if (!/關鍵姿勢/.test(msg)) {
      await page.click('#modal [data-x]');
      continue;
    }
    await page.screenshot({ path: path.join(SHOTS, `import-${ext.toLowerCase()}-dialog.png`) });
    await page.click('#modal [data-ok]');
    await page.waitForFunction(
      () =>
        window.__motion.st.cur &&
        window.__motion.st.cur.result &&
        window.__motion.st.cur.result.imported &&
        document.querySelector('#steps .on'),
      null,
      {
        timeout: 60000,
      },
    );
    const r = await page.evaluate(() => {
      const M = window.__motion,
        c = M.st.cur,
        f = M.finalOf(c.result);
      const ks = c.motion.keys;
      // 整段的擬合：每一格的大腿角度不能全一樣（有動起來）
      const th = f.clip.keys.map((k) => (k.p.thighR || k.p.upperLegR || [0])[0]);
      const span = Math.max(...th) - Math.min(...th);
      const ct = c.result.contacts.flat().filter((x) => x).length / c.result.contacts.length;
      const root = c.result.root[c.result.root.length - 1];
      return {
        sh: String((document.querySelector('#steps') || {}).innerHTML).slice(0, 400),
        nk: ks.length,
        nf: c.result.frames.length,
        T: c.motion.T,
        q: f.q && f.q.score,
        span,
        ct,
        root,
        src: c.motion.src,
        label: c.result.label,
        steps: document.querySelectorAll('#steps .done').length,
      };
    });
    check(
      r.nk >= 3 && r.nf > 10 && r.span > 10 && r.label === '匯入的原始動作',
      `${ext}：${r.nf} 格（${r.T} 秒）、${r.nk} 個關鍵姿勢、大腿擺動 ${r.span.toFixed(0)}°、品質 ${r.q}、著地 ${(r.ct * 100).toFixed(0)}%、位移 ${r.root.map((x) => x.toFixed(2)).join(',')}`,
    );
    check(
      (r.ct > 0.3 || (r.src && r.src.inPlace && r.ct === 0)) &&
        r.steps >= 2 &&
        r.src &&
        r.src.kind === ext.replace('GLTF', 'GLB'),
      `${ext}：著地資料、步驟列、來源記錄（${r.src && r.src.skel}${r.src && r.src.inPlace ? '・原地的動作' : ''}）`,
    );
    await page.evaluate(() => (window.__motion.st.ph = 0.4));
    await wait(300);
    await page.screenshot({ path: path.join(SHOTS, `import-${ext.toLowerCase()}.png`) });
  }
  // 關鍵姿勢交給 AI 重新生成：版本變成兩個
  await page.click('#btnGen');
  await page.waitForFunction(
    () => !window.__motion.st.busy && window.__motion.st.cur.versions.length >= 2,
    null,
    {
      timeout: REAL ? 240000 : 30000,
    },
  );
  check(true, '匯入的關鍵姿勢可以再交給 AI 生成（兩個版本）');
  // 人形的專案也能匯入
  await page.selectOption('#projSel', 'hgame');
  await page.waitForFunction(
    () => window.__motion.sk && window.__motion.sk.kind === 'human' && !window.__motion.st.switching,
    null,
    {
      timeout: 30000,
    },
  );
  await page.click('#btnNew');
  await page.click('.card[data-k="file"]');
  await page.setInputFiles('#anFile', files[0][0]);
  await page.waitForFunction(
    () => /關鍵姿勢|失敗|找不到/.test(document.querySelector('#anMsg').textContent),
    null,
    { timeout: 30000 },
  );
  await page.click('#modal [data-ok]');
  await page.waitForFunction(
    () =>
      window.__motion.st.cur &&
      window.__motion.st.cur.result &&
      window.__motion.st.cur.result.imported &&
      document.querySelector('#steps .on'),
    null,
    {
      timeout: 60000,
    },
  );
  const hk = await page.evaluate(() => window.__motion.st.cur.motion.keys.length);
  check(hk >= 2, `人形的專案：匯入 ${hk} 個關鍵姿勢`);
  await page.close();
}

// 11c：打一句話描述（假推論＝假 Kimodo 的往前走；--real＝WSL 的 Kimodo）
async function testText(browser) {
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  page.on('pageerror', (e) => check(false, '頁面錯誤：' + e.message));
  await page.goto(SRV.url + 'motion/#mech_cordon');
  await page.waitForFunction(
    () => window.__motion && window.__motion.sk && window.__motion.sk.kind === 'mech',
    null,
    {
      timeout: 30000,
    },
  );
  const prompts = REAL
    ? [
        ['A person walks forward.', 4],
        ['A person crouches down, picks something up from the ground and stands up.', 4],
        ['一個人往前走', 4],
      ]
    : [['A person walks forward.', 2]];
  for (const [prompt, T] of prompts) {
    await page.click('#btnNew');
    await page.click('.card[data-k="text"]');
    const en = await page.evaluate(() => document.querySelectorAll('#modal [data-ex]').length);
    check(en >= 8, `文字描述：對話框與例句（${en} 句）`);
    await page.fill('#txPrompt', prompt);
    await page.fill('#txT', String(T));
    if (prompt === prompts[0][0]) await page.screenshot({ path: path.join(SHOTS, 'text-dialog.png') });
    const t0 = Date.now();
    await page.click('#modal [data-ok]');
    await page.waitForFunction(
      () =>
        (window.__motion.st.cur &&
          window.__motion.st.cur.result &&
          window.__motion.st.cur.result.label === '文字生成的原始動作' &&
          document.querySelector('#steps .on')) ||
        document.querySelector('#toast:not(.info)[style*="block"]'),
      null,
      { timeout: REAL ? 900000 : 60000 },
    );
    const r = await page.evaluate(() => {
      const M = window.__motion,
        c = M.st.cur;
      if (!c || !c.result || c.result.label !== '文字生成的原始動作')
        return { err: document.querySelector('#toast').textContent };
      const f = M.finalOf(c.result);
      const th = f.clip.keys.map((k) => (k.p.thighR || [0])[0]);
      const root = c.result.root[c.result.root.length - 1];
      const ct = c.result.contacts.flat().filter((x) => x).length / c.result.contacts.length;
      return {
        nk: c.motion.keys.length,
        nf: c.result.frames.length,
        q: f.q && f.q.score,
        span: Math.max(...th) - Math.min(...th),
        dist: Math.hypot(root[0], root[1]),
        ct,
        src: c.motion.src,
        name: c.motion.name,
      };
    });
    if (r.err) {
      check(false, `文字描述「${prompt}」：${r.err}`);
      continue;
    }
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    check(
      r.nk >= 2 && r.nf > 20 && r.src && r.src.kind === 'text' && r.src.prompt === prompt,
      `文字描述「${prompt}」：${sec} 秒、${r.nf} 格、${r.nk} 個關鍵姿勢、大腿擺動 ${r.span.toFixed(0)}°、位移 ${r.dist.toFixed(2)}、著地 ${(r.ct * 100).toFixed(0)}%、品質 ${r.q}`,
    );
    if (/walks/.test(prompt)) check(r.dist > 1 && r.span > 15, '走路：往前走而且腿有擺動');
    const tag = prompt.replace(/[^a-z]+/gi, '-').slice(0, 30) || 'zh';
    await page.evaluate(() => (window.__motion.st.ph = 0.4));
    await wait(300);
    await page.screenshot({ path: path.join(SHOTS, `text-${tag}.png`) });
  }
  await page.close();
}

async function testPhoto(browser) {
  console.log('照片取姿勢（第 5 期）');
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on(
    'console',
    (m) => m.type() === 'error' && !/TensorFlow|XNNPACK|delegate/i.test(m.text()) && errs.push(m.text()),
  );
  await page.goto(SRV.url + 'motion/#mech_cordon');
  await page.waitForFunction(
    () => window.__motion && window.__motion.sk && window.__motion.sk.kind === 'mech',
    null,
    {
      timeout: 30000,
    },
  );
  const b64 = fs.readFileSync(path.join(ROOT, 'src', 'assets', 'people', 'biz.glb')).toString('base64');
  const r = await page.evaluate(async (b64) => {
    const W = window.__motion,
      { HumanRig, detectByName } = W.mods;
    const s = atob(b64),
      u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const g = await new Promise((res, rej) => new THREE.GLTFLoader().parse(u.buffer, '', res, rej));
    const bones = [];
    g.scene.traverse((o) => o.isBone && bones.push(o));
    const rig = new HumanRig(g, detectByName(bones));
    const sk = rig.spec();
    const P = {
      thighR: [50, 0, 0],
      kneeR: [-70, 0, 0],
      thighL: [-15, 0, 0],
      upR: [0, 0, 70],
      foreR: [0, 0, 30],
      upL: [35, 0, 0],
      spine: [-8, 0, 0],
    };
    rig.apply(sk.toRad(P));
    const truth = rig.measure();
    // 算繪：斜前方 35°、白底
    rig.root.rotation.y = 0.6;
    rig.root.updateMatrixWorld(true);
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0xd8d8d8);
    sc.add(new THREE.HemisphereLight(0xffffff, 0x666666, 1.2));
    const dl = new THREE.DirectionalLight(0xffffff, 1.2);
    dl.position.set(3, 8, 6);
    sc.add(dl);
    sc.add(rig.root);
    const box = new THREE.Box3().setFromObject(rig.root);
    const c = box.getCenter(new THREE.Vector3()),
      h = box.max.y - box.min.y;
    const cam = new THREE.PerspectiveCamera(30, 0.75, 0.1, 1000);
    cam.position.set(c.x, c.y, c.z + h * 2.4);
    cam.lookAt(c);
    const cv = document.createElement('canvas');
    cv.width = 600;
    cv.height = 800;
    const rd = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
    rd.render(sc, cam);
    const d = await W.photo.detectImage(cv);
    if (!d) return { none: true, png: cv.toDataURL('image/png') };
    const { b, miss } = W.photo.toBody(d.wl);
    const ang = (a, x) =>
      (Math.acos(Math.max(-1, Math.min(1, a[0] * x[0] + a[1] * x[1] + a[2] * x[2]))) * 180) / Math.PI;
    const keys = ['thighr', 'shinr', 'thighl', 'shinl', 'upr', 'forer', 'upl', 'forel'];
    const errsA = Object.fromEntries(keys.map((k) => [k, b[k] ? Math.round(ang(b[k], truth[k])) : null]));
    // 換成機甲的關鍵影格
    const k0 = JSON.stringify(W.st.cur ? W.st.cur.motion.keys[0].p : {});
    const p = W.poseFromBody(b, {}, false);
    return { errsA, miss, png: cv.toDataURL('image/png'), p, k0, hipY: b.hipY };
  }, b64);
  const png = Buffer.from(r.png.split(',')[1], 'base64');
  fs.writeFileSync(path.join(SHOTS, 'photo-src.png'), png);
  if (!check(!r.none, '照片裡找到人（MediaPipe Pose）')) {
    await page.close();
    return;
  }
  const vals = Object.values(r.errsA).filter((x) => x != null);
  const mean = vals.reduce((a, x) => a + x, 0) / (vals.length || 1);
  check(
    vals.length >= 6 && mean < 25,
    `骨頭方向和正確答案平均差 ${mean.toFixed(1)}°（${Object.entries(r.errsA)
      .map(([k, v]) => `${k} ${v}`)
      .join('、')}）`,
  );
  check(
    r.p && r.p.thighR && r.p.kneeR && r.p.kneeR[0] < -25,
    `換成機甲的姿勢（右膝 ${r.p.kneeR && r.p.kneeR[0]}°）`,
  );
  // 網頁的流程：選照片 → 預覽 → 套用到選中的關鍵影格
  const file = path.join(WORK, 'pose.png');
  fs.writeFileSync(file, png);
  await page.evaluate(() => window.__motion.open('walkLoop'));
  await page.waitForFunction(() => window.__motion.st.cur && window.__motion.st.cur.motion.id === 'walkLoop');
  const before = await page.evaluate(() => JSON.stringify(window.__motion.st.cur.motion.keys[0].p));
  await page.click('#btnPhoto');
  await page.check('#modal input[name=phMode][value=mp]');
  await page.setInputFiles('#phFile', file);
  await page.waitForFunction(
    () => /抓到了|找不到|失敗/.test(document.querySelector('#phMsg').textContent),
    null,
    {
      timeout: 60000,
    },
  );
  const msg = await page.textContent('#phMsg');
  check(/抓到了/.test(msg), `對話框的預覽：${msg}`);
  await page.screenshot({ path: path.join(SHOTS, 'photo-dialog.png') });
  await page.click('#modal [data-ok]');
  const after = await page.evaluate(() => ({
    p: JSON.stringify(window.__motion.st.cur.motion.keys[0].p),
    stale: window.__motion.st.stale,
  }));
  check(after.p !== before && after.stale, '套用：選中的關鍵影格換成照片的姿勢、結果標成過期');
  // 影片：同一個模型膝蓋慢慢彎下去，錄成 webm，每 0.25 秒取一格
  const vid = await page.evaluate(async (b64) => {
    const W = window.__motion,
      { HumanRig, detectByName } = W.mods;
    const s = atob(b64),
      u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const g = await new Promise((res, rej) => new THREE.GLTFLoader().parse(u.buffer, '', res, rej));
    const bones = [];
    g.scene.traverse((o) => o.isBone && bones.push(o));
    const rig = new HumanRig(g, detectByName(bones));
    const sk = rig.spec();
    rig.root.rotation.y = 0.6;
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0xd8d8d8);
    sc.add(new THREE.HemisphereLight(0xffffff, 0x666666, 1.4));
    sc.add(rig.root);
    const box = new THREE.Box3().setFromObject(rig.root);
    const c = box.getCenter(new THREE.Vector3()),
      h = box.max.y - box.min.y;
    const cam = new THREE.PerspectiveCamera(30, 0.75, 0.1, 1000);
    cam.position.set(c.x, c.y, c.z + h * 2.4);
    cam.lookAt(c);
    const cv = document.createElement('canvas');
    cv.width = 480;
    cv.height = 640;
    const rd = new THREE.WebGLRenderer({ canvas: cv, preserveDrawingBuffer: true });
    const rec = new MediaRecorder(cv.captureStream(30), { mimeType: 'video/webm' });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    const t0 = performance.now();
    await new Promise((res) => {
      const tick = () => {
        const t = Math.min(1, (performance.now() - t0) / 1600);
        rig.apply(sk.toRad({ thighR: [60 * t, 0, 0], kneeR: [-80 * t, 0, 0], upR: [0, 0, 70 * t] }));
        rd.render(sc, cam);
        if (t < 1) requestAnimationFrame(tick);
        else res();
      };
      tick();
    });
    rec.stop();
    await done;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const r = await W.photo.detectVideo(blob, 0.25);
    const knee = r.frames.map((f) => {
      const { b } = W.photo.toBody(f.wl);
      const sh = b.shinr,
        th = b.thighr;
      return Math.round((Math.acos(sh[0] * th[0] + sh[1] * th[1] + sh[2] * th[2]) * 180) / Math.PI);
    });
    return { n: r.frames.length, knee };
  }, b64);
  check(
    vid.n >= 4 && Math.max(...vid.knee) - vid.knee[0] > 20,
    `影片：${vid.n} 格抓到人，右膝的彎曲 ${vid.knee.join('→')}°`,
  );
  check(!errs.length, '照片：沒有頁面錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''));
  await page.evaluate(() => (window.__motion.st.dirty = false));
  await page.close();
}

// 11d：照片取姿勢的精準模式（SAM 3D Body）。假推論＝固定的姿勢（右腳往前抬、右手往前伸）；--real＝WSL 實際推，和算繪的正確答案比
async function testPhotoSam(browser) {
  console.log('照片取姿勢：SAM 3D Body（11d）');
  const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
  const errs = [];
  page.on('pageerror', (e) => errs.push(e.message));
  page.on(
    'console',
    (m) => m.type() === 'error' && !/TensorFlow|XNNPACK|delegate/i.test(m.text()) && errs.push(m.text()),
  );
  await page.goto(SRV.url + 'motion/#mech_cordon');
  await page.waitForFunction(
    () => window.__motion && window.__motion.sk && window.__motion.sk.kind === 'mech',
    null,
    {
      timeout: 30000,
    },
  );
  const b64 = fs.readFileSync(path.join(ROOT, 'src', 'assets', 'people', 'biz.glb')).toString('base64');
  // 和 testPhoto 同一個人物與姿勢，斜前方 35°
  const r = await page.evaluate(async (b64) => {
    const W = window.__motion,
      { HumanRig, detectByName } = W.mods;
    const s = atob(b64),
      u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const g = await new Promise((res, rej) => new THREE.GLTFLoader().parse(u.buffer, '', res, rej));
    const bones = [];
    g.scene.traverse((o) => o.isBone && bones.push(o));
    const rig = new HumanRig(g, detectByName(bones));
    const sk = rig.spec();
    rig.apply(
      sk.toRad({
        thighR: [50, 0, 0],
        kneeR: [-70, 0, 0],
        thighL: [-15, 0, 0],
        upR: [0, 0, 70],
        foreR: [0, 0, 30],
        upL: [35, 0, 0],
        spine: [-8, 0, 0],
      }),
    );
    const truth = rig.measure();
    rig.root.rotation.y = 0.6;
    rig.root.updateMatrixWorld(true);
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0xd8d8d8);
    sc.add(new THREE.HemisphereLight(0xffffff, 0x666666, 1.2));
    const dl = new THREE.DirectionalLight(0xffffff, 1.2);
    dl.position.set(3, 8, 6);
    sc.add(dl);
    sc.add(rig.root);
    const box = new THREE.Box3().setFromObject(rig.root);
    const c = box.getCenter(new THREE.Vector3()),
      h = box.max.y - box.min.y;
    const cam = new THREE.PerspectiveCamera(30, 0.75, 0.1, 1000);
    cam.position.set(c.x, c.y, c.z + h * 2.4);
    cam.lookAt(c);
    const cv = document.createElement('canvas');
    cv.width = 600;
    cv.height = 800;
    const rd = new THREE.WebGLRenderer({ canvas: cv, antialias: true, preserveDrawingBuffer: true });
    rd.render(sc, cam);
    return { truth, png: cv.toDataURL('image/png') };
  }, b64);
  const png = Buffer.from(r.png.split(',')[1], 'base64');
  const file = path.join(WORK, 'pose-sam.png');
  fs.writeFileSync(file, png);
  fs.writeFileSync(path.join(SHOTS, 'photo-sam-src.png'), png);
  // API：一張圖 → 70 個點 → 33 個點 → 骨頭方向
  const a = await page.evaluate(
    async ({ b64, truth, real }) => {
      const W = window.__motion;
      const t0 = performance.now();
      const res = await fetch('/api/motion/photo', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ images: [b64, b64, b64] }),
      }).then((x) => x.json());
      if (res.error) return { error: res.error };
      const one = res.results[0];
      const { b, miss } = W.photo.toBody(W.photo.toWl(one));
      const ang = (a, x) =>
        (Math.acos(Math.max(-1, Math.min(1, a[0] * x[0] + a[1] * x[1] + a[2] * x[2]))) * 180) / Math.PI;
      const keys = ['thighr', 'shinr', 'thighl', 'shinl', 'upr', 'forer', 'upl', 'forel'];
      const errsA = real
        ? Object.fromEntries(keys.map((k) => [k, b[k] ? Math.round(ang(b[k], truth[k])) : null]))
        : null;
      return {
        n: res.results.length,
        k3: one.k3.length,
        k2: one.k2.length,
        wh: [one.w, one.h],
        b,
        miss,
        errsA,
        ms: res.ms,
        wall: Math.round(performance.now() - t0),
        p: W.poseFromBody(b, {}, false),
      };
    },
    { b64: png.toString('base64'), truth: r.truth, real: REAL },
  );
  if (!check(!a.error, '推論：/api/motion/photo' + (a.error ? '：' + a.error : ''))) {
    await page.close();
    return;
  }
  check(
    a.n === 3 && a.k3 === 70 && a.k2 === 70 && a.wh[0] === 600 && a.wh[1] === 800,
    `一次 3 張、每張 70 個點、圖的大小對（${a.n} 張、${a.wh.join('×')}；推論 ${a.ms} ms、含載入 ${a.wall} ms）`,
  );
  if (REAL) {
    const vals = Object.values(a.errsA).filter((x) => x != null);
    const mean = vals.reduce((s, x) => s + x, 0) / (vals.length || 1);
    check(
      vals.length === 8 && mean < 20,
      `骨頭方向和正確答案平均差 ${mean.toFixed(1)}°（${Object.entries(a.errsA)
        .map(([k, v]) => `${k} ${v}`)
        .join('、')}）`,
    );
  } else {
    check(a.b.thighr[2] > 0.5 && a.b.shinr[1] < -0.3, '座標換算：右大腿往前、小腿往下（假推論的姿勢）');
  }
  check(
    a.p && a.p.thighR && a.p.kneeR && a.p.kneeR[0] < -25,
    `換成機甲的姿勢（右膝 ${a.p.kneeR && a.p.kneeR[0]}°）`,
  );
  // 網頁：精準模式 → 預覽的點 → 拖右腕 → 重推 → 套用
  // 單獨跑（--only=testPhotoSam）時沒有 walkLoop：建一個兩個關鍵影格的動作
  const mid = await page.evaluate(async () => {
    const W = window.__motion;
    if (W.st.items.some((x) => x.id === 'walkLoop')) {
      W.open('walkLoop');
      return 'walkLoop';
    }
    await W.createMotion({
      id: 'photoSam',
      name: '照片測試',
      T: 1.2,
      keys: [
        { t: 0, e: 'io', p: {} },
        { t: 1, e: 'io', p: {} },
      ],
    });
    return 'photoSam';
  });
  await page.waitForFunction((id) => window.__motion.st.cur && window.__motion.st.cur.motion.id === id, mid);
  const before = await page.evaluate(() => JSON.stringify(window.__motion.st.cur.motion.keys[0].p));
  await page.click('#btnPhoto');
  await page.check('#modal input[name=phMode][value=sam]');
  await page.setInputFiles('#phFile', file);
  await page.waitForFunction(() => /推好了|失敗/.test(document.querySelector('#phMsg').textContent), null, {
    timeout: REAL ? 300000 : 60000,
  });
  const msg = await page.textContent('#phMsg');
  check(/推好了/.test(msg) && (await page.isVisible('#phFix')), `對話框：推好了、可以修點（${msg}）`);
  const pt = await page.evaluate(() => {
    const ed = document.querySelector('#modal')._ed,
      cv = document.querySelector('#phCv'),
      rc = cv.getBoundingClientRect();
    const p = ed.pts[41],
      s = rc.width / cv.width;
    // 送出的像素 → 畫布：照 pointEditor 的換算（圖長邊 460 以內；送出的圖長邊 1280 以內）
    const img = { w: 600, h: 800 };
    const sc = Math.min(1, 460 / Math.max(img.w, img.h)),
      k = Math.min(1, 1280 / Math.max(img.w, img.h));
    return {
      x: rc.left + (p[0] / k) * sc * s,
      y: rc.top + (p[1] / k) * sc * s,
      forer: JSON.stringify(document.querySelector('#modal')._got.b.forer),
    };
  });
  await page.mouse.move(pt.x, pt.y);
  await page.mouse.down();
  await page.mouse.move(pt.x + 10, pt.y - 20, { steps: 3 });
  await page.mouse.move(pt.x + 20, pt.y - 40, { steps: 3 });
  await page.mouse.up();
  const dr = await page.evaluate(() => ({
    moved: [...document.querySelector('#modal')._ed.moved],
    redo: !document.querySelector('#phRedo').disabled,
  }));
  check(dr.moved.includes(41) && dr.redo, `拖曳右腕的點（拖過：${dr.moved.join(',')}）、可以重推`);
  await page.click('#phRedo');
  await page.waitForFunction(() => /重推好了|失敗/.test(document.querySelector('#phMsg').textContent), null, {
    timeout: REAL ? 300000 : 60000,
  });
  const m2 = await page.textContent('#phMsg');
  const forer2 = await page.evaluate(() => JSON.stringify(document.querySelector('#modal')._got.b.forer));
  check(/重推好了/.test(m2) && /用了 [1-9]/.test(m2), `重推：${m2}`);
  if (!REAL) check(forer2 !== pt.forer, '重推之後右前臂的方向變了');
  await page.screenshot({ path: path.join(SHOTS, 'photo-sam-dialog.png') });
  await page.click('#modal [data-ok]');
  const after = await page.evaluate(() => ({
    p: JSON.stringify(window.__motion.st.cur.motion.keys[0].p),
    stale: window.__motion.st.stale,
  }));
  check(after.p !== before, '套用：選中的關鍵影格換成照片的姿勢');
  check(
    (await page.evaluate(() => window.localStorage.getItem('mech_cordon_motion_phmode'))) === 'sam',
    '記住選的方式（精準）',
  );
  // 影片：同一個人物膝蓋慢慢彎下去，錄成 webm → 每 0.25 秒截一格 → 一次送去推
  const vid = await page.evaluate(async (b64) => {
    const W = window.__motion,
      { HumanRig, detectByName } = W.mods;
    const s = atob(b64),
      u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const g = await new Promise((res, rej) => new THREE.GLTFLoader().parse(u.buffer, '', res, rej));
    const bones = [];
    g.scene.traverse((o) => o.isBone && bones.push(o));
    const rig = new HumanRig(g, detectByName(bones));
    const sk = rig.spec();
    rig.root.rotation.y = 0.6;
    const sc = new THREE.Scene();
    sc.background = new THREE.Color(0xd8d8d8);
    sc.add(new THREE.HemisphereLight(0xffffff, 0x666666, 1.4));
    sc.add(rig.root);
    const box = new THREE.Box3().setFromObject(rig.root);
    const c = box.getCenter(new THREE.Vector3()),
      h = box.max.y - box.min.y;
    const cam = new THREE.PerspectiveCamera(30, 0.75, 0.1, 1000);
    cam.position.set(c.x, c.y, c.z + h * 2.4);
    cam.lookAt(c);
    const cv = document.createElement('canvas');
    cv.width = 480;
    cv.height = 640;
    const rd = new THREE.WebGLRenderer({ canvas: cv, preserveDrawingBuffer: true });
    const rec = new MediaRecorder(cv.captureStream(30), { mimeType: 'video/webm' });
    const chunks = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    const done = new Promise((r) => (rec.onstop = r));
    rec.start();
    const t0 = performance.now();
    await new Promise((res) => {
      const tick = () => {
        const t = Math.min(1, (performance.now() - t0) / 1600);
        rig.apply(sk.toRad({ thighR: [60 * t, 0, 0], kneeR: [-80 * t, 0, 0], upR: [0, 0, 70 * t] }));
        rd.render(sc, cam);
        if (t < 1) requestAnimationFrame(tick);
        else res();
      };
      tick();
    });
    rec.stop();
    await done;
    const blob = new Blob(chunks, { type: 'video/webm' });
    const gf = await W.photo.grabFrames(blob, 0.25);
    const r = await fetch('/api/motion/photo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ images: gf.frames.map((x) => x.b64) }),
    }).then((x) => x.json());
    if (r.error) return { error: r.error };
    const knee = r.results.map((res) => {
      const { b } = W.photo.toBody(W.photo.toWl(res));
      const sh = b.shinr,
        th = b.thighr;
      return Math.round((Math.acos(sh[0] * th[0] + sh[1] * th[1] + sh[2] * th[2]) * 180) / Math.PI);
    });
    return { n: gf.frames.length, knee, ms: r.ms };
  }, b64);
  check(
    !vid.error &&
      vid.n >= 4 &&
      vid.knee.length === vid.n &&
      (!REAL || Math.max(...vid.knee) - vid.knee[0] > 20),
    `影片：截了 ${vid.n} 格一次推完（${vid.ms} ms）${REAL ? '，右膝的彎曲 ' + (vid.knee || []).join('→') + '°' : ''}${vid.error ? '：' + vid.error : ''}`,
  );
  check(
    !errs.length,
    '照片（SAM 3D Body）：沒有頁面錯誤' + (errs.length ? '：' + errs.slice(0, 3).join(' / ') : ''),
  );
  await page.evaluate(() => (window.__motion.st.dirty = false));
  await page.close();
}

// 第 5 期：命令列 scripts/motion.js（對測試的伺服器）
function testCli() {
  console.log('命令列（第 5 期）');
  const { execFileSync } = require('child_process');
  const run = (...a) => {
    try {
      return {
        ok: true,
        out: execFileSync(process.execPath, ['scripts/motion.js', ...a, '--host=' + SRV.url], {
          cwd: ROOT,
          encoding: 'utf8',
          timeout: REAL ? 600000 : 180000,
        }),
      };
    } catch (e) {
      return { ok: false, out: String(e.stdout || '') + String(e.stderr || '') };
    }
  };
  const ls = run('list');
  check(ls.ok && /walkLoop/.test(ls.out) && /vaultTest/.test(ls.out), '命令列 list：列出動作');
  const nw = run('new', 'cliVault', '--src=flair:vault', '--name=命令列翻越');
  check(
    nw.ok && /建立 mech_cordon\/cliVault/.test(nw.out),
    '命令列 new：從遊戲的片段建立' + (nw.ok ? '' : '：' + nw.out),
  );
  const nk = run('new', 'cliCollapse', '--keys=scripts/mb-src/collapse.js:dieFwd');
  check(
    nk.ok && /個關鍵影格/.test(nk.out),
    '命令列 new：從手寫的關鍵姿勢檔建立' + (nk.ok ? '' : '：' + nk.out),
  );
  const st = run('set', 'cliVault', '--foot=1', '--mask=armR:keys');
  check(
    st.ok && /"footLock":true/.test(st.out),
    '命令列 set：改生成與修整的設定' + (st.ok ? '' : '：' + st.out),
  );
  const gn = run('gen', 'cliVault');
  check(
    gn.ok && /生成完成/.test(gn.out) && /品質 \d+/.test(gn.out),
    '命令列 gen：生成並列出品質' + (gn.ok ? '' : '：' + gn.out),
  );
  const sheetF = path.join(SHOTS, 'cli-sheet.png');
  const ck = run('check', 'cliVault', '--sheet=' + sheetF, '--n=6');
  check(
    ck.ok && fs.existsSync(sheetF) && fs.statSync(sheetF).size > 20000,
    '命令列 check：品質與總表' + (ck.ok ? '' : '：' + ck.out),
  );
  const og = run('out', 'cliVault', '--game=cliVaultClip');
  check(
    og.ok && /cliVaultClip/.test(fs.readFileSync(SRV.GAME, 'utf8')),
    '命令列 out --game：寫進遊戲的片段' + (og.ok ? '' : '：' + og.out),
  );
  const ph = run('photo', 'cliVault', path.join(WORK, 'pose.png'), '--key=2');
  check(
    ph.ok && /第 2 個關鍵影格/.test(ph.out),
    '命令列 photo：照片的姿勢 → 關鍵影格' + (ph.ok ? '' : '：' + ph.out),
  );
  const glbF = path.join(WORK, 'cli.glb');
  const oh = run('out', 'squat', '--p=hgame', '--glb=' + glbF, '--move');
  check(
    oh.ok && fs.existsSync(glbF) && fs.readFileSync(glbF).readUInt32LE(0) === 0x46546c67,
    '命令列 out --glb：人形專案輸出 GLB' + (oh.ok ? '' : '：' + oh.out),
  );
  const bad = run('gen', 'noSuch');
  check(!bad.ok, '命令列：不存在的動作回報失敗');
}

(async () => {
  const t0 = Date.now();
  SRV = await startServer();
  const exe = [
    process.env.BENCH_BROWSER,
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((p) => p && fs.existsSync(p));
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  try {
    await testApi();
    if (want('testUi')) await testUi(browser);
    if (want('testHuman')) await testHuman(browser);
    if (want('testFlow')) await testFlow(browser);
    if (want('testPhoto')) await testPhoto(browser);
    if (want('testPhotoSam')) await testPhotoSam(browser);
    if (want('testGuide')) await testGuide(browser);
    if (want('testImport')) await testImport(browser);
    if (want('testText')) await testText(browser);
    testCli();
  } catch (e) {
    check(false, '例外：' + e.message);
    console.log(SRV.log().slice(-2000));
  } finally {
    await browser.close();
    SRV.proc.kill();
    if (!KEEP) fs.rmSync(WORK, { recursive: true, force: true });
    else console.log('暫存資料夾：' + WORK);
  }
  console.log(`\n共 ${pass + fail} 項，通過 ${pass} 項，耗時 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`);
  if (fails.length) console.log('失敗：\n' + fails.map((f) => '  ' + f).join('\n'));
  process.exit(fail ? 1 : 0);
})();
