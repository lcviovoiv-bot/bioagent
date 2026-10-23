#!/usr/bin/env bash
# 已登录会话抓证：启动(独立profile带cookie) -> CDP -> REA抓证 -> 收尾
# 全程在单次调用内完成，避免进程回收
set -uo pipefail
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF="D:/Bioserver/_rea_web/chrome-profile"
OUT="D:/Bioserver/_rea_web"
EP="http://127.0.0.1:9333"
NODE="C:/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
REA="C:/Users/DELL/.workbuddy/binaries/node/workspace/node_modules/rea-agents/scripts/rea.mjs"
PY="C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe"
REA_ENV=(env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy -u ALL_PROXY -u all_proxy)

rm -f "$PROF"/Singleton* 2>/dev/null

echo "[1/5] 启动 Chrome(带会话 profile, about:blank)"
"$CHROME" --remote-debugging-port=9333 --remote-allow-origins=* \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 about:blank >/dev/null 2>&1 &
CHPID=$!

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 -o /dev/null "$EP/json/version" 2>/dev/null && break
  sleep 1
done
curl -sS --noproxy '*' --max-time 5 "$EP/json/version" | head -c 120; echo

echo "[2/5] CDP 打开目标页(对齐成功案例的打开方式)"
curl -sS --noproxy '*' --max-time 25 -X PUT "$EP/json/new?https://biomni.phylo.bio/new" > "$OUT/new-target.json" 2>&1
sleep 6

TID=""
for i in $(seq 1 24); do
  "${REA_ENV[@]}" "$NODE" "$REA" list-browser-targets "$EP" --json > "$OUT/login-targets.json" 2>&1
  TID=$("$PY" -c "
import json
raw=[l for l in open(r'$OUT/login-targets.json',encoding='utf-8') if l.strip()]
try: d=json.loads(raw[-1])
except Exception: print(''); raise SystemExit
res=[]
def walk(o):
    if isinstance(o,dict):
        if o.get('target_id') and str(o.get('url','')).startswith('https://biomni.phylo.bio'):
            res.append(o['target_id'])
        for v in o.values(): walk(v)
    elif isinstance(o,list):
        for v in o: walk(v)
walk(d)
print(res[0] if res else '')
" 2>/dev/null)
  [ -n "$TID" ] && break
  sleep 2
done
[ -z "$TID" ] && { echo "!! 未找到目标页"; kill $CHPID 2>/dev/null; exit 1; }
echo "      target_id=$TID"

echo "[2.5/5] 诊断: 直接 CDP /json/list 看全部 target"
curl -sS --noproxy '*' --max-time 5 "$EP/json/list" | "$PY" -c "
import sys,json
for t in json.load(sys.stdin):
    print('  ', t.get('type'), '|', t.get('id'), '|', t.get('url','')[:80])
"

echo "[3/5] 观察窗 15s(显式放行 biomni 源)"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "https://biomni.phylo.bio" \
  --observation-ms 15000 \
  --include-accessibility-text --include-json-body-shapes \
  --include-console-text --include-storage-keys --json > "$OUT/login-observation.json" 2>&1
echo "      observation: $(wc -c < "$OUT/login-observation.json") bytes"

echo "[4/5] 脚本源码"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "https://biomni.phylo.bio" \
  --include-script-sources --json > "$OUT/login-scripts.json" 2>&1
echo "      scripts: $(wc -c < "$OUT/login-scripts.json") bytes"

echo "[4.5/5] 诊断: inspect 失败后再 list 一次看 URL 是否变化"
"${REA_ENV[@]}" "$NODE" "$REA" list-browser-targets "$EP" --json > "$OUT/login-targets2.json" 2>&1
"$PY" -c "
import json
raw=[l for l in open(r'$OUT/login-targets2.json',encoding='utf-8') if l.strip()]
try: d=json.loads(raw[-1])
except Exception as e: print('parse fail:',e); raise SystemExit
res=[]
def walk(o):
    if isinstance(o,dict):
        if 'target_id' in o: res.append(o)
        for v in o.values(): walk(v)
    elif isinstance(o,list):
        for v in o: walk(v)
walk(d)
for t in res:
    print('  ', t.get('type'), '|', t.get('target_id'), '|', str(t.get('url',''))[:80])
"

echo "[5/5] 收尾"
kill $CHPID 2>/dev/null
echo "== 完成 =="
