#!/usr/bin/env bash
# REA 浏览器被动观察（一次性）：启动无头 Chrome → CDP 打开目标页 → REA 抓证 → 收尾
# 产物全部落 D 盘 D:/Bioserver/_rea_web/
set -uo pipefail

CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF="C:/Users/DELL/AppData/Local/Temp/rea-biomni"
OUT="D:/Bioserver/_rea_web"
EP="http://127.0.0.1:9222"
URL="${1:-https://biomni.phylo.bio/new}"
NODE="C:/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
REA="C:/Users/DELL/.workbuddy/binaries/node/workspace/node_modules/rea-agents/scripts/rea.mjs"

mkdir -p "$OUT"
rm -rf "$PROF" 2>/dev/null

echo "[1/6] 启动无头 Chrome (--headless=new, 端口 9222)"
"$CHROME" --headless=new --remote-debugging-port=9222 --remote-allow-origins=* \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check --disable-gpu \
  --window-size=1440,900 about:blank > "$OUT/chrome.log" 2>&1 &
CPID=$!
trap 'kill $CPID 2>/dev/null' EXIT

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 "$EP/json/version" >/dev/null 2>&1 && break
  sleep 1
done
curl -sS --noproxy '*' --max-time 5 "$EP/json/version" > "$OUT/cdp-version.json" 2>&1 \
  || { echo "!! CDP 端点未起来"; exit 1; }
echo "      $(grep -m1 Browser "$OUT/cdp-version.json")"

echo "[2/6] CDP 打开目标页 $URL"
curl -sS --noproxy '*' --max-time 25 -X PUT "$EP/json/new?$URL" > "$OUT/new-target.json" 2>&1
TID=$(grep -oE '"id": "[^"]*"' "$OUT/new-target.json" | head -1 | sed 's/.*: "//; s/"$//')
echo "      target_id=$TID"

# REA 只连 127.0.0.1，必须剥掉环境里的 HTTP_PROXY，否则被送进代理
REA_ENV=(env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy -u ALL_PROXY -u all_proxy)

echo "[3/6] REA 枚举浏览器目标"
"${REA_ENV[@]}" "$NODE" "$REA" list-browser-targets "$EP" --json > "$OUT/targets.json" 2>&1
tail -c 700 "$OUT/targets.json"; echo

# 页面最终落在登录域，必须显式放行该源，否则整份证据被判 disallowed_origin / target_not_allowed
# 注意：--allowed-origins 不做逗号切分，只能给单个精确源（无路径、无通配）
ORIGINS="https://signin.phylo.bio"

echo "[4/6] REA 观察窗 12s（网络请求 + JSON 形状 + 控制台）"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGINS" \
  --observation-ms 12000 \
  --include-accessibility-text \
  --include-console-text \
  --include-storage-keys \
  --include-json-body-shapes --json > "$OUT/page-observation.json" 2>&1
echo "      $(wc -c < "$OUT/page-observation.json") bytes"

echo "[5/6] REA 抓取脚本源码（放行双源）"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGINS" \
  --include-script-sources --json > "$OUT/page-scripts.json" 2>&1
echo "      $(wc -c < "$OUT/page-scripts.json") bytes"

echo "[6/6] REA 静态分析页面产物包（加大堆 + 90s 上限，失败不影响主证据）"
"${REA_ENV[@]}" NODE_OPTIONS="--max-old-space-size=8192" timeout 90 "$NODE" \
  "$REA" analyze-web-bundle "$EP" "$TID" --json > "$OUT/web-bundle.json" 2>&1 \
  || echo "      (web-bundle 跳过/超时)"
echo "      $(wc -c < "$OUT/web-bundle.json") bytes"

echo "== 完成，产物在 $OUT =="
