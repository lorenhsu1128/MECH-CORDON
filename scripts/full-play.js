// 完整遊玩測試：模擬玩家從新存檔開始，把主線從頭打到尾、連打三個周目，中間穿插玩家會用的功能
// （機甲庫、駕駛員、訓練課程、模擬器、作戰紀錄、靶場、委託板、自由出擊、自訂關卡、存檔終端、設定、
// 視角切換、轉場整備、陣亡與撤退…；不測標題「工具與其他」裡的工具）。
//
//   node scripts/full-play.js                 從頭開始（清掉上一次的進度與瀏覽器資料）
//   node scripts/full-play.js --resume        接著上一次的進度（遊戲的進度在存檔裡，瀏覽器資料保留在 test-results/full-play/profile）
//   --dmg=8 自動操作的玩家對敵人的傷害倍率、--segsecs=75 一段超過幾秒就強制清除、--cinefull=1 幾周目以前的過場完整播放（之後略過）
//
// 結果：test-results/full-play/report.md（時間軸、每個出擊與功能的結果、頁面錯誤）、log.jsonl、shots/
// 功能的步驟在 scripts/full-play-features.js，每次要用時重新載入（跑的中途可以修改）。
// 自動操作的玩家（scripts/perf-campaign.js 的 botInstall）：不會被擊破、彈藥無限；陣亡的測試會暫時關掉不死。
/* global window, document, localStorage */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const { initScript } = require('./perf-lib');
const { botInstall, botForce } = require('./perf-campaign');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'test-results', 'full-play');
const PROFILE = path.join(OUT, 'profile');
const SHOTS = path.join(OUT, 'shots');
const args = {};
for (const a of process.argv.slice(2)) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (m) args[m[1]] = m[2] === undefined ? true : m[2];
}
const DMG0 = +(args.dmg || 8);
const SEG_SECS0 = +(args.segsecs || 75);
// 第 2、3 周目：過場已經略過，這裡再縮短等待（每一段、每個功能照樣跑），讓三個周目在一個晚上跑完
let DMG = DMG0,
  SEG_SECS = SEG_SECS0;
function paceFor(cyc) {
  DMG = cyc >= 2 ? Math.max(DMG0, 12) : DMG0;
  SEG_SECS = cyc >= 2 ? Math.min(SEG_SECS0, 45) : SEG_SECS0;
}
const CINE_FULL = +(args.cinefull || 1);
const DIST = path.join(ROOT, 'dist');
const URL = require('url').pathToFileURL(path.join(DIST, 'mech-cordon.html')).href + '?test&tile=32';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 抉擇：每一周目走不同的路線（第 3 周目＝真結局）
const WANT = {
  1: { c2: 'castron', c4: 'veerwell', c6: 'open' },
  2: { c2: 'aetheric', c4: 'sancta', c6: 'seal' },
  3: { c2: 'castron', c4: 'sancta', c6: 'beyond' },
};

if (!args.resume) fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(SHOTS, { recursive: true });
const STATE_F = path.join(OUT, 'state.json');
const state = fs.existsSync(STATE_F)
  ? JSON.parse(fs.readFileSync(STATE_F, 'utf8'))
  : { t0: Date.now(), sorties: [], feats: {}, errs: {}, notes: [], tries: {}, n: 0 };
state.runs = (state.runs || 0) + 1;
const saveState = () => fs.writeFileSync(STATE_F, JSON.stringify(state, null, 1));
const LOG_F = path.join(OUT, 'log.jsonl');
const stamp = () => new Date().toTimeString().slice(0, 8);
function log(kind, o = {}) {
  const r = { t: stamp(), kind, ...o };
  fs.appendFileSync(LOG_F, JSON.stringify(r) + '\n');
  console.log(
    `[${r.t}] ${kind} ${Object.entries(o)
      .map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join(' ')}`.slice(0, 400),
  );
}
const note = (msg) => {
  state.notes.push({ t: stamp(), msg });
  log('note', { msg });
  saveState();
};

// ---------- 瀏覽器 ----------
const EXE = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
].find((p) => fs.existsSync(p));
let lastResult = '';
let ctx = null,
  page = null,
  where = '';
async function openBrowser() {
  ctx = await chromium.launchPersistentContext(PROFILE, {
    executablePath: EXE,
    headless: true,
    viewport: { width: 1600, height: 900 },
    args: [
      '--use-angle=d3d11',
      '--enable-gpu',
      '--ignore-gpu-blocklist',
      '--autoplay-policy=no-user-gesture-required',
      '--enable-precise-memory-info',
    ],
  });
  await ctx.addInitScript(initScript);
  await ctx.addInitScript(() => (window.__warmAsync = true));
}
// 頁面錯誤：同樣的訊息只記一次（次數、第一次在哪裡、堆疊）
function recordErr(kind, msg, stack) {
  const k = kind + '|' + String(msg).slice(0, 300);
  const e =
    state.errs[k] ||
    (state.errs[k] = {
      kind,
      msg: String(msg).slice(0, 600),
      n: 0,
      first: where,
      t: stamp(),
      stack: String(stack || '').slice(0, 1500),
    });
  e.n++;
  e.last = where;
}
async function openPage() {
  if (page) await page.close().catch(() => {});
  page = await ctx.newPage();
  page.on('pageerror', (e) => recordErr('pageerror', e.message, e.stack));
  page.on('console', (m) => {
    if (m.type() === 'error') recordErr('console.error', m.text());
    else if (m.type() === 'warning' && /機獸腳步/.test(m.text())) recordErr('console.warn', m.text());
  });
  page.on('crash', () => recordErr('crash', '分頁當掉', ''));
  // 載入失敗（例如剛好在重新建置 dist、HTML 寫到一半）：重試幾次
  for (let i = 0; ; i++) {
    try {
      await page.goto(URL);
      await page.waitForFunction(() => window.__game, null, { timeout: 90000 });
      break;
    } catch (e) {
      if (i >= 3) throw e;
      note(`載入遊戲失敗，重試（${String(e.message).slice(0, 80)}）`);
      await sleep(20000);
    }
  }
  await sleep(1500);
  // 任務中玩家被設成 null（不是清掉任務）時記下呼叫的位置（第 1 周目 c8s3 空戰區段卡住的調查）
  await page.evaluate(() => {
    const g = window.__game;
    let P = g.player;
    window.__pnull = [];
    Object.defineProperty(g, 'player', {
      configurable: true,
      get: () => P,
      set(v) {
        if (v === null && P && g.camp && (g.state === 'play' || g.state === 'cine'))
          window.__pnull.push(
            `${g.state} ${g.cine ? g.cine.key : ''}
` + String(new Error().stack).slice(0, 900),
          );
        P = v;
      },
    });
  });
  await page.evaluate(() => {
    const g = window.__game;
    g.storyTest = true; // 序章、章節的開場與章末照常播（?test 時預設不播）
    g.encLazy = true; // 和玩家的瀏覽器相同
    g.autoPickMod = true; // 模組三選一、抉擇說明卡不擋住流程（從紀錄點接回時也是）
  });
}
const ev = (fn, a) => page.evaluate(fn, a);
const gstate = () => ev(() => window.__game.state).catch(() => 'dead');
async function shot(name) {
  try {
    await page.screenshot({
      path: path.join(SHOTS, `${String(state.n).padStart(3, '0')}-${name}.jpg`),
      type: 'jpeg',
      quality: 70,
    });
  } catch (e) {
    /* 略過 */
  }
}
// 等到條件成立（頁面裡的函式），逾時回傳 false
async function until(fn, a, ms) {
  try {
    await page.waitForFunction(fn, a, { timeout: ms, polling: 500 });
    return true;
  } catch (e) {
    return false;
  }
}
async function heapMb() {
  return ev(() => (performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) : 0)).catch(
    () => 0,
  );
}

// ---------- 選單狀態：過場、劇情畫面、結果、結局 ----------
// 回傳停下來的狀態（hub／garage／epilogue／camptrans／play…）
async function settleMenus(maxMs = 15 * 60000) {
  const t0 = Date.now();
  let cineT0 = 0,
    lastCine = '';
  for (;;) {
    if (Date.now() - t0 > maxMs) {
      note(`選單狀態停在 ${await gstate()} 超過 ${Math.round(maxMs / 60000)} 分鐘`);
      return gstate();
    }
    const s = await ev(() => {
      const g = window.__game;
      return {
        st: g.state,
        cine: g.cine ? g.cine.key || (g.cine.def && g.cine.def.key) || '?' : '',
        cyc: g.campStory().cycle || 1,
        modal: !!document.querySelector('#uiModal.on'),
      };
    }).catch(() => ({ st: 'dead' }));
    if (s.st === 'dead') return 'dead';
    if (s.modal) {
      // 確認視窗：按確定（例：放棄紀錄點、覆蓋存檔）
      await ev(() => {
        const b = document.querySelector('#uiModal.on button');
        if (b) b.click();
      });
      await sleep(800);
      continue;
    }
    if (s.cine) {
      if (s.cine !== lastCine) {
        lastCine = s.cine;
        cineT0 = Date.now();
        log('cine', { key: s.cine, full: s.cyc <= CINE_FULL });
        await sleep(4000);
        await shot('cine-' + s.cine);
      }
      // 第 1 周目完整播放（最多 4 分鐘），之後的周目播 5 秒就略過（略過後改顯示文字畫面）
      if (s.cyc > CINE_FULL || Date.now() - cineT0 > 240000) {
        if (Date.now() - cineT0 > 240000) note(`過場 ${s.cine} 播了 4 分鐘還沒結束，略過`);
        await ev(() => window.__game.cineEnd(true));
      }
      await sleep(1000);
      continue;
    }
    lastCine = '';
    if (s.st === 'story') {
      await sleep(1500);
      await ev(() => window.__game.storyContinue());
      await sleep(400);
      await ev(() => window.__game.state === 'story' && window.__game.storyContinue());
      await sleep(800);
      continue;
    }
    if (s.st === 'result') {
      await sleep(2500);
      lastResult = await ev(() => document.getElementById('rTitle').textContent).catch(() => '');
      log('result', { title: lastResult });
      await shot('result');
      await ev(() => document.getElementById('btnResultOk').click());
      await sleep(1500);
      continue;
    }
    if (s.st === 'modpick') {
      await ev(() => {
        const g = window.__game;
        const b = document.querySelector('#modPick.on button, #modPick.on .modCard');
        if (b) b.click();
        else g.campClosePick && g.campClosePick();
      });
      await sleep(800);
      continue;
    }
    if (s.st === 'tutdone') {
      await ev(() => window.__game.tutExit(true));
      await sleep(800);
      continue;
    }
    return s.st;
  }
}

// 從標題進作戰室（新存檔或繼續存檔）
async function enterHub() {
  const has = await ev(() => !!localStorage.getItem('mech_cordon_save_1'));
  if (!has) {
    await page.click('#btnSaves');
    await page.click('#saveSlots [data-slot="1"] [data-act="new"]');
    await until(() => window.__game.state === 'garage', null, 30000);
    log('new-save');
  } else {
    await page.click('#btnContinue');
    await until(() => window.__game.state === 'garage', null, 30000);
  }
  await sleep(1500);
  await ev(() => {
    const g = window.__game;
    g.navSet('hub', 'garage');
    g.openHub();
  });
  return settleMenus();
}

// ---------- 主線 ----------
async function campInfo() {
  return ev(() => {
    const g = window.__game;
    const st = g.campStory();
    // SORTIES 不在 window 上：作戰室的總覽圖節點是 data-sid
    const ids = [...new Set([...document.querySelectorAll('[data-sid]')].map((e) => e.dataset.sid))];
    return {
      cycle: st.cycle || 1,
      done: Object.keys(st.done || {}).filter((k) => st.done[k]),
      sortie: st.sortie ? { sid: st.sortie.sid, seg: st.sortie.seg } : null,
      ids,
      endings: Object.keys(st.endings || {}),
      mem: g.campMemN(),
      truth: g.campTruth(),
      coam: g.save.coam,
      lv: g.save.level,
    };
  });
}
// 可以接的委託（照遊戲自己的判斷：hubSortieState），final＝有最後的抉擇
let SO = null; // { sid: { ch, n, final } }（src/data/campaign.js）
async function openSorties() {
  const open = await ev(
    (ids) => ids.filter((sid) => window.__game.hubSortieState(sid) === 'open'),
    Object.keys(SO),
  );
  return open.map((sid) => ({ sid, ...SO[sid] }));
}

// 一個出擊：簡報 → 每一段（轉場 → 戰鬥 → 出口）→ 結果。opt：death＝在第 2 段陣亡一次、retreat＝第 2 段撤退後從作戰室接回、
// garage＝轉場時進機甲庫整備、view＝出擊中切換視角
async function runSortie(sid, opt = {}) {
  const cyc = (await campInfo()).cycle;
  where = `第 ${cyc} 周目 ${sid}`;
  const t0 = Date.now();
  const rec = { sid, cyc, t: stamp(), segs: [], opt: Object.keys(opt).filter((k) => opt[k]), ok: false };
  state.n++;
  paceFor(cyc);
  log('sortie', { sid, cyc, opt: rec.opt });
  // 簡報（接回中斷的出擊時已經在轉場畫面）
  lastResult = '';
  if (opt.start) {
    // 功能步驟自己開始（委託板、作戰紀錄、自由出擊…）：start 是在頁面裡執行的函式的原始碼
    // 先把上一個功能留下的畫面（模擬戰的結果…）收掉，才不會把它的結果當成這一次的
    await settleMenus();
    lastResult = '';
    await ev(`(${opt.start})()`);
    // 要真的進到出擊（任務中、轉場、過場）才算開始；60 秒內沒進去＝沒有開始
    let began = false;
    for (let i = 0; i < 60 && !began; i++) {
      await sleep(1000);
      began = ['camptrans', 'play', 'cine', 'story', 'modpick'].includes(await gstate());
    }
    if (!began) {
      rec.end = 'no-start:' + (await gstate());
      rec.ok = false;
      rec.result = '沒有開始';
      rec.secs = Math.round((Date.now() - t0) / 1000);
      await shot(`nostart-${sid}`);
      note(`${sid}：開始之後 60 秒還沒進到出擊（${rec.end}）`);
      state.sorties.push(rec);
      saveState();
      log('sortie-end', { sid, ok: false, secs: rec.secs, segs: 0, end: rec.end });
      return rec;
    }
  } else if (!opt.resumeOnly) {
    await ev((sid) => window.__game.openBrief(sid), sid);
    await sleep(2500);
    await shot(`brief-${sid}`);
  }
  if (!opt.resumeOnly && !opt.start)
    await ev(
      ([want, dmg]) => {
        const g = window.__game;
        g.autoPickMod = true;
        g.briefGo(true);
        return { want, dmg };
      },
      [WANT[cyc], DMG],
    );
  let seg = 0,
    deathDone = false,
    retreatDone = false,
    garageDone = false;
  for (let guard = 0; guard < 600; guard++) {
    const st = await settleMenus();
    // 出擊中的狀態以外（作戰室、結局、機甲庫、模擬器與作戰紀錄的清單、關卡選單…）＝出擊結束
    if (!['camptrans', 'campfail', 'play', 'ending', 'leaving', 'modpick', 'story', 'cine'].includes(st)) {
      // 撤退後回到作戰室：從紀錄點接回
      if (st === 'hub' && opt.retreat && retreatDone && !rec.resumed) {
        rec.resumed = true;
        await ev(() => window.__game.campResume());
        continue;
      }
      if (st === 'garage' && garageDone && !rec.garageBack) {
        rec.garageBack = true;
        await ev(() => window.__game.campGarageGo());
        continue;
      }
      rec.end = st;
      break;
    }
    if (st === 'camptrans') {
      await sleep(1200);
      if (opt.garage && seg >= 1 && !garageDone) {
        // 轉場整備：修理、補彈藥、修復套件，再繼續作戰
        garageDone = true;
        const r = await ev(() => {
          const g = window.__game;
          g.campGarage();
          return { st: g.state, kits: g.campKits ? g.campKits() : null };
        });
        await sleep(3000);
        await shot(`trans-garage-${sid}`);
        log('trans-garage', r);
        await ev(() => window.__game.campGarageGo());
        await sleep(500);
      } else await ev(() => window.__game.campGo());
      continue;
    }
    if (st === 'campfail') {
      await sleep(2000);
      await shot(`campfail-${sid}`);
      await ev(() => window.__game.campRetry(false));
      continue;
    }
    if (st !== 'play') {
      await sleep(1000);
      continue;
    }
    // 戰鬥：等預熱結束
    const ok = await until(
      () => window.__game.state === 'play' && window.__game.player && !window.__game.warmBusy,
      null,
      120000,
    );
    if (!ok) note(`${sid} 段 ${seg + 1}：等不到預熱結束（${await gstate()}）`);
    const meta = await ev(
      ([cfg, want]) => {
        const g = window.__game;
        if (!window.__bot) window.__botInstall(cfg);
        const B = window.__bot;
        Object.assign(B, { on: true, segT: 0, tp: 0, forced: false, exit: null, tgt: null, log: [], want });
        const c = g.camp;
        return {
          seg: c ? c.seg : -1,
          n: c ? g.campSortie().segs.length : 0,
          type: c && g.campSegType ? g.campSegType() : g.lv ? 'level' : '-',
          theme: g.world && g.world.themeKey,
        };
      },
      [{ dmg: DMG, seen: {} }, WANT[cyc]],
    );
    seg = meta.seg;
    const segT0 = Date.now();
    let forcedAt = 0,
      viewDone = false,
      shotDone = false,
      endSt = 'play';
    for (;;) {
      await sleep(1000);
      endSt = await gstate();
      if (endSt !== 'play' && endSt !== 'leaving') break;
      const el = (Date.now() - segT0) / 1000;
      if (!shotDone && el > 12) {
        shotDone = true;
        await shot(`seg-${sid}-${seg + 1}`);
      }
      // 視角切換：追尾 → 第一人稱 → 俯視
      if (opt.view && !viewDone && el > 15) {
        viewDone = true;
        for (const v of ['chase', 'fps', 'tps']) {
          await ev((v) => window.__game.setView(v), v);
          await sleep(4000);
          await shot(`view-${v}`);
        }
        log('view', { sid });
      }
      // 陣亡：第 2 段打 10 秒後關掉不死，讓玩家被擊破
      if (opt.death && !deathDone && seg >= 1 && el > 10) {
        deathDone = true;
        await ev(() => {
          const g = window.__game;
          window.__bot.on = false;
          g.tutVirt = null;
          g.player.takeDamage(g.player.hp * 10 + 99999, 0, null, g.player.center());
        });
        log('death', { sid, seg });
        continue;
      }
      // 撤退到紀錄點：暫停選單的按鈕
      if (opt.retreat && !retreatDone && seg >= 1 && el > 10) {
        retreatDone = true;
        await ev(() => window.__game.campRetreat());
        log('retreat', { sid, seg });
        await sleep(1500);
        await ev(() => window.__game.campHubKeep());
        endSt = 'retreat';
        break;
      }
      if (el > SEG_SECS && !forcedAt) {
        forcedAt = el;
        await ev(() => {
          const g = window.__game;
          window.__botForce();
          if (!g.camp)
            for (const e of g.enemies)
              if (!e.dead && e.team !== 'player')
                e.takeDamage(Math.max(1, e.hp) * 4 + 1000, 0, g.player, e.center());
        });
      }
      if (forcedAt && el > forcedAt + 40) {
        // 走不到出口：直接站進去
        await ev(() => {
          const g = window.__game,
            c = g.camp;
          // 還有敵人活著（第一次強制清除時正好無敵：潛航、拉回虛空的無敵時間…）：再強制一次
          if (c && !c.cleared && g.enemies.some((e) => !e.dead && e.team !== 'player')) window.__botForce();
          // 空域：機體一直以巡航速度飛，傳送過去下一格就飛走了（自動玩家不會懸停）→ 直接走進出口
          if (c && c.exits && c.exits.length && g.airMode && g.player) {
            g.campLeave(c.exits[window.__bot.exit || 0] || c.exits[0]);
            return;
          }
          if (c && c.exits && c.exits.length) {
            // 同一個出口傳送 3 次還沒離開（出口在障礙物裡、被推出去）：換下一個出口，記下來
            const B = window.__bot;
            // bot 還沒選出口時定成要傳送的這一個（不然 bot 之後選了另一個，會在站滿之前把機體開走）
            if (B.exit == null || !c.exits[B.exit]) B.exit = 0;
            B.exTry = (B.exTry || 0) + 1;
            if (B.exTry % 3 === 0 && c.exits.length > 1) {
              const e0 = c.exits[B.exit || 0];
              const p = g.player;
              if (p && e0)
                (window.__exBad = window.__exBad || []).push(
                  `${g.world.themeKey} 出口 ${B.exit || 0}：玩家在水平 ${Math.round(Math.hypot(p.pos.x - e0.pos.x, p.pos.z - e0.pos.z))} m、高低差 ${Math.round(p.pos.y - e0.pos.y)} m（出口 y ${Math.round(e0.pos.y)}、地面 ${Math.round(g.world.groundAt ? g.world.groundAt(e0.pos.x, e0.pos.z, e0.pos.y + 30) : NaN)}${g.world.isVoid && g.world.isVoid(e0.pos.x, e0.pos.z) ? '、虛空' : ''}）`,
                );
              B.exit = ((B.exit || 0) + 1) % c.exits.length;
            }
            const e = c.exits[B.exit || 0] || c.exits[0];
            if (g.player) g.player.pos.set(e.pos.x, e.pos.y + 0.5, e.pos.z);
          } else if (c && !c.cleared) g.campCleared();
          else if (g.lv && !g.lv.ending) {
            // 自訂關卡：站進看得到的出口；沒有出口時照「下一段或通關」
            const ex = Object.values(g.lv.vis || {}).find(
              (v) => v.m && v.m.k === 'exit' && (!v.mesh || v.mesh.visible !== false),
            );
            if (ex && !window.__lvExitTried) {
              window.__lvExitTried = 1;
              if (g.player) g.player.pos.set(ex.pos.x, ex.pos.y + 0.5, ex.pos.z);
            } else g.lvNextOrWin();
          }
        });
      }
      if (forcedAt && el > forcedAt + 120) {
        const dg = await ev(() => {
          const g = window.__game,
            c = g.camp,
            p = g.player;
          const r = (v) => (v ? [v.x, v.y, v.z].map((n) => Math.round(n)).join(',') : '-');
          return {
            cleared: c && c.cleared,
            exits: c && c.exits ? c.exits.map((e) => r(e.pos)) : [],
            p: r(p && p.pos),
            pdead: p && p.dead,
            block: g.campBlockClear ? g.campBlockClear() : '?',
            foes: g.enemies
              .filter((e) => !e.dead && e.team !== 'player')
              .slice(0, 6)
              .map(
                (e) =>
                  `${e.name || e.etype || e.ai}:${Math.round(e.hp)}@${r(e.pos)}${e.guardOf ? 'G' : ''}${e.decoy ? 'D' : ''}`,
              ),
            wp: !!g.wavePend,
            waves: (g.waves || []).length,
            exT: c && c.exits ? c.exits.map((e) => +(e.t || 0).toFixed(2)) : [],
            hold: c && c.hint,
            ctime: c && +c.time.toFixed(1),
            mt: +(g.missionT || 0).toFixed(1),
            warm: !!g.warmBusy,
            st: g.state,
            pd: p && p.downed,
            ts: g.timeScale,
            hs: g.fx && g.fx.hitStop,
            pumpDt: g.pumpDt,
            pnull: (window.__pnull || []).slice(-2),
            exBad: (window.__exBad || []).slice(-3),
            segType: g.campSegType && g.campSegType(),
            nSegs: c && g.campSortie().segs.length,
            seg: c && c.seg,
            // 自己跑一格 campTick：有例外就記下來，再看出口計時有沒有動
            tick: (() => {
              try {
                const t0 = c.exits.map((e) => e.t || 0);
                g.campTick(0.1);
                return (
                  'ok ' +
                  (g.camp ? g.camp.exits.map((e, i) => +((e.t || 0) - t0[i]).toFixed(2)).join('/') : 'left')
                );
              } catch (er) {
                return 'ERR ' + String(er && er.stack).slice(0, 400);
              }
            })(),
          };
        }).catch((e) => ({ err: String(e) }));
        // 主迴圈裡實際的 campStand：記下最近幾次的參數（手動跑一格會動、主迴圈卻不動的調查）
        await ev(() => {
          const g = window.__game;
          window.__cs = [];
          const orig = g.campStand;
          g.campStand = function (o, dt, r, reset) {
            const p = this.player;
            const ret = orig.call(this, o, dt, r, reset);
            if (window.__cs.length < 400 && o && o.group && this.camp && this.camp.exits.includes(o))
              window.__cs.push(
                [
                  this.camp.exits.indexOf(o),
                  +dt.toFixed(3),
                  ret ? 1 : 0,
                  +(o.t || 0).toFixed(2),
                  Math.round(p.pos.x - o.pos.x),
                  Math.round(p.pos.y - o.pos.y),
                  Math.round(p.pos.z - o.pos.z),
                ].join(' '),
              );
            return ret;
          };
          window.__csRestore = () => (g.campStand = orig);
        }).catch(() => {});
        await sleep(1500);
        const dg2 = await ev(() => {
          const g = window.__game;
          const r = {
            ctime: g.camp && +g.camp.time.toFixed(1),
            mt: +(g.missionT || 0).toFixed(1),
            cs: (window.__cs || []).length,
            csLast: (window.__cs || []).slice(-6),
          };
          if (window.__csRestore) window.__csRestore();
          // 最後的手段：直接走進出口（記在報告的發現清單）
          const c = g.camp;
          if (c && c.exits && c.exits.length && g.player) {
            g.campLeave(c.exits[window.__bot.exit || 0] || c.exits[0]);
            r.forcedLeave = true;
          }
          return r;
        }).catch((e) => ({ err: String(e) }));
        dg.after = dg2;
        note(`${sid} 段 ${seg + 1}：強制清除後 2 分鐘還離不開（${endSt}）${JSON.stringify(dg)}`);
        if (dg.after && dg.after.forcedLeave) {
          endSt = await gstate();
          if (endSt !== 'play') break;
        }
        break;
      }
    }
    const b = await ev(() => ({
      tp: window.__bot.tp,
      forced: window.__bot.forced,
      log: window.__bot.log.slice(-5),
      exBad: (window.__exBad || []).splice(0),
    })).catch(() => ({}));
    if (b.exBad && b.exBad.length)
      note(`${sid} 段 ${seg + 1}：站不進的出口（被推出去）：${b.exBad.join('；')}`);
    rec.segs.push({
      seg: seg + 1,
      theme: meta.theme,
      type: meta.type,
      secs: Math.round((Date.now() - segT0) / 1000),
      forced: b.forced,
      tp: b.tp,
      end: endSt,
    });
    if (b.forced) log('forced', { sid, seg: seg + 1, type: meta.type, theme: meta.theme, tp: b.tp });
    if (endSt === 'play') {
      // 離不開：放棄這次出擊（之後會再試一次）
      await ev(() => {
        const g = window.__game;
        if (g.camp) g.campEnd(false, true);
        else if (g.lv) g.lvAbort();
        else g.abortMission && g.abortMission();
      });
    }
  }
  const info = await campInfo();
  rec.ok = opt.start ? /完成/.test(lastResult) : info.done.includes(sid);
  rec.result = lastResult;
  rec.secs = Math.round((Date.now() - t0) / 1000);
  rec.heap = await heapMb();
  state.sorties.push(rec);
  saveState();
  log('sortie-end', { sid, ok: rec.ok, secs: rec.secs, segs: rec.segs.length, heap: rec.heap, end: rec.end });
  return rec;
}

// ---------- 功能步驟（scripts/full-play-features.js） ----------
async function runFeatures(phase) {
  delete require.cache[require.resolve('./full-play-features')];
  let F;
  try {
    F = require('./full-play-features');
  } catch (e) {
    note('功能檔載入失敗：' + e.message);
    return;
  }
  const info = await campInfo();
  for (const f of F.FEATURES) {
    const key = f.id;
    if (state.feats[key] && state.feats[key].ok !== undefined && !f.repeat) continue;
    if (!f.when(info, phase, state)) continue;
    where = `功能 ${f.name}`;
    state.n++;
    log('feature', { id: key, name: f.name });
    const t0 = Date.now();
    const r = { name: f.name, t: stamp(), cyc: info.cycle, at: state.sorties.length };
    try {
      const out = await Promise.race([
        f.run({ page, ev, sleep, shot, until, settleMenus, gstate, note, log, info, state, runSortie, DMG }),
        sleep((f.timeout || 600) * 1000).then(() => {
          throw new Error(`逾時（${f.timeout || 600} 秒）`);
        }),
      ]);
      r.ok = out ? out.ok !== false : true;
      r.detail = out && out.detail;
      r.checks = out && out.checks;
    } catch (e) {
      r.ok = false;
      r.detail = String(e && e.message).slice(0, 500);
      await shot(`fail-${key}`);
    }
    r.secs = Math.round((Date.now() - t0) / 1000);
    state.feats[key] = r;
    saveState();
    log('feature-end', { id: key, ok: r.ok, secs: r.secs, detail: r.detail });
    // 回到作戰室
    const st = await settleMenus(5 * 60000);
    if (st !== 'hub') {
      await ev(() => {
        const g = window.__game;
        if (g.state === 'play' || g.state === 'ending') {
          if (g.tut) g.tutExit(false);
          else if (g.range) g.rangeExit();
          else if (g.camp) g.campEnd(false, true);
          else g.clearMission();
        }
      }).catch(() => {});
      await settleMenus(60000);
      await ev(() => window.__game.state !== 'hub' && window.__game.openHub()).catch(() => {});
      await settleMenus(5 * 60000);
    }
    writeReport();
  }
}

// ---------- 報告 ----------
function writeReport() {
  const L = [];
  const mins = Math.round((Date.now() - state.t0) / 60000);
  const so = state.sorties;
  const okN = so.filter((s) => s.ok).length;
  const fe = Object.entries(state.feats);
  const errs = Object.values(state.errs).sort((a, b) => b.n - a.n);
  L.push(`# 完整遊玩測試（三個周目）`, '');
  L.push(
    `開始 ${new Date(state.t0).toLocaleString('zh-TW')}　已跑 ${Math.floor(mins / 60)} 小時 ${mins % 60} 分　啟動 ${state.runs} 次`,
    '',
  );
  L.push(
    `- 出擊：${so.length} 次，完成 ${okN}；區段 ${so.reduce((a, s) => a + s.segs.length, 0)} 段（逾時強制清除 ${so.reduce((a, s) => a + s.segs.filter((g) => g.forced).length, 0)} 段）`,
  );
  L.push(
    `- 功能：${fe.length} 項，通過 ${fe.filter(([, r]) => r.ok).length}、失敗 ${fe.filter(([, r]) => !r.ok).length}`,
  );
  L.push(`- 頁面錯誤：${errs.length} 種（共 ${errs.reduce((a, e) => a + e.n, 0)} 次）`);
  if (state.final) L.push(`- 結束：${state.final}`);
  L.push('');
  if (state.notes.length) {
    L.push('## 需要注意的事', '');
    for (const n of state.notes) L.push(`- ${n.t} ${n.msg}`);
    L.push('');
  }
  if (errs.length) {
    L.push('## 頁面錯誤（同樣的訊息合併）', '');
    for (const e of errs) {
      L.push(
        `- **${e.kind}** ×${e.n}　第一次：${e.first}（${e.t}）　最後：${e.last}`,
        `  - ${e.msg.replace(/\n/g, ' ')}`,
      );
      if (e.stack)
        L.push(
          '  ```',
          ...e.stack
            .split('\n')
            .slice(0, 6)
            .map((s) => '  ' + s),
          '  ```',
        );
    }
    L.push('');
  }
  L.push('## 功能', '', '| 功能 | 周目 | 結果 | 秒 | 說明 |', '|---|---|---|---|---|');
  for (const [, r] of fe)
    L.push(
      `| ${r.name} | ${r.cyc} | ${r.ok ? '✓' : '✗'} | ${r.secs} | ${String(r.detail || '')
        .replace(/\|/g, '／')
        .replace(/\n/g, ' ')} |`,
    );
  for (const [, r] of fe)
    if (r.checks && r.checks.some((c) => !c.ok)) {
      L.push('', `### ${r.name} 沒過的檢查`, '');
      for (const c of r.checks.filter((c) => !c.ok)) L.push(`- ${c.msg}`);
    }
  L.push(
    '',
    '## 出擊',
    '',
    '| # | 周目 | 出擊 | 結果 | 段 | 分鐘 | 強制清除 | 瞬移 | 測試 | heap MB |',
    '|---|---|---|---|---|---|---|---|---|---|',
  );
  so.forEach((s, i) =>
    L.push(
      `| ${i + 1} | ${s.cyc} | ${s.sid} | ${s.ok ? '✓' : '✗ ' + (s.end || '')} | ${s.segs.length} | ${(s.secs / 60).toFixed(1)} | ${s.segs.filter((g) => g.forced).length} | ${s.segs.reduce((a, g) => a + (g.tp || 0), 0)} | ${s.opt.join('、')} | ${s.heap || ''} |`,
    ),
  );
  L.push('', '## 每一段', '');
  for (const s of so)
    L.push(
      `- ${s.cyc}／${s.sid}：` +
        s.segs
          .map(
            (g) =>
              `${g.seg} ${g.theme} ${g.type} ${g.secs}s${g.forced ? '⚠' : ''}${g.end !== 'leaving' && g.end !== 'camptrans' && g.end !== 'result' ? '(' + g.end + ')' : ''}`,
          )
          .join('、'),
    );
  fs.writeFileSync(path.join(OUT, 'report.md'), L.join('\n') + '\n');
}

// ---------- 主程式 ----------
(async () => {
  const { SORTIES } = await import(
    require('url').pathToFileURL(path.join(ROOT, 'src/data/campaign.js')).href
  );
  SO = {};
  for (const [k, v] of Object.entries(SORTIES))
    SO[k] = { ch: v.chapter, n: v.segs.length, final: v.segs.some((g) => g.choice === 'c6') };
  await openBrowser();
  let reloads = 0;
  for (let loop = 0; loop < 400; loop++) {
    // 每次出擊之後重新載入（和玩家關掉遊戲再開一樣，也檢查存檔），分頁當掉時也重開
    await openPage();
    await page.evaluate(
      botInstall.toString().replace(/^function botInstall/, 'window.__botInstall = function'),
    );
    await page.evaluate(botForce.toString().replace(/^function botForce/, 'window.__botForce = function'));
    where = '作戰室';
    let st = await enterHub();
    if (st === 'epilogue') {
      // 上一次停在結局畫面
      st = await handleEpilogue();
      if (st === 'done') break;
    }
    if (st !== 'hub') {
      note(`進不了作戰室（${st}），重新載入`);
      if (++reloads > 5) break;
      continue;
    }
    const info = await campInfo();
    // 進行中的出擊（上一次中斷）：從紀錄點接回
    if (info.sortie) {
      note(`接回中斷的出擊 ${info.sortie.sid}（區段 ${info.sortie.seg + 1}）`);
      await ev(() => window.__game.campResume());
      await runSortieResume(info.sortie.sid);
      continue;
    }
    await runFeatures('hub');
    const list = await openSorties();
    if (!list.length) {
      // 終章打完了但結局畫面沒看到（從紀錄點接回的出擊結束後重新載入了）：從作戰室打開這個周目的結局
      const ek = await ev(() => {
        const st = window.__game.campStory();
        const k = st.choices && st.choices.c6;
        if (k) window.__game.openEpilogue(k);
        return k || null;
      });
      if (ek) {
        note(`第 ${info.cycle} 周目的委託都完成了：打開結局（${ek}）`);
        const r = await handleEpilogue();
        if (r === 'done') break;
        continue;
      }
      note(`第 ${info.cycle} 周目沒有可以接的委託，結束`);
      break;
    }
    const nonFinal = list.filter((s) => !s.final).sort((a, b) => a.ch - b.ch || a.sid.localeCompare(b.sid));
    const pick = nonFinal[0] || list[0];
    const tries = (state.tries[`${info.cycle}:${pick.sid}`] =
      (state.tries[`${info.cycle}:${pick.sid}`] || 0) + 1);
    if (tries > 2) {
      note(`${pick.sid} 打了兩次都沒完成，標成完成跳過`);
      await ev((sid) => {
        const g = window.__game;
        g.campStory().done[sid] = 1;
        g.writeSave();
      }, pick.sid);
      continue;
    }
    // 出擊中的測試：依第幾次出擊輪流
    const k = state.sorties.length;
    const opt = { view: k % 7 === 1, garage: k % 5 === 2, death: k % 11 === 3, retreat: k % 13 === 5 };
    let rec;
    try {
      rec = await runSortie(pick.sid, opt);
    } catch (e) {
      // 測試程式自己在出擊中出錯：記下來，重新載入頁面接著跑（紀錄點還在就從那裡接回）
      note(`${pick.sid}：測試程式出錯，重新載入後繼續：${String(e && e.message).slice(0, 300)}`);
      await shot(`err-${pick.sid}`).catch(() => {});
      rec = { end: 'error' };
    }
    writeReport();
    if (rec.end === 'epilogue') {
      const r = await handleEpilogue();
      if (r === 'done') break;
    }
  }
  state.final = state.final || '主程式結束';
  saveState();
  writeReport();
  await ctx.close();
  console.log('報告：' + path.join(OUT, 'report.md'));
})().catch((e) => {
  note('主程式出錯：' + (e && e.stack));
  writeReport();
  process.exit(1);
});

// 中斷的出擊接回（紀錄點的轉場畫面開始）
async function runSortieResume(sid) {
  return runSortie(sid, { resumeOnly: true });
}

// 結局：第 1、2 周目開始下一周目，第 3 周目結束
async function handleEpilogue() {
  const info = await campInfo();
  await sleep(4000);
  await shot(`epilogue-c${info.cycle}`);
  const ep = await ev(() => ({
    title: document.getElementById('epTitle').textContent,
    seen: document.getElementById('epSeen').textContent,
    coda: !!document.querySelector('#epLines .epCoda'),
    next: document.getElementById('btnEpNext').style.display !== 'none',
  }));
  log('epilogue', { cycle: info.cycle, ...ep, mem: info.mem, truth: info.truth });
  state.endingsSeen = (state.endingsSeen || []).concat([{ cycle: info.cycle, ...ep, mem: info.mem }]);
  saveState();
  // 結局後再跑一次功能（周目結束時的檢查）
  if (info.cycle >= 3) {
    state.final = `第 3 周目完成：${ep.title}（${ep.seen}${ep.coda ? '，真結局的結尾' : ''}）`;
    saveState();
    await ev(() => window.__game.epilogueBack());
    await settleMenus();
    await runFeatures('end');
    return 'done';
  }
  await ev(() => document.getElementById('btnEpNext').click());
  await sleep(1500);
  const st = await settleMenus();
  note(`開始第 ${info.cycle + 1} 周目（${st}）`);
  return st;
}
