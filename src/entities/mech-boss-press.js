// ============================================================
//  Boss 的壓力（docs/boss-pressure-design.md 的 B、C）：被 Boss 打的玩家這一端的規則
//  - 完美 QB（2026-12-02 使用者定案）：Boss 的攻擊要「快打到時才 QB」——範圍招 PQB_AREA 秒、直接的攻擊（近戰、子彈、
//    撲擊這類）更短 PQB_HIT 秒；「!」之後提早按 QB 不再算，QB 本身的無敵時間也擋不住 Boss 的直接攻擊。
//  - 耐打的配裝：Boss 打玩家的傷害依玩家 AP 上限超過標準的比例放大（開根號：坦克還是比較耐打，但不再是幾乎不用閃）。
//  - 衝擊：Boss 打玩家不打 PvE 的衝擊折扣（坦克腳也會被打出失衡）。
//  判定只在房主／單機（takeDamage）。mixin：不能 export。
// ============================================================
import { MechEntity } from './mech-entity.js';

const PQB_AREA = 0.16; // 範圍招（衝擊波、爆炸、光束掃過、燃燒地面…）
const PQB_HIT = 0.1; // 直接的攻擊（近戰、子彈、撲擊、咬…）
const AP_REF = 9800; // 標準配裝（START_ASM）的 AP
const AP_K_MAX = 1.35;
const HIT_CAP = 0.3; // Boss 一般的一下（不是大招）最多扣 AP 上限的幾成（2026-12-02 量測：ARCHON 對坦克一下 70%）

Object.assign(MechEntity.prototype, {
  // 打我的是不是 Boss（本體、部位、分身）；回傳本體或 null
  pressBoss(from) {
    if (!from || !from.tierBoss || this.game.pvp || !this.pilotEnt()) return null;
    const b = from.tierBoss();
    return b && b.team !== this.team ? b : null;
  },
  // Boss 的攻擊：完美 QB 的時間窗（秒）；null＝不是 Boss 的攻擊（照一般的規則）
  bossPqbWin(from, melee, wid) {
    const b = this.pressBoss(from);
    if (!b) return null;
    const hit = !!(melee || wid || b.hitKind === 'hit' || from.hitKind === 'hit');
    return hit ? PQB_HIT : PQB_AREA;
  },
  // 這一下的無敵時間是不是只來自 QB（Boss 的直接攻擊不吃 QB 的無敵：要在完美 QB 的時間窗裡）
  qbOnlyIF() {
    return this.qbIfUntil !== undefined && this.iFrames <= this.qbIfUntil - this.t + 1e-3;
  },
  bossHitCap() {
    return HIT_CAP;
  },
  // Boss 打玩家的傷害倍率：AP 上限超過標準的部分（開根號）
  bossApK() {
    const ap = (this.stats && this.stats.ap) || this.maxHp || AP_REF;
    return Math.min(AP_K_MAX, Math.sqrt(Math.max(1, ap / AP_REF)));
  },
});
