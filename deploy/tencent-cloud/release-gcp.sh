#!/usr/bin/env bash
# BioAgent 一键发版（GCP 构建链）—— 在运维机（Windows Git Bash / Linux / macOS）执行。
#
#   GCP 构建 → 拉产物 → 算删除集 → 推产机 → DRY_RUN → APPLY → 阻塞式冒烟
#
# 用法：
#   bash release-gcp.sh <FULL_SHA> [选项]
#     --build-only        只构建并落到 $GATE，不碰产机
#     --no-dry-run        跳过 APPLY 前的 DRY_RUN 前置快照
#     --no-smoke          跳过冒烟
#     --allow-dep-drift   把 ALLOW_DEP_DRIFT=1 透传给 prod-apply.sh
#                         （只在 package-lock.json 未变、产机 node_modules 仍可用时才用；
#                           依赖真的变了它不会替你装依赖，产机 2G 跑不了 npm ci）
#
# 环境变量：
#   GCP_HOST   默认 ubuntu@35.201.147.195（biomni-a1，asia-east1-c）
#   GCP_KEY    默认 $HOME/.ssh/id_ed25519
#   PROD_HOST  默认 ubuntu@1.117.65.211（bioagent.cloud 生产机）
#   PROD_KEY   默认按顺序探测 $HOME/.ssh/bioagent-tencent.pem →
#              $HOME/.ssh/biogenius-tencent.pem（哪个先存在用哪个；都不存在时
#              阶段 0 报错并列出找过的路径，不再以 ssh 255 静默退出）
#   GATE       产物与证据目录；默认 $HOME/a1-gate/ship-<SHORT>
#   LOCAL_REPO 算删除集用的本地仓库（必须有完整历史）；默认本脚本所在仓库
#   DEPLOY_SCRIPTS 运维脚本目录；默认本脚本同级的 ops/（即
#                  deploy/tencent-cloud/ops，随仓库版本走），需要
#                  gen-prune.sh / prod-apply.sh / prod-smoke.sh 且可执行
#
# 退出码：0 全绿；2 参数/前置；3 构建；4 传输；5 删除集；6 DRY_RUN；7 APPLY；8 冒烟
set -euo pipefail

FULL="${1:-}"
shift || true
[[ "$FULL" =~ ^[0-9a-f]{40}$ ]] || { echo "用法: release-gcp.sh <FULL_SHA 40位> [--build-only|--no-dry-run|--no-smoke|--allow-dep-drift]" >&2; exit 2; }
SHORT="${FULL:0:8}"

BUILD_ONLY=0; DRY_RUN=1; SMOKE=1; ALLOW_DEP_DRIFT=0
for arg in "$@"; do
  case "$arg" in
    --build-only)       BUILD_ONLY=1 ;;
    --no-dry-run)       DRY_RUN=0 ;;
    --no-smoke)         SMOKE=0 ;;
    --allow-dep-drift)  ALLOW_DEP_DRIFT=1 ;;
    *) echo "未知参数: $arg" >&2; exit 2 ;;
  esac
done

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$HERE/../.." && pwd)"
GCP_HOST="${GCP_HOST:-ubuntu@35.201.147.195}"
GCP_KEY="${GCP_KEY:-$HOME/.ssh/id_ed25519}"
PROD_HOST="${PROD_HOST:-ubuntu@1.117.65.211}"
GATE="${GATE:-$HOME/a1-gate/ship-$SHORT}"
LOCAL_REPO="${LOCAL_REPO:-$REPO_ROOT}"
DEPLOY_SCRIPTS="${DEPLOY_SCRIPTS:-$HERE/ops}"

# P0-1：产机私钥按顺序探测。历史上这里写死 bioagent-tencent.pem，实测运维机上
# 只有 biogenius-tencent.pem，于是 `ssh -i 不存在的文件` 以 255 退出，
# 而 set -e 让下面那句友好的 BLOCKER 永远打不出来（只剩 Permission denied）。
PROD_KEY_TRIED=()
if [ -z "${PROD_KEY:-}" ]; then
  PROD_KEY=""
  for cand in bioagent-tencent.pem biogenius-tencent.pem; do
    PROD_KEY_TRIED+=("$HOME/.ssh/$cand")
    if [ -f "$HOME/.ssh/$cand" ]; then PROD_KEY="$HOME/.ssh/$cand"; break; fi
  done
fi

SSH_GCP=(ssh -i "$GCP_KEY" -o BatchMode=yes -o ConnectTimeout=15 "$GCP_HOST")
SCP_GCP=(scp -i "$GCP_KEY" -o BatchMode=yes)
SSH_PROD=(ssh -i "$PROD_KEY" -o BatchMode=yes -o ConnectTimeout=15 "$PROD_HOST")
SCP_PROD=(scp -i "$PROD_KEY" -o BatchMode=yes)

# die 的第二个参数是可选的退出码。旧写法 `exit "${2:-1}"` 在只传一个参数时
# 会先撞上 set -u 的 unbound variable，把真正的 BLOCKER 文案挤成两行 shell 噪音。
die() { local msg="$1"; local rc="${2:-1}"; echo "BLOCKER: $msg" >&2; exit "$rc"; }
step() { echo; echo "=== $* ==="; }

# P0-3(a)：DRY_RUN / ALLOW_DEP_DRIFT 都必须经 `sudo env` 显式传进产机
# （`VAR=1 sudo …` 会被 sudo 丢掉环境）。此前这里没有任何开关能把
# ALLOW_DEP_DRIFT=1 送进去，于是 package.json 只要差一个 npm script 就必然 exit 5。
DRYRUN_ENV="DRY_RUN=1"
APPLY_ENV="DRY_RUN=0"
if [ "$ALLOW_DEP_DRIFT" = "1" ]; then
  DRYRUN_ENV="$DRYRUN_ENV ALLOW_DEP_DRIFT=1"
  APPLY_ENV="$APPLY_ENV ALLOW_DEP_DRIFT=1"
  echo "ALLOW_DEP_DRIFT=1（透传给 prod-apply.sh：依赖/锁与线上不一致时不阻断；本开关不装依赖）"
fi

mkdir -p "$GATE"

step "0. 前置检查（一次报全）"
# 这些前提以前分散在阶段 0（密钥/脚本目录）、阶段 1（GCP 连通）、阶段 3（浅克隆、
# PREV 对象是否在本地）——一次只炸一个，修一个再炸一个。现在全部提到阶段 0，
# 收集齐了一次报出来，并给出可直接复制的修复命令。
PREFLIGHT_FAIL=()
pf() { PREFLIGHT_FAIL+=("$*"); }
REPO_SHALLOW=0
PREV=""

# 0.1 运维机工具
for t in git ssh scp tar; do
  command -v "$t" >/dev/null 2>&1 || pf "运维机缺命令：$t"
done

# 0.2 构建脚本
[ -f "$HERE/gcp-build.sh" ] || pf "缺 $HERE/gcp-build.sh（仓库不完整？）"

# 0.3 两把私钥
if [ -z "${PROD_KEY:-}" ] || [ ! -f "$PROD_KEY" ]; then
  pf "产机私钥不存在。按顺序找过：$(printf '%s ' "${PROD_KEY_TRIED[@]:-${PROD_KEY:-<未指定>}}")
     修：PROD_KEY=$HOME/.ssh/<你的产机私钥> bash release-gcp.sh $FULL"
fi
[ -f "$GCP_KEY" ] || pf "GCP 私钥不存在：$GCP_KEY
     修：GCP_KEY=$HOME/.ssh/<你的 GCP 私钥> bash release-gcp.sh $FULL"

# 0.4 运维脚本（随仓库走，且必须可执行）
if [ ! -d "$DEPLOY_SCRIPTS" ]; then
  pf "DEPLOY_SCRIPTS 目录不存在：$DEPLOY_SCRIPTS（仓库内默认 $HERE/ops）
     修：确认检出完整，或用 DEPLOY_SCRIPTS=<目录> 覆盖"
else
  for s in gen-prune.sh prod-apply.sh prod-smoke.sh; do
    [ -f "$DEPLOY_SCRIPTS/$s" ] || pf "缺 $DEPLOY_SCRIPTS/$s（用 DEPLOY_SCRIPTS= 指定运维脚本目录）"
    [ -x "$DEPLOY_SCRIPTS/$s" ] || pf "$DEPLOY_SCRIPTS/$s 不可执行
     修：chmod +x $DEPLOY_SCRIPTS/$s（Windows 检出用 git update-index --chmod=+x）"
  done
fi

# 0.5 运维机仓库：必须是完整历史，且 FULL 已在本地
if ! git -C "$LOCAL_REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  pf "LOCAL_REPO 不是 git 工作树：$LOCAL_REPO（gen-prune.sh 要在这里算删除集）"
else
  GIT_DIR_LOCAL="$(git -C "$LOCAL_REPO" rev-parse --absolute-git-dir 2>/dev/null || true)"
  if [ "$(git -C "$LOCAL_REPO" rev-parse --is-shallow-repository 2>/dev/null || echo false)" = "true" ] \
     || { [ -n "$GIT_DIR_LOCAL" ] && [ -f "$GIT_DIR_LOCAL/shallow" ]; }; then
    REPO_SHALLOW=1
    pf "运维机仓库是浅克隆（$LOCAL_REPO）—— gen-prune.sh 需要 PREV..FULL 的完整历史，
     浅克隆下删除集算不准，脚本会直接 exit 5
     修（在运维机上二选一）：
       git -C '$LOCAL_REPO' fetch --unshallow
       git -C '$LOCAL_REPO' fetch origin $FULL   # 已知 PREV 时再补 git fetch origin <PREV_SHA>"
  fi
  git -C "$LOCAL_REPO" cat-file -e "$FULL^{commit}" 2>/dev/null \
    || pf "运维机仓库里没有 FULL=$FULL
     修：git -C '$LOCAL_REPO' fetch origin main && git -C '$LOCAL_REPO' fetch origin $FULL"
fi

# 0.6 连通性 + 产机 VERSION（ssh 自身失败与「文件读不到」分开报）
if [ -z "${PROD_KEY:-}" ] || [ ! -f "$PROD_KEY" ]; then
  echo "跳过产机连通性检查（私钥缺失）"
elif ! PREV_RAW="$("${SSH_PROD[@]}" 'cat /opt/biomni/app/VERSION 2>/dev/null || true' 2>&1)"; then
  pf "ssh 连产机失败（$PROD_HOST）：$PREV_RAW"
else
  PREV="$(printf '%s' "$PREV_RAW" | tr -d '\r')"
  [[ "$PREV" =~ ^[0-9a-f]{40}$ ]] || pf "读不到产机 VERSION（拿到 '$PREV'）"
fi

if [ ! -f "$GCP_KEY" ]; then
  echo "跳过 GCP 连通性检查（私钥缺失）"
elif ! GCP_PING="$("${SSH_GCP[@]}" 'echo ok' 2>&1)"; then
  pf "ssh 连 GCP 构建机失败（$GCP_HOST）：$GCP_PING"
fi

# 0.7 PREV 对象（要等 0.6 拿到 PREV 才能查）
if [ -n "$PREV" ] && [ "$REPO_SHALLOW" = "0" ] \
   && git -C "$LOCAL_REPO" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -C "$LOCAL_REPO" cat-file -e "${PREV}^{commit}" 2>/dev/null \
    || pf "运维机仓库里没有 PREV=$PREV（产机当前版本）—— 删除集算不准
     修：git -C '$LOCAL_REPO' fetch origin $PREV"
fi

if [ "${#PREFLIGHT_FAIL[@]}" -gt 0 ]; then
  echo
  echo "前置检查失败：${#PREFLIGHT_FAIL[@]} 项（一次报全，逐条修完再跑）" >&2
  i=0
  for f in "${PREFLIGHT_FAIL[@]}"; do
    i=$((i + 1))
    printf '  [%d] %s\n' "$i" "$f" >&2
  done
  echo >&2
  die "阶段 0 未通过，未做任何变更" 2
fi

echo "PROD_KEY=$PROD_KEY"
echo "GCP_KEY=$GCP_KEY"
echo "DEPLOY_SCRIPTS=$DEPLOY_SCRIPTS"
echo "LOCAL_REPO=$LOCAL_REPO（完整历史）"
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
DELETED="$(grep -c . "$GATE/deleted-$SHORT.txt" 2>/dev/null || true)"
DELETED="${DELETED:-0}"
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
  "${SSH_PROD[@]}" "cd /tmp && sudo -n env $DRYRUN_ENV bash prod-apply.sh '$SHORT' '$FULL'" \
    2>&1 | tee "$GATE/prod-apply-$SHORT-dryrun.log" | tail -12
  grep -q "DRY_RUN: 未做任何变更" "$GATE/prod-apply-$SHORT-dryrun.log" \
    || die "DRY_RUN 没有走到「未做任何变更」，先查日志再继续" 6
fi

step "6. APPLY（additive，禁 data-loss）"
"${SSH_PROD[@]}" "cd /tmp && sudo -n env $APPLY_ENV bash prod-apply.sh '$SHORT' '$FULL'" \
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
