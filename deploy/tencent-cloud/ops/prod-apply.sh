#!/usr/bin/env bash
# prod-apply.sh —— 在产机（ubuntu@1.117.65.211）上把一次发版落位。
#
# 调用契约（由 deploy/tencent-cloud/release-gcp.sh 决定，不要改）：
#
#   DRY_RUN（只快照，不改任何东西）：
#     cd /tmp && sudo -n env DRY_RUN=1 bash prod-apply.sh <SHORT> <FULL>
#     release-gcp.sh 的判据：日志里必须出现 `DRY_RUN: 未做任何变更`
#
#   正式（additive，禁 --accept-data-loss）：
#     cd /tmp && sudo -n bash prod-apply.sh <SHORT> <FULL>
#     release-gcp.sh 的判据：日志里必须出现 `APPLY_DONE`
#
#   产物由 release-gcp.sh 第 4 步 scp 到 /tmp/bg-ship-<SHORT>/：
#     next-<SHORT>.tgz  src-<SHORT>-slim.tgz  prune-deleted-<SHORT>.sh
#
# 顺序（任何一步失败都把服务留在**停服**状态，绝不留半残）：
#   0 参数校验 → 1 只读现状 → 2 产物校验 + 依赖漂移检测 → [DRY_RUN 到此为止]
#   3 备份 + 回滚点 → 4 停服 → 5 解压 src + rsync .next → 6 删除集
#   → 7 数据库（只加不删）→ 8 chown → 9 worker/broker → 10 启动 + 本机 HTTP 复核
#
# 硬规则（SKILL.md §0）：
#   * 服务器永不构建：本脚本不含 next build / npm ci。
#   * 数据库只加不删：默认**不**跑 `prisma db push`；加列走 ensure-sqlite-additive.sh。
#   * 落位必须 `rsync -a --delete --exclude '/cache/'`，且产物里软链必须为 0。
#
# 环境变量（都有默认值，本次发版不需要改）：
#   APP                  默认 /opt/biomni/app
#   ENV_FILE             默认 /opt/biomni/biomni.env
#   RELEASES_DIR         默认 /opt/biomni/releases     （回滚点）
#   BACKUPS_DIR          默认 /opt/biomni/backups      （库备份）
#   RUN_USER             默认 biomni
#   SVC_WEB              默认 biomni
#   SVC_MCP              默认 biomni-mcp（**必须重启**：它 WorkingDirectory=/opt/biomni/app，
#                          ExecStart 是 node_modules/.bin/tsx services/mcp-server/index.ts，
#                          tsx 启动时把 TS 载入内存；本脚本覆盖了 services/** 却不重启它，
#                          就会出现「磁盘是新代码、进程跑旧代码」，且没有任何日志告警）
#   SVC_WORKER           默认 biomni-agent-worker（产机实测**不存在**，会打印 UNIT_ABSENT）
#   SVC_BROKER           默认 biomni-broker（产机实测**不存在**，同上）
#   SVC_GATEWAY          默认 biomni-gateway           （**只报告状态，绝不启停**：网关已退役）
#   WORKER_MODE          auto | require | skip，默认 auto
#                          auto    = 有 worker-<SHORT>.tgz 就装；没有就重启并打印 STALE 告警
#                          require = worker 代码不在 FULL 就直接失败（不碰服务）
#                          skip    = 完全不碰 worker / broker
#   DB_PUSH              1 = 允许跑一次不带 --accept-data-loss 的 prisma db push，默认 0
#   CHOWN_SCOPE          app | next，默认 app
#   ALLOW_DEP_DRIFT      1 = 允许依赖键（dependencies/devDependencies/optionalDependencies）
#                        或 package-lock.json 与线上不一致，默认 0。
#                        漂移判定只看这三个依赖键的规范化 sha + lock 整文件 sha，
#                        scripts / version 这类非依赖字段变化不算漂移。
#                        注意：放行不等于装依赖 —— 本脚本永远不跑 npm ci。
#   ALLOW_MISSING_PRUNE  1 = 允许缺 prune-deleted-<SHORT>.sh，默认 0
#   HTTP_LOCAL_RETRIES   本机 HTTP 复核重试次数，默认 12
#   HTTP_LOCAL_SLEEP     每次间隔秒数，默认 5
#   LOCAL_BASE           默认 http://127.0.0.1:3000
#
# 退出码：0 成功；2 参数/环境；3 备份；4 产物；5 依赖漂移；6 删除集；7 落位/启动
set -Eeuo pipefail

# ---------------------------------------------------------------------------
# 基础工具
# ---------------------------------------------------------------------------
STOPPED=()
STARTED=()
ROLLBACK_POINT=""
DB_BACKUP=""
TS="$(date +%Y%m%d-%H%M%S)"

log()  { echo "$*"; }
warn() { echo "WARN: $*" >&2; }

unit_exists() { systemctl cat "$1" >/dev/null 2>&1; }

svc_state() {
  local u="$1" st
  if ! unit_exists "$u"; then printf 'absent'; return 0; fi
  st="$(systemctl is-active "$u" 2>/dev/null || true)"
  printf '%s' "${st:-unknown}"
}

emergency_stop() {
  local u any=0
  if [ "${#STOPPED[@]}" -eq 0 ]; then return 0; fi
  for u in "${STOPPED[@]}"; do
    if unit_exists "$u"; then
      systemctl stop "$u" 2>/dev/null || true
      echo "LEFT_STOPPED=$u"
      any=1
    fi
  done
  if [ "$any" = "1" ]; then
    echo "SERVICES_LEFT_STOPPED=${STOPPED[*]}"
    rollback_hint
  fi
}

rollback_hint() {
  cat >&2 <<EOF
回滚（人工执行，本脚本不会自动回滚；只能回退 .next，node_modules 不随版本切换）：
  # 回滚点里的 source-sha 是这个 .next 对应的源码版本
  sudo rsync -a --delete --exclude '/cache/' --exclude '/node_modules' --exclude '/source-sha' \\
    ${ROLLBACK_POINT:-<回滚点未创建>}/ ${APP:-/opt/biomni/app}/.next/
  sudo chown -R ${RUN_USER:-biomni}:${RUN_USER:-biomni} ${APP:-/opt/biomni/app}/.next
  # 版本戳要一起改回 source-sha，否则 VERSION 与实际产物不符（prod-smoke 会红）
  sudo cat ${ROLLBACK_POINT:-<回滚点未创建>}/source-sha > ${APP:-/opt/biomni/app}/VERSION 2>/dev/null || true
  sudo systemctl start ${SVC_WEB:-biomni}
  # 库回滚（仅当本次改了库）：${DB_BACKUP:-<未备份>}，先停服再还原，见 SKILL.md §3
EOF
}

fail() {
  local rc="$1"
  shift
  echo "BLOCKER: $*" >&2
  emergency_stop
  exit "$rc"
}

on_err() {
  local rc=$?
  echo "APPLY_FAILED rc=$rc line=${1:-?}" >&2
  emergency_stop
  exit "$rc"
}
trap 'on_err "$LINENO"' ERR

as_user() {
  if [ "$(id -u)" -ne 0 ]; then
    "$@"
    return 0
  fi
  if command -v sudo >/dev/null 2>&1; then
    sudo -u "$RUN_USER" "$@"
  elif command -v runuser >/dev/null 2>&1; then
    runuser -u "$RUN_USER" -- "$@"
  else
    echo "BLOCKER: 找不到 sudo / runuser，无法切到 $RUN_USER" >&2
    return 1
  fi
}

stop_unit() {
  local u="$1" st
  if ! unit_exists "$u"; then echo "UNIT_ABSENT=$u"; return 0; fi
  st="$(systemctl is-active "$u" 2>/dev/null || true)"
  echo "STOPPING=$u was=${st:-unknown}"
  systemctl stop "$u"
  STOPPED+=("$u")
  echo "STOPPED=$u"
}

start_unit() {
  local u="$1"
  if ! unit_exists "$u"; then echo "UNIT_ABSENT=$u"; return 0; fi
  systemctl start "$u"
  STARTED+=("$u")
  echo "STARTED=$u"
}

# tar 成员 sha256；成员不存在时返回空串
tar_member_sha() {
  local t="$1" m="$2" out
  out="$(tar -xzOf "$t" "$m" 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
  if [ -z "$out" ] || [ "$out" = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" ]; then
    out="$(tar -xzOf "$t" "./$m" 2>/dev/null | sha256sum | cut -d' ' -f1 || true)"
  fi
  if [ "$out" = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855" ]; then
    out=""
  fi
  printf '%s' "$out"
}

file_sha() {
  local f="$1"
  if [ -f "$f" ]; then sha256sum "$f" | cut -d' ' -f1; else printf 'absent'; fi
}

# P0-3(b)：依赖键的规范化 sha。
# 只取 dependencies / devDependencies / optionalDependencies 三个键，键名排序后
# 序列化再取 sha256 前 16 位 —— scripts、version 这类非依赖字段变化不计入。
# stdin 收 package.json 内容；解析器优先 node（跑 Next 的机器必然有），其次 python3。
# 两者都没有时返回非 0，调用方降级为整文件 sha 比较。
dep_keys_sha() {
  if command -v node >/dev/null 2>&1; then
    node -e '
      const fs=require("fs"),crypto=require("crypto");
      let j; try { j=JSON.parse(fs.readFileSync(0,"utf8")); } catch(e) { process.exit(3); }
      const norm=o=>JSON.stringify(Object.keys(o||{}).sort().reduce((a,k)=>(a[k]=o[k],a),{}));
      const sha=s=>crypto.createHash("sha256").update(s).digest("hex").slice(0,16);
      process.stdout.write(["dependencies","devDependencies","optionalDependencies"]
        .map(k=>k+"="+sha(norm(j[k]))).join(" "));
    ' 2>/dev/null && return 0
  fi
  if command -v python3 >/dev/null 2>&1; then
    python3 -c '
import sys, json, hashlib
j = json.load(sys.stdin)
def sha(o):
    s = json.dumps({k: o[k] for k in sorted(o)}, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(s.encode()).hexdigest()[:16]
sys.stdout.write(" ".join(k + "=" + sha(j.get(k) or {})
                 for k in ("dependencies", "devDependencies", "optionalDependencies")))
' 2>/dev/null && return 0
  fi
  return 1
}

verify_http_local() {
  local i code
  code=000
  for i in $(seq 1 "$HTTP_LOCAL_RETRIES"); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$LOCAL_BASE/" 2>/dev/null || echo 000)"
    echo "HTTP_LOCAL_TRY=$i code=$code"
    case "$code" in
      2??|3??) echo "HTTP_LOCAL=$code"; return 0 ;;
    esac
    sleep "$HTTP_LOCAL_SLEEP"
  done
  echo "HTTP_LOCAL=$code"
  return 1
}

# ---------------------------------------------------------------------------
# 0. 参数与环境
# ---------------------------------------------------------------------------
if [ "$#" -ne 2 ]; then
  echo "用法: sudo [-n] [env DRY_RUN=1] bash prod-apply.sh <SHORT 8位hex> <FULL 40位hex>" >&2
  exit 2
fi

SHORT="$1"
FULL="$2"

[[ "$SHORT" =~ ^[0-9a-f]{8}$ ]]  || { echo "BLOCKER: SHORT 必须是 8 位小写十六进制，拿到 '$SHORT'" >&2; exit 2; }
[[ "$FULL"  =~ ^[0-9a-f]{40}$ ]] || { echo "BLOCKER: FULL 必须是 40 位小写十六进制，拿到 '$FULL'" >&2; exit 2; }
[ "${FULL:0:8}" = "$SHORT" ] || { echo "BLOCKER: SHORT($SHORT) 不是 FULL 的前 8 位(${FULL:0:8})" >&2; exit 2; }

APP="${APP:-/opt/biomni/app}"
ENV_FILE="${ENV_FILE:-/opt/biomni/biomni.env}"
RELEASES_DIR="${RELEASES_DIR:-/opt/biomni/releases}"
BACKUPS_DIR="${BACKUPS_DIR:-/opt/biomni/backups}"
RUN_USER="${RUN_USER:-biomni}"
SVC_WEB="${SVC_WEB:-biomni}"
SVC_MCP="${SVC_MCP:-biomni-mcp}"
SVC_WORKER="${SVC_WORKER:-biomni-agent-worker}"
SVC_BROKER="${SVC_BROKER:-biomni-broker}"
SVC_GATEWAY="${SVC_GATEWAY:-biomni-gateway}"
WORKER_MODE="${WORKER_MODE:-auto}"
DB_PUSH="${DB_PUSH:-0}"
CHOWN_SCOPE="${CHOWN_SCOPE:-app}"
ALLOW_DEP_DRIFT="${ALLOW_DEP_DRIFT:-0}"
ALLOW_MISSING_PRUNE="${ALLOW_MISSING_PRUNE:-0}"
HTTP_LOCAL_RETRIES="${HTTP_LOCAL_RETRIES:-12}"
HTTP_LOCAL_SLEEP="${HTTP_LOCAL_SLEEP:-5}"
LOCAL_BASE="${LOCAL_BASE:-http://127.0.0.1:3000}"
DRY_RUN="${DRY_RUN:-0}"

DB="$APP/prisma/dev.db"
# STAGE / WORKER_LINK 允许覆盖只是为了在非产机环境做演练；默认值就是 release-gcp.sh 的契约。
STAGE="${STAGE:-/tmp/bg-ship-$SHORT}"
WORKER_LINK="${WORKER_LINK:-/opt/biomni/worker}"
NEXT_TAR="$STAGE/next-$SHORT.tgz"
SRC_TAR="$STAGE/src-$SHORT-slim.tgz"
PRUNE_SH="$STAGE/prune-deleted-$SHORT.sh"
WORKER_TAR="$STAGE/worker-$SHORT.tgz"

case "$WORKER_MODE" in auto|require|skip) : ;; *) echo "BLOCKER: 未知 WORKER_MODE=$WORKER_MODE（auto|require|skip）" >&2; exit 2 ;; esac
case "$CHOWN_SCOPE" in app|next) : ;; *) echo "BLOCKER: 未知 CHOWN_SCOPE=$CHOWN_SCOPE（app|next）" >&2; exit 2 ;; esac

log "=== [0] 参数 ==="
log "SHORT=$SHORT"
log "FULL=$FULL"
log "APP=$APP"
log "STAGE=$STAGE"
log "DRY_RUN=$DRY_RUN"
log "WORKER_MODE=$WORKER_MODE  DB_PUSH=$DB_PUSH  CHOWN_SCOPE=$CHOWN_SCOPE"
log "TS=$TS"
log "HOST=$(hostname) WHOAMI=$(id -un) UID=$(id -u)"

[ "$(id -u)" -eq 0 ] || { echo "BLOCKER: prod-apply.sh 必须以 root 运行（sudo -n bash prod-apply.sh ...）" >&2; exit 2; }

for t in tar gzip sha256sum rsync curl systemctl find; do
  command -v "$t" >/dev/null 2>&1 || { echo "BLOCKER: 产机缺命令：$t" >&2; exit 2; }
done
[ -d "$APP" ] || { echo "BLOCKER: APP 不存在：$APP" >&2; exit 2; }

# ---------------------------------------------------------------------------
# 1. 产线现状（全部只读）
# ---------------------------------------------------------------------------
log "=== [1] 产线现状（只读） ==="
log "PRE_STATUS=$(svc_state "$SVC_WEB") $(svc_state "$SVC_MCP") $(svc_state "$SVC_WORKER") $(svc_state "$SVC_BROKER") $(svc_state "$SVC_GATEWAY")"
log "PRE_VERSION=$(cat "$APP/VERSION" 2>/dev/null || echo absent)"
log "PRE_BUILD_ID=$(cat "$APP/BUILD_ID" 2>/dev/null || echo absent)"
log "PRE_NEXT=$(cat "$APP/.next/BUILD_ID" 2>/dev/null || echo absent)"
PRE_WORKER_REAL="$(readlink -f "$WORKER_LINK" 2>/dev/null || echo absent)"
log "PRE_WORKER_LINK=$PRE_WORKER_REAL"
PRE_WORKER_SHA=""
if [ "$PRE_WORKER_REAL" != "absent" ] && [ -d "$PRE_WORKER_REAL" ]; then
  PRE_WORKER_SHA="$(basename "$PRE_WORKER_REAL")"
fi
log "PRE_WORKER_SHA=${PRE_WORKER_SHA:-unknown}"
log "PRE_DISK=$(df -h / | tail -1)"
log "PRE_APP_SIZE=$(du -sh "$APP" 2>/dev/null | cut -f1 || echo unknown)"
log "PRE_APP_ENV=$([ -f "$APP/.env" ] && echo present || echo absent)"
log "PRE_SERVICE_ENV=$([ -f "$ENV_FILE" ] && echo present || echo absent)"
log "PRE_DB=$([ -f "$DB" ] && echo present || echo absent)"

# env 关键键：只打印「在/不在」与开关类非机密值；机密一律不打印值。
if [ -f "$ENV_FILE" ]; then
  for k in DATABASE_URL LIVE_PAYMENTS SMS_SANDBOX SMS_PROVIDER PAYMENT_SANDBOX \
           BIOMNI_ALLOW_STUB_PRODUCTION BIOMNI_GATEWAY_HOST BIOMNI_CONTROL_PROXY BIOMNI_GATEWAY_TOKEN; do
    if grep -q "^${k}=" "$ENV_FILE" 2>/dev/null; then
      case "$k" in
        DATABASE_URL|BIOMNI_GATEWAY_TOKEN) log "PRE_ENV_KEY=$k present" ;;
        *) log "PRE_ENV_KEY=$k $(grep -m1 "^${k}=" "$ENV_FILE" | cut -d= -f2-)" ;;
      esac
    else
      log "PRE_ENV_KEY=$k MISSING"
    fi
  done
  # SKILL.md §0.4：生产开关必须关。这里只告警，不阻断（preflight-env.sh 才是闸门）。
  if grep -q '^SMS_SANDBOX=1' "$ENV_FILE" 2>/dev/null; then warn "SMS_SANDBOX=1（SKILL.md §0.4 要求生产为 0）"; fi
  if grep -q '^PAYMENT_SANDBOX=1' "$ENV_FILE" 2>/dev/null; then warn "PAYMENT_SANDBOX=1（SKILL.md §0.4 要求生产为 0）"; fi
  if grep -q '^BIOMNI_ALLOW_STUB_PRODUCTION=1' "$ENV_FILE" 2>/dev/null; then warn "BIOMNI_ALLOW_STUB_PRODUCTION=1（生产不应设置）"; fi
else
  warn "找不到 $ENV_FILE，跳过 env 关键键检查"
fi

# ---------------------------------------------------------------------------
# 2. 产物校验 + 依赖/Schema 漂移检测（全部只读）
# ---------------------------------------------------------------------------
log "=== [2] 产物校验（只读） ==="
for f in "$NEXT_TAR" "$SRC_TAR"; do
  [ -f "$f" ] || { echo "BLOCKER: 缺产物 $f" >&2; exit 4; }
  log "ARTIFACT=$f size=$(stat -c %s "$f") sha256=$(sha256sum "$f" | cut -d' ' -f1)"
done
log "NEXT_ENTRIES=$(tar -tzf "$NEXT_TAR" | wc -l)"
log "SRC_ENTRIES=$(tar -tzf "$SRC_TAR" | wc -l)"

if [ -f "$PRUNE_SH" ]; then
  bash -n "$PRUNE_SH" || { echo "BLOCKER: prune 脚本语法检查失败：$PRUNE_SH" >&2; exit 4; }
  log "PRUNE_SCRIPT=$PRUNE_SH entries=$(grep -cE "^  '" "$PRUNE_SH" 2>/dev/null || echo 0)"
else
  if [ "$ALLOW_MISSING_PRUNE" = "1" ]; then
    warn "缺 $PRUNE_SH（ALLOW_MISSING_PRUNE=1 已放行）—— 上一版残留文件不会被清理"
  else
    echo "BLOCKER: 缺 $PRUNE_SH（release-gcp.sh 第 4 步会上传它）" >&2
    exit 4
  fi
fi

# 磁盘：回滚点要拷一份 .next，src 解压也要空间
NEXT_KB=0
if [ -d "$APP/.next" ]; then NEXT_KB="$(du -sk "$APP/.next" 2>/dev/null | cut -f1 || echo 0)"; fi
SRC_KB=$(( $(stat -c %s "$SRC_TAR") / 1024 ))
FREE_KB="$(df -Pk / | awk 'NR==2{print $4}')"
NEED_KB=$(( NEXT_KB + SRC_KB * 3 + 300000 ))
log "DISK_CHECK next_kb=$NEXT_KB src_tgz_kb=$SRC_KB free_kb=$FREE_KB need_kb=$NEED_KB"
if [ "$FREE_KB" -lt "$NEED_KB" ]; then
  echo "BLOCKER: 磁盘不足：需要约 ${NEED_KB}KB，只剩 ${FREE_KB}KB" >&2
  exit 3
fi

log "--- 依赖 / Schema 漂移 ---"
PKG_TAR="$(tar_member_sha "$SRC_TAR" package.json)"
LOCK_TAR="$(tar_member_sha "$SRC_TAR" package-lock.json)"
SCHEMA_TAR="$(tar_member_sha "$SRC_TAR" prisma/schema.prisma)"
PKG_DISK="$(file_sha "$APP/package.json")"
LOCK_DISK="$(file_sha "$APP/package-lock.json")"
SCHEMA_DISK="$(file_sha "$APP/prisma/schema.prisma")"

DEP_DRIFT=0
# P0-3(b)：漂移判定从「package.json 整文件 sha」改成
# 「三个依赖键的规范化 sha + package-lock.json 整文件 sha」。
# 旧写法下 #842 只加了一个 npm script（guard:biomni-bootstrap）就让整文件 sha 变了，
# 依赖一个都没动却 DEP_DRIFT=1 → exit 5，连带把 DRY_RUN 一起卡死（这段在 DRY_RUN 之前），
# 日志里还看不到「依赖漂移」四个字。现在只改 scripts / version 不再算漂移，
# 依赖真的变了、或 lock 变了仍然拦。
PKG_KEYS_TAR=""
PKG_KEYS_DISK=""
# 先把产物里的 package.json 落到临时文件再解析：避免 tar 管道喂给解释器时
# 在管道关闭 / pipefail 上出岔子（宁可多一次落盘，也不要静默降级）。
# 成员名两种都试：打包端可能写成 package.json 也可能写成 ./package.json。
DEP_PKG_TMP="/tmp/bg-pkg-$SHORT-$TS.json"
for m in package.json ./package.json; do
  if tar -xzOf "$SRC_TAR" "$m" > "$DEP_PKG_TMP" 2>/dev/null && [ -s "$DEP_PKG_TMP" ]; then
    PKG_KEYS_TAR="$(dep_keys_sha < "$DEP_PKG_TMP" 2>/dev/null || true)"
    break
  fi
done
rm -f -- "$DEP_PKG_TMP" 2>/dev/null || true
PKG_KEYS_DISK="$(dep_keys_sha < "$APP/package.json" 2>/dev/null || true)"

if [ -n "$PKG_KEYS_TAR" ] && [ -n "$PKG_KEYS_DISK" ]; then
  log "DEP_CHECK package.json keys(tar)  $PKG_KEYS_TAR"
  log "DEP_CHECK package.json keys(disk) $PKG_KEYS_DISK"
  [ "$PKG_KEYS_TAR" = "$PKG_KEYS_DISK" ] || DEP_DRIFT=1
else
  warn "拿不到依赖键 sha（node / python3 都不可用，或 package.json 缺失）—— 降级为整文件 sha 比较，script 变更可能误报"
  log "DEP_CHECK package.json whole(tar)=${PKG_TAR:-absent} whole(disk)=$PKG_DISK"
  [ "$PKG_TAR" = "$PKG_DISK" ] || DEP_DRIFT=1
fi
if [ "$LOCK_TAR" != "$LOCK_DISK" ]; then DEP_DRIFT=1; fi
log "DEP_CHECK package-lock.json tar=${LOCK_TAR:-absent} disk=$LOCK_DISK"
log "DEP_CHECK prisma/schema.prisma tar=${SCHEMA_TAR:-absent} disk=$SCHEMA_DISK"

if [ "$DEP_DRIFT" = "1" ]; then
  if [ "$ALLOW_DEP_DRIFT" = "1" ]; then
    warn "package.json 的依赖键 / package-lock.json 与线上不一致（ALLOW_DEP_DRIFT=1 已放行）"
    warn "产机是 2G 内存，本脚本不会跑 npm ci；请确认 node_modules 已单独就位"
    warn "注意：$SVC_WORKER / $SVC_BROKER 用的那份 $APP/node_modules 本脚本不更新"
  else
    echo "BLOCKER: package.json 的依赖键 / package-lock.json 与线上不一致（DEP_DRIFT=1）。" >&2
    echo "         产机 2G 内存不能跑 npm ci（SKILL.md §0.1），本脚本不做依赖安装。" >&2
    echo "         请先在产机外准备好 node_modules，或设 ALLOW_DEP_DRIFT=1 明确放行。" >&2
    exit 5
  fi
else
  log "DEP_DRIFT=no（依赖键与 lock 均未变，无需 npm ci）"
fi

NEED_PRISMA=0
if [ "$SCHEMA_TAR" != "$SCHEMA_DISK" ]; then
  NEED_PRISMA=1
  log "SCHEMA_CHANGED=yes（本次会跑 prisma generate）"
else
  log "SCHEMA_CHANGED=no（跳过 prisma generate）"
fi

# worker 前置判定（require 模式下在碰服务之前就失败）
WORKER_TAR_PRESENT=0
if [ -f "$WORKER_TAR" ]; then WORKER_TAR_PRESENT=1; fi
log "WORKER_TAR=$WORKER_TAR present=$WORKER_TAR_PRESENT"
if [ "$WORKER_MODE" = "require" ] && [ "$WORKER_TAR_PRESENT" = "0" ] && [ "$PRE_WORKER_SHA" != "$FULL" ]; then
  echo "BLOCKER: WORKER_MODE=require 但 worker 代码不在 $FULL（当前 ${PRE_WORKER_SHA:-unknown}），且没有 $WORKER_TAR" >&2
  echo "         先把 worker-$SHORT.tgz 传到 $STAGE/，或改用 WORKER_MODE=auto / skip" >&2
  exit 5
fi

# ---------------------------------------------------------------------------
# DRY_RUN 到此为止：一个字节都没改
# ---------------------------------------------------------------------------
if [ "$DRY_RUN" = "1" ]; then
  log "=== [3] DRY_RUN 计划（本次不会执行） ==="
  cat <<EOF
计划：
  1. 库备份      -> $BACKUPS_DIR/pre-deploy-$TS.db.gz
  2. 回滚点      -> $RELEASES_DIR/pre-$SHORT-$TS   （cp -a $APP/.next + source-sha + node_modules 软链）
  3. 停服        -> $SVC_WEB（WORKER_MODE=$WORKER_MODE，另含 $SVC_WORKER / $SVC_BROKER）
  4. 解压源码    -> $SRC_TAR 覆盖式解压到 $APP（保留 .env / $ENV_FILE / prisma/*.db*）
  5. 落位产物    -> $NEXT_TAR 解到临时目录，断言 0 软链，
                    rsync -a --delete --exclude '/cache/' -> $APP/.next
  6. 写版本戳    -> $APP/VERSION=$FULL  $APP/BUILD_ID=$SHORT
  7. 删除集      -> $PRUNE_SH
  8. 数据库      -> prisma generate=$NEED_PRISMA；ensure-sqlite-additive（若存在）；db push=$DB_PUSH
  9. chown       -> $RUN_USER:$RUN_USER（scope=$CHOWN_SCOPE）
 10. worker      -> WORKER_MODE=$WORKER_MODE（当前 ${PRE_WORKER_SHA:-unknown}，目标 $FULL）
 11. 启动 + 复核 -> $SVC_WEB active 且 $LOCAL_BASE 回到 2xx/3xx
 12. MCP 重启   -> $SVC_MCP（tsx 载入 TS 内存，必须重启；不存在则跳过）
EOF
  echo "DRY_RUN: 未做任何变更"
  exit 0
fi

# ---------------------------------------------------------------------------
# 3. 备份与回滚点
# ---------------------------------------------------------------------------
log "=== [3] 备份与回滚点 ==="
mkdir -p "$BACKUPS_DIR" "$RELEASES_DIR"

if [ -f "$DB" ]; then
  DB_BACKUP="$BACKUPS_DIR/pre-deploy-$TS.db.gz"
  gzip -c "$DB" > "$DB_BACKUP"
  log "DB_BACKUP=$DB_BACKUP size=$(stat -c %s "$DB_BACKUP")"
else
  warn "找不到 $DB，跳过库备份"
fi

BK="$BACKUPS_DIR/pre-apply-$TS"
mkdir -p "$BK"
if [ -f "$APP/VERSION" ]; then cp -a "$APP/VERSION" "$BK/"; fi
if [ -f "$APP/BUILD_ID" ]; then cp -a "$APP/BUILD_ID" "$BK/"; fi
if [ -f "$ENV_FILE" ]; then cp -a "$ENV_FILE" "$BK/service.env"; fi
if [ -f "$APP/.env" ]; then cp -a "$APP/.env" "$BK/app.env"; fi
log "APPLY_BACKUP=$BK"

# 解压 src 前的运行时状态快照（src-slim 已排除这些，但 belt-and-braces）
PRESERVE="/tmp/biomni-preserve-$SHORT-$TS"
mkdir -p "$PRESERVE/prisma"
if [ -f "$APP/.env" ]; then cp -a "$APP/.env" "$PRESERVE/app.env"; fi
if [ -f "$ENV_FILE" ]; then cp -a "$ENV_FILE" "$PRESERVE/service.env"; fi
cp -a "$APP"/prisma/*.db* "$PRESERVE/prisma/" 2>/dev/null || true
log "PRESERVED=$PRESERVE"

if [ -d "$APP/.next" ]; then
  ROLLBACK_POINT="$RELEASES_DIR/pre-$SHORT-$TS"
  cp -a "$APP/.next" "$ROLLBACK_POINT"
  # P0-5：让「至少能手工回退」这条路有据可依。
  #   source-sha   —— 这个回滚点对应的源码版本（此刻 $APP/VERSION 还是旧值）
  #   node_modules —— 软链到产机上唯一那份。故意不拷：2G 内存装不了依赖，
  #                   也不能为了回滚点再占一份约 1G 的空间。
  # 注意：这**不是** activate-release.sh:242 要求的 previous-release 格式
  #   （那里要求 .next / node_modules / source-sha 三者齐全，且 rollback 前还会
  #    `git diff --quiet HEAD`，而本路径的 app 目录是 tar 覆盖解压、永不更新 .git，
  #    所以永远「有 tracked 改动」）。完整回滚仍然不可用，见 README 的回滚一节。
  PRE_SHA_FOR_ROLLBACK="$(cat "$APP/VERSION" 2>/dev/null | tr -d '\r\n' || true)"
  if [ -n "$PRE_SHA_FOR_ROLLBACK" ]; then
    printf '%s\n' "$PRE_SHA_FOR_ROLLBACK" > "$ROLLBACK_POINT/source-sha"
  fi
  if [ -d "$APP/node_modules" ]; then
    ln -sfn "$APP/node_modules" "$ROLLBACK_POINT/node_modules" 2>/dev/null \
      || warn "回滚点 node_modules 软链创建失败（只是回滚点少一个指针，不影响本次发布）"
  fi
  log "ROLLBACK_POINT=$ROLLBACK_POINT"
  log "ROLLBACK_POINT_SOURCE_SHA=${PRE_SHA_FOR_ROLLBACK:-unknown}"
  log "ROLLBACK_POINT_NODE_MODULES=$(if [ -d "$APP/node_modules" ]; then echo 'symlink(产机唯一那份，不随版本切换)'; else echo absent; fi)"
else
  warn "没有 $APP/.next，跳过回滚点（首次发版？）"
fi
log "BACKUP_OK=$TS"

# ---------------------------------------------------------------------------
# 4. 停服（先 web，再 worker/broker）
# ---------------------------------------------------------------------------
log "=== [4] 停服 ==="
stop_unit "$SVC_WEB"
if [ "$WORKER_MODE" != "skip" ]; then
  stop_unit "$SVC_WORKER"
  stop_unit "$SVC_BROKER"
fi
log "STOPPED_UNITS=${STOPPED[*]:-none}"
log "GATEWAY_UNTOUCHED=$SVC_GATEWAY state=$(svc_state "$SVC_GATEWAY")"

# ---------------------------------------------------------------------------
# 5. 落位：src 覆盖式解压 + .next rsync
# ---------------------------------------------------------------------------
log "=== [5] 落位 ==="
tar -xzf "$SRC_TAR" -C "$APP"
log "SRC_EXTRACTED=$APP"

if [ -f "$PRESERVE/app.env" ]; then cp -a "$PRESERVE/app.env" "$APP/.env"; fi
if [ -f "$PRESERVE/service.env" ]; then cp -a "$PRESERVE/service.env" "$ENV_FILE"; fi
if [ -d "$PRESERVE/prisma" ] && [ -d "$APP/prisma" ]; then
  cp -a "$PRESERVE/prisma/." "$APP/prisma/" 2>/dev/null || true
fi
log "RESTORED_ENV_AND_DB=yes"

TMPNEXT="/tmp/bg-next-$SHORT-$TS"
rm -rf "$TMPNEXT"
mkdir -p "$TMPNEXT"
tar -xzf "$NEXT_TAR" -C "$TMPNEXT"
SYMLINKS="$(find "$TMPNEXT" -type l | wc -l)"
if [ "$SYMLINKS" != "0" ]; then
  find "$TMPNEXT" -type l | head -20 >&2
  fail 7 "产物里有 $SYMLINKS 个软链 —— 产机会页面 200、API 全 500（SKILL.md §2.5），拒绝落位"
fi
log "NEXT_SYMLINKS=0"

mkdir -p "$APP/.next"
rsync -a --delete --exclude '/cache/' "$TMPNEXT/" "$APP/.next/"
log "NEXT_RSYNCED=$APP/.next files=$(find "$APP/.next" -type f | wc -l)"

printf '%s\n' "$FULL" > "$APP/VERSION"
printf '%s\n' "$SHORT" > "$APP/BUILD_ID"
log "VERSION_WRITTEN=$(cat "$APP/VERSION")"
log "BUILD_ID_WRITTEN=$(cat "$APP/BUILD_ID")"

# ---------------------------------------------------------------------------
# 6. 删除集
# ---------------------------------------------------------------------------
log "=== [6] 删除集 ==="
if [ -f "$PRUNE_SH" ]; then
  APP="$APP" bash "$PRUNE_SH" "$APP"
  log "PRUNE_APPLIED=yes"
else
  warn "PRUNE_APPLIED=no（缺 $PRUNE_SH）"
fi

# ---------------------------------------------------------------------------
# 7. 数据库：只加不删
# ---------------------------------------------------------------------------
log "=== [7] 数据库（只加不删） ==="
if [ "$NEED_PRISMA" = "1" ]; then
  if as_user bash -lc "cd '$APP' && npx prisma generate"; then
    log "PRISMA_GENERATE_OK"
  else
    as_user bash -lc "cd '$APP' && ./node_modules/.bin/prisma generate" \
      || fail 7 "prisma generate 失败"
    log "PRISMA_GENERATE_OK"
  fi
else
  log "PRISMA_GENERATE_SKIPPED（prisma/schema.prisma 未变）"
fi

ENSURE="$APP/deploy/tencent-cloud/ensure-sqlite-additive.sh"
if [ -f "$ENSURE" ]; then
  if [ -f "$ENV_FILE" ]; then
    set +u
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE" || warn "source $ENV_FILE 失败"
    set +a
    set -u
  fi
  if as_user env APP_DIR="$APP" DATABASE_URL="${DATABASE_URL:-file:./dev.db}" bash "$ENSURE" "$DB"; then
    log "ENSURE_SQLITE_ADDITIVE_OK"
  else
    warn "ensure-sqlite-additive.sh 退出非 0（继续；列可能已在）"
  fi
else
  log "ENSURE_SQLITE_ADDITIVE=absent（$ENSURE）"
fi

if [ "$DB_PUSH" = "1" ]; then
  # 绝不带 --accept-data-loss（SKILL.md §0.3）；它自己因为「要删数据」退出就跳过。
  set +e
  if [ -f "$ENV_FILE" ]; then
    set +u
    set -a
    # shellcheck disable=SC1090
    . "$ENV_FILE" 2>/dev/null
    set +a
    set -u
  fi
  PUSH_OUT="$(as_user bash -lc "cd '$APP' && npx prisma db push --skip-generate" 2>&1)"
  PUSH_EC=$?
  set -e
  printf '%s\n' "$PUSH_OUT" | tail -30
  if [ "$PUSH_EC" -eq 0 ]; then
    log "PRISMA_DB_PUSH_OK"
  else
    log "PRISMA_DB_PUSH_SKIPPED_NO_ACCEPT_DATA_LOSS"
  fi
else
  log "PRISMA_DB_PUSH_SKIPPED（DB_PUSH=0；生产惯例 BIOMNI_SKIP_DB_PUSH=1）"
fi

# ---------------------------------------------------------------------------
# 8. 属主
# ---------------------------------------------------------------------------
log "=== [8] 属主 ==="
case "$CHOWN_SCOPE" in
  app)  chown -R "$RUN_USER:$RUN_USER" "$APP" ;;
  next) chown -R "$RUN_USER:$RUN_USER" "$APP/.next" "$APP/VERSION" "$APP/BUILD_ID" ;;
esac
log "CHOWN_OK scope=$CHOWN_SCOPE user=$RUN_USER"

# ---------------------------------------------------------------------------
# 9. worker / broker
# ---------------------------------------------------------------------------
log "=== [9] worker / broker ==="
case "$WORKER_MODE" in
  skip)
    log "WORKER_MODE=skip（不碰 $SVC_WORKER / $SVC_BROKER）"
    ;;
  auto|require)
    if [ "$WORKER_TAR_PRESENT" = "1" ]; then
      INSTALL="$APP/scripts/install-worker-release.sh"
      [ -f "$INSTALL" ] || fail 7 "缺 $INSTALL，无法安装 worker 发布"
      log "WORKER_INSTALL_TAR=$WORKER_TAR"
      bash "$INSTALL" --tar "$WORKER_TAR" --sha "$FULL"
      log "WORKER_RELEASE_INSTALLED=$FULL"
      # install-worker-release.sh 自己已经切软链并重启了两个 unit；它们在第 4 步已经进了
      # STOPPED 名单，所以后面任何一步失败，emergency_stop 都能把它们收干净。
    elif [ "$PRE_WORKER_SHA" = "$FULL" ]; then
      log "WORKER_ALREADY_AT=$FULL（只拉起）"
      start_unit "$SVC_BROKER"
      start_unit "$SVC_WORKER"
    else
      log "WORKER_RELEASE_STALE current=${PRE_WORKER_SHA:-unknown} expected=$FULL"
      warn "本次只更新 Next 产物与 app 源码树；$SVC_WORKER / $SVC_BROKER 的代码仍在 ${PRE_WORKER_SHA:-未知}"
      warn "补发：sudo bash $APP/scripts/install-worker-release.sh --tar /tmp/worker-$SHORT.tgz --sha $FULL"
      start_unit "$SVC_BROKER"
      start_unit "$SVC_WORKER"
    fi
    ;;
esac

# ---------------------------------------------------------------------------
# 10. 启动 + 本机复核
# ---------------------------------------------------------------------------
log "=== [10] 启动与复核 ==="
start_unit "$SVC_WEB"
sleep 3

WEB_STATE="$(svc_state "$SVC_WEB")"
log "POST_WEB_STATE=$WEB_STATE"
if [ "$WEB_STATE" != "active" ]; then
  journalctl -u "$SVC_WEB" -n 40 --no-pager 2>/dev/null || true
  fail 7 "$SVC_WEB 没有回到 active（state=$WEB_STATE）"
fi

if ! verify_http_local; then
  journalctl -u "$SVC_WEB" -n 40 --no-pager 2>/dev/null || true
  fail 7 "$LOCAL_BASE 没有回到 2xx/3xx"
fi

# --- MCP 重启（P0）--------------------------------------------------------
# biomni-mcp 的 WorkingDirectory 是 /opt/biomni/app，ExecStart 是
# node_modules/.bin/tsx services/mcp-server/index.ts。第 [5] 步的 tar 覆盖了
# services/** 与 scripts/**，但 tsx 在启动时就把 TS 载入内存 —— 只重启 biomni
# 会让 MCP 继续跑旧代码，磁盘上是新代码，两边不一致且没有任何日志告警。
# 放在 web 已 active 且本机 HTTP 已 2xx 之后：MCP 是对外 OAuth 服务，重启会短暂
# 中断，不跟 web 抢时间窗；失败**不重试**（避免重启风暴），只记 MCP_RESTARTED=no，
# 由 prod-smoke.sh 的 MCP 探针判红。
if unit_exists "$SVC_MCP"; then
  log "MCP_RESTART_BEGIN=$SVC_MCP was=$(svc_state "$SVC_MCP")"
  if systemctl restart "$SVC_MCP"; then
    sleep 2
    MCP_STATE="$(svc_state "$SVC_MCP")"
    log "MCP_RESTARTED=yes state=$MCP_STATE"
    [ "$MCP_STATE" = "active" ] || warn "$SVC_MCP 重启后不是 active（state=$MCP_STATE）—— 冒烟会判红"
  else
    log "MCP_RESTARTED=no"
    warn "systemctl restart $SVC_MCP 失败（不重试，交给 prod-smoke.sh 判红）"
  fi
else
  log "MCP_RESTARTED=no（UNIT_ABSENT=$SVC_MCP，产机没有这个 unit）"
fi

log "POST_STATUS=$(svc_state "$SVC_WEB") $(svc_state "$SVC_MCP") $(svc_state "$SVC_WORKER") $(svc_state "$SVC_BROKER") $(svc_state "$SVC_GATEWAY")"
log "POST_VERSION=$(cat "$APP/VERSION" 2>/dev/null || echo absent)"
log "POST_BUILD_ID=$(cat "$APP/BUILD_ID" 2>/dev/null || echo absent)"
log "POST_NEXT=$(cat "$APP/.next/BUILD_ID" 2>/dev/null || echo absent)"
log "POST_WORKER_LINK=$(readlink -f "$WORKER_LINK" 2>/dev/null || echo absent)"
log "POST_DISK=$(df -h / | tail -1)"
log "ROLLBACK_POINT=${ROLLBACK_POINT:-none}"
log "DB_BACKUP=${DB_BACKUP:-none}"
log "APPLY_BACKUP=$BK"
log "APPLY_DONE"
