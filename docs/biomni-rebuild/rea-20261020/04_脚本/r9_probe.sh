#!/usr/bin/env bash
# 第9轮：并行三项任务（参考库探测 / 工具签名 / 自定义 main.nf 真跑）
#   bash r9_probe.sh probe   只读探测，零额度
#   bash r9_probe.sh chat    发指令触发 Agent（会消耗额度）
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'
MODE="${1:-probe}"
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:/Bioserver/_rea_web/chrome-profile'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
OUT='D:/Bioserver/_rea_web/r9'
SID="${2:-sess_fe126540427e}"

mkdir -p "$OUT"
"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/$SID" >chrome-r9-$MODE.log 2>&1 &
CPID=$!
for i in $(seq 1 40); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done
sleep 18
"$NODE" r9_probe.js 9333 "$OUT" "$MODE" "$SID"
echo "== 收尾 =="
taskkill //PID "$CPID" //T //F >/dev/null 2>&1
ls -la "$OUT"
