// 照 GLB 量測重建的程式模型（scripts/glb-to-proc.mjs 產生；批次 scripts/proc-batch.js）：槽位 id → 基本形體清單。
// PROC_PRIMS：槽位 → 清單（render/mech-model.js 的 makeProcPiece0 用它取代原本手寫的程式模型）。GRANITE 系列、SEQ 輕量機型、HAWK 重裝機型、逆足機型的頭、核心、手臂、腳，四足腳、核心 BD-AEGIS、三種背包推進器、戰車腳。
// PROC_SPIN：槽位 → 會轉的槍管（GLB 的 spin 節點：格林機槍、背部加特林）{ prims, cols, at }，procPrimPiece 掛成名稱 spin 的子群組。
// PROC_COLS：槽位 → 固定色（顏色在貼圖上的 GLB：背包推進器）。PROC_PARTS：槽位 → 會動的零件（戰車腳的輪子與履帶片，render/proc-tank.js）。
import { mirrorPrims, primBox, symmetrizePrims } from '../proc-prims.js';
import { cStdPrims } from './c_std.js';
import { TMP_HEAVY2_JOINTS } from './tmp_heavy2_joints.js';
import { p_tmp_heavy2_pelvisPrims } from './tmp_heavy2_pelvis.js';
import { p_tmp_heavy2_corePrims } from './tmp_heavy2_core.js';
import { p_tmp_heavy2_headPrims } from './tmp_heavy2_head.js';
import { p_tmp_heavy2_r_upperPrims } from './tmp_heavy2_r_upper.js';
import { p_tmp_heavy2_r_forePrims } from './tmp_heavy2_r_fore.js';
import { p_tmp_heavy2_r_handPrims } from './tmp_heavy2_r_hand.js';
import { p_tmp_heavy2_r_thighPrims } from './tmp_heavy2_r_thigh.js';
import { p_tmp_heavy2_r_shinPrims } from './tmp_heavy2_r_shin.js';
import { p_tmp_heavy2_r_footPrims } from './tmp_heavy2_r_foot.js';
import { TMP_TROOPER_JOINTS } from './tmp_trooper_joints.js';
import { p_tmp_trooper_pelvisPrims } from './tmp_trooper_pelvis.js';
import { p_tmp_trooper_corePrims } from './tmp_trooper_core.js';
import { p_tmp_trooper_headPrims } from './tmp_trooper_head.js';
import { p_tmp_trooper_r_upperPrims } from './tmp_trooper_r_upper.js';
import { p_tmp_trooper_r_forePrims } from './tmp_trooper_r_fore.js';
import { p_tmp_trooper_r_handPrims } from './tmp_trooper_r_hand.js';
import { p_tmp_trooper_r_thighPrims } from './tmp_trooper_r_thigh.js';
import { p_tmp_trooper_r_shinPrims } from './tmp_trooper_r_shin.js';
import { p_tmp_trooper_r_footPrims } from './tmp_trooper_r_foot.js';
import { TMP_GUNWALKER_JOINTS } from './tmp_gunwalker_joints.js';
import { p_tmp_gunwalker_pelvisPrims } from './tmp_gunwalker_pelvis.js';
import { p_tmp_gunwalker_corePrims } from './tmp_gunwalker_core.js';
import { p_tmp_gunwalker_headPrims } from './tmp_gunwalker_head.js';
import { p_tmp_gunwalker_r_upperPrims } from './tmp_gunwalker_r_upper.js';
import { p_tmp_gunwalker_r_forePrims } from './tmp_gunwalker_r_fore.js';
import { p_tmp_gunwalker_r_handPrims } from './tmp_gunwalker_r_hand.js';
import { p_tmp_gunwalker_r_thighPrims } from './tmp_gunwalker_r_thigh.js';
import { p_tmp_gunwalker_r_shinPrims } from './tmp_gunwalker_r_shin.js';
import { p_tmp_gunwalker_r_metaPrims } from './tmp_gunwalker_r_meta.js';
import { p_tmp_gunwalker_r_footPrims } from './tmp_gunwalker_r_foot.js';
import { TMP_QUADCANNON_JOINTS } from './tmp_quadcannon_joints.js';
import { p_tmp_quadcannon_bodyPrims } from './tmp_quadcannon_body.js';
import { p_tmp_quadcannon_corePrims } from './tmp_quadcannon_core.js';
import { p_tmp_quadcannon_headPrims } from './tmp_quadcannon_head.js';
import { p_tmp_quadcannon_r_forePrims } from './tmp_quadcannon_r_fore.js';
import { p_tmp_quadcannon_fr_thighPrims } from './tmp_quadcannon_fr_thigh.js';
import { p_tmp_quadcannon_fr_qshinPrims } from './tmp_quadcannon_fr_qshin.js';
import { p_tmp_quadcannon_fr_qfootPrims } from './tmp_quadcannon_fr_qfoot.js';
import { p_tmp_quadcannon_br_thighPrims } from './tmp_quadcannon_br_thigh.js';
import { p_tmp_quadcannon_br_qshinPrims } from './tmp_quadcannon_br_qshin.js';
import { p_tmp_quadcannon_br_qfootPrims } from './tmp_quadcannon_br_qfoot.js';
import { TMP_QUADCART_JOINTS } from './tmp_quadcart_joints.js';
import { p_tmp_quadcart_bodyPrims } from './tmp_quadcart_body.js';
import { p_tmp_quadcart_corePrims } from './tmp_quadcart_core.js';
import { p_tmp_quadcart_headPrims } from './tmp_quadcart_head.js';
import { p_tmp_quadcart_fr_thighPrims } from './tmp_quadcart_fr_thigh.js';
import { p_tmp_quadcart_fr_qshinPrims } from './tmp_quadcart_fr_qshin.js';
import { p_tmp_quadcart_fr_qfootPrims } from './tmp_quadcart_fr_qfoot.js';
import { p_tmp_quadcart_br_thighPrims } from './tmp_quadcart_br_thigh.js';
import { p_tmp_quadcart_br_qshinPrims } from './tmp_quadcart_br_qshin.js';
import { p_tmp_quadcart_br_qfootPrims } from './tmp_quadcart_br_qfoot.js';
import { TMP_HEXCART_JOINTS } from './tmp_hexcart_joints.js';
import { p_tmp_hexcart_bodyPrims } from './tmp_hexcart_body.js';
import { p_tmp_hexcart_corePrims } from './tmp_hexcart_core.js';
import { p_tmp_hexcart_headPrims } from './tmp_hexcart_head.js';
import { p_tmp_hexcart_fr_thighPrims } from './tmp_hexcart_fr_thigh.js';
import { p_tmp_hexcart_fr_qshinPrims } from './tmp_hexcart_fr_qshin.js';
import { p_tmp_hexcart_fr_qfootPrims } from './tmp_hexcart_fr_qfoot.js';
import { p_tmp_hexcart_mr_thighPrims } from './tmp_hexcart_mr_thigh.js';
import { p_tmp_hexcart_mr_qshinPrims } from './tmp_hexcart_mr_qshin.js';
import { p_tmp_hexcart_mr_qfootPrims } from './tmp_hexcart_mr_qfoot.js';
import { p_tmp_hexcart_br_thighPrims } from './tmp_hexcart_br_thigh.js';
import { p_tmp_hexcart_br_qshinPrims } from './tmp_hexcart_br_qshin.js';
import { p_tmp_hexcart_br_qfootPrims } from './tmp_hexcart_br_qfoot.js';
import { TMP_QUADDRONE_JOINTS } from './tmp_quaddrone_joints.js';
import { p_tmp_quaddrone_bodyPrims } from './tmp_quaddrone_body.js';
import { p_tmp_quaddrone_corePrims } from './tmp_quaddrone_core.js';
import { p_tmp_quaddrone_r_forePrims } from './tmp_quaddrone_r_fore.js';
import { p_tmp_quaddrone_fr_thighPrims } from './tmp_quaddrone_fr_thigh.js';
import { p_tmp_quaddrone_fr_qshinPrims } from './tmp_quaddrone_fr_qshin.js';
import { p_tmp_quaddrone_fr_qfootPrims } from './tmp_quaddrone_fr_qfoot.js';
import { p_tmp_quaddrone_br_thighPrims } from './tmp_quaddrone_br_thigh.js';
import { p_tmp_quaddrone_br_qshinPrims } from './tmp_quaddrone_br_qshin.js';
import { p_tmp_quaddrone_br_qfootPrims } from './tmp_quaddrone_br_qfoot.js';
import { TMP_QDLITE_JOINTS } from './tmp_qdlite_joints.js';
import { p_tmp_qdlite_bodyPrims } from './tmp_qdlite_body.js';
import { p_tmp_qdlite_corePrims } from './tmp_qdlite_core.js';
import { p_tmp_qdlite_r_forePrims } from './tmp_qdlite_r_fore.js';
import { p_tmp_qdlite_fr_thighPrims } from './tmp_qdlite_fr_thigh.js';
import { p_tmp_qdlite_fr_qshinPrims } from './tmp_qdlite_fr_qshin.js';
import { p_tmp_qdlite_fr_qfootPrims } from './tmp_qdlite_fr_qfoot.js';
import { p_tmp_qdlite_br_thighPrims } from './tmp_qdlite_br_thigh.js';
import { p_tmp_qdlite_br_qshinPrims } from './tmp_qdlite_br_qshin.js';
import { p_tmp_qdlite_br_qfootPrims } from './tmp_qdlite_br_qfoot.js';
import { TMP_TRIKE_JOINTS } from './tmp_trike_joints.js';
import { p_tmp_trike_bodyPrims } from './tmp_trike_body.js';
import { p_tmp_trike_headPrims } from './tmp_trike_head.js';
import { p_tmp_trike_fr_thighPrims } from './tmp_trike_fr_thigh.js';
import { p_tmp_trike_fr_qshinPrims } from './tmp_trike_fr_qshin.js';
import { p_tmp_trike_fr_qfootPrims } from './tmp_trike_fr_qfoot.js';
import { p_tmp_trike_c_thighPrims } from './tmp_trike_c_thigh.js';
import { p_tmp_trike_c_shinPrims } from './tmp_trike_c_shin.js';
import { p_trike_wheelPrims } from './trike_wheel.js';
import { EYE_COLS, withEyes } from './head_eyes.js';
import { FOOT_EXTRA, FOOT_WHEELS, mirrorWheels, stripWheels } from './foot_wheels.js';
import { p_head_h_spdPrims, p_head_h_spdCols } from './head_h_spd.js';
import { p_head_h_stdPrims } from './head_h_std.js';
import { p_arms_a_std_r_upperPrims } from './arms_a_std_r_upper.js';
import { p_arms_a_std_r_forePrims } from './arms_a_std_r_fore.js';
import { p_arms_a_std_r_handPrims } from './arms_a_std_r_hand.js';
import { p_legs_l_bp_pelvisPrims } from './legs_l_bp_pelvis.js';
import { p_legs_l_bp_r_thighPrims } from './legs_l_bp_r_thigh.js';
import { p_legs_l_bp_r_shinPrims } from './legs_l_bp_r_shin.js';
import { p_legs_l_bp_r_footPrims } from './legs_l_bp_r_foot.js';
import { p_core_c_ltPrims } from './core_c_lt.js';
import { p_head_h_ltPrims } from './head_h_lt.js';
import { p_arms_a_lt_r_upperPrims } from './arms_a_lt_r_upper.js';
import { p_arms_a_lt_r_forePrims } from './arms_a_lt_r_fore.js';
import { p_arms_a_lt_r_handPrims } from './arms_a_lt_r_hand.js';
import { p_legs_l_bp2_pelvisPrims } from './legs_l_bp2_pelvis.js';
import { p_legs_l_bp2_r_thighPrims } from './legs_l_bp2_r_thigh.js';
import { p_legs_l_bp2_r_shinPrims } from './legs_l_bp2_r_shin.js';
import { p_legs_l_bp2_r_footPrims } from './legs_l_bp2_r_foot.js';
import { p_core_c_hvPrims } from './core_c_hv.js';
import { p_head_h_hvPrims } from './head_h_hv.js';
import { p_arms_a_hv_r_upperPrims } from './arms_a_hv_r_upper.js';
import { p_arms_a_hv_r_forePrims } from './arms_a_hv_r_fore.js';
import { p_arms_a_hv_r_handPrims } from './arms_a_hv_r_hand.js';
import { p_legs_l_hv_pelvisPrims } from './legs_l_hv_pelvis.js';
import { p_legs_l_hv_r_thighPrims } from './legs_l_hv_r_thigh.js';
import { p_legs_l_hv_r_shinPrims } from './legs_l_hv_r_shin.js';
import { p_legs_l_hv_r_footPrims } from './legs_l_hv_r_foot.js';
import { p_core_c_natPrims } from './core_c_nat.js';
import { p_head_h_scanPrims } from './head_h_scan.js';
import { p_arms_a_ml_r_upperPrims } from './arms_a_ml_r_upper.js';
import { p_arms_a_ml_r_forePrims } from './arms_a_ml_r_fore.js';
import { p_arms_a_ml_r_handPrims } from './arms_a_ml_r_hand.js';
import { p_legs_l_rj_pelvisPrims } from './legs_l_rj_pelvis.js';
import { p_legs_l_rj_r_thighPrims } from './legs_l_rj_r_thigh.js';
import { p_legs_l_rj_r_shinPrims } from './legs_l_rj_r_shin.js';
import { p_legs_l_rj_r_metaPrims } from './legs_l_rj_r_meta.js';
import { p_legs_l_rj_r_footPrims } from './legs_l_rj_r_foot.js';
import { p_legs_l_qd_bodyPrims } from './legs_l_qd_body.js';
import { p_legs_l_qd_fl_thighPrims } from './legs_l_qd_fl_thigh.js';
import { p_legs_l_qd_fl_shinPrims } from './legs_l_qd_fl_shin.js';
import { p_legs_l_qd_fl_footPrims } from './legs_l_qd_fl_foot.js';
import { p_legs_l_qd_bl_thighPrims } from './legs_l_qd_bl_thigh.js';
import { p_legs_l_qd_bl_shinPrims } from './legs_l_qd_bl_shin.js';
import { p_legs_l_qd_bl_footPrims } from './legs_l_qd_bl_foot.js';
import { p_core_c_aegPrims } from './core_c_aeg.js';
import { p_booster_b_stdPrims, p_booster_b_stdCols } from './booster_b_std.js';
import { p_booster_b_hiPrims, p_booster_b_hiCols } from './booster_b_hi.js';
import { p_booster_b_effPrims, p_booster_b_effCols } from './booster_b_eff.js';
import { p_legs_l_tk_bodyPrims, p_legs_l_tk_bodyParts } from './legs_l_tk_body.js';
import { p_weapon_w_blade_rPrims, p_weapon_w_blade_rCols } from './weapon_w_blade_r.js';
import { p_weapon_w_bz_rPrims, p_weapon_w_bz_rCols } from './weapon_w_bz_r.js';
import { p_weapon_w_claw_rPrims, p_weapon_w_claw_rCols } from './weapon_w_claw_r.js';
import { p_weapon_w_emp_rPrims, p_weapon_w_emp_rCols } from './weapon_w_emp_r.js';
import { p_weapon_w_gl_rPrims, p_weapon_w_gl_rCols } from './weapon_w_gl_r.js';
import { p_weapon_w_hg_rPrims, p_weapon_w_hg_rCols } from './weapon_w_hg_r.js';
import { p_weapon_w_lc_rPrims, p_weapon_w_lc_rCols } from './weapon_w_lc_r.js';
import { p_weapon_w_lr_rPrims, p_weapon_w_lr_rCols } from './weapon_w_lr_r.js';
import { p_weapon_w_lsg_rPrims, p_weapon_w_lsg_rCols } from './weapon_w_lsg_r.js';
import { p_weapon_w_mg_rPrims, p_weapon_w_mg_rCols } from './weapon_w_mg_r.js';
import {
  p_weapon_w_mg_rSpinPrims,
  p_weapon_w_mg_rSpinCols,
  p_weapon_w_mg_rSpinAt,
} from './weapon_w_mg_r_spin.js';
import { p_weapon_w_pile_rPrims, p_weapon_w_pile_rCols } from './weapon_w_pile_r.js';
import { p_weapon_w_rifle_rPrims, p_weapon_w_rifle_rCols } from './weapon_w_rifle_r.js';
import { p_weapon_w_saber_rPrims, p_weapon_w_saber_rCols } from './weapon_w_saber_r.js';
import { p_weapon_w_sg_rPrims, p_weapon_w_sg_rCols } from './weapon_w_sg_r.js';
import { p_back_bw_emp_l_rPrims, p_back_bw_emp_l_rCols } from './back_bw_emp_l_r.js';
import { p_back_bw_emp_s_rPrims, p_back_bw_emp_s_rCols } from './back_bw_emp_s_r.js';
import { p_back_bw_gat_rPrims, p_back_bw_gat_rCols } from './back_bw_gat_r.js';
import {
  p_back_bw_gat_rSpinPrims,
  p_back_bw_gat_rSpinCols,
  p_back_bw_gat_rSpinAt,
} from './back_bw_gat_r_spin.js';
import { p_back_bw_gr_rPrims, p_back_bw_gr_rCols } from './back_bw_gr_r.js';
import { p_back_bw_lc_rPrims, p_back_bw_lc_rCols } from './back_bw_lc_r.js';
import { p_back_bw_ms_rPrims, p_back_bw_ms_rCols } from './back_bw_ms_r.js';
import { p_back_bw_ms8_rPrims, p_back_bw_ms8_rCols } from './back_bw_ms8_r.js';
import { p_back_bw_pm_rPrims, p_back_bw_pm_rCols } from './back_bw_pm_r.js';
import { p_back_bw_sh_rPrims, p_back_bw_sh_rCols } from './back_bw_sh_r.js';

export const PROC_PRIMS = {
  'core/c_std': cStdPrims, // BD-100 GRANITE
  'head/h_std': withEyes('h_std', p_head_h_stdPrims),
  'arms/a_std/r_upper': p_arms_a_std_r_upperPrims,
  'arms/a_std/r_fore': p_arms_a_std_r_forePrims,
  'arms/a_std/r_hand': p_arms_a_std_r_handPrims,
  'legs/l_bp/pelvis': p_legs_l_bp_pelvisPrims,
  'legs/l_bp/r_thigh': p_legs_l_bp_r_thighPrims,
  'legs/l_bp/r_shin': p_legs_l_bp_r_shinPrims,
  'legs/l_bp/r_foot': p_legs_l_bp_r_footPrims,
  // SEQ 輕量機型
  'core/c_lt': p_core_c_ltPrims,
  'head/h_lt': withEyes('h_lt', p_head_h_ltPrims),
  'arms/a_lt/r_upper': p_arms_a_lt_r_upperPrims,
  'arms/a_lt/r_fore': p_arms_a_lt_r_forePrims,
  'arms/a_lt/r_hand': p_arms_a_lt_r_handPrims,
  'legs/l_bp2/pelvis': p_legs_l_bp2_pelvisPrims,
  'legs/l_bp2/r_thigh': p_legs_l_bp2_r_thighPrims,
  'legs/l_bp2/r_shin': p_legs_l_bp2_r_shinPrims,
  'legs/l_bp2/r_foot': p_legs_l_bp2_r_footPrims,
  // HAWK 重裝機型
  'core/c_hv': p_core_c_hvPrims,
  'head/h_hv': withEyes('h_hv', p_head_h_hvPrims),
  'arms/a_hv/r_upper': p_arms_a_hv_r_upperPrims,
  'arms/a_hv/r_fore': p_arms_a_hv_r_forePrims,
  'arms/a_hv/r_hand': p_arms_a_hv_r_handPrims,
  'legs/l_hv/pelvis': p_legs_l_hv_pelvisPrims,
  'legs/l_hv/r_thigh': p_legs_l_hv_r_thighPrims,
  'legs/l_hv/r_shin': p_legs_l_hv_r_shinPrims,
  'legs/l_hv/r_foot': p_legs_l_hv_r_footPrims,
  // 逆足機型
  'core/c_nat': p_core_c_natPrims,
  'head/h_scan': withEyes('h_scan', p_head_h_scanPrims),
  'arms/a_ml/r_upper': p_arms_a_ml_r_upperPrims,
  'arms/a_ml/r_fore': p_arms_a_ml_r_forePrims,
  'arms/a_ml/r_hand': p_arms_a_ml_r_handPrims,
  'legs/l_rj/pelvis': p_legs_l_rj_pelvisPrims,
  'legs/l_rj/r_thigh': p_legs_l_rj_r_thighPrims,
  'legs/l_rj/r_shin': p_legs_l_rj_r_shinPrims,
  'legs/l_rj/r_meta': p_legs_l_rj_r_metaPrims,
  'legs/l_rj/r_foot': p_legs_l_rj_r_footPrims,
  // 四足腳、核心 BD-AEGIS、背包推進器、戰車腳
  'legs/l_qd/body': p_legs_l_qd_bodyPrims,
  'legs/l_qd/fl_thigh': p_legs_l_qd_fl_thighPrims,
  'legs/l_qd/fl_shin': p_legs_l_qd_fl_shinPrims,
  'legs/l_qd/fl_foot': p_legs_l_qd_fl_footPrims,
  'legs/l_qd/bl_thigh': p_legs_l_qd_bl_thighPrims,
  'legs/l_qd/bl_shin': p_legs_l_qd_bl_shinPrims,
  'legs/l_qd/bl_foot': p_legs_l_qd_bl_footPrims,
  'core/c_aeg': p_core_c_aegPrims,
  'booster/b_std': p_booster_b_stdPrims,
  'booster/b_hi': p_booster_b_hiPrims,
  'booster/b_eff': p_booster_b_effPrims,
  'legs/l_tk/body': p_legs_l_tk_bodyPrims,
  // 複眼頭：不是照 GLB 重建的，是 GRANITE 頭的清單＋手寫的蜘蛛眼（head_h_spd.js），沒有 GLB
  'head/h_spd': p_head_h_spdPrims,
};
export const PROC_COLS = {
  'head/h_spd': p_head_h_spdCols,
  // 各頭部的眼睛（head_eyes.js）：螢光紅的自發光
  'head/h_std': EYE_COLS,
  'head/h_lt': EYE_COLS,
  'head/h_hv': EYE_COLS,
  'head/h_scan': EYE_COLS,
  'booster/b_std': p_booster_b_stdCols,
  'booster/b_hi': p_booster_b_hiCols,
  'booster/b_eff': p_booster_b_effCols,
};
export const PROC_PARTS = {
  'legs/l_tk/body': p_legs_l_tk_bodyParts,
};
// 左右鏡像（2026-11-17 使用者定案）：鏡像出來的槽位沒有自己的清單檔，載入時由來源的清單鏡射。[鏡像出來的槽位, 來源的槽位]。手臂與腳以右側為準、四足腳以左側為準（和內建 GLB 原本的做法一樣）
// 腳掌的輪子（foot_wheels.js）：原本的輪子從清單拿掉，換成另外建的、會轉的輪子（PROC_WHEELS：槽位 → 輪子的位置與大小）
export const PROC_WHEELS = {};
for (const k in FOOT_WHEELS) {
  PROC_PRIMS[k] = [...stripWheels(PROC_PRIMS[k], FOOT_WHEELS[k]), ...(FOOT_EXTRA[k] ? FOOT_EXTRA[k]() : [])];
  PROC_WHEELS[k] = FOOT_WHEELS[k];
}
const MIRRORS = [];
for (const a of ['a_std', 'a_lt', 'a_hv', 'a_ml'])
  for (const k of ['upper', 'fore', 'hand']) MIRRORS.push([`arms/${a}/l_${k}`, `arms/${a}/r_${k}`]);
for (const l of ['l_bp', 'l_bp2', 'l_hv', 'l_rj'])
  for (const k of ['thigh', 'shin', 'meta', 'foot']) MIRRORS.push([`legs/${l}/l_${k}`, `legs/${l}/r_${k}`]);
for (const [d, s2] of [
  ['fr', 'fl'],
  ['br', 'bl'],
])
  for (const k of ['thigh', 'shin', 'foot']) MIRRORS.push([`legs/l_qd/${d}_${k}`, `legs/l_qd/${s2}_${k}`]);
for (const [d, s2] of MIRRORS)
  if (PROC_PRIMS[s2]) {
    PROC_PRIMS[d] = mirrorPrims(PROC_PRIMS[s2]);
    if (PROC_WHEELS[s2]) PROC_WHEELS[d] = mirrorWheels(PROC_WHEELS[s2]);
  }
// 核心、襠部與背包推進器左右對稱（使用者定案）：和手臂、腳一樣以機體的右側（−x）為準，另一側是它的鏡像（proc-prims.js 的 symmetrizePrims）。
// 頭的對稱在 head_eyes.js（每顆頭各自指定基準的那一側）。只有單邊的造型照原樣保留（GRANITE 核心右後方的天線）
const SYM_KEEP = {
  'core/c_std': (t) => t.every((v) => v[0] < -0.3 && v[0] > -0.56 && v[1] > 3.2), // 天線（底座、桿、頂端與上面的色片）
};
// GRANITE 襠部的 GLB 裡有一小塊飄在頭頂高度（y 約 9.4 m）的碎片（拆件時分錯的：核心天線的一段），重建的清單也帶著它：拿掉
PROC_PRIMS['legs/l_bp/pelvis'] = PROC_PRIMS['legs/l_bp/pelvis'].filter((p) => primBox(p).mn[1] < 8);
for (const k of [
  ...['c_std', 'c_lt', 'c_hv', 'c_nat', 'c_aeg'].map((c) => 'core/' + c),
  ...['l_bp', 'l_bp2', 'l_hv', 'l_rj'].map((l) => `legs/${l}/pelvis`),
  ...['b_std', 'b_hi', 'b_eff'].map((b) => 'booster/' + b), // 背包推進器也是（固定色的色槽照舊）
])
  PROC_PRIMS[k] = symmetrizePrims(PROC_PRIMS[k], -1, SYM_KEEP[k]);
// 武器（手持、肩上）：顏色在貼圖上（固定色）；右側照 GLB 重建，左側＝右側的鏡像（2026-11-17 使用者定案）
const WEAPONS = {
  'weapon/w_blade': [p_weapon_w_blade_rPrims, p_weapon_w_blade_rCols],
  'weapon/w_bz': [p_weapon_w_bz_rPrims, p_weapon_w_bz_rCols],
  'weapon/w_claw': [p_weapon_w_claw_rPrims, p_weapon_w_claw_rCols],
  'weapon/w_emp': [p_weapon_w_emp_rPrims, p_weapon_w_emp_rCols],
  'weapon/w_gl': [p_weapon_w_gl_rPrims, p_weapon_w_gl_rCols],
  'weapon/w_hg': [p_weapon_w_hg_rPrims, p_weapon_w_hg_rCols],
  'weapon/w_lc': [p_weapon_w_lc_rPrims, p_weapon_w_lc_rCols],
  'weapon/w_lr': [p_weapon_w_lr_rPrims, p_weapon_w_lr_rCols],
  'weapon/w_lsg': [p_weapon_w_lsg_rPrims, p_weapon_w_lsg_rCols],
  'weapon/w_mg': [
    p_weapon_w_mg_rPrims,
    p_weapon_w_mg_rCols,
    { prims: p_weapon_w_mg_rSpinPrims, cols: p_weapon_w_mg_rSpinCols, at: p_weapon_w_mg_rSpinAt },
  ],
  'weapon/w_pile': [p_weapon_w_pile_rPrims, p_weapon_w_pile_rCols],
  'weapon/w_rifle': [p_weapon_w_rifle_rPrims, p_weapon_w_rifle_rCols],
  'weapon/w_saber': [p_weapon_w_saber_rPrims, p_weapon_w_saber_rCols],
  'weapon/w_sg': [p_weapon_w_sg_rPrims, p_weapon_w_sg_rCols],
  'back/bw_emp_l': [p_back_bw_emp_l_rPrims, p_back_bw_emp_l_rCols],
  'back/bw_emp_s': [p_back_bw_emp_s_rPrims, p_back_bw_emp_s_rCols],
  'back/bw_gat': [
    p_back_bw_gat_rPrims,
    p_back_bw_gat_rCols,
    { prims: p_back_bw_gat_rSpinPrims, cols: p_back_bw_gat_rSpinCols, at: p_back_bw_gat_rSpinAt },
  ],
  'back/bw_gr': [p_back_bw_gr_rPrims, p_back_bw_gr_rCols],
  'back/bw_lc': [p_back_bw_lc_rPrims, p_back_bw_lc_rCols],
  'back/bw_ms': [p_back_bw_ms_rPrims, p_back_bw_ms_rCols],
  'back/bw_ms8': [p_back_bw_ms8_rPrims, p_back_bw_ms8_rCols],
  'back/bw_pm': [p_back_bw_pm_rPrims, p_back_bw_pm_rCols],
  'back/bw_sh': [p_back_bw_sh_rPrims, p_back_bw_sh_rCols],
};
export const PROC_SPIN = {};
for (const k in WEAPONS) {
  const [pr, cols, spin] = WEAPONS[k];
  PROC_PRIMS[k + '/r'] = pr;
  PROC_PRIMS[k + '/l'] = mirrorPrims(pr);
  PROC_COLS[k + '/r'] = PROC_COLS[k + '/l'] = cols;
  if (spin) {
    PROC_SPIN[k + '/r'] = spin;
    PROC_SPIN[k + '/l'] = {
      prims: mirrorPrims(spin.prims),
      cols: spin.cols,
      at: [-spin.at[0], spin.at[1], spin.at[2]],
    };
  }
}

// 整台的外殼（PROC_SHELLS）：整台、單一網格的 GLB 切成區塊再重建的機型（scripts/glb-split-mech.mjs，
// docs/glb-to-proc.md 第 10 節）。不是零件：機甲以現有的零件當骨架（數值、區塊結構、動作），buildMech 的 opts.shell
// 把每個區塊的外觀換成這裡的清單、連接點用這台自己的（render/mech-model.js）。鍵＝外殼，prims＝區塊（頭 head／核心 core／
// 襠部 pelvis＋<左右>_<上臂 upper／前臂 fore／手 hand／大腿 thigh／小腿 shin／腳掌 foot>；左側＝右側的鏡像）→ 清單，
// joints＝各區塊的連接點。目前只給敵人用（data/enemies.js 的 shell）。逆關節的腳多一節 <左右>_meta（蹠骨）
// extra：其他的設定——headGun＝外殼自帶的頭頂武器佔的武器槽（槍口在 joints.head.gun_*）；
// armGun＝手臂本身是砲（手上不顯示武器的模型，槍口在 joints.<左右>_fore.gun_*），值＝敵人專用武器的 id（模型庫的展示用）
// right 的鍵：一般是區塊（→ r_<區塊>／l_<區塊>）；四足的腳寫 fr_／br_ 開頭的完整鍵（→ 左側 fl_／bl_）。空陣列＝空的區塊（只是骨架的一節）
const shell = (central, right, joints, extra = {}) => {
  const prims = { ...central };
  for (const k in right) {
    const q = /^(f|b|m)r_/.test(k); // 四足的右前／右後、六足的右中
    prims[q ? k : 'r_' + k] = right[k];
    prims[q ? k.replace(/^(f|b|m)r_/, '$1l_') : 'l_' + k] = mirrorPrims(right[k]);
  }
  return { prims, joints, ...extra };
};
export const PROC_SHELLS = {
  // 重裝機型第二台（tools/mech-src/heavy2）：敵人「MAULER」
  heavy2: shell(
    { pelvis: p_tmp_heavy2_pelvisPrims, core: p_tmp_heavy2_corePrims, head: p_tmp_heavy2_headPrims },
    {
      upper: p_tmp_heavy2_r_upperPrims,
      fore: p_tmp_heavy2_r_forePrims,
      hand: p_tmp_heavy2_r_handPrims,
      thigh: p_tmp_heavy2_r_thighPrims,
      shin: p_tmp_heavy2_r_shinPrims,
      foot: p_tmp_heavy2_r_footPrims,
    },
    TMP_HEAVY2_JOINTS,
  ),
  // 迷彩機型（tools/mech-src/trooper）：敵人「HOPLITE」
  trooper: shell(
    { pelvis: p_tmp_trooper_pelvisPrims, core: p_tmp_trooper_corePrims, head: p_tmp_trooper_headPrims },
    {
      upper: p_tmp_trooper_r_upperPrims,
      fore: p_tmp_trooper_r_forePrims,
      hand: p_tmp_trooper_r_handPrims,
      thigh: p_tmp_trooper_r_thighPrims,
      shin: p_tmp_trooper_r_shinPrims,
      foot: p_tmp_trooper_r_footPrims,
    },
    TMP_TROOPER_JOINTS,
  ),
  // 逆足的步行機（tools/mech-src/gunwalker）：逆關節的腳（多一節蹠骨 meta）、頭＝頭頂的機槍（左右不對稱，照原樣）。
  // 所有種類的步行機（MT）的外觀（data/enemies.js 的 walker）
  gunwalker: shell(
    { pelvis: p_tmp_gunwalker_pelvisPrims, core: p_tmp_gunwalker_corePrims, head: p_tmp_gunwalker_headPrims },
    {
      upper: p_tmp_gunwalker_r_upperPrims,
      fore: p_tmp_gunwalker_r_forePrims,
      hand: p_tmp_gunwalker_r_handPrims,
      thigh: p_tmp_gunwalker_r_thighPrims,
      shin: p_tmp_gunwalker_r_shinPrims,
      meta: p_tmp_gunwalker_r_metaPrims,
      foot: p_tmp_gunwalker_r_footPrims,
    },
    TMP_GUNWALKER_JOINTS,
    { headGun: 'lback' },
  ),
  // 四足的砲擊機（tools/mech-src/quadcannon）：四足、頭＝頭頂的大砲、手臂整支是雙管砲的莢艙（前臂；上臂與手是空的）。
  // 敵人「步行砲台」的外觀（data/enemies.js 的 strider）
  quadcannon: shell(
    { body: p_tmp_quadcannon_bodyPrims, core: p_tmp_quadcannon_corePrims, head: p_tmp_quadcannon_headPrims },
    {
      upper: [],
      fore: p_tmp_quadcannon_r_forePrims,
      hand: [],
      fr_thigh: p_tmp_quadcannon_fr_thighPrims,
      fr_qshin: p_tmp_quadcannon_fr_qshinPrims,
      fr_qfoot: p_tmp_quadcannon_fr_qfootPrims,
      br_thigh: p_tmp_quadcannon_br_thighPrims,
      br_qshin: p_tmp_quadcannon_br_qshinPrims,
      br_qfoot: p_tmp_quadcannon_br_qfootPrims,
    },
    TMP_QUADCANNON_JOINTS,
    { headGun: 'lback', armGun: 'nw_acan' },
  ),
  // 四足的砲車（tools/mech-src/quadcart）：四足、沒有手臂（上臂、前臂、手都是空的：noArms）、頭＝機身前下方的主砲。
  // 主砲可以換：buildMech 的 opts.shellHead＝heads 的鍵（各地圖專屬的武器，接成敵人時加在這裡），'none'＝拆下來。
  // 各地圖專屬的砲車的外觀（data/foes.js 的 patrol／skater、foes-b2.js 的 watercannon）
  quadcart: shell(
    { body: p_tmp_quadcart_bodyPrims, core: p_tmp_quadcart_corePrims, head: p_tmp_quadcart_headPrims },
    {
      upper: [],
      fore: [],
      hand: [],
      fr_thigh: p_tmp_quadcart_fr_thighPrims,
      fr_qshin: p_tmp_quadcart_fr_qshinPrims,
      fr_qfoot: p_tmp_quadcart_fr_qfootPrims,
      br_thigh: p_tmp_quadcart_br_thighPrims,
      br_qshin: p_tmp_quadcart_br_qshinPrims,
      br_qfoot: p_tmp_quadcart_br_qfootPrims,
    },
    TMP_QUADCART_JOINTS,
    {
      headGun: 'lback',
      noArms: true,
      // 可以換的頭（各地圖專屬的武器）：{ slot＝現成武器的程式模型, scale }
      heads: {
        mg: { slot: 'weapon/w_mg/r', scale: 1.3 }, // 冰面滑行砲車：轉管機砲
        water: { slot: 'weapon/w_bz/r', scale: 1.4 }, // 高壓水砲車：粗的水砲管
        harpoon: { slot: 'weapon/w_pile/r', scale: 1.5 }, // 魚叉拖車：打樁機＝魚叉發射器
        smoke: { slot: 'back/bw_ms/r', scale: 1.25 }, // 煙幕投射車：多管的發射筒
        fuel: { slot: 'weapon/w_sg/r', scale: 1.5 }, // 燃料洩漏車：粗口徑的噴嘴
        bomb: { slot: 'back/bw_ms8/r', scale: 1.2 }, // 炸藥礦車：一綑紅色彈頭的炸藥
      },
    },
  ),
  // 六足的砲車（tools/mech-src/hexcart）：六足（mid＝中間多一對腳，buildMech 另外建；步態照蠍型機獸）、沒有手臂、
  // 核心＝砲塔、頭＝砲塔前面伸出來的主砲（可以換：heads，同四足的砲車）。
  // 大台的輪式敵人的外觀（data/foe-cart.js 的 hex：裝甲車、壩頂巡邏砲車、高壓水砲車、魚叉拖車）
  hexcart: shell(
    { body: p_tmp_hexcart_bodyPrims, core: p_tmp_hexcart_corePrims, head: p_tmp_hexcart_headPrims },
    {
      upper: [],
      fore: [],
      hand: [],
      fr_thigh: p_tmp_hexcart_fr_thighPrims,
      fr_qshin: p_tmp_hexcart_fr_qshinPrims,
      fr_qfoot: p_tmp_hexcart_fr_qfootPrims,
      mr_thigh: p_tmp_hexcart_mr_thighPrims,
      mr_qshin: p_tmp_hexcart_mr_qshinPrims,
      mr_qfoot: p_tmp_hexcart_mr_qfootPrims,
      br_thigh: p_tmp_hexcart_br_thighPrims,
      br_qshin: p_tmp_hexcart_br_qshinPrims,
      br_qfoot: p_tmp_hexcart_br_qfootPrims,
    },
    TMP_HEXCART_JOINTS,
    {
      headGun: 'lback',
      noArms: true,
      mid: true,
      // 可以換的主砲（接在砲塔前面、砲管的根部）
      heads: {
        water: { slot: 'weapon/w_bz/r', scale: 1.5 }, // 高壓水砲車：粗的水砲管
        harpoon: { slot: 'weapon/w_pile/r', scale: 1.6 }, // 魚叉拖車：打樁機＝魚叉發射器
      },
    },
  ),
  // 四足的小型機（tools/mech-src/quaddrone）：四足、核心＝圓頂的機身（連同後方的小設備）、頭是空的；
  // 兩側的莢艙＝前臂（上臂、手是空的），可以換（sideMount）：拿著武器的那一側不建莢艙、武器掛在那個位置朝正前方，
  // buildMech 的 opts.shellSide＝{ r, l }：'none'＝拆下來、sides 的鍵＝換成設備（{ slot＝現成的程式模型, scale }）。
  // 暫時：只在模型庫的暫時分類，等使用者檢查（之後要取代各地圖專屬的無人機敵人）
  quaddrone: shell(
    { body: p_tmp_quaddrone_bodyPrims, core: p_tmp_quaddrone_corePrims, head: [] },
    {
      upper: [],
      fore: p_tmp_quaddrone_r_forePrims,
      hand: [],
      fr_thigh: p_tmp_quaddrone_fr_thighPrims,
      fr_qshin: p_tmp_quaddrone_fr_qshinPrims,
      fr_qfoot: p_tmp_quaddrone_fr_qfootPrims,
      br_thigh: p_tmp_quaddrone_br_thighPrims,
      br_qshin: p_tmp_quaddrone_br_qshinPrims,
      br_qfoot: p_tmp_quaddrone_br_qfootPrims,
    },
    TMP_QUADDRONE_JOINTS,
    {
      sideMount: true,
      sides: {
        emp: { slot: 'back/bw_emp_s/r', scale: 0.9 }, // 小型電磁脈衝的發射器（模型庫的例子）
        // 各種無人機的設備（data/foe-drone.js 的 sides）
        msl: { slot: 'back/bw_ms8/r', scale: 0.7 }, // 導彈無人機：紅色的彈頭
        mine: { slot: 'back/bw_ms/r', scale: 0.7 }, // 布雷無人機：布雷器
        repair: { slot: 'back/bw_emp_s/r', scale: 0.9 }, // 修理無人機：修理光束的發射器；觀測無人機的感測器
        jam: { slot: 'back/bw_emp_l/r', scale: 0.7 }, // 沙暴干擾機：干擾器
        shock: { slot: 'weapon/w_emp/r', scale: 1 }, // 電鰻無人機：放電器
        net: { slot: 'weapon/w_gl/r', scale: 1 }, // 拋網無人機：拋網筒
        blade: { slot: 'weapon/w_blade/r', scale: 1 }, // 迴旋刃無人機：刃
        ram: { slot: 'weapon/w_pile/r', scale: 0.9 }, // 衝撞無人機：衝撞用的樁
        eye: { slot: 'weapon/w_lr/r', scale: 0.85 }, // 艦橋觀測無人機：標定器
      },
    },
  ),
  // 四足小型機的輕量版（tools/mech-src/quaddrone/cfg_lite.mjs：同一個來源，約三分之一的面）：一次出現很多隻的小型敵人用
  // （實驗體、寄生纏附體、漂流水雷浮標、爬行雷群；data/foe-mix.js）
  qdlite: shell(
    { body: p_tmp_qdlite_bodyPrims, core: p_tmp_qdlite_corePrims, head: [] },
    {
      upper: [],
      fore: p_tmp_qdlite_r_forePrims,
      hand: [],
      fr_thigh: p_tmp_qdlite_fr_thighPrims,
      fr_qshin: p_tmp_qdlite_fr_qshinPrims,
      fr_qfoot: p_tmp_qdlite_fr_qfootPrims,
      br_thigh: p_tmp_qdlite_br_thighPrims,
      br_qshin: p_tmp_qdlite_br_qshinPrims,
      br_qfoot: p_tmp_qdlite_br_qfootPrims,
    },
    TMP_QDLITE_JOINTS,
    { sideMount: true },
  ),
  // 三足的機體（tools/mech-src/trike）：前面兩隻腳（四足骨架的前腳；後腳是空的）＋後面中央一隻帶雙輪的腳
  // （tri：buildMech 另外建，鍵 bc_；wheelR＝輪子的半徑，滾動時轉腳掌；輪子是手寫的旋轉體 trike_wheel.js）、
  // 根＝機身（腳接在它上面；前下方的兩隻小手也在機身上）、核心是空的、頭＝方盒形的頭。
  // 配件：身體左右＝手臂的位置（sideMount：手上的武器掛在頭的兩側、朝正前方；opts.shellSide 換成設備）、
  // 上方＝肩上武器的位置（後面艙體的頂上）。各地圖專屬的步行機與作業機的外觀（data/foe-trike.js）
  trike: shell(
    {
      body: p_tmp_trike_bodyPrims,
      core: [],
      head: p_tmp_trike_headPrims,
      bc_thigh: p_tmp_trike_c_thighPrims,
      bc_qshin: p_tmp_trike_c_shinPrims,
      bc_qfoot: p_trike_wheelPrims,
    },
    {
      upper: [],
      fore: [],
      hand: [],
      fr_thigh: p_tmp_trike_fr_thighPrims,
      fr_qshin: p_tmp_trike_fr_qshinPrims,
      fr_qfoot: p_tmp_trike_fr_qfootPrims,
      br_thigh: [],
      br_qshin: [],
      br_qfoot: [],
    },
    TMP_TRIKE_JOINTS,
    {
      tri: { wheelR: 0.955 },
      sideMount: true,
      // 身體左右換成的設備（data/foe-trike.js 的 sides；{ slot＝現成的程式模型, scale }）
      sides: {
        weld: { slot: 'weapon/w_emp/r', scale: 1.2 }, // 電焊步行機：電焊的焊槍
        rivet: { slot: 'weapon/w_pile/r', scale: 1.1 }, // 鉚釘槍步行機：鉚釘槍
        spray: { slot: 'weapon/w_bz/r', scale: 1.1 }, // 汙染噴射步行機：噴射筒
        fork: { slot: 'back/bw_sh/r', scale: 1.1 }, // 叉架步行機：叉架
        flame: { slot: 'weapon/w_lsg/r', scale: 1.2 }, // 耐熱重裝步行機：火焰噴射器
        claw: { slot: 'weapon/w_claw/r', scale: 1.2 }, // 拾荒步行機：破碎爪
      },
    },
  ),
};
// 互相組合（buildMech 的 opts.shell＝{ legs, core, head, arms }，mech-model.js 的 shellParts／shellMixScale）用的尺寸：
// size＝這台實際的倍率（每台都是照 10 m 建模、整台再縮放）、deckR＝下半身頂面的半徑、seatR＝上半身底面的半徑（各自的建模尺寸）、
// deck＝別台的上半身接上來的位置（腳基座的座標，glTF；沒有＝腰）、carrier＝骨架借的零件（腳的型式看它）。
// 能當上半身的＝有機身（core）的；三足機的機身和腳是一體的，只能當下半身或提供頭
const HUMAN = { head: 'h_hv', core: 'c_hv', arms: 'a_hv', legs: 'l_hv' },
  QUAD = { head: 'h_scan', core: 'c_std', arms: 'a_std', legs: 'l_qd' };
const SHELL_MIX = {
  heavy2: { size: 1, deckR: 1.7, seatR: 1.7, carrier: HUMAN, name: '重裝機甲' },
  trooper: { size: 1, deckR: 1.4, seatR: 1.5, carrier: HUMAN, name: '迷彩機甲' },
  gunwalker: {
    size: 0.59,
    deckR: 1.1,
    seatR: 1.3,
    carrier: { head: 'h_scan', core: 'c_nat', arms: 'a_ml', legs: 'l_rj' },
    name: '逆足步行機',
  },
  quadcannon: { size: 0.8, deckR: 1.8, seatR: 1.6, carrier: QUAD, name: '四足砲擊機' },
  quadcart: { size: 0.6, deckR: 1.4, seatR: 1.8, carrier: QUAD, name: '四足砲車' },
  hexcart: { size: 0.6, deckR: 2.4, seatR: 2.4, carrier: QUAD, name: '六足砲車' },
  quaddrone: { size: 0.4, deckR: 1.1, seatR: 0.9, carrier: QUAD, name: '四足小型機' },
  qdlite: { size: 0.4, deckR: 1.1, seatR: 0.9, carrier: QUAD, name: '四足小型機（輕量版）' },
  trike: { size: 0.5, deckR: 1.0, seatR: 1.0, deck: [0, 7.6, 0.6], carrier: QUAD, name: '三足機' },
};
for (const k in SHELL_MIX) Object.assign(PROC_SHELLS[k], SHELL_MIX[k]);
// 可以換上去的設備（頭、兩側；buildMech 的 opts.shellHead／shellSide 的鍵）：各外殼自己的 heads／sides 之外共用的一份——
// 組合機體的頭與兩側來自哪一台都能用。{ slot＝現成武器的程式模型（槍管朝 −Z）, scale }
export const PROC_ALTS = {
  ...Object.assign({}, ...Object.values(PROC_SHELLS).map((S) => ({ ...S.heads, ...S.sides }))),
  drill: { slot: 'weapon/w_pile/r', scale: 2.4 }, // 鑽頭採礦機：鑽頭
  spray: { slot: 'weapon/w_lsg/r', scale: 1.7 }, // 冷凍噴霧機：噴霧器
  torp: { slot: 'back/bw_ms/r', scale: 1.3 }, // 潛航砲艇：魚雷管
  nozzle: { slot: 'weapon/w_bz/r', scale: 2.2 }, // 推進器試車台、熱風鼓風機：大噴口
  rack: { slot: 'back/bw_ms8/r', scale: 1.7 }, // 誘導飛彈架：重導彈架
  laser: { slot: 'weapon/w_lc/r', scale: 1.6 }, // 聚光鏡陣列：雷射砲
  shield: { slot: 'back/bw_sh/r', scale: 1.2 }, // 反射鏡衛星、聚光鏡陣列：鏡面
  intake: { slot: 'back/bw_emp_l/r', scale: 1.1 }, // 渦輪吸入機、重力錨、旋風產生機：吸入口／脈衝器
};
