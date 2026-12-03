// Game：主線的空戰區段 air（主線擴充 A5，docs/campaign-expansion-design.md）——這一段的地圖換成空域（airspace），
// 照自由出擊的空戰（game/air.js）：攔截敵機、保護友軍雷達站。多人（2026-12-03）：其他玩家也在房主旁邊進入飛行，
// 客機的飛行輸入由房主處理（mp-host.js 的 hostAirInput），客機自己進入空域模式（mp-client.js 的 airClientBegin）。
// 清除後的出口浮在玩家的飛行高度（segAirExits）。
import { MS } from '../core/scale.js';
import { AIR } from '../data/air.js';
import { Game } from './game.js';

Object.assign(Game.prototype, {
  segSpawn_air(L) {
    this.airBegin(); // 玩家進入飛行狀態（air.js）
    // 多人：其他玩家在房主兩側排開、一起進入飛行（內建的空戰導彈）
    const h = this.player;
    let k = 0;
    for (const p of this.players || []) {
      if (p === h || p.dead) continue;
      k++;
      const side = k % 2 ? 1 : -1,
        row = Math.ceil(k / 2);
      p.yaw = h.yaw;
      p.pos.set(
        h.pos.x + Math.cos(h.yaw) * side * 40 * row,
        h.pos.y,
        h.pos.z - Math.sin(h.yaw) * side * 40 * row,
      );
      p.airInit(h.pos.y);
      p.aamInit(AIR.AAM_N);
      p.mesh.position.copy(p.pos);
    }
    this.airSpawn(L, this.scaleHp, this.scaleDmg);
    this.flashAlert('空戰區段：擊落所有敵機，別讓轟炸機炸掉友軍雷達站');
  },
  // 出口移到玩家的飛行高度（地面的光環在空中看不到、也很難飛下去）
  segAirExits() {
    const c = this.camp,
      p = this.player;
    if (!c || !p || !this.airMode) return;
    for (const ex of c.exits || []) {
      const floor = this.world.terrainHeight(ex.pos.x, ex.pos.z) + 40 * MS;
      ex.pos.y = Math.max(floor, p.pos.y);
      ex.group.position.copy(ex.pos);
    }
  },
});
