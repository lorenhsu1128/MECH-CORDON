# 新台詞的日文翻譯（docs/boss-pilot-design.md 第 7 節）

`batchN.json`＝`{ 說話者: { 鍵: { t 中文台詞, k 情境, e 表情 } } }`，翻成 `batchN.ja.json`＝`{ 說話者: { 鍵: "日文" } }`，之後併進 `src/assets/voice/lines-ja.json`（鍵相同）。

## 寫法

- `lines-ja.json` 是**唸給 TTS 的寫法**：英文字母一律寫成片假名（字幕顯示時由 `data/voice.js` 的 `JA_DISP` 換回少數縮寫）。專有名詞先 grep `src/assets/voice/lines-ja.json` 看既有的寫法（例：卡斯特隆＝キャストロン、艾瑟立克＝エセリック、維爾威＝ヴィアウェル、聖域＝聖域、OXIDE＝オキサイド、ECHO＝エコー、傭兵＝傭兵）。
- 語氣照角色（`docs/boss-pilot-design.md` 第 3 節的人設、`scripts/voice_cast.json` 既有角色的描述）：日本動畫配音的口吻，第一人稱與語尾照個性（例：GRAVES 軍人口調、FANG 俏皮的「遅すぎ！」、CHOIR 修女般的敬語、TRIAD 三句依序 α 狂暴／β 冷靜／γ 溫和）。
- 垃圾話（鍵 `t_…`／`n_…`）要短、口語、有氣勢；Boss 對白（鍵 `h…`）照通訊的語氣。
- 「……」照原文保留；全形標點。

## 名字的片假名（新角色與 Boss，固定用這個）

| 英文 | 片假名 | 英文 | 片假名 |
| --- | --- | --- | --- |
| KHAN | カーン | GRAVES | グレイヴス |
| MOLE | モール | VANE | ヴェイン |
| ROOK | ルーク | TRENCH | トレンチ |
| DISPATCH | ディスパッチ | SOOT | スート |
| HOUND | ハウンド | GLASS | グラス |
| HALO | ヘイロー | WEAVER | ウィーヴァー |
| TRIAD | トライアド | SNARE | スネア |
| VERDICT | ヴァーディクト | BULWARK | ブルワーク |
| OVERCAST | オーバーキャスト | FANG | ファング |
| CHOIR | クワイア | R-07B | アール・ゼロナナ・ビー |
| SENTINEL | センチネル | TEMPER | テンパー |
| SCALD | スコールド | WINCH | ウインチ |
| SALVO | サルヴォ | STOKER | ストーカー |
| ALDOUS | オルダス | CURATOR | キュレーター |
| LONGSHOT | ロングショット | BERSERKER | バーサーカー |
| RAIN | レイン | BASTION | バスティオン |
| GRAVEL | グラベル | DUSKWARD | ダスクワード |
| HORNET | ホーネット | PILEDRIVER | パイルドライバー |
| VOLKER | フォルカー | DUELIST | デュエリスト |
| BASTILLE | バスティーユ | SANDWORM | サンドワーム |
| HALBERD | ハルバード | HELIOS | ヘリオス |
| BEHEMOTH | ベヒモス | IRON CITADEL | アイアン・シタデル |
| CINDER | シンダー | TETRARCH | テトラーク |
| MIRAGE | ミラージュ | PULSAR | パルサー |
| ARACHNE | アラクネ | CERBERUS | ケルベロス |
| NULLIFIER | ヌリファイア | JUDGEMENT | ジャッジメント |
| AEGIS | イージス | LEVIATHAN | リヴァイアサン |
| VIPER | ヴァイパー | SERAPHIM | セラフィム |
| DOPPEL | ドッペル | ARCHON | アルコン |
| ANVIL | アンヴィル | SALAMANDER | サラマンダー |
| GANTRY | ガントリー | COLOSSUS | コロッサス |
| HEARTH | ハース | SOVEREIGN | ソヴリン |
| MONOLITH | モノリス | KESTREL | ケストレル |
| BRANT | ブラント | | |

既有角色的名字（OXIDE、SIROCCO、ZENITH…）照 `lines-ja.json` 既有的寫法。
