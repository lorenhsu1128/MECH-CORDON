# 動作工坊（Motion Workshop）

擺關鍵姿勢 → NVIDIA MotionBricks 補出中間的連續動作 → 擬合到角色骨架 → 預覽 → 輸出。
設計與分期：`docs/motion-workshop-design.md`；MotionBricks 本身的安裝與實驗紀錄：`tools/motionbricks/README.md`。

## 開啟

- 開發模式的伺服器（從專案執行 `npm start`／`node server.js`，Windows）：`http://localhost/motion/`，或標題「工具與其他」的「動作工坊」。
- 推論在 WSL（Ubuntu-22.04 的 `~/motionbricks`，uv 的環境）：第一次生成時伺服器啟動常駐的 `wsl/worker.py`（約數秒到 1 分鐘），之後一段幾十毫秒；閒置 10 分鐘自動結束。**不動 Windows 的 ComfyUI、不改 conda 環境。**

## 檔案

| 檔案                                      | 內容                                                                                                          |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `web/index.html`、`app.js`、`motion.css`  | 網頁（伺服器的 `/motion/`）                                                                                   |
| `web/soma.js`                             | SOMA 人體骨架：正向運算、從骨頭方向解姿勢（和 `tools/motionbricks/fromkeys.py` 的 Solver 相同，差 1e-5 以內） |
| `web/poses.js`                            | 姿勢庫（7 類 33 個，機甲的格式；人形專案自動換算）                                                            |
| `web/anim-import.js`                      | 匯入動畫檔（FBX／BVH／GLB）：骨頭對應、取樣、自動挑關鍵姿勢；讀取器 `/lib/motion-anim.js`                     |
| `web/tour.js`                             | 第一次開啟的導覽                                                                                              |
| `web/mech.js`                             | MECH CORDON 的機甲骨架：套姿勢、量骨頭方向、逐格擬合（從 `scripts/mb-keys.js`、`mb-retarget.js` 搬過來）      |
| `soma-ref.json`                           | SOMA 的參考資料（`wsl/dump_soma.py` 匯出）                                                                    |
| `wsl/worker.py`                           | WSL 的常駐推論程序（stdin／stdout 一行一個 JSON）                                                             |
| `wsl/kimodo_worker.py`、`kimodo-setup.sh` | 文字描述（Kimodo，WSL 的 `~/kimodo`）的常駐推論程序與環境的安裝                                               |
| `fake-kimodo.js`                          | 測試用的假 Kimodo（往前走的動作）                                                                             |
| `web/pose-sam.js`                         | 照片的精準模式：SAM 3D Body 的 70 個點換成 MediaPipe 的 33 個點、拖曳修正 2D 點的編輯器、影片截圖             |
| `wsl/sam3d_worker.py`、`sam3d-setup.sh`   | 照片取姿勢（SAM 3D Body，WSL 的 `~/sam3db`）的常駐推論程序與環境的安裝                                        |
| `fake-sam3d.js`                           | 測試用的假 SAM 3D Body（固定的姿勢）                                                                          |
| `fake-worker.js`                          | 測試用的假推論（`MECH_CORDON_MECHSHEET_FAKE=1`）                                                              |
| `projects/mech_cordon/`                   | 內建專案的動作（關鍵影格與設定，進 git）                                                                      |
| `../../server-motion.js`                  | 伺服器端（`/api/motion/…`）                                                                                   |
| `../../src/motion/rig-entry.js`           | 機甲骨架與片段的打包 → `dist/lib/motion-rig.js`（全域 `MotionRig`）                                           |

其他專案與生成的結果在 gitignore 的 `motion-data/`（環境變數 `MECH_CORDON_MOTION_DIR`）。

## 第一次用

打開之後照起始畫面「你想怎麼做這段動作？」選一種開始的方式（第一次建議「擺姿勢開始」），進到編輯畫面照上方的步驟列 ① 關鍵姿勢 → ② 生成 → ③ 檢查 → ④ 輸出 做；右上角的「？ 導覽」一步一步介紹。不常用的參數都收在各面板的「進階」裡。

**匯入動畫檔**：起始畫面的「匯入動畫檔」選 Mixamo 的 FBX（下載時選 Without Skin 比較小；In Place 也可以）、BVH 或 GLB，自動挑出關鍵姿勢，原本的整段動作另外存成版本「匯入的原始動作」，可以直接輸出，或改了關鍵姿勢再交給 AI 生成。設計見 `docs/motion-workshop-design.md` 第 11 節。

**打一句話描述**：起始畫面的「打一句話描述」寫一句英文（「A person …」開頭、一兩個動作；例句點一下就填進去），WSL 的 Kimodo 產生整段動作，照匯入動畫檔的流程自動挑出關鍵姿勢，整段存成版本「文字生成的原始動作」。每次產生的結果都不一樣。第一次要先載入模型（文字編碼器是 Llama 3 8B，1～3 分鐘），顯示卡記憶體約 17 GB，閒置 10 分鐘自動放掉。環境：`wsl -d Ubuntu-22.04 -- bash /mnt/c/<專案>/tools/motion/wsl/kimodo-setup.sh`（`~/kimodo`，和 `~/motionbricks` 分開；Llama 3 用 NousResearch 的未上鎖鏡像，Llama 3 社群授權）。

## 流程（第 1 期）

1. **新的動作**：來源＝遊戲的片段（情境動作、近戰、MotionBricks 片段）、`scripts/mb-src/` 的手寫檔，或空白。
2. **關鍵影格**：時間軸上拖動（頭尾固定）、加入（目前畫面上的姿勢）、刪除、左右鏡像；右邊可以直接改姿勢的數值。
3. **生成**：每個關鍵影格套到機甲 → 量骨頭方向 → 解成 SOMA 姿勢 → WSL 依序補中間 → 每格擬合回機甲的關節角度。
   - 每段長度：預設照關鍵影格的時間換算 token（6～16 個，每個 4 格）；時間軸上點一段可以指定。
   - 時間對齊：每段補出來的格數壓回關鍵影格的時間。
4. **預覽**：機甲、生成的人體骨架、目標姿勢（關鍵影格解出來的人體）；並排或重疊；關鍵影格的內插 ↔ 生成的結果。
5. **輸出**：MECH CORDON 專案＝寫進 `src/render/mb-clips.js`（`MB_CLIPS`，之後 `npm run build`）；也可以下載片段的 JSON。

## 第 2 期

- **擺姿勢**：「擺姿勢」鍵 → 點機甲的零件選關節、拖旋轉環或右邊的滑桿；黃色（手）／藍色（腳）的球是 IK。
- **姿勢庫**：內建 33 個（第 11a 期）＋「存成姿勢…」存進專案（`poses.json`）。
- **修整**：每個部位用生成的／手寫的／混合（持槍的動作讓手臂用手寫的）；超出關節上下限的夾回。
- **版本**：「三個版本」一次用三種長度生成，「並排比較」看另一個版本。

## 第 3 期：別的遊戲的人形角色

- 「＋專案」選「人形的 GLB／VRM」→ 上傳角色（Mixamo、VRoid、Unity Humanoid、UE 的人形）；骨頭自動對應，缺的在「角色骨架」頁自己選。
- 關鍵影格、生成、擺姿勢都和機甲一樣；姿勢的角度是身體座標（x 前後、y 左右轉、z 側擺）。
- 輸出：GLB（模型＋動畫，Unity／Godot／Blender／three.js 直接讀）、BVH（公分）、動畫 JSON（每格每根骨頭的局部四元數）。

## 第 4 期：連續動作

- 關鍵影格的「根節點」＝[往前, 往右, 轉向]：模型照路線走；預覽勾「位移」看路線，片段本身是原地的（遊戲自己移動角色）。人形的輸出可以選帶位移。
- 「循環」＋步幅：走路、跛行、待機的循環動作，頭尾接得起來。
- 「腳底」＝著地時鎖住：用模型預測的著地去掉滑步，下方列出滑動距離。
- 新動作的來源「轉場」（A 的結尾 → B 的開頭）與「動作串」（幾個動作依序接起來，分段輸出＝每段一個片段＋ `next`）。

## 第 5 期：照片／影片、品質、命令列

- 關鍵影格的「照片／影片」：照片＝選中的關鍵影格換成照片裡的姿勢；影片＝每隔幾秒取一個關鍵影格。全身入鏡、斜前方拍比較準。
- **兩種方式**（11d）：「精準」＝WSL 的 SAM 3D Body（預設；動漫圖、插畫、半身照也可以，圖外的手腳照原本的姿勢）——推好之後圖上畫出它找到的點，點不對就拖到正確的位置、按「用修正的點重推」（拖過的點是白色空心圈，虛線連到模型目前放的位置）；「快速」＝瀏覽器的 MediaPipe（只認得真人照片）。第一次用精準要載入模型（約 10 秒），一張圖約 0.2 秒、顯示卡記憶體約 4～5 GB，閒置 10 分鐘自動放掉。環境：`wsl -d Ubuntu-22.04 -- bash /mnt/c/<專案>/tools/motion/wsl/sam3d-setup.sh`（`~/sam3db`；權重用 jetjodh 的未上鎖鏡像，和官方 `facebook/sam-3d-body-dinov3` 同一個 SHA-256，SAM License）。
- 時間軸下方的色帶＝每格的品質（綠好、黃注意、紅嚴重），修整的統計列出擬合誤差、腳滑、穿地、超出上下限、抖動。
- 命令列 `node scripts/motion.js`（不帶參數印出用法；要有執行中的伺服器）；Claude Code 的技能 `motion-workshop`。

## 測試

```bash
npm run build                      # dist/lib/motion-rig.js
node scripts/motion-test.js        # 假推論：API 與網頁（約 10 秒）
node scripts/motion-test.js --real # WSL 真的跑 MotionBricks
```
