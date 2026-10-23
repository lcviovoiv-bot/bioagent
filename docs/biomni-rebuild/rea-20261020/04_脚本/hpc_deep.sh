#!/usr/bin/env bash
# 已完成流水线的深度取证 (只读 GET)
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'
SID="${1:-sess_fe126540427e}"
RUN="${2:-}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:/Bioserver/_rea_web/chrome-profile'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/$SID" >chrome-deep.log 2>&1 &
CPID=$!
for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done
sleep 12
"$NODE" hpc_deep.js 9333 "D:/Bioserver/_rea_web/hpc-deep.ndjson" "$SID" "$RUN"
taskkill //PID "$CPID" //T //F >/dev/null 2>&1
echo "== 产物 =="
ls -la hpc-deep-json/ 2>/dev/null
