// 進入點：載入所有 Game／MechEntity 擴充後建立遊戲實例
import { Game } from './game/game.js';

import './game/render-setup.js';
import './game/save.js';
import './game/legacy.js';
import './game/input.js';
import './game/settings.js';
import './game/local-lib.js';
import './game/garage.js';
import './game/garage-ui.js';
import './game/hangar.js';
import './game/pilot.js';
import './game/pilot-ui.js';
import './game/mission.js';
import './game/player.js';
import './game/camera.js';
import './game/hud.js';
import './game/lock-mark.js';
import './game/mp-lobby.js';
import './game/mp-host.js';
import './game/mp-client.js';
import './entities/mech-remote.js';
import './entities/mech-special.js';
import './entities/mech-boss.js';
import './entities/mech-boss2.js';
import './entities/mech-boss4.js'; // 主線擴充的新 Boss（第 7、8 章）
import './entities/mech-beast.js'; // 機獸（每章最後的大 Boss）
import './entities/mech-beast-fx.js'; // 機獸的地形貼合、專屬音效與特效
import './entities/mech-boss3.js';
import './entities/mech-body.js'; // Boss 的身體部位破壞（docs/boss-part-break-design.md）
import './entities/mech-boss-tier.js'; // Boss 改版：刁鑽度、失衡遞增、破綻、打斷大招、破甲彈（docs/boss-design.md）
import './entities/mech-boss-aggro.js'; // Boss 的目標選擇：玩家優先、友軍約一成（docs/boss-pressure-design.md）
import './entities/mech-boss-press.js'; // Boss 的壓力：完美 QB 的時間窗、耐打配裝的倍率（docs/boss-pressure-design.md）
import './entities/mech-boss-rhythm.js'; // Boss 的攻勢節奏：壓迫、換位、喘息（docs/boss-pressure-design.md）
import './entities/mech-boss-moves.js'; // Boss 的新招式與機動（docs/boss-moves-design.md）
import './game/map-extras.js';
import './game/destruct.js';
import './game/shockwave.js';
import './game/support.js';
import './game/bosses.js';
import './game/bosses2.js';
import './game/deep.js'; // 垂直主題深層的環境事件
import './game/air-ops.js'; // 空域的作戰設定（任務、難度、僚機、分數）
import './game/bosses4.js'; // 主線擴充的新 Boss（第 7、8 章）
import './game/beasts.js'; // 機獸（每章最後的大 Boss）
import './game/beast-raid.js'; // 獅型亂入（機獸出擊的隨機隱藏任務）
import './game/boss-tier.js'; // Boss 改版：雜兵小隊、破甲充能、擊破評價、HUD
import './game/boss-field.js'; // Boss 改版：場地效果（流沙、冰面、電擊地面、塌陷、熔岩、燃燒帶、地雷區、煙霧、蒸氣、變暗）
import './game/hazards2.js';
import './game/first-person.js';
import './game/chase.js';
import './game/air.js'; // 空域的空戰：鏡頭、輸入、HUD（docs/air-combat-design.md）
import './game/pad-ui.js';
import './game/pvp.js';
import './game/mp-models.js';
import './game/style-lab.js';
import './game/pace-lab.js'; // 遊戲節奏調整室
import './game/lab-demo.js';
import './game/map-view.js';
import './game/map-view-foes.js';
import './game/map-view-boss.js';
import './game/map-view-perf.js';
import './game/fullscreen.js';
import './game/campaign.js';
import './game/comms.js';
import './game/nav.js';
import './game/hub.js';
import './game/hub-holo.js';
import './game/story.js';
import './game/cine.js';
import './game/cine-2d.js';
import './game/cine-type.js';
import './game/cine-lib.js';
import './game/cine-prep.js';
import './game/voice-lab.js';
import './game/bgm-lab.js';
import './game/bgm-gen-ui.js';
import './game/energy.js';
import './game/cine-people.js';
import './game/cine-scene.js';
import './game/people-lab.js';
import './game/cine-c1.js';
import './game/tactics.js';
import './game/guide.js';
import './game/range.js';
import './game/campaign-mp.js';
import './game/seg-ops.js';
import './game/affix.js';
import './game/seg-colossus.js';
import './game/seg-air.js';
import './game/loot.js';
import './game/tune-ui.js';
import './game/gear.js';
import './game/gear-ui.js';
import './game/gear-loot.js';
import './game/gear-forge.js';
import './entities/mech-colossus.js';
import './entities/mech-legend.js';
import './entities/mech-gear.js';
import './entities/mech-gear-fx.js';
import './entities/mech-gear-gold.js';
import './entities/mech-wing.js';
import './entities/mech-foe-e1.js'; // 第 7 章的專屬敵人
import './entities/mech-foe-e2.js'; // 第 8 章的專屬敵人
import './game/wing.js';
import './game/nemesis.js';
import './game/board.js';
import './game/lava.js';
import './entities/mech-affix.js';
import './entities/mech-objective.js';
import './entities/mech-foe.js';
import './entities/mech-status.js';
import './entities/mech-ranged.js'; // 遠程射擊：邊閃邊打的加成（docs/ranged-design.md）
import './entities/mech-weak.js'; // 遠程射擊：弱點、打斷預警、QB 甩掉導彈
import './entities/mech-dodge.js'; // 敵人與 Boss 的閃避（docs/enemy-dodge-design.md）
import './entities/mech-charge.js'; // 遠程射擊：蓄力射擊（強力彈、連發、充能）
import './entities/mech-react.js'; // 遠程射擊：屬性反應
import './entities/mech-feel.js'; // 遠程射擊：手感（受擊反應、命中標記、主動裝填）
import './entities/mech-hit-react.js'; // 受擊反應改版：依武器的受擊動作
import './entities/mech-damage.js'; // 分階段受損的姿勢（docs/crew-civilians-design.md）
import './entities/mech-style.js'; // 遠程射擊：風格評價（射擊與近戰共用）
import './entities/mech-trails.js'; // 動作的特效：刀光、地面的推進氣流帶、腳印（機甲動作第四期）
import './entities/mech-air.js'; // 空域的飛行（docs/air-combat-design.md）
import './entities/mech-flair.js'; // 人形機甲的情境動作：機型的個性、落地的變化…（docs/mech-flair-design.md）
import './entities/mech-kick.js';
import './entities/mech-terrain.js';
import './entities/mech-grab.js';
import './entities/mech-clash.js';
import './entities/mech-flair-ai.js'; // 踢擊、受身、撞牆（docs/mech-flair-design.md 第 2a 期）
import './entities/mech-fly-reach.js'; // 飛行的敵人：玩家一直打不到就降低、靠近
import './entities/mech-vfx.js'; // 機甲特效：腳的噴口、地面互動、槍管發熱、狀態、殘影（docs/vfx-design.md 第 6 期）
import './entities/mech-foe-d2.js';
import './entities/mech-foe-b1.js';
import './entities/mech-foe-b2.js'; // 擴充：第 2 章的新敵人（B2）
import './entities/mech-foe-c1.js';
import './entities/mech-foe-c2.js'; // 地圖專屬敵人擴充（C2 組）
import './game/sim.js';
import './game/tutorial.js';
import './game/tutorial-ranged.js';
import './game/waves.js';
import './game/ai-director.js';
import './game/goals.js';
import './entities/mech-sense.js';
import './entities/mech-moves.js';
import './entities/mech-moves2.js'; // 外殼機體的新招式（docs/shell-moves-design.md）
import './entities/mech-act.js'; // 機身姿勢（外殼機體的招式姿勢；docs/shell-moves-design.md）
import './game/outposts.js';
import './game/crowd.js'; // 地圖上的小人：踩死、血跡、人員擊殺數（docs/crew-civilians-design.md）
import './game/map-veh.js'; // 地圖上會動的載具（docs/map-vehicles-design.md）
import './game/feedback.js';
import './game/juice.js';
import './game/hud-body.js';
import './game/hud-motion.js';
import './game/cockpit.js';
import './game/look.js';
import './game/chase-hud.js';
import './game/ranged.js'; // 遠程射擊：邊閃邊打的回饋與 HUD
import './game/weak.js'; // 遠程射擊：弱點的 HUD 與追尾視角的改瞄
import './game/feel.js'; // 遠程射擊：命中標記與主動裝填的畫面
import './game/flair.js'; // 人形機甲的收尾姿勢的時機（docs/mech-flair-design.md）
import './game/style-meter.js'; // 遠程射擊：風格評價的 HUD
import './game/status-hud.js';
import './game/textfx.js';
import './game/level-play.js';
import './game/level-net.js';
import './game/levels.js';
import './game/editor.js';
import './game/editor-ui.js';
import './game/editor-trig.js';
import './game/editor-pick.js';
import './game/fx-ambient.js';
import './game/water.js';
import './game/voice.js';
import './game/portrait-ui.js';
import './game/bgm.js';
import './game/gaze.js';
import './game/gaze-tune.js';
import './game/encounters.js';
import './game/devices.js';
import './game/devices-traps.js';
import './game/devices-guns.js';
import './game/top-aim.js';
import './game/top-d4.js';
import './game/free-ops.js';
import './game/tips.js'; // 載入畫面與轉場畫面的提示
import './game/view-tr.js'; // 視角切換的運鏡
import './game/torus.js'; // 無邊界地圖：遊戲端的東西搬到參考點附近
import './game/perf-rec.js'; // 遊戲內的效能紀錄（給平板等實機量卡頓）
import './game/taunts.js'; // 敵人的垃圾話與 Boss 駕駛員的對白（docs/boss-pilot-design.md）

new Game();
