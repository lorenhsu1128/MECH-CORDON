---
name: motion-workshop
description: 用動作工坊（MotionBricks，WSL）幫使用者做角色的連續動作：依描述寫關鍵姿勢（或從照片／影片取）→ 生成 → 看品質指標與總表自己檢查、修 → 輸出（MECH CORDON 的遊戲片段，或別的遊戲的 GLB／BVH／JSON）。使用者說「做一段 XX 的動作」「用動作工坊」「幫我生成走路循環／轉場／爬起來的動作」時用。
---

# 動作工坊：Claude Code 操作手冊

使用者只說要什麼動作，你一路做到輸出，中間不問（除非環境壞掉或需求本身不清楚）。做完回報：動作的代號、長度、品質分數、
總表的位置與輸出的檔案／片段鍵名。全程用繁體中文。

- 設計與分期：`docs/motion-workshop-design.md`；網頁的說明：`tools/motion/README.md`
- 命令列（和網頁同一份資料、同樣的計算）：`node scripts/motion.js`（不帶參數印出用法）
- 要先有執行中的開發伺服器（`npm start`，或已經開著的）；推論在 WSL（`~/motionbricks`），第一次生成約 1 分鐘載入。
- **只用自己寫的關鍵姿勢或使用者提供的照片／影片**；NVIDIA 的範例動捕只限評估，不能拿來當來源。

## 流程

1. **確認專案與骨架**：`node scripts/motion.js projects`。MECH CORDON 的機甲用 `mech_cordon`（預設）；別的遊戲用使用者的人形專案（`--p=<專案>`，
   角色要先在網頁上傳 GLB／VRM）。
2. **寫關鍵姿勢**：照 `scripts/mb-src/collapse.js` 的格式寫一個檔（`module.exports = { 鍵: { name, T, keys: [{ t, e, p, root? }] } }`），
   放在 `scripts/mb-src/<名稱>.js`（MECH CORDON 的動作）或暫存資料夾（別的遊戲）。
   - 3～6 個關鍵影格、每段 0.5 秒以上（模型最短約 0.5 秒；更短的快招不要用工坊）。
   - 機甲的關節（度；drop 是骨盆往下的公尺、髖高 1.93）：`twist`、`torso[x,z]`、`hip`、`drop`、`head[x,y]`、
     `upR/upL[x,y,z]`、`foreR/foreL[x,y]`、`thighR/thighL[x,y,z]`、`kneeR/kneeL[x]`、`footR/footL[x]`。
     大腿往前抬是正、膝彎是負、上身前傾是負；腳掌要平就寫 `foot = −(大腿＋膝)`。
   - 人形的關節：`hips`、`drop`、`spine`、`head`、`upR/foreR/handR`、`upL/foreL/handL`、`thighR/kneeR/footR`、`thighL/kneeL/footL`（每個 [x,y,z]，正負同機甲）。
   - 要移動位置的動作在關鍵影格加 `root: [往前, 往右, 轉向（度）]`（人體尺度的公尺）。
   - 也可以從照片或影片取：`node scripts/motion.js photo <id> <圖> --key=<第幾個> --shot=<預覽.png>`、`video <id> <影片> --step=0.5`。
     預設用 SAM 3D Body（動漫圖、插畫、半身照都可以）；**一定要看 `--shot` 的預覽**：點不對（左右手對調、被武器擋住的手）就用
     `--points='{"41":[x,y],"8":[x,y]}'`（MHR70 的編號：鼻 0、左肩 5、右肩 6、左肘 7、右肘 8、左腕 62、右腕 41、左髖 9、右髖 10、
     左膝 11、右膝 12、左踝 13、右踝 14、左跟 17、右跟 20、左尖 15、右尖 18；座標＝原圖的像素，長邊超過 1280 時要乘 1280／長邊）重推；
     `--fast` 改用 MediaPipe（只認得真人照片）。
3. **建立**：`node scripts/motion.js new <id> --keys=<檔案>:<鍵> [--name=…]`；從遊戲現有的片段改：`--src=flair:vault`（`melee:…`、`mb:…`、`src:<檔名>:<鍵>`）。
4. **設定**（需要時）：`node scripts/motion.js set <id> …`
   - 循環（走路、跛行、待機）：`--loop=1 --stride=1.2,0,0`（一個循環往前 1.2 m）
   - 腳底鎖定（有著地的動作都開）：`--foot=1`
   - 拿武器、手臂要照手寫的：`--mask=armR:keys,armL:keys`（機甲的群組：torso、head、armR、armL、legs）
5. **生成**：`node scripts/motion.js gen <id>`（`--variants=time,long,auto` 一次三個版本，網頁可以並排挑）。
6. **檢查**：`node scripts/motion.js check <id> --sheet=test-results/motion/<id>.png --n=8`，**一定要讀總表的圖**看動作對不對。
   - 品質分數 80 以上、沒有紅色（嚴重）的格才算過；指標：擬合誤差、腳滑、穿地、超出上下限、抖動。
   - 不對就改關鍵姿勢（多一個中間的關鍵影格、調時間 t、改 root），重新 `new --force` → `gen` → `check`。同一個問題改兩輪還不行就換做法（拆成兩段、改用轉場），不要無限重試。
7. **輸出**：
   - MECH CORDON：`node scripts/motion.js out <id> --game=<鍵名> [--step=2] [--speed=1]`（寫進 `src/render/mb-clips.js`，不要手改那個檔），
     之後 `npm run build`；遊戲裡要用到它的地方另外接（例如 `fx.collapseClip`）。動作串：`--split`（每段一個片段＋ next）。
     **鍵名和 `render/flair-clips.js` 的手寫片段同名時直接取代它**（`mech-flair.js` 的 `flairClipOf`，設定「動作的版本」是舊的時照舊）；
     輸出時 `--gmask=armR,armL` 讓遊戲播的時候那些群組跟著同名的手寫片段（持械的手）、`--arms`＝只動手臂的片段（再加 `--gmask=legs,torso`）；
     播的時候也可以給遮罩（`flairClip` 的 `mask`）與 `cut`，帶 `root` 的片段由 `rootMoStart` 移動機體（docs/motion-workshop-design.md 10.5）。
   - 別的遊戲（人形）：`--glb=<檔>`（模型＋動畫）、`--bvh=<檔>`、`--json=<檔>`，`--move` 帶根節點的位移、`--fps=30`。

## 連續動作

- 網頁的起始畫面（「＋ 新的動作」）有五種開始的方式；**轉場**（A 的結尾 → B 的開頭）、**動作串**（幾個動作依序接起來）在「從現有的動作或範本」選來源建立（代號可以空白＝自動）；姿勢庫 33 個（`tools/motion/web/poses.js`，寫關鍵姿勢時可以直接抄數值當起點）；使用者有現成的動畫（Mixamo FBX、BVH、GLB）時請他用起始畫面的「匯入動畫檔」（自動挑關鍵姿勢＋整段原本的動作一個版本）；使用者只給文字描述、而且是一般人的動作（走、跑、蹲、跳、揮手、打鬥、跳舞、各種情緒的走法）時可以先用 `node scripts/motion.js text <id> "A person …" --T=秒` 讓 Kimodo 產生整段（**中文自己改寫成英文**，「A person …」開頭、一句一兩個動作、中等細節；最長 10 秒；結果隨機，不滿意加 `--force` 換種子再來），再 `check` 看品質、修關鍵姿勢、`gen` 交給 MotionBricks；機甲特有的動作（推進、變形、持武器的特殊姿勢）Kimodo 沒學過，照舊手寫關鍵姿勢；命令列接著 `gen`／`check`／`out` 一樣用。
- 轉場要等 A 生成過才能建。

## 回報

- 動作的代號、長度、關鍵影格數、品質分數（各項最差的值）、總表圖的路徑、輸出的位置。
- 有改 `src/` 的（輸出到遊戲）照專案規則 `npm run build`、lint、測試後再 commit。
