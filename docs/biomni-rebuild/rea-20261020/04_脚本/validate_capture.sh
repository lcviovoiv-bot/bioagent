#!/usr/bin/env bash
# 管线自检: 起 Chrome -> 等 silent refresh -> 确认登录态 -> 抓 25s -> 收尾
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'

CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:\Bioserver\_rea_web\chrome-profile'
URL='https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "$URL" >chrome-val.log 2>&1 &
CPID=$!
echo "chrome pid=$CPID"

for i in $(seq 1 30); do
  if curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1; then
    echo "port up after ${i}s"; break
  fi
  sleep 1
done

echo "== version =="
curl -sS --noproxy '*' --max-time 5 http://127.0.0.1:9333/json/version
echo
echo "== 等 silent refresh (12s) =="
sleep 12

echo "== targets =="
curl -sS --noproxy '*' --max-time 5 http://127.0.0.1:9333/json/list \
  | tr ',' '\n' | grep -i -E '"url"|"title"' | grep -i -E 'biomni|signin' | head -20

echo "== 抓 25s 基线 =="
"$NODE" sse_capture.js 9333 25 "D:/Bioserver/_rea_web/validate-capture.ndjson" biomni.phylo.bio

echo "== 收尾 =="
taskkill //PID "$CPID" //T //F >/dev/null 2>&1
sleep 1
ls -la validate-capture.ndjson validate-capture-summary.json 2>/dev/null
