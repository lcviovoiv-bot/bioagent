#!/usr/bin/env bash
# 全自动: 起 Chrome -> 等 silent refresh -> 长窗口抓 SSE/网络/console -> 收尾
# 用法: ./full_capture.sh [seconds] [tag]
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'

SECS="${1:-240}"
TAG="${2:-full}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:\Bioserver\_rea_web\chrome-profile'
URL='https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
OUT="D:/Bioserver/_rea_web/${TAG}-capture.ndjson"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "$URL" >chrome-${TAG}.log 2>&1 &
CPID=$!
echo "chrome pid=$CPID  seconds=$SECS"

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done

echo "== 等 silent refresh =="
sleep 14
curl -sS --noproxy '*' --max-time 5 http://127.0.0.1:9333/json/list \
  | tr ',' '\n' | grep -i '"url"' | grep -i -E 'biomni|signin' | head -10

echo "== CAPTURE ${SECS}s =="
"$NODE" sse_capture.js 9333 "$SECS" "$OUT" biomni.phylo.bio

echo "== 收尾 =="
taskkill //PID "$CPID" //T //F >/dev/null 2>&1
sleep 1
ls -la "${TAG}-capture.ndjson" "${TAG}-capture-summary.json" 2>/dev/null
