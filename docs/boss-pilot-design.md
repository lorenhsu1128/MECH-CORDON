# Boss 駕駛員、具名 AC 與戰鬥中的垃圾話

> 2026-12-04 使用者要求並定案：替 Boss 的駕駛員設計人設、立繪、對白與語音；所有敵方駕駛員在對戰時講垃圾話（含語音）。立繪與語音**一律用本機已有的環境離線產生，不下載新模型**。全部交給 Claude 決定、一路做到完；使用者可能在別台電腦接手，所以每一期的設計都先寫在這份文件。

## 0. 定案

| 項目          | 決定                                                                                                                                                                                                                                                       |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Boss 駕駛員   | **28 隻 Boss 全部有駕駛員**：KESTREL & BRANT 已有，新增 27 位。劇本裡寫成「舊時代自律兵器、被訊號吵醒」的也改成有人駕駛（第 2 節的說法）                                                                                                                   |
| 機獸 8 隻     | 維持**無人的清掃單位**（`docs/beast-script.md` 不動），新增一位遠端說話的「簽署者的監控者」CURATOR                                                                                                                                                         |
| 具名 AC 10 台 | LONGSHOT、BERSERKER、RAIN、BASTION、GRAVEL、DUSKWARD、HORNET、PILEDRIVER、VOLKER、DUELIST：**人設、聲音、立繪全做**                                                                                                                                        |
| 垃圾話        | 所有敵方駕駛員：一般敵兵三種聲音、宿敵 14 位、KESTREL & BRANT、Boss 駕駛員 27 位、CURATOR、具名 AC 10 位、宿敵系統升格的敵人（敵兵的聲音）。字幕條＋小頭像＋語音，**預設頻率「多」**，設定可以調整或關閉                                                   |
| 語音 LoRA     | 這台電腦沒有 `tools/voxcpm/src`（VoxCPM 原始碼裡的訓練腳本）：**自己寫訓練腳本**（conda 環境 `rubicon-voice` 的 voxcpm 2.0.3 內建 `voxcpm.training` 模組），每個新角色都訓練                                                                               |
| 產生環境      | 立繪：ComfyUI（`tools/comfyui/runtime`，NoobAI-XL＋絕區零 LoRA、Qwen-Image-Edit 2511、See-through、BiRefNet）；語音：`C:\Users\LOREN\miniconda3\envs\rubicon-voice`（VoxCPM2、faster-whisper、WavLM 都在 `~/.cache/huggingface`）。一律 `HF_HUB_OFFLINE=1` |

新角色共 **38 位**（Boss 駕駛員 27＋CURATOR 1＋具名 AC 10）。

## 1. 分期

| 期  | 內容                                                                                                                   | 狀態               |
| --- | ---------------------------------------------------------------------------------------------------------------------- | ------------------ |
| 0   | 這份文件：劇本的改法、38 位的人設、程式、立繪、語音的設計                                                              | 完成               |
| 0.5 | 台詞：Boss 駕駛員的對白 `src/data/boss-lines.js`、垃圾話 `src/data/taunts.js`（第 5、6 節的規格）                      | 完成（2026-12-04） |
| 1   | 程式：說話者登記、Boss 對白的事件、垃圾話系統、字幕條＋小頭像、設定、多人；沒有語音時只顯示字幕。冒煙測試 `testTaunts` |                    |
| 2   | 立繪：38 位，照 `docs/portrait-qa-workflow.md`（零容忍、兩個獨立複查）                                                 |                    |
| 3   | 語音：LoRA 訓練腳本 → 38 個新聲音（中文專用＋日文）→ 收集台詞、翻譯日文 → 產生全部新台詞（含既有角色的垃圾話）         |                    |

每一期做完都 `npm run build`、相關的冒煙測試（`SMOKE_ONLY`、`SMOKE_JOBS=2`）、commit、pull、push。產圖、產語音、測試不同時跑；長的工作用脫離的程序（PowerShell `Start-Process` 執行 Git 的 `bash.exe`），Claude Code 的背景殼層在記憶體不足時會被停掉。

## 2. 劇本的改法：誰在駕駛 Boss

戰鬥內容（Boss 的機制、出擊、區段）完全不變，只加上「裡面有人」。原本的說法分三類處理：

1. **勢力派出的兵器**（劇本本來就是卡斯特隆、艾瑟立克、維爾威、聖域以外的勢力在用）：直接加上駕駛員。
2. **研究所的兵器**（TETRARCH、MIRAGE、PULSAR、CERBERUS、SALAMANDER、DOPPEL）：駕駛員是艾瑟立克研究所的改造駕駛員或實驗體，和 SPECIMEN、你（R-07）同一條線。
3. **舊時代的自律兵器**（BASTILLE、SANDWORM、NULLIFIER、SERAPHIM、ARCHON、GANTRY、COLOSSUS、HEARTH、SOVEREIGN）：改成**簽署者的守門人**。
   - 簽署者把守衛和兵器一起封存，在駕駛艙裡沉睡。
   - ECHO 的訊號吵醒兵器的時候，也把他們一起吵醒了。
   - 他們的記憶和協定一起被保存，每個週期醒來的都是同一個人。他們記得你，你不記得他們。
   - 劇本的「自律兵器」「它自己醒了」照舊成立：外人看到的就是兵器自己動起來。台詞不用改，駕駛員的台詞補上「裡面有人」。
   - ARCHON 的正式名稱「自律型艦載機動兵器」是舊時代的型號；ECHO 的「它」改成「它（們）」不必要，照舊。

兩個特別的接點：

- **SOVEREIGN 的駕駛員 ALDOUS＝霍斯特的父親**。劇本：「我父親在那裡……每一個週期，他都會醒過來一次，然後按下同一個按鈕。」他就是方舟主權者的駕駛員，每個週期醒來一次，守著認證終端。c8s3 的霍斯特因此更痛。
- **DOPPEL 的駕駛員 R-07B＝你的複製品**（c6s2 薩奇：「原型和複製品，哪一個比較強？」）。主角不說話，複製品會說話——它羨慕你有名字。**主角不露臉的規則照舊**：R-07B 的立繪一律戴著全罩式頭盔／面罩。

第 3 周目的殘響 Boss（`echo: true`，ECHO-BASTILLE 等 8 隻）：駕駛員是同一位，但「好像見過你」，台詞另外一組（第 5 節的 `echo`）。

機獸照舊無人：CURATOR 透過清掃單位的感測器遠端說話。第 3 周目 ECHO 說出「牠們的武器從來沒有對準你的駕駛艙」，CURATOR 是知情的——他的台詞從頭到尾都在避開「傷害鑰匙」這件事（伏筆）。

## 3. 人設

**男角一律看起來年輕**（`docs/portrait-design.md`：臉是二十到三十出頭的動漫臉，年紀只表現在髮色、傷疤、服裝與神情）。說話方式一律**台灣口語**（垃圾話尤其要口語、短、有梗），日文版照角色的口吻翻。代表色是字幕條、通訊框的名字顏色；立繪的服裝用「黑白為底＋代表色」（和既有宿敵相同的規則）。

### 3.1 Boss 駕駛員（27 位）

| 說話者 id  | 名字     | 機體（Boss）              | 出擊           | 來歷                                  | 性別 | 代表色  |
| ---------- | -------- | ------------------------- | -------------- | ------------------------------------- | ---- | ------- |
| `graves`   | GRAVES   | BASTILLE 砲兵陣地         | c1s1、c1y      | 守門人：舊時代的砲兵長                | 男   | #b08850 |
| `mole`     | MOLE     | SANDWORM 巨型鑽地蟲       | c1s2           | 守門人：深層鑽探駕駛員                | 女   | #a08060 |
| `vane`     | VANE     | HALBERD 電磁砲台          | c2s1、c4x、c2y | 卡斯特隆的長程砲手                    | 女   | #60a8ff |
| `rook`     | ROOK     | HELIOS 母艦直升機         | c2s2、c3x      | 獨立的空中運輸傭兵艦長                | 男   | #e0a040 |
| `trench`   | TRENCH   | BEHEMOTH 推土要塞         | c2s3a          | 艾瑟立克的工兵隊長                    | 女   | #d0c040 |
| `dispatch` | DISPATCH | IRON CITADEL 武裝列車     | c2s3b          | 卡斯特隆的列車長                      | 男   | #c05030 |
| `soot`     | SOOT     | CINDER 熔爐清掃機         | c2x            | 卡斯特隆的清理班長                    | 男   | #ff8040 |
| `hound`    | HOUND    | TETRARCH 巡邏用超大型四足 | c3s1           | 研究所的追捕者                        | 女   | #90b0c8 |
| `glass`    | GLASS    | MIRAGE 光學迷彩電戰機     | c3s2、c7x、c3y | 研究所的電子戰駕駛員                  | 男   | #b090ff |
| `halo`     | HALO     | PULSAR 脈衝刃翼           | c3s3、c6x      | 研究所的高速試驗駕駛員                | 女   | #f0f0ff |
| `weaver`   | WEAVER   | ARACHNE 多足要塞          | c4s1           | 掘骸者的工匠、SPIRE 的副手            | 女   | #c0a030 |
| `triad`    | TRIAD    | CERBERUS 三機合體         | c4s2           | 一個意識接三台機體的改造駕駛員        | 男   | #ff4060 |
| `snare`    | SNARE    | NULLIFIER 電磁狩獵機      | c4s3a、c5x     | 守門人：獵捕「不該存在的訊號」的獵手  | 男   | #40e0c0 |
| `verdict`  | VERDICT  | JUDGEMENT 衛星砲導引塔    | c4s3b、c4y     | 維爾威的衛星砲執行官                  | 男   | #ffd040 |
| `bulwark`  | BULWARK  | AEGIS 護盾指揮艦          | c5s1、c5y      | Reefhold 防衛艦隊的艦長               | 女   | #3080d0 |
| `overcast` | OVERCAST | LEVIATHAN 空中要塞        | c5s2a          | 卡斯特隆空中艦隊的提督                | 男   | #a0a8b8 |
| `fang`     | FANG     | VIPER 高速突擊機          | c5s2b、c8x     | 維爾威的王牌突擊駕駛                  | 女   | #40ff80 |
| `choir`    | CHOIR    | SERAPHIM 浮游砲指揮機     | c6s1           | 守門人：軌道站外環的守衛              | 女   | #e8e0ff |
| `r07b`     | R-07B    | DOPPEL 複製機甲           | c6s2、c6y      | 你的複製品（薩奇的實驗）              | 男   | #8090a0 |
| `sentinel` | SENTINEL | ARCHON 自律型艦載機動兵器 | c6s3           | 守門人：守著空王座的老衛兵            | 男   | #d0b060 |
| `temper`   | TEMPER   | ANVIL 鍛造巨人            | c7s1、c7y      | 卡斯特隆熔爐的鍛造師傅（KILN 的師父） | 男   | #ff6020 |
| `scald`    | SCALD    | SALAMANDER 熔岩潛龍       | c7s2           | 艾瑟立克的耐熱試驗駕駛員              | 女   | #ff4020 |
| `winch`    | WINCH    | GANTRY 船塢起重要塞       | c7s3           | 守門人：方舟的船塢長                  | 男   | #e0c060 |
| `salvo`    | SALVO    | COLOSSUS 主砲塔           | c8s1           | 守門人：方舟的砲術長（KEEL 的同袍）   | 女   | #ff6050 |
| `stoker`   | STOKER   | HEARTH 機關心臟           | c8s2、c8y      | 守門人：方舟的機關長                  | 男   | #ff9060 |
| `aldous`   | ALDOUS   | SOVEREIGN 方舟的主權者    | c8s3           | 守門人：霍斯特的父親                  | 男   | #f0d080 |
| `khan`     | KHAN     | MONOLITH 戰略級移動要塞   | c1x            | 荒野遊牧集團的首領                    | 男   | #c08040 |

每一位的個性、說話方式、外觀、聲線：

- **GRAVES**（BASTILLE）：和砲兵陣地一起封存的砲兵長，醒來還以為戰爭沒有結束，把 PROSPECTOR 的礦工隊當成敵軍轟掉了。一板一眼、講座標與射擊諸元、用軍隊的術語。口頭禪「射界淨空。」第 3 周目（ECHO-BASTILLE）開始懷疑「我到底在守什麼」。
  - 外觀：舊式軍帽、褪色的砲兵軍服、銅色勳章、單眼測距鏡、灰髮剃短、嚴肅的眼神。
  - 聲線：低沉的軍人腔、字字分明、帶命令口吻。
- **MOLE**（SANDWORM）：在地底和鑽地機神經相連太久的鑽探駕駛員，怕光、怕吵，說話斷斷續續、像野獸低語；把地面上的人叫「上面的」。ECHO 說「震動源是活的」就是她的心跳訊號。
  - 外觀：蒼白的皮膚、亂長的灰褐長髮、厚重的鑽探護目鏡推在額頭、脖子與手臂接著管線、破舊的連身工作服。
  - 聲線：沙啞的氣音、小聲、偶爾突然尖笑。
- **VANE**（HALBERD）：卡斯特隆奪下電磁砲台後派駐的長程砲手，冷靜、計算精準到偏執，會念風速、距離、充能百分比；c4x 她奉命把砲口對準被封鎖的發射台，自己也不知道為什麼。口頭禪「誤差零點三。」
  - 外觀：俐落的短髮、單邊瞄準目鏡、卡斯特隆的工業風制服＋藍色線條、手套上寫著數字。
  - 聲線：冷靜平穩的女中音、語速均勻。
- **ROOK**（HELIOS）：駕駛母艦直升機的獨立運輸傭兵，誰付錢就替誰飛——c2s2 依抉擇替艾瑟立克或卡斯特隆掩護，c3x 守著艾瑟立克「不存在」的觀測站。油腔滑調、愛講價、但答應的事一定做到。口頭禪「載貨不問貨。」
  - 外觀：飛行夾克、艦長帽歪戴、墨鏡掛在領口、鬍渣、嘴角叼著沒點的菸。
  - 聲線：慵懶帶笑的男中音、拖長尾音。
- **TRENCH**（BEHEMOTH）：替艾瑟立克在淹沒城區開路的工兵隊長，豪邁、話少、先撞再說；把推土要塞叫「大傢伙」。看不起只會開槍的傭兵。
  - 外觀：魁梧的女性、捲起袖子的工兵服、黃色安全帽、臉上有泥、手臂結實。
  - 聲線：粗獷宏亮的女聲、豪爽。
- **DISPATCH**（IRON CITADEL）：卡斯特隆補給線的列車長，準時狂，凡事以時刻表計算；被打到誤點會真的生氣。口頭禪「本列車準點發車。」
  - 外觀：鐵道制服、帽徽、白手套、懷錶鏈、一絲不苟的油頭。
  - 聲線：像車站廣播的清楚男聲、偶爾失控變得暴躁。
- **SOOT**（CINDER）：卡斯特隆的清理班長，奉命燒掉熔爐的紀錄——連困在裡面的工人一起。麻木、哼歌、把燒東西說成「打掃」。第 2 周目的 c2x 揭露他也是被命令的人。
  - 外觀：滿臉煤灰、防火面罩掛在脖子、焦黑的工作服、空洞的眼神、手裡轉著打火機。
  - 聲線：平板、懶散、帶著哼歌的節奏。
- **HOUND**（TETRARCH）：研究所派出的追捕者，任務是找回「逃走的實驗體」——她在冰原找的是你。冷冰冰、像在念搜索程序，偶爾露出對你的好奇。
  - 外觀：白色的研究所制服外套＋護具、冷灰色短髮、編號刺在頸側、無表情。
  - 聲線：平淡清冷的女聲、短句。
- **GLASS**（MIRAGE）：研究所的電子戰駕駛員，用你的資料做分身，愛玩心理戰，說話輕聲細語，會模仿別人的語氣（台詞裡偶爾學 ECHO 或委託方的口吻）。
  - 外觀：中性的美形男、半透明的面罩、光學迷彩披風、紫色眼睛、細長手指。
  - 聲線：輕柔、帶笑、耳語般。
- **HALO**（PULSAR）：研究所的高速試驗駕駛員，SPECIMEN 的同期，對「核心」有宗教般的狂熱，認為你是背叛者。c6x 她守著訊號的源頭。
  - 外觀：白髮、光環狀的頭部感應器、白色緊身駕駛服、狂熱的眼神。
  - 聲線：明亮但帶狂熱的女高音、會突然壓低。
- **WEAVER**（ARACHNE）：掘骸者的工匠、SPIRE 的副手，把多足要塞改裝成會走的家，尖酸、愛炫耀改裝成果，叫你「入侵者」。
  - 外觀：工具帶、多鏡片的工匠護目鏡、編成辮子的金棕色頭髮、拼湊的裝甲外套。
  - 聲線：尖細快速的女聲、愛嘲笑。
- **TRIAD**（CERBERUS）：一個意識同時接三台機體（α 近戰、β 狙擊、γ 修理）的改造駕駛員，自稱「我們」，三種語氣交替（台詞裡用 α／β／γ 的口吻：狂暴、冷靜、溫和）。分離時三台各說一句。
  - 外觀：左右眼不同色＋額頭一道接口、三色的駕駛服、表情不穩定。
  - 聲線：男中音，同一個聲音演三種情緒。
- **SNARE**（NULLIFIER）：守門人裡的獵手，專門獵捕「不該存在的訊號」——ECHO 的訊號、以及循著訊號來的你。冷酷專業、獵人口吻，把 EMP 封鎖叫「上套」。
  - 外觀：獵人風的長外套、綠色的電子護目鏡、銀灰色長髮綁起、手套上的線圈。
  - 聲線：低沉冷靜、慢條斯理。
- **VERDICT**（JUDGEMENT）：維爾威的衛星砲執行官，把燒掉外圍說成「宣判」，滿口程序正義與條文，官腔十足。
  - 外觀：維爾威的西裝式制服、金色領帶夾、整齊的頭髮、無框眼鏡、手持平板。
  - 聲線：清晰的官腔男聲、高高在上。
- **BULWARK**（AEGIS）：Reefhold 防衛艦隊的艦長，UNDERTOW 的姊姊，守著港口、驕傲、軍人式的禮節；c5s1 卡斯特隆上陸時她是擋在最前面的人。
  - 外觀：海軍風的艦長大衣、深藍色長髮、帽子上的珊瑚徽章、筆直的站姿。
  - 聲線：沉穩威嚴的女中音。
- **OVERCAST**（LEVIATHAN）：卡斯特隆空中艦隊的提督，傲慢，總是「從雲上看你們」，把地面上的人都當螞蟻。
  - 外觀：灰色的提督大衣、披風、高領、銀色肩章、冷淡的眼神、梳得整齊的銀髮。
  - 聲線：慢條斯理、輕蔑的男中音。
- **FANG**（VIPER）：維爾威的王牌突擊駕駛，速度狂、嘴賤、愛比賽；c5s2b 被派去獵殺避難船，c8x 守著方舟艦橋的空座位。口頭禪「太慢了啦！」
  - 外觀：綠色挑染的短髮、尖牙、飛行員連身服拉鍊拉到胸口、護目鏡。
  - 聲線：高亢、語速飛快、愛笑。
- **CHOIR**（SERAPHIM）：軌道站外環的守門人，把浮游砲叫「孩子們」，像修女一樣溫柔又冰冷，說話像祈禱。
  - 外觀：像修女頭巾的白色駕駛頭罩、閉著的眼睛（感應器在額頭）、白金色的長袍式駕駛服。
  - 聲線：溫柔空靈的女聲、像在唱詩。
- **R-07B**（DOPPEL）：薩奇的複製品實驗，用你每一次的組裝訓練出來的「你」。第一次說話的「你」：羨慕你有名字、想證明自己才是正本。第 3 周目（ECHO-DOPPEL）它知道自己只是被拿來比較的。
  - 外觀：**一律戴全罩式頭盔與面罩、看不到臉**（主角不露臉），灰白的駕駛服、胸口印著「R-07B」。
  - 聲線：年輕中性的男聲、平靜，情緒上來時會破音。
- **SENTINEL**（ARCHON）：守在軌道站中樞空王座前的老衛兵，忠誠到可悲：王座早就空了，他還在等命令。第 6 章「中樞是空的」由他說出口的一半。
  - 外觀：舊時代的儀仗兵裝甲、白髮、披風破損、長槍造型的徽章。
  - 聲線：莊重、緩慢、疲憊的男中音。
- **TEMPER**（ANVIL）：卡斯特隆熔爐的鍛造師傅、KILN 的師父，把機甲當作品，看你的機體像在打分數。口頭禪「鐵不會說謊。」
  - 外觀：皮圍裙、粗壯的手臂、短的紅褐髮、額頭綁著毛巾、眼角燙傷疤。
  - 聲線：粗厚溫實的男聲、像老師傅。
- **SCALD**（SALAMANDER）：艾瑟立克的耐熱試驗駕駛員，看過「上一個週期的你」的戰鬥紀錄，是你的狂熱粉絲兼觀察者，興奮、話多、一直要你「再多給我看一點」。
  - 外觀：紅色雙馬尾、耐熱駕駛服、手臂上貼滿資料標籤、燒焦的白袍披在肩上。
  - 聲線：高亢興奮的女聲。
- **WINCH**（GANTRY）：方舟的船塢長，任何人都不能阻止方舟起航。固執、像老工人，講船塢的規矩。
  - 外觀：工人頭巾、吊掛索具的背帶、粗糙的手、灰鬍渣、方舟的徽章。
  - 聲線：沙啞的老工人腔。
- **SALVO**（COLOSSUS）：方舟的砲術長、KEEL 的同袍，豪邁、愛唱軍歌、把主砲叫「老姑娘」。
  - 外觀：紅色短髮、砲術長的肩章、捲起的軍服袖子、耳罩掛在脖子。
  - 聲線：宏亮豪邁的女聲、愛大笑。
- **STOKER**（HEARTH）：方舟的機關長，把反應爐當成自己的心臟，溫和、疲憊，常說「它在跳」。第 3 周目（ECHO-HEARTH）他知道按鈕的另一頭是誰。
  - 外觀：煤灰的機關服、厚手套、溫和的眼神、深色捲髮、胸前掛著心跳計般的儀表。
  - 聲線：溫和低沉、慢。
- **ALDOUS**（SOVEREIGN）：霍斯特的父親，簽署者的後代，每個週期醒來一次，按下同一個按鈕。平靜、疲憊、像在背誦誓詞；只有聽到霍斯特的名字時會動搖。口頭禪「這是我們的約定。」
  - 外觀：和霍斯特相似的輪廓（霍斯特的立繪是參考）、深色的禮服式駕駛服、白髮、蒼白、深陷的眼睛。
  - 聲線：低沉、平靜、蒼老感（但臉年輕）。
- **KHAN**（MONOLITH）：荒野遊牧集團的首領，移動要塞是他們的家。c1x 艾瑟立克失蹤的調查隊在他那裡——他說是「收留」。豪邁、講義氣、講荒野的規矩。
  - 外觀：毛皮披肩、編髮、臉上的部族彩繪、拼裝的護甲、大笑的表情。
  - 聲線：粗獷豪邁的男中低音。

### 3.2 CURATOR（機獸的監控者）

- `curator`，CURATOR，女，代表色 #b0e8d0。簽署者派出的監控者，透過清掃單位的感測器遠端看你，像在寫觀察紀錄（和薩奇的「有意思」不同：她是「記錄在案」），禮貌、居高臨下。知道清掃單位的武器不會對準你的駕駛艙——她的台詞一直繞開這件事。
- 外觀：全像投影的半透明身影、面紗、資料環繞的白色長服、淡綠色的眼睛。
- 聲線：清冷禮貌的女聲、像在念紀錄。
- 出現：8 隻機獸的 Boss 對白（`boss-lines.js` 的 `beast_*`）與垃圾話；不搶 `docs/beast-script.md` 既有的委託方通訊——放在既有通訊之後、Boss 戰鬥中。

### 3.3 具名 AC（10 位）

`AC_ROSTER` 的 10 台（自由出擊與主線等級 4 起的具名 AC），說話者 id 加 `ac_` 前綴：

| 說話者 id       | 名字       | 打法       | 人設                                 | 性別 | 代表色  |
| --------------- | ---------- | ---------- | ------------------------------------ | ---- | ------- |
| `ac_longshot`   | LONGSHOT   | 狙擊型     | 冷靜的老狙擊手，數數、「一發就夠。」 | 男   | #a0c0e0 |
| `ac_berserker`  | BERSERKER  | 突擊型     | 狂笑的戰鬥狂，越打越興奮             | 女   | #ff3030 |
| `ac_rain`       | RAIN       | 導彈型     | 憂鬱的詩人，把導彈齊射叫「下雨」     | 男   | #7090c0 |
| `ac_bastion`    | BASTION    | 重裝戰車   | 頑固的老兵，「我不會退。」           | 男   | #8a8a70 |
| `ac_gravel`     | GRAVEL     | 雙霰彈     | 粗魯的近距打手，喜歡貼臉             | 女   | #b0a080 |
| `ac_duskward`   | DUSKWARD   | 三雷射     | 優雅的貴族式傭兵，談吐講究           | 男   | #c080c0 |
| `ac_hornet`     | HORNET     | 高機動騷擾 | 吵鬧的小鬼，嗡嗡嗡、愛挑釁           | 女   | #ffd020 |
| `ac_piledriver` | PILEDRIVER | 打樁機＋盾 | 工地大叔，喊打樁口號                 | 男   | #e08030 |
| `ac_volker`     | VOLKER     | 重砲台     | 嚴謹的砲兵工程師，講規格與數據       | 男   | #6080a0 |
| `ac_duelist`    | DUELIST    | 雙刀       | 講究禮儀的劍士，對決前行禮           | 女   | #e0e0e0 |

外觀：照打法的駕駛服＋代表色（LONGSHOT 的狙擊兜帽、BERSERKER 的亂髮與傷疤、RAIN 的雨衣、BASTION 的厚重戰車兵服、GRAVEL 的拳套、DUSKWARD 的燕尾服式駕駛服、HORNET 的條紋連身服、PILEDRIVER 的工地安全帽、VOLKER 的工程眼鏡、DUELIST 的劍士外套）。聲線照人設（第 7 節寫進 `voice_cast.json`）。

## 4. 程式（第 1 期）

### 4.1 說話者

- `src/data/story.js` 的 `SPEAKERS` 加 38 位（name、color、mark、note）。
- `src/data/pilots.js`（新）：
  - `BOSS_PILOT[種類]`＝說話者 id（Boss 的種類照 `boss3Key()`：kind，沒有 kind 的用名稱開頭 MONOLITH／TETRARCH／ARCHON；HELIOS 是 `heli`、HALBERD 是 `railgun`；機獸 `beast_<獸>`＝`curator`）。
  - `ACE_PILOT[ACES 的鍵]`＝宿敵的說話者 id（`rust`→OXIDE…，和 `SPEAKERS` 相同的 id）。
  - `AC_PILOT[AC_ROSTER 的鍵]`＝`ac_<鍵>`。
  - `pilotOf(e)`：實體 → 說話者 id（Boss／Boss 的部位 → 本體的駕駛員；雙機小隊依名稱 KESTREL／BRANT；宿敵；具名 AC；宿敵系統升格的敵人 → `nem`；一般敵兵 → 敵兵的聲音 `GRUNTS[id % 3]`；沒有駕駛員的（無人機、砲塔、支援類、`flying` 的雜兵）→ null）。
- `src/data/voice.js` 的 `CAST_IDS` 加 38 位（有語音才加；第 3 期）。

### 4.2 Boss 駕駛員的對白（通訊框，有立繪與語音）

- 資料 `src/data/boss-lines.js`：`BOSS_LINES[種類]`＝`{ pilot, intro, half, p3, big, stag, down, win, sid: { <出擊>: { 事件: 句子… } }, echo: { 事件: 句子… } }`；每個事件是句子陣列（依序播），`sid` 覆寫那個出擊、`echo` 是第 3 周目的殘響版、`free` 是自由出擊（沒寫時用基本的）。
- 事件與時機（`game/boss-talk.js`，新 mixin）：
  - `intro`：Boss 第一次出現（各端自己顯示 WARNING 橫幅之後 1.5 秒）。
  - `half`：AP 剩一半（原本的 `bossHalf` 委託方通訊之後）。
  - `p3`：進入最後型態（`bossPhaseShift` 到 3）。
  - `big`：第一次放大招（刁鑽度的 `tierTick` 開始蓄力；沒有刁鑽度時最終型態的專屬招式）。
  - `stag`：第一次被打出失衡。
  - `down`：被擊破（擊破的慢動作期間）。
  - `win`：擊倒玩家（失敗畫面的 `#cfComm` 之前，主線；自由出擊在結果畫面前的通訊框）。
  - 每個事件一場只講一次；委託方的通訊正在播時排在它後面（`commSay` 的佇列）。
- 主線與自由出擊都有；模擬器、靶場、實驗室、過場、測試（沒設 `g.bossTalkTest`）不講。
- 多人：房主判斷時機，以事件 `btalk`（種類、事件、句子的索引）送給客機，各端自己播。

### 4.3 垃圾話（字幕條＋小頭像＋語音）

- 資料 `src/data/taunts.js`：
  - `TAUNT_EV`＝事件的定義（優先度、這個事件自己的冷卻）。
  - `TAUNTS[說話者]`＝`{ 事件: [3 句] }`；一般敵兵的垃圾話放在 `TAUNTS.grunt`（三個敵兵的聲音都唸，和 `BARKS` 一樣）。
  - 宿敵系統升格的敵人用 `TAUNTS.nem`（敵兵的聲音，句子不帶名字）。
- 事件（14 種）：

| 事件       | 時機                                                        | 說的人               |
| ---------- | ----------------------------------------------------------- | -------------------- |
| `open`     | 第一次進入交戰（`senseHit`／察覺量表滿，Boss＝開打後 6 秒） | 自己                 |
| `hitP`     | 打中玩家、一下超過玩家最大 AP 的 8%                         | 打的人               |
| `pLow`     | 玩家的 AP 第一次掉到 30% 以下                               | 最近的有駕駛員的敵人 |
| `pStag`    | 玩家被打出失衡                                              | 打的人               |
| `dodge`    | 玩家完美 QB 閃過、或閃過它的大招                            | 被閃的人             |
| `hurt`     | 自己一下被打掉最大 AP 的 12% 以上                           | 自己                 |
| `stag`     | 自己被打出失衡                                              | 自己                 |
| `low`      | 自己的 AP 第一次掉到 30% 以下                               | 自己                 |
| `allyDown` | 玩家擊破了它的同伴（40 m 內）                               | 最近的               |
| `melee`    | 玩家的近戰打中它                                            | 自己                 |
| `far`      | 玩家離開它的射程或躲在掩體後 6 秒以上                       | 自己                 |
| `miss`     | 它連續 8 發沒打中                                           | 自己                 |
| `kill`     | 擊倒玩家                                                    | 打的人               |
| `down`     | 被擊破（遺言，很短）                                        | 自己                 |

- 一般敵兵的事件：原本的 `BARKS`（spot、search、attack、hurt、allyDown、cmdDown）照舊，再加 `hitP`、`pLow`、`pStag`、`dodge`、`melee`、`kill`、`down`（`TAUNTS.grunt`，每個 10 句）。
- **頻率**（設定「敵人的垃圾話」`ctrl.taunt`：`many` 多＝預設／`mid` 中／`few` 少／`off` 關閉）：

| 設定 | 全場的間隔                                                               | 同一個說話者 | 說明 |
| ---- | ------------------------------------------------------------------------ | ------------ | ---- |
| many | 4 秒                                                                     | 10 秒        | 預設 |
| mid  | 8 秒                                                                     | 15 秒        |      |
| few  | 只有優先事件（`kill`、`pStag`、`dodge`、`stag`、`down`、`open` 的 Boss） | 20 秒        |      |
| off  | 不講（一般敵兵的 `BARKS` 照設定「敵兵的喊話」）                          |              |      |

優先事件（`kill`、`down`、`stag`、`pStag`）可以插隊（全場間隔減半）；同一個時間只有一個人在講（字幕條一次一句）。Boss 的對白（4.2）播放中不講垃圾話。

- 顯示：系統提示與敵兵喊話共用的字幕條 `#subBar`，加上說話者的小頭像（`render/portraits.js` 的立繪縮成頭像；還沒有立繪的角色用代表色的徽章＋名字縮寫 `mark`）、名字顏色＝代表色。
- 語音：鍵＝`<說話者>/t_<事件><編號>`（一般敵兵 `grunt<n>/t_<事件><編號>`），在說話者的位置播（`SFX.bark` 的 NET_FNS 機制：房主決定，客機照自己的距離重播並顯示字幕）。沒有語音檔時只顯示字幕（字數 × 0.13 秒，最少 1.6 秒）。Boss、具名 AC、宿敵的垃圾話不受距離限制（他們是用無線電對你喊的）。
- 多人：垃圾話針對「被打的玩家」的事件（`hitP`、`pLow`、`pStag`、`dodge`、`kill`、`melee`）只在那位玩家的畫面顯示（事件帶目標 slot），其他事件全員都看得到。
- 不講的時候：PvP、模擬器以外的練習（實驗室、靶場、教學）、過場、地圖預覽器；測試環境預設 `taunt: 'off'`（`testTaunts` 打開）。

### 4.5 既有角色的對戰台詞（2026-12-07）

使用者要求既有的 31 個聲音也有對戰時的垃圾話與語音。對照之後：

- 已經有的：宿敵 16 位（OXIDE、SIROCCO…、KESTREL＝iguazu、BRANT＝volta）、一般敵兵（grunt1～3 唸 `TAUNTS.grunt`、宿敵系統的 `nem`）。
- **教官 INSTRUCTOR**：模擬器的考核裡是敵人 → `pilotOf` 認名字 `INSTRUCTOR`，一般的 14 種事件（`data/taunts-ext.js` 的 `TAUNTS_EXT`，併進 `TAUNTS`），口吻是考官（被打中也是指導、擊破玩家＝不合格、被擊破＝合格）。
- **僚機 BASALT／WREN**：站在玩家這邊，另一組事件 `WING_TAUNT_EV`（open 開打、kill 僚機擊破、hitE 僚機打出大傷害、pKill 玩家擊破、hurt、stag、low、pLow 玩家 AP 見底、bStag 玩家把 Boss 打出失衡），台詞 `TAUNTS_WING`，鍵＝`w_<事件><編號>`（`game/taunts.js` 的 `wingSay`／`wingTauntTick`／`wingKillSay`，在 `tauntTick` 結尾；倒地時不講；頻率與間隔和敵人的共用）。
- 委託方（霍斯特、薩奇、派克、諾拉、米拉）、ECHO 的兩個聲音、旁白、軌道站不上場打，沒有對戰台詞。
- 日文：`tools/voice-ja-todo/batch5`（`merge.mjs` 合併）。語音由第 3 期的批次最後一步產生（既有聲音沒有 mp3 的句子）。

### 4.4 冒煙測試 `testTaunts`

- 每種事件都觸發得到、選到正確的說話者（Boss→駕駛員、宿敵、具名 AC、一般敵兵、宿敵系統、無人機不講）。
- 頻率設定的間隔、優先事件插隊、Boss 對白播放中不講垃圾話。
- 字幕條的小頭像與名字顏色、沒有語音時的顯示時間。
- Boss 對白：intro／half／p3／down 依序、一場只一次、`sid` 與 `echo` 的版本、多人的 `btalk`。
- 新增說話者都有 `SPEAKERS` 的項目、`TAUNTS` 每位 14 種事件都有 3 句、`BOSS_LINES` 28 種＋8 隻機獸都有 intro／down。

## 5. 台詞的規格（第 0.5 期）

- **台灣口語**；垃圾話一句 4～18 個字，要有角色個性、不重複別人的梗；不罵髒字（可以嗆、可以損）。
- 宿敵、KESTREL & BRANT 的垃圾話要接他們和你的恩怨（`docs/story-script.md` 第三節的表）。
- Boss 對白：`intro` 2～3 句、其他事件 1～2 句；`sid` 只覆寫劇情上需要的出擊（重複出現的 Boss 每一次處境不同）；`echo` 寫第 3 周目「好像見過你」的版本；`free` 寫自由出擊的通用版（不提劇情）。
- 不能透露玩家還不該知道的真相：第 1 周目的守門人只說「我們在守」，不說協定；ALDOUS 在 c8s3 之前不出現。
- 語音的情境（`voice-lines.js` 的 `k`）：Boss 對白＝`comm`，垃圾話＝`bark`（`shout`／`low` 依事件：`kill`、`hitP`、`open` 是 shout，`low`、`down` 是 low）；表情（`data/line-expr.js`）照事件：`kill`／`pStag` 得意、`hurt`／`stag` 痛苦、`low`／`down` 慌張或平靜（依角色）。

## 6. 立繪（第 2 期）

- 照 `docs/portrait-design.md` 與 `docs/portrait-qa-workflow.md`：設定卡 `src/assets/characters/<id>/card.json`（`look.zh` 的人設、臉、髮型、服裝，第 3 節的外觀展開）→ 主圖 8 張候選（**由 Claude 挑**）→ 標框 → 表情（共用的 13 個＋每位 2 個專屬 `extraExprs`）→ 眨眼與嘴型 → 量測與看圖品管（零容忍、兩個獨立複查）→ 發佈 WebP。一個姿勢（`poses` 1 個；Boss 駕駛員與具名 AC 都只做一個姿勢）。
- 用命令列 `scripts/studio.js`（不開網頁），ComfyUI 以 `npm run comfy` 啟動前設 `HF_HUB_OFFLINE=1`（`scripts/comfy-start.js` 補上：模型下載過就離線）。
- 順序：依出場的章節（GRAVES → MOLE → VANE → …），再 CURATOR，最後具名 AC。
- 估計：RTX 4070 一位約 1.5～2 小時（5090 的 2～3 倍），38 位約 60～75 小時；用脫離的程序一位接一位跑，每完成一位提交一次（`src/assets/characters/<id>/`＋`dist/lib/portraits/<id>.js`）。
- R-07B 一律戴全罩式頭盔；ALDOUS 參考霍斯特的立繪（`refs`）。

## 7. 語音（第 3 期）

### 7.1 LoRA 訓練腳本（取代缺少的 `train_voxcpm_finetune.py`）

- `scripts/voice-lora-train.py`（新）：照 `voice-lora.py` 原本傳給 `train_voxcpm_finetune.py` 的設定檔（YAML：資料清單、r 32、alpha 32、步數、學習率、輸出資料夾），用 voxcpm 2.0.3 的 `voxcpm.training`（`config`、`data`、`packers`、`accelerator`、`state`）與 `voxcpm.model` 自己組訓練迴圈；輸出和原本相同的 `lora_weights.safetensors`＋`lora_config.json`，`voice-gen.py` 照舊讀得到。
- `voice-lora.py` 的 `train` 步驟：`tools/voxcpm/src` 不存在時改呼叫 `scripts/voice-lora-train.py`。
- 先用一個既有的角色（例：`kiln`）重新訓練，和 `tools/voice-lora/zh/kiln` 的 `eval.json` 比聲紋相似度，確認腳本正確再訓練新角色。

### 7.2 選角與產生

- `scripts/voice_cast.json` 加 38 位：`g`、`ref`、`desc`（日文：日本動畫配音員的演技）、`style`、`zh`（中文專用：自然的台灣國語、華語動畫配音員的演技、`f0` 音高範圍），照第 3 節的聲線；**照立繪定稿後再寫**（現有的語音是照立繪重新選角的）。
- 每位：`voice-lora.py --voice=<id> --zh`（聲音設計 → 訓練資料 → 訓練 → 比較），日文 `--voice=<id>`。
- `scripts/voice-lines.js` 加兩個來源：`data/boss-lines.js`（`comm`）與 `data/taunts.js`（`bark`，鍵＝`t_<事件><編號>`；一般敵兵與 `nem` 收在 `grunt1～3`）。
- 日文：新台詞翻譯進 `src/assets/voice/lines-ja.json`（英文名字寫成片假名、`@yomi` 補讀音）。
- `voice-gen.py --v3`（中文）與 `--v3 --lang ja` 產生新聲音的全部台詞＋既有角色新增的垃圾話。開始前先試跑 20 句量速度，再估總時間。
- 估計數量：垃圾話 54 位 × 14 種 × 3 句＋一般敵兵 7 種 × 10 句 × 3 個聲音 ≈ 2,500 句，Boss 對白約 500 句；中日兩種約 6,000 段。
- 記憶體：語音產生吃 16～21 GB，不和產圖、測試一起跑。

## 8. 進度紀錄

### 第 0.5 期：台詞（2026-12-04）

- 檔案：
  - Boss 對白：`src/data/boss-lines-a.js`（前半 15 種）、`boss-lines-b.js`（後半 13 種＋8 隻機獸），由 `boss-lines.js` 合併並依出擊／抉擇／周目挑句子（`bossLines`）。
  - 垃圾話：`taunts-boss-a.js`、`taunts-boss-b.js`（Boss 駕駛員與 CURATOR）、`taunts-ace.js`（宿敵 14＋KESTREL & BRANT）、`taunts-ac.js`（具名 AC、`grunt`、`nem`），由 `taunts.js` 合併。
- 數量：垃圾話 56 位、2,380 句；Boss 對白（含覆寫的版本）584 句。台詞收集（`node scripts/voice-lines.js`）之後全部 4,904 句。
- 決定：
  - TRIAD 的三句依序是 α 狂暴／β 冷靜／γ 溫和的語氣，句子前面不加記號（語音會唸出來）。
  - 宿敵系統升格的敵人叫玩家「傭兵」（`nemesis.js` 舊的 `NEM_LINES` 叫 KEYSTONE，沒改）。
  - 守門人「記得你」的伏筆只到「又是你」「你好像來過」的程度；CURATOR 從第 1 章到第 7 章逐漸露出「不傷駕駛艙」。
  - 雙機小隊的 `pilot` 寫 `iguazu`，台詞一律 `['iguazu'|'volta', …]` 兩人輪流；SOVEREIGN 的對白有霍斯特（`castron`）插話；CURATOR 第一次出現（c1b）有 ECHO 插話。

### 第 1 期：程式（2026-12-04）

- `src/data/pilots.js`：新說話者 38 位（併進 `SPEAKERS`）、Boss 種類 → 駕駛員、`pilotOf(e)`：
  - 以名稱認宿敵、具名 AC、雙機小隊；`boss3Key` 認 Boss；`nemId`＝宿敵系統；有腳的雜兵＝敵兵。
- `src/game/taunts.js`：
  - `tauntTick`（主迴圈的 `aiDirectorTick` 之後，房主／單機）每格看玩家與敵人的狀態；`tauntSay` 決定誰講與頻率。
  - `tauntPlay`（`SFX.barkSrc` 收到含「|」的鍵時）播放與字幕。
  - Boss 對白：`bossTalkTick`／`bossTalk`（通訊框的佇列，播放中不講垃圾話），客機收 `btalk` 事件。
- 掛勾：`MechEntity.takeDamage`（玩家的近戰 → `melee`）、`pqbCheck`（完美 QB → `dodge`）；`clearMission` 清 Boss 對白的狀態；字幕條 `subBar` 多一個指定名字的參數（宿敵系統的名字）。
- 設定「敵人的垃圾話」`ctrl.taunt`（設定畫面的語音，敵兵的無線電喊話下面）。
- `NET_VERSION` 11.69。
- 語音工具：`scripts/voice-lines.js` 收 Boss 對白（`comm`）與垃圾話（`shout`／`low`／`taunt`），`voice-gen.py` 的語氣多一個 `taunt`。
- 新角色在有語音之前只顯示字幕：`tauntPlay` 看 `voiceFolder`，不在 `CAST_IDS` 的不載入語音包。第 3 期產生語音後，把 38 位加進 `data/voice.js` 的 `CAST_IDS`。

### 第 2 期：立繪（進行中）

- 批次腳本 `scripts/pilot-portraits/`：
  - `looks.mjs`：38 位的外觀設定卡、Danbooru 標籤、招牌表情。
  - `stage-a.mjs`：建立角色卡、主圖候選 8 張、總表。
  - `stage-b.mjs`：照 `picks.txt` 設主圖 → `auto --restart-comfy` → `qa`。
  - `picks.txt`：Claude 挑的主圖編號。
- RTX 4070：主圖 8 張約 75 秒。
- **這台沒有自動標框的偵測模型**（立繪工房的 `MCFaceBoxes` 第一次用到時從 Hugging Face 下載 deepghs 的 YOLO；舊的立繪在別台做，這台從沒下載過；不下載新模型）：臉、眼睛、嘴的框照 `char <id> sheet grid` 的格線圖人工量，寫在 `scripts/pilot-portraits/boxes.txt`（第 5 欄起是 `char <id> flag` 的參數：眼鏡、張嘴的底圖、不眨眼、保留區），`stage-b.mjs` 在自動完成之前以 `char <id> box` 寫進角色卡（有框時自動完成不再自動標框）。
- 自動完成的 `--restart-comfy` 在這台會 fetch failed（`comfy-restart.ps1` 在舊的 ComfyUI 還沒完全結束時就判斷已啟動），`stage-b.mjs` 改成自己關掉、等埠關了再啟動、連續三次回應才開始。
- **記憶體**（32 GB 的電腦）：Qwen-Image-Edit（Q4 約 12 GB）＋文字編碼器（約 8 GB）＋NoobAI 放不進 12 GB 的顯示卡，ComfyUI 吃到約 18 GB 主記憶體；這台不開 ComfyUI 時可用約 19 GB（系統的提交量本來就有約 90 GB），所以產圖時可用只剩 1 GB 左右，第一次產表情時 ComfyUI 掛過一次。`stage-b.mjs` 預設以 `COMFY_EXTRA_ARGS="--cache-none --disable-pinned-memory"`（顯示卡記憶體：每一位做到約 70% 時會 `OutOfMemoryError` 一次（SOOT 68%、HOUND 77%、GLASS 70%、HALO 77%；爆的當下 ComfyUI 自己只佔 7.5～9.3 GB），是每張圖重新載入模型時留下沒還的顯示卡記憶體、約 45 張累積到上限；試過 `--reserve-vram 1`／`2.5` 都沒用、只是變慢，所以不保留，交給批次的重試：重開 ComfyUI、自動完成從進度接著做，一位只多約 1 分鐘） 啟動 ComfyUI（`scripts/comfy-start.js`；`--fast-disk` 試過會讓 KSampler 直接當掉，拿掉了；`--cache-none`＝節點的結果用完就丟，文字編碼器不會一直和 Qwen 一起留在主記憶體，代價是每張圖從磁碟重讀模型）。2026-12-04 做到第 6 位時整台電腦卡死一次（之前用 `--cache-ram 6 8`，可用記憶體長時間只剩約 1 GB），所以 `stage-b.mjs` 另外開記憶體看守 `mem-guard.mjs`：可用記憶體低於 2500 MB 叫 ComfyUI 清快取（`/free`）、連續 60 秒低於 600 MB 或連續兩次低於 150 MB 直接關掉 ComfyUI（批次重開、自動完成從進度接著做；紀錄 `tools/charwork/_memguard.log`）。每張圖開始、模型初始化時有幾秒會掉到 300～500 MB，撐得過去，所以看持續的時間。另外標框與自動完成要透過遊戲的區網伺服器寫檔：重開機後要先開 `node server.js`（批次沒看到 `/health` 時會等）。產圖時不要跑其他重的東西。
- **第二段完成**（2026-12-06）：37 位的表情、眨眼、嘴型全部做完並發佈；R-07B 只有主圖＋招牌表情「面罩發亮」（共用表情與影格 `baseExprs`／`frames` 是空的；「歪頭」三輪都在面罩下長出臉或頭髮，拿掉）。
- **第三段：品管後重做**（`scripts/pilot-portraits/stage-c.mjs`、`qa-plan.json`、`qa-redo.txt`）：自動完成的量測 1613 格都說合格，但放大總表給兩個獨立複查看（每組 9～10 位、順序與倒序各一個）列出 381 格（聯集）。系統性的根源與修法：
  - 底圖本來就閉眼的表情（vigil、flinch、hum、bow、respect、heave…）的半閉眼反而睜開、虹膜變色 → `noBlink`；帶眼淚的 sad／grief 閉眼時淚會被抹掉 → 也 `noBlink`。
  - GRAVES 的單眼鏡被當成眼鏡（`card.glasses`），閉眼時兩眼都畫上鏡框；VANE 的瞄準目鏡、TRIAD 的異色瞳、ROOK 的菸、KHAN 的彩繪在表情或影格裡不見 → 立繪工房多一個整個角色都帶的保留指示 `pose.keepAll`（表情底圖與影格都帶），GRAVES 的 `glasses` 改成 false。
  - CHOIR（一直閉眼）的生氣、驚訝等表情底圖睜開眼 → 只給那張表情底圖的指示 `ex[表情].keepBase`；大笑類（KHAN laugh_big、TEMPER roar_laugh、CHOIR laugh）整張臉移位、框對不上 → `keepBase` 要求頭的位置不變，重產。
  - HALO、TRIAD、WEAVER 的張嘴超出表情的嘴框、邊緣切成方塊 → 嘴框放大（`mbWide`）。
  - 「m3 比 m2 小」不是瑕疵：m3 是圓口，自動完成依改變量排 m1 最小、m2 最大、m3 中間。
  - 流程：`flags` → `bases`（35 張表情底圖各產 3 張候選，看過再選，寫 `qa-bases.txt`）→ `frames`（拿掉不合格格子的選定、自動完成重做）→ 重做的格子再給兩個複查看，還不行就略過。
  - **第三段完成**（2026-12-07）：重做的格子分 4 組給兩個複查看，略過 242 格；複查說不合格的新底圖 7 張（GRAVEL smash 的脖子紅痕、DISPATCH fury 臉上的裂紋、GRAVES bark 的嘴糊與 salute 的黑鏡片、CHOIR surprised 的灰點、ROOK surprised 的菸浮在嘴外、TRIAD sad 的寫實亮光唇）在 `keepBase` 補上指示後重產（`qa-bases.txt` 最後 7 行），影格重做、再複查，又略過 22 格。略過的格子全部列在 `scripts/pilot-portraits/qa2-skip.txt`（共 264 格；略過的影格在遊戲裡退回底圖，不眨眼或不換嘴型）。37 位重新發佈，`lib/portraits` 第一次包含新角色。
  - 這一輪看到的規律（之後產新角色時先在 `keepAll`／`keepBase` 寫好）：Qwen 補閉眼時常留下原本眼白的白色弧線殘影（e2 最多）、補嘴時常長出寫實的亮光唇或多一排牙、帶泥漬的臉（TRENCH）每張嘴型都多長泥點、單眼鏡與目鏡片容易被換成別的圖案。
- 特例：R-07B 戴全罩頭盔沒有臉，不跑自動完成；CHOIR 一直閉著眼睛（招牌表情「睜眼」以外不眨眼）；SCALD、SALVO、BERSERKER、HORNET 的主圖是張著嘴（`--open=neutral`）。
- 這台只有 Windows 內建的 PowerShell 5.1：`scripts/comfy-restart.ps1` 改成有 BOM 的 UTF-8，5.1 才讀得懂中文註解（自動完成的 `--restart-comfy` 用它）。`scripts/comfy-start.js` 在 See-through 的模型下載過時設 `HF_HUB_OFFLINE=1`。

### 第 3 期：語音的準備（2026-12-04）

- `scripts/voice-lora-train.py` 在 RTX 4070（12 GB）試跑：霍斯特現有的 40 句、30 步、batch 2×累加 2，9.5 分鐘；顯示卡用到 11.9 GB（第 5 步之後每步約 17～22 秒，溢到共用記憶體），loss 0.79～0.85，存出 384 個 LoRA 權重；`tools/voxcpm/test/load_test.py` 照 `voice-gen.py` 的方式讀進來、產生得出聲音（4.6 秒）。試跑的資料與腳本在 gitignore 的 `tools/voxcpm/test/`（`prep.py` 產生）。
- 原本的設定（600 步、batch 4×累加 4）在 12 GB 的卡上一位要 7 小時左右，38 位不可行；既有角色的比較（`tools/voice-lora/zh/*/eval.json`）顯示 LoRA 對平均聲紋相似度幾乎沒差（KILN 0.8915 → 0.8922），主要是把最差的句子拉高。所以這台用 `voice-lora.py --batch=1 --accum=8 --iters=150`（約 1,200 個樣本、十幾個 epoch），新增的參數預設照舊（32 GB 的卡）。
- 新台詞的日文：`tools/voice-ja-todo/`（四批的原文與譯文、`merge.mjs` 合併進 `lines-ja.json`，順便改的：BRANT 的「她從背後咬」→「他」、ECHO 的「どの企業の回線」→「どの勢力の回線」、WINCH 的船塢用語讀音）。
