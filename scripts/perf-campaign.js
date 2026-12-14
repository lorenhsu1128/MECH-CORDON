// 主線每一章每一區段的卡頓量測（docs/perf-campaign-plan.md）：開新存檔，自動操作的玩家依序打完每個出擊的每一段
// （往敵人走、射擊、QB、跳躍脫困；資料終端、補給台、出口照著站；選出口時優先沒打過的區段類型），逐格記錄
// 主迴圈的耗時與兩格的間隔、各段耗時、事件（生成、擊破、倒塌、通訊…）、著色器編譯、GC、長任務，
// 找出每一段的卡頓（兩格間隔超過 --hitch，預設 50 ms）並歸類原因。
//
//   node scripts/perf-campaign.js                     主線的 19 個出擊（第 1～6 章）
//   node scripts/perf-campaign.js --only=c4s1,c4s2    只跑這幾個（--ch=4＝只跑第 4 章；--all＝連第 2、3 周目的委託）
//   node scripts/perf-campaign.js --segsecs=90 --hitch=50 --tag=now
//   --nomv：不放地圖上會動的載具（和有載具的比較，docs/map-vehicles-design.md）
//
// 結果：test-results/perf-campaign/<tag>.json（每段的統計與每個卡頓）與 <tag>.md（報告）；
// 跑到一半中斷時，已完成的出擊會保留，加 --resume 從沒跑的接著跑。
// 自動操作的玩家：不會被擊破、彈藥無限、對敵人的傷害 ×--dmg（預設 5，讓一段在 1～2 分鐘內打完）；
// 一段超過 --segsecs 秒（實際時間）沒清除就強制清除（那之後的格不算進統計）。
// 每個出擊用新的瀏覽器環境（和第一次玩的玩家一樣，沒有學到的著色器變體；--learn 改成帶著）。需要先 npm run build。
/* global window, localStorage, THREE, document, Node */
const path = require('path');
const fs = require('fs');
const { launch, initScript, instrument } = require('./perf-lib');

const ROOT = path.join(__dirname, '..');
const OUTD = path.join(ROOT, 'test-results', 'perf-campaign');
let PARTIAL_JF = null;
const args = {};
for (const a of process.argv.slice(2)) {
  const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
  if (m) args[m[1]] = m[2] === undefined ? true : m[2];
}
const TAG = args.tag || 'now';
// --full：真的把每一段的敵人打完（一段最多 15 分鐘才強制清除）、被判定失敗時從紀錄點重打這一段（最多 2 次）
const FULL = !!args.full;
const SEG_SECS = +(args.segsecs || (FULL ? 900 : 100));
const HITCH = +(args.hitch || 50);
const DMG = +(args.dmg || 5);
const [VW, VH] = String(args.size || '1600x900')
  .split('x')
  .map(Number);
const DIST = args.dist ? path.resolve(args.dist) : path.join(ROOT, 'dist');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- 頁面裡：自動操作的玩家 ----------
function botInstall(cfg) {
  const g = window.__game,
    P = Object.getPrototypeOf(g);
  const B = (window.__bot = {
    on: false,
    tgt: null,
    why: '',
    re: 0,
    best: Infinity,
    bestT: 0,
    jumpT: 0,
    qbT: 0,
    lt: 0,
    segT: 0,
    tp: 0,
    forced: false,
    seen: cfg.seen || {},
    log: [],
    hurt: [],
    death: null,
  });
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  const hyp = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
  // 傷害倍率（只有自動操作的玩家打敵人）
  let patched = false;
  const patch = (p) => {
    if (patched) return;
    patched = true;
    const MP = Object.getPrototypeOf(p),
      td = MP.takeDamage;
    MP.takeDamage = function (dmg, imp, from, ...r) {
      if (from && from === window.__game.player && this.team !== 'player') dmg *= cfg.dmg;
      const me = this === window.__game.player,
        hp0 = this.hp;
      const ret = td.call(this, dmg, imp, from, ...r);
      // 自己受到的傷害（最後 8 次）：自動玩家每格補滿 AP，被擊破＝一下就超過最大 AP 或不經過傷害的擊破
      if (me) {
        B.hurt.push({
          t: +B.segT.toFixed(1),
          d: Math.round(hp0 - this.hp),
          hp0: Math.round(hp0),
          max: Math.round(this.maxHp),
          by: from ? from.name || from.etype || from.ai || '?' : '（沒有來源）',
          w: typeof r[3] === 'string' ? r[3] : '',
          a: r[4] || '',
        });
        if (B.hurt.length > 8) B.hurt.shift();
      }
      return ret;
    };
    const di = MP.die;
    MP.die = function (from, ...r) {
      if (this === window.__game.player && !B.death)
        B.death = {
          t: +B.segT.toFixed(1),
          by: from ? from.name || from.etype || from.ai || '?' : '（沒有來源）',
          hp: Math.round(this.hp),
          y: +this.pos.y.toFixed(1),
          hurt: B.hurt.slice(),
          stack: (new Error().stack || '')
            .split('\n')
            .slice(2, 7)
            .map((s) => s.trim()),
        };
      return di.call(this, from, ...r);
    };
  };
  const pickTarget = (p) => {
    const c = g.camp,
      ss = (c && c.ss) || {},
      type = ss.type;
    // 出口：清除後；突破區段打一陣子就走
    if (
      c &&
      c.exits &&
      c.exits.length &&
      (c.cleared || (type === 'breakthrough' && B.segT > 40) || B.forced)
    ) {
      if (B.exit == null || !c.exits[B.exit]) {
        // 優先沒打過的區段類型（每一段的類型由出口決定）
        let bi = 0,
          bs = Infinity;
        // 抉擇出口：照 B.want（{ 抉擇 id: 選項 }，scripts/full-play.js 設定）
        const chId = g.campSortie().segs[c.seg].choice;
        const wk = chId && B.want && B.want[chId];
        c.exits.forEach((ex, i) => {
          const s =
            (wk && ex.choice ? (ex.choice === wk ? -1e6 : 1e6) : 0) +
            (B.seen[ex.type] || 0) * 1000 +
            hyp(ex.pos, p.pos) * 0.01;
          if (s < bs) {
            bs = s;
            bi = i;
          }
        });
        B.exit = bi;
      }
      return [c.exits[B.exit].pos, 'exit', 0];
    }
    // 撤離：回收機到了就站進回收地點裝載
    if (ss.ext && ss.ext.ph === 2 && ss.ext.lz) return [ss.ext.lz.pos, 'extract', 0];
    // 大規模戰場：站在目前要佔領的據點裡（圈裡的敵人照樣打得到；我方比敵方多才會佔領）
    if (ss.front && !ss.front.done && ss.front.pts[ss.front.cur])
      return [ss.front.pts[ss.front.cur].pos, 'front', 6];
    if (ss.intel && !ss.intel.done) return [ss.intel.pos, 'intel', 0];
    if (ss.pad && !ss.pad.used) return [ss.pad.pos, 'pad', 0];
    let best = null,
      bd = Infinity;
    for (const e of g.enemies) {
      if (e.dead || e.decoy) continue;
      if (!Number.isFinite(e.pos.x + e.pos.z)) {
        // 敵人的位置不是有限值：遊戲的 bug，記下來、不當目標
        const k = 'enemyNaN ' + (e.etype || e.ai) + ' ' + (e.name || '') + ' hp ' + e.hp;
        window.__enemyNaN = window.__enemyNaN || {};
        window.__enemyNaN[k] = (window.__enemyNaN[k] || 0) + 1;
        continue;
      }
      let d = hyp(e.pos, p.pos);
      // 據點的守衛不擋清除：排在其他敵人後面（以前打附近縮在甲板下、還沒啟動的砲塔，一直繞著它轉）
      if (e.guardOf) {
        if (d > 60) continue;
        d += 1e4;
      }
      if (e.isBoss) d *= 0.7;
      if (e.ai === 'part') d *= 0.5; // 大型兵器的腳與動力核心、Boss 的部位：本體常常打不動
      if (e.noLock) d += 5e3; // 鎖不到的（大型兵器的本體、潛地中）排在後面
      if (d < bd) {
        bd = d;
        best = e;
      }
    }
    if (best) return [best.pos, 'enemy', 28];
    let gq = null;
    bd = Infinity;
    for (const q of g.encGroups || [])
      if (q.pend && hyp(q.pos, p.pos) < bd) {
        bd = hyp(q.pos, p.pos);
        gq = q;
      }
    if (gq) return [gq.pos, 'group', 0];
    if (ss.convoy) {
      const a = ss.convoy.find((x) => !x.dead);
      if (a) return [a.pos, 'convoy', 15];
    }
    // 作戰區域是陣列 [x0, x1, z0, z1]（World.setZone）
    const z = g.world.zone || [0, 0, 0, 0];
    return [V3((z[0] + z[1]) / 2, 0, (z[2] + z[3]) / 2), 'center', 10];
  };
  const tick = () => {
    if (!B.on) return;
    const p = g.player;
    if (g.state !== 'play' || !p || p.dead) {
      g.tutVirt = null;
      return;
    }
    const now = performance.now(),
      dt = Math.min(0.1, B.lt ? (now - B.lt) / 1000 : 0);
    B.lt = now;
    B.segT += dt;
    patch(p);
    // 不會被擊破、彈藥無限、友方的目標不會被毀
    p.hp = p.maxHp;
    for (const w of Object.values(p.weapons || {}))
      if (w && w.def && w.def.ammo > 0 && !w.dropped) w.ammo = Math.max(w.ammo, w.def.ammo * 0.5);
    const ss = (g.camp && g.camp.ss) || {};
    if (ss.defend && !ss.defend.dead) ss.defend.hp = ss.defend.maxHp;
    for (const a of ss.convoy || []) if (!a.dead) a.hp = a.maxHp;
    if (g.airBase && !g.airBase.dead) g.airBase.hp = g.airBase.maxHp; // 空戰區段的友軍雷達站（自動玩家不會空戰防守）
    B.re -= dt;
    if (B.re <= 0 || !B.tgt) {
      B.re = 0.4;
      const [pos, why, keep] = pickTarget(p);
      if (why !== B.why || !B.tgt || hyp(pos, B.tgt) > 6) {
        B.best = Infinity;
        B.bestT = 0;
      }
      B.tgt = pos.clone();
      B.why = why;
      B.keep = keep;
    }
    // 瞬移 2 秒後：又被推開了多遠、附近最近的障礙物與機體（出口站不進去時找原因）
    if (B.tpAt && B.segT - B.tpAt.t > 2) {
      const a = B.tpAt,
        w = g.world;
      B.tpAt = null;
      const moved = Math.hypot(p.pos.x - a.x, p.pos.z - a.z);
      if (moved > 4) {
        let ob = null,
          od = Infinity;
        for (const o of w.obstacles || []) {
          const dd = Math.hypot(o.x - a.x, o.z - a.z) - (o.r || Math.max(o.w || 0, o.d || 0) / 2);
          if (dd < od) {
            od = dd;
            ob = o;
          }
        }
        let en = null,
          ed = Infinity;
        for (const e of [...g.enemies, ...g.allies, ...(g.vehicles || [])])
          if (e && !e.dead && e.pos && hyp(e.pos, a) < ed) {
            ed = hyp(e.pos, a);
            en = e.name || e.etype || e.ai;
          }
        B.log.push({
          t: +B.segT.toFixed(1),
          pushed: Math.round(moved),
          ob: ob ? `${ob.kind}${ob.yaw ? '↻' : ''}${ob.hull ? ' hull' : ''} ${Math.round(od)} m` : '',
          en: en ? `${en} ${Math.round(ed)} m` : '',
          oob: Math.round(w.zoneExcess ? w.zoneExcess(p.pos.x, p.pos.z) : 0),
          st: p.sts ? Object.keys(p.sts).join(',') : '',
        });
      }
    }
    const V = {};
    const d = hyp(B.tgt, p.pos);
    let wish = V3(B.tgt.x - p.pos.x, 0, B.tgt.z - p.pos.z);
    if (d > 0.01) wish.normalize();
    if (B.keep && d < B.keep) {
      // 在敵人附近繞圈（邊閃邊打）
      wish = V3(-wish.z, 0, wish.x).multiplyScalar(Math.sin(B.segT * 0.5) > 0 ? 1 : -1);
    } else if (!B.keep && d < 2) wish.set(0, 0, 0);
    // 卡住：先跳、還是不動就往目標瞬移（記下次數）
    if (d < B.best - 2) {
      B.best = d;
      B.bestT = 0;
    } else if (!(B.keep && d < B.keep + 4) && d > 3) B.bestT += dt;
    if (B.bestT > 2.5 && B.jumpT <= 0) B.jumpT = 1.2;
    if (B.bestT > 7) {
      const k = Math.min(1, 25 / Math.max(1, d));
      let x = p.pos.x + (B.tgt.x - p.pos.x) * k,
        z = p.pos.z + (B.tgt.z - p.pos.z) * k;
      const w = g.world;
      if (w.nearSolid) [x, z] = w.nearSolid(x, z);
      p.pos.set(x, w.groundAt(x, z, 999) + 0.5, z);
      if (p.vel) p.vel.set(0, 0, 0);
      B.tp++;
      B.tpAt = { t: B.segT, x, z };
      B.bestT = 0;
      B.best = Infinity;
      window.__botFlag = 'tp';
      // 落點的高度與目標的高度（出口站不進去時看得出是不是被放到上面一層）
      B.log.push({
        t: +B.segT.toFixed(1),
        tp: B.why,
        d: Math.round(d),
        y: +p.pos.y.toFixed(1),
        ty: +B.tgt.y.toFixed(1),
        th: +w.terrainHeight(x, z).toFixed(1),
      });
    } else if (window.__botFlag === 'tp') window.__botFlag = B.forced ? 'forced' : 0;
    if (B.jumpT > 0) {
      B.jumpT -= dt;
      V.jump = true;
    }
    B.qbT -= dt;
    if (B.qbT <= 0 && wish.lengthSq() > 0.1) {
      B.qbT = 2.5 + Math.random() * 2;
      V.qb = true;
    }
    if (!Number.isFinite(wish.x + wish.z) && !window.__wishNaN)
      window.__wishNaN = {
        tgt: [B.tgt.x, B.tgt.z],
        pos: [p.pos.x, p.pos.z],
        d,
        keep: B.keep,
        why: B.why,
        tp: B.tp,
      };
    V.wish = wish;
    const foe = g.enemies.some((e) => !e.dead && !e.decoy && hyp(e.pos, p.pos) < 160);
    if (foe) {
      V.fireR = V.fireL = true;
      V.backR = V.backL = Math.sin(B.segT * 0.7) > 0;
    }
    g.tutVirt = V;
  };
  const loop = P.loop;
  P.loop = function () {
    try {
      tick();
    } catch (e) {
      B.log.push({ err: String(e && e.message) });
    }
    // 主迴圈出錯時後面的檢查也要跑（錯誤照樣往外丟）
    try {
      return loop.call(this);
    } finally {
      try {
        nanWatch();
      } catch (e) {
        /* 略過 */
      }
    }
  };
  // 第一次出現非有限值（玩家、鏡頭、聽者、敵人的位置）時記下前 12 格的狀態，找出從哪裡開始壞
  const fin = (v) => v && Number.isFinite(v.x + v.y + v.z);
  const ring = [];
  // 玩家的位置與速度：第一次被設成非有限值時記下呼叫堆疊
  const trap = (p) => {
    if (!p || p.__trap) return;
    p.__trap = true;
    for (const [nm, v] of [
      ['pos', p.pos],
      ['vel', p.vel],
    ])
      for (const k of ['x', 'y', 'z']) {
        let val = v[k];
        Object.defineProperty(v, k, {
          get: () => val,
          set: (n) => {
            if (!Number.isFinite(n) && !window.__nanStack)
              window.__nanStack = nm + '.' + k + ' = ' + n + ' | ' + String(new Error().stack).slice(0, 1500);
            val = n;
          },
          configurable: true,
        });
      }
  };
  // 會改目標速度的函式：前後檢查（哪一個讓它變成非有限值）
  const fin3 = (v) => v && Number.isFinite(v.x + v.z);
  const nanNote = (m) => {
    if (!window.__nanFn) window.__nanFn = m;
  };
  for (const nm of ['zonePull', 'devPush', 'bfMove']) {
    const f0 = P[nm];
    if (!f0) continue;
    P[nm] = function (e, target, ...r) {
      const ok = fin3(target);
      const out = f0.call(this, e, target, ...r);
      if (e === this.player && ok && !fin3(target)) nanNote(nm);
      if (nm === 'bfMove' && e === this.player && !Number.isFinite(out)) nanNote('bfMove acc');
      return out;
    };
  }
  let mvPatched = false;
  const patchMove = (p) => {
    if (mvPatched || !p) return;
    mvPatched = true;
    const MP = Object.getPrototypeOf(p);
    const sp = MP.statusPull;
    if (sp)
      MP.statusPull = function (target, ...r) {
        const ok = fin3(target);
        const out = sp.call(this, target, ...r);
        if (this === g.player && ok && !fin3(target))
          nanNote('statusPull ' + Object.keys(this.sts || {}).join(','));
        return out;
      };
    const mv = MP.move;
    MP.move = function (dt, wish, ...r) {
      if (this === g.player && wish && !fin3(wish)) nanNote('move 收到的 wish');
      if (this === g.player && !Number.isFinite(dt)) nanNote('move 收到的 dt');
      if (this === g.player && !Number.isFinite(this.stats.speed)) nanNote('stats.speed');
      return mv.call(this, dt, wish, ...r);
    };
  };
  const nanWatch = () => {
    trap(g.player);
    patchMove(g.player);
    if (window.__nanAt) return;
    const p = g.player,
      cam = g.camera,
      S = window.__sfx;
    const bad = [];
    if (p && !fin(p.pos)) bad.push('player.pos');
    if (p && p.vel && !fin(p.vel)) bad.push('player.vel');
    if (cam && !fin(cam.position)) bad.push('camera');
    if (S && S.lpos && !fin(S.lpos)) bad.push('sfx.lpos');
    for (const e of g.enemies || [])
      if (!e.dead && !fin(e.pos)) bad.push('enemy:' + (e.etype || e.ai) + ':' + (e.name || ''));
    const snap = {
      t: +B.segT.toFixed(2),
      st: g.state,
      pos: p && [p.pos.x, p.pos.y, p.pos.z].map((x) => +x.toFixed(2)),
      vel: p && p.vel && [p.vel.x, p.vel.y, p.vel.z].map((x) => +x.toFixed(2)),
      why: B.why,
      tp: B.tp,
      hover: p && p.hoverMode,
      h: p && p.model && p.model.height,
      sts: p && p.sts ? Object.keys(p.sts).join(',') : '',
      foc: g.camFocus && g.camFocus !== p ? g.camFocus.etype || g.camFocus.ai || 'ent' : '',
      ground: p && p.onGround,
      dt: g.pumpDt || g.lastDt,
    };
    ring.push(snap);
    if (ring.length > 12) ring.shift();
    if (bad.length) {
      window.__nanAt = {
        stack: window.__nanStack,
        fn: window.__nanFn,
        enemyNaN: window.__enemyNaN,
        wishNaN: window.__wishNaN,
        bad: bad.slice(0, 8),
        ring: ring.slice(),
        seg: g.camp && g.camp.seg,
        theme: g.world && g.world.themeKey,
      };
      B.log.push({ nanAt: window.__nanAt });
    }
  };
}

// 強制清除（逾時）：擊破全部、資料終端與車隊算完成、突破區段開出口
function botForce() {
  const g = window.__game,
    B = window.__bot,
    c = g.camp;
  B.forced = true;
  window.__botFlag = 'forced';
  // 打不完的敵人：記下種類、距離、高度、能不能鎖定（報告列出來，看是哪種敵人打不到）
  const p = g.player;
  B.left = (g.enemies || [])
    .filter((e) => !e.dead && e.team !== 'player' && !e.decoy)
    .slice(0, 12)
    .map((e) => ({
      k: e.name || e.etype || e.ai,
      ai: e.ai,
      d: p ? Math.round(Math.hypot(e.pos.x - p.pos.x, e.pos.z - p.pos.z)) : null,
      h: p && g.world ? Math.round(e.pos.y - g.world.groundAt(e.pos.x, e.pos.z, e.pos.y + 1)) : null,
      hp: Math.round((100 * e.hp) / Math.max(1, e.maxHp)),
      nl: e.noLock ? 1 : 0,
      gd: e.guardOf ? 1 : 0,
    }));
  B.leftN = (g.enemies || []).filter((e) => !e.dead && e.team !== 'player' && !e.decoy).length;
  if (B.left.length < B.leftN) B.left.push({ k: `…共 ${B.leftN} 台` });
  // 敵人打完了還沒清除時，卡在哪裡
  if (c && c.ss)
    B.leftWhy = [
      c.cleared ? '已清除' : '',
      (g.waves || []).length ? `增援還有 ${g.waves.length} 波` : '',
      g.wavePend ? '增援預告中' : '',
      (g.encGroups || []).some((q) => q.pend) ? '敵群還沒派出' : '',
      (g.spawnQ || []).length ? '生成排隊中' : '',
      c.ss.intel && !c.ss.intel.done ? '資料終端' : '',
      (c.ss.convoy || []).some((a) => !a.dead && !a.arrived) ? '車隊還沒到' : '',
      c.ss.front && !c.ss.front.done ? '戰線的據點' : '',
      c.ss.col && !c.ss.col.done ? '大型兵器' : '',
      c.ss.ext && c.ss.ext.ph < 3 ? '撤離' : '',
    ]
      .filter(Boolean)
      .join('、');
  if (!c || !c.ss) return;
  const ss = c.ss;
  if (ss.intel) ss.intel.done = true;
  if (ss.pad) ss.pad.used = true;
  for (const a of ss.convoy || []) a.arrived = true;
  for (const q of g.encGroups || []) q.pend = null;
  g.guardPend = [];
  g.spawnQ = [];
  g.waves = [];
  g.wavePend = null;
  // 一般的大傷害（1e12 這種數字會讓音量、風格評價變成無限大）
  for (const e of g.enemies) {
    if (e.dead || e.team === 'player') continue;
    const c0 = e.center();
    if (!Number.isFinite(c0.x + c0.y + c0.z) || !Number.isFinite(e.hp)) {
      // 位置或 AP 不是有限值：遊戲本身的 bug，記下來（不要在這裡擋掉，報告裡要看得到）
      const B = window.__bot;
      if (B)
        B.log.push({ nan: [e.etype || e.ai, e.name, e.vehKey, e.hp, e.pos.x, e.pos.y, e.pos.z].join(' ') });
      window.__nanEnt = window.__nanEnt || [];
      window.__nanEnt.push({
        ai: e.ai,
        et: e.etype,
        name: e.name,
        vk: e.vehKey,
        hp: e.hp,
        pos: [e.pos.x, e.pos.y, e.pos.z],
      });
      continue;
    }
    e.takeDamage(Math.max(1, e.hp) * 4 + 1000, 0, g.player, c0);
  }
  if (!c.exits.length && ss.brk) {
    c.cleared = true;
    g.campSpawnExits();
  }
  // 主線擴充的新區段類型（game/seg-ops.js、seg-colossus.js）：撤離直接裝載完成、戰線與大型兵器算完成
  if (ss.ext && ss.ext.ph < 3) g.segExtractDone();
  if (ss.front && !ss.front.done) {
    ss.front.done = true;
    g.campCleared();
  }
  if (ss.col && !ss.col.done) {
    ss.col.done = true;
    g.campCleared();
  }
}

// 這一段的統計與卡頓（頁面裡算，只回傳摘要）
// --wrapdbg：無邊界地圖的通用掃描（game/torus.js 的 wrapDeep）每一個欄位底下走過幾個節點（找越積越多的陣列）
function wrapCount() {
  const g = window.__game;
  const SKIP_G =
    /^(world|scene|renderer|camera|save|net|fx|sfx|stylePipe|garagePipe|post|water|garageScene|hub|hubS|hangar|hg|cine|cineSets|lab|mapv|ed|ctrl|keys|pad|mouse|touch|styleP|tfx|textFx|gaze|player|players|enemies|allies|vehicles|projectiles|popups|bountyPops|wrapHooks|crushW)$/;
  const SKIP_E =
    /^(game|world|model|def|defs|asm|stats|pilot|weapons|opts0|target|lock|lockTarget|lastHitEnt|lastHitBy|parent|owner|src|pos|vel)$/;
  const seen = new Set([g, g.world, g.scene]);
  const cnt = {};
  let cur = '';
  const walk = (o, d, maxD, skip) => {
    if (!o || typeof o !== 'object' || seen.has(o)) return;
    seen.add(o);
    cnt[cur] = (cnt[cur] || 0) + 1;
    if (Array.isArray(o)) {
      for (const v of o) if (v && typeof v === 'object') walk(v, d + 1, maxD, skip);
      return;
    }
    if (o.isObject3D || o.isMaterial || o.isBufferGeometry || o.isTexture || ArrayBuffer.isView(o)) return;
    if (o.isVector3 || o.isBox3) return;
    if (d >= maxD) return;
    if (o instanceof Map) {
      for (const v of o.values()) walk(v, d + 1, maxD, skip);
      return;
    }
    if (o instanceof Set || o instanceof WeakMap || o instanceof WeakSet || o instanceof Node) return;
    for (const k in o) {
      const v = o[k];
      if (v && typeof v === 'object' && !skip.test(k)) walk(v, d + 1, maxD, skip);
    }
  };
  const ents = [g.players, g.enemies, g.allies, g.vehicles].flat().filter(Boolean);
  for (const e of ents) seen.add(e);
  for (const p of g.projectiles || []) seen.add(p);
  for (const e of ents)
    for (const k in e) {
      if (SKIP_E.test(k)) continue;
      cur = 'e.' + k;
      walk(e[k], 1, 3, SKIP_E);
    }
  for (const k in g) {
    if (SKIP_G.test(k)) continue;
    cur = 'g.' + k;
    walk(g[k], 1, 4, SKIP_G);
  }
  const tot = Object.values(cnt).reduce((a, b) => a + b, 0);
  return (
    `合計 ${tot}、機體 ${ents.length}；` +
    Object.entries(cnt)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 15)
      .map(([k, v]) => `${k} ${v}`)
      .join('、')
  );
}

// 沒出聲的分兩種：有素材但還沒載入（真的沒出聲）／根本沒有這個鍵的素材（呼叫端多半改播後備的聲音：
// 先試 e_ 再試 foe_、空域的合成風聲…，只列成參考）
const SFX3_KEYS = new Set(
  (fs.existsSync(path.join(ROOT, 'src/assets/sfx3'))
    ? fs.readdirSync(path.join(ROOT, 'src/assets/sfx3'))
    : []
  ).map((f) => f.replace(/_\d+\.mp3$/, '')),
);
function splitMiss(a) {
  if (!a || !a.miss) return;
  const late = {},
    none = {};
  let n = 0;
  for (const [k, v] of Object.entries(a.miss)) {
    if (SFX3_KEYS.has(k)) {
      late[k] = v;
      n += v.n;
    } else none[k] = v;
  }
  a.miss = late;
  a.missN = n;
  a.noAsset = none;
}

function segSum(o) {
  const W = window.__prof,
    g = window.__game;
  const fr = W.frames;
  const t00 = o.t0;
  const sh = window.__sh.filter((x) => x.t >= t00);
  const lt = window.__lt.filter((x) => x.t >= t00);
  const q = (a, p) => (a.length ? +a[Math.min(a.length - 1, Math.floor(a.length * p))].toFixed(1) : 0);
  // 「戰場準備中」結束的那一格（之後才是玩家看得到的遊戲；進場的 3 秒從這裡算）
  let pi = -1;
  for (let i = 0; i < fr.length; i++) if (fr[i].prep) pi = i;
  const tGo = pi >= 0 && fr[pi + 1] ? fr[pi + 1].t0 : o.tPlay;
  const prepMs = Math.round(tGo - o.tPlay);
  const play = fr.filter((r) => r.st === 'play' && !r.bot && !r.prep);
  const steady = play.filter((r) => r.t0 - tGo >= 3000);
  const ms = steady.map((r) => r.ms).sort((a, b) => a - b);
  const gaps = steady.map((r) => r.gap).sort((a, b) => a - b);
  const avg = (a, k) => (a.length ? +(a.reduce((s, r) => s + (r[k] || 0), 0) / a.length).toFixed(1) : 0);
  const sec = {};
  for (const r of steady) for (const k in r.sec) sec[k] = (sec[k] || 0) + r.sec[k];
  for (const k in sec) sec[k] = +(sec[k] / Math.max(1, steady.length)).toFixed(2);
  // 卡頓：兩格間隔超過門檻（玩家感覺到的停頓）
  const hitches = [];
  for (let i = 1; i < fr.length; i++) {
    const r = fr[i];
    if (r.st !== 'play' || r.gap < o.hitch || r.bot || fr[i - 1].bot || r.prep || fr[i - 1].prep) continue;
    const prev = fr[i - 1];
    const w0 = prev.t0,
      w1 = r.t0 + r.ms;
    const links = sh.filter((x) => x.t >= w0 && x.t <= w1);
    const lts = lt.filter((x) => x.t + x.d >= w0 && x.t <= w1);
    const ev = W.ev.filter((e) => e.f === i && e.tag[0] === '!').map((e) => e.tag.slice(1) + ' ' + e.ms);
    // 上一格的主迴圈＋這一格以前、迴圈以外的時間
    const outside = r.gap - prev.ms;
    const secs = Object.entries(prev.sec)
      .filter(([, v]) => v >= 3)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => k + ' ' + v.toFixed(0));
    const secsNow = Object.entries(r.sec)
      .filter(([, v]) => v >= 3)
      .sort((a, b) => b[1] - a[1])
      .map(([k, v]) => k + ' ' + v.toFixed(0));
    const linkMs = links.reduce((s, x) => s + x.ms, 0);
    // 原因的歸類（間隔是「上一格的主迴圈＋迴圈外」，這一格自己的耗時算到下一個間隔）
    let cause;
    const evPrev = W.ev.filter((e) => e.f === i - 1 && e.tag[0] === '!');
    if (linkMs >= 15) cause = '著色器編譯';
    else if (prev.gc >= 4 || r.gc >= 4) cause = 'GC';
    else if (evPrev.length && evPrev.some((e) => e.ms >= 8)) {
      const e = evPrev.slice().sort((a, b) => b.ms - a.ms)[0];
      cause = '事件:' + e.tag.slice(1);
    } else if (prev.ms >= o.hitch * 0.6) cause = '主迴圈:' + (secs[0] ? secs[0].split(' ')[0] : '其他');
    else if (outside >= o.hitch * 0.6) cause = lts.length ? '迴圈外的長任務' : '迴圈外（顯示卡／瀏覽器）';
    else cause = '混合';
    hitches.push({
      t: +((r.t0 - tGo) / 1000).toFixed(1),
      gap: +r.gap.toFixed(0),
      loop: +prev.ms.toFixed(0),
      out: +outside.toFixed(0),
      cause,
      sec: secs,
      secNext: secsNow,
      ev: [...evPrev.map((e) => e.tag.slice(1) + ' ' + e.ms), ...ev],
      sh: links.length
        ? `${links.length} 個 ${linkMs} ms（${[...new Set(links.map((x) => x.name))].slice(0, 3).join('、')}）`
        : '',
      lt: lts.map((x) => Math.round(x.d)).join(','),
      prog: prev.prog + r.prog,
      geo: prev.geo,
      gc: prev.gc || r.gc,
      en: r.en,
      calls: r.calls,
      open: r.t0 - tGo < 3000,
    });
  }
  const cam = g.camp || {};
  const ss = cam.ss || {};
  const W2 = g.world || {};
  // 平均 fps、最差 1% 的 fps、小卡頓（33 ms～門檻）、段尾的記憶體（找洩漏：同一個網頁連打下去會不會一直變大）
  const gsum = steady.reduce((s, r) => s + r.gap, 0);
  const worst1 = gaps.slice(Math.floor(gaps.length * 0.99));
  const I = g.renderer.info;
  const out = {
    fps: gsum ? +((steady.length * 1000) / gsum).toFixed(1) : 0,
    low1: worst1.length ? +((worst1.length * 1000) / worst1.reduce((s, v) => s + v, 0)).toFixed(1) : 0,
    mini: steady.filter((r) => r.gap >= 33 && r.gap < o.hitch).length,
    mem: {
      heap: fr.length ? fr[fr.length - 1].hp : 0,
      geo: I.memory.geometries,
      tex: I.memory.textures,
      prog: I.programs ? I.programs.length : 0,
    },
    prep: prepMs,
    frames: play.length,
    secs: +((fr.length ? fr[fr.length - 1].t0 - o.tPlay : 0) / 1000).toFixed(1),
    cpu: { p50: q(ms, 0.5), p90: q(ms, 0.9), p99: q(ms, 0.99), max: q(ms, 1) },
    gap: { p50: q(gaps, 0.5), p90: q(gaps, 0.9), p99: q(gaps, 0.99), max: q(gaps, 1) },
    calls: avg(steady, 'calls'),
    tris: Math.round(avg(steady, 'tris')),
    en: avg(steady, 'en'),
    enMax: steady.reduce((m, r) => Math.max(m, r.en || 0), 0),
    sec,
    hitch: hitches.filter((h) => !h.open).length,
    hitchOpen: hitches.filter((h) => h.open).length,
    hitches,
    shPlay: {
      n: sh.filter((x) => x.st === 'play').length,
      ms: sh.filter((x) => x.st === 'play').reduce((s, x) => s + x.ms, 0),
    },
    variant: W2.variantKey || (W2.opt && W2.opt.variant) || '',
    landmark: (W2.landmark && W2.landmark.name) || '',
    zone: W2.zoneShape || '',
    size: W2.size,
    props: (W2.props || []).length,
    type: ss.type,
    bot: {
      tp: window.__bot.tp,
      forced: window.__bot.forced,
      log: window.__bot.log.slice(-20),
      nanAt: window.__nanAt,
    },
  };
  // 聲音：音訊時鐘的跳動（兩格之間輸出時間戳和畫面時鐘的差變了 AO_JUMP ms 以上＝斷音或補了靜音）
  const AO_JUMP = 20;
  const A = W.au || {};
  const glitch = [];
  let lastAo = null,
    aoN = 0,
    aoJit = [];
  for (let i = 0; i < fr.length; i++) {
    const r = fr[i];
    if (r.ao === undefined || r.st !== 'play' || r.prep) {
      lastAo = null;
      continue;
    }
    if (lastAo !== null) {
      const dj = r.ao - lastAo;
      aoN++;
      aoJit.push(Math.abs(dj));
      if (Math.abs(dj) >= AO_JUMP)
        glitch.push({ t: +((r.t0 - tGo) / 1000).toFixed(1), ms: +dj.toFixed(0), gap: +r.gap.toFixed(0) });
    }
    lastAo = r.ao;
  }
  aoJit.sort((a, b) => a - b);
  const voice = (A.voice || []).map((v) => ({
    ...v,
    t: fr[v.f] ? +((fr[v.f].t0 - tGo) / 1000).toFixed(1) : null,
  }));
  out.audio = {
    glitch: glitch.length,
    glitchList: glitch.slice(0, 20),
    aoJitP99: q(aoJit, 0.99),
    aoN,
    susp: fr.filter((r) => r.as).length,
    plays: A.plays || 0,
    vmax: A.vmax || 0,
    missN: A.missN || 0,
    miss: A.miss || {},
    dropN: A.dropN || 0,
    drop: A.drop || {},
    steal: A.steal || 0,
    voice,
    bgm: (A.bgm || []).map((b) => ({ ...b, t: fr[b.f] ? +((fr[b.f].t0 - tGo) / 1000).toFixed(1) : null })),
  };
  out.left = window.__bot.left || null;
  out.leftWhy = window.__bot.leftWhy || '';
  out.fails = window.__bot.fails || 0;
  out.death = window.__bot.death || null;
  // 原地清空（頁面裡的包裝函式拿著同一個物件）
  if (W.au)
    Object.assign(W.au, {
      miss: {},
      missN: 0,
      drop: {},
      dropN: 0,
      steal: 0,
      plays: 0,
      vmax: 0,
      voice: [],
      bgm: [],
    });
  // 下一段重新記錄
  W.frames.length = 0;
  W.ev.length = 0;
  W.nb.length = 0;
  return out;
}

async function runSortie(browser, sid, done, seen) {
  const ctx = await browser.newContext({ viewport: { width: VW, height: VH } });
  const page = await ctx.newPage();
  const errs = [];
  let res = null;
  // 同樣的錯誤只記一次（次數、第一次的呼叫堆疊、第幾段）
  page.on('pageerror', (e) => {
    const m = String(e.message);
    let x = errs.find((y) => y.m === m);
    if (!x)
      errs.push(
        (x = { m, n: 0, seg: res ? res.segs.length + 1 : 0, stack: String(e.stack || '').slice(0, 1500) }),
      );
    x.n++;
  });
  await page.addInitScript(initScript);
  await page.addInitScript(() => (window.__warmAsync = true));
  if (args.raid) await page.addInitScript(() => (window.__raid = true));
  if (args.nomv) await page.addInitScript(() => (window.__mvOff = true)); // 不放地圖上的載具（比較用，game/map-veh.js）
  const LEARN = path.join(OUTD, 'warm.json');
  if (args.learn && fs.existsSync(LEARN))
    await page.addInitScript(
      (s) => localStorage.setItem('mech_cordon_shader_warm2', s),
      fs.readFileSync(LEARN, 'utf8'),
    );
  res = { sid, segs: [], errs };
  try {
    await page.goto(require('url').pathToFileURL(path.join(DIST, 'mech-cordon.html')).href + '?test&tile=32');
    await page.waitForFunction(() => window.__game, null, { timeout: 60000 });
    await sleep(1500);
    await page.click('#btnSaves');
    await page.click('#saveSlots [data-slot="1"] [data-act="new"]');
    await page.waitForFunction(() => window.__game.state === 'garage', null, { timeout: 30000 });
    await sleep(2000);
    await page.evaluate(instrument);
    await page.evaluate(botInstall, { dmg: DMG, seen });
    const nSeg = await page.evaluate(
      ([sid, types, maxSeg]) => {
        const g = window.__game;
        window.__reseed(4242);
        g.encLazy = true; // 和玩家的瀏覽器相同（?test 時預設關掉）
        g.autoPickMod = true; // 三選一、抉擇說明卡不擋住流程
        if (window.__raid) g.raidForce = true; // --raid：機獸出擊一定有獅型亂入（game/beast-raid.js）
        g.save.level = Math.max(g.save.level || 1, 12);
        window.__prof.on = true;
        g.campBegin(sid, types ? { types } : {});
        const n = g.camp ? g.campSortie().segs.length : 0;
        return maxSeg ? Math.min(n, maxSeg) : n;
      },
      [sid, args.types ? String(args.types).split(',') : null, +args.segs || 0],
    );
    const retries = {};
    for (let seg = 0; seg < nSeg; seg++) {
      // 轉場畫面：等一下再「直接出擊」
      await page.waitForFunction(() => window.__game.state === 'camptrans', null, { timeout: 60000 });
      await sleep(1200);
      const go = await page.evaluate(() => {
        const g = window.__game,
          B = window.__bot;
        Object.assign(B, {
          on: false,
          segT: 0,
          tp: 0,
          forced: false,
          exit: null,
          tgt: null,
          log: [],
          left: null,
          leftWhy: '',
          hurt: [],
          death: null,
        });
        window.__botFlag = 0;
        window.__prof.frames.length = 0;
        window.__prof.ev.length = 0;
        const t0 = performance.now();
        g.campGo();
        return { t0, sync: Math.round(performance.now() - t0) };
      });
      await page.waitForFunction(() => window.__game.state === 'play' && window.__game.player, null, {
        timeout: 120000,
      });
      // 預熱（warmBusy）結束、第一格畫出來
      await page.waitForFunction(
        () => !window.__game.warmBusy && window.__prof.frames.some((r) => r.st === 'play'),
        null,
        {
          timeout: 120000,
        },
      );
      const meta = await page.evaluate(() => {
        const g = window.__game;
        const f = window.__prof.frames.find((r) => r.st === 'play');
        window.__bot.on = true;
        const so = g.campSortie();
        return {
          tPlay: f.t0,
          theme: so.segs[g.camp.seg].theme,
          type: g.campSegType(),
          name: g.campSegName(),
          boss: !!g.isBossLevel,
        };
      });
      const tStart = Date.now();
      let state = 'play',
        forcedAt = 0;
      for (;;) {
        await sleep(500);
        state = await page.evaluate(() => window.__game.state);
        if (state !== 'play' && state !== 'modpick' && state !== 'leaving') break;
        const el = (Date.now() - tStart) / 1000;
        if (el > SEG_SECS && !forcedAt) {
          forcedAt = el;
          await page.evaluate(botForce);
        }
        if (forcedAt && el > forcedAt + 40) {
          // 走不到出口：直接站進去
          await page.evaluate(() => {
            const g = window.__game,
              c = g.camp;
            if (c && c.exits && c.exits.length) {
              const e = c.exits[window.__bot.exit || 0] || c.exits[0];
              g.player.pos.set(e.pos.x, e.pos.y + 0.5, e.pos.z);
            } else if (c && !c.cleared) g.campCleared();
          });
        }
        if (forcedAt && el > forcedAt + 80) break;
      }
      // 「結束中」可能是出擊完成、也可能是目標失敗（2.6 秒後才進失敗畫面）：等它落定
      for (let i = 0; i < 12 && state === 'ending'; i++) {
        await sleep(500);
        state = await page.evaluate(() => window.__game.state);
      }
      if (args.wrapdbg) console.log('    掃描的節點數（前 15）：' + (await page.evaluate(wrapCount)));
      const s = await page.evaluate(segSum, { t0: go.t0, tPlay: meta.tPlay, hitch: HITCH });
      splitMiss(s.audio);
      const row = { seg, ...meta, sync: go.sync, warm: Math.round(meta.tPlay - go.t0), end: state, ...s };
      seen[row.type] = (seen[row.type] || 0) + 1;
      await page.evaluate((s) => (window.__bot.seen = s), seen);
      res.segs.push(row);
      // 每段都先寫一次（被記憶體防護停掉時，跑完的段照樣留著；mem 標記讓 --resume 跳過這個出擊）
      if (PARTIAL_JF) {
        done[sid] = Object.assign({}, res, { partial: 'mem' });
        fs.writeFileSync(PARTIAL_JF, JSON.stringify(done, null, 1));
      }
      console.log(
        `  ${sid} 段 ${seg + 1}/${nSeg} ${meta.theme} ${row.variant || ''} ${meta.type}${meta.boss ? '(Boss)' : ''}：` +
          `進場 ${row.sync}+${row.prep} ms、${row.secs} 秒、主迴圈 p50 ${row.cpu.p50} p99 ${row.cpu.p99}、` +
          `間隔 p99 ${row.gap.p99} 最長 ${row.gap.max}、fps ${row.fps}／1% ${row.low1}、卡頓 ${row.hitch}（進場 ${row.hitchOpen}）小 ${row.mini}、` +
          `繪製 ${row.calls}、敵 ${row.en}/${row.enMax}、heap ${row.mem.heap} MB 幾何 ${row.mem.geo} 貼圖 ${row.mem.tex}` +
          (row.bot.forced ? '、逾時強制清除' : '') +
          (row.bot.tp ? `、脫困瞬移 ${row.bot.tp}` : '') +
          (row.audio
            ? `；聲音：斷音 ${row.audio.glitch}、沒出聲 ${row.audio.missN}、被丟掉 ${row.audio.dropN}、語音 ${row.audio.voice.length} 句（最晚 ${Math.max(0, ...row.audio.voice.filter((v) => v.d > 0).map((v) => v.ms))} ms）、換曲 ${row.audio.bgm.length} 次（最晚 ${Math.max(0, ...row.audio.bgm.map((b) => b.ms))} ms）`
            : ''),
      );
      if (state === 'ending' || state === 'result' || state === 'epilogue' || state === 'story') break;
      // --full：被判定失敗（自動操作的玩家不會被擊破，所以是目標失敗）時從紀錄點重打這一段
      if (FULL && state === 'campfail') {
        const why = await page.evaluate(() => {
          const g = window.__game;
          const t = document.getElementById('cfTitle');
          return (t && t.textContent) || g.campKilledBy || '';
        });
        row.failWhy = why;
        const n = (retries[seg] = (retries[seg] || 0) + 1);
        console.log(`  ${sid}：段 ${seg + 1} 失敗（${why}），從紀錄點重打（第 ${n} 次）`);
        if (row.death) console.log(`    被擊破：${JSON.stringify(row.death)}`);
        if (n <= 2) {
          await page.evaluate(() => window.__game.campRetry(false));
          seg--;
          continue;
        }
      }
      if (state !== 'camptrans') {
        console.log(`  ${sid}：段 ${seg + 1} 結束在 ${state}，這個出擊停在這裡`);
        res.stop = state;
        break;
      }
    }
    const learned = await page.evaluate(() => localStorage.getItem('mech_cordon_shader_warm2'));
    if (learned && args.learn) fs.writeFileSync(LEARN, learned);
  } catch (e) {
    res.error = String(e && e.message);
    console.log(`  ${sid}：${res.error}`);
  } finally {
    await ctx.close();
  }
  done[sid] = res;
}

// ---------- 報告 ----------
function report(all) {
  const L = [];
  const segs = Object.values(all).flatMap((r) => r.segs.map((s) => ({ sid: r.sid, ...s })));
  L.push(`# 主線各區段的卡頓量測（${TAG}）`, '');
  L.push(
    `門檻：兩格間隔 ≥ ${HITCH} ms 算一次卡頓；「進場」＝「戰場準備中」結束後 3 秒內（準備畫面中的停頓不算卡頓，另記在「進場」欄的預熱）。自動操作的傷害 ×${DMG}、一段最多 ${SEG_SECS} 秒${FULL ? '（--full：敵人全部打完才走、失敗時從紀錄點重打）' : ''}。`,
    '',
  );
  // 原因的總計
  const by = {};
  for (const s of segs)
    for (const h of s.hitches) {
      const k = (h.open ? '進場・' : '') + h.cause;
      const b = (by[k] = by[k] || { n: 0, ms: 0, worst: 0, at: '' });
      b.n++;
      b.ms += h.gap - 16.7;
      if (h.gap > b.worst) {
        b.worst = h.gap;
        b.at = `${s.sid} 段${s.seg + 1}（${s.theme} ${s.type}）`;
      }
    }
  L.push(
    '## 卡頓原因的總計',
    '',
    '| 原因 | 次數 | 多出的時間合計 | 最長 | 最長的位置 |',
    '|---|---|---|---|---|',
  );
  for (const [k, b] of Object.entries(by).sort((a, b) => b[1].ms - a[1].ms))
    L.push(`| ${k} | ${b.n} | ${(b.ms / 1000).toFixed(1)} s | ${b.worst} ms | ${b.at} |`);
  // 主迴圈的事件與各段：哪個方法最常出現在卡頓裡
  const tags = {};
  for (const s of segs)
    for (const h of s.hitches)
      for (const x of [...h.ev, ...h.sec]) {
        const k = x.replace(/ [\d.]+$/, '');
        const v = +(/ ([\d.]+)$/.exec(x) || [0, 0])[1];
        const t = (tags[k] = tags[k] || { n: 0, ms: 0, max: 0 });
        t.n++;
        t.ms += v;
        t.max = Math.max(t.max, v);
      }
  L.push(
    '',
    '## 卡頓裡出現的方法與事件（上一格的主迴圈）',
    '',
    '| 名稱 | 出現次數 | 合計 | 最長 |',
    '|---|---|---|---|',
  );
  for (const [k, t] of Object.entries(tags)
    .sort((a, b) => b[1].ms - a[1].ms)
    .slice(0, 40))
    L.push(`| ${k} | ${t.n} | ${Math.round(t.ms)} ms | ${Math.round(t.max)} ms |`);
  // 主題的平時負擔
  const th = {};
  for (const s of segs) {
    const t = (th[s.theme] = th[s.theme] || { n: 0, cpu: 0, gap: 0, calls: 0, en: 0, hit: 0, secs: 0 });
    t.n++;
    t.cpu += s.cpu.p50;
    t.gap += s.gap.p50;
    t.calls += s.calls;
    t.en += s.en;
    t.hit += s.hitch;
    t.secs += s.secs;
  }
  L.push(
    '',
    '## 各主題的平時負擔（每段的中位數平均）',
    '',
    '| 主題 | 段數 | 主迴圈 p50 | 間隔 p50 | 繪製次數 | 在場敵人 | 卡頓／分鐘 |',
    '|---|---|---|---|---|---|---|',
  );
  for (const [k, t] of Object.entries(th).sort((a, b) => b[1].cpu / b[1].n - a[1].cpu / a[1].n))
    L.push(
      `| ${k} | ${t.n} | ${(t.cpu / t.n).toFixed(1)} | ${(t.gap / t.n).toFixed(1)} | ${Math.round(t.calls / t.n)} | ${(t.en / t.n).toFixed(1)} | ${((t.hit / Math.max(1, t.secs)) * 60).toFixed(1)} |`,
    );
  // 每一段
  L.push(
    '',
    '## 每一段',
    '',
    '| 出擊 | 段 | 主題／變體 | 類型 | 進場（同步＋準備畫面） | 秒 | 主迴圈 p50／p99 | 間隔 p99／最長 | fps 平均／最差 1% | 卡頓（進場）／小卡頓 | 繪製 | 敵（最多） | heap MB／幾何／貼圖 | 各段平均前三 | 備註 |',
    '|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|',
  );
  for (const s of segs) {
    const top = Object.entries(s.sec)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([k, v]) => `${k} ${v}`)
      .join('、');
    const note = [s.bot.forced && '逾時', s.bot.tp && `瞬移 ${s.bot.tp}`, s.landmark]
      .filter(Boolean)
      .join('、');
    L.push(
      `| ${s.sid} | ${s.seg + 1} | ${s.theme} ${s.variant || ''} | ${s.type}${s.boss ? '(Boss)' : ''} | ${s.sync}＋${s.prep !== undefined ? s.prep : s.warm - s.sync} ms | ${s.secs} | ${s.cpu.p50}／${s.cpu.p99} | ${s.gap.p99}／${s.gap.max} | ${s.fps || ''}／${s.low1 || ''} | ${s.hitch}（${s.hitchOpen}）／${s.mini || 0} | ${s.calls} | ${s.en}（${s.enMax}） | ${s.mem ? `${s.mem.heap}／${s.mem.geo}／${s.mem.tex}` : ''} | ${top} | ${note} |`,
    );
  }
  // 最長的卡頓
  const worst = segs
    .flatMap((s) => s.hitches.map((h) => ({ s, h })))
    .sort((a, b) => b.h.gap - a.h.gap)
    .slice(0, 60);
  L.push('', '## 最長的 60 次卡頓', '');
  for (const { s, h } of worst)
    L.push(
      `- **${h.gap} ms** ${s.sid} 段${s.seg + 1}（${s.theme} ${s.type}）${h.t} 秒${h.open ? '（進場）' : ''}：${h.cause}；主迴圈 ${h.loop}、迴圈外 ${h.out}` +
        (h.sec.length ? `；${h.sec.join('、')}` : '') +
        (h.ev.length ? `；事件 ${h.ev.join('、')}` : '') +
        (h.sh ? `；著色器 ${h.sh}` : '') +
        (h.lt ? `；長任務 ${h.lt}` : '') +
        (h.gc ? `；GC ${h.gc} MB` : '') +
        `；程式 +${h.prog}、幾何 ${h.geo >= 0 ? '+' : ''}${h.geo}、敵 ${h.en}、繪製 ${h.calls}`,
    );
  // ---------- 聲音與影音同步 ----------
  const au = segs.filter((s) => s.audio);
  if (au.length) {
    const sum = (f) => au.reduce((a, s) => a + (f(s) || 0), 0);
    const voices = au.flatMap((s) => (s.audio.voice || []).map((v) => ({ s, v })));
    const played = voices.filter((x) => x.v.d > 0);
    const late = played.filter((x) => x.v.ms > 1500);
    const vms = played.map((x) => x.v.ms).sort((a, b) => a - b);
    const bgms = au.flatMap((s) => (s.audio.bgm || []).map((b) => ({ s, b })));
    const bms = bgms
      .filter((x) => x.b.ok)
      .map((x) => x.b.ms)
      .sort((a, b) => a - b);
    const qq = (a, p) => (a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0);
    L.push(
      '',
      '## 聲音與影音同步',
      '',
      `- 斷音（音訊時鐘跳動 ≥ 20 ms）：${sum((s) => s.audio.glitch)} 次（平時每格的抖動 p99 最大 ${Math.max(...au.map((s) => s.audio.aoJitP99))} ms）；音訊停住的格數 ${sum((s) => s.audio.susp)}`,
      `- 音效：播放 ${sum((s) => s.audio.plays)} 次、同時發聲最多 ${Math.max(...au.map((s) => s.audio.vmax))} 個；` +
        `要播時素材還沒載入（沒出聲）${sum((s) => s.audio.missN)} 次、發聲數滿了被丟掉 ${sum((s) => s.audio.dropN)} 次、搶走別的聲音 ${sum((s) => s.audio.steal)} 次`,
      `- 通訊語音：${voices.length} 句、實際唸出 ${played.length} 句；通訊框出現到開始唸 p50 ${qq(vms, 0.5)} ms、p90 ${qq(vms, 0.9)} ms、最長 ${qq(vms, 1)} ms；` +
        `超過 1.5 秒（字幕先出來、語音晚到＝不同步）${late.length} 句`,
      `- 配樂換曲：${bgms.length} 次、換成功 ${bms.length} 次；從要換到新的一首開始 p50 ${qq(bms, 0.5)} ms、最長 ${qq(bms, 1)} ms`,
      '',
    );
    const missK = {};
    for (const s of au)
      for (const [k, m] of Object.entries(s.audio.miss || {})) {
        const x = (missK[k] = missK[k] || { n: 0, at: [] });
        x.n += m.n;
        if (x.at.length < 3) x.at.push(`${s.sid} 段${s.seg + 1}`);
      }
    if (Object.keys(missK).length) {
      L.push('### 要播時還沒載入的音效（這幾次沒出聲）', '', '| 音效 | 次數 | 出現在 |', '|---|---|---|');
      for (const [k, x] of Object.entries(missK)
        .sort((a, b) => b[1].n - a[1].n)
        .slice(0, 40))
        L.push(`| ${k} | ${x.n} | ${x.at.join('、')} |`);
      L.push('');
    }
    const noK = {};
    for (const s of au)
      for (const [k, m] of Object.entries(s.audio.noAsset || {})) noK[k] = (noK[k] || 0) + m.n;
    if (Object.keys(noK).length) {
      L.push(
        '### 沒有自己素材的音效鍵（參考：呼叫端多半改播後備的聲音）',
        '',
        Object.entries(noK)
          .sort((a, b) => b[1] - a[1])
          .slice(0, 30)
          .map(([k, n]) => `${k} ${n}`)
          .join('、'),
        '',
      );
    }
    const dropK = {};
    for (const s of au)
      for (const [k, n] of Object.entries(s.audio.drop || {})) dropK[k] = (dropK[k] || 0) + n;
    if (Object.keys(dropK).length) {
      L.push('### 發聲數滿了被丟掉的音效', '', '| 音效 | 次數 |', '|---|---|');
      for (const [k, n] of Object.entries(dropK)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 25))
        L.push(`| ${k} | ${n} |`);
      L.push('');
    }
    if (late.length) {
      L.push('### 語音比字幕晚的通訊（超過 1.5 秒）', '');
      for (const { s, v } of late.sort((a, b) => b.v.ms - a.v.ms).slice(0, 30))
        L.push(`- ${v.ms} ms：${s.sid} 段${s.seg + 1} ${v.t} 秒（${v.kind}）${v.k}`);
      L.push('');
    }
    const slowB = bgms.filter((x) => x.b.ms > 500).sort((a, b) => b.b.ms - a.b.ms);
    if (slowB.length) {
      L.push('### 換曲超過 0.5 秒的配樂', '');
      for (const { s, b } of slowB.slice(0, 30))
        L.push(`- ${b.ms} ms：${s.sid} 段${s.seg + 1} ${b.t} 秒 強度 ${b.key} → ${b.name || '（沒換成）'}`);
      L.push('');
    }
    const gl = au.flatMap((s) => (s.audio.glitchList || []).map((g) => ({ s, g })));
    if (gl.length) {
      L.push('### 斷音的位置', '');
      for (const { s, g } of gl.sort((a, b) => Math.abs(b.g.ms) - Math.abs(a.g.ms)).slice(0, 40))
        L.push(
          `- 跳 ${g.ms} ms：${s.sid} 段${s.seg + 1}（${s.theme} ${s.type}）${g.t} 秒，那一格的畫面間隔 ${g.gap} ms`,
        );
      L.push('');
    }
  }
  // ---------- 沒打完（逾時強制清除）與失敗重打 ----------
  const forced = segs.filter((s) => s.bot && s.bot.forced);
  const failed = segs.filter((s) => s.failWhy);
  if (forced.length || failed.length) {
    L.push('## 沒打完的段與失敗重打', '');
    for (const s of forced)
      L.push(
        `- ${s.sid} 段${s.seg + 1}（${s.theme} ${s.type}）逾時強制清除：` +
          (s.left && s.left.length
            ? '剩下 ' +
              s.left
                .map((e) =>
                  e.ai === undefined
                    ? e.k
                    : `${e.k}（距離 ${e.d} m、離地 ${e.h} m、AP ${e.hp}%${e.nl ? '、不能鎖定' : ''}${e.gd ? '、據點守衛' : ''}）`,
                )
                .join('、')
            : '敵人已經打完') +
          (s.leftWhy ? `；卡在：${s.leftWhy}` : ''),
      );
    for (const s of failed)
      L.push(`- ${s.sid} 段${s.seg + 1}（${s.theme} ${s.type}）失敗：${s.failWhy}，從紀錄點重打`);
    L.push('');
  }
  const errs = Object.values(all).flatMap((r) => [
    ...(r.errs || []).map((e) =>
      typeof e === 'string'
        ? `${r.sid}：${e}`
        : `${r.sid} 段 ${e.seg}：${e.m}（${e.n} 次）\n\n    ` + e.stack.split('\n').join('\n    '),
    ),
    r.error && `${r.sid}：${r.error}`,
  ]);
  if (errs.filter(Boolean).length)
    L.push('', '## 頁面錯誤', '', ...errs.filter(Boolean).map((e) => '- ' + e));
  return L.join('\n') + '\n';
}

// 被別的腳本 require 時（scripts/full-play.js）只匯出自動操作的玩家，不跑量測
module.exports = { botInstall, botForce };
if (require.main === module)
  (async () => {
    const { SORTIES } = await import(
      require('url').pathToFileURL(path.join(ROOT, 'src/data/campaign.js')).href
    );
    // 第 2、3 周目的委託（c1x～c8x、c1y～c8y）標在簡報的 cycle（data/story.js 的 BRIEFINGS），出擊本身沒有標
    const { BRIEFINGS } = await import(
      require('url').pathToFileURL(path.join(ROOT, 'src/data/story.js')).href
    );
    let ids = Object.keys(SORTIES).filter(
      (k) => args.all || !(SORTIES[k].cycle || (BRIEFINGS[k] && BRIEFINGS[k].cycle > 1)),
    );
    if (args.ch) ids = ids.filter((k) => String(SORTIES[k].chapter) === String(args.ch));
    if (args.only) ids = String(args.only).split(',');
    fs.mkdirSync(OUTD, { recursive: true });
    const JF = path.join(OUTD, `${TAG}.json`);
    PARTIAL_JF = JF;
    const all = args.resume && fs.existsSync(JF) ? JSON.parse(fs.readFileSync(JF, 'utf8')) : {};
    const seen = {};
    const browser = await launch();
    try {
      for (const sid of ids) {
        if (all[sid] && !all[sid].error) continue;
        console.log(`== ${sid} ${SORTIES[sid].name}`);
        await runSortie(browser, sid, all, seen);
        fs.writeFileSync(JF, JSON.stringify(all, null, 1));
        fs.writeFileSync(path.join(OUTD, `${TAG}.md`), report(all));
      }
    } finally {
      await browser.close();
    }
    console.log(`\n報告：${path.join(OUTD, TAG + '.md')}`);
  })().catch((e) => {
    console.error(e);
    process.exit(1);
  });
