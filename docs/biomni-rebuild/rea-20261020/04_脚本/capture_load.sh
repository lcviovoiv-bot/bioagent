#!/usr/bin/env bash
# 补抓「页面加载期」网络请求：开新 tab 后【立即】开观察窗，覆盖导航+首屏数据请求
set -uo pipefail
CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF="D:/Bioserver/_rea_web/chrome-profile"
OUT="D:/Bioserver/_rea_web"
EP="http://127.0.0.1:9333"
NODE="C:/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
REA="C:/Users/DELL/.workbuddy/binaries/node/workspace/node_modules/rea-agents/scripts/rea.mjs"
PY="C:/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe"
REA_ENV=(env -u HTTP_PROXY -u http_proxy -u HTTPS_PROXY -u https_proxy -u ALL_PROXY -u all_proxy)
ORIGIN="https://biomni.phylo.bio"
TASKURL="https://biomni.phylo.bio/projects/proj_8c9b116ac5/tasks/sess_28e869298616"

rm -f "$PROF"/Singleton* 2>/dev/null

echo "[1/4] 启动 Chrome（silent refresh 自动恢复会话）"
"$CHROME" --remote-debugging-port=9333 --remote-allow-origins=* \
  --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
  --window-size=1440,900 "https://biomni.phylo.bio/new" >/dev/null 2>&1 &
CHPID=$!
trap 'kill $CHPID 2>/dev/null' EXIT

for i in $(seq 1 30); do
  curl -sS --noproxy '*' --max-time 2 -o /dev/null "$EP/json/version" 2>/dev/null && break
  sleep 1
done
curl -sS --noproxy '*' --max-time 5 "$EP/json/version" >/dev/null 2>&1 || { echo "!! CDP 未起来"; exit 1; }
echo "      CDP OK"

echo "[2/4] 等 silent refresh（最长 60s）"
for i in $(seq 1 30); do
  T=$(curl -sS --noproxy '*' --max-time 4 "$EP/json/list" 2>/dev/null | "$PY" -c "
import sys,json
try:
    for t in json.load(sys.stdin):
        u=str(t.get('url',''))
        if t.get('type')=='page' and 'biomni.phylo.bio' in u and 'signin' not in u: print('ok'); break
except Exception: pass
" 2>/dev/null)
  [ -n "$T" ] && break
  sleep 2
done
[ -z "$T" ] && { echo "!! 会话未恢复"; exit 1; }
echo "      会话已恢复"

echo "[3/4] 开任务页新 tab 并【立即】开 25s 观察窗"
NEW=$(curl -sS --noproxy '*' --max-time 25 -X PUT "$EP/json/new?$TASKURL" 2>/dev/null)
TID=$(printf '%s' "$NEW" | "$PY" -c "
import sys,json
try: print(json.load(sys.stdin)['id'])
except Exception: print('')
" 2>/dev/null)
[ -z "$TID" ] && { echo "!! 新 tab 未创建: $NEW"; exit 1; }
echo "      target=$TID"
"${REA_ENV[@]}" "$NODE" "$REA" inspect-web-page "$EP" "$TID" \
  --allowed-origins "$ORIGIN" \
  --observation-ms 25000 \
  --include-accessibility-text --include-json-body-shapes \
  --include-console-text --include-storage-keys --json > "$OUT/load-observation.json" 2>&1
echo "      load-observation: $(wc -c < "$OUT/load-observation.json") bytes"

echo "[4/4] 解析请求清单"
"$PY" -c "
import json
raw=open(r'$OUT/load-observation.json',encoding='utf-8').read().strip().splitlines()
try: d=json.loads(raw[-1])
except Exception as e: print('解析失败:', e); raise SystemExit
nr=d.get('normalized_result',{})
if 'network' not in nr:
    print('结果:', json.dumps(d,ensure_ascii=False)[:300]); raise SystemExit
reqs=nr['network'].get('requests',[])
print('捕获请求数:', len(reqs))
for r in reqs:
    print(f\"  {r.get('method','?'):6s} {str(r.get('status','')):4s} {str(r.get('url',''))[:110]}\")
"
echo "== 完成 =="
