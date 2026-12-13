// ---------- MechEntity 擴充：機身姿勢（docs/shell-moves-design.md；資料 data/act-poses.js）----------
// 招式的整台姿勢（駐鋤、撐高、抬腳砸下…）：房主開始一招時 actGo，客機收到 'ap' 事件一樣呼叫（local）。
// 每格由 animExtra 的 bp 交給動作層（render/mech-model.js 的 bodyPose）。只是外觀，但姿勢真的改變機身
// （槍口跟著動），各端一致。
import { ACT, actAt, actZero } from '../data/act-poses.js';
import { FB_D2 } from '../render/foe-models.js';
import { MechEntity } from './mech-entity.js';

// 專屬敵人（外殼）自己的攻擊 → 機身姿勢：行為的旗標（bossVis）某一位由 0 變 1 時做一次
// 第 3～6 章的七種照 mech-foe-d2.js 的動作旗標（預警 32、攻擊 64；舊模型拿掉之後由這裡照舊算）
const D2_AI = new Set(['lurker', 'blob', 'laserpost', 'crawler', 'rammer', 'flak', 'marker']);
// 其他的：[位元, 姿勢, 準備, 出手, 收招]
const VIS_ACT = {
  crane: [[2, 'rear', 0.5, 0.25, 0.5]], // 快要丟出貨櫃
  forklift: [[2, 'rear', 0.5, 0.25, 0.5]],
  sprayer: [[1, 'jab', 0.4, 0.6, 0.4]], // 快要噴
  gategun: [[1, 'brace', 0.6, 1.4, 0.6]], // 開閘的預警
  testrig: [
    [1, 'crouch', 0.5, 1.0, 0.3], // 預警
    [2, 'brace', 0.1, 2.4, 0.5], // 噴火
  ],
  slagger: [[1, 'rear', 0.5, 0.3, 0.5]], // 預警後拋熔渣
  heatguard: [[1, 'jab', 0.2, 1.2, 0.4]], // 火焰噴射
};

Object.assign(MechEntity.prototype, {
  // k＝姿勢（data/act-poses.js 的 ACT；空的＝中斷）、w／a／r＝準備／出手／收招的秒數、s＝左右、m＝幅度
  actGo(k, w = 0.5, a = 0.5, r = 0.5, s = 1, m = 1, local = false) {
    const g = this.game;
    if (!k || !ACT[k]) {
      // 中斷：從現在的姿勢收回去（0.25 秒）
      const P = this.actP;
      if (P) {
        const t = (g.time || 0) - P.t0;
        if (t < P.w + P.a)
          Object.assign(P, { w: Math.min(P.w, t), a: Math.max(0, t - P.w), r: 0.25, hold: 1 });
      }
      k = 0;
    } else this.actP = { k, w, a, r, s: s || 1, m: m || 1, t0: g.time || 0 };
    if (!local && g.net && g.net.role === 'host')
      g.netEv({ t: 'ap', i: this.id, k, w: +w.toFixed(2), a: +a.toFixed(2), r: +r.toFixed(2), s, m });
    this.actN = (this.actN || 0) + (k ? 1 : 0); // 測試用
  },
  // 專屬敵人（外殼）自己的攻擊的出手姿勢（docs/shell-moves-design.md 4.4）：行為端在預警／出手的地方呼叫，
  // 只在房主／單機（actGo 會送 'ap' 事件給客機）；不是外殼、已經在做別的姿勢（mvForce 的招式、上一個還沒收完）時略過。
  // force＝出手接在預警後面時照樣換（預警的姿勢還在也換成出手的）
  actFoe(k, w = 0.4, a = 0.4, r = 0.4, s = 1, m = 1, force = false) {
    if (this.af && !this.remote) this.afShowT = this.t; // 詞綴的隱形：出手時現形（mech-affix.js）
    if (this.dead || this.remote || !this.opts.shell) return;
    if (this.actP && !force) return;
    this.actGo(k, w, a, r, s, m);
  },
  // 專屬敵人（外殼）自己的攻擊的姿勢：房主與客機每格（mech-special.js 的 specialFx），各端照同步的 bossVis 自己做
  actAuto() {
    if (this.dead) return;
    const ai = this.ai,
      d2 = D2_AI.has(ai);
    if (d2 && !this.remote) this.bossVis = ((this.bossVis || 0) & 15) | this.foeBits_d2();
    const v = this.bossVis | 0,
      p = this.actV === undefined ? v : this.actV;
    this.actV = v;
    if (v === p || this.actP) return;
    const up = (b) => v & b && !(p & b);
    if (d2) {
      if (up(FB_D2.warn)) this.actGo('crouch', 0.35, 0.25, 0.4, 1, 1, true);
      else if (up(FB_D2.atk))
        this.actGo(ai === 'blob' || ai === 'rammer' ? 'lunge' : 'recoil', 0.05, 0.25, 0.45, 1, 1, true);
      return;
    }
    const A = VIS_ACT[ai];
    if (A)
      for (const [b, k, w, a, r] of A)
        if (up(b)) {
          this.actGo(k, w, a, r, 1, 1, true);
          break;
        }
  },
  // 現在的姿勢（沒有＝null）；回傳的物件每格重用
  actNow() {
    const P = this.actP;
    if (!P) return null;
    if (this.dead) return (this.actP = null);
    const q = actAt(P, (this.game.time || 0) - P.t0, this.actQ || (this.actQ = actZero()));
    if (!q) this.actP = null;
    return q;
  },
});
