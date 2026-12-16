// 動作工坊（docs/motion-workshop-design.md）用的機甲骨架與動作片段：scripts/build.js 打包成 dist/lib/motion-rig.js
// （全域 window.MotionRig，工坊的網頁 tools/motion/web/ 以 <script src="/lib/motion-rig.js"> 載入）。
// 只放工坊需要的：建機甲、片段的資料與求值；不載入遊戲本身。
import { buildMech } from '../render/mech-model.js';
import { PALETTES } from '../render/materials.js';
import { START_ASM } from '../data/parts.js';
import {
  MJ,
  EASES,
  MJ_AXES,
  clipPose,
  clipTarget,
  mirrorPose,
  clipChanged,
  MeleeAnim,
} from '../render/melee-anim.js';
import { FLAIR_CLIPS } from '../render/flair-clips.js';
import { MB_CLIPS } from '../render/mb-clips.js';
import { MB } from '../core/scale.js';

window.MotionRig = {
  buildMech,
  MB,
  PALETTES,
  START_ASM,
  MJ,
  EASES,
  MJ_AXES,
  clipPose,
  clipTarget,
  mirrorPose,
  clipChanged,
  // 可以當關鍵姿勢來源的片段：{ 群組: { 鍵: 片段 } }
  sources() {
    return {
      flair: FLAIR_CLIPS,
      melee: MeleeAnim.builtin().clips,
      mb: MB_CLIPS,
    };
  },
};
