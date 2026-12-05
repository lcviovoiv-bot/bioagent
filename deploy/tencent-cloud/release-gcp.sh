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
#   GATE       产物与证据目录。优先级 GATE > BIOAGENT_GATE_ROOT > 探测：
#              都没设时「有 /d/bioagent-ops 就用 /d/bioagent-ops/gate/ship-<SHORT>，
#              否则退回 $HOME/a1-gate/ship-<SHORT>」。Windows 上 $HOME 在 C 盘，
#              197MB 产物不该落 C 盘 —— 这就是探测 D 盘的原因。
#              BIOAGENT_GATE_ROOT 直接用作文物目录（**不再**拼 ship-<SHORT>）。
#   PARTS      阶段 2 把每个 tgz 切成几片，默认 4（1 = 退回单流）
#   PARALLEL   阶段 2 同时跑几个 scp，默认 4
#   GCP_SHIP_DIR  GCP 上的产物目录；默认 release-gate/ship-<SHORT>
#   KEEP_WORK  1 = 阶段 2 收尾时**跳过**清理远端 ~/release-build-*（想复用构建树时用）。
#              默认 0：拉动完且校验通过就删 —— 实测不清的话每发一次版永久吃掉 3.2G，
#              `df -Pk /` avail 会从 15.57G 掉到 10.85GiB，低于阶段 1 的 12GiB 构建门槛。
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
GCP_SHIP_DIR="${GCP_SHIP_DIR:-release-gate/ship-$SHORT}"

# GATE：产物 + 证据目录。旧默认 $HOME/a1-gate/ship-<SHORT> 在 Windows 上是 C 盘
# （$HOME=/c/Users/<user>），本次发版实测 197MB 落在 C:\Users\DELL\a1-gate\ship-<short>，
# 用户明确要求不要再往 C 盘落产物。改成「D 盘存在就用 D 盘，否则退回 HOME」：
GATE="${GATE:-${BIOAGENT_GATE_ROOT:-}}"
if [ -z "$GATE" ]; then
  if [ -d /d/bioagent-ops ]; then GATE="/d/bioagent-ops/gate/ship-$SHORT"; else GATE="$HOME/a1-gate/ship-$SHORT"; fi
fi

# 阶段 2 分片并行拉取的参数。PARTS=1 或 PARALLEL=1 即退回单流（旧行为）。
PARTS="${PARTS:-4}"
PARALLEL="${PARALLEL:-4}"
for _v in "$PARTS" "$PARALLEL"; do
  case "$_v" in
    ''|*[!0-9]*) echo "BLOCKER: PARTS/PARALLEL 必须是整数，拿到 PARTS='$PARTS' PARALLEL='$PARALLEL'" >&2; exit 2 ;;
  esac
done
[ "$PARTS" -ge 1 ] && [ "$PARTS" -le 64 ] || { echo "BLOCKER: PARTS 必须在 1..64，拿到 '$PARTS'" >&2; exit 2; }
[ "$PARALLEL" -ge 1 ] && [ "$PARALLEL" -le 64 ] || { echo "BLOCKER: PARALLEL 必须在 1..64，拿到 '$PARALLEL'" >&2; exit 2; }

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

# 秒级时间戳（EPOCHREALTIME 在某些 locale 下用逗号做小数点，统一成点）
now() {
  if [ -n "${EPOCHREALTIME:-}" ]; then printf '%s' "${EPOCHREALTIME/,/.}"; else date +%s; fi
}
# 字节数 + 秒 → MB/s（1MiB=1048576，与 scp 日志口径一致）
mbps() {
  awk -v b="${1:-0}" -v s="${2:-0}" 'BEGIN{ if (s + 0 <= 0) s = 0.001; printf "%.2f MB/s", (b + 0) / 1048576 / (s + 0) }'
}
# 只用于打印：把 Git Bash 的 /d/... 写成 Windows 的 D:/...
gate_display() {
  local p="$1"
  case "$p" in
    /[a-zA-Z]/*) printf '%s:/%s' "$(printf '%s' "${p:1:1}" | tr 'a-z' 'A-Z')" "${p:3}" ;;
    *) printf '%s' "$p" ;;
  esac
}

# ---------------------------------------------------------------------------
# 阶段 2 的单个产物：远端 split → 并行 scp → cat 拼接 → sha256 强校验
#
# 为什么要分片：GCP→运维机 egress 在**发版当天**实测是「每连接」限速 ——
# 单流 0.065 MB/s（10MB/150s）、3 路并行聚合 0.25 MB/s（≈4×），197MB 顺序拉要 ~20 分钟。
# 注意这不是恒定的：2026-12-06 复测同一条链路是**聚合**限速 ~5.2 MB/s（单流 5.15、
# 4 路 5.09、8 路 5.53），此时并行既不快也不慢（197MB 46s vs 40s，噪声级），设 PARTS=1 更省事。
# 也就是说这笔收益只在「每连接限速」成立时兑现，代码不假设它一定成立。
#
# 分片唯一新增的风险是「拼出来的字节流和远端不是同一份」。所以：
#   1. 远端 sha256sum 先取期望值；取不到就不拼（宁可不发版）；
#   2. 拼接后先比字节数、再比 sha256，任一不符 die 4，并打印期望/实测两行；
#   3. 失败时**保留**本地分片与远端分片，打印路径，便于只补缺的那片。
# 不引入 rsync：运维机没有 rsync（见 README「运维机不需要 rsync / jq」）。
# ---------------------------------------------------------------------------
stage2_pull() {
  local base="$1" want_sha="$2"
  local remote="$GCP_SHIP_DIR/$base"
  local out="$GATE/$base"
  local parts="$GATE/.parts/$base"
  local rparts="/tmp/bg-ship-parts-$SHORT/$base"

  echo "--- $base ---"
  [ -n "$want_sha" ] || die "拿不到远端 $base 的 sha256（没有期望值就不拼分片，否则等于把完整性赌在网络手上）" 4

  local size
  size="$("${SSH_GCP[@]}" "stat -c %s '$remote'" 2>/dev/null | tr -d '\r')"
  if ! [[ "$size" =~ ^[0-9]+$ ]] || [ "$size" -le 0 ]; then
    die "读不到远端 $remote 的字节数（拿到 '$size'）" 4
  fi

  local chunk=$(( (size + PARTS - 1) / PARTS ))
  # split 必须在分片目录里跑（否则 part.* 会散在别处），而 cd 进去之后
  # $GCP_SHIP_DIR 是相对路径就解不开了（第一次跑就踩到：split: cannot open …）。
  # 所以先把源文件解析成远端绝对路径。
  local remote_abs
  remote_abs="$("${SSH_GCP[@]}" "cd '$GCP_SHIP_DIR' || exit 1; printf '%s/%s\n' \"\$PWD\" '$base'" | tr -d '\r')"
  [ -n "$remote_abs" ] || die "解析不出远端 $remote 的绝对路径（$GCP_SHIP_DIR）" 4

  echo "REMOTE=$remote SIZE=$size PARTS=$PARTS CHUNK=$chunk PARALLEL=$PARALLEL"
  echo "REMOTE_ABS=$remote_abs"
  echo "EXPECT_SHA256=$want_sha"

  "${SSH_GCP[@]}" "rm -rf '$rparts' && mkdir -p '$rparts' && cd '$rparts' && split -b '$chunk' -d -a 2 '$remote_abs' part." \
    || die "远端 split 失败：$remote_abs（目录 $rparts）" 4

  local plist np
  plist="$("${SSH_GCP[@]}" "cd '$rparts' && ls part.* | sort" | tr -d '\r')"
  [ -n "$plist" ] || die "远端 split 没产出分片：$rparts" 4
  np="$(printf '%s\n' "$plist" | wc -l | tr -d ' ')"
  echo "PARTS_ACTUAL=$np"

  rm -rf "$parts"; mkdir -p "$parts"

  local t_start p t_end
  t_start="$(now)"
  for p in $plist; do
    # 有界并发：跑满 PARALLEL 就等一个回来（bash 5 的 wait -n）
    while [ "$(jobs -rp | wc -l | tr -d ' ')" -ge "$PARALLEL" ]; do
      wait -n 2>/dev/null || true
    done
    (
      t0="$(now)"; rc=0
      "${SCP_GCP[@]}" -q "$GCP_HOST:$rparts/$p" "$parts/$p" > "$parts/.$p.err" 2>&1 || rc=$?
      t1="$(now)"
      printf '%s %s %s\n' "$rc" "$t0" "$t1" > "$parts/.$p.meta"
    ) &
  done
  wait
  t_end="$(now)"

  local rc t0 t1 b fail=0
  for p in $plist; do
    rc=1; t0=0; t1=0
    if [ -f "$parts/.$p.meta" ]; then read -r rc t0 t1 < "$parts/.$p.meta"; fi
    b="$(wc -c < "$parts/$p" 2>/dev/null | tr -d ' ' || true)"; b="${b:-0}"
    if [ "$rc" != "0" ]; then
      fail=$((fail + 1))
      echo "  PART_FAIL $p rc=$rc bytes=$b"
      head -3 "$parts/.$p.err" 2>/dev/null || true
    else
      printf '  %-10s %12s 字节  %s\n' "$p" "$b" "$(mbps "$b" "$(awk -v a="$t0" -v c="$t1" 'BEGIN{print c-a}')")"
    fi
  done

  if [ "$fail" -gt 0 ]; then
    echo "分片保留（可只补缺的那片）：本地 $(gate_display "$parts")  远端 $GCP_HOST:$rparts" >&2
    die "$base 有 $fail/$np 片 scp 失败，未拼接、未覆盖 $out" 4
  fi

  local tmp="$out.partial"
  : > "$tmp"
  for p in $plist; do
    cat "$parts/$p" >> "$tmp" || die "拼接失败：$parts/$p" 4
  done

  local got_bytes got_sha elapsed
  got_bytes="$(wc -c < "$tmp" | tr -d ' ')"
  got_sha="$(sha256sum "$tmp" | awk '{print $1}')"
  elapsed="$(awk -v a="$t_start" -v b="$t_end" 'BEGIN{printf "%.1f", b-a}')"

  if [ "$got_bytes" != "$size" ]; then
    echo "EXPECT_BYTES=$size"; echo "ACTUAL_BYTES=$got_bytes"
    echo "EXPECT_SHA256=$want_sha"; echo "ACTUAL_SHA256=$got_sha"
    die "$base 拼接后字节数不符：期望 $size 实际 $got_bytes（分片留在 $(gate_display "$parts")，拼接结果 $tmp）" 4
  fi
  if [ "$got_sha" != "$want_sha" ]; then
    echo "EXPECT_SHA256=$want_sha"
    echo "ACTUAL_SHA256=$got_sha"
    die "$base sha256 不一致：期望 $want_sha 实际 $got_sha（分片留在 $(gate_display "$parts")，拼接结果 $tmp）" 4
  fi

  mv -f "$tmp" "$out"
  echo "PULL_OK $base bytes=$got_bytes parts=$np elapsed=${elapsed}s aggregate=$(mbps "$got_bytes" "$elapsed") sha256=$got_sha (同远端)"
  rm -rf "$parts"
  "${SSH_GCP[@]}" "rm -rf '$rparts'" >/dev/null 2>&1 || true
}

# ---------------------------------------------------------------------------
# 阶段 2 收尾：两条产物都已落地 + sha256 校验通过之后，才清远端的一次性目录。
#
#   - /tmp/bg-ship-parts-<short>/      split 分片目录（正常时各文件已各自清过，这里兜底父目录）
#   - ~/release-build-*/               构建 WORK 树，实测约 3.2G
#
# 为什么必须清：2026-12-06 实测，发版成功 20 分钟后 ~/release-build-b6d7ef75 仍占 3.2G，
# `df -Pk /` 的 avail 从 15.57G 掉到 **10.85GiB** —— 已经低于阶段 1 的 12GiB 构建门槛。
# 也就是「每发一次版永久吃掉约 3.2G，第二次发版就撞自己的门」。
# gcp-build.sh 自己不清理（每次 rm -rf 后重建，构建结束不删），release-build-gate.sh
# 阶段 5 有清理但只在它自己的构建分支里跑。
#
# 顺序是不可交换的：**必须在校验通过之后**才删，删早了等于把唯一副本丢掉。
# 清理失败只 WARN，绝不让发版失败；KEEP_WORK=1 时整套跳过（想复用构建树）。
# ---------------------------------------------------------------------------
stage2_cleanup_remote() {
  local before after work_size
  before="$("${SSH_GCP[@]}" "df -Pk / | awk 'NR==2{print \$4}'" 2>/dev/null | tr -d '\r')"
  echo "GCP_DISK_AVAIL_KB_BEFORE=${before:-unknown}"
  echo "DISK_BEFORE_CLEAN=${before:-unknown}"
  work_size="$("${SSH_GCP[@]}" "du -sh /home/ubuntu/release-build-* 2>/dev/null | sort -h | tail -3" | tr -d '\r')"
  echo "WORK_SIZE_BEFORE=${work_size:-<none>}"
  [ -n "$work_size" ] || echo "远端没有 release-build-*（本次无需清理）"

  if [ "${KEEP_WORK:-0}" = "1" ]; then
    echo "KEEP_WORK=1 → 保留 release-build-*（跳过清理；下次构建会 rm -rf 后重建）"
  else
    # /home/ubuntu/release-build-* 属于 ubuntu，先不带 sudo（GCP 上 sudo 未必免密）
    "${SSH_GCP[@]}" "rm -rf /home/ubuntu/release-build-*" 2>/dev/null \
      || "${SSH_GCP[@]}" "sudo -n bash -c 'rm -rf /home/ubuntu/release-build-*'" 2>/dev/null \
      || echo "WARN 清理远端 release-build-* 失败（不影响本次发版，但会吃盘：下次可能撞 12GiB 门）"
    echo "REMOTE_WORK_CLEANED=release-build-*"
  fi

  # 分片目录兜底（stage2_pull 失败时它会被**故意保留**，那种情况下根本走不到这里）
  "${SSH_GCP[@]}" "rm -rf /tmp/bg-ship-parts-$SHORT" 2>/dev/null \
    || echo "WARN 清理远端分片目录失败：/tmp/bg-ship-parts-$SHORT（不影响本次发版）"

  after="$("${SSH_GCP[@]}" "df -Pk / | awk 'NR==2{print \$4}'" 2>/dev/null | tr -d '\r')"
  echo "GCP_DISK_AVAIL_KB_AFTER=${after:-unknown}"
  echo "DISK_AFTER_CLEAN=${after:-unknown}"
  if [[ "$before" =~ ^[0-9]+$ ]] && [[ "$after" =~ ^[0-9]+$ ]]; then
    awk -v b="$before" -v a="$after" \
      'BEGIN{ printf "GCP_DISK avail %.2f GiB -> %.2f GiB（%+.2f GiB）\n", b/1048576, a/1048576, (a-b)/1048576 }'
  fi
}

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

# 0.1 运维机工具（sha256sum 是阶段 2 分片拼接后强校验用的，缺了它等于无校验）
for t in git ssh scp tar awk sha256sum; do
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
echo "GATE=$(gate_display "$GATE")"
echo "GATE_PATH=$GATE"
echo "PARTS=$PARTS PARALLEL=$PARALLEL"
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

step "2. 拉产物回运维机（分片并行，PARTS=$PARTS PARALLEL=$PARALLEL）"
# 期望 sha 一次性取回（一次 ssh），随后两个产物各自 split/并行 scp/拼接/校验。
SHAS_RAW="$("${SSH_GCP[@]}" "cd '$GCP_SHIP_DIR' && sha256sum 'next-$SHORT.tgz' 'src-$SHORT-slim.tgz'" 2>&1 | tr -d '\r')" \
  || die "读不到远端产物的 sha256（$GCP_HOST:$GCP_SHIP_DIR）：$SHAS_RAW" 4
# sha256sum 的输出第二列在 --binary 模式下会带一个 `*` 前缀（GNU/Linux 默认文本模式没有），
# 两边都剥掉再比，免得「期望值解析不出来」被误当成网络问题。
want_sha_of() {
  printf '%s\n' "$SHAS_RAW" | awk -v f="$1" '{ g=$2; sub(/^\*/,"",g); if (g == f) { print $1; exit } }'
}
stage2_pull "next-$SHORT.tgz"      "$(want_sha_of "next-$SHORT.tgz")"
stage2_pull "src-$SHORT-slim.tgz"  "$(want_sha_of "src-$SHORT-slim.tgz")"
ls -lh "$GATE"/next-"$SHORT".tgz "$GATE"/src-"$SHORT"-slim.tgz

# 两条都校验通过之后才清远端（顺序不可交换：删早了就没有第二份副本了）
stage2_cleanup_remote

step "3. 删除集（必须在有完整历史的仓库算）"
REPO="$LOCAL_REPO" SHIP="$GATE" bash "$DEPLOY_SCRIPTS/gen-prune.sh" "$SHORT" "$FULL" "$PREV" \
  | tee "$GATE/prune-$SHORT.log" | tail -6
DELETED="$(grep -c . "$GATE/deleted-$SHORT.txt" 2>/dev/null || true)"
DELETED="${DELETED:-0}"
echo "DELETED=$DELETED"

if [ "$BUILD_ONLY" = "1" ]; then
  step "完成（--build-only）"
  echo "产物：$(gate_display "$GATE")（$GATE）"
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
证据：$(gate_display "$GATE")
   apply-tip.txt / build-$SHORT.log / deleted-$SHORT.txt / prune-deleted-$SHORT.sh
   prod-apply-$SHORT-additive.log / prod-smoke-$SHORT.log
EOF
echo "RELEASE_DONE"
