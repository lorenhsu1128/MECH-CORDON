# Boss 的新招式與機動

2026-12-03 使用者：「幫所有的 Boss 新增不同的動作，搭配新增的攻擊方式，然後讓所有的 Boss 都靈活一點」。
接在 `docs/boss-pressure-design.md`（目標選擇、閃避收緊、傷害校正、機獸出手的力道與攻勢節奏）之後。

## 1. 定案

- **36 隻都有**：28 隻 Boss＋8 隻機獸，每隻兩招新招式，各自有不同的動作和攻擊。
- **一招＝整台的動作＋位移＋攻擊**，分三段：蓄力（整台往後拉、地面預警、「!」）→ 出手（位移、攻擊）→ 收招。
  出手的姿勢在 0.14 秒內到位（ease-in），收招慢慢回（smoothstep），和機獸出手的力道改版同一個方向（快、硬、有預備）。
- **什麼時候放**：攻勢節奏的壓迫期間（`mech-boss-rhythm.js`），間隔依型態 3.4～5／2.8～4／2.2～3.2 秒；
  Boss 原本的 AI 正在出招、大招蓄力中、失衡、閃避中、藏起來（地下、隧道、迷彩、分離）時不插招。
  機獸的新招式也算進壓迫的招數。
- **機動**：每隻的移動速度與轉向倍率（人形 ×1.18、大型 ×1.25、飛行 ×1.2、機獸 ×1.12；轉向 ×1.3～1.8），
  會走的在壓迫與換位時側閃（QB），換位時推進繞到側面；靜止的砲台只有轉向變快。
- **傷害**：招式的傷害 ×Boss 的火力，但拿掉 `data/boss-pressure.js` 的每隻校正（校正是補原本招式太弱或太強的，
  新招式每隻一致）。招式名稱以頭上的小字顯示。
- 只在有刁鑽度的 Boss（`tierOn`；靶場、`tierTestOff` 的舊測試沒有）、不在空域；`g.bmvOff`（自動化測試：`testBeast` 測每一招近戰與武器時）整個關掉。

## 2. 程式

- 資料 `src/data/boss-moves.js`：`BMOVES[boss3Key]`（招式）、`BAGILE`（機動）、`POSES`（整台的動作）。
  招式的欄位：`pose`、`w`／`a`／`r`（蓄力／出手／收招的秒數）、`d`（距離條件）、`mot`（位移：none／dash／hop／back／side／circle，
  `v`、`far`、`h` 跳躍高度、`hit` 撞到的傷害、`trail` 沿路的燃燒地面或地雷、`rEnd` 繞圈最後離目標多遠、`through` 穿過去）、
  `at`（[出手後幾秒, 攻擊, 參數]）、`clip`（機獸播的片段）。
  攻擊：slam（範圍砸下，落點 self／land／front／tgt，蓄力開始就畫預警）、shock（地面衝擊波）、ring（能量環）、
  rain／line／fan／volley／mines／erupt／pools／lead／pillars／cage（`mech-boss3.js` 的共用零件）、sweep（依序的光束掃射）。
- 行為 `src/entities/mech-boss-moves.js`：
  - `bmvTick`（`updateAI` 在 `aiSpecialMove` 之前）：挑招、`bmvStart`（終點、預警、`atkCue`、`bmv` 事件）、
    `bmvRun`（進行中：攻擊、位移直接改位置（撞牆停、不進虛空）、撞到 `bmvContact`（直接的攻擊，完美 QB 的時間窗 0.1 秒）、
    沿路 `bmvTrail`、顯示用 `bossTick(dt, ex)`——人形多帶推進與跳躍的動作狀態）。
  - `bmvAgile`（`updateAI` 在 Boss 自己的移動之後）：側閃、換位時繞到側面；`bmvAgileInit` 乘速度與轉向；機獸在
    `mech-beast.js` 乘 `agK('spd')`／`agK('turn')`。
  - 整台的動作：`bmvPoseGo`（房主開始時、客機收到 `bmv` 事件）、`bmvPose(on)`；Game 的 `bmvPoseAll`（`game/bosses.js`）
    在 `renderMainInner` 算繪前套上、算完還原，所以不影響判定、各種模型（人形、程式模型、機獸）都一樣。
    秒數照開始時的 `bossTempo` 換算（壓迫時節奏 ×1.25～1.45，招式本身也是照 Boss 的時間跑）。
  - 招式的傷害：`bmvDm()`；共用零件經過 `bmvWith`（`b3Dm` 乘 `bmvScale`）。
- 協定：`NET_VERSION` 11.59（`bmv` 事件）。
- 冒煙測試 `testBossMoves:1`～`:3`（每組 12 隻）：每一招都放一次——開始、整台的動作（套上再還原）、位移、放完、
  打得到站著的玩家；第一隻另外看壓迫中自己會放招。
- 連拍 `node scripts/boss-moves-shots.js [種類,…]`：每一招 5 格（開始、蓄力、出手、出手中、收招），
  輸出 `test-results/boss-moves/<種類>.jpg`。
- 地面標示頁：`bs_mvHop`、`bs_mvDash`、`bs_mvRing`（`library/ground-moves.js`）。

## 3. 量測（2026-12-03，`node scripts/boss-pressure.js --modes=tank`）

不閃的坦克多久倒（秒；改版前＝`docs/boss-pressure-design.md` 的「改版後」欄，改版後＝`m1`，雜訊約 ±2 成）：
大多數在雜訊範圍內——新招式進行中 Boss 原本的攻擊暫停，所以整體火力沒有多很多；人形 Boss 照舊不動。
明顯變快的三隻把原本的火力拉回（`data/boss-pressure.js`：砲兵陣地 0.45 → 0.33、直升機 0.75 → 0.55、猛禽型 0.7）、
新招式的傷害也減小（`BAGILE` 的 `dk`：0.5／0.6／0.6）；虎型的「後躍冰彈」把牠拉離近身（71 秒、目標 50），換成「冰爪飛撲」。

| Boss         | 目標 | 改版前 | 新招式  | 調整後 |
| ------------ | ---- | ------ | ------- | ------ |
| artillery    | 60   | 53     | 39      | 54     |
| heli         | 55   | 44     | 25      | 44     |
| beast_raptor | 40   | 35     | 25      | 36     |
| beast_tiger  | 50   | 49～57 | 71      | 48     |
| MONOLITH     | 55   | 19     | 26      |        |
| anvil        | 30   | 34     | 22      |        |
| salamander   | 30   | 26     | 22      |        |
| interceptor  | 40   | 38～53 | 56      |        |
| 其他         |      |        | ±2 成內 |        |

## 4. 新增 Boss 時

在 `BMOVES` 與 `BAGILE` 補上（鍵＝`boss3Key()`：`bossKind`，沒有的用名稱開頭），Boss 原本的狀態機有「出招中」的狀態時
在 `mech-boss-moves.js` 的 `OK`／`ACT` 補上判斷，`testBossMoves` 的 `BMV_GROUPS` 加一隻。
