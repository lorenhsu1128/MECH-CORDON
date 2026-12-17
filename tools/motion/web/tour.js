// 動作工坊：第一次開啟的導覽（docs/motion-workshop-design.md 第 11 節的 11a）。
// 一步一步把畫面上的元件框起來、旁邊一個說明泡泡；可以略過，看過的記在 localStorage，右上角的「？」重看。
const KEY = 'mech_cordon_motion_tour';
const TOURS = {
  start: [
    [
      '.start .cards',
      '五種開始的方式',
      '第一次建議用「擺姿勢開始」：挑開始和結束的姿勢，AI 會補出中間的動作。',
    ],
    ['#sName', '名稱', '先取個名字（之後可以改，不用英文代號）。'],
    ['#list', '已經有的動作', '這個專案做過的動作都在這裡，點一下打開繼續改。'],
    ['#projSel', '專案', '每個遊戲一個專案。別的遊戲的人形角色用「＋ 專案」上傳 GLB／VRM。'],
    ['#btnHelp', '隨時重看', '忘了怎麼用就按這裡。'],
  ],
  edit: [
    [
      '#steps',
      '四個步驟',
      '照 ① 關鍵姿勢 → ② 生成 → ③ 檢查 → ④ 輸出 做；亮起來的是現在該做的，下面一行告訴你怎麼做。',
    ],
    [
      '#tl',
      '時間軸與關鍵影格',
      '菱形是關鍵姿勢，點一下選它、拖動改時間（頭尾固定）。播放位置移到別處按「＋ 關鍵影格」就多一個。',
    ],
    ['#side .panel[data-step="1"]', '姿勢庫', '選中的關鍵影格從這裡挑一個最像的姿勢，按「套用」。'],
    ['#btnPose', '擺姿勢', '按了之後點 3D 裡的零件選關節、拖旋轉環；黃色（手）、藍色（腳）的球可以直接拉。'],
    ['#vp', '3D 檢視', '左鍵拖動轉視角、滾輪縮放。綠色的是模型，藍色的線是 AI 用的人體骨架。'],
    ['#btnGen', '生成', 'AI（MotionBricks）依關鍵姿勢補出中間的連續動作。第一次要等數秒到 1 分鐘。'],
    ['#qStrip', '品質色帶', '每一格的品質：綠好、黃注意、紅有問題。'],
    [
      '#side .panel[data-step="3"]',
      '檢查',
      '用白話告訴你哪裡要修、怎麼修；最常用的是「腳底」鎖住，去掉滑步。',
    ],
    ['#side .panel[data-step="4"]', '輸出', 'MECH CORDON 輸出到遊戲；別的遊戲下載 GLB／BVH。'],
  ],
};
export function tourSeen(name) {
  try {
    return !!JSON.parse(localStorage.getItem(KEY) || '{}')[name];
  } catch {
    return false;
  }
}
function markSeen(name) {
  let o = {};
  try {
    o = JSON.parse(localStorage.getItem(KEY) || '{}');
  } catch {
    o = {};
  }
  o[name] = 1;
  localStorage.setItem(KEY, JSON.stringify(o));
}
let live = null;
// force＝按「？」重看（看過也播）
export function startTour(name, force) {
  if (live || (!force && tourSeen(name))) return;
  if (navigator.webdriver && !force && !window.__motionTour) return; // 自動化測試不自動跳出
  const steps = (TOURS[name] || []).filter(([sel]) => {
    const el = document.querySelector(sel);
    return el && el.offsetParent !== null;
  });
  if (!steps.length) return;
  markSeen(name);
  const box = document.createElement('div');
  box.className = 'tourBox';
  const bub = document.createElement('div');
  bub.className = 'tourBub';
  document.body.append(box, bub);
  let i = 0;
  const end = () => {
    box.remove();
    bub.remove();
    removeEventListener('resize', show);
    removeEventListener('keydown', key);
    live = null;
  };
  const key = (e) => {
    if (e.key === 'Escape') end();
    else if (e.key === 'ArrowRight' || e.key === 'Enter') go(1);
    else if (e.key === 'ArrowLeft') go(-1);
  };
  const go = (d) => {
    i += d;
    if (i >= steps.length) return end();
    i = Math.max(0, i);
    show();
  };
  function show() {
    const [sel, title, text] = steps[i];
    const el = document.querySelector(sel);
    if (!el) return go(1);
    el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect(),
      pad = 6;
    Object.assign(box.style, {
      left: r.left - pad + 'px',
      top: r.top - pad + 'px',
      width: r.width + pad * 2 + 'px',
      height: r.height + pad * 2 + 'px',
    });
    bub.innerHTML = `<div class="tt">${title}<span>${i + 1}／${steps.length}</span></div><p>${text}</p>
      <div class="ta"><button class="btn small" data-a="skip">略過導覽</button>${i ? '<button class="btn small" data-a="prev">上一步</button>' : ''}<button class="btn small primary" data-a="next">${i + 1 < steps.length ? '下一步' : '開始使用'}</button></div>`;
    // 泡泡放在框的下方，放不下就上方；左右夾在畫面內
    const bw = Math.min(360, innerWidth - 24);
    bub.style.width = bw + 'px';
    const bh = bub.offsetHeight;
    let top = r.bottom + pad + 10;
    if (top + bh > innerHeight - 8) top = Math.max(8, r.top - pad - 10 - bh);
    bub.style.top = top + 'px';
    bub.style.left = Math.min(Math.max(12, r.left), innerWidth - bw - 12) + 'px';
    for (const b of bub.querySelectorAll('button'))
      b.onclick = () => (b.dataset.a === 'skip' ? end() : go(b.dataset.a === 'prev' ? -1 : 1));
  }
  addEventListener('resize', show);
  addEventListener('keydown', key);
  live = { end };
  show();
}
