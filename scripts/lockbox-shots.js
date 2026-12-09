// 俯視的鎖定框遮住敵人的調查：每種敵人在玩家前方生成一台並鎖定，量它在畫面上的大小與鎖定框的大小、截圖
//   node scripts/lockbox-shots.js [drone,mt,…] [--d=25] [--size=1280x720]   要先 npm run build
//   輸出 test-results/lockbox/
/* global window, document, localStorage, THREE */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const D = +((args.find((a) => a.startsWith('--d=')) || '').slice(4) || 25);
const SZ = ((args.find((a) => a.startsWith('--size=')) || '').slice(7) || '1280x720').split('x').map(Number);
const MODE = (args.find((a) => a.startsWith('--mode=')) || '').slice(7) || 'rich';
const DEF = 'drone,swarm,kami,minelayer,repair,mt,turret,mt_shot,tank,heli,strider,ac_hornet';
const list = (args.find((a) => !a.startsWith('--')) || DEF).split(',').filter(Boolean);
const OUT = path.join(__dirname, '..', 'test-results', 'lockbox', MODE);
fs.mkdirSync(OUT, { recursive: true });
(async () => {
  const exe = [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
  ].find((p) => fs.existsSync(p));
  const browser = await chromium.launch({
    executablePath: exe,
    headless: true,
    args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'],
  });
  const url =
    'file:///' +
    path.resolve(__dirname, '..', 'dist', 'mech-cordon.html').split(path.sep).join('/') +
    '?test';
  const rows = [];
  try {
    const page = await browser.newPage({ viewport: { width: SZ[0], height: SZ[1] }, deviceScaleFactor: 2 });
    await page.addInitScript(() => {
      window.Element.prototype.requestPointerLock = () => {};
      localStorage.setItem('mech_cordon_map', 'grid');
      localStorage.setItem('mech_cordon_variant', 'base');
    });
    await page.addInitScript((m) => (window.__lockMode = m), MODE);
    page.on('pageerror', (e) => console.log('頁面錯誤', e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
      timeout: 60000,
    });
    await page.evaluate(() => {
      const g = window.__game;
      g.save.level = 1;
      g.ctrl.lockMark = window.__lockMode;
      g.startMission();
    });
    await page.waitForFunction(() => window.__game.state === 'play' && window.__game.player, null, {
      timeout: 60000,
    });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      const g = window.__game;
      window.__step = (n) => {
        for (let i = 0; i < n; i++) {
          g.pumpDt = 1 / 60;
          g.loop(performance.now());
        }
        g.pumpDt = 0;
      };
      window.__step(900); // 開場的橫幅、目標卡片、敵人說明都退場
      for (const id of ['tfx', 'goalCard', 'msg']) {
        const el = document.getElementById(id);
        if (el) el.style.visibility = 'hidden';
      }
    });
    for (const key of list) {
      const r = await page.evaluate(
        ([key, D]) => {
          const g = window.__game;
          g.waves = [];
          g.wavePend = null;
          for (const e of [...g.enemies]) if (e.depart) e.depart();
          g.enemies.length = 0;
          g.introSeen = new Set(Object.keys(window.__SPAWN.ENEMY_TYPES));
          const p = g.player;
          p.hp = p.maxHp;
          g.spawnType(key, 1, 0.0001, undefined, 1);
          const e = g.enemies[0];
          if (!e) return { err: '沒有生成' };
          // 放在玩家正前方（鏡頭的前方＝畫面上方）D 公尺
          const fw = new THREE.Vector3();
          g.camera.getWorldDirection(fw);
          fw.y = 0;
          fw.normalize();
          const x = p.pos.x + fw.x * D,
            z = p.pos.z + fw.z * D;
          const gy = g.world.groundAt ? g.world.groundAt(x, z) : 0;
          e.pos.set(x, e.flying ? gy + (e.hoverH || 6) : gy, z);
          e.updateAI = () => {};
          e.fire = () => {};
          e.model.group.position.copy(e.pos);
          e.model.group.rotation.y = Math.atan2(-fw.x, -fw.z);
          p.lock = e;
          p.lockT = 2;
          window.__step(40);
          p.lock = e;
          window.__step(5);
          p.lockT = 2; // 鎖上時框從大縮進來的動畫結束後的大小
          window.__step(1);
          const m = e.model.group;
          m.updateMatrixWorld(true);
          const bb = new THREE.Box3(),
            v0 = new THREE.Vector3();
          for (const h of e.model.hb || [])
            for (let i = 0; i < 8; i++)
              bb.expandByPoint(
                v0
                  .set(i & 1 ? h.max.x : h.min.x, i & 2 ? h.max.y : h.min.y, i & 4 ? h.max.z : h.min.z)
                  .applyMatrix4(h.node.matrixWorld),
              );
          if (bb.isEmpty())
            bb.setFromCenterAndSize(e.center(), new THREE.Vector3(1, 1, 1).multiplyScalar(e.radius * 2));
          let x0 = 1e9,
            x1 = -1e9,
            y0 = 1e9,
            y1 = -1e9;
          const v = new THREE.Vector3();
          for (let i = 0; i < 8; i++) {
            v.set(i & 1 ? bb.max.x : bb.min.x, i & 2 ? bb.max.y : bb.min.y, i & 4 ? bb.max.z : bb.min.z);
            const s = g.proj(v);
            x0 = Math.min(x0, s.x);
            x1 = Math.max(x1, s.x);
            y0 = Math.min(y0, s.y);
            y1 = Math.max(y1, s.y);
          }
          const cs = g.proj(e.center());
          const base = (e.isBoss ? 56 : 34) * Math.min(1.6, e.scale || 1);
          const bx = base * (1 - 0.35 * p.rbOrbK());
          window.__crop = { x: cs.x - 110, y: cs.y - 110, width: 220, height: 220 };
          return {
            name: e.name,
            scale: e.scale || 1,
            hb: (e.model.hb || []).length,
            w: Math.round(x1 - x0),
            h: Math.round(y1 - y0),
            box: Math.round(bx * 2),
            rich: !!(g.fx && g.fx.rich),
            camD: Math.round(g.camera.position.distanceTo(p.pos)),
            lockOk: p.lock === e,
          };
        },
        [key, D],
      );
      if (r.err) {
        console.log(key, r.err);
        continue;
      }
      const crop = await page.evaluate(() => window.__crop);
      await page.screenshot({ path: path.join(OUT, `${key}.png`), clip: crop });
      await page.evaluate(() => (document.getElementById('hud').style.visibility = 'hidden'));
      await page.screenshot({ path: path.join(OUT, `${key}-nohud.png`), clip: crop });
      await page.evaluate(() => (document.getElementById('hud').style.visibility = ''));
      // 目標進到畫面的那一下（旋轉方框播放中）
      await page.evaluate(() => {
        const p = window.__game.player;
        p.lockFxE = null;
        window.__step(8);
      });
      await page.screenshot({ path: path.join(OUT, `${key}-in.png`), clip: crop });
      rows.push({ key, ...r });
      console.log(
        `${key.padEnd(10)} ${r.name.padEnd(10)} 畫面上 ${r.w}x${r.h}px  鎖定框 ${r.box}px  比例 ${(r.box / Math.max(r.w, r.h)).toFixed(2)}  鏡頭距離 ${r.camD}m rich=${r.rich}`,
      );
    }
    // 全景：一群小型敵人
    await page.evaluate(() => {
      const g = window.__game;
      for (const e of [...g.enemies]) if (e.depart) e.depart();
      g.enemies.length = 0;
      g.spawnType('swarm', 1, 0.0001, undefined, 1);
      g.spawnType('drone', 1, 0.0001, undefined, 1);
      g.spawnType('mt', 1, 0.0001, undefined, 1);
      const p = g.player;
      const fw = new THREE.Vector3();
      g.camera.getWorldDirection(fw);
      fw.y = 0;
      fw.normalize();
      const rt = new THREE.Vector3(-fw.z, 0, fw.x);
      g.enemies.forEach((e, i) => {
        const a = (i - g.enemies.length / 2) * 6;
        const x = p.pos.x + fw.x * 22 + rt.x * a,
          z = p.pos.z + fw.z * 22 + rt.z * a;
        const gy = g.world.groundAt(x, z);
        e.pos.set(x, e.flying ? gy + (e.hoverH || 6) : gy, z);
        e.updateAI = () => {};
        e.fire = () => {};
        e.model.group.position.copy(e.pos);
      });
      p.lock = g.enemies[Math.floor(g.enemies.length / 2)];
      window.__step(40);
    });
    await page.screenshot({ path: path.join(OUT, 'group.png') });
    fs.writeFileSync(path.join(OUT, 'sizes.json'), JSON.stringify(rows, null, 1));
  } finally {
    await browser.close();
  }
})();
