// 動作工坊（docs/motion-workshop-design.md）的測試：自己開一個測試用的區網伺服器（暫存資料夾），以假推論測 API 與網頁。
//   node scripts/motion-test.js          假推論（MECH_CORDON_MECHSHEET_FAKE）：API、網頁的建立／生成／播放／輸出，約 1 分鐘
//   --real：用 WSL 真的跑 MotionBricks（第一次載入約 1 分鐘）
//   --keep：留下暫存資料夾
// 截圖存到 test-results/motion/。要先 npm run build（dist/lib/three/three.js、dist/lib/motion-rig.js）。
/* global window, document, THREE -- page.evaluate 的回呼在瀏覽器端執行 */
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
  check(true, '網頁載入（three.js、機甲骨架、SOMA）');
  // 從遊戲的片段建立：翻越 vault
  await page.click('#btnNew');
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
    await testUi(browser);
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
