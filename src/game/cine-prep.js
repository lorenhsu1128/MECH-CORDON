// Game：過場動畫的預先準備（docs/cinematics.md 的「預先準備」）。
// 以前 3D 場景在播到那一鏡時才建地圖（0.4～1 秒），新地圖又觸發出擊用的著色器預熱（「戰場準備中」、主迴圈停住），
// 時鐘是配樂的時間，所以畫面停住、聲音照走，之後畫面跳過去。現在：
//  - 開頭的載入畫面（#cineLoad）依劇本的順序把每個 3D 場景（world、space）建在自己的群組裡，連同那個場景的
//    全部演員一起編好著色器、畫一次上傳資源（shaderWarm＋warmPrime），演員之後移除（著色器程式留在快取裡）
//  - 記憶體允許時場景常駐（一張地圖約 100～350 MB），換鏡頭只切換顯示（game/cine.js 的 cineUseSet）；
//    觸控裝置（記憶體 8 GB 以下）最多 2 個、其他依 JS 記憶體的上限；超過的只預熱、建完就釋放
//  - 沒有常駐的場景在播放中提前建（cineAheadTick：前面的場景用完、沒有新台詞要開始的時候，不暫停音訊）；
//    來不及時才在換鏡頭時建（cineHoldBuild）：建之前暫停 AudioContext（配樂、語音、時鐘一起停），
//    建好、預熱完再繼續，畫面停在上一格、不顯示任何訊息
//  - 之後不會再用到的場景立刻釋放（cineSetGc）；台詞的語音先解碼（game/voice.js 的 voicePreload）
import { SFX } from '../audio/audio.js';
import { energyWarm } from '../fx/energy.js';
import { transpWarm, warmGroup } from '../render/shader-warm.js';
import { CINE_GRADE } from './constants.js';
import { CINE_CROWD } from '../data/cine/crowd.js';
import { shotKey } from '../data/cine/exposure.js';
import { Game } from './game.js';

const $ = (id) => document.getElementById(id);
const frame = () => new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
// 觸控裝置同時常駐的地圖數
const CINE_TOUCH_WORLDS = 2;
// 估計的常駐量：場景的成本＝幾何的位元組 × CINE_MEM_K（量到的約 2.0）；放得下＝低於 JS 記憶體上限的 CINE_MEM_MAX。
// 開始準備時的用量也含垃圾（序章：666 MB，強制回收後 210 MB），所以估計值比實際高：序章 12 個場景估計約 2.8 GB
// （上限 4.19 GB 的 67%），實際 2.26 GB（54%），還有約 1.9 GB 給還沒回收的垃圾（V8 在不夠之前會先回收）
const CINE_MEM_K = 2.1;
const CINE_MEM_MAX = 0.7;
const has3d = (S) => S && (S.k === 'world' || S.k === 'space' || S.k === 'room');

Object.assign(Game.prototype, {
  // 這一段過場要的 3D 場景：[{ key, spec, first, last, shots }]，依第一次出現的順序
  cineSetPlan(c) {
    const m = new Map();
    c.def.shots.forEach((sh, i) => {
      const S = this.cineSetSpec(c, sh.set);
      // 黑畫面也可能有演員（駕駛員的手）：只預熱
      if (!has3d(S) && !(S.k === 'black' && (sh.actors || []).length)) return;
      const key = JSON.stringify(S);
      let e = m.get(key);
      if (!e) m.set(key, (e = { key, spec: S, first: i, last: i, shots: [] }));
      e.last = i;
      e.shots.push(i);
    });
    return [...m.values()];
  },
  // 常駐的場景放不放得下：觸控裝置（記憶體 8 GB 以下或不回報，例如 iPad）只限制地圖（world，一張 100～350 MB），
  // 室內與太空很小、不佔名額；其他依 JS 記憶體的上限。add＝還要再加的場景（還沒放進 c.sets）
  cineResOk(c, add) {
    const touch = document.body.classList.contains('touchDev');
    const dm = navigator.deviceMemory || 0;
    if (touch && !(dm >= 8)) {
      let n = add && add.k === 'world' ? 1 : 0;
      for (const s of c.sets.values()) if (s.spec && s.spec.k === 'world') n++;
      if (n > CINE_TOUCH_WORLDS) return false;
    }
    const pm = performance.memory;
    if (!pm || !pm.jsHeapSizeLimit) return true;
    // 以前直接比 usedJSHeapSize（0.55 倍上限）：裡面有很多還沒回收的垃圾（建地圖時產生的），序章 12 個場景
    // 實際只要 2.26 GB（上限 4.19 GB 的 54%）卻只常駐得下 7 個，其他 5 個在播放中提前建、每次卡 0.5～1.4 秒。
    // 現在用估計的常駐量（開始準備時的用量＋各場景幾何的位元組 × CINE_MEM_K）判斷；實際用量超過 0.85 倍時一律不放
    if (pm.usedJSHeapSize > pm.jsHeapSizeLimit * 0.85) return false;
    return this.cineMemEst(c, add) < pm.jsHeapSizeLimit * CINE_MEM_MAX;
  },
  // 估計的常駐量（位元組）：開始準備時的 JS 記憶體＋每個常駐場景的成本（幾何的位元組 × CINE_MEM_K；
  // 2026-12-01 量序章（強制回收後）：12 個場景 2054 MB、幾何 1023 MB），add＝還沒建的場景（一張地圖約 250 MB）
  cineMemEst(c, add) {
    let n = c.memBase || 0;
    for (const s of c.sets.values()) n += this.cineSetCost(s);
    if (add && add.k === 'world') n += 250 * 1048576;
    return n;
  },
  cineSetCost(set) {
    if (set.cost != null) return set.cost;
    if (!set.root) return (set.cost = 0);
    const seen = new Set();
    let b = 0;
    set.root.traverse((o) => {
      const g = o.geometry;
      if (!g || seen.has(g)) return;
      seen.add(g);
      for (const k in g.attributes) b += g.attributes[k].array.byteLength;
      if (g.index) b += g.index.array.byteLength;
    });
    return (set.cost = b * CINE_MEM_K);
  },
  async cinePrep(c) {
    const plan = this.cineSetPlan(c);
    const pm = performance.memory;
    c.memBase = pm ? pm.usedJSHeapSize : 0;
    c.allKept = true; // 全部常駐：播放中不釋放（結束時一起釋放，回收的停頓落在換畫面的時候）
    c.lastUse = new Map(plan.map((e) => [e.key, e.last]));
    // 台詞的語音（和場景一起準備，最多等 8 秒）
    const lines = [];
    for (const sh of c.def.shots)
      for (const ev of sh.ev || []) if (ev.sub) lines.push([ev.sub, ev.who || 'narr']);
    const vp = this.voicePreload ? this.voicePreload(lines).catch(() => {}) : null;
    const bar = $('cineLoad');
    // 後處理的各段（熱扭曲、光束、景深…）第一次畫時才編譯：先編
    const pipe = this.post.enabled && this.post.ok && this.stylePipe;
    if (pipe && pipe.warm && plan.length) await Promise.all(pipe.warm(true)).catch(() => {});
    for (let i = 0; i < plan.length; i++) {
      if (this.cine !== c) return;
      if (bar) bar.dataset.p = `${i + 1} / ${plan.length}`;
      await frame(); // 讓載入畫面更新
      if (this.cine !== c) return;
      const e = plan[i];
      const set = this.cineMakeSet(c, e.spec);
      if (set.root) c.sets.set(e.key, set);
      await this.cineWarmSet(c, set, e.shots);
      if (this.cine !== c) return;
      // 常駐不下：只留著色器，幾何釋放（播到時 cineHoldBuild 再建）
      if (set.root && !this.cineResOk(c)) {
        c.sets.delete(e.key);
        this.cineSetFree(set);
        c.allKept = false;
      }
    }
    if (bar) delete bar.dataset.p;
    c.prepInfo = { sets: plan.length, kept: c.sets.size }; // 測試：準備了幾個場景、常駐幾個
    if (vp) await Promise.race([vp, new Promise((r) => setTimeout(r, 8000))]);
  },
  // 預熱一個場景：切過去（光線、霧要和播放時相同，程式的鍵含霧與光源）、放上這個場景全部鏡頭的演員，
  // 編好整個場景的著色器並畫一次（上傳幾何與貼圖、陰影的深度材質），之後演員移除、場景藏起來
  async cineWarmSet(c, set, shots) {
    this.cineClearSet(c);
    this.cineUseSet(c, set);
    for (const si of shots) {
      const sh = c.def.shots[si];
      for (const spec of sh.actors || []) if (!c.actors.has(spec.id)) this.cineAddActor(spec, sh.at);
      // 自動的人與載具（data/cine/crowd.js）也一起預熱
      const crowd = sh.crowd === false ? null : CINE_CROWD[shotKey(sh)];
      for (const [i, spec] of (crowd || []).entries()) {
        const id = `warm${si}_${i}`;
        if (!c.actors.has(id)) this.cineAddActor({ ...spec, id }, sh.at);
      }
    }
    // 各章的掛勾（game/cine-c<章>.js）在進鏡頭時才建的模型（天線、殘骸…）也一起預熱：enter 之後馬上 exit
    const hooked = shots.map((i) => c.def.shots[i]).filter((sh) => sh.hook);
    for (const sh of hooked) {
      try {
        this.cineHookCall(sh, 'enter');
      } catch (err) {
        /* 掛勾要的狀態還沒有：略過 */
      }
    }
    const R = this.renderer;
    // 半透明版（鏡頭遮擋的淡出、碎塊）＋第一個場景時：任務中記下的變體與能量特效（render-setup.js 的 shaderWarm 也加這些）
    const ex = new THREE.Group();
    ex.add(transpWarm(set.root || this.scene));
    // 演員（MechEntity）不在場景的根底下：它們合併前的網格（擊破碎裂時 unmerge 拿回來的那一版）與半透明版另外加
    // （第 1 章開場 14.8 秒，運輸 MT 被打爆時現場編譯 0.15 秒）
    for (const a of c.actors.values()) if (a && a.e && a.e.mesh) ex.add(transpWarm(a.e.mesh));
    if (!c.warmEx) {
      c.warmEx = true;
      ex.add(warmGroup([]));
      if (this.fx.rich) ex.add(energyWarm(this.fx.k));
    }
    this.scene.add(ex);
    try {
      if (R && typeof R.compileAsync === 'function') {
        const p = this.shaderWarm(this.scene, true);
        await Promise.race([p, new Promise((r) => setTimeout(r, 15000))]);
      } else this.shaderWarm(this.scene);
      if (this.cine === c) this.warmPrime();
      this.scene.remove(ex);
      // 實際的算繪路徑畫兩格：水面的模擬與反射、天氣、後處理（景深…）的著色器只在真的畫的時候才建
      if (this.cine === c) {
        const sh = c.def.shots[shots[0]];
        c.P = { ...this.styleP, ...CINE_GRADE, ...(c.def.grade || {}), ...(sh.grade || {}) };
        this.camera.position.copy(set.anchor).add(new THREE.Vector3(0, 12 * set.k, 30 * set.k));
        this.camera.lookAt(set.anchor);
        this.renderMain();
        this.renderMain();
      }
    } catch (err) {
      /* 預熱失敗：照 three.js 原本的第一次畫到才編譯 */
    }
    this.scene.remove(ex);
    for (const sh of hooked) {
      try {
        this.cineHookCall(sh, 'exit');
      } catch (err) {
        /* 略過 */
      }
    }
    if (this.cine !== c) return;
    this.cineClearSet(c); // 演員移除、場景藏起來
  },
  // 播放中提前建下一個沒有常駐的場景（平板只常駐 2 張地圖；以前換到那一鏡才暫停 AudioContext 建，配樂與語音一起停）：
  // 前面的場景用完被釋放、放得下時，挑「接下來 1.5 秒沒有新的台詞開始」的時候建（建地圖的那一格畫面會停一下，
  // 但不暫停音訊——已經在播的配樂與語音照常；離要用不到 2 秒就不挑時機），建好先上傳顯示卡。每格由 cineTick 呼叫
  cineAheadTick(c) {
    if (c.ahead || c.hold || c.paused || !c.started || c.live) return;
    const shots = c.def.shots;
    let need = null;
    for (let i = Math.max(0, c.shot + 1); i < shots.length; i++) {
      const S = this.cineSetSpec(c, shots[i].set);
      if (!has3d(S)) continue;
      const key = JSON.stringify(S);
      if (key === c.setKey || c.sets.has(key)) continue;
      need = { i, S, key };
      break;
    }
    if (!need || !this.cineResOk(c, need.S)) return;
    const lead = shots[need.i].at - c.t;
    if (lead > 2 && !this.cineQuiet(c, c.t, 1.5)) return;
    this.cineAheadBuild(c, need);
  },
  // [t, t＋w] 之間沒有新的台詞開始
  cineQuiet(c, t, w) {
    if (!c.subAt) {
      c.subAt = [];
      for (const sh of c.def.shots)
        for (const ev of sh.ev || []) if (ev.sub) c.subAt.push(sh.at + (ev.t || 0));
    }
    return !c.subAt.some((x) => x >= t - 0.05 && x <= t + w);
  },
  async cineAheadBuild(c, need) {
    c.ahead = true;
    try {
      const set = this.cineMakeSet(c, need.S);
      if (set.root) set.root.visible = false;
      if (this.cine !== c) return this.cineSetFree(set);
      c.sets.set(need.key, set);
      c.aheadN = (c.aheadN || 0) + 1; // 測試：提前建了幾個
      await frame();
      if (this.cine !== c || !c.sets.has(need.key)) return;
      this.cineUploadSet(set);
    } catch (err) {
      /* 建不起來：換到那一鏡時照舊暫停建（cineHoldBuild） */
    } finally {
      c.ahead = false;
    }
  },
  // 只畫這個場景一次到小的渲染目標：幾何與貼圖上傳顯示卡（著色器在開頭的預先準備已經編好；霧照這個場景的種類，
  // 程式的鍵才對得上——其他東西先藏起來，光源不藏（光源的數量也在鍵裡））
  cineUploadSet(set) {
    if (!set.root) return;
    const s = this.scene,
      fog0 = s.fog;
    const hid = [];
    for (const o of s.children)
      if (o !== set.root && !o.isLight && o.visible) {
        o.visible = false;
        hid.push(o);
      }
    set.root.visible = true;
    s.fog = set.spec.k === 'world' ? (this.cineFogStub ||= new THREE.Fog(0, 1, 2)) : null;
    try {
      this.warmPrime();
    } finally {
      set.root.visible = false;
      for (const o of hid) o.visible = true;
      s.fog = fog0;
    }
  },
  // 換到這一鏡時要不要先停下來建場景
  cineNeedHold(c, sh) {
    if (c.hold) return true;
    const S = this.cineSetSpec(c, sh.set);
    if (!has3d(S)) return false;
    const key = JSON.stringify(S);
    return key !== c.setKey && !c.sets.has(key);
  },
  // 暫停時鐘（AudioContext）→ 建場景、預熱 → 繼續；期間 cineTick 不動、畫面停在上一格
  async cineHoldBuild(c, sh) {
    if (c.hold) return;
    c.hold = true;
    c.holdN = (c.holdN || 0) + 1; // 測試：建了幾次
    const ctx = SFX.ctx,
      audio = c.clockAudio && ctx && ctx.state === 'running';
    const r0 = performance.now();
    try {
      if (audio) await ctx.suspend();
      if (this.cine !== c) return;
      const S = this.cineSetSpec(c, sh.set);
      // 先放掉之後用不到的，騰出記憶體
      this.cineSetGc(c, c.def.shots.indexOf(sh));
      const set = this.cineMakeSet(c, S);
      c.sets.set(set.key, set);
      const si = c.def.shots.indexOf(sh);
      const same = (i) => JSON.stringify(this.cineSetSpec(c, c.def.shots[i].set)) === set.key;
      await this.cineWarmSet(
        c,
        set,
        c.def.shots.map((x, i) => i).filter((i) => i >= si && same(i)),
      );
    } finally {
      if (this.cine === c) {
        if (audio && ctx.state === 'suspended') await ctx.resume();
        else if (!audio) c.real0 += (performance.now() - r0) / 1000; // 沒有配樂：實際時間的時鐘扣掉這段
        c.hold = false; // 下一格 cineEnterShot 照常進這一鏡（場景已經常駐）
      }
    }
  },
  // 第 si 鏡之後不會再用到的常駐場景釋放（劇場往回跳時由 cineHoldBuild 重建）
  cineSetGc(c, si) {
    if (!c.lastUse) return;
    // 開頭全部常駐得下時播放中不釋放：釋放一張地圖之後 0.2～0.4 秒會有一次回收的停頓（序章 8 次），
    // 結束時 cineSetsDispose 一起釋放；劇場（會往回跳、拖時間軸）往回跳也不用重建（重建要暫停音訊）
    if (c.allKept) return;
    for (const [key, set] of [...c.sets]) {
      if (set === c.set) continue;
      const last = c.lastUse.get(key);
      if (last == null || last < si) {
        c.sets.delete(key);
        this.cineSetFree(set);
      }
    }
  },
  cineSetFree(set) {
    if (!set || set.freed) return;
    set.freed = true;
    if (this.world === set.world) this.world = null;
    if (set.world) set.world.dispose();
    if (set.space) set.space.dispose();
    if (set.root) {
      this.scene.remove(set.root);
      if (!set.keepGeo)
        set.root.traverse((o) => {
          if (o.geometry && !o.geometry.parameters) o.geometry.dispose();
        });
    }
  },
  cineSetsDispose(c) {
    for (const set of c.sets.values()) this.cineSetFree(set);
    c.sets.clear();
  },
});
