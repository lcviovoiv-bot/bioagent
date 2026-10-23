#!/usr/bin/env bash
# =============================================================================
# check_update.sh —— Biomni 站点更新监控总入口
# =============================================================================
# 一条命令完成: 重抓(资源清单 + API) -> 归档成新快照 -> 和 baseline diff -> 出更新报告
#
# 用法:
#   ./check_update.sh [快照名]      # 默认快照名 = 今天日期 YYYYMMDD
#   ./check_update.sh --baseline    # 用当前抓到的结果初始化 baseline(第一次跑)
#
# 依赖(均已就绪):
#   - launch.sh        启动带登录态 profile 的 Chrome(CDP 9333)
#   - grab_resources.js 抓首页/内页 JS/CSS 资源清单(哨兵信号)
#   - api_pull.js      抓一批只读 GET 端点 JSON
#   - diff_update.py   归档 + 三维度 diff + 出报告
# =============================================================================
set -u
cd "$(dirname "$0")"
unset HTTP_PROXY http_proxy HTTPS_PROXY https_proxy ALL_PROXY all_proxy
export NO_PROXY='*' no_proxy='*'

CHROME="/c/Program Files/Google/Chrome/Application/chrome.exe"
PROF='D:\Bioserver\_rea_web\chrome-profile'
URL='https://biomni.phylo.bio/new'
NODE="/c/Users/DELL/.workbuddy/binaries/node/versions/22.22.2-6/node.exe"
PY="/c/Users/DELL/.workbuddy/binaries/python/versions/3.13.12/python.exe"
SNAP_DIR="D:/Bioserver/_rea_web/snapshots"

MODE="${1:-}"
if [ "$MODE" = "--baseline" ]; then
  SNAP="baseline"
else
  SNAP="${MODE:-$(date +%Y%m%d)}"
fi

echo "=============================================="
echo " Biomni 更新检查  快照 = $SNAP"
echo "=============================================="

# ---------- 1. 启动浏览器(若未启动) ----------
if curl -s --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1; then
  echo "[1/4] 浏览器已在运行 (CDP 9333)"
  CPID=""
else
  echo "[1/4] 启动 Chrome (带登录态 profile)..."
  "$CHROME" --remote-debugging-port=9333 --remote-allow-origins='*' \
    --user-data-dir="$PROF" --no-first-run --no-default-browser-check \
    --window-size=1440,900 "$URL" >chrome-update.log 2>&1 &
  CPID=$!
  for i in $(seq 1 30); do
    curl -sS --noproxy '*' --max-time 2 http://127.0.0.1:9333/json/version >/dev/null 2>&1 && { echo "  port up (${i}s)"; break; }
    sleep 1
  done
  echo "  等登录态 silent refresh..."
  sleep 14
fi

# ---------- 2. 抓资源清单(哨兵信号) ----------
echo "[2/4] 抓取前端资源清单..."
"$NODE" grab_resources.js 9333 "$SNAP_DIR/latest/resources.txt"

# ---------- 3. 抓 API JSON ----------
echo "[3/4] 抓取 API 端点响应..."
"$NODE" api_pull.js 9333 "D:/Bioserver/_rea_web/api-pull.ndjson"
echo "  归档 API JSON 到快照..."
mkdir -p "$SNAP_DIR/$SNAP/api"
cp -f api-pull-json/*.json "$SNAP_DIR/$SNAP/api/" 2>/dev/null
cp -f "$SNAP_DIR/latest/resources.txt" "$SNAP_DIR/$SNAP/resources.txt" 2>/dev/null
echo "  快照 $SNAP 就绪: $(ls "$SNAP_DIR/$SNAP/api" 2>/dev/null | wc -l) 个 API JSON, $(wc -l < "$SNAP_DIR/$SNAP/resources.txt" 2>/dev/null) 个资源"

# ---------- 4. 关浏览器 ----------
if [ -n "${CPID:-}" ]; then
  taskkill //PID "$CPID" //T //F >/dev/null 2>&1
  sleep 1
fi

# ---------- 5. diff + 报告 ----------
if [ "$SNAP" != "baseline" ] && [ -d "$SNAP_DIR/baseline" ]; then
  echo "[4/4] 与 baseline 对比..."
  "$PY" diff_update.py --diff baseline "$SNAP"
else
  echo "[4/4] baseline 已建立(第一次跑, 下次即可 diff)"
fi

echo "完成。"
