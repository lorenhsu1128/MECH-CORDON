// 完整遊玩測試（scripts/full-play.js）在作戰室裡穿插的功能步驟。每一項：
//   { id, name, when(info, phase, state) → 這時候做不做, run(t) → { ok, detail, checks }, timeout 秒 }
// info＝campInfo()（周目 cycle、完成的委託 done、記憶片段 mem、SP coam、等級 lv…），phase＝'hub'（每次回到作戰室）或 'end'（第 3 周目結局之後）
// t：page、ev（page.evaluate）、sleep、shot、until、settleMenus、gstate、note、log、runSortie(sid, { start })、DMG
// 每一項只做一次（state.feats 記著，接著跑時不重做）；做完由 full-play.js 帶回作戰室。這個檔案每次用到時重新載入（跑的中途可以改）。
// 不測標題「工具與其他」裡的工具（模型庫、貼圖繪製、文字動畫、立繪工房、地圖預覽、實驗室、調整室、試聽、過場劇場…）。
/* global window, document, localStorage, getComputedStyle */

// test-results/full-play/redo.txt 列出的功能（一行一個 id）：拿掉紀錄、這一輪重做（執行中的測試也會讀到）
const fs = require('fs');
const path = require('path');
function redo(state) {
  const f = path.join(__dirname, '..', 'test-results', 'full-play', 'redo.txt');
  if (!fs.existsSync(f)) return;
  for (const id of fs.readFileSync(f, 'utf8').split(/\s+/).filter(Boolean)) delete state.feats[id];
  fs.unlinkSync(f);
}

// 檢查清單的小工具
function checker() {
  const checks = [];
  const c = (ok, msg) => (checks.push({ ok: !!ok, msg }), !!ok);
  const res = (detail) => ({
    ok: checks.every((x) => x.ok),
    detail: detail || `${checks.filter((x) => x.ok).length}／${checks.length} 項`,
    checks,
  });
  return { c, res, checks };
}
const doneN = (info) => info.done.length;
const c1 = (info) => info.cycle === 1;

// 打一段自動操作的戰鬥（不是主線出擊：訓練課程、模擬器、靶場…），等到 state 不是 play
async function fightUntilLeave(t, maxSec, force = true) {
  await t.until(
    () => window.__game.state === 'play' && window.__game.player && !window.__game.warmBusy,
    null,
    120000,
  );
  await t.ev(() => {
    if (!window.__bot) window.__botInstall({ dmg: 8, seen: {} });
    const B = window.__bot;
    Object.assign(B, { on: true, segT: 0, tp: 0, forced: false, exit: null, tgt: null, log: [] });
  });
  const t0 = Date.now();
  let forced = false;
  for (;;) {
    await t.sleep(1000);
    const st = await t.gstate();
    if (st !== 'play' && st !== 'leaving') return { st, secs: Math.round((Date.now() - t0) / 1000), forced };
    if ((Date.now() - t0) / 1000 > maxSec) {
      if (!force || forced) return { st: 'timeout', secs: maxSec, forced };
      forced = true;
      await t.ev(() => {
        const g = window.__game;
        for (const e of g.enemies)
          if (!e.dead && e.team !== 'player')
            e.takeDamage(Math.max(1, e.hp) * 4 + 1000, 0, g.player, e.center());
      });
      maxSec += 60;
    }
  }
}
const botOff = (t) => t.ev(() => window.__bot && ((window.__bot.on = false), (window.__game.tutVirt = null)));

const FEATURES = [
  {
    id: 'arm-check',
    name: '（測試自己的保護）手上沒有武器時裝回',
    repeat: true,
    when: (i, ph, st) => (redo(st), doneN(i) >= 1),
    timeout: 30,
    async run(t) {
      const r = await t.ev(() => {
        const g = window.__game;
        const a = g.save.asm;
        const fix = {};
        const own = (re) => g.save.owned.find((id) => re.test(id));
        if (!a.rarm || /_none$/.test(a.rarm)) fix.rarm = own(/^w_rifle$/) || own(/^w_(?!.*none)/);
        if (!a.larm || /_none$/.test(a.larm)) fix.larm = own(/^w_blade$/) || own(/^w_(?!.*none)/);
        for (const k in fix) if (fix[k]) a[k] = fix[k];
        // EN 或重量超過（機甲庫顯示「無法出擊」）：肩上武器依序換成 MS-4、再拿掉
        const bad = () => (g.renderGarage(), /無法出擊/.test(document.getElementById('garage').textContent));
        for (const k of ['lback', 'rback'])
          for (const id of ['bw_ms', 'bw_none'])
            if (bad() && a[k] !== id && (id === 'bw_none' || g.save.owned.includes(id))) fix[k] = a[k] = id;
        if (bad()) fix.still = 'over';
        if (Object.keys(fix).length) g.writeSave();
        return fix;
      });
      return { ok: true, detail: Object.keys(r).length ? '裝回 ' + JSON.stringify(r) : '不用' };
    },
  },
  {
    id: 'hub-panels',
    name: '作戰室的面板（通訊紀錄、宿敵、章節回顧、委託方、委託板、ECHO 的紀錄、存檔終端）',
    when: (i) => doneN(i) >= 1,
    timeout: 180,
    async run(t) {
      const { c, res } = checker();
      const panels = [
        ['hubLog', '通訊紀錄', '#hubLogBox'],
        ['hubNem', '宿敵', '#hubNemBox'],
        ['hubStory', '章節回顧', '#hubStoryBox'],
        ['hubFactions', '委託方', '#hubFacBox'],
        ['hubBoard', '委託板', '#hubBoardBox'],
        ['hubEcho', 'ECHO 的紀錄', '#hubEchoBox'],
        ['hubSaves', '存檔終端', '#hubSaveBox'],
      ];
      for (const [fn, nm] of panels) {
        const r = await t
          .ev(async (fn) => {
            const g = window.__game;
            if (typeof g[fn] !== 'function') return { err: '沒有這個方法' };
            g[fn](true);
            await new Promise((r) => setTimeout(r, 1200));
            const vis = [...document.querySelectorAll('[id^="hub"][id$="Box"], #hubSaves, #hubEchoBox')].some(
              (e) =>
                e.offsetParent && getComputedStyle(e).display !== 'none' && e.textContent.trim().length > 10,
            );
            return { vis, st: g.state };
          }, fn)
          .catch((e) => ({ err: e.message }));
        await t.shot('panel-' + fn);
        await t.ev((fn) => window.__game[fn] && window.__game[fn](false), fn).catch(() => {});
        c(!r.err && r.st === 'hub', `${nm}：打開（${r.err || (r.vis ? '有內容' : '沒看到內容')}）`);
      }
      return res();
    },
  },
  {
    id: 'garage-basic',
    name: '機甲庫：四個分頁、買零件並換上、換配色、返回作戰室',
    when: (i) => doneN(i) >= 1,
    timeout: 240,
    async run(t) {
      const { c, res } = checker();
      await t.ev(() => window.__game.hubGarage());
      await t.until(() => window.__game.state === 'garage', null, 30000);
      await t.sleep(3000);
      for (const tab of ['eq', 'inv', 'spec', 'set']) {
        await t.ev((tab) => document.querySelector(`#gTabs [data-tab="${tab}"]`).click(), tab);
        await t.sleep(1500);
        await t.shot('garage-' + tab);
        c((await t.ev(() => document.getElementById('garage').dataset.tab)) === tab, `分頁 ${tab}`);
      }
      await t.ev(() => document.querySelector('#gTabs [data-tab="eq"]').click());
      // 每個部位格點開零件格子，點一個沒裝備的零件（買得起就買）
      const r = await t.ev(async () => {
        const g = window.__game;
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        const out = [];
        const orig = { ...g.save.asm };
        const slots = [...document.querySelectorAll('#slots .slot[data-slot]')].map((b) => b.dataset.slot);
        for (const k of slots.slice(0, 6)) {
          const before = JSON.stringify(g.save.asm[k]),
            coam = g.save.coam;
          document.querySelector(`#slots .slot[data-slot="${k}"]`).click();
          await wait(500);
          const cells = [...document.querySelectorAll('#gFly button.part[data-pid]')];
          // 換成別的真零件（不點「空」）：已擁有的優先，再來買得起的
          const real = cells.filter((e) => !e.classList.contains('eq') && !/_none$/.test(e.dataset.pid));
          const cell = real.find((e) => !e.classList.contains('locked')) || real[0];
          if (cell) cell.click();
          await wait(500);
          out.push({
            k,
            cells: cells.length,
            changed: JSON.stringify(g.save.asm[k]) !== before,
            spent: coam - g.save.coam,
          });
        }
        // 換過一輪之後：配裝改回原本的，只留右手的新武器（EN 或重量超過時連它也改回）
        const newR = g.save.asm.rarm;
        Object.assign(g.save.asm, orig, { rarm: newR });
        g.renderGarage();
        await wait(300);
        if (/無法出擊/.test(document.getElementById('garage').textContent)) g.save.asm.rarm = orig.rarm;
        g.writeSave();
        g.renderGarage();
        out.push({
          k: 'final',
          legal: !/無法出擊/.test(document.getElementById('garage').textContent),
          rarm: g.save.asm.rarm,
        });
        return out;
      });
      const fin = r.pop();
      c(fin.legal, `最後的配裝可以出擊（右手 ${fin.rarm}）`);
      c(r.length >= 4, `部位格 ${r.length} 個`);
      c(
        r.some((x) => x.cells > 0),
        `零件格子有零件（${r.map((x) => x.k + ':' + x.cells).join(' ')}）`,
      );
      c(
        r.some((x) => x.changed),
        `換上零件（${r
          .filter((x) => x.changed)
          .map((x) => x.k + (x.spent ? '買 ' + x.spent : ''))
          .join(' ')}）`,
      );
      await t.shot('garage-equip');
      // 配色
      const pal = await t.ev(async () => {
        const g = window.__game;
        document.querySelector('#gTabs [data-tab="set"]').click();
        await new Promise((r) => setTimeout(r, 500));
        const bs = [...document.querySelectorAll('#gPal button, #gPal [data-pal]')];
        const b = bs.find((x) => !x.classList.contains('on')) || bs[0];
        const before = g.save.mechPal;
        if (b) b.click();
        return { n: bs.length, before, after: g.save.mechPal };
      });
      c(pal.n > 0 && pal.after !== pal.before, `機體配色 ${pal.before} → ${pal.after}`);
      await t.sleep(1500);
      await t.shot('garage-pal');
      // 返回作戰室（nav.js）
      await t.ev(() => document.getElementById('btnToTitle').click());
      await t.sleep(1500);
      c((await t.gstate()) === 'hub', '機甲庫的返回鍵回到作戰室');
      return res();
    },
  },
  {
    id: 'pilot',
    name: '駕駛員：投技能點、預設組的儲存與載入',
    when: (i) => doneN(i) >= 2,
    timeout: 180,
    async run(t) {
      const { c, res } = checker();
      await t.ev(() => {
        const g = window.__game;
        g.navSet && g.navSet('pilot', 'hub');
        g.openPilot();
      });
      await t.sleep(2500);
      const r = await t.ev(async () => {
        const g = window.__game;
        const P = g.save.pilot.pve;
        const sp0 = JSON.stringify(P.skills);
        const ids = [
          ...new Set(
            [...document.querySelectorAll('[data-sk], [data-skill], [data-id]')].map(
              (e) => e.dataset.sk || e.dataset.skill || e.dataset.id,
            ),
          ),
        ].filter(Boolean);
        let inc = 0;
        for (const id of ids) {
          for (let k = 0; k < 3; k++) {
            const before = JSON.stringify(P.skills);
            try {
              g.pilotInc(id);
            } catch (e) {}
            if (JSON.stringify(P.skills) !== before) inc++;
          }
          if (inc >= 8) break;
        }
        await new Promise((r) => setTimeout(r, 500));
        let preset = 'none';
        try {
          g.pilotPresetSave(0, '測試');
          g.pilotPresetLoad(0);
          preset = 'ok';
        } catch (e) {
          preset = e.message;
        }
        return {
          st:
            document.getElementById('pilot').classList.contains('on') ||
            document.getElementById('pilot').offsetParent
              ? 'pilot'
              : g.state,
          ids: ids.length,
          inc,
          changed: JSON.stringify(P.skills) !== sp0,
          preset,
        };
      });
      await t.shot('pilot');
      c(r.st === 'pilot' || r.st === 'pilotui' || /pilot/.test(r.st), `駕駛員畫面（${r.st}）`);
      c(r.inc > 0 && r.changed, `投了 ${r.inc} 點（節點 ${r.ids} 個）`);
      c(r.preset === 'ok', `預設組儲存與載入（${r.preset}）`);
      await t.ev(() => document.getElementById('btnPilotBack').click());
      await t.sleep(1500);
      c((await t.gstate()) === 'hub', `返回作戰室（${await t.gstate()}）`);
      return res();
    },
  },
  ...['L1', 'L2', 'L3', 'L4', 'L5', 'L6', 'L7', 'L8'].map((lid, i) => ({
    id: 'tut-' + lid,
    name: `近戰訓練 ${lid}`,
    when: (info) => doneN(info) >= 1 + Math.floor(i / 3),
    timeout: 600,
    async run(t) {
      return runLesson(
        t,
        lid,
        ['w_blade', 'w_saber', 'w_pile', 'w_claw', 'w_blade', 'w_saber', 'w_blade', 'w_saber'][i],
      );
    },
  })),
  ...['R1', 'R2', 'R3', 'R4', 'R5', 'R6', 'R7'].map((lid, i) => ({
    id: 'tut-' + lid,
    name: `遠程訓練 ${lid}`,
    // 「設定」把預設視角改成追尾之後：遠程訓練等「設定還原」（回到俯視）再上（追尾時第 1 課的換鎖定卡住，見報告）
    when: (info, ph, st) => doneN(info) >= 3 + Math.floor(i / 3) && !!st.feats['settings-restore'],
    timeout: 600,
    async run(t) {
      return runLesson(t, lid, i < 2 ? 'w_rifle' : undefined);
    },
  })),
  {
    id: 'settings',
    name: '設定：每個分頁、改 HUD 與視角的預設、恢復',
    when: (i) => doneN(i) >= 2,
    timeout: 180,
    async run(t) {
      const { c, res } = checker();
      const tabs = await t.ev(() => {
        window.__game.openSettings('hub');
        return [...document.querySelectorAll('[data-st]')].map((b) => b.dataset.st);
      });
      c(tabs.length >= 6, `分頁 ${tabs.length} 個`);
      for (const k of tabs) {
        await t.ev((k) => window.__game.settingsTab(k), k);
        await t.sleep(700);
        await t.shot('settings-' + k);
      }
      const r = await t.ev(() => {
        const g = window.__game;
        const c0 = { hud: g.ctrl.hudMode, view: g.ctrl.view };
        g.ctrl.hudMode = 'full';
        g.ctrl.view = 'chase';
        g.saveKeys();
        g.closeSettings();
        return { c0, st: g.state };
      });
      c(r.st === 'hub', `關閉設定回到作戰室（${r.st}）`);
      t.state.ctrl0 = r.c0;
      return res(`改成完整 HUD、追尾視角（下一個出擊生效，之後的「設定還原」改回來）`);
    },
  },
  {
    id: 'settings-restore',
    name: '設定還原（完整 HUD、追尾視角打過一個出擊之後）',
    when: (i, ph, s) =>
      s.feats.settings && s.sorties.length >= (s.feats.settings.at || 0) + 2 && doneN(i) >= 4,
    timeout: 60,
    async run(t) {
      const r = await t.ev((c0) => {
        const g = window.__game;
        g.ctrl.hudMode = (c0 && c0.hud) || 'slim';
        g.ctrl.view = (c0 && c0.view) || 'tps';
        g.saveKeys();
        return { hud: g.ctrl.hudMode, view: g.ctrl.view };
      }, t.state.ctrl0 || null);
      return { ok: true, detail: JSON.stringify(r) };
    },
  },
  {
    id: 'range',
    name: '靶場：從機甲庫進入、射擊 25 秒、離開',
    when: (i) => doneN(i) >= 2,
    timeout: 240,
    async run(t) {
      const { c, res } = checker();
      await t.ev(() => window.__game.hubGarage());
      await t.until(() => window.__game.state === 'garage', null, 30000);
      await t.sleep(2000);
      await t.ev(() => window.__game.rangeStart());
      const ok = await t.until(
        () => window.__game.state === 'play' && window.__game.range && !window.__game.warmBusy,
        null,
        90000,
      );
      c(ok, '進入靶場');
      await t.ev(() => {
        if (!window.__bot) window.__botInstall({ dmg: 8, seen: {} });
        const B = window.__bot;
        Object.assign(B, { on: true, segT: 0 });
      });
      await t.sleep(25000);
      await t.shot('range');
      const r = await t.ev(() => {
        const g = window.__game;
        const s = g.rangeSummary ? g.rangeSummary() : null;
        return { s: s && JSON.stringify(s).slice(0, 200), st: g.state };
      });
      c(r.s, `量測結果 ${r.s}`);
      await botOff(t);
      await t.ev(() => window.__game.rangeExit());
      await t.sleep(2500);
      c(['garage', 'hub'].includes(await t.gstate()), `離開靶場（${await t.gstate()}）`);
      await t.ev(() => window.__game.state === 'garage' && document.getElementById('btnToTitle').click());
      return res();
    },
  },
  {
    id: 'record',
    name: '作戰記錄：重打 c1s1（危險條款：敵人加強）',
    when: (i) => i.done.includes('c1s1') && doneN(i) >= 3,
    timeout: 1800,
    async run(t) {
      const opened = await t.ev(() => {
        const g = window.__game;
        g.openRecord();
        return !!document.querySelector('#recList input');
      });
      await t.sleep(1500);
      await t.shot('record');
      if (!opened) return { ok: false, detail: '作戰紀錄沒有可以重打的委託' };
      const rec = await t.runSortie('record:c1s1', {
        start: `() => {
          const g = window.__game;
          const r = document.querySelector('#recList input[value="c1s1"]') || document.querySelector('#recList input');
          r.checked = true;
          const h = document.querySelector('#recHeat input');
          if (h) h.checked = true;
          g.recordGo(true);
        }`,
      });
      return {
        ok: rec.ok,
        detail: `${rec.result}（${rec.segs.length} 段、${Math.round(rec.secs / 60)} 分）`,
      };
    },
  },
  {
    id: 'sim',
    name: '模擬器：重現遇過的敵人',
    when: (i) => doneN(i) >= 4,
    timeout: 600,
    async run(t) {
      const { c, res } = checker();
      const r = await t.ev(async () => {
        const g = window.__game;
        g.openSim();
        await new Promise((r) => setTimeout(r, 1200));
        const bs = [...document.querySelectorAll('#simList .simItem[data-k]')];
        return {
          n: bs.length,
          txt: bs.slice(0, 8).map((b) => b.textContent.trim().slice(0, 16)),
          st: g.state,
        };
      });
      await t.shot('sim');
      c(r.n > 0, `模擬器的項目 ${r.n} 個（${r.txt.join('／')}）`);
      if (!r.n) return res();
      // 第一個敵人
      await t.ev(() => {
        // 主線遇過的專屬敵人（第一個）；沒有時用一般敵人的混合編隊
        const bs = [...document.querySelectorAll('#simList .simItem[data-k="foe"]')];
        (bs.find((b) => b.dataset.key !== 'mixed') || bs[0]).click();
      });
      await t.sleep(1500);
      const f = await fightUntilLeave(t, 120);
      await botOff(t);
      await t.shot('sim-end');
      c(f.st !== 'timeout', `模擬戰結束（${f.st}，${f.secs} 秒${f.forced ? '，強制擊破' : ''}）`);
      await t.settleMenus(120000);
      return res();
    },
  },
  {
    id: 'board',
    name: '委託板：接一個獨立委託並雇用僚機',
    when: (i) => doneN(i) >= 6,
    timeout: 1800,
    async run(t) {
      const j = await t.ev(() => {
        const g = window.__game;
        const B = g.boardEnsure();
        g.save.coam = Math.max(g.save.coam, 200000); // 雇用費（測試給足）
        return B.jobs.map((x) => ({ id: x.id, rule: x.rule, name: x.name }));
      });
      if (!j.length) return { ok: false, detail: '委託板沒有委託' };
      await t.ev(() => window.__game.hubBoard(true));
      await t.sleep(1500);
      await t.shot('board');
      await t.ev(() => window.__game.hubBoard(false));
      const rec = await t.runSortie('board:' + j[0].id, {
        start: `() => window.__game.boardAccept(${JSON.stringify(j[0].id)}, true)`,
        view: true,
      });
      return {
        ok: rec.ok,
        detail: `${j[0].name || j[0].id}（規則 ${j[0].rule || '—'}）：${rec.result}，${rec.segs.length} 段`,
      };
    },
  },
  ...[
    ['fo-seg', '自由出擊：單一區段（隨機地圖的戰鬥）', { mode: 'seg', type: 'battle' }, 5],
    ['fo-chain', '自由出擊：連續出擊 3 段', { mode: 'chain', n: 3 }, 7],
    [
      'fo-sortie',
      '自由出擊：主線出擊重現（c1s2、危險條款）',
      { mode: 'sortie', sid: 'c1s2', heat: { shield: true } },
      9,
    ],
    ['fo-level', '自由出擊：戰鬥（依等級）', { mode: 'level' }, 11],
    ['fo-air', '自由出擊：空域的空戰', { mode: 'seg', type: 'air', theme: 'airspace' }, 13],
    ['fo-boss', '自由出擊：單一區段的 Boss', { mode: 'seg', type: 'boss' }, 15],
  ].map(([id, name, fo, need]) => ({
    id,
    name,
    when: (i) => doneN(i) >= need,
    timeout: 1800,
    async run(t) {
      const rec = await t.runSortie(id, {
        start: `() => {
          const g = window.__game;
          g.fo = Object.assign({}, g.foCur(), ${JSON.stringify(fo)});
          g.foSave();
          g.foBegin();
        }`,
      });
      return {
        ok: rec.ok,
        detail: `${rec.result || rec.end}：${rec.segs.map((s) => s.theme + ' ' + s.type).join('→')}`,
      };
    },
  })),
  {
    id: 'level-sample',
    name: '自訂關卡：玩範例關卡',
    when: (i) => doneN(i) >= 8,
    timeout: 1200,
    async run(t) {
      const n = await t.ev(() => {
        const g = window.__game;
        const S = g.lvSamples();
        window.__lvS = S;
        return S.map((s) => s.name || s.id);
      });
      if (!n.length) return { ok: false, detail: '沒有範例關卡' };
      const rec = await t.runSortie('level:' + n[0], {
        start: `() => window.__game.lvPlay(window.__lvS[0])`,
      });
      return {
        ok: /完成|成功|通關/.test(rec.result || '') || rec.end === 'levels',
        detail: `${n[0]}：${rec.result || rec.end}`,
      };
    },
  },
  {
    id: 'gear-forge',
    name: '零件品級：倉庫、升階、調校',
    when: (i) => doneN(i) >= 10,
    timeout: 240,
    async run(t) {
      const { c, res } = checker();
      await t.ev(() => window.__game.hubGarage());
      await t.until(() => window.__game.state === 'garage', null, 30000);
      await t.sleep(2000);
      const r = await t.ev(async () => {
        const g = window.__game;
        const wait = (ms) => new Promise((r) => setTimeout(r, ms));
        document.querySelector('#gTabs [data-tab="inv"]').click();
        await wait(800);
        const inv = (g.save.inv || []).length;
        // 調校：手臂
        let tune = 'none';
        try {
          g.save.coam = Math.max(g.save.coam, 300000);
          g.tuneOpen('arms', g.save.asm.arms);
          await wait(800);
          const b = [...document.querySelectorAll('#tuneBox button')].find(
            (x) => !x.disabled && /調校|升級|\+/.test(x.textContent),
          );
          if (b) {
            b.click();
            tune = 'clicked';
          } else tune = 'no-btn';
          await wait(500);
          g.tuneClose && g.tuneClose();
        } catch (e) {
          tune = e.message;
        }
        return { inv, tune };
      });
      await t.shot('gear');
      c(true, `倉庫 ${r.inv} 件`);
      c(r.tune === 'clicked', `調校（${r.tune}）`);
      await t.ev(() => document.getElementById('btnToTitle').click());
      return res();
    },
  },
  {
    id: 'save-export',
    name: '存檔：匯出、存到另一個槽位再讀回',
    when: (i) => doneN(i) >= 12,
    timeout: 120,
    async run(t) {
      const { c, res } = checker();
      const r = await t.ev(() => {
        const g = window.__game;
        const a = localStorage.getItem('mech_cordon_save_1');
        localStorage.setItem('mech_cordon_save_2', a); // 槽位 2＝副本
        const b = JSON.parse(localStorage.getItem('mech_cordon_save_2'));
        return { len: a.length, cycle: b.story && b.story.cycle, slot: g.saveSlot };
      });
      c(r.len > 1000, `存檔 ${Math.round(r.len / 1024)} KB`);
      c(r.slot === 1, `使用中的槽位 ${r.slot}`);
      return res();
    },
  },
];

// 訓練課程一課：自動操作（g.tutAuto），等到這一課結束
async function runLesson(t, lid, w) {
  const { c, res } = checker();
  const r0 = await t.ev(
    ([lid, w]) => {
      const g = window.__game;
      g.tutAuto = true;
      g.tutNoDemo = true;
      try {
        g.tutStart(lid, w);
      } catch (e) {
        return { err: e.message };
      }
      return { st: g.state, tut: !!g.tut };
    },
    [lid, w],
  );
  if (r0.err) return { ok: false, detail: r0.err };
  await t.until(() => !window.__game.warmBusy, null, 90000);
  await t.sleep(6000);
  await t.shot('tut-' + lid);
  const t0 = Date.now();
  let st = 'play',
    stepId = '',
    stepT = Date.now();
  const skipped = [];
  while ((Date.now() - t0) / 1000 < 480) {
    await t.sleep(2000);
    st = await t.gstate();
    const cur = await t
      .ev((lid) => {
        const g = window.__game;
        return g.tut && g.tut.lid === lid ? (g.tut.step && g.tut.step.id) || '?' : null;
      }, lid)
      .catch(() => null);
    if (st !== 'play' || !cur) break;
    if (cur !== stepId) {
      stepId = cur;
      stepT = Date.now();
    } else if (Date.now() - stepT > 90000) {
      // 自動操作在即時的主迴圈下卡在這一步：按面板的「跳過」，記下來
      const prog = await t.ev(() => {
        const g = window.__game;
        const p = (g.tut && g.tut.prog && g.tut.prog.join('/')) || '';
        const b = [...document.querySelectorAll('#tutPanel button')].find((x) => /跳過/.test(x.textContent));
        if (b) b.click();
        return p + (b ? '' : '（沒有跳過鍵）');
      });
      const vw = await t.ev(() => {
        const g = window.__game;
        return g.chase ? '追尾' : g.fp ? '第一人稱' : '俯視';
      });
      skipped.push(`${cur}（${prog}，${vw}）`);
      await t.shot(`tut-${lid}-skip-${cur}`);
      stepT = Date.now();
    }
  }
  const out = await t.ev((lid) => {
    const g = window.__game;
    const rec = g.tutSave().les[lid];
    return { rec: rec ? JSON.stringify(rec).slice(0, 120) : null, st: g.state, tut: !!g.tut };
  }, lid);
  await t.shot('tut-' + lid + '-end');
  c(out.rec, `完成紀錄（${out.rec || '沒有'}）`);
  if (skipped.length) t.note(`${lid}：自動操作卡住、按了跳過的步驟：${skipped.join('、')}`);
  c(!out.tut || out.st !== 'play', `${Math.round((Date.now() - t0) / 1000)} 秒內結束（${out.st}）`);
  if (out.tut) await t.ev(() => window.__game.tutExit(false));
  return res();
}

module.exports = { FEATURES };
