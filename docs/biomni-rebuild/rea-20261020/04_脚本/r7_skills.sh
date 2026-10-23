#!/usr/bin/env bash
# 第7轮：抓 HPC 技能 SKILL.md + nf-core 索引 + 计费（全部 GET，零消耗）
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:/Bioserver/_rea_web/chrome-profile'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
OUT="${1:-D:/Bioserver/_rea_web/r7}"

"$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_fe126540427e" >chrome-r7.log 2>&1 &
CPID=$!
for i in $(seq 1 40); do
  curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "port up (${i}s)"; break; }
  sleep 1
done
sleep 18
"$NODE" r7_skills.js 9333 "$OUT"
echo "== 收尾 =="
taskkill //PID "$CPID" //T //F >/dev/null 2>&1
ls -la "$OUT"
