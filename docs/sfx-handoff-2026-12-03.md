# 交接：槍聲改良與 Boss 新招式的自製音效（2026-12-03）

這一批要在**有 NVIDIA 顯示卡、已經裝好音效產生環境的那台**（RTX 4070，`tools/sfxgen/`）產生。程式的接線在另一台做（`audio/audio.js`、`audio/recipes.js`、`entities/mech-boss-moves.js`），**素材不依賴程式**：兩邊可以同時進行，素材先進來時遊戲照舊播現在的聲音，程式先進來時沒有素材的地方也照舊。

設計與討論的結果：`docs/audio-design.md` 的「槍聲改良」（使用者 2026-12-03 定案：相同武器合併成一聲、MG-18／GT-70 改成開火循環＋收尾、響度依武器等級校正、要產生新素材；所有 Boss 的招式一起規劃）。

## 一、這一批有什麼（192 個鍵，清單 `docs/sfx-keys/gunboss-1203.txt`）

| 類別 | 鍵 | 數量 | 寫在哪裡 |
| --- | --- | --- | --- |
| 開火循環與收尾（第 3 期） | `gun_mg_loop`／`_loop_far`／`_tail`／`_tail_far`、`gun_gat_hvy_` 同樣四個 | 8（4 個循環） | `docs/sfx-inventory/general.md` 第 8 節 |
| 沒有自己聲音的武器 | `gun_lcb_near／far`（LCB-60）、`gun_hwcannon_near／far`（巨型加農砲）、`gun_hwpod_launch／far`（撿來的導彈莢艙） | 6 | 同上 |
| 蓄力射擊 | `gun_lr_charged_near／far`（LR-40） | 2 | 同上 |
| 齊射的發射管 | `gun_msl_tube` | 1 | 同上 |
| 遠方的戰鬥聲（420 m 外） | `gun_distant_light`、`gun_distant_heavy` | 2 | 同上 |
| 既有槍聲**調高變化數** | `gun_rifle_near` 4→8、`gun_rifle_far` 2→4、手槍／機槍／加特林／霰彈的近距離 4→6、霰彈遠距離 2→4、其他 13 個遠距離 2→3 | 21 | `general.md` 第 2 節的表格（變化數欄已經改好） |
| Boss 新招式 | 36 隻 × 2 招 × 蓄力 `_wind`／出手 `_go`，例：`boss_monolith_mv_jumpslam_wind` | 144 | `docs/sfx-inventory/bosses.md` 第十節 |
| 招式共用的落點 | `boss_common_slam`／`shock`／`ring` | 3 | 同上 |
| 11-23 之後新增、一直沒有素材的事件 | `boss_sandworm_dive_early`、`boss_salamander_emerge_warn`、`boss_colossus_salvo_warn`、`boss_nullifier_emp_charge`、`boss_pulsar_ring_charge` | 5 | 同上 |

- 提示詞、長度、變化數都在那兩份清單的表格裡（`scripts/sfx-make.py` 直接解析）；要改就改表格。
- 每個變化照舊產生 3 個候選、CLAP 評分挑最好的。
- **要新產生約 1,150 個候選，約 4 小時**（每個約 12 秒）。如果那台的 `tools/sfxgen/cand/` 沒有 11 月的舊候選，既有的 21 個槍聲鍵會全部重做，多約 0.5 小時。

## 二、步驟

1. **同步**：`git pull`。
2. **確認環境**（沒有的話先 `npm run sfx:setup`）：
   ```bash
   tools/sfxgen/venv/Scripts/python scripts/sfx-make.py list --keys=docs/sfx-keys/gunboss-1203.txt
   ```
   最後一行應該是「192 項」左右的數量；4 個循環音後面標「循環」。
3. **產生、評分、打包、試聽頁**（一個指令跑完；中斷會自己接著做，最多重試 20 次）：
   ```bash
   bash scripts/sfx-run-keys.sh docs/sfx-keys/gunboss-1203.txt
   ```
   - 進度：`tools/sfxgen/status.txt`（產生到第幾個、剩幾小時、顯示卡記憶體）。
   - 紀錄：`tools/sfxgen/gen-gunboss-1203.log`。
   - **同時只能跑一份**（`tools/sfxgen/gen.lock`）：不要同時開別的產生。
4. **試聽**：`tools/sfx-trial/pgunboss-1203.html`。特別注意：
   - **四個開火循環**（`gun_mg_loop`、`gun_gat_hvy_loop` 與兩個遠距離版）：要是連續、沒有停頓的連射聲，接縫聽不出來；不能是單發或斷斷續續。
   - **收尾**（`_tail`）：開頭是最後幾發，接著是轉管停下來的聲音和回音；不能是完整的一段連射。
   - **`gun_distant_*`**：要很悶、很小聲、聽得出是很遠的槍聲，不能像近距離。
   - **`gun_gl_far`**：11 月那版開頭幾乎沒聲音，這次多產生的要聽開頭有沒有聲音。
   - **Boss 的 `_wind`**：是「準備出招」的預兆（蓄力、液壓、引擎拉高），不能已經是爆炸或撞擊。
   - **Boss 的 `_go`**：要有位移（推進器、跳躍）＋攻擊的感覺；機獸的帶吼聲。
5. **重做不好的**（選做）：
   - 改那一列的英文提示詞。
   - 刪掉 `tools/sfxgen/cand/<鍵>/`。
   - 把要重做的鍵寫進一個新的清單（例如 `docs/sfx-keys/redo-1203.txt`），再 `bash scripts/sfx-run-keys.sh docs/sfx-keys/redo-1203.txt`。
   - 或者不改提示詞、只多產生候選：`tools/sfxgen/venv/Scripts/python scripts/sfx-make.py gen --keys=<清單> --extra=2`，再跑 `score`、`pack`、`page`。
6. **建置並提交**：
   ```bash
   npm run build
   git add src/assets/sfx3 dist/mech-cordon.html dist/model-library.html dist/lib
   git commit -m "自製音效：槍聲改良與 Boss 新招式（gunboss-1203）"
   git push
   ```
   - 推送前先 `git pull`。**`dist/` 有衝突時不要手動合併**：拿遠端的版本之後重新 `npm run build` 再提交（`dist/` 都是建置產物）。
   - Boss 的鍵在各自的群組包（`dist/lib/sfx3/boss_<種類>.js`、`beast_<獸>.js`），槍聲在共用包（`dist/lib/sfx3-assets.js`），建置時自動分好。

## 三、打包要知道的

- `pack` 會**刪掉同一個鍵原本的變化、從全部候選重新挑選並打包**；既有的 21 個槍聲鍵挑出來的可能和 11 月的不同。
- 響度：打包時一律對齊 −16 LUFS（循環 −23 LUFS），原本「對齊被取代的舊素材」的規則因為舊素材在 11-23 刪掉了，已經不起作用。**各武器之間的輕重由遊戲端自動補正**（`audio/audio.js` 的 `punchDb` 量每個素材最響的 0.1 秒，照 `audio/recipes.js` 的 `GUN_LOUD` 目標調整），所以素材本身不用手動調音量。

## 四、第二批：Boss 實測找到的缺口（42 個鍵，清單 `docs/sfx-keys/boss2-1203.txt`）

量測：36 隻 Boss 各在模擬器打 60 秒（20、40 秒時壓到第二、第三型態），記錄每個要播的專屬音效鍵有沒有素材、直接播了哪些共用舊鍵（`laserBig` 581 次、`charge` 239 次、`ui2` 46 次…）。寫在 `docs/sfx-inventory/bosses.md` 第十一節：

| 類別 | 鍵 | 數量 |
| --- | --- | --- |
| 程式早就呼叫、一直沒有素材 | ARCHON 的雷射蓄力／發射／橫掃／踏擊、TETRARCH 的突進／踏擊、MONOLITH 的雷射三項、機獸的莢艙（獅型、劍齒虎）、熊的榴彈砲、猛禽的導彈與抓投 | 14 |
| 每隻 Boss 自己的光束 `<前綴>_beam` | 15 隻（以前全部共用 `laserBig`） | 15 |
| 每隻 Boss 自己的能量環 `<前綴>_ring` | 11 隻 | 11 |
| 地雷 | `boss_common_mine_drop`、`boss_common_mine_trig`（以前是介面音 `ui2`） | 2 |

**跑法和第一批一樣**（可以在第一批跑完後接著跑，或兩份清單合成一份；**不要同時跑兩份**）：

```bash
bash scripts/sfx-run-keys.sh docs/sfx-keys/boss2-1203.txt
```

約 258 個候選、50 分鐘；試聽頁 `tools/sfx-trial/pboss2-1203.html`。`_beam` 要是持續的光束（不是一發雷射槍），`_ring` 要是往外擴散的能量波，`mine_trig` 要是很急的嗶聲。之後一樣 `npm run build`、提交 `src/assets/sfx3` 與 `dist/`、推送。
