#!/usr/bin/env bash
# prod-smoke.sh —— 阻断式冒烟，在产机上跑。任一项不通过就非 0 退出，release-gcp.sh 会停下来。
#
# 调用契约（由 deploy/tencent-cloud/release-gcp.sh 决定，不要改）：
#
#   cd /tmp && EXPECT_VERSION='<FULL 40位>' EXPECT_NEXT='<BUILD_ID>' bash prod-smoke.sh
#   release-gcp.sh 的判据：日志里必须出现 `SMOKE_OK`
#
#   注意：release-gcp.sh **不**用 sudo 跑本脚本（`bash prod-smoke.sh`），
#   所以脚本以普通用户（ubuntu）身份执行，读不到的东西要能自己降级到 `sudo -n`。
#   降级也读不到时，那一项按失败处理（无法证明「0 个错误」等于没证明）。
#
# 检查项（SKILL.md §2.9）：
#   1. 首页 / 登录页 / /api/bioskills 全 200
#   2. POST /api/auth/login（demo 账号）200 —— 证明 server 端模块真的能加载
#   2b. MCP 服务：GET http://127.0.0.1:43128/ 200 且自报 service=bioagent-mcp
#       （biomni-mcp 从 /opt/biomni/app 读 TS 源码，prod-apply 覆盖后必须重启它）
#   3. journalctl -u biomni --since '5 minutes ago' | grep -c 'Cannot find module' == 0
#   4. nginx access.log 近 3000 行里 5xx == 0
#   5. /opt/biomni/app/.next/BUILD_ID == EXPECT_NEXT
#   6. /opt/biomni/app/VERSION     == EXPECT_VERSION
#   7. biomni unit active（SKILL §2.7：重启后要等 is-active 返回 active 再冒烟）
#
# 为什么「页面 200 ≠ 部署成功」（SKILL.md §0.6）：server 端模块加载失败时页面照样 200，
# 只有 API 冒烟 + Cannot find module 计数 + nginx 5xx 能证伪。
#
# 环境变量：
#   EXPECT_VERSION      必填，40 位小写十六进制
#   EXPECT_NEXT         必填，.next/BUILD_ID（Next 生成的 21 字符 ID）
#   APP                 默认 /opt/biomni/app
#   SVC_WEB             默认 biomni
#   SVC_MCP             默认 biomni-mcp
#   MCP_BASE            默认 http://127.0.0.1:43128（MCP 自报服务的地址，判据是 / 返回 200）
#   BASE_URL            默认 https://bioagent.cloud
#   LOCAL_BASE          默认 http://127.0.0.1:3000（只作证据，5xx 才判失败）
#   NGINX_LOG           默认 /var/log/nginx/access.log
#   NGINX_TAIL          默认 3000
#   NGINX_5XX_MAX       默认 0（严格）；放宽必须写进发布说明
#   JOURNAL_SINCE       默认 '5 minutes ago'
#   JOURNAL_MAX         默认 0（严格）
#   ALLOW_NO_JOURNAL    1 = journal 读不到时不判失败（默认 0：读不到就是没证明）
#   ALLOW_NO_NGINX      1 = nginx 日志读不到时不判失败（默认 0）
#   DEMO_PHONE          默认 13800138000
#   DEMO_PASSWORD       默认 demo1234
#   CURL_TIMEOUT        默认 30
#
# 退出码：0 全绿（打印 SMOKE_OK）；2 参数；1 有检查项失败（打印 SMOKE_FAIL）
set -euo pipefail

APP="${APP:-/opt/biomni/app}"
SVC_WEB="${SVC_WEB:-biomni}"
BASE_URL="${BASE_URL:-https://bioagent.cloud}"
LOCAL_BASE="${LOCAL_BASE:-http://127.0.0.1:3000}"
NGINX_LOG="${NGINX_LOG:-/var/log/nginx/access.log}"
NGINX_TAIL="${NGINX_TAIL:-3000}"
NGINX_5XX_MAX="${NGINX_5XX_MAX:-0}"
JOURNAL_SINCE="${JOURNAL_SINCE:-5 minutes ago}"
JOURNAL_MAX="${JOURNAL_MAX:-0}"
ALLOW_NO_JOURNAL="${ALLOW_NO_JOURNAL:-0}"
ALLOW_NO_NGINX="${ALLOW_NO_NGINX:-0}"
DEMO_PHONE="${DEMO_PHONE:-13800138000}"
DEMO_PASSWORD="${DEMO_PASSWORD:-demo1234}"
CURL_TIMEOUT="${CURL_TIMEOUT:-30}"

EXPECT_VERSION="${EXPECT_VERSION:-}"
EXPECT_NEXT="${EXPECT_NEXT:-}"

if [ -z "$EXPECT_VERSION" ] || [ -z "$EXPECT_NEXT" ]; then
  echo "用法: EXPECT_VERSION=<40位sha> EXPECT_NEXT=<BUILD_ID> bash prod-smoke.sh" >&2
  exit 2
fi
if [[ ! "$EXPECT_VERSION" =~ ^[0-9a-f]{40}$ ]]; then
  echo "BLOCKER: EXPECT_VERSION 必须是 40 位小写十六进制，拿到 '$EXPECT_VERSION'" >&2
  exit 2
fi
if [[ "$EXPECT_NEXT" =~ [[:space:]] ]]; then
  echo "BLOCKER: EXPECT_NEXT 不能含空白，拿到 '$EXPECT_NEXT'" >&2
  exit 2
fi

FAILURES=()
TMPDIR_SMOKE="$(mktemp -d)"
cleanup() { rm -rf -- "$TMPDIR_SMOKE" 2>/dev/null || true; }
trap cleanup EXIT

ok()   { echo "OK: $*"; }
bad()  { echo "FAIL: $*" >&2; FAILURES+=("$*"); }
note() { echo "[smoke] $*"; }

# 读文件：先普通读，读不到再 sudo -n
read_file() {
  local f="$1"
  if [ -r "$f" ]; then cat -- "$f"; return 0; fi
  if command -v sudo >/dev/null 2>&1; then
    sudo -n cat -- "$f" 2>/dev/null && return 0
  fi
  return 1
}

# curl 取状态码；失败给 000
http_code() {
  local url="$1"
  shift
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' \
            --connect-timeout 15 --max-time "$CURL_TIMEOUT" "$@" "$url" 2>/dev/null || true)"
  printf '%s' "${code:-000}"
}

echo "=== [0] 环境 ==="
note "HOST=$(hostname 2>/dev/null || echo unknown) WHOAMI=$(id -un 2>/dev/null || echo unknown) UID=$(id -u 2>/dev/null || echo unknown)"
note "TIME=$(date '+%Y-%m-%d %H:%M:%S %z')"
note "EXPECT_VERSION=$EXPECT_VERSION"
note "EXPECT_NEXT=$EXPECT_NEXT"
note "BASE_URL=$BASE_URL  LOCAL_BASE=$LOCAL_BASE"
note "APP=$APP  SVC_WEB=$SVC_WEB"
note "NGINX_LOG=$NGINX_LOG  NGINX_TAIL=$NGINX_TAIL  NGINX_5XX_MAX=$NGINX_5XX_MAX"
note "JOURNAL_SINCE=$JOURNAL_SINCE  JOURNAL_MAX=$JOURNAL_MAX"

command -v curl >/dev/null 2>&1 || { echo "BLOCKER: 找不到 curl" >&2; exit 2; }

# ---------------------------------------------------------------------------
# 1. 页面与 API
# ---------------------------------------------------------------------------
echo "=== [1] HTTP ==="
# 页面跟随跳转（/ 可能 307 到 /login）；API 不跟随，避免 401 被重定向洗成 200。
for u in "/" "/login"; do
  code="$(http_code "$BASE_URL$u" -L)"
  echo "HTTP $BASE_URL$u -> $code"
  if [ "$code" = "200" ]; then ok "GET $u = 200"; else bad "GET $u 期望 200，实际 $code"; fi
done

code="$(http_code "$BASE_URL/api/bioskills")"
echo "HTTP $BASE_URL/api/bioskills -> $code"
if [ "$code" = "200" ]; then ok "GET /api/bioskills = 200"; else bad "GET /api/bioskills 期望 200，实际 $code"; fi

code="$(http_code "$LOCAL_BASE/")"
echo "HTTP $LOCAL_BASE/ -> $code"
case "$code" in
  5??|000) bad "本机 $LOCAL_BASE/ 返回 $code" ;;
  *) ok "本机 $LOCAL_BASE/ = $code" ;;
esac

# ---------------------------------------------------------------------------
# 2. 登录接口（证明 server 端模块能加载）
# ---------------------------------------------------------------------------
echo "=== [2] 登录 ==="
LOGIN_BODY="$TMPDIR_SMOKE/login.json"
LOGIN_CODE="$(curl -s -o "$LOGIN_BODY" -w '%{http_code}' \
  --connect-timeout 15 --max-time "$CURL_TIMEOUT" \
  -X POST "$BASE_URL/api/auth/login" -H 'Content-Type: application/json' \
  -d "{\"phone\":\"$DEMO_PHONE\",\"password\":\"$DEMO_PASSWORD\",\"mode\":\"password\"}" \
  2>/dev/null || echo 000)"
echo "LOGIN_HTTP=$LOGIN_CODE"
if [ "$LOGIN_CODE" = "200" ]; then
  ok "POST /api/auth/login = 200"
  if grep -q '"token"' "$LOGIN_BODY" 2>/dev/null; then
    echo "LOGIN_HAS_TOKEN=yes"
  else
    echo "LOGIN_HAS_TOKEN=no"
    bad "登录 200 但响应里没有 token 字段"
  fi
else
  # 失败响应里一般没有 token，截一段给人看；成功响应绝不打印（里面有 token）。
  head -c 300 "$LOGIN_BODY" 2>/dev/null || true
  echo
  bad "POST /api/auth/login 期望 200，实际 $LOGIN_CODE"
fi

# ---------------------------------------------------------------------------
# 2b. MCP 服务（对外 OAuth，端口 43128）
#     biomni-mcp 从 /opt/biomni/app 读 TS 源码（node_modules/.bin/tsx），
#     prod-apply.sh 覆盖 services/** 后必须重启它，否则进程跑旧代码。
#     这里做独立断言：43128 上必须应答 200 且自报 service=bioagent-mcp
#     （实测该端口曾经被别的 node 进程占着，只探端口不够）。
#     注意 /health 不是 MCP 的路由（实测 404），只用 / 作判据，/health 只记证据。
# ---------------------------------------------------------------------------
echo "=== [2b] MCP ==="
MCP_BASE="${MCP_BASE:-http://127.0.0.1:43128}"
MCP_BODY="$TMPDIR_SMOKE/mcp.json"
MCP_CODE="$(curl -sS -o "$MCP_BODY" -w '%{http_code}' \
  --connect-timeout 5 --max-time 5 "$MCP_BASE/" 2>/dev/null || true)"
MCP_CODE="${MCP_CODE:-000}"
echo "MCP_BASE=$MCP_BASE MCP_HTTP=$MCP_CODE"
echo "MCP_HEALTH_HTTP=$(http_code "$MCP_BASE/health")"
if [ "$MCP_CODE" = "200" ] && grep -q '"service"[[:space:]]*:[[:space:]]*"bioagent-mcp"' "$MCP_BODY" 2>/dev/null; then
  ok "MCP $MCP_BASE/ = 200 且 service=bioagent-mcp"
elif [ "$MCP_CODE" = "200" ]; then
  head -c 200 "$MCP_BODY" 2>/dev/null || true
  echo
  bad "SMOKE_MCP_FAIL $MCP_BASE/ = 200 但响应里没有 service=bioagent-mcp（43128 上可能是别的进程）"
else
  bad "SMOKE_MCP_FAIL $MCP_BASE/ 期望 200，实际 $MCP_CODE"
fi

# ---------------------------------------------------------------------------
# 3. journalctl：Cannot find module 计数
# ---------------------------------------------------------------------------
echo "=== [3] journal ==="
JOURNAL_TMP="$TMPDIR_SMOKE/journal.txt"
JOURNAL_OK=0
if journalctl -u "$SVC_WEB" --since "$JOURNAL_SINCE" --no-pager >"$JOURNAL_TMP" 2>/dev/null; then
  JOURNAL_OK=1
  echo "JOURNAL_SOURCE=direct"
elif command -v sudo >/dev/null 2>&1 \
     && sudo -n journalctl -u "$SVC_WEB" --since "$JOURNAL_SINCE" --no-pager >"$JOURNAL_TMP" 2>/dev/null; then
  JOURNAL_OK=1
  echo "JOURNAL_SOURCE=sudo"
fi

if [ "$JOURNAL_OK" = "1" ]; then
  JLINES="$(wc -l < "$JOURNAL_TMP" | tr -d ' ')"
  CFM="$(grep -c 'Cannot find module' "$JOURNAL_TMP" 2>/dev/null || true)"
  echo "JOURNAL_LINES=$JLINES"
  echo "CANNOT_FIND_MODULE=$CFM"
  if [ "${CFM:-0}" -gt "$JOURNAL_MAX" ]; then
    grep -n 'Cannot find module' "$JOURNAL_TMP" | tail -10 || true
    bad "journal 里 'Cannot find module' 出现 $CFM 次（上限 $JOURNAL_MAX）"
  else
    ok "'Cannot find module' 计数 = $CFM"
  fi
  echo "--- journal tail ---"
  tail -15 "$JOURNAL_TMP" || true
else
  if [ "$ALLOW_NO_JOURNAL" = "1" ]; then
    echo "WARN: 读不到 journal（ALLOW_NO_JOURNAL=1 已放行）—— 本项未验证" >&2
  else
    bad "读不到 journalctl -u $SVC_WEB（普通用户与 sudo -n 都不行），无法证明模块错误为 0"
  fi
fi

# ---------------------------------------------------------------------------
# 4. nginx 5xx
# ---------------------------------------------------------------------------
echo "=== [4] nginx 5xx ==="
NGINX_TMP="$TMPDIR_SMOKE/nginx.txt"
NGINX_OK=0
if [ -r "$NGINX_LOG" ]; then
  if cat -- "$NGINX_LOG" > "$NGINX_TMP" 2>/dev/null; then NGINX_OK=1; echo "NGINX_SOURCE=direct"; fi
fi
if [ "$NGINX_OK" = "0" ] && command -v sudo >/dev/null 2>&1; then
  if sudo -n cat -- "$NGINX_LOG" > "$NGINX_TMP" 2>/dev/null; then NGINX_OK=1; echo "NGINX_SOURCE=sudo"; fi
fi

if [ "$NGINX_OK" = "1" ]; then
  TAIL_TMP="$TMPDIR_SMOKE/nginx-tail.txt"
  tail -n "$NGINX_TAIL" "$NGINX_TMP" > "$TAIL_TMP"
  NLINES="$(wc -l < "$TAIL_TMP" | tr -d ' ')"
  # 两种口径都算，取较大者（宁可误报，不可漏报）：
  #   awk  $9       —— 标准 combined 格式的状态码字段
  #   grep '" 5xx ' —— 不依赖字段位置
  N5_AWK="$(awk '$9 ~ /^5[0-9][0-9]$/' "$TAIL_TMP" | wc -l | tr -d ' ')"
  N5_RE="$(grep -cE '"[[:space:]]*5[0-9][0-9][[:space:]]' "$TAIL_TMP" 2>/dev/null || true)"
  N5="$N5_AWK"
  if [ "${N5_RE:-0}" -gt "$N5" ]; then N5="$N5_RE"; fi
  echo "NGINX_LINES=$NLINES"
  echo "NGINX_5XX_AWK=$N5_AWK"
  echo "NGINX_5XX_REGEX=$N5_RE"
  echo "NGINX_5XX=$N5"
  if [ "${N5:-0}" -gt "$NGINX_5XX_MAX" ]; then
    echo "--- 最近的 5xx 行 ---"
    grep -E '"[[:space:]]*5[0-9][0-9][[:space:]]' "$TAIL_TMP" | tail -10 || true
    bad "nginx 近 $NGINX_TAIL 行里有 $N5 个 5xx（上限 $NGINX_5XX_MAX）"
  else
    ok "nginx 近 $NGINX_TAIL 行 5xx = $N5"
  fi
else
  if [ "$ALLOW_NO_NGINX" = "1" ]; then
    echo "WARN: 读不到 $NGINX_LOG（ALLOW_NO_NGINX=1 已放行）—— 本项未验证" >&2
  else
    bad "读不到 $NGINX_LOG（普通用户与 sudo -n 都不行），无法证明 5xx 为 0"
  fi
fi

# ---------------------------------------------------------------------------
# 5/6. 产物与版本戳
# ---------------------------------------------------------------------------
echo "=== [5] 版本戳 ==="
NEXT_ID=""
if NEXT_RAW="$(read_file "$APP/.next/BUILD_ID" 2>/dev/null)"; then
  NEXT_ID="$(printf '%s' "$NEXT_RAW" | tr -d '\r\n')"
else
  bad "读不到 $APP/.next/BUILD_ID"
fi
VERSION=""
if VER_RAW="$(read_file "$APP/VERSION" 2>/dev/null)"; then
  VERSION="$(printf '%s' "$VER_RAW" | tr -d '\r\n')"
else
  bad "读不到 $APP/VERSION"
fi
echo "NEXT_BUILD_ID=$NEXT_ID"
echo "VERSION=$VERSION"
if [ "$NEXT_ID" = "$EXPECT_NEXT" ]; then
  ok ".next/BUILD_ID 与 EXPECT_NEXT 一致"
else
  bad ".next/BUILD_ID 期望 $EXPECT_NEXT，实际 '$NEXT_ID'"
fi
if [ "$VERSION" = "$EXPECT_VERSION" ]; then
  ok "VERSION 与 EXPECT_VERSION 一致"
else
  bad "VERSION 期望 $EXPECT_VERSION，实际 '$VERSION'"
fi

# ---------------------------------------------------------------------------
# 7. 服务状态
# ---------------------------------------------------------------------------
echo "=== [6] 服务状态 ==="
if command -v systemctl >/dev/null 2>&1; then
  WEB_STATE="$(systemctl is-active "$SVC_WEB" 2>/dev/null || true)"
  echo "SVC_${SVC_WEB}=${WEB_STATE:-unknown}"
  if [ "${WEB_STATE:-}" = "active" ]; then
    ok "$SVC_WEB active"
  else
    bad "$SVC_WEB 不是 active（state=${WEB_STATE:-unknown}）"
  fi
  # 只作证据，不判定：网关已退役（inactive 是预期），worker/broker 由 prod-apply 负责
  for u in biomni-agent-worker biomni-broker biomni-gateway; do
    st="$(systemctl is-active "$u" 2>/dev/null || true)"
    echo "SVC_${u}=${st:-absent}"
  done
  # biomni-mcp 必须 active（prod-apply 会重启它；重启失败要在这里判红）
  MCP_UNIT="${SVC_MCP:-biomni-mcp}"
  if systemctl cat "$MCP_UNIT" >/dev/null 2>&1; then
    MCP_ST="$(systemctl is-active "$MCP_UNIT" 2>/dev/null || true)"
    echo "SVC_${MCP_UNIT}=${MCP_ST:-unknown}"
    if [ "${MCP_ST:-}" = "active" ]; then
      ok "$MCP_UNIT active"
    else
      bad "SMOKE_MCP_FAIL $MCP_UNIT 不是 active（state=${MCP_ST:-unknown}）"
    fi
  else
    echo "SVC_${MCP_UNIT}=absent"
  fi
else
  echo "WARN: 找不到 systemctl，跳过服务状态检查" >&2
fi

# ---------------------------------------------------------------------------
# 结论
# ---------------------------------------------------------------------------
echo "=== [7] 结论 ==="
echo "CHECKS_FAILED=${#FAILURES[@]}"
if [ "${#FAILURES[@]}" -eq 0 ]; then
  echo "SMOKE_OK"
  exit 0
fi
for f in "${FAILURES[@]}"; do
  echo "SMOKE_FAIL_ITEM=$f"
done
echo "SMOKE_FAIL"
exit 1
