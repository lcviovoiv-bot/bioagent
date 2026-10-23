#!/usr/bin/env bash
# HPC 作业实时监视: 起 Chrome -> 开任务页 -> SSE + 端点轮询
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'

SECS="${1:-270}"
TASKURL="${2:-https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:\Bioserver\_rea_web\chrome-profile'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "$TASKURL" >chrome-hpc.log 2>&1 &
CPID=$!
echo "chrome pid=$CPID  watch=${SECS}s"

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done
echo "== 等待登录态就绪 =="
sleep 10

"$NODE" hpc_watch.js 9333 "$SECS" "D:/Bioserver/_rea_web/hpc-watch.ndjson" "$TASKURL"

taskkill //PID "$CPID" //T //F >/dev/null 2>&1
sleep 1
echo "== 产物 =="
ls -la hpc-watch.ndjson hpc-watch-summary.json 2>/dev/null
ls -la hpc-watch-json/ 2>/dev/null
