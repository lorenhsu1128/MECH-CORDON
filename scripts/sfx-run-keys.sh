#!/bin/bash
# 依鍵清單產生自製音效（docs/sfx-handoff-2026-12-03.md）：gen 中斷就接著重跑，最多 20 次；之後評分、打包、試聽頁。
# 用法：bash scripts/sfx-run-keys.sh docs/sfx-keys/<清單>.txt
#   清單＝一行一個鍵（docs/sfx-inventory/*.md 表格裡的鍵，不分期）；試聽頁是 tools/sfx-trial/p<清單名>.html
cd "$(dirname "$0")/.."
KF=$1
if [ -z "$KF" ] || [ ! -f "$KF" ]; then
  echo "用法：bash scripts/sfx-run-keys.sh docs/sfx-keys/<清單>.txt"
  exit 1
fi
NAME=$(basename "$KF" .txt)
PY=tools/sfxgen/venv/Scripts/python.exe
LOG=tools/sfxgen/gen-$NAME.log
export HF_HOME=tools/sfxgen/hf PYTHONUTF8=1
for i in $(seq 1 20); do
  $PY scripts/sfx-make.py gen --keys=$KF >> $LOG 2>&1 && break
  echo "gen 中斷（第 $i 次），30 秒後接著做" >> $LOG
  sleep 30
done
$PY scripts/sfx-make.py score --keys=$KF >> $LOG 2>&1 && \
$PY scripts/sfx-make.py pack --keys=$KF >> $LOG 2>&1 && \
$PY scripts/sfx-make.py page --keys=$KF >> $LOG 2>&1
echo "$NAME 結束：$?"
