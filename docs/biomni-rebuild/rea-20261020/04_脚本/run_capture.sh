#!/usr/bin/env bash
# 附着到已经带 --remote-debugging-port 打开的 Chrome，抓 N 秒网络/SSE/console
# 用法: ./run_capture.sh [seconds] [port]
set -u
SECS="${1:-150}"
PORT="${2:-9333}"
cd "$(dirname "$0")"

unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*'
export no_proxy='*'

NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
OUT="D:/Bioserver/_rea_web/sse-capture.ndjson"

echo "== CDP =="
curl -sS --noproxy '*' --max-time 5 "http://127.0.0.1:${PORT}/json/version" || { echo "port ${PORT} 未监听"; exit 1; }
echo
echo "== targets =="
curl -sS --noproxy '*' --max-time 5 "http://127.0.0.1:${PORT}/json/list" \
  | grep -o '"url": *"[^"]*"' | grep -i biomni | head -20
echo
echo "== capturing ${SECS}s =="
"$NODE" sse_capture.js "$PORT" "$SECS" "$OUT" biomni.phylo.bio
echo "== files =="
ls -la sse-capture.ndjson sse-capture-summary.json 2>/dev/null
