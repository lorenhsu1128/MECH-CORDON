# 模型工坊（`/forge/`）

圖文生圖＋本機 3D 引擎的工作台（設計與分期：`docs/model-forge-design.md`）。和機甲設計圖（`tools/mechsheet/`）共用
WSL 的環境（Ubuntu-22.04 的 `~/mechsheet`：ComfyUI、TRELLIS.2、MV-Adapter、Blender、其他引擎在 `~/mechsheet/engines/`）、
顯示卡與**同一個工作佇列**（一次一個；`server-mechsheet.js` 的 `shared.enqueueExt`）。**不動 Windows 的 ComfyUI。**

- 網頁：伺服器網址的 `/forge/`（標題「工具與其他」的「模型工坊」，只在伺服器網址、開發模式＋Windows）
- 伺服器：`server-forge.js`（`/api/forge/…`），資料在 gitignore 的 `forge-data/<id>/`（環境變數 `MECH_CORDON_FORGE_DIR`）
- WSL 端：`tools/forge/wsl/job.sh <工作> <資料夾>`（進度是 stdout 的「@@ 」JSON 行）
- 引擎登記表：`tools/forge/engines.json`（能做什麼、顯存、秒數、授權、`release`＝ok 可發佈／restricted 有地區或規模限制／research 研究用；
  使用者決定 restricted 的產出也可以放進遊戲，只是要標出來）
- 測試：`node scripts/forge-test.js`（假工作，約 1 分鐘；`--keep`、`--only=api|ui`），截圖 `test-results/forge/`

## 分頁（項目的種類）

| 分頁                | 工作                                                                                                                                                                                                                                                                                                                                         | 輸出                                |
| ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------- |
| 圖文生圖 `img`      | `wsl/img.py`：t2i（Qwen-Image 2512）、noob（NoobAI＋OpenPose、立繪畫風）、edit（Qwen-Image-Edit 2511，1～3 張輸入）、angle（＋換視角 LoRA）、inpaint（改圖後只把遮罩貼回）、rmbg（RMBG-2.0）、up（RealESRGAN x4plus）、tile（無縫＋法線、粗糙度、2×2 預覽與接縫分數）                                                                        | `out/o<n>.png`＋`.json`             |
| 3D 比較台 `bench`   | `wsl/bench.sh`（來源是機甲設計圖時連 2D 四面圖一起帶進 `in/views_2d`，多視角引擎 `trellis2mv` 直接用；機甲設計圖的「交給模型工坊」＝`/forge/#bench?ms=<id>`）：每個勾選的引擎跑機甲設計圖的 `job.sh sheet`（形狀 → 四面圖 → MV-Adapter → 投影版），量峰值顯存，正面模式算指標（`metrics.py`：輪廓 IoU、顏色 ΔE、DINO 外觀／頭部相似、LPIPS） | `<引擎>/result.json`、`sheet/`      |
| 機甲 → 外殼 `shell` | 比較台＋`wsl/shell.py`：選分數最好的（或網頁選的 `pick.json`）→ 整理成 Tripo 輸出的樣子（單一網格、高 1、腳底 −0.5、+Z 正面）＋`scripts/glb-split-mech.mjs` 的 `cfg.mjs` **草稿**（對稱面、關節高度、切面、種子、色槽）＋預覽；「寫進 tools/mech-src」                                                                                       | `shell/source.glb`、`shell/cfg.mjs` |
| 槽位素材 `game`     | 比較台＋`wsl/game.sh`：`decimate.py`（MeshLab 保留貼圖的減面）→ `gameify.py`（Blender：轉正、逐軸縮放到槽位外框、貼圖縮小成 WebP、金屬度 0、可選 main／sub／joint／acc 色槽）→ 檢查（預算、外框）                                                                                                                                            | `game/game.glb`、預覽               |
| 重新上貼圖 `retex`  | 現成的網格（GLB）＋參考圖 → MV-Adapter／Hunyuan3D-Paint                                                                                                                                                                                                                                                                                      | 同比較台                            |
| 減面 `dec`          | 一個 GLB → 好幾級目標面數（`wsl/dec.sh`）：`decmesh.py`（只看形狀的 QEM 減面＋xatlas 重新展 UV）→ `decbake.py`（Blender 從原網格烘焙顏色＋法線貼圖）→ `decrender.py`（四方位的算繪）→ `decmetrics.py`（相似度、形狀偏差、UV 檢查）                                                                                                           | `dec/l<面數>.glb`、貼圖、比較圖     |

項目之間可以「送到」：圖文生圖的輸出 → 改圖／換視角／局部重畫／去背／放大／轉 3D／外殼／機甲設計圖／過場插畫（`src/assets/cine-art/<章>/<鍵>.webp`＋`tools/cine-art/scenes.json`）。
專案的預設在 `web/presets.json`（外殼機體的造型參考圖 `web/refs/shell_*.webp` 是 `tools/mech-src/*/source.glb` 的正面算繪）。

## 外殼的草稿怎麼用

`cfg.mjs` 只是起點：關節高度是「三台手調機型的平均比例＋量到的胯下」，和手調的差平均約身高的 2～4%。照 `docs/glb-to-proc.md` 第 10 節，
對著 `shell/preview.png`（正面點雲＋關節與切面）與 `glb-split-mech.mjs` 的輸出截圖逐項修。已經有 `cfg.mjs` 的機型，草稿另存 `cfg.draft.mjs`。

## 槽位素材（模型庫的「用 AI 產生」）

模型庫的檢視窗（伺服器網址才有按鈕）→ 開工坊的「槽位素材」分頁，帶入槽位、程式模型的截圖（`Inspector.forgeInfo`：只畫模型、白底、裁到模型並補成正方形）、
遊戲尺寸、面數預算、原點與材質方式。勾「重畫草稿」時先用 Qwen-Image-Edit 把截圖重畫成精細版（`wsl/redraw.sh`）再做 3D。
做好按「存回模型庫的槽位」：經 postMessage（`src/library/forge-link.js`）寫進模型庫目前的模型組，原本的 GLB 留成原始檔。

## 減面

GLB 的面數太高時用（TRELLIS.2 固定輸出約 30 萬面）。3D 比較台每個引擎卡片的「減面」直接帶過來，也可以上傳 GLB。一次做好幾級（最多 6 級）並排比較，挑一級下載。
**UV 不能壞**，所以不保留原本的貼圖座標去減面（引擎的網格在接縫處頂點是分開的，保留 UV 的減面會在接縫撕開、出現深色斑點），而是：

1. 只看形狀減面（先焊接頂點，MeshLab 的二次誤差邊收縮）；
2. xatlas 重新展 UV：不重疊、島之間留 2＋1 個像素（TRELLIS 的機甲很碎，5 萬面約 9000 個島，間距太寬會吃掉大半貼圖）、不超出 0～1；
3. Blender 從原網格烘焙顏色＋切線空間的法線貼圖（射線沒打到原網格的像素先填洋紅色來數，超過 0.5% 就把射線距離加倍重烘，剩下的用鄰近的顏色補）；
4. 檢查：四個方位的算繪和原模型比 SSIM（貼圖／素模）、表面偏差、UV 超出、UV 重疊、沒烘到的像素、貼圖利用（UV 面積），不合格的那一級標紅。

建議的面數（`test-results/remesh/減面與四邊形-研究報告.html` 的實測）：人物與武器約 2 萬、載具約 5 萬、整台機甲 5～10 萬就和原本看不出差別。
輸出的材質是金屬度 0、粗糙度 0.8；GLB 只能存三角形。

## 重新上貼圖

上傳的網格先換成 TRELLIS.2 的座標系（`norm.py up=y front=+z`），參考圖去背。MV-Adapter：網格原本的貼圖就是「原貼圖版」，之後做 MV-Adapter 版與投影版；
Hunyuan3D-Paint 2.1：只跑貼圖那一段（`STAGE=paint`，沿用上傳的形狀），結果是 PBR 貼圖。
