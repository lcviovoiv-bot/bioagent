#!/usr/bin/env bash
# 最终抓取：silent refresh 自动恢复会话 -> 首页 + 任务页双抓（bash 重定向无损写盘）
set -uo pipefail
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF="D:/Bioserver/_rea_web/chrome-profile"
OUT="D:/Bioserver/_rea_web"
EP="http://127.0.0.1:9333"
NODE="C:/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
REA="C:/Users/DELL/.workbuddy/binaries/node/workspace/node_modules/rea-agents/scripts/rea.mjs"
PY="C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe"
REA_ENV=(env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy -u ALL_PROXY -u all_proxy)
ORIGIN="https://biomni.phylo.bio"
TASKURL="https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616"

get_biomni_tid() {
  curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "$PY" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        u=str(t.get('url',''))
        if t.get('type')=='page' and 'biomni.phylo.bio' in u and 'signin' not in u:
            print(t['id']); break
except Exception: pass
" 2>/dev/null
}

rm -f "$PROF"/Singleton* 2>/dev/null

echo "[1/5] 启动 Chrome（silent refresh 会自动恢复会话）"
"$CHROME" --remote-debugging-port=9333 --remote-allow-origins=* \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "https://biomni.phylo.bio/new" >/dev/null 2>&1 &
CHPID=$!
trap 'kill $CHPID 2>/dev/null' EXIT

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 -o /dev/null "$EP/json/version" 2>/dev/null && break
  sleep 1
done
curl -sS --noproxy '*' --max-time 5 "$EP/json/version" >/dev/null 2>&1 || { echo "!! CDP 未起来"; exit 1; }
echo "      CDP OK"

echo "[2/5] 等 silent refresh 完成(最长 60s)"
TID=""
for i in $(seq 1 30); do
  TID=$(get_biomni_tid)
  [ -n "$TID" ] && break
  sleep 2
done
[ -z "$TID" ] && { echo "!! 会话未恢复"; exit 1; }
echo "      首页 target=$TID"
sleep 8  # 稳定窗
TID=$(get_biomni_tid)  # 稳定后复核
[ -z "$TID" ] && { echo "!! 稳定窗后会话又跳走"; exit 1; }
echo "      稳定确认 OK"

echo "[3/5] REA 抓首页（观察 20s + 脚本源码）"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGIN" \
  --observation-ms 20000 \
  --include-accessibility-text --include-json-body-shapes \
  --include-console-text --include-storage-keys --json > "$OUT/session-observation.json" 2>&1
echo "      observation: $(wc -c < "$OUT/session-observation.json") bytes"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGIN" \
  --include-script-sources --json > "$OUT/session-scripts.json" 2>&1
echo "      scripts: $(wc -c < "$OUT/session-scripts.json") bytes"

echo "[4/5] CDP 开任务页"
curl -sS --noproxy '*' --max-time 25 -X PUT "$EP/json/new?$TASKURL" >/dev/null 2>&1
TID2=""
for i in $(seq 1 15); do
  TID2=$(curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "$PY" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        u=str(t.get('url',''))
        if t.get('type')=='page' and 'sess_28e869298616' in u:
            print(t['id']); break
except Exception: pass
" 2>/dev/null)
  [ -n "$TID2" ] && break
  sleep 2
done
[ -z "$TID2" ] && { echo "!! 任务页未打开"; exit 1; }
echo "      任务页 target=$TID2"
sleep 8

echo "[5/5] REA 抓任务页（观察 20s + 脚本源码）"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID2" \
  --allowed-origins "$ORIGIN" \
  --observation-ms 20000 \
  --include-accessibility-text --include-json-body-shapes \
  --include-console-text --include-storage-keys --json > "$OUT/task-observation.json" 2>&1
echo "      task-observation: $(wc -c < "$OUT/task-observation.json") bytes"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID2" \
  --allowed-origins "$ORIGIN" \
  --include-script-sources --json > "$OUT/task-scripts.json" 2>&1
echo "      task-scripts: $(wc -c < "$OUT/task-scripts.json") bytes"
echo "== 全部完成 =="
