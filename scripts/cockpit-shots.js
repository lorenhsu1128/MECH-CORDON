// 分層 HUD／駕駛艙（docs/cockpit-hud-design.md）的截圖：第一人稱與追尾視角在各種狀態下的畫面
//   node scripts/cockpit-shots.js [--view=fp|chase] [--map=industrial] [--size=1600x900] [--tag=名稱] [--dyn=std]
//   要先 npm run build；輸出 test-results/cockpit/<tag>/
/* global window, document, localStorage, THREE */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');
const args = process.argv.slice(2);
const opt = (k, d) => (args.find((a) => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || d;
const VIEW = opt('view', 'fp');
const MAP = opt('map', 'industrial');
const SZ = opt('size', '1600x900').split('x').map(Number);
const TAG = opt('tag', VIEW);
const DYN = opt('dyn', 'std');
const ONLY = opt('only', '');
const EVAL = opt('eval', ''); // 除錯：最後在頁面裡算這個式子並印出來
const OUT = path.join(__dirname, '..', 'test-results', 'cockpit', TAG);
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
  try {
    const page = await browser.newPage({ viewport: { width: SZ[0], height: SZ[1] }, deviceScaleFactor: 1 });
    await page.addInitScript((map) => {
      window.Element.prototype.requestPointerLock = () => {}; // 不要鎖住使用者的滑鼠
      localStorage.setItem('mech_cordon_map', map);
      localStorage.setItem('mech_cordon_variant', 'base');
    }, MAP);
    page.on('pageerror', (e) => console.log('頁面錯誤', e.message));
    page.on('console', (m) => m.type() === 'error' && console.log('console.error', m.text()));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
      timeout: 60000,
    });
    await page.evaluate(
      ([view, dyn]) => {
        const g = window.__game;
        g.save.level = 1;
        g.ctrl.view = view === 'fp' ? 'fps' : view;
        g.ctrl.airView = view === 'fp' ? 'fp' : 'chase'; // 空域的視角
        g.ctrl.hudDyn = dyn;
        g.startMission();
      },
      [VIEW, DYN],
    );
    await page.waitForFunction(() => window.__game.state === 'play' && window.__game.player, null, {
      timeout: 60000,
    });
    await page.waitForTimeout(1500);
    await page.evaluate(() => {
      window.requestAnimationFrame = () => 0;
      const g = window.__game;
      window.__step = (n, fn) => {
        for (let i = 0; i < n; i++) {
          if (fn) fn(i);
          g.pumpDt = 1 / 60;
          g.loop(performance.now());
        }
        g.pumpDt = 0;
      };
      window.__step(900);
      for (const id of ['tfx', 'goalCard', 'msg']) {
        const el = document.getElementById(id);
        if (el) el.style.visibility = 'hidden';
      }
      // 敵人：前方三台，不會動、不開火
      g.waves = [];
      g.wavePend = null;
      for (const e of [...g.enemies]) if (e.depart) e.depart();
      g.enemies.length = 0;
      const p = g.player;
      p.hp = p.maxHp;
      const fw = new THREE.Vector3(-Math.sin(g.fpYaw), 0, -Math.cos(g.fpYaw));
      const rt = new THREE.Vector3(-fw.z, 0, fw.x);
      ['mt', 'strider', 'drone'].forEach((k, i) => {
        g.spawnType(k, 1, 0.0001, undefined, 1);
        const e = g.enemies[g.enemies.length - 1];
        if (!e) return;
        const x = p.pos.x + fw.x * (70 + i * 25) + rt.x * (i - 1) * 28,
          z = p.pos.z + fw.z * (70 + i * 25) + rt.z * (i - 1) * 28;
        const gy = g.world.groundAt(x, z);
        e.pos.set(x, e.flying ? gy + (e.hoverH || 6) : gy, z);
        e.updateAI = () => {};
        e.fire = () => {};
        e.model.group.position.copy(e.pos);
      });
      window.__step(30);
    });
    const shot = async (name, fn, arg) => {
      if (ONLY && !ONLY.split(',').includes(name)) return;
      if (fn) await page.evaluate(fn, arg);
      await page.screenshot({ path: path.join(OUT, `${name}.png`) });
      console.log('截圖', name);
    };
    await shot('01-idle');
    // 往右轉（座艙落後、地平線斜紋流動）
    await shot('02-turn', () => {
      const g = window.__game;
      window.__step(14, () => (g.fpYaw -= 0.045));
    });
    await shot('03-pitch-up', () => {
      const g = window.__game;
      window.__step(40);
      window.__step(20, () => (g.fpPitch = Math.min(0.45, g.fpPitch + 0.03)));
      window.__step(30);
    });
    await shot('04-pitch-down', () => {
      const g = window.__game;
      window.__step(30, () => (g.fpPitch = Math.max(-0.5, g.fpPitch - 0.035)));
      window.__step(30);
    });
    // 往前走（步伐的起伏）、側移
    await shot('05-walk', () => {
      const g = window.__game;
      g.fpPitch = 0;
      g.down[g.keymap.up] = true;
      window.__step(50);
    });
    await shot('06-strafe', () => {
      const g = window.__game;
      g.down[g.keymap.up] = false;
      g.down[g.keymap.right] = true;
      window.__step(16);
    });
    await shot('07-qb', () => {
      const g = window.__game;
      g.down[g.keymap.qb] = true;
      window.__step(6);
      g.down[g.keymap.right] = false;
    });
    // 開火（左右手）
    await shot('08-fire', () => {
      const g = window.__game;
      window.__step(60);
      g.down[g.keymap.fireR] = true;
      g.down[g.keymap.fireL] = true;
      window.__step(9);
    });
    await shot('09-fire2', () => {
      window.__step(7);
    });
    // 受擊
    await shot('10-hit', () => {
      const g = window.__game;
      g.down[g.keymap.fireR] = false;
      g.down[g.keymap.fireL] = false;
      window.__step(50);
      const p = g.player;
      const e = g.enemies[0];
      p.takeDamage(p.maxHp * 0.12, 400, e, new THREE.Vector3(1, 0, 0.3).normalize());
      window.__step(4);
    });
    {
      // 環視（game/look.js，第一人稱與追尾）：低頭、左下、右下、左、後上
      const look = async (name, yaw, pitch) =>
        shot(
          name,
          ([yaw, pitch]) => {
            const g = window.__game;
            window.__step(40);
            g.down[g.keymap.look] = true;
            window.__step(2);
            const L = g.lookState();
            L.yaw = yaw;
            L.pitch = pitch;
            window.__step(3);
          },
          [yaw, pitch],
        );
      await look('11-look-down', 0, -0.95);
      await look('12-look-left-down', 0.9, -0.85);
      await look('13-look-right-down', -0.9, -0.85);
      await look('14-look-left', 1.3, -0.1);
      await look('15-look-up', 0.3, 0.9);
      await shot('16-look-release', () => {
        const g = window.__game;
        g.down[g.keymap.look] = false;
        window.__step(5);
      });
    }
    // 失衡、低 AP
    await shot('17-stagger', () => {
      const g = window.__game;
      g.down[g.keymap.look] = false;
      window.__step(60);
      const p = g.player;
      p.hp = p.maxHp * 0.22;
      p.staggerT = 1.2;
      window.__step(20);
    });
    if (EVAL)
      console.log(
        await page.evaluate((src) => JSON.stringify(new Function('g', 'return ' + src)(window.__game)), EVAL),
      );
  } finally {
    await browser.close();
  }
})();
