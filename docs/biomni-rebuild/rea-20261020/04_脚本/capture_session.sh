#!/usr/bin/env bash
# 抓取用户指定的已登录会话页面（完整登录态已存 profile）
# 单次调用内完成：启动 -> CDP 开页 -> 确认稳定 -> REA 抓证 -> 收尾
set -uo pipefail
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF="D:/Bioserver/_rea_web/chrome-profile"
OUT="D:/Bioserver/_rea_web"
EP="http://127.0.0.1:9333"
URL="https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616"
NODE="C:/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
REA="C:/Users/DELL/.workbuddy/binaries/node/workspace/node_modules/rea-agents/scripts/rea.mjs"
REA_ENV=(env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy -u ALL_PROXY -u all_proxy)

rm -f "$PROF"/Singleton* 2>/dev/null

echo "[1/4] 启动 Chrome(完整登录态 profile)"
"$CHROME" --remote-debugging-port=9333 --remote-allow-origins=* \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "$URL" >/dev/null 2>&1 &
CHPID=$!
trap 'kill $CHPID 2>/dev/null' EXIT

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 -o /dev/null "$EP/json/version" 2>/dev/null && break
  sleep 1
done
curl -sS --noproxy '*' --max-time 5 "$EP/json/version" >/dev/null 2>&1 || { echo "!! CDP 未起来"; exit 1; }
echo "      CDP OK"

echo "[2/4] 等待目标页出现并稳定(10s)"
TID=""
for i in $(seq 1 20); do
  TID=$(curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        if t.get('type')=='page' and 'biomni.phylo.bio' in str(t.get('url','')) and 'signin' not in str(t.get('url','')):
            print(t['id']); break
except Exception: pass
" 2>/dev/null)
  [ -n "$TID" ] && break
  sleep 1
done
[ -z "$TID" ] && { echo "!! 目标页未出现"; curl -sS --noproxy '*' --max-time 4 "$EP/json/list"; exit 1; }
echo "      target_id=$TID"
sleep 10  # 稳定窗

# 稳定窗后复查：页面若已跳 signin/google 则会话失效，立即报告而不是盲目抓
TID2=$(curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        if t.get('type')=='page' and 'biomni.phylo.bio' in str(t.get('url','')) and 'signin' not in str(t.get('url','')):
            print(t['id']); break
except Exception: pass
" 2>/dev/null)
if [ -z "$TID2" ]; then
  echo "!! 稳定窗后页面已跳走(会话失效)"
  curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        if t.get('type')=='page': print('  当前:', str(t.get('url',''))[:100])
except Exception: pass
"
  exit 1
fi
TID="$TID2"
echo "      稳定确认 OK"

echo "[3/4] REA 观察窗 20s + 脚本源码"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "https://biomni.phylo.bio" \
  --observation-ms 20000 \
  --include-accessibility-text --include-json-body-shapes \
  --include-console-text --include-storage-keys --json > "$OUT/session-observation.json" 2>&1
OBS_SIZE=$(wc -c < "$OUT/session-observation.json")
echo "      observation: $OBS_SIZE bytes"

"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "https://biomni.phylo.bio" \
  --include-script-sources --json > "$OUT/session-scripts.json" 2>&1
echo "      scripts: $(wc -c < "$OUT/session-scripts.json") bytes"

echo "[4/4] 复查页面 URL(确认没跳走)"
curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        if t.get('type')=='page': print(' ', str(t.get('url',''))[:100])
except Exception: pass
"
echo "== 完成 =="
