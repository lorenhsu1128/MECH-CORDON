// Boss 的壓力量測（docs/boss-pressure-design.md 的 E）：每隻 Boss 在模擬器裡對三種不還手的自動玩家打一段時間，
//   tank   ＝坦克腳的重裝（AP 最高）、30 m 內慢慢橫移、太遠才靠近、不後退、不 QB 不跳：「不閃的坦克」多久會倒（TTK，秒）
//   circle ＝標準機在 30～55 m 繞圈、偶爾跳：承受的傷害（×AP／分鐘）
//   dodge  ＝標準機繞圈＋看到「!」就 QB、平常每 2～3 秒 QB：好不好閃（和 circle 比）
// 另外在玩家旁邊放一台不會被擊破的友軍：Boss 的目標是友軍的時間比例（目標＝一成）、友軍承受的傷害。
// 玩家每格補滿 AP、不會被擊破；前半段第一型態、後半段把 Boss 的 AP 設成 30% 進最終型態；換型態的雜兵移除。
// 主迴圈停住、以固定 dt 推進、不算繪。
//
//   node scripts/boss-pressure.js                         全部 36 隻 × 三種玩家
//   node scripts/boss-pressure.js --boss=beast_lion,gantry --modes=tank --seeds=2 --secs=60 --tag=now
//   node scripts/boss-pressure.js --part=1/3              分成三份（平行跑三個程序用；--merge=a,b,c 合併報告）
//
// 結果：test-results/boss-pressure/<tag>.json 與 <tag>.md。需要先 npm run build。
/* global window, THREE, localStorage */
const path = require('path');
const fs = require('fs');
const { launch } = require('./perf-lib');

const ROOT = path.join(__dirname, '..');
const OUTD = path.join(ROOT, 'test-results', 'boss-pressure');
const args = {};
for (const a of process.argv.slice(2)) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (m) args[m[1]] = m[2] === undefined ? true : m[2];
}
const TAG = args.tag || 'now';
const SECS = +(args.secs || 60);
const SEEDS = +(args.seeds || 3);
const MODES = (args.modes || 'tank,circle,dodge').split(',');
const DIST = args.dist ? path.resolve(args.dist) : path.join(ROOT, 'dist');
// 不閃的坦克的目標 TTK（秒，2026-12-02 使用者定案：刁鑽度 1 約 60 秒、8 約 25 秒）
const TTK_GOAL = (tier) => 60 - ((tier - 1) * 35) / 7;

// 刁鑽度與等級照 boss-bench.js（主線第一次出現的章）；機獸照 data/beasts.js 的 tier
const BOSSES = [
  ['artillery', 1, 5],
  ['worm', 1, 5],
  ['MONOLITH', 2, 6],
  ['railgun', 2, 7],
  ['heli', 2, 7],
  ['rampart', 2, 8],
  ['train', 2, 8],
  ['furnace', 3, 9],
  ['TETRARCH', 3, 10],
  ['phantom', 3, 11],
  ['ibis', 3, 11],
  ['spider', 4, 13],
  ['trinity', 4, 14],
  ['hunter', 4, 14],
  ['orbital', 4, 15],
  ['flagship', 5, 16],
  ['fortress', 5, 17],
  ['interceptor', 5, 17],
  ['duo', 5, 18],
  ['funnel', 6, 19],
  ['mirror', 6, 20],
  ['ARCHON', 6, 21],
  ['anvil', 7, 21],
  ['salamander', 7, 22],
  ['gantry', 7, 23],
  ['deckgun', 8, 24],
  ['reactor', 8, 25],
  ['sovereign', 8, 26],
  ['beast_scorpion', 1, 6],
  ['beast_turtle', 2, 8],
  ['beast_tiger', 3, 10],
  ['beast_gorilla', 4, 13],
  ['beast_raptor', 5, 16],
  ['beast_mantis', 6, 19],
  ['beast_bear', 7, 22],
  ['beast_lion', 8, 24],
].map(([kind, tier, L]) => ({ kind, tier, L }));
let pick = args.boss ? BOSSES.filter((b) => args.boss.split(',').includes(b.kind)) : BOSSES;
if (args.part) {
  const [i, n] = args.part.split('/').map(Number);
  pick = pick.filter((_, k) => k % n === i - 1);
}

// ---------- 頁面裡 ----------
function instrument() {
  const g = window.__game;
  const MP = Object.getPrototypeOf(g.player);
  if (MP.__press) return;
  MP.__press = true;
  const td = MP.takeDamage;
  MP.takeDamage = function (dmg, ...r) {
    const S = window.__pressSt;
    const h = this.hp;
    const out = td.call(this, dmg, ...r);
    if (S && this.hp < h) {
      if (this === g.player) {
        S.taken += h - this.hp;
        const t = g.time;
        if (t - S.lastHit > 0.3) S.events.push(t); // 0.3 秒內的連續命中算一次
        S.lastHit = t;
        S.big = Math.max(S.big, (h - this.hp) / this.maxHp);
      } else if (this.team === 'ally') S.allyTaken += h - this.hp;
    }
    return out;
  };
}

function runOne(o) {
  const g = window.__game;
  window.__reseed(7000 + o.seed * 137);
  g.autoPickMod = true;
  g.bossAfAuto = false;
  g.simSeen = () => ({ bossT: { [o.kind]: o.tier } });
  g.save.level = o.L;
  const asm0 = g.save.asm;
  g.save.asm =
    o.mode === 'tank'
      ? { ...asm0, head: 'h_hv', core: 'c_hv', arms: 'a_hv', legs: 'l_tk' }
      : { ...asm0, head: 'h_std', core: 'c_std', arms: 'a_std', legs: 'l_bp' };
  g.simStart('boss', o.kind);
  g.save.asm = asm0;
  const p = g.player;
  const bosses = g.bosses.filter((b) => b.isBoss && b.ai !== 'part');
  if (!bosses.length) return { err: '沒有生成 Boss' };
  window.__instrument();
  // 不會被擊破的友軍（在玩家旁邊）
  g.callAlly({ dur: 1e6 });
  const ally = g.allies[g.allies.length - 1];
  for (const e of g.pickups || []) if (e.kind === 'ammo') e.life = 0;
  const st = (window.__pressSt = { taken: 0, allyTaken: 0, events: [], lastHit: -9, big: 0 });
  p.die = function () {
    this.hp = this.maxHp;
  };
  if (ally)
    ally.die = function () {
      this.hp = this.maxHp;
    };
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const B = { qbT: 1, jumpT: 6, dir: 1, flipT: 4, cueN: -1 };
  const dt = 1 / 60;
  g.renderMain = () => {};
  let late = false,
    onAlly = 0,
    tgtT = 0;
  // 坦克：只靠近、不後退（不閃的坦克站著打）；其他：繞圈保持 30～55 m
  const lo = o.mode === 'tank' ? 0 : 30,
    hi = o.mode === 'tank' ? 30 : 55;
  for (let t = 0; t < o.secs; t += dt) {
    if (!late && t >= o.secs / 2) {
      late = true;
      for (const b of bosses) if (!b.dead) b.hp = b.maxHp * 0.3;
    }
    for (const e of g.enemies)
      if (!e.dead && !e.isBoss && !(e.opts && e.opts.parent !== undefined) && e.depart) e.depart();
    const tgt = bosses.find((b) => !b.dead);
    if (!tgt) break;
    if (tgt.bag && tgt.bag.cur) {
      tgtT += dt;
      if (tgt.bag.cur === ally) onAlly += dt;
    }
    const V = {};
    const dx = tgt.pos.x - p.pos.x,
      dz = tgt.pos.z - p.pos.z,
      d = Math.hypot(dx, dz) || 1;
    const fw = V3(dx / d, 0, dz / d),
      wish = V3(-fw.z, 0, fw.x).multiplyScalar(B.dir * (o.mode === 'tank' ? 0.4 : 1));
    if (d > hi) wish.add(fw.clone().multiplyScalar(1.2));
    else if (d < lo) wish.add(fw.clone().multiplyScalar(-1.2));
    const z = g.world.zone || [-50, 50, -50, 50];
    const cx = (z[0] + z[1]) / 2,
      cz = (z[2] + z[3]) / 2;
    if (Math.abs(p.pos.x - cx) > (z[1] - z[0]) * 0.4 || Math.abs(p.pos.z - cz) > (z[3] - z[2]) * 0.4)
      wish.add(
        V3(cx - p.pos.x, 0, cz - p.pos.z)
          .normalize()
          .multiplyScalar(1.5),
      );
    V.wish = wish.normalize();
    p.lock = tgt;
    B.flipT -= dt;
    if (B.flipT <= 0) {
      B.flipT = 3 + Math.random() * 3;
      B.dir = -B.dir;
    }
    if (o.mode === 'dodge') {
      // 看到「!」就 QB（每一個提示一次）、平常每 2～3 秒 QB
      let cue = false;
      for (const e of g.enemies)
        if (e.cueN && e.cueTgt === p.id && e.t >= e.cueAt && e.t <= e.cueRel && e.cueN !== B.cueN) {
          B.cueN = e.cueN;
          cue = true;
        }
      B.qbT -= dt;
      if (cue || B.qbT <= 0) {
        B.qbT = 2 + Math.random();
        V.qb = true;
      }
    }
    if (o.mode !== 'tank') {
      B.jumpT -= dt;
      if (B.jumpT <= 0) {
        if (B.jumpT < -0.6) B.jumpT = 6 + Math.random() * 4;
        V.jump = true;
      }
    }
    g.tutVirt = V;
    p.hp = p.maxHp;
    if (ally && !ally.dead) {
      ally.hp = ally.maxHp;
      ally.allyT = 1e6;
    }
    g.pumpDt = dt;
    g.lastT = performance.now() - dt * 1000;
    g.loop();
    g.pumpDt = 0;
    if (g.state !== 'play') break;
  }
  g.tutVirt = null;
  window.__pressSt = null;
  const ev = st.events;
  const gaps = ev.slice(1).map((x, i) => x - ev[i]);
  gaps.sort((a, b) => a - b);
  const out = {
    taken: st.taken / p.maxHp,
    maxHp: p.maxHp,
    allyK: tgtT > 0 ? onAlly / tgtT : null,
    allyTaken: ally ? st.allyTaken / ally.maxHp : 0,
    hits: ev.length,
    gap: gaps.length ? gaps[Math.floor(gaps.length / 2)] : null,
    big: st.big,
  };
  if (g.simEnd) g.simEnd(false);
  g.clearMission();
  g.state = 'title';
  return out;
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);

function report(rows, secs) {
  const L = [
    `# Boss 的壓力量測（${TAG}）`,
    '',
    `每場 ${secs} 秒（前半第一型態、後半最終型態）；不還手的自動玩家。`,
    '- 坦克 TTK＝不閃的坦克腳重裝多久會倒（秒；目標：刁鑽度 1 約 60 秒、8 約 25 秒）',
    '- 繞圈／閃避＝標準機每分鐘承受幾倍 AP（閃避＝看到「!」就 QB＋平常每 2～3 秒 QB）；閃避÷繞圈越小＝越好閃',
    '- 間隔＝兩次被打中的中位數（秒，繞圈）；最大一擊＝單發最多扣幾成 AP（坦克）；友軍＝Boss 以友軍為目標的時間比例',
    '',
    '| Boss | 刁鑽度 | 坦克 TTK（目標） | 繞圈 ×AP/分 | 閃避 ×AP/分 | 閃避÷繞圈 | 間隔 | 最大一擊 | 友軍 |',
    '|---|---|---|---|---|---|---|---|---|',
  ];
  const f = (v, n = 2) => (v === null || v === undefined || Number.isNaN(v) ? '—' : v.toFixed(n));
  for (const r of rows) {
    if (r.err) {
      L.push(`| ${r.boss} | ${r.tier} | ${r.err} |||||||`);
      continue;
    }
    const M = r.m;
    const ttk = M.tank ? secs / Math.max(1e-6, M.tank.taken) : null;
    const pm = (k) => (M[k] ? (M[k].taken * 60) / secs : null);
    const c = pm('circle'),
      dd = pm('dodge');
    const allK = mean(
      Object.values(M)
        .map((x) => x.allyK)
        .filter((x) => x !== null),
    );
    L.push(
      `| ${r.boss} | ${r.tier} | ${ttk === null ? '—' : ttk > 999 ? '>999' : ttk.toFixed(0)}（${TTK_GOAL(r.tier).toFixed(0)}） | ${f(c)} | ${f(dd)} | ${c && dd !== null ? f(dd / c) : '—'} | ${M.circle ? f(M.circle.gap, 1) : '—'} | ${M.tank ? (M.tank.big * 100).toFixed(0) + '%' : '—'} | ${Number.isNaN(allK) ? '—' : (allK * 100).toFixed(0) + '%'} |`,
    );
  }
  return L.join('\n') + '\n';
}

(async () => {
  fs.mkdirSync(OUTD, { recursive: true });
  if (args.merge) {
    const rows = args.merge
      .split(',')
      .flatMap((t) => JSON.parse(fs.readFileSync(path.join(OUTD, t + '.json'))));
    rows.sort(
      (a, b) => BOSSES.findIndex((x) => x.kind === a.boss) - BOSSES.findIndex((x) => x.kind === b.boss),
    );
    fs.writeFileSync(path.join(OUTD, TAG + '.json'), JSON.stringify(rows, null, 1));
    fs.writeFileSync(path.join(OUTD, TAG + '.md'), report(rows, rows[0].secs || SECS));
    console.log('→ ' + path.join(OUTD, TAG + '.md'));
    return;
  }
  if (!pick.length) throw new Error('--boss 沒有符合的 Boss');
  const browser = await launch();
  const rows = [];
  const t0 = Date.now();
  try {
    for (const bo of pick) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const page = await ctx.newPage();
      const errs = [];
      page.on('pageerror', (e) => errs.push(String(e.message).slice(0, 200)));
      await page.addInitScript(() => {
        let a = 1;
        Math.random = () => {
          a = (a + 0x6d2b79f5) >>> 0;
          let t = a;
          t = Math.imul(t ^ (t >>> 15), t | 1);
          t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
          return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
        };
        window.__reseed = (s) => (a = s >>> 0);
        localStorage.setItem('mech_cordon_map', 'industrial');
      });
      for (let tr = 0; ; tr++) {
        try {
          await page.goto(
            require('url').pathToFileURL(path.join(DIST, 'mech-cordon.html')).href + '?test&tile=32',
          );
          await page.waitForFunction(() => window.__game && window.__game.player !== undefined, null, {
            timeout: 60000,
          });
          break;
        } catch (e) {
          if (tr >= 1) throw e;
        }
      }
      await page.evaluate(() => {
        window.requestAnimationFrame = () => 0;
      });
      await page.evaluate(`window.__instrument = ${instrument.toString()}`);
      const r0 = Date.now();
      const row = { boss: bo.kind, tier: bo.tier, secs: SECS, m: {} };
      for (const mode of MODES) {
        const out = [];
        for (let s = 1; s <= SEEDS; s++)
          out.push(await page.evaluate(runOne, { ...bo, mode, seed: s, secs: SECS }));
        if (out[0].err) {
          row.err = out[0].err;
          break;
        }
        const gaps = out.map((x) => x.gap).filter((x) => x !== null);
        const ak = out.map((x) => x.allyK).filter((x) => x !== null);
        row.m[mode] = {
          taken: mean(out.map((x) => x.taken)),
          runs: out.map((x) => +x.taken.toFixed(3)),
          gap: gaps.length ? mean(gaps) : null,
          big: Math.max(...out.map((x) => x.big)),
          allyK: ak.length ? mean(ak) : null,
          allyTaken: mean(out.map((x) => x.allyTaken)),
          hits: mean(out.map((x) => x.hits)),
        };
      }
      row.wall = Date.now() - r0;
      if (errs.length) row.errs = errs.slice(0, 5);
      rows.push(row);
      const M = row.m;
      console.log(
        `${bo.kind.padEnd(15)} ` +
          (row.err
            ? row.err
            : (M.tank
                ? `坦克 TTK ${(SECS / Math.max(1e-6, M.tank.taken)).toFixed(0)}s（目標 ${TTK_GOAL(bo.tier).toFixed(0)}）最大一擊 ${(M.tank.big * 100).toFixed(0)}%  `
                : '') +
              (M.circle
                ? `繞圈 ${((M.circle.taken * 60) / SECS).toFixed(2)}×AP/分 間隔 ${M.circle.gap === null ? '—' : M.circle.gap.toFixed(1)}s  `
                : '') +
              (M.dodge ? `閃避 ${((M.dodge.taken * 60) / SECS).toFixed(2)}×AP/分  ` : '') +
              `友軍 ${(
                mean(
                  Object.values(M)
                    .map((x) => x.allyK)
                    .filter((x) => x !== null),
                ) * 100
              ).toFixed(0)}%`) +
          `  （${(row.wall / 1000).toFixed(0)}s）` +
          (errs.length ? '  ⚠ ' + errs[0] : ''),
      );
      fs.writeFileSync(path.join(OUTD, TAG + '.json'), JSON.stringify(rows, null, 1));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  fs.writeFileSync(path.join(OUTD, TAG + '.md'), report(rows, SECS));
  console.log(`→ ${path.join(OUTD, TAG + '.md')}（${((Date.now() - t0) / 60000).toFixed(1)} 分鐘）`);
})();
