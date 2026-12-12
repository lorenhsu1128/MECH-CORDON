// ============================================================
//  人形機甲的情境動作的 Game 端（docs/mech-flair-design.md）：收尾姿勢的時機。
//  區段清除、Boss 擊破時房主／單機呼叫 flairFinishAll，每台玩家的機體各自挑姿勢（entities/mech-flair.js 的 flairFinish），
//  真的開始播的那一刻送 flp 事件給客機（mp-client.js）。
// ============================================================
import { Game } from './game.js';

Object.assign(Game.prototype, {
  flairFinishAll(why) {
    if (this.net && this.net.role !== 'host') return; // 客機照房主的 flp 事件
    if (this.lab || this.pvp || this.cine) return;
    for (const p of this.playersAlive()) if (p.flairFinish) p.flairFinish(why);
  },
});
