#!/usr/bin/env bash
# 用页面内 fetch 直接 POST 提交 HPC 作业并抓证
# 用法: bash hpc_submit.sh [seconds] [sessionId] [dry|submit] [messageFile]
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'

SECS="${1:-300}"
SID="${2:-sess_fe126540427e}"
MODE="${3:-dry}"
MSG="${4:-}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:/Bioserver/_rea_web/chrome-profile'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/$SID" >chrome-submit.log 2>&1 &
CPID=$!
for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done
echo "== 等待登录态就绪 =="
sleep 12
"$NODE" hpc_submit.js 9333 "$SECS" "D:/Bioserver/_rea_web/hpc-submit.ndjson" "$SID" "$MODE" "$MSG"
taskkill //PID "$CPID" //T //F >/dev/null 2>&1
echo "== 产物 =="
ls -la hpc-submit.ndjson hpc-submit-summary.json 2>/dev/null
ls -la hpc-submit-json/ 2>/dev/null
