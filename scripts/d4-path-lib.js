// 暗黑式的尋路：在一張實際的地圖（主題＋變體＋地標）上點幾個「直線走不過去」的落點與高處的頂面，讓機體照尋路走過去
// （冒煙測試 testTopD4Maps:<主題> 與 scripts/d4-path-bench.js 共用；docs/topdown-d4-design.md 第 3 期）
//   runD4Map(page, { theme, variant, landmark, ground, high, secs, seed })
//   每個落點的結果：ok＝走到了（水平 9 m、高度 6 m 以內）；legit＝沒走到但真的到不了（停在最接近的地方，
//   而且從停下的地方再用很大的上限搜尋也到不了）；其他＝失敗
/* global window, localStorage, THREE */
async function runD4Map(page, cfg) {
  return page.evaluate((cfg) => {
    const g = window.__game;
    if (g.world) g.clearMission();
    localStorage.setItem('mech_cordon_map', cfg.theme);
    localStorage.setItem('mech_cordon_variant', 'base');
    g.testWorldOpt = { variant: cfg.variant || undefined, landmark: cfg.landmark || undefined };
    g.ctrl.topCtl = 'd4';
    g.save.level = 1;
    g.padActive = g.touchActive = false;
    const tm0 = performance.now();
    g.startMission();
    g.testWorldOpt = null;
    g.devClear(); // 地圖互動裝置（陷阱留下的掩體會在跑的途中出現又消失）
    g.state = 'play';
    g.waves = [];
    g.wavePend = null;
    const genMs = performance.now() - tm0;
    // 不畫畫面（尋路與移動不看畫面；快好幾倍）：跑完拿掉這兩個實例上的函式、恢復原型的
    // （無邊界地圖的參考點在 renderMain 開頭的 wrapTick 搬：一定要照樣呼叫，不然參考點留在原地、走遠了地圖資料對不上）
    g.renderMain = () => {
      g.wrapTick();
      g.camera.updateMatrixWorld();
    };
    g.drawHud = () => {};
    const step = (n) => {
      for (let i = 0; i < n; i++) {
        g.pumpDt = 1 / 60;
        g.loop(performance.now());
      }
      g.pumpDt = 0;
    };
    const p = g.player,
      w = g.world;
    p.hp = p.maxHp = 1e9;
    // 留一台不動的敵人在很遠的地方（全部清掉的話任務會結束）
    let keep = null;
    const clearFoes = () => {
      g.waves = [];
      g.wavePend = null;
      for (const e of [...g.enemies]) if (e !== keep && e.depart) e.depart();
      if (!keep || keep.dead) {
        keep = g.spawnEnemy({ name: 'K', asm: p.asm, pal: 'enemy', ai: 'mt' });
        keep.updateAI = () => {};
        keep.hp = keep.maxHp = 1e9;
      }
      g.enemies = [keep];
      keep.pos.set(p.pos.x + 380, p.pos.y - 300, p.pos.z + 380);
    };
    clearFoes();
    step(5);
    clearFoes();
    g.mouse.x = window.innerWidth * 0.5;
    g.mouse.y = 4;
    let seed = cfg.seed || 777;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const nav = g.d4NavOf(p);
    const NF = { B: 1, S: 2, LAVA: 16 };
    const rad = p.radius * 0.8;
    // 中心：地標（有的話）或出生點
    const lm = w.landmark;
    const c0 = lm ? { x: lm.x, z: lm.z } : { x: p.pos.x, z: p.pos.z };
    const why = { col: 0, off: 0, nul: 0, blk: 0 };
    const free = (x, z, y) => {
      const [cx, cz] = w.collide(x, z, y, rad);
      if (Math.hypot(cx - x, cz - z) > 0.05) return (why.col++, false);
      if (w.offLimits(x, z)) return (why.off++, false);
      nav.sync(c0.x, c0.z); // 視窗放在測試區的中心（落點離中心最遠約 115 m）
      const L = nav.probe(x, z);
      if (!L) return (why.nul++, false);
      const l = L.reduce((a, b) => (Math.abs(b.h - y) < Math.abs(a.h - y) ? b : a));
      if (l.f & (NF.B | NF.LAVA | NF.CR)) return (why.blk++, false);
      // 在方塊的範圍裡（地上的落點被方塊蓋住：實際點下去會是方塊的頂面）
      for (const o of w.obsAt(x, z, 0))
        if (
          o.kind === 'box' &&
          !o.deck &&
          o.top > y + 0.6 * 3 &&
          Math.abs(w.dx(x, o.x)) < o.w / 2 + rad &&
          Math.abs(w.dx(z, o.z)) < o.d / 2 + rad
        )
          return (why.blk++, false);
      return true;
    };
    // 起點：中心 20～35 m×3 外、站得住的地面
    let s0 = null;
    for (let t = 0; t < 400 && !s0; t++) {
      const a = rnd() * Math.PI * 2,
        d = (lm ? 20 + rnd() * 15 : rnd() * 10) * 3;
      const x = c0.x + Math.cos(a) * d,
        z = c0.z + Math.sin(a) * d;
      const y = w.groundAt(x, z, w.terrainHeight(x, z) + 1);
      if (free(x, z, y)) s0 = new THREE.Vector3(x, y, z);
    }
    if (!s0) {
      delete g.renderMain;
      delete g.drawHud;
      const x = p.pos.x,
        z = p.pos.z,
        y = w.groundAt(x, z, w.terrainHeight(x, z) + 1);
      const [cx, cz] = w.collide(x, z, y, rad);
      return {
        theme: cfg.theme,
        variant: w.variantKey || cfg.variant,
        err: '找不到起點',
        dbg: {
          why,
          y,
          py: p.pos.y,
          col: Math.hypot(cx - x, cz - z),
          off: w.offLimits(x, z),
          probe: nav.probe(x, z),
        },
      };
    }
    const put = () => {
      p.pos.copy(s0);
      p.vel.set(0, 0, 0);
      p.en = p.enMax;
      p.mesh.position.copy(p.pos);
      g.d4Reset();
    };
    put();
    step(3);
    // 落點：地面上、直線走不過去的；高處：方塊的頂面（貨櫃、平台、甲板、建築）
    const goals = [];
    const ay = () => nav.layerY(s0.x, s0.y, s0.z);
    for (let t = 0; goals.length < cfg.ground && t < 600; t++) {
      const a = rnd() * Math.PI * 2,
        d = (8 + rnd() * 30) * 3;
      const x = c0.x + Math.cos(a) * d,
        z = c0.z + Math.sin(a) * d;
      const y = w.groundAt(x, z, w.terrainHeight(x, z) + 1);
      if (!free(x, z, y)) continue;
      if (nav.walkClear(s0.x, ay(), s0.z, x, z, { crush: true }) !== null) continue;
      goals.push({ v: new THREE.Vector3(x, y, z), k: 'ground' });
    }
    // 空曠的地方（直線都走得過去）：補一般的地面落點（照樣要走到）
    for (let t = 0; goals.length < cfg.ground && t < 300; t++) {
      const a = rnd() * Math.PI * 2,
        d = (8 + rnd() * 30) * 3;
      const x = c0.x + Math.cos(a) * d,
        z = c0.z + Math.sin(a) * d;
      const y = w.groundAt(x, z, w.terrainHeight(x, z) + 1);
      if (free(x, z, y)) goals.push({ v: new THREE.Vector3(x, y, z), k: 'open' });
    }
    const nHigh = goals.length + cfg.high;
    for (let t = 0; goals.length < nHigh && t < 1500; t++) {
      const a = rnd() * Math.PI * 2,
        d = (4 + rnd() * 34) * 3;
      const x = c0.x + Math.cos(a) * d,
        z = c0.z + Math.sin(a) * d;
      nav.sync(c0.x, c0.z);
      const L = nav.probe(x, z);
      if (!L || (L.length < 2 && !(L[0].f & NF.S))) continue;
      const top = L[L.length - 1];
      if (!(top.f & NF.S) || top.f & (NF.B | NF.LAVA)) continue;
      if (top.h - w.terrainHeight(x, z) < 2 * 3) continue;
      // 頂面要夠大（四周八個方向 3 m 也是同一個高度：L 形窄牆的內角、斜對面就是坑的不算）
      let wide = true;
      for (const [ox, oz] of [
        [3, 0],
        [-3, 0],
        [0, 3],
        [0, -3],
        [2.2, 2.2],
        [2.2, -2.2],
        [-2.2, 2.2],
        [-2.2, -2.2],
      ]) {
        const L2 = nav.probe(x + ox, z + oz);
        if (!L2 || !L2.some((l) => Math.abs(l.h - top.h) < 0.5 && !(l.f & NF.B))) wide = false;
      }
      if (!wide) continue;
      goals.push({ v: new THREE.Vector3(x, top.h, z), k: 'high' });
    }
    if (!goals.length) {
      delete g.renderMain;
      delete g.drawHud;
      return {
        theme: cfg.theme,
        err: '沒有落點' + JSON.stringify({ why, s0: [s0.x, s0.y, s0.z].map((v) => +v.toFixed(1)) }),
      };
    }
    // 失敗的落點：那裡的格子、地面、障礙物（找原因用）
    const atGoal = (v) => {
      nav.sync(v.x, v.z);
      return {
        nav: nav.probe(v.x, v.z),
        gr: +w.groundAt(v.x, v.z, v.y + 1).toFixed(2),
        ter: +w.terrainHeight(v.x, v.z).toFixed(2),
        obs: w
          .obsAt(v.x, v.z, 4)
          .filter(
            (o) =>
              Math.abs(w.dx(v.x, o.x)) < (o.w || 2 * o.r) / 2 + 3 &&
              Math.abs(w.dx(v.z, o.z)) < (o.d || 2 * o.r) / 2 + 3,
          )
          .map((o) => [
            o.kind || 'c',
            +(o.x - w.ix(v.x)).toFixed(1),
            +(o.z - w.iz(v.z)).toFixed(1),
            +(w.fx - v.x).toFixed(1),
            +w.dx(o.x, v.x).toFixed(1),
            +w.dx(o.z, v.z).toFixed(1),
            +(o.w || o.r).toFixed(1),
            o.d && +o.d.toFixed(1),
            o.y && +o.y.toFixed(1),
            o.top && +o.top.toFixed(1),
            o.deck ? 'deck' : '',
            o.prop ? o.prop.kind : '',
            Object.keys(o)
              .filter((k) => !'kind x z w d y top r'.split(' ').includes(k))
              .join('/'),
          ]),
      };
    };
    const lavaY = w.theme.lava ? w.theme.lava.y * 3 : null;
    const res = [],
      tr = [];
    for (const gl of goals) {
      put();
      clearFoes();
      step(2);
      tr.length = 0;
      g.d4.cmd = { k: 'move', pt: gl.v.clone(), held: false };
      if (cfg.stack && !nav.__hk) {
        nav.__hk = true;
        const sum = (r, f) =>
          r && {
            ok: r.ok,
            pa: r.partial,
            cut: r.cut,
            cl: r.clamped,
            ed: r.edge,
            sub: r.sub,
            pend: r.pending,
            n: r.pts && r.pts.length,
            e:
              r.pts && r.pts.length
                ? [r.pts[r.pts.length - 1].x, r.pts[r.pts.length - 1].y, r.pts[r.pts.length - 1].z].map(
                    (v) => +v.toFixed(1),
                  )
                : null,
            f: f && [f.x, f.y, f.z].map((v) => +v.toFixed(1)),
            exp: r.exp,
          };
        const pl = nav.plan.bind(nav),
          pm = nav.planMore.bind(nav);
        nav.plan = (a, b, o) => {
          const r = pl(a, b, o);
          g.d4.__lp = sum(r, a);
          return r;
        };
        nav.planMore = (ms) => {
          const r = pm(ms);
          g.d4.__lp = sum(r, null);
          return r;
        };
      }
      if (cfg.stack && !g.d4.__hk) {
        let v = g.d4.cmd;
        g.d4.__hk = true;
        Object.defineProperty(g.d4, 'cmd', {
          get: () => v,
          set: (n) => {
            if (!n && v) g.d4.__st = (new Error().stack || '').split('\n').slice(1, 5).join(' | ');
            v = n;
          },
          configurable: true,
        });
      }
      let i = 0,
        jumps = 0,
        lava = 0,
        pj = false,
        stuck = 0,
        sa = g.d4.stuckAt,
        planMs = 0;
      const n0 = nav.stats.plans;
      let lp0 = null,
        endAt = null,
        st0 = '';
      for (; i < 60 * cfg.secs && g.d4.cmd; i++) {
        {
          const P = g.d4.path;
          endAt = {
            y: +p.pos.y.toFixed(1),
            P: P
              ? {
                  ok: P.ok,
                  sub: P.sub,
                  dead: P.dead,
                  k: P.k,
                  n: P.pts.length,
                  ey: +P.pts[P.pts.length - 1].y.toFixed(1),
                  c: P.c === g.d4.cmd,
                }
              : null,
            un: g.d4.unreach === g.d4.cmd,
            nn: g.d4.noNavT,
            job: !!nav.job,
            gr: p.grounded,
          };
        }
        step(1);
        lp0 = g.d4.__lp;
        if (nav.stats.plans > n0) planMs = Math.max(planMs, nav.stats.ms);
        const j = g.d4Act && g.d4Act.jump === 2;
        if (j && !pj) jumps++;
        pj = j;
        if (g.d4.stuckAt !== sa) {
          stuck++;
          sa = g.d4.stuckAt;
        }
        if (g.state !== 'play') {
          st0 = g.state;
          break;
        }
        // 站在熔岩裡（＝ game/lava.js 的判斷；WS＝3）
        if (
          lavaY !== null &&
          p.grounded &&
          p.pos.y <= lavaY + 0.8 * 3 &&
          w.terrainHeight(p.pos.x, p.pos.z) <= lavaY + 0.2 * 3
        )
          lava++;
        if (i % 15 === 0) {
          const P = g.d4.path;
          const q = P && P.pts[P.k];
          tr.push([
            i,
            +p.pos.x.toFixed(1),
            +p.pos.y.toFixed(1),
            +p.pos.z.toFixed(1),
            q ? [+q.x.toFixed(1), +q.y.toFixed(1), +q.z.toFixed(1), q.j ? 1 : 0].join(',') : '-',
            P ? P.k + '/' + P.pts.length : '',
            g.d4.direct ? 'D' : '',
            g.d4.pJump ? 'J' : '',
            +Math.hypot(p.vel.x, p.vel.z).toFixed(1),
            nav.stats.plans,
          ]);
        }
      }
      // 落地（連續 10 格在地上，最多 3 秒）
      for (let k = 0, on = 0; k < 180 && on < 10; k++) {
        step(1);
        on = p.grounded ? on + 1 : 0;
      }
      const d = Math.hypot(w.dx(p.pos.x, gl.v.x), w.dx(p.pos.z, gl.v.z)),
        dy = p.pos.y - gl.v.y;
      const ok = d < 9 && Math.abs(dy) < 6;
      let legit = false,
        bigQ = null;
      if (!ok && !g.d4.cmd) {
        const q = nav.plan(p.pos, gl.v, { maxExp: 400000, budgetMs: 400, low: false });
        legit = !!q && (!q.ok || q.sub) && !q.cut && !q.clamped;
        if (q) bigQ = [q.ok ? 1 : 0, q.exp, +q.ms.toFixed(1), q.cut ? 1 : 0];
        const q2 = nav.plan(p.pos, gl.v, { maxExp: 400000, budgetMs: 400, low: false });
        if (q2) bigQ.push(q2.exp, +q2.ms.toFixed(1));
      }
      const P = g.d4.path;
      res.push({
        ...(ok
          ? {}
          : {
              path: P && P.pts.map((q) => [+q.x.toFixed(1), +q.y.toFixed(1), +q.z.toFixed(1), q.j ? 1 : 0]),
              pk: P && P.k,
              pos: [+p.pos.x.toFixed(1), +p.pos.y.toFixed(1), +p.pos.z.toFixed(1)],
              un: g.d4.unreach === g.d4.cmd && !!g.d4.cmd,
              cmd: !!g.d4.cmd,
              noNav: +g.d4.noNavT.toFixed(1),
              bigQ,
            }),
        k: gl.k,
        lava,
        ...(ok
          ? {}
          : {
              gp: atGoal(gl.v),
              tr: tr.slice(-12),
              endAt,
              st: st0,
              hp: +(p.hp / p.maxHp).toFixed(2),
              stk: g.d4.__st,
              lp: lp0,
              wc: g.d4.__wc,
            }),
        ok,
        legit,
        d: +d.toFixed(1),
        dy: +dy.toFixed(1),
        t: +(i / 60).toFixed(1),
        jumps,
        stuck,
        planMs: +planMs.toFixed(1),
        g: [+gl.v.x.toFixed(1), +gl.v.y.toFixed(1), +gl.v.z.toFixed(1)],
        s: [+s0.x.toFixed(1), +s0.y.toFixed(1), +s0.z.toFixed(1)],
      });
    }
    delete g.renderMain;
    delete g.drawHud;
    return {
      theme: cfg.theme,
      variant: w.variantKey || 'base',
      landmark: lm ? lm.key : '',
      probe:
        cfg.probe &&
        cfg.probe.map(([x, z]) => ({
          x,
          z,
          nav: (nav.sync(p.pos.x, p.pos.z), nav.probe(x, z)),
          near: [...g.enemies, ...(g.allies || []), ...(g.vehicles || [])]
            .filter((e) => e.pos && Math.hypot(w.dx(e.pos.x, x), w.dx(e.pos.z, z)) < 20)
            .map((e) => [
              e.name || e.kind || e.constructor.name,
              +e.pos.x.toFixed(1),
              +e.pos.y.toFixed(1),
              +e.pos.z.toFixed(1),
            ]),
          pl: [
            +p.pos.x.toFixed(1),
            +p.pos.y.toFixed(1),
            +p.pos.z.toFixed(1),
            p.grounded,
            +p.vel.x.toFixed(1),
            +p.vel.z.toFixed(1),
          ],
          col: w
            .collide(x, z, w.groundAt(x, z, 30), p.radius)
            .slice(0, 2)
            .map((v) => +v.toFixed(2)),
          gr30: +w.groundAt(x, z, 30).toFixed(2),
          gr: +w.groundAt(x, z, 0).toFixed(2),
          ter: +w.terrainHeight(x, z).toFixed(2),
          ramps: (w.ramps || [])
            .filter((r) => Math.abs(w.dx(x, r.x)) < r.w / 2 + 6 && Math.abs(w.dx(z, r.z)) < r.d / 2 + 6)
            .map((r) => [r.x, r.z, r.w, r.d, r.side, +r.y0.toFixed(1), r.y1, r.lift ? 1 : 0]),
          obs: w
            .obsAt(x, z, 4)
            .filter(
              (o) =>
                Math.abs(w.dx(x, o.x)) < (o.w || 2 * o.r) / 2 + 4 &&
                Math.abs(w.dx(z, o.z)) < (o.d || 2 * o.r) / 2 + 4,
            )
            .map((o) => [
              o.kind || 'c',
              +o.x.toFixed(1),
              +o.z.toFixed(1),
              o.w || o.r,
              o.d,
              o.y,
              o.top,
              o.deck ? 1 : 0,
              o.prop
                ? [
                    o.prop.kind,
                    o.prop.shape.x0,
                    o.prop.shape.z0,
                    o.prop.shape.y1,
                    !!o.prop.dead,
                    (g.crushList || []).includes(o.prop),
                    g.crushW === w,
                    o.prop.hp,
                    !!o.prop.legacy,
                  ]
                : null,
            ]),
        })),
      genMs: Math.round(genMs),
      res,
    };
  }, cfg);
}
// 主題、變體（含交界）、地標的清單：每個主題跑 max(變體數＋1, 地標數) 張圖，地標輪流配在各張圖上，所以全部的變體與地標都跑得到
async function d4MapPlan(page, themes) {
  return page.evaluate((only) => {
    const { THEMES, VARIANTS, LANDMARKS } = window.__WORLD_DATA;
    const out = [];
    for (const th of Object.keys(THEMES)) {
      if (only && !only.includes(th)) continue;
      const vs = ['', ...Object.keys(VARIANTS[th] || {})];
      const ls = Object.keys(LANDMARKS[th] || {});
      const n = Math.max(vs.length, ls.length);
      for (let i = 0; i < n; i++) out.push({ theme: th, variant: vs[i % vs.length], landmark: ls[i] || '' });
    }
    return out;
  }, themes || null);
}
module.exports = { runD4Map, d4MapPlan };
