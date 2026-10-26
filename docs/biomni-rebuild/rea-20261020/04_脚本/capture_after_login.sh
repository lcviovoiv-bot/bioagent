#!/usr/bin/env bash
# 登录完成后调用：REA 抓取已认证页面
# 用法: bash capture_after_login.sh [origin] [url前缀]
set -uo pipefail

EP="${EP:-http://127.0.0.1:9333}"
ORIGIN="${1:-https://biomni.phylo.bio}"
PREFIX="${2:-https://biomni.phylo.bio}"
OUT="D:/Bioserver/_rea_web"
NODE="C:/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
REA="C:/Users/DELL/.workbuddy/binaries/node/workspace/node_modules/rea-agents/scripts/rea.mjs"
mkdir -p "$OUT"
REA_ENV=(env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy -u ALL_PROXY -u all_proxy)

echo "[1/3] 端点: $EP"
curl -sS --noproxy '*' --max-time 5 "$EP/json/version" > "$OUT/login-cdp.json" 2>&1 \
  || { echo "!! 端点不可达，Chrome 是否已关闭？"; exit 1; }
grep -m1 Browser "$OUT/login-cdp.json"

echo "[2/3] 找到已认证的目标页"
"${REA_ENV[@]}" "$NODE" "$REA" list-browser-targets "$EP" --json > "$OUT/login-targets.json" 2>&1
TID=$("C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe" -c "
import json,sys
raw=[l for l in open(r'$OUT/login-targets.json',encoding='utf-8') if l.strip()]
d=json.loads(raw[-1])
res=[]
def walk(o):
    if isinstance(o,dict):
        if o.get('target_id') and str(o.get('url','')).startswith('$PREFIX'):
            res.append((o['target_id'],o['url']))
        for v in o.values(): walk(v)
    elif isinstance(o,list):
        for v in o: walk(v)
walk(d)
print(res[0][0] if res else '')
" 2>/dev/null)
if [ -z "$TID" ]; then echo "!! 没找到 $PREFIX 开头的页面目标，登录可能未完成"; tail -c 400 "$OUT/login-targets.json"; exit 1; fi
echo "      target_id=$TID"

echo "[3/3] REA 观察 10s + 脚本源码（源：$ORIGIN）"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGIN" --observation-ms 10000 \
  --include-accessibility-text --include-json-body-shapes \
  --include-console-text --include-storage-keys --json > "$OUT/login-observation.json" 2>&1
echo "      observation: $(wc -c < "$OUT/login-observation.json") bytes"

"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGIN" --include-script-sources --json > "$OUT/login-scripts.json" 2>&1
echo "      scripts: $(wc -c < "$OUT/login-scripts.json") bytes"
echo "== 完成 =="
