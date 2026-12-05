#!/usr/bin/env bash
# BioAgent 发版构建 —— 在 GCP 构建机（biomni-a1，8 核 / 31G）上执行。
#
# 为什么不在产机构建：腾讯云那台 2G 内存，`next build` 峰值 1.5–2.5G → OOM →
# 半截 .next → 页面 200 但 chunk/API 全 500，甚至整机僵住约一小时。
#
# 用法（在 GCP 上）：
#   bash gcp-build.sh <FULL_SHA> [SHORT] [PREV_SHA]
#
# 环境变量：
#   MIRROR     GCP 上的镜像仓库；默认 $HOME/bioagent-src（首次自动 clone，需 ~/.ssh/ship_key）
#   WORK       构建目录；默认 $HOME/release-build-<SHORT>（默认每次重建）
#   OUT        产物目录；默认 $HOME/release-gate/ship-<SHORT>
#   KEEP_WORK  1 = 复用已有构建目录（重跑同一个 SHA 的构建，省一次拷贝）
#   DEPS_FROM  node_modules 来源；默认 CI 检出树（lock 一致才复用，否则 npm ci）
#
# 取源不依赖 CI 检出树：那棵树会被任意 PR 构建挪走。GCP 自己 clone 一份镜像，
# 用只读 deploy key（~/.ssh/ship_key）fetch，任意已推送的 SHA 都能取。
#
# 产出：<OUT>/{next-<SHORT>.tgz, src-<SHORT>-slim.tgz}
# 退出码：0 成功；2 参数；4 SHA 不符；5 工作区脏；6 prisma；7 构建；8 provenance；
#         9 verify；10 stage；11 打包
#
# 注意：prune（删除集清理脚本）**不在这里**生成。构建树是浅克隆，
# `git diff PREV..FULL` 不可信，删除集必须由持有完整历史的一端算（release-gcp.sh）。
set -euo pipefail

FULL="${1:-}"
[[ "$FULL" =~ ^[0-9a-f]{40}$ ]] || { echo "用法: gcp-build.sh <FULL_SHA 40位> [SHORT] [PREV]" >&2; exit 2; }
SHORT="${2:-${FULL:0:8}}"
PREV="${3:-}"

SRC_REPO="${SRC_REPO:-/opt/actions-runner/_work/bioagent/bioagent}"
WORK="${WORK:-$HOME/release-build-$SHORT}"
OUT="${OUT:-$HOME/release-gate/ship-$SHORT}"

# 与 release-gcp.sh 一致：第二个参数是退出码，不要被打进文案里；
# 旧写法 exit "${2:-1}" 在只传一个参数时会先撞 set -u 的 unbound variable。
die() { local msg="$1"; local rc="${2:-1}"; echo "BLOCKER: $msg" >&2; exit "$rc"; }

echo "=== [0] 环境 ==="
echo "SHA=$FULL SHORT=$SHORT"
echo "SRC_REPO=$SRC_REPO"
echo "WORK=$WORK OUT=$OUT"
echo "DISK_FREE=$(df -h / | awk 'NR==2{print $4}') NODE=$(node -v) NPM=$(npm -v)"
# 12GiB（=12582912 KB）。旧的 8G 门槛低于 CI 并发实测地板 9.6G：
# 单次构建（WORK 里的 node_modules 真拷贝 + OUT 两个 tgz）实测 4–5.5G，
# 再留 3G 安全余量 → 12G 才是"不会把 / 写满"的线。
DISK_NEED_KB=12582912
DISK_FREE_KB="$(df -Pk / | awk 'NR==2{print $4}')"
[[ "$DISK_FREE_KB" -ge "$DISK_NEED_KB" ]] \
  || die "构建盘剩余 ${DISK_FREE_KB}KB，低于门槛 ${DISK_NEED_KB}KB（12GiB）。
       依据：单次构建实测占 4–5.5G（WORK 的 node_modules 真拷贝 + OUT 两个 tgz），
       另留 3G 安全余量；CI 并发实测地板 9.6G，旧的 8G 门槛会放行到写满 /。
       先清理：rm -rf $HOME/release-build-* $HOME/release-gate/ship-*（保留要发的那个）" 3

echo "=== [1] 同步 GCP 镜像仓库 ==="
# 源不再是 CI 检出树：那棵树随时会被别的 workflow 挪到别的 SHA（PR 构建也用它）。
# GCP 用只读 deploy key（~/.ssh/ship_key）自己维护一份镜像，取源与 CI 互不干扰。
export GIT_SSH_COMMAND="${GIT_SSH_COMMAND:-ssh -i $HOME/.ssh/ship_key -o BatchMode=yes -o StrictHostKeyChecking=accept-new}"
MIRROR="${MIRROR:-$HOME/bioagent-src}"
if [ ! -d "$MIRROR/.git" ]; then
  echo "MIRROR=init $MIRROR"
  git clone -q git@github.com:lcviovoiv-bot/bioagent.git "$MIRROR" \
    || die "克隆镜像失败：检查 ~/.ssh/ship_key 是否仍是仓库的只读 deploy key" 4
fi
git -C "$MIRROR" fetch -q origin '+refs/heads/*:refs/remotes/origin/*' '+refs/tags/*:refs/tags/*' \
  || die "镜像 fetch 失败（deploy key 失效或网络不通）" 4
git -C "$MIRROR" cat-file -e "$FULL^{commit}" 2>/dev/null \
  || die "镜像里没有 $FULL —— 这个提交还没推到 GitHub" 4
git -C "$MIRROR" checkout -q -f --detach "$FULL" || die "镜像 checkout $FULL 失败" 4
echo "MIRROR_HEAD=$(git -C "$MIRROR" rev-parse HEAD)"

if [ "${KEEP_WORK:-0}" = "1" ]; then
  [ -d "$WORK/.git" ] || die "KEEP_WORK=1 但 $WORK 不存在：先不带 KEEP_WORK 构建一次" 4
  [ "$(git -C "$WORK" rev-parse HEAD)" = "$FULL" ] || die "KEEP_WORK 的树不在 $FULL" 4
  echo "SOURCE=reuse WORK=$WORK"
else
  rm -rf "$WORK"
  mkdir -p "$WORK"
  rsync -a --exclude='.next/' "$MIRROR/" "$WORK/" || die "复制镜像到构建目录失败"
  rm -rf "$WORK/.git/worktrees" 2>/dev/null || true
  echo "COPY_DONE size=$(du -sh "$WORK" | cut -f1)"

  # 依赖：优先复用 CI 树已装好的（快，且与 CI 完全一致）；lock 不一致才现场 npm ci。
  DEPS_FROM="${DEPS_FROM:-/opt/actions-runner/_work/bioagent/bioagent}"
  if [ -d "$DEPS_FROM/node_modules" ] && cmp -s "$WORK/package-lock.json" "$DEPS_FROM/package-lock.json"; then
    # 用真拷贝，不用硬链接：`prisma generate` 会就地覆盖 node_modules 里的文件，
    # 硬链接会把 CI 树的依赖一起改坏。
    cp -a "$DEPS_FROM/node_modules" "$WORK/node_modules" || die "拷贝依赖失败" 4
    echo "DEPS=copy($DEPS_FROM)"
  else
    ( cd "$WORK" && npm ci --no-audit --no-fund --loglevel=error 2>&1 | tail -3 ) || die "npm ci 失败" 4
    echo "DEPS=npm-ci"
  fi
fi

cd "$WORK"
echo "HEAD=$(git rev-parse HEAD)"
[ "$(git rev-parse HEAD)" = "$FULL" ] || die "构建树 HEAD 不符" 4

echo "=== [2] 消除 CRLF 假脏 ==="
# docs/biomni-rebuild/** 里 229 个文件在索引中存的是 CRLF，而 .gitattributes 要求
# eol=lf —— 任何平台检出都恒为 "modified"，会让 provenance 直接判 release_source_dirty。
# 用仓库级 info/attributes 局部覆盖（不动 tracked 文件、不改历史）。
if ! grep -qxF 'docs/biomni-rebuild/** -text' .git/info/attributes 2>/dev/null; then
  mkdir -p .git/info
  echo 'docs/biomni-rebuild/** -text' >> .git/info/attributes
fi
DIRTY="$(git status --porcelain=v1 --untracked-files=all | wc -l | tr -d ' ')"
if [ "$DIRTY" != "0" ]; then
  git status --porcelain=v1 --untracked-files=all | head -10 >&2
  die "工作区有 $DIRTY 处改动，provenance 会拒绝" 5
fi
echo "WORKTREE_CLEAN"

echo "=== [3] prisma generate ==="
npx prisma generate 2>&1 | grep -Ev '^npm (notice|warn)' | tail -3 || true
[ -d node_modules/.prisma/client ] || die "prisma generate 未产出 client" 6

echo "=== [4] next build（release-provenance） ==="
# lineage guard：只有构建树带完整历史时才给它锚点，浅克隆下它只会误报 diverged。
if [ -n "$PREV" ] && git merge-base --is-ancestor "$PREV" HEAD 2>/dev/null; then
  export BIOMNI_RELEASE_DEPLOYED_SHA="$PREV"
  echo "LINEAGE_ANCHOR=$PREV"
else
  echo "LINEAGE_GUARD=skipped（浅克隆或缺 PREV；祖先关系须在完整历史端验证）"
fi
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=8192}"
export NEXT_TELEMETRY_DISABLED=1
node deploy/tencent-cloud/release-provenance.mjs build 2>&1 | tail -25 | tee /tmp/bg-build-$SHORT.log
grep -q "\[release\] source=$FULL " /tmp/bg-build-$SHORT.log || die "构建未记录期望的 source=$FULL" 7
NEXT_ID="$(cat .next/BUILD_ID 2>/dev/null || true)"
[ -n "$NEXT_ID" ] || die "缺 .next/BUILD_ID" 7
echo "NEXT_ID=$NEXT_ID"

echo "=== [5] provenance verify ==="
node deploy/tencent-cloud/release-provenance.mjs verify 2>&1 | tail -8 || die "provenance verify 失败" 9

echo "=== [6] 打包 ==="
STAGE="/tmp/bg-stage-next-$SHORT"
SRCS="/tmp/bg-src-slim-$SHORT"
rm -rf "$STAGE" "$SRCS"
mkdir -p "$STAGE" "$SRCS" "$OUT"
node deploy/tencent-cloud/release-provenance.mjs stage "$STAGE" || die "provenance stage 失败" 10

if find "$STAGE" -type l 2>/dev/null | grep -q .; then
  find "$STAGE" -type l | head -20 >&2
  die "暂存区残留软链 —— 产机会页面 200、API 全 500" 11
fi
echo "[pack] symlink-check: clean"
find "$STAGE/node_modules" -maxdepth 2 -name 'client-*' -type d 2>/dev/null | head -3 || true

tar czf "$OUT/next-$SHORT.tgz" -C "$STAGE" .
tar cf - \
  --exclude='./.git' --exclude='./node_modules' --exclude='./.next' \
  --exclude='./blobs' --exclude='./uploads' --exclude='./cache' --exclude='./tmp' \
  --exclude='./data' \
  --exclude='./prisma/*.db' --exclude='./prisma/*.db-journal' \
  --exclude='./*.log' --exclude='./.env' --exclude='./.env.local' --exclude='./.env.production' \
  . | tar xf - -C "$SRCS"
tar czf "$OUT/src-$SHORT-slim.tgz" -C "$SRCS" .
rm -rf "$STAGE" "$SRCS"

echo "=== [7] 结果 ==="
ls -lh "$OUT"
echo "BUILD_RESULT=OK SHA=$FULL SHORT=$SHORT NEXT_ID=$NEXT_ID OUT=$OUT"
echo "DISK_AFTER=$(df -h / | awk 'NR==2{print $4}')"
