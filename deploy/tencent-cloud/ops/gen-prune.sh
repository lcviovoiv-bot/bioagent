#!/usr/bin/env bash
# gen-prune.sh —— 计算 PREV..FULL 的「删除集」，产出两个文件：
#
#   $SHIP/deleted-<SHORT>.txt        每行一个仓库相对路径（release-gcp.sh 用 `grep -c .` 计数）
#   $SHIP/prune-deleted-<SHORT>.sh   会被 scp 到产机 /tmp/bg-ship-<SHORT>/，由 prod-apply.sh 执行
#
# 为什么需要它：
#   `src-<SHORT>-slim.tgz` 是「覆盖式解压」到 /opt/biomni/app 的（`tar -xzf ... -C $APP`），
#   tar 只会覆盖同名文件，**不会**删掉上一版里有、这一版里已经没有的文件。
#   那些残留文件（尤其是 src/lib/** 与 services/** 下的旧模块）会让 biomni-agent-worker /
#   biomni-broker 加载到上一个版本的代码 —— docs/releases/WORKER-RELEASE.md 记录的
#   「.next 是一个版本、worker 是另一个版本」就是这么来的。删除集负责把它们摘掉。
#
# 调用契约（由 deploy/tencent-cloud/release-gcp.sh 决定，不要改）：
#
#   REPO=<持有完整 git 历史的仓库> SHIP=<产物目录> \
#     bash gen-prune.sh <SHORT> <FULL> <PREV>
#
#   release-gcp.sh 里的原文：
#     REPO="$LOCAL_REPO" SHIP="$GATE" bash "$DEPLOY_SCRIPTS/gen-prune.sh" "$SHORT" "$FULL" "$PREV" \
#       | tee "$GATE/prune-$SHORT.log" | tail -6
#     DELETED="$(grep -c . "$GATE/deleted-$SHORT.txt" 2>/dev/null || echo 0)"
#
# 必须在有完整历史的一端跑：GCP 构建树是浅克隆，`git diff PREV..FULL` 会算成空的或者错的。
# 本脚本会显式拒绝浅克隆。
#
# PREV == FULL（重放）：不报错。这是 release-gcp.sh 用来「修复半截发布」的入口，
# 此时删除集为空，脚本打印 SAME_SHA_REPLAY 并提示先看 prod-smoke 的结果。
#
# 环境变量：
#   REPO                 必填，git 仓库路径（必须同时含 PREV 与 FULL 两个提交）
#   SHIP                 必填，产物目录（deleted-*.txt / prune-deleted-*.sh 写这里）
#   ALLOW_NON_ANCESTOR   1 = 允许 PREV 不是 FULL 的祖先（默认拒绝，因为删除集会误删活代码）
#
# 退出码：0 成功；2 参数/环境；5 仓库或历史不满足
set -euo pipefail

usage() {
  cat <<'USAGE'
用法:
  REPO=<完整历史仓库> SHIP=<产物目录> bash gen-prune.sh <SHORT> <FULL> <PREV>

  SHORT  8 位小写十六进制，必须等于 FULL 的前 8 位
  FULL   40 位小写十六进制，本次要发布的提交
  PREV   40 位小写十六进制，产线当前在跑的提交（/opt/biomni/app/VERSION）
USAGE
}

die() {
  local msg="$1"
  local rc="${2:-1}"
  echo "BLOCKER: $msg" >&2
  exit "$rc"
}
note() { echo "[gen-prune] $*"; }

# ---------------------------------------------------------------------------
# 0. 参数与环境校验
# ---------------------------------------------------------------------------
[ "$#" -eq 3 ] || { usage >&2; exit 2; }

SHORT="$1"
FULL="$2"
PREV="$3"

[[ "$SHORT" =~ ^[0-9a-f]{8}$ ]]  || die "SHORT 必须是 8 位小写十六进制，拿到 '$SHORT'" 2
[[ "$FULL"  =~ ^[0-9a-f]{40}$ ]] || die "FULL 必须是 40 位小写十六进制，拿到 '$FULL'" 2
[[ "$PREV"  =~ ^[0-9a-f]{40}$ ]] || die "PREV 必须是 40 位小写十六进制，拿到 '$PREV'" 2
[ "${FULL:0:8}" = "$SHORT" ] || die "SHORT($SHORT) 不是 FULL 的前 8 位(${FULL:0:8})" 2

# P0-4：PREV == FULL 不是错误，而是「重放」——release-gcp.sh:67 明确写了这种用法
# 用于修复半截发布。旧实现在这里 die 2，于是「唯一被设计为修复半截发布的入口」
# 恰好在真正需要它的时候必然拒绝执行。
# 现在的语义：不 die，删除集为空（PREV..FULL 的 diff 本来就是空的），
# 并显式打印 SAME_SHA_REPLAY，把「产机可能已是半截状态」的风险讲清楚。
SAME_SHA=0
if [ "$FULL" = "$PREV" ]; then
  SAME_SHA=1
  note "SAME_SHA_REPLAY PREV==FULL（$FULL）—— 按「重放修复半截发布」处理，删除集为空"
  note "产机 VERSION 已经是这个 SHA（release-gcp.sh 阶段 0 的 PREV 就是从产机 VERSION 读的）"
  note "如果上一次发布是在落位 / prune / 起服中途失败的，产机可能已经是半截状态；"
  note "重放之前先看 prod-smoke 的结果（或手工核对 .next/BUILD_ID 与 node_modules），再决定要不要重放"
fi

REPO="${REPO:-}"
SHIP="${SHIP:-}"
[ -n "$REPO" ] || die "必须用 REPO=<仓库> 指定持有完整 git 历史的仓库" 2
[ -n "$SHIP" ] || die "必须用 SHIP=<目录> 指定产物目录" 2
[ -d "$REPO" ] || die "REPO 不存在：$REPO" 2

command -v git >/dev/null 2>&1 || die "找不到 git" 2

mkdir -p "$SHIP"
SHIP="$(cd "$SHIP" && pwd -P)"
REPO="$(cd "$REPO" && pwd -P)"

GIT=(git -C "$REPO")
"${GIT[@]}" rev-parse --is-inside-work-tree >/dev/null 2>&1 \
  || die "REPO 不是 git 工作树：$REPO" 5

# ---------------------------------------------------------------------------
# 1. 历史完整性：浅克隆 / 缺提交 / 非祖先 一律拒绝
# ---------------------------------------------------------------------------
GIT_DIR="$("${GIT[@]}" rev-parse --absolute-git-dir 2>/dev/null || "${GIT[@]}" rev-parse --git-dir)"
if [ -f "$GIT_DIR/shallow" ] || [ "$("${GIT[@]}" rev-parse --is-shallow-repository 2>/dev/null || echo false)" = "true" ]; then
  die "REPO=$REPO 是浅克隆（$GIT_DIR/shallow 存在）—— 删除集必须在持有完整历史的一端算" 5
fi

"${GIT[@]}" cat-file -e "${FULL}^{commit}" 2>/dev/null \
  || die "REPO 里没有 FULL=$FULL（先 git fetch）" 5
"${GIT[@]}" cat-file -e "${PREV}^{commit}" 2>/dev/null \
  || die "REPO 里没有 PREV=$PREV —— 历史不完整，删除集算不准" 5

FULL_TREE="$("${GIT[@]}" rev-parse "${FULL}^{tree}")"
PREV_TREE="$("${GIT[@]}" rev-parse "${PREV}^{tree}")"
FULL_CNT="$("${GIT[@]}" rev-list --count "$FULL")"
PREV_CNT="$("${GIT[@]}" rev-list --count "$PREV")"

if ! "${GIT[@]}" merge-base --is-ancestor "$PREV" "$FULL"; then
  if [ "${ALLOW_NON_ANCESTOR:-0}" = "1" ]; then
    note "WARN: PREV 不是 FULL 的祖先（ALLOW_NON_ANCESTOR=1 已放行）—— 删除集可能包含线上仍在用的文件"
  else
    die "PREV=$PREV 不是 FULL=$FULL 的祖先：删除集会误删线上仍在用的文件。确认要继续请设 ALLOW_NON_ANCESTOR=1" 5
  fi
fi

# ---------------------------------------------------------------------------
# 2. 算删除集
#    --no-renames：把重命名拆成 D + A，这样重命名的**旧路径**也会进删除集
#    （否则旧文件会残留在 /opt/biomni/app 里）。
#    -z：文件名含空格/引号也不会被拆坏。
# ---------------------------------------------------------------------------
RAW="$(mktemp)"
SAFE_LIST="$(mktemp)"
# 注意：EXIT trap 里必须 `|| true`，否则清理命令的退出码会覆盖脚本自己的退出码。
cleanup() { rm -f -- "$RAW" "$SAFE_LIST" 2>/dev/null || true; }
trap cleanup EXIT
"${GIT[@]}" diff --no-renames --name-only --diff-filter=D -z "$PREV" "$FULL" > "$RAW"

# 永不删除：这些路径 src-<SHORT>-slim.tgz 本来就不发（gcp-build.sh 的 --exclude 列表），
# 产机上是运行时状态或构建产物，删了会直接打挂线上。
denied() {
  case "$1" in
    .git|.git/*)                     return 0 ;;
    .next|.next/*)                   return 0 ;;
    node_modules|node_modules/*)     return 0 ;;
    .env|.env.local|.env.production) return 0 ;;
    .env.*)                          return 0 ;;
    prisma/*.db|prisma/*.db-journal|prisma/*.db-wal|prisma/*.db-shm) return 0 ;;
    data|data/*)                     return 0 ;;
    blobs|blobs/*)                   return 0 ;;
    .data|.data/*)                   return 0 ;;
    uploads|uploads/*)               return 0 ;;
    cache|cache/*)                   return 0 ;;
    tmp|tmp/*)                       return 0 ;;
    worker-releases|worker-releases/*) return 0 ;;
  esac
  return 1
}

# 路径安全：必须是相对路径，不能含 .. 段，不能是绝对路径
unsafe() {
  case "$1" in
    "") return 0 ;;
    /*) return 0 ;;
  esac
  case "/$1/" in
    */../*) return 0 ;;
  esac
  return 1
}

SAFE_LIST_TRAP_UNUSED=1
RAW_N=0
DENY_N=0
UNSAFE_N=0
while IFS= read -r -d '' p; do
  RAW_N=$((RAW_N + 1))
  case "$p" in
    *$'\n'*|*$'\r'*)
      die "删除集里出现含换行的路径，拒绝生成脚本：$(printf '%q' "$p")" 5
      ;;
  esac
  if unsafe "$p"; then
    echo "[gen-prune] SKIP_UNSAFE $p"
    UNSAFE_N=$((UNSAFE_N + 1))
    continue
  fi
  if denied "$p"; then
    echo "[gen-prune] SKIP_DENYLIST $p"
    DENY_N=$((DENY_N + 1))
    continue
  fi
  printf '%s\n' "$p" >> "$SAFE_LIST"
done < "$RAW"

# ---------------------------------------------------------------------------
# 3. 写 deleted-<SHORT>.txt
#    release-gcp.sh 用 `grep -c .` 计数，所以：每行一个路径、文件必须存在（可为空文件）。
# ---------------------------------------------------------------------------
OUT_TXT="$SHIP/deleted-$SHORT.txt"
OUT_SH="$SHIP/prune-deleted-$SHORT.sh"
: > "$OUT_TXT"
if [ -s "$SAFE_LIST" ]; then
  cat "$SAFE_LIST" > "$OUT_TXT"
fi
SAFE_N="$(grep -c . "$OUT_TXT" 2>/dev/null || true)"
SAFE_N="${SAFE_N:-0}"

# ---------------------------------------------------------------------------
# 4. 写 prune-deleted-<SHORT>.sh
#    生成物必须自包含（产机上没有 gen-prune.sh），且路径用单引号安全转义。
# ---------------------------------------------------------------------------
sq() {
  local s="$1" out="'"
  while [[ "$s" == *"'"* ]]; do
    out+="${s%%\'*}'\\''"
    s="${s#*\'}"
  done
  printf '%s' "$out$s'"
}

GEN_TS="$(date '+%Y-%m-%d %H:%M:%S %z')"

{
  cat <<HDR
#!/usr/bin/env bash
# AUTO-GENERATED by gen-prune.sh —— 不要手改，重新跑 gen-prune.sh 生成。
#
# 生成时间 : $GEN_TS
# SHORT    : $SHORT
# FULL     : $FULL
# PREV     : $PREV
# 条目数   : $SAFE_N
#
# 用途：src-$SHORT-slim.tgz 是覆盖式解压到 /opt/biomni/app 的，不会删掉上一版里有、
#       这一版里已经没有的文件。本脚本把那些残留文件从产机上摘掉。
#
# 用法（在产机上）：
#   sudo bash prune-deleted-$SHORT.sh [APP_DIR]        # APP_DIR 默认 /opt/biomni/app
#   DRY_RUN=1 sudo bash prune-deleted-$SHORT.sh        # 只打印，不删
#
# 退出码：0 成功；2 参数
set -euo pipefail

APP="\${1:-\${APP:-/opt/biomni/app}}"
DRY_RUN="\${DRY_RUN:-0}"
DELETED=0
MISSING=0
SKIPPED=0

[ -n "\$APP" ] || { echo "BLOCKER: APP 为空" >&2; exit 2; }
[ "\$APP" != "/" ] || { echo "BLOCKER: APP 不能是 /" >&2; exit 2; }
[ -d "\$APP" ] || { echo "BLOCKER: APP 不存在：\$APP" >&2; exit 2; }
APP="\$(cd "\$APP" && pwd -P)"

echo "PRUNE_APP=\$APP"
echo "PRUNE_SHORT=$SHORT PRUNE_FULL=$FULL PRUNE_PREV=$PREV"
echo "PRUNE_ENTRIES=$SAFE_N"
echo "PRUNE_DRY_RUN=\$DRY_RUN"

PATHS=(
HDR

  if [ -s "$SAFE_LIST" ]; then
    while IFS= read -r p; do
      printf '  %s\n' "$(sq "$p")"
    done < "$SAFE_LIST"
  fi

  cat <<'BODY'
)

rm_path() {
  local rel="$1" target
  case "$rel" in
    ""|/*) echo "PRUNE_SKIP_UNSAFE $rel"; SKIPPED=$((SKIPPED + 1)); return 0 ;;
  esac
  case "/$rel/" in
    */../*) echo "PRUNE_SKIP_UNSAFE $rel"; SKIPPED=$((SKIPPED + 1)); return 0 ;;
  esac
  target="$APP/$rel"
  if [ -L "$target" ] || [ -f "$target" ]; then
    if [ "$DRY_RUN" = "1" ]; then
      echo "PRUNE_WOULD_DEL $rel"
      DELETED=$((DELETED + 1))
      return 0
    fi
    rm -f -- "$target"
    echo "PRUNE_DEL $rel"
    DELETED=$((DELETED + 1))
  elif [ -d "$target" ]; then
    # git 删除集里只有文件；出现目录说明产机上路径形状对不上，交给人判断，绝不 rm -rf。
    echo "PRUNE_SKIP_DIR $rel"
    SKIPPED=$((SKIPPED + 1))
  else
    echo "PRUNE_MISS $rel"
    MISSING=$((MISSING + 1))
  fi
}

prune_empty_parents() {
  local rel="$1" dir
  [ "$DRY_RUN" = "1" ] && return 0
  dir="$(dirname "$APP/$rel")"
  while [[ "$dir" == "$APP"/* ]]; do
    rmdir -- "$dir" 2>/dev/null || break
    echo "PRUNE_RMDIR ${dir#"$APP"/}"
    dir="$(dirname "$dir")"
  done
}

if [ "${#PATHS[@]}" -eq 0 ]; then
  echo "PRUNE_EMPTY: 本次没有需要删除的文件"
  echo "PRUNE_DONE deleted=0 missing=0 skipped=0"
  [ "$DRY_RUN" = "1" ] && echo "DRY_RUN: 未做任何变更"
  exit 0
fi

for p in "${PATHS[@]}"; do
  rm_path "$p"
done
for p in "${PATHS[@]}"; do
  prune_empty_parents "$p"
done

echo "PRUNE_DONE deleted=$DELETED missing=$MISSING skipped=$SKIPPED"
if [ "$DRY_RUN" = "1" ]; then
  echo "DRY_RUN: 未做任何变更"
fi
BODY
} > "$OUT_SH"

chmod +x "$OUT_SH" 2>/dev/null || true

# ---------------------------------------------------------------------------
# 5. 证据输出（release-gcp.sh 只看最后 6 行，所以把摘要放最后）
# ---------------------------------------------------------------------------
note "REPO=$REPO"
note "SHIP=$SHIP"
note "FULL_TREE=$FULL_TREE"
note "PREV_TREE=$PREV_TREE"
note "COMMITS reachable: FULL=$FULL_CNT PREV=$PREV_CNT"
note "RAW_DELETED=$RAW_N  DENYLISTED=$DENY_N  UNSAFE=$UNSAFE_N  KEPT=$SAFE_N"
echo "DELETED_FILE=$OUT_TXT"
echo "PRUNE_SCRIPT=$OUT_SH"
echo "PRUNE_GENERATED deleted=$SAFE_N raw=$RAW_N denylisted=$DENY_N unsafe=$UNSAFE_N"
if [ "$SAME_SHA" = "1" ]; then echo "SAME_SHA_REPLAY=1（删除集按空处理，这是重放不是升级）"; fi
exit 0
