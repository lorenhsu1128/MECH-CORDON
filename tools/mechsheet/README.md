# 機甲設計圖（mechsheet）

用文字（可以加一張參考圖）產生機甲、機獸、動漫人物、武器、載具、科幻裝備或不限種類的**主圖候選**，挑一張當主圖之後，自動產生**正面、右側、背面、左側四面圖**與 GLB。
研究與流程比較見 `reports/機甲設計圖最佳流程驗證.html`（流程 B）。

- 網頁：區網伺服器的 `/mechsheet/`（標題「工具與其他」的「機甲設計圖」開新分頁）；伺服器端 `server-mechsheet.js`（`/api/mechsheet/…`）。
- **只在開發模式**（從專案執行 `server.js`、Windows），而且要先在 WSL 準備好環境；exe 版與其他電腦不提供。
- 資料在專案的 `mechsheet-data/<設計 id>/`（gitignore；環境變數 `MECH_CORDON_MECHSHEET_DIR` 可改位置）。

## 類型（`web/types.json`，網頁、伺服器、`wsl/cands.py`、`wsl/render4.py` 共用）

| 種類       | 子類型                                                                                   | 主圖                                 | 四面圖前的轉正 |
| ---------- | ---------------------------------------------------------------------------------------- | ------------------------------------ | -------------- |
| 機甲、機獸 | —                                                                                        | 正面（直立 1104×1472／方形）         | 不轉           |
| 動漫人物   | 姿勢：T pose、A pose                                                                     | 正面全身（T 1024×1024、A 832×1216）  | 不轉           |
| 武器裝備   | 手持槍械、重火器／砲、近戰武器、機甲用大型武器、飛彈／發射器、盾牌                       | 3/4 斜側（橫 1472×1104）             | 長軸轉成前後   |
| 機動載具   | 輪型、履帶／戰車、懸浮車、機車、飛機、直升機、垂直起降機、太空船／戰機、星艦、船艦、列車 | 左前方 3/4（橫）                     | 長軸轉成前後   |
| 科幻裝備   | 背包／推進器、護甲／頭盔、裝置／道具、無人機、砲塔／防禦設施、補給箱／貨櫃、建築／設施   | 3/4（方形）                          | 明顯細長時才轉 |
| 不限種類   | —                                                                                        | 只加「全貌、置中、白底」，其餘照文字 | 明顯細長時才轉 |

- 提示詞＝種類的開頭（子類型的英文）＋使用者的文字＋角度（`cands.py` 的 `VIEW`）＋共用的風格；參考圖模式每張另外加一個依種類的變化方向（`VARY`）。
- **動漫人物**（2026-12-10）：遊戲立繪的畫風（立繪工房同一個底模 NoobAI-XL 1.1＋`(zenless zone zero:0.6)` 等提示詞）。
  - 只有文字：NoobAI＋OpenPose ControlNet（`noob_openpose.safetensors`＝Laxhar/noob_openpose 的 `openpose_pre.safetensors`），骨架圖由 `wsl/pose.py` 畫（OpenPose 18 點、7.5 頭身；強度 0.9、作用到 85%）。只靠提示詞的 T pose 3 張只成功 1 張，加骨架之後全部正確。NoobAI 看不懂中文，網頁在文字有中日文、沒有參考圖時提醒改用英文的 danbooru 標籤。28 步，一張約 5 秒。
  - 文字＋參考圖：Qwen-Image-Edit 2511 把參考圖的人物（立繪、半身也可以）改成 T／A pose 的全身設定圖，保留臉、髮型、服裝與畫風；變化方向是髮型、配色、裝備…（`VARY.anime`）。
  - MV-Adapter 的提示詞改成動漫（`types.json` 的 `tex`，伺服器寫進 `sheet/orient.json`，`tex.py` 讀）。
- **四面圖的方向**（`sheet/orient.json`）：`render4.py` 第一次算繪時依模型水平面的長軸（PCA）轉成前後、朝向主圖鏡頭的那一端當正面（`auto`）；結果頁可以再左右轉（`user`：±90、180、±15）與調俯仰（`pitch`：機頭抬高／壓低 5°，最多 ±45），只重新算繪、不重做 3D。下載的 GLB 與 3D 檢視由伺服器在場景外包一個旋轉節點（`mechsheet_orient`），和四面圖同一個方向。
- 實測（2026-12-10）：TRELLIS.2 大多會自己把物體擺正（戰車、步槍只差幾度），自動轉正主要救機翼和機身一樣長的飛機這類；俯仰用形狀推算不可靠（星艦的艦橋讓長軸偏掉），所以只有手動。
- 設定表：一排放不下（寬高比超過 5，飛機、列車、步槍的側面）時改成主圖＋2×2。

## 流程

1. **主圖候選**（WSL 的 ComfyUI，port 18288，和 Windows 的 ComfyUI 分開；WSL 是鏡像網路、兩邊共用 port，所以啟動與送工作前都確認那個 port 上是 WSL 自己的 ComfyUI（`system_stats` 的 os＝linux），被別的程式佔住時報錯、不會把工作送過去）
   - 只有文字：Qwen-Image 2512（fp8、4 步的 Lightning），尺寸依類型。
   - 文字＋參考圖：Qwen-Image-Edit 2511（Q4 GGUF＋Lightning LoRA）：image1＝白色畫布（決定輸出大小）、image2＝參考圖。
   - 每批 1～8 張（預設 4），每張不同的種子；可以一直再產生下一批、換文字、換參考圖、或直接上傳自己的主圖。
2. **四面圖**（選定主圖之後自動開始；會先關掉候選用的 ComfyUI 讓出顯示卡記憶體）0. **2D 四面圖**（`types.json` 的 `v2d`＝動漫人物與機甲（機甲：`face: 0` 關掉膚色的臉朝向檢查、`refback` 側面同時參考背面；引擎 `trellis2mv` 一定先畫），`wsl/views2d.py`，約 2.5 分鐘）：自己開 WSL 的 ComfyUI，Qwen-Image-Edit 2511＋Lightning＋換視角 LoRA（`qwen-image-edit-2511-multiple-angles-lora`，`<sks> back view eye-level shot wide shot`，強度 0.9）從主圖直接畫背面、右側、左側，每面 4 個候選（`MS_V2D_N`）挑分數最高的（顏色分布像主圖、身高一致、沒貼邊、側面的臉朝對的方向；兩側都朝錯時用另一側鏡像）；主圖送進去之前四周留白（腳不會被切），挑好的圖以 RMBG-2.0 去背放回白底。設定表 `sheet_2d.png`。**這個 LoRA 的「right side view」畫的是人物的左側**，所以我們的右側＝「left side view」。
   1. **3D 形狀**：`orient.json` 的 `engine`（網頁「3D 引擎」選，預設 `types.json` 的 `engine`；機甲＝`trellis2mv`：TRELLIS.2 取樣時輪流吃主圖與 2D 的右、背、左（`wsl/trellis_mv.py`），實測見 `docs/model-forge-design.md` 第 7 節的第 5 期；只出形狀的引擎在上貼圖前由 `wsl/uvfix.py` 展 UV）：TRELLIS.2＝去背（RMBG-2.0）→ 3D → GLB（30 萬面、2048 貼圖）；其他引擎見下方「3D 引擎」。
   2. Blender 4.2 Cycles 算繪原貼圖版的四面圖＋設定表 `sheet_trellis.png`。
   3. MV-Adapter（ig2mv SDXL，6 視角）沿用 3D 形狀的 UV 重新上貼圖 → `mva.glb`。
   4. 算繪 MV-Adapter 版的四面圖＋設定表 `sheet_mva.png`。
   5. **投影版**（只有正面的主圖：`orient.json` 的 mode＝front；`wsl/proj.py`，約 75 秒）：正面＝主圖、背面＝2D 四面圖（有的話）投影到 3D 形狀上，側面、上下用 MV-Adapter 的視角並把顏色對齊主圖（最小平方的 3×4 色彩轉換）；對齊＝外框＋ECC 仿射＋DIS 光流（和 MV-Adapter 依網格算的視角比，最多移 3%），來源先用 RealESRGAN 放大 2 倍，投影視角 2048、貼圖 4096。2D 的側面預設不投影（側面的輪廓大多是頭髮，對不準時臉會重影；`MS_PROJ_2DV=back,left,right` 打開）。正面的輪廓和 3D 形狀重疊不到 85%（主圖其實是斜角、形狀走樣，例如機獸）時略過（結束碼 5、`proj.json` 的 `skipped`／`reason`，網頁顯示原因，狀態照樣「完成」）。
   6. 算繪投影版 `sheet_proj.png`。動漫人物（`types.json` 的 `unlit`＝'1'）一律以不受光的材質算繪（顏色＝貼圖，賽璐璐的畫風不會被打光弄髒）。
   - 機甲約 3 分鐘、動漫人物約 7.5 分鐘（RTX 5090）。中途停止後可以「接著跑」（已經有的輸出略過）；後面的版本失敗時保留前面的（狀態「部分完成」）。
3. 網頁：結果頁的「交給模型工坊」開 `/forge/#bench?ms=<id>`（主圖＋2D 四面圖進 3D 比較台）；各版本的分頁（2D 四面圖、投影版、MV-Adapter 版、原貼圖版）、方向的調整、設定表、四張單面圖、GLB 的 3D 檢視（拖曳轉動、正／右／背／左、自動旋轉）、全部可以下載。

同一時間只跑一個工作，其他排隊。ComfyUI 在候選做完 15 分鐘沒有新工作時自動關閉。

## 檔案

| 檔案                            | 說明                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------- |
| `wsl/env.sh`                    | 路徑設定（`MS_HOME`＝`~/mechsheet`、`TRELLIS_DIR`、`BLENDER`、`COMFY_PORT`…）             |
| `wsl/check.sh`                  | 環境檢查（網頁上方的狀態）                                                                |
| `wsl/comfy.sh`                  | 啟動 WSL 的 ComfyUI（conda env `mechsheet`）                                              |
| `wsl/comfy.py`、`wsl/flows.py`  | ComfyUI 的 API 與兩個工作流程                                                             |
| `wsl/cands.py`                  | 產生一批候選（讀設計資料夾的 `req.json`）                                                 |
| `wsl/pose.py`                   | 動漫人物的 T／A pose 骨架圖（OpenPose）                                                   |
| `wsl/trellis.py`                | TRELLIS.2（conda env `trellis2`）                                                         |
| `wsl/tex.py`                    | MV-Adapter 上貼圖（conda env `mva`）                                                      |
| `wsl/views2d.py`                | 2D 四面圖（Qwen-Image-Edit＋換視角 LoRA；conda env `mechsheet`）                          |
| `wsl/rmbg.py`                   | RMBG-2.0 去背（conda env `trellis2`；`--white` 去背後放回白底）                           |
| `wsl/proj.py`                   | 投影版的貼圖（conda env `mva`）                                                           |
| `wsl/engines.sh`、`wsl/norm.py` | TRELLIS.2 以外的 3D 引擎（`~/mechsheet/engines/<引擎>/run.sh`）＋換成 TRELLIS.2 的座標系  |
| `wsl/render4.py`                | Blender 算繪四面圖                                                                        |
| `wsl/sheet.py`                  | 拼成設定表                                                                                |
| `wsl/job.sh`                    | 工作的入口：`job.sh cands <資料夾>`／`job.sh sheet <資料夾>`；進度以 `@@ {json}` 的行回報 |
| `fake-job.js`                   | 測試用的假工作（`MECH_CORDON_MECHSHEET_FAKE=1`）                                          |
| `web/`                          | 網頁（原生 ES modules；3D 檢視用遊戲的 `lib/three/three.js`）                             |

## WSL 環境（Ubuntu-22.04）

`~/mechsheet/` 底下：`ComfyUI/`（Qwen-Image 2512、Qwen-Image-Edit 2511 GGUF、Lightning LoRA、文字編碼器、NoobAI-XL 1.1（`checkpoints/`）、NoobAI 的 OpenPose ControlNet（`controlnet/noob_openpose.safetensors`，從 `https://huggingface.co/Laxhar/noob_openpose/resolve/main/openpose_pre.safetensors` 下載後改名））、`MV-Adapter/`、`blender-4.2.5-linux-x64/`；
TRELLIS.2 的程式在 `C:\Users\ADMIN\Desktop\TRELLIS.2`（`/mnt/c/...`，`HF_HUB_OFFLINE=1`，DINOv3／RMBG 用鏡像）；
conda env：`mechsheet`（ComfyUI）、`trellis2`、`mva`。網頁上方的狀態會列出缺少的項目。

環境變數：`MECH_CORDON_MECHSHEET_DISTRO`（預設 `Ubuntu-22.04`）、`MECH_CORDON_MECHSHEET_TRELLIS`（TRELLIS.2 的 Windows 路徑）。

## 測試

```bash
node scripts/mechsheet-test.js           # 假工作：API、錯誤處理、網頁操作、3D 檢視、標題按鈕（約 1 分鐘）
node scripts/mechsheet-test.js --real    # 真的在 WSL 跑完整流程（約 10～20 分鐘；--upload 多測直接上傳主圖、--keep 留下資料）
```

冒煙測試的 `testMechSheet` 跑 API 的部分。截圖在 `test-results/mechsheet/`。
