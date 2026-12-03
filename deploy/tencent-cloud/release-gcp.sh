#!/usr/bin/env bash
# BioAgent 一键发版（GCP 构建链）—— 在运维机（Windows Git Bash / Linux / macOS）执行。
#
#   GCP 构建 → 拉产物 → 算删除集 → 推产机 → DRY_RUN → APPLY → 阻塞式冒烟
#
# 用法：
#   bash release-gcp.sh <FULL_SHA> [选项]
#     --build-only    只构建并落到 $GATE，不碰产机
#     --no-dry-run    跳过 APPLY 前的 DRY_RUN 前置快照
#     --no-smoke      跳过冒烟
#
# 环境变量：
#   GCP_HOST   默认 ubuntu@35.201.147.195（biomni-a1，asia-east1-c）
#   GCP_KEY    默认 $HOME/.ssh/id_ed25519
#   PROD_HOST  默认 ubuntu@1.117.65.211（bioagent.cloud 生产机）
#   PROD_KEY   默认 $HOME/.ssh/bioagent-tencent.pem
#   GATE       产物与证据目录；默认 $HOME/a1-gate/ship-<SHORT>
#   LOCAL_REPO 算删除集用的本地仓库（必须有完整历史）；默认本脚本所在仓库
#   DEPLOY_SCRIPTS 运维脚本目录；默认 $HOME/.workbuddy/skills/bioagent-prod-deploy/scripts
#                  （需要 gen-prune.sh / prod-apply.sh / prod-smoke.sh）
#
# 退出码：0 全绿；2 参数；3 构建；4 传输；5 删除集；6 DRY_RUN；7 APPLY；8 冒烟
set -euo pipefail

FULL="${1:-}"
shift || true
[[ "$FULL" =~ ^[0-9a-f]{40}$ ]] || { echo "用法: release-gcp.sh <FULL_SHA 40位> [--build-only|--no-dry-run|--no-smoke]" >&2; exit 2; }
SHORT="${FULL:0:8}"

BUILD_ONLY=0; DRY_RUN=1; SMOKE=1
for arg in "$@"; do
  case "$arg" in
    --build-only) BUILD_ONLY=1 ;;
    --no-dry-run) DRY_RUN=0 ;;
    --no-smoke)   SMOKE=0 ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
GCP_HOST="${GCP_HOST:-ubuntu@35.201.147.195}"
GCP_KEY="${GCP_KEY:-$HOME/.ssh/id_ed25519}"
PROD_HOST="${PROD_HOST:-ubuntu@1.117.65.211}"
PROD_KEY="${PROD_KEY:-$HOME/.ssh/bioagent-tencent.pem}"
GATE="${GATE:-$HOME/a1-gate/ship-$SHORT}"
LOCAL_REPO="${LOCAL_REPO:-$REPO_ROOT}"
DEPLOY_SCRIPTS="${DEPLOY_SCRIPTS:-$HOME/.workbuddy/skills/bioagent-prod-deploy/scripts}"

SSH_GCP=(ssh -i "$GCP_KEY" -o BatchMode=yes -o ConnectTimeout=15 "$GCP_HOST")
SCP_GCP=(scp -i "$GCP_KEY" -o BatchMode=yes)
SSH_PROD=(ssh -i "$PROD_KEY" -o BatchMode=yes -o ConnectTimeout=15 "$PROD_HOST")
SCP_PROD=(scp -i "$PROD_KEY" -o BatchMode=yes)

die() { echo "BLOCKER: $*" >&2; exit "${2:-1}"; }
step() { echo; echo "=== $* ==="; }

mkdir -p "$GATE"

step "0. 前置检查"
[ -f "$HERE/gcp-build.sh" ] || die "缺 $HERE/gcp-build.sh"
for s in gen-prune.sh prod-apply.sh prod-smoke.sh; do
  [ -f "$DEPLOY_SCRIPTS/$s" ] || die "缺 $DEPLOY_SCRIPTS/$s（用 DEPLOY_SCRIPTS= 指定运维脚本目录）"
done
PREV="$("${SSH_PROD[@]}" 'cat /opt/biomni/app/VERSION 2>/dev/null || true' | tr -d '\r')"
[[ "$PREV" =~ ^[0-9a-f]{40}$ ]] || die "读不到产机 VERSION（拿到 '$PREV'）"
[ "$PREV" != "$FULL" ] || echo "注意：产线已经是这个 SHA，本次等于重放（用于修复半截发布）"
printf 'FULL=%s\nSHORT=%s\nPREV=%s\nDATE=%s\n' "$FULL" "$SHORT" "$PREV" "$(date +%F)" > "$GATE/apply-tip.txt"
echo "PREV=$PREV"
echo "GATE=$GATE"
echo "产机磁盘：$("${SSH_PROD[@]}" 'df -h / | tail -1')"

step "1. GCP 构建（$(echo "$GCP_HOST" | cut -d@ -f2)）"
"${SSH_GCP[@]}" 'mkdir -p /tmp/bg-ship-tools'
"${SCP_GCP[@]}" "$HERE/gcp-build.sh" "$GCP_HOST:/tmp/bg-ship-tools/gcp-build.sh"

# 源码由 GCP 自己的镜像仓库取（只读 deploy key），与 CI 检出树的状态无关。
BUILD_LOG="$GATE/build-$SHORT.log"
"${SSH_GCP[@]}" "bash /tmp/bg-ship-tools/gcp-build.sh '$FULL' '$SHORT' '$PREV'" \
  2>&1 | tee "$BUILD_LOG" | tail -25
grep -q "^BUILD_RESULT=OK " "$BUILD_LOG" || die "GCP 构建未产出 BUILD_RESULT=OK（看 $BUILD_LOG）" 3
NEXT_ID="$(sed -n 's/^BUILD_RESULT=.*NEXT_ID=\([^ ]*\).*/\1/p' "$BUILD_LOG" | tail -1)"
echo "NEXT_ID=$NEXT_ID"

step "2. 拉产物回运维机"
"${SCP_GCP[@]}" "$GCP_HOST:release-gate/ship-$SHORT/next-$SHORT.tgz" \
                "$GCP_HOST:release-gate/ship-$SHORT/src-$SHORT-slim.tgz" "$GATE/" || die "拉取产物失败" 4
ls -lh "$GATE"/next-"$SHORT".tgz "$GATE"/src-"$SHORT"-slim.tgz

step "3. 删除集（必须在有完整历史的仓库算）"
REPO="$LOCAL_REPO" SHIP="$GATE" bash "$DEPLOY_SCRIPTS/gen-prune.sh" "$SHORT" "$FULL" "$PREV" \
  | tee "$GATE/prune-$SHORT.log" | tail -6
DELETED="$(grep -c . "$GATE/deleted-$SHORT.txt" 2>/dev/null || echo 0)"
echo "DELETED=$DELETED"

if [ "$BUILD_ONLY" = "1" ]; then
  step "完成（--build-only）"
  echo "产物：$GATE"
  echo "后续手动："
  echo "  scp -i \$PROD_KEY $GATE/{next-$SHORT.tgz,src-$SHORT-slim.tgz,prune-deleted-$SHORT.sh} $PROD_HOST:/tmp/bg-ship-$SHORT/"
  exit 0
fi

step "4. 推产机"
"${SSH_PROD[@]}" "mkdir -p /tmp/bg-ship-$SHORT && rm -f /tmp/bg-ship-$SHORT/*"
"${SCP_PROD[@]}" "$GATE/next-$SHORT.tgz" "$GATE/src-$SHORT-slim.tgz" "$GATE/prune-deleted-$SHORT.sh" \
  "$PROD_HOST:/tmp/bg-ship-$SHORT/" || die "上传产物失败" 4
"${SCP_PROD[@]}" "$DEPLOY_SCRIPTS/prod-apply.sh" "$DEPLOY_SCRIPTS/prod-smoke.sh" "$PROD_HOST:/tmp/" \
  || die "上传运维脚本失败" 4
"${SSH_PROD[@]}" "ls -lh /tmp/bg-ship-$SHORT/" | tail -4

if [ "$DRY_RUN" = "1" ]; then
  step "5. DRY_RUN 前置快照（不改任何东西）"
  # 注意：必须用 sudo env 传变量；`DRY_RUN=1 sudo …` 会被 sudo 丢掉环境，直接真跑。
  "${SSH_PROD[@]}" "cd /tmp && sudo -n env DRY_RUN=1 bash prod-apply.sh '$SHORT' '$FULL'" \
    2>&1 | tee "$GATE/prod-apply-$SHORT-dryrun.log" | tail -12
  grep -q "DRY_RUN: 未做任何变更" "$GATE/prod-apply-$SHORT-dryrun.log" \
    || die "DRY_RUN 没有走到「未做任何变更」，先查日志再继续" 6
fi

step "6. APPLY（additive，禁 data-loss）"
"${SSH_PROD[@]}" "cd /tmp && sudo -n bash prod-apply.sh '$SHORT' '$FULL'" \
  2>&1 | tee "$GATE/prod-apply-$SHORT-additive.log" | tail -20
APPLY_RC=${PIPESTATUS[0]}
grep -q "APPLY_DONE" "$GATE/prod-apply-$SHORT-additive.log" || die "APPLY 未完成（rc=$APPLY_RC）；服务可能被故意留在停服，先看日志" 7

if [ "$SMOKE" = "1" ]; then
  step "7. 阻塞式冒烟"
  "${SSH_PROD[@]}" "cd /tmp && EXPECT_VERSION='$FULL' EXPECT_NEXT='$NEXT_ID' bash prod-smoke.sh" \
    2>&1 | tee "$GATE/prod-smoke-$SHORT.log" | tail -20
  grep -q "SMOKE_OK" "$GATE/prod-smoke-$SHORT.log" || die "冒烟未通过（看 $GATE/prod-smoke-$SHORT.log）" 8
fi

step "完成"
cat <<EOF
SHA=$FULL  SHORT=$SHORT  NEXT_ID=$NEXT_ID
PREV=$PREV  DELETED=$DELETED
证据：$GATE
   apply-tip.txt / build-$SHORT.log / deleted-$SHORT.txt / prune-deleted-$SHORT.sh
   prod-apply-$SHORT-additive.log / prod-smoke-$SHORT.log
EOF
echo "RELEASE_DONE"
