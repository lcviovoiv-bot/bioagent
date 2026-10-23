#!/usr/bin/env bash
# 只读导航探针: 起 Chrome -> 等登录 -> 依次访问 11 个已登录页面 -> 落盘
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'

WAIT="${1:-7000}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:\Bioserver\_rea_web\chrome-profile'
URL='https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "$URL" >chrome-probe.log 2>&1 &
CPID=$!

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done
echo "== 等 silent refresh =="
sleep 14

"$NODE" probe_pages.js 9333 "D:/Bioserver/_rea_web/probe-pages.ndjson" "$WAIT"

taskkill //PID "$CPID" //T //F >/dev/null 2>&1
sleep 1
ls -la probe-pages.ndjson probe-pages-summary.json 2>/dev/null
