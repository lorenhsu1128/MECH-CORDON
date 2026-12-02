// Boss 身體部位破壞的削弱校正（docs/boss-part-break-design.md 的「削弱的校正」）：
// 每隻 Boss（28 隻＋8 隻機獸）在模擬器裡對一個不還手的玩家打一段時間，比較
//   完好／每個區域單獨打壞／全部打壞
// 時玩家承受的傷害（＝Boss 的威脅），並記下削弱（data/boss-body.js 的 fx）在打壞之後有沒有真的被 AI 讀到
// （例如招式名稱寫錯、那一招在這段時間根本沒出）。
// 玩家：繞著 Boss 保持 30～55 m、偶爾跳躍（--qb 時每 1.5～3 秒 QB）、不開火；每格補滿 AP、不會被擊破
// （不能用「被擊破就補滿＋無敵時間」：威脅大的 Boss 打倒越多次、無敵越久，會把差異壓平）。
// 每一場前半段在第一型態、之後把 Boss 的 AP 設成 30% 進最終型態；換型態的雜兵直接移除（只量 Boss 本身）。
// 主迴圈停住、以固定 dt 推進、不算繪。同一個設定換幾個種子取平均（每種設定用同一組種子）。
//
//   node scripts/body-calib.js                       全部 36 隻
//   node scripts/body-calib.js --boss=railgun,beast_lion --seeds=4 --secs=60 --tag=now
//   node scripts/body-calib.js --part=1/2            分成兩半（平行跑兩個程序用）
//
// 結果：test-results/body-calib/<tag>.json 與 <tag>.md。需要先 npm run build。
/* global window, THREE, localStorage */
const path = require('path');
const fs = require('fs');
const { launch } = require('./perf-lib');

const ROOT = path.join(__dirname, '..');
const OUTD = path.join(ROOT, 'test-results', 'body-calib');
const args = {};
for (const a of process.argv.slice(2)) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (m) args[m[1]] = m[2] === undefined ? true : m[2];
}
const TAG = args.tag || 'now';
const SECS = +(args.secs || 90);
const SEEDS = +(args.seeds || 8);
const QB = !!args.qb; // 玩家 QB（預設不 QB：Boss 打中的次數多、比例比較穩）
const DIST = args.dist ? path.resolve(args.dist) : path.join(ROOT, 'dist');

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
if (!pick.length) throw new Error('--boss 沒有符合的 Boss');

// ---------- 頁面裡 ----------
// 削弱的讀取紀錄：打壞的區域有這個 fx、AI 也問了這個名稱＝有作用
function instrument() {
  const g = window.__game;
  const MP = Object.getPrototypeOf(g.player);
  if (MP.__calib) return;
  MP.__calib = true;
  const seen = (window.__bodySeen = new Set());
  const wrap = (fn, tag) => {
    const o = MP[fn];
    MP[fn] = function (a, b, c) {
      if (this.body && this.body.mask) seen.add(tag(a, b, c));
      return o.call(this, a, b, c);
    };
  };
  wrap('bodyMeleeK', (n) => 'melee:' + n);
  wrap('bodyOff', (n) => 'off:' + n);
  wrap('bodyK', (k) => k);
  wrap('bodyKn', (n) => 'k:' + n);
  wrap('bodyPrep', (n) => 'prep:' + n);
  wrap('bodyOf', (k, n) => k + ':' + n);
  wrap('bodyFlag', (id) => 'flag:' + id);
  // 承受的傷害
  const td = MP.takeDamage;
  MP.takeDamage = function (dmg, ...r) {
    const B = window.__calibSt;
    const h = this.hp;
    const out = td.call(this, dmg, ...r);
    if (B && this === g.player && this.hp < h) {
      B.taken += h - this.hp;
      // --why：依來源分類（攻擊者的名稱＋武器 id＋屬性；投射物看 owner）
      const src = r[1] && r[1].owner ? r[1].owner : r[1];
      const k =
        (src && src.name ? String(src.name).split(' ')[0] : '?') +
        '|' +
        (r[5] || '-') +
        '|' +
        (r[6] || '-') +
        (r[4] ? '|近戰' : '');
      B.why[k] = (B.why[k] || 0) + (h - this.hp);
    }
    return out;
  };
}

function runOne(o) {
  const g = window.__game;
  window.__reseed(9000 + (o.seed + (o.seed0 || 0)) * 131);
  g.autoPickMod = true;
  g.bossAfAuto = false;
  g.simSeen = () => ({ bossT: { [o.kind]: o.tier } });
  g.save.level = o.L;
  g.simStart('boss', o.kind);
  const p = g.player;
  const bosses = g.bosses.filter((b) => b.isBoss && b.ai !== 'part');
  if (!bosses.length) return { err: '沒有生成 Boss' };
  window.__instrument();
  const D = bosses[0].bodyDefs();
  if (!D) return { err: '沒有身體區域' };
  // 強制打壞（不算那一下的硬直，免得和完好的比較時多出 1.2 秒的空檔）
  for (const b of bosses) {
    b.model.group.position.copy(b.pos);
    // --stub=bodyShow,hrAdd,…：打壞的那一刻不做這些（找原因用）
    const saved = {};
    for (const k of o.stub || []) {
      saved[k] = b[k];
      b[k] = () => {};
    }
    const sp = g.spawnPickup;
    if ((o.stub || []).includes('spawnPickup')) g.spawnPickup = () => {};
    for (const i of o.brk) b.bodyBreak(i);
    for (const k of o.stub || []) if (k !== 'spawnPickup') b[k] = saved[k];
    g.spawnPickup = sp;
    b.staggerT = 0;
  }
  for (const e of g.pickups || []) if (e.kind === 'ammo') e.life = 0;
  window.__bodySeen.clear();
  const st = (window.__calibSt = { taken: 0, deaths: 0, why: {} });
  p.die = function () {
    st.deaths++;
    this.hp = this.maxHp; // 不給無敵時間（會讓威脅大的 Boss 被打倒越多次、無敵越久，把差異壓平）
  };
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const B = { qbT: 1, jumpT: 6, dir: 1, flipT: 4 };
  const dt = 1 / 60;
  g.renderMain = () => {};
  let late = false;
  for (let t = 0; t < o.secs; t += dt) {
    if (!late && t >= o.secs / 2) {
      late = true;
      for (const b of bosses) if (!b.dead) b.hp = b.maxHp * 0.3; // 最終型態
    }
    // 只量 Boss 本身：換型態空降的雜兵移除
    for (const e of g.enemies)
      if (!e.dead && !e.isBoss && !(e.opts && e.opts.parent !== undefined) && e.depart) e.depart();
    const tgt = bosses.find((b) => !b.dead);
    if (!tgt) break;
    const V = {};
    const dx = tgt.pos.x - p.pos.x,
      dz = tgt.pos.z - p.pos.z,
      d = Math.hypot(dx, dz) || 1;
    const fw = V3(dx / d, 0, dz / d),
      wish = V3(-fw.z, 0, fw.x).multiplyScalar(B.dir);
    if (d > 55) wish.add(fw.clone().multiplyScalar(1.2));
    else if (d < 30) wish.add(fw.clone().multiplyScalar(-1.2));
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
    B.qbT -= dt;
    if (o.qb && B.qbT <= 0) {
      B.qbT = 1.5 + Math.random() * 1.5;
      V.qb = true;
    }
    B.jumpT -= dt;
    if (B.jumpT <= 0) {
      if (B.jumpT < -0.6) B.jumpT = 6 + Math.random() * 4;
      V.jump = true;
    }
    g.tutVirt = V;
    p.hp = p.maxHp; // 每格補滿：承受的傷害照實累積、不會被打倒
    g.pumpDt = dt;
    g.lastT = performance.now() - dt * 1000;
    g.loop();
    g.pumpDt = 0;
    if (g.state !== 'play') break;
  }
  g.tutVirt = null;
  window.__calibSt = null;
  const out = {
    taken: st.taken / p.maxHp,
    maxHp: p.maxHp,
    deaths: st.deaths,
    why: st.why,
    seen: [...window.__bodySeen],
    regs: D.map((R) => ({ id: R.id, name: R.name, fx: R.fx || null, weak: R.weak || 1.25 })),
  };
  if (g.simEnd) g.simEnd(false);
  g.clearMission();
  g.state = 'title';
  return out;
}

const DEF_K = new Set(['front', 'frontM', 'back']);
// 平均與標準誤
const stat = (a) => {
  const n = a.length,
    m = a.reduce((x, r) => x + r.taken, 0) / n;
  const v = a.reduce((x, r) => x + (r.taken - m) ** 2, 0) / Math.max(1, n - 1);
  return { m, se: Math.sqrt(v / n) };
};
// 比例與它的標準誤
const ratio = (R, B) => {
  const k = R.m / (B.m || 1e-9);
  return { k, se: k * Math.hypot(R.se / (R.m || 1e-9), B.se / (B.m || 1e-9)) };
};
// 這個區域的削弱有哪些名稱要被讀到（dmg 打壞時直接乘進去，不必讀）
function wants(fx) {
  if (!fx) return [];
  const w = [];
  for (const [k, v] of Object.entries(fx)) {
    if (k === 'dmg') continue;
    // 玩家打進去時才讀的防禦倍率（正面、背後）：玩家不還手，不算
    if (k === 'k') {
      for (const n of Object.keys(v)) if (!DEF_K.has(n)) w.push('k:' + n);
      continue;
    }
    if (typeof v === 'number') w.push(k);
    else if (Array.isArray(v)) for (const n of v) w.push(k + ':' + n);
    else for (const n of Object.keys(v)) w.push(k + ':' + n);
  }
  return w;
}
const fxText = (fx) =>
  !fx
    ? '—'
    : Object.entries(fx)
        .map(([k, v]) =>
          typeof v === 'number'
            ? `${k} ${v}`
            : Array.isArray(v)
              ? `${k} ${v.join('/')}`
              : Object.entries(v)
                  .map(([n, x]) => `${k}.${n} ${x}`)
                  .join('、'),
        )
        .join('、');

(async () => {
  fs.mkdirSync(OUTD, { recursive: true });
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
          if (tr >= 1) throw e; // 重試一次（建置中檔案正在寫入等）
        }
      }
      await page.evaluate(() => {
        window.requestAnimationFrame = () => 0;
      });
      await page.evaluate(`window.__instrument = ${instrument.toString()}`);
      const r0 = Date.now();
      // 先跑一次完好的拿到區域清單
      const run = async (brk) => {
        const out = [];
        for (let s = 1; s <= SEEDS; s++) {
          out.push(
            await page.evaluate(runOne, {
              ...bo,
              brk,
              seed: s,
              secs: SECS,
              qb: QB,
              seed0: +(args.seed0 || 0),
              stub: args.stub ? args.stub.split(',') : [],
            }),
          );
        }
        return out;
      };
      const base = await run([]);
      if (base[0].err) {
        console.log(`${bo.kind.padEnd(15)} ${base[0].err}`);
        rows.push({ boss: bo.kind, err: base[0].err });
        await ctx.close();
        continue;
      }
      const B0 = stat(base);
      // --why：完好時承受的傷害從哪裡來（前 10 項，×AP，每場平均）
      if (args.why) {
        const W = {};
        for (const r of base)
          for (const [k, v] of Object.entries(r.why)) W[k] = (W[k] || 0) + v / base.length;
        const mx = base[0].maxHp || 1;
        console.log(
          Object.entries(W)
            .sort((x, y) => y[1] - x[1])
            .slice(0, 10)
            .map(([k, v]) => `  ${k} ${(v / mx).toFixed(2)}`)
            .join(String.fromCharCode(10)),
        );
      }
      const regs = base[0].regs;
      const row = {
        boss: bo.kind,
        tier: bo.tier,
        base: B0.m,
        baseSe: B0.se,
        baseRuns: base.map((r) => r.taken),
        regs: [],
      };
      for (let i = 0; i < regs.length; i++) {
        const R = await run([i]);
        const seen = new Set(R.flatMap((r) => r.seen));
        const w = wants(regs[i].fx);
        row.regs.push({
          ...regs[i],
          taken: stat(R).m,
          runs: R.map((r) => r.taken),
          ...ratio(stat(R), B0),
          unread: w.filter((n) => !seen.has(n)),
        });
      }
      const all = await run(regs.map((_, i) => i));
      const A = ratio(stat(all), B0);
      row.all = stat(all).m;
      row.allK = A.k;
      row.allSe = A.se;
      row.wall = Date.now() - r0;
      if (errs.length) row.errs = errs.slice(0, 5);
      rows.push(row);
      console.log(
        `${bo.kind.padEnd(15)} 完好 ${row.base.toFixed(2)}×AP  全壞 ×${row.allK.toFixed(2)}±${row.allSe.toFixed(2)}  ` +
          row.regs
            .map(
              (r) =>
                `${r.id} ×${r.k.toFixed(2)}±${r.se.toFixed(2)}${r.unread.length ? '（沒讀到 ' + r.unread.join('、') + '）' : ''}`,
            )
            .join('  ') +
          `  （${(row.wall / 1000).toFixed(0)}s）` +
          (errs.length ? '  ⚠ ' + errs[0] : ''),
      );
      fs.writeFileSync(path.join(OUTD, TAG + '.json'), JSON.stringify(rows, null, 1));
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  const L = [
    `# 身體部位破壞的削弱校正（${TAG}）`,
    '',
    `每場 ${SECS} 秒（前半第一型態、後半最終型態）× ${SEEDS} 個種子；不還手的玩家（${QB ? '會' : '不'} QB）承受的傷害（×AP，±標準誤）；${((Date.now() - t0) / 60000).toFixed(1)} 分鐘`,
    '',
    '| Boss | 完好 | 全部打壞 | 區域：承受的倍率（削弱） |',
    '|---|---|---|---|',
  ];
  for (const r of rows) {
    if (r.err) {
      L.push(`| ${r.boss} | ${r.err} |||`);
      continue;
    }
    L.push(
      `| ${r.boss} | ${r.base.toFixed(2)}±${r.baseSe.toFixed(2)} | ×${r.allK.toFixed(2)}±${r.allSe.toFixed(2)} | ` +
        r.regs
          .map(
            (x) =>
              `${x.name} ×${x.k.toFixed(2)}±${x.se.toFixed(2)}（${fxText(x.fx)}${x.weak !== 1.25 ? `、弱點 ×${x.weak}` : ''}）` +
              (x.unread.length ? ` **沒讀到 ${x.unread.join('、')}**` : ''),
          )
          .join('<br>') +
        ' |',
    );
  }
  fs.writeFileSync(path.join(OUTD, TAG + '.md'), L.join('\n') + '\n');
  console.log('→ ' + path.join(OUTD, TAG + '.md'));
})();
