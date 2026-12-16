# MotionBricks 實驗（2026-12-16）

NVIDIA MotionBricks（SIGGRAPH 2026，程式碼 Apache 2.0、模型 NVIDIA Open Model Agreement）：給起點與目標姿勢，補出中間的人體動作。
這裡用它幫機甲的動作片段（`render/flair-clips.js` 的格式）補中間的動作。**只在 WSL 跑**（Ubuntu-22.04 的 `~/motionbricks`，uv 自己的 `.venv`，不動 conda）。

## 安裝（每台電腦一次）

```bash
# WSL
git clone https://github.com/NVlabs/motionbricks ~/motionbricks && cd ~/motionbricks
git lfs pull && ~/.local/bin/uv sync
```

## 授權的注意

模型可以商用，但它附的範例動捕（`assets/motions/`）是 **NVIDIA Sample Data Evaluation License，只能評估**。
`gen.py` 用範例動捕當目標，產生的動作只能當實驗看；放進遊戲的一律走 `fromkeys.py`（目標是我們自己手寫片段的關鍵影格）。

## 流程

1. `node scripts/mb-keys.js vault land3 …`：在遊戲裡播手寫片段，量每個關鍵影格的骨頭方向 → `test-results/mb/keys.json`
2. WSL：`cd ~/motionbricks && ~/.local/bin/uv run python /mnt/c/…/tools/motionbricks/fromkeys.py keys.json own.json --tok=6`
   （關鍵影格解成 SOMA 骨架的姿勢，第一個當起點、依序以後面的為目標補中間；`--tok` 限制每段的長度，6＝最短約 0.5 秒）
3. `node scripts/mb-retarget.js <名稱> --in=test-results/mb/own.json --warp --ts=1`：在遊戲頁面裡用機甲骨架逐格擬合，
   `--warp` 把每段補出來的格數對齊回原本關鍵影格的時間；輸出 `test-results/mb/clips.json`（`direct: true` 的片段）與總表／影片（`--video --slow=4`、
   `--orig` 播原本的片段當對照、`--tag`）。

## 遊戲端

片段的 `direct: true`（`animateMech`）：片段寫到的關節直接套角度、不經過彈簧（動捕的動作快又細，彈簧跟不上，誤差會到 60°）；
壓低 `drop` 與上半身扭轉也直接套；移動中不加快播放（`mech-flair.js`）。

## 結果（2026-12-16）

- 一秒以上、全身協調的動作（翻越、受傷步、轉身、蹲起）補得自然，重心轉移與手臂的平衡比手寫好。
- 0.5 秒左右的快招（踢、三點著地）：模型每段最短約 0.5 秒，壓回原本的時間後差別不大，還會多出不必要的手臂擺動；這類照舊手寫。
