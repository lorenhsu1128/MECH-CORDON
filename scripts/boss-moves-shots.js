// Boss 新招式的連拍（docs/boss-moves-design.md）：每一招拍 5 格（開始、蓄力的頂點、出手、出手中、收招），
// 側面的鏡頭、隱藏介面，每隻 Boss 一張總表（兩招各一列）。
//   node scripts/boss-moves-shots.js [種類,…]   沒給＝全部；要先 npm run build；輸出 test-results/boss-moves/<種類>.jpg
/* global window, document, localStorage, THREE, Image -- page.evaluate 的回呼在瀏覽器端執行 */
const path = require('path');
const fs = require('fs');
const { chromium } = require('playwright-core');

const ALL =
  'MONOLITH mirror flagship TETRARCH funnel duo phantom ARCHON trinity hunter sovereign interceptor railgun worm heli furnace artillery rampart spider orbital train fortress ibis anvil salamander gantry deckgun reactor beast_lion beast_tiger beast_bear beast_turtle beast_gorilla beast_scorpion beast_mantis beast_raptor'.split(
    ' ',
  );
const KEYS = process.argv[2] ? process.argv[2].split(',') : ALL;
const OUT = path.join(__dirname, '..', 'test-results', 'boss-moves');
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
    const page = await browser.newPage({ viewport: { width: 960, height: 540 } });
    await page.addInitScript(() => {
      window.Element.prototype.requestPointerLock = () => {}; // 不鎖住使用者的滑鼠
      localStorage.setItem('mech_cordon_map', 'industrial');
      localStorage.setItem('mech_cordon_variant', 'base');
    });
    page.on('pageerror', (e) => console.log('頁面錯誤', e.message));
    await page.goto(url);
    await page.waitForFunction(() => window.__game && window.__game.state === 'title', null, {
      timeout: 60000,
    });
    await page.evaluate(() => (window.requestAnimationFrame = () => 0)); // 停住主迴圈，之後逐格推進
    await page.waitForTimeout(300);
    for (const key of KEYS) {
      const res = await page.evaluate(async (key) => {
        const g = window.__game;
        const el = document.getElementById('ui');
        if (el) el.style.display = 'none';
        g.simSeen = () => ({ bossT: { [key]: 6 } });
        g.save.level = 24;
        g.simStart('boss', key);
        g.state = 'bm-shot';
        const pl = g.player;
        pl.die = function () {
          this.hp = this.maxHp;
        };
        const b = g.bosses.find((e) => e.isBoss && !e.dead);
        if (!b || !b.bmvOn()) return { err: '沒有招式' };
        const DS = window.__DS;
        const step = (sec) => {
          const dt = 1 / 60;
          g.pumpDt = dt;
          try {
            for (let t = 0; t < sec - 1e-6; t += dt) {
              g.lastT = performance.now() - dt * 1000;
              g.loop();
              pl.hp = pl.maxHp;
              b.stagGuardT = 99;
            }
          } finally {
            g.pumpDt = 0;
          }
        };
        step(0.6); // 預熱
        // 鏡頭在每一招開始時固定（看得出位移與跳躍的高度）：看起點與終點的中間、側面偏前
        let CAM = null;
        const camSet = () => {
          const c = b.center();
          const e = (b.bmv && b.bmv.end) || b.pos;
          const mid = c.clone().lerp(new THREE.Vector3(e.x, c.y, e.z), 0.5);
          const h = (b.model && b.model.height) || 10;
          const L = Math.hypot(e.x - b.pos.x, e.z - b.pos.z);
          const R = Math.max(b.radius * 5, h * 3.4, 34, L * 1.1);
          const a = b.yaw + Math.PI / 2 + 0.3;
          CAM = {
            p: new THREE.Vector3(
              mid.x + Math.sin(a) * R,
              mid.y + h * 0.3 + R * 0.16,
              mid.z + Math.cos(a) * R,
            ),
            t: mid.clone().setY(mid.y + h * 0.2),
          };
        };
        const shot = () => {
          const cam = g.camera;
          cam.position.copy(CAM.p);
          cam.lookAt(CAM.t);
          cam.updateMatrixWorld();
          g.renderMain();
          return g.renderer.domElement.toDataURL('image/jpeg', 0.75);
        };
        const rows = [];
        for (const mv of window.__bmvList(key)) {
          const dd = Math.max(10, Math.min(30, (mv.d[0] + mv.d[1]) / 2)) * DS;
          const fx = -Math.sin(b.yaw),
            fz = -Math.cos(b.yaw);
          pl.pos.set(b.pos.x + fx * (dd + b.radius), b.pos.y, b.pos.z + fz * (dd + b.radius));
          pl.pos.y = g.world.groundAt(pl.pos.x, pl.pos.z, b.pos.y + 20);
          b.aiState.mvCd = 99;
          if (b.bmv) b.bmvEnd(true);
          step(0.5);
          b.bmvStart(mv, pl, new THREE.Vector3(-fz, 0, fx));
          camSet();
          const T = [0.02, mv.w * 0.9, mv.w + 0.1, mv.w + mv.a * 0.6, mv.w + mv.a + mv.r * 0.4];
          const imgs = [];
          let now = 0;
          for (const t of T) {
            step(Math.max(0, t - now));
            now = t;
            imgs.push(shot());
          }
          step(mv.w + mv.a + mv.r + 0.6 - now);
          rows.push({ id: mv.id, name: mv.name, imgs });
        }
        // 總表：一招一列、5 格
        const W = 320,
          H = 180;
        const cv = document.createElement('canvas');
        cv.width = W * 5;
        cv.height = (H + 22) * rows.length;
        const x = cv.getContext('2d');
        x.fillStyle = '#111';
        x.fillRect(0, 0, cv.width, cv.height);
        const lbl = ['開始', '蓄力', '出手', '出手中', '收招'];
        for (let r = 0; r < rows.length; r++) {
          for (let k = 0; k < 5; k++) {
            const im = new Image();
            im.src = rows[r].imgs[k];
            await im.decode();
            x.drawImage(im, k * W, r * (H + 22) + 22, W, H);
            x.fillStyle = '#ffd24a';
            x.font = '14px sans-serif';
            x.fillText(
              `${k === 0 ? rows[r].name + '（' + rows[r].id + '）' : ''} ${lbl[k]}`,
              k * W + 6,
              r * (H + 22) + 16,
            );
          }
        }
        return { url: cv.toDataURL('image/jpeg', 0.85) };
      }, key);
      if (res.err) {
        console.log(key, res.err);
        continue;
      }
      const f = path.join(OUT, key + '.jpg');
      fs.writeFileSync(f, Buffer.from(res.url.split(',')[1], 'base64'));
      console.log('寫入', path.relative(process.cwd(), f));
    }
  } finally {
    await browser.close();
  }
})();
