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
#   唯一例外是 nginx access.log：日志没开 / 为空时无法证明 5xx 为 0，但也不该因此
#   卡死发版 —— 这种情况只打 SMOKE_LOG_EMPTY=1 / NGINX_LOG_MISSING=1 明说「检查未生效」，
#   需要严格时设 NGINX_5XX_STRICT=1。
#
# 检查项（SKILL.md §2.9）：
#   1. 首页 / 登录页 / /api/bioskills 全 200
#   2. POST /api/auth/login（demo 账号）200 —— 证明 server 端模块真的能加载
#   2b. MCP 服务：**两条都要**满足才判活 ——
#       (1) GET http://127.0.0.1:43128/healthz 必须 200（/health 是 404 别用；
#           /mcp 无凭据 GET 返回 405 属正常，不能判活）；
#       (2) GET http://127.0.0.1:43128/ 必须自报 "service": "bioagent-mcp"。
#       只判 200 会假绿：这个端口历史上被别的 node 进程占用过，别人的 /healthz 也 200。
#       unit 不存在则 SVC_MCP_ABSENT 跳过
#   3. journalctl -u biomni --since '5 minutes ago' | grep -c 'Cannot find module' == 0
#   4. nginx 5xx：**只统计「本次起服之后」的窗口**（ActiveEnterTimestamp(biomni) 之后），
#      默认读 vhost 日志 /var/log/nginx/bioagent.access.log（回退 access.log）。
#      窗口外的 5xx 只打 `NGINX_5XX_BEFORE_START=` 作对照，不参与判定 —— 停机窗口里的
#      502 属预期，不需要白名单。读的是 access.log 时额外打 `WARN: 该文件不是 vhost
#      访问日志（疑似 80 端口跳转日志），5xx 指标可能无效`。
#      日志为空 / 缺失时默认**不 fail**，只打 SMOKE_LOG_EMPTY=1 或 NGINX_LOG_MISSING=1
#      并明说「5xx 检查未生效」（可观测降级）；需要严格设 NGINX_5XX_STRICT=1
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
#   MCP_BASE            默认 http://127.0.0.1:43128（判据是 /healthz==200 且 / 自报
#                       service=bioagent-mcp，两条都要）
#   MCP_PORT            默认 43128（只用于失败信息里定位，不参与连接）
#   BASE_URL            默认 https://bioagent.cloud
#   LOCAL_BASE          默认 http://127.0.0.1:3000（只作证据，5xx 才判失败）
#   NGINX_LOG           默认 /var/log/nginx/bioagent.access.log（vhost 日志；
#                       不存在时回退 /var/log/nginx/access.log —— 那个只是 80 端口跳转日志，
#                       读它时 5xx 恒为 0，脚本会打 WARN）
#   NGINX_TAIL          默认 3000（扫描的行数上限，窗口本身由起服时刻决定）
#   NGINX_SINCE         覆盖起服时刻（默认自己取 systemctl show ActiveEnterTimestamp）
#   NGINX_ALL           1 = 不用窗口，按整份日志统计（旧行为，仅排障用）
#   NGINX_5XX_MAX       默认 0（严格）；放宽必须写进发布说明
#   NGINX_5XX_STRICT    1 = 日志为空 / 读不到时判失败（默认 0：降级但打标记）
#   JOURNAL_SINCE       默认 '5 minutes ago'
#   JOURNAL_MAX         默认 0（严格）
#   ALLOW_NO_JOURNAL    1 = journal 读不到时不判失败（默认 0：读不到就是没证明）
#   ALLOW_NO_NGINX      1 = 兼容老开关；2026-12-05 起「读不到 nginx 日志」默认就不 fail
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
# 实测 2026-12-06：/var/log/nginx/access.log **只是 80 端口的跳转日志**（2502 字节 / 15 行），
# 而 5xx 真实发生在 /var/log/nginx/bioagent.access.log（89KB / 723 行）。
# 只读 access.log 会让「5xx = 0」永远成立 —— 假绿灯比不检查更危险。所以 vhost 日志优先。
DEFAULT_NGINX_LOG=/var/log/nginx/bioagent.access.log
[ -f "$DEFAULT_NGINX_LOG" ] || DEFAULT_NGINX_LOG=/var/log/nginx/access.log
NGINX_LOG="${NGINX_LOG:-$DEFAULT_NGINX_LOG}"
NGINX_TAIL="${NGINX_TAIL:-3000}"
NGINX_5XX_MAX="${NGINX_5XX_MAX:-0}"
# 只统计「本次起服之后」的窗口：默认由 systemctl show -p ActiveEnterTimestamp 自己取，
# 单独跑冒烟也正确（不依赖调用方）。NGINX_SINCE 可显式覆盖，NGINX_ALL=1 退回整份统计。
NGINX_SINCE="${NGINX_SINCE:-}"
NGINX_ALL="${NGINX_ALL:-0}"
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
#     判活用 /healthz（实测 200）；/health 是 404，别用；/mcp 是 OAuth 端点，
#     无凭据 GET 返回 405 属正常（换一版实现可能变 401/400），绝不能拿它判活。
#     断言只在 unit 存在时执行：unit 不存在就打 SVC_MCP_ABSENT 跳过，不 fail。
# ---------------------------------------------------------------------------
echo "=== [2b] MCP ==="
MCP_BASE="${MCP_BASE:-http://127.0.0.1:43128}"
MCP_UNIT="${SVC_MCP:-biomni-mcp}"
MCP_PORT="${MCP_PORT:-43128}"
MCP_PATH="/healthz"
# 判据是**两条都要**：/healthz == 200 且 / 自报 service=bioagent-mcp。
# 只判 200 会假绿：实测这个端口历史上真的被别的 node 进程占用过（README「Plan/Execute
# 网关（已退役）」段记着），别人的 /healthz 也是 200。自报身份把「端口活着」升级成
# 「是 BioAgent 的 MCP 活着」。实测产机 / 返回
# {"status":"ok","service":"bioagent-mcp","protocol":"2025-06-18","version":"0.1.0"}，
# 所以这条今天不会假红。
MCP_ID_EXPECT="bioagent-mcp"
if command -v systemctl >/dev/null 2>&1 && ! systemctl cat "$MCP_UNIT" >/dev/null 2>&1; then
  echo "SVC_MCP_ABSENT=$MCP_UNIT（产机没有这个 unit，MCP 断言跳过）"
else
  MCP_CODE="$(curl -sS -o /dev/null -w '%{http_code}' \
    --connect-timeout 5 --max-time 5 "$MCP_BASE$MCP_PATH" 2>/dev/null || true)"
  MCP_CODE="${MCP_CODE:-000}"
  MCP_ROOT_BODY="$TMPDIR_SMOKE/mcp-root.json"
  MCP_ID=""
  if curl -sS -o "$MCP_ROOT_BODY" --connect-timeout 5 --max-time 5 "$MCP_BASE/" >/dev/null 2>&1; then
    if grep -q '"service"[[:space:]]*:[[:space:]]*"bioagent-mcp"' "$MCP_ROOT_BODY" 2>/dev/null; then
      MCP_ID="$MCP_ID_EXPECT"
    fi
  fi
  echo "MCP_PROBE unit=$MCP_UNIT port=$MCP_PORT path=$MCP_PATH code=$MCP_CODE self_id=${MCP_ID:-unknown}"
  if [ "$MCP_CODE" = "200" ] && [ "$MCP_ID" = "$MCP_ID_EXPECT" ]; then
    ok "MCP $MCP_BASE$MCP_PATH = 200 且服务自报 service=$MCP_ID_EXPECT"
  else
    bad "SMOKE_MCP_FAIL unit=$MCP_UNIT port=$MCP_PORT path=$MCP_PATH code=$MCP_CODE self_id=${MCP_ID:-unknown}（要求 /healthz==200 且 $MCP_BASE/ 自报 service=$MCP_ID_EXPECT）"
    head -c 200 "$MCP_ROOT_BODY" 2>/dev/null || true
    echo
  fi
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
# 4. nginx 5xx —— 只统计「本次起服之后」的窗口
#
# 2026-12-06 的两个实测事实（QA 独立复核）：
#   ① 默认文件读错了：access.log 只是 80 端口跳转日志（2502 字节 / 15 行），
#      真实 vhost 日志是 bioagent.access.log（89KB / 723 行）。读 access.log 时
#      「5xx = 0」永远成立 —— 那是假绿灯，比不检查更危险。默认值已改成后者（见文件头）。
#   ② 统计口径太粗：「近 3000 行」把**停机窗口**里的 502 也算成了故障。实测
#      01:18:51 停服 → 01:19:07 Ready，期间 01:18:54 / 01:19:05 两条
#      `POST /api/agents/claim` 502（Connection refused 127.0.0.1:3000）属**预期内停机**。
# 所以判据改成「ActiveEnterTimestamp(biomni) 之后的行」，窗口外的条数只作对照打印
# （NGINX_5XX_BEFORE_START），不参与判定；这样不需要任何白名单。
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

# 起服时刻（本次发版真正开始对外服务的时刻）。单独跑冒烟也能自己取，不依赖调用方。
# 优先要 **epoch**：`systemctl show` 的默认文本是 `Sun 2026-12-06 01:19:07 CST`，
# 而 `CST` 在不同 tzdata 下可能被解析成中国或美国中部时区（实测 Git Bash 会按 -0600 算，
# 窗口直接错 14 小时）。`--timestamp=unix` 给的是无歧义的 epoch，只有在它拿不到时才退回文本。
SMOKE_START_RAW="$NGINX_SINCE"
SMOKE_START_EPOCH=""
if command -v systemctl >/dev/null 2>&1; then
  SMOKE_START_RAW="${SMOKE_START_RAW:-$(systemctl show -p ActiveEnterTimestamp --value "$SVC_WEB" 2>/dev/null || true)}"
  if [ -z "${NGINX_SINCE}" ]; then
    _u="$(systemctl show -p ActiveEnterTimestamp --timestamp=unix --value "$SVC_WEB" 2>/dev/null | tr -d '\r@' || true)"
    [[ "$_u" =~ ^[0-9]+$ ]] && SMOKE_START_EPOCH="$_u"
  fi
fi
if [ -z "$SMOKE_START_EPOCH" ] && [ -n "$SMOKE_START_RAW" ]; then
  SMOKE_START_EPOCH="$(date -d "$SMOKE_START_RAW" +%s 2>/dev/null || true)"
fi
SMOKE_SINCE_KEY=""
if [ -n "$SMOKE_START_EPOCH" ]; then
  SMOKE_SINCE_KEY="$(date -d "@$SMOKE_START_EPOCH" '+%Y%m%d%H%M%S' 2>/dev/null || true)"
fi
echo "NGINX_SINCE=${SMOKE_START_RAW:-<unknown>}"
echo "NGINX_SINCE_EPOCH=${SMOKE_START_EPOCH:-<unknown>}"
if [ "$NGINX_ALL" = "1" ]; then
  echo "NGINX_WINDOW=off（NGINX_ALL=1，按整份日志统计）"
elif [ -z "$SMOKE_SINCE_KEY" ]; then
  echo "WARN: 取不到本次起服时刻（systemctl show -p ActiveEnterTimestamp --value $SVC_WEB），退化为整份日志统计" >&2
  echo "NGINX_WINDOW=off（无起服时刻）"
else
  echo "NGINX_WINDOW=since:$SMOKE_SINCE_KEY"
fi

if [ "$NGINX_OK" = "1" ]; then
  # 「读错文件」必须在输出里看得见，不能静默通过
  case "$(basename -- "$NGINX_LOG")" in
    access.log|access_log)
      echo "NGINX_LOG_NOT_VHOST=1"
      echo "WARN: 该文件不是 vhost 访问日志（疑似 80 端口跳转日志），5xx 指标可能无效：$NGINX_LOG" >&2
      ;;
  esac

  TAIL_TMP="$TMPDIR_SMOKE/nginx-tail.txt"
  FIVE_TMP="$TMPDIR_SMOKE/nginx-5xx.txt"
  tail -n "$NGINX_TAIL" "$NGINX_TMP" > "$TAIL_TMP"
  NLINES="$(wc -l < "$TAIL_TMP" | tr -d ' ')"
  if [ "$NLINES" -ge "$NGINX_TAIL" ]; then
    echo "WARN: 日志已达 NGINX_TAIL=$NGINX_TAIL 上限，窗口可能被截断（需要时调大）" >&2
  fi
  if [ "$NLINES" -eq 0 ]; then
    # 实测产机 /var/log/nginx/access.log 曾是 0 字节：此时「5xx == 0」会静默通过，
    # 等于什么都没证明。默认把它做成**可观测的降级**（打标记 + 明说不生效，不 fail），
    # 需要严格时用 NGINX_5XX_STRICT=1 让空日志直接判失败。
    echo "SMOKE_LOG_EMPTY=1"
    echo "NGINX_LINES=0"
    echo "WARN: $NGINX_LOG 是空文件（0 行）—— 5xx 检查未生效，本项不判失败" >&2
    if [ "${NGINX_5XX_STRICT:-0}" = "1" ]; then
      bad "SMOKE_LOG_EMPTY=1 $NGINX_LOG 为空，NGINX_5XX_STRICT=1 要求非空"
    fi
  else
    # 逐行把 [dd/Mon/yyyy:HH:MM:SS 折叠成 YYYYMMDDHHMMSS 与起服时刻比字符串（同为 +08:00）。
    # 两种 5xx 口径都算，取较大者（awk $9 状态码字段 / grep '" 5xx ' 不依赖字段位置）。
    read -r WIN_WIN WIN_WIN5 WIN_OUT WIN_OUT5 WIN_ALL5 < <(awk -v since="$SMOKE_SINCE_KEY" \
      -v all="$NGINX_ALL" -v offend="$FIVE_TMP" '
      BEGIN{ split("Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec", mn, " "); for (i in mn) mon[mn[i]] = i }
      {
        key=""
        if (match($0, /\[[0-9][0-9]\/[A-Za-z][A-Za-z][A-Za-z]\/[0-9][0-9][0-9][0-9]:[0-9][0-9]:[0-9][0-9]:[0-9][0-9] /)) {
          t = substr($0, RSTART+1, 20)
          m = mon[substr(t,4,3)]
          if (m > 0) key = substr(t,8,4) sprintf("%02d", m) substr(t,1,2) substr(t,13,2) substr(t,16,2) substr(t,19,2)
        }
        is5 = ($9 ~ /^5[0-9][0-9]$/) || ($0 ~ /"[[:space:]]*5[0-9][0-9][[:space:]]/)
        inwin = 1
        if (all != "1" && since != "" && key != "") inwin = (key >= since)
        if (inwin) { w++; if (is5) { w5++; print $0 > offend } } else { o++; if (is5) o5++ }
        if (is5) t5++
      }
      END{ printf "%d %d %d %d %d\n", w+0, w5+0, o+0, o5+0, t5+0 }' "$TAIL_TMP")
    N5="$WIN_WIN5"
    echo "NGINX_LOG_READ=$NGINX_LOG"
    echo "NGINX_LINES=$NLINES"
    echo "NGINX_WINDOW_LINES=${WIN_WIN:-0}"
    echo "NGINX_5XX=$N5"
    echo "NGINX_5XX_WHOLE_FILE=${WIN_ALL5:-0}"
    echo "NGINX_5XX_BEFORE_START=${WIN_OUT5:-0}   # 仅作对照，不参与判定（停机窗口内的 502 落在这里）"
    if [ "${WIN_WIN:-0}" -eq 0 ] && [ "$NGINX_ALL" != "1" ]; then
      # 窗口为空 = 什么都证明了。宁可吵一句，也不要让它静默绿。
      echo "NGINX_WINDOW_EMPTY=1"
      echo "WARN: 起服时刻之后没有任何日志行（起服 $SMOKE_START_RAW / 键 $SMOKE_SINCE_KEY）—— 可能晚于日志末尾或时区不一致，本项等于没验" >&2
    fi
    if [ "${N5:-0}" -gt "$NGINX_5XX_MAX" ]; then
      echo "--- 起服之后的 5xx 行 ---"
      tail -10 "$FIVE_TMP" 2>/dev/null || true
      bad "nginx 起服后窗口内 5xx = $N5（上限 $NGINX_5XX_MAX；文件 $NGINX_LOG）"
    elif [ "${WIN_WIN:-0}" -eq 0 ] && [ "$NGINX_ALL" != "1" ]; then
      # 「窗口为空」不能说 OK：那等于什么都没验（上面已打 WARN 与 NGINX_WINDOW_EMPTY=1）
      echo "NOTE: 5xx 断言未生效（窗口为空），不计为通过、也不判失败"
    else
      ok "nginx 起服后窗口内 5xx = $N5（文件 $NGINX_LOG，窗口 ${WIN_WIN:-0} 行 / 整份 $NLINES 行）"
    fi
  fi
else
  # 缺文件 / 读不到：同样做成可观测降级，不 fail（否则日志没开的那台机器永远发不了版）。
  echo "NGINX_LOG_MISSING=1"
  echo "WARN: 读不到 $NGINX_LOG（普通用户与 sudo -n 都不行）—— 5xx 检查未生效，本项不判失败" >&2
  if [ "$ALLOW_NO_NGINX" != "1" ]; then
    echo "WARN: 未设 ALLOW_NO_NGINX=1 也按降级处理（2026-12-05 起默认不 fail）；需要严格请设 NGINX_5XX_STRICT=1" >&2
  fi
  if [ "${NGINX_5XX_STRICT:-0}" = "1" ]; then
    bad "NGINX_LOG_MISSING=1 读不到 $NGINX_LOG，NGINX_5XX_STRICT=1 要求可读"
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
