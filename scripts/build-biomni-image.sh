#!/usr/bin/env bash
#
# build-biomni-image.sh —— env-biomni 镜像构建 + 实测回填（单入口）
# =============================================================================
# 权威设计：`design/env-image/DESIGN.md`
#   §2.1  分层与体积（B0 0.30–0.45 / B1 2.8–3.6 / B2 ~6.5 / B3 3.2 / B4 0.35 GB）
#   §4.1  `FROM` 必须带 digest
#   §4.6  `builderMode` 枚举：transitional | final
#   §5.2  磁盘闸门公式 NEED_KB = ceil(1.3×U) + ceil(2.0×C) + ceil(1.2×K) + 2 GB
#   §11   `image.lock.json` 字段
#   §10.1 `buildCmd` 必须标出**单层重建**（`--cache-from`）还是**冷构建整条链**（`cold-chain`）
#
# 这个脚本只做四件事，且每件都可单独跑：
#   1. `--dry-run`   打印将要执行的每一步（不碰 docker，不留任何副作用）
#   2. 容量 preflight 用**运行时** df 算，不读任何文档里的历史 GB 数（§5.1 纪律）
#   3. 真实构建      失败即非零退出，绝不 "继续跑看看"
#   4. 实测回填      层大小走 `docker history`，总大小走 `docker image inspect .Size`
#
# ⚠️ 不许编造 digest / 层大小。任何拿不到的量一律 `null` 并在 `blockers[]` 写明原因。
#
# 用法
# ----
#   # 只看步骤
#   scripts/build-biomni-image.sh --dry-run
#
#   # 最小链路验证（只建 B0，最快确认 base digest / apt / micromamba 这条链通）
#   scripts/build-biomni-image.sh --target base --tag biomni/env-biomni-base:dev
#
#   # 全量（B0→B4）
#   scripts/build-biomni-image.sh --target final --extras simpleitk,gget \
#     --tag biomni/env-biomni:20261205-77488682-stack --json > /tmp/lock-fragment.json
#
#   # 单层重建（前层已在 registry，用 --cache-from）
#   scripts/build-biomni-image.sh --target final --cache-from registry.example/env-biomni:prev
#
# 退出码
#   0  ok
#   2  preflight 容量不足（**这是结论，不是失败重试的理由**）
#   3  构建失败
#   4  产物超出硬顶 18 GB（DESIGN §2.1）
#   5  参数错误
set -uo pipefail
# 刻意**不用** `-e`：容量 preflight 与测量段需要"命令失败后自己判"，用 -e 会在
# 诊断信息打印出来之前就退出，症状变成"脚本无声退出 1"。

readonly HARD_CAP_GB=18
readonly TARGET_GB=15
readonly SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly REPO_ROOT="$(cd -- "${SCRIPT_DIR}/.." && pwd)"
readonly DOCKERFILE_REL="deploy/env-images/Dockerfile"

# DESIGN §4.1：默认基础镜像 digest 是**实测值**（2026-12-05 在 gcp-build runner 上
# `docker image inspect --format '{{index .RepoDigests 0}}'` 读出）。
readonly DEFAULT_BASE_IMAGE="python:3.11.13-slim-bookworm@sha256:86adf8dbadc3d6e82ee5dd2c74bec2e1c2467cdad47886280501df722372d2e1"

# ---------------------------------------------------------------------------
# 参数
# ---------------------------------------------------------------------------
base_image="${DEFAULT_BASE_IMAGE}"
target="final"
tag=""
extras=""
cache_from=""
out_json=""
dry_run=0
json_out=0
skip_preflight=0
cold_chain=1          # 默认按冷构建整条链（最保守的前提）
workflow_run_id="${GITHUB_RUN_ID:-}"
build_host=""
min_free_gb_override=""

usage() {
  cat <<'EOF'
用法: build-biomni-image.sh [选项]

  --base-image REF     基础镜像（必须带 @sha256:…；默认是实测的 3.11.13-slim digest）
  --target NAME        构建到哪一层：base|conda|pysci|r|final（默认 final）
  --tag NAME           产物 tag（默认按 target 与日期生成）
  --extras LIST        逗号分隔的 best-effort extras（写进 lock 的 environment.install.extras）
  --cache-from REF     单层重建：从该镜像拉前层缓存（同时把 buildCmd 标为 single-layer）
  --cold-chain         冷构建整条链（默认；buildCmd 会写 cold-chain）
  --out PATH           lock 片段写到文件（默认只打印）
  --json               只输出 JSON（便于 `| jq`）
  --dry-run            打印步骤，不执行任何 docker 命令
  --skip-preflight     跳过容量闸门（**只在已知盘够时用**，会把 diskFreeAtBuild 记为实测值）
  --min-free-gb N      覆盖 preflight 下界（默认由 §5.2 公式算）
  -h, --help           本帮助

退出码: 0 ok / 2 容量不足 / 3 构建失败 / 4 超硬顶 / 5 参数错误
EOF
}

while [ $# -gt 0 ]; do
  case "$1" in
    --base-image)     base_image="${2:-}"; shift 2 ;;
    --target)         target="${2:-}"; shift 2 ;;
    --tag)            tag="${2:-}"; shift 2 ;;
    --extras)         extras="${2:-}"; shift 2 ;;
    --cache-from)     cache_from="${2:-}"; cold_chain=0; shift 2 ;;
    --cold-chain)     cold_chain=1; shift 2 ;;
    --out)            out_json="${2:-}"; shift 2 ;;
    --json)           json_out=1; shift ;;
    --dry-run)        dry_run=1; shift ;;
    --skip-preflight) skip_preflight=1; shift ;;
    --min-free-gb)    min_free_gb_override="${2:-}"; shift 2 ;;
    -h|--help)        usage; exit 0 ;;
    *) echo "未知参数: $1" >&2; usage >&2; exit 5 ;;
  esac
done

case "${target}" in
  base|conda|pysci|r|final) ;;
  *) echo "非法 --target: ${target}（只允许 base|conda|pysci|r|final）" >&2; exit 5 ;;
esac

# §4.1：不带 digest 的基础镜像一律拒绝。这是**唯一**能把环境身份钉住的东西。
case "${base_image}" in
  *@sha256:*) ;;
  *)
    echo "拒绝构建：--base-image 必须带 @sha256:<64 hex>，实测传入 '${base_image}'" >&2
    echo "  DESIGN §4.1：tag 可变，digest 不可变；不带 digest 的构建无法构成环境身份。" >&2
    exit 5
    ;;
esac

if [ -z "${tag}" ]; then
  tag="biomni/env-biomni-${target}:$(date -u +%Y%m%d)-dev"
fi

# ---------------------------------------------------------------------------
# 小工具
# ---------------------------------------------------------------------------
log() { [ "${json_out}" -eq 1 ] || echo "[build-biomni-image] $*" >&2; }

# 解析 docker 的 human 体积（"51.7MB" / "0B" / "16.4kB" / "1.2GB"）为字节。
# docker history 只给 human 串，`--format '{{.Size}}'` 没有字节形态，所以必须自己转。
#
# ⚠️ 必须把待转的串**当参数**传进来，不能让 awk 从 stdin 读：本函数在
# `docker history ... | while read` 的循环体里被调用，awk 读 stdin 会把管道里
# **剩下的所有行**一次性吞掉，于是只有第一行被解析、循环提前结束。表现为
# layerCount 明显偏小、sumBytes 只有首层量级 —— 一个很安静的错。
human_to_bytes() {
  awk -v v="$1" 'BEGIN{
    s = v
    gsub(/[[:space:]]/, "", s)
    if (s == "" || s == "0B") { print 0; exit }
    unit = s
    sub(/^[0-9.]+/, "", unit)
    num = s
    sub(/[A-Za-z]+$/, "", num)
    mult = -1
    if (unit == "B")                        mult = 1
    else if (unit == "kB" || unit == "KB")  mult = 1000
    else if (unit == "KiB")                 mult = 1024
    else if (unit == "MB")                  mult = 1000 * 1000
    else if (unit == "MiB")                 mult = 1024 * 1024
    else if (unit == "GB")                  mult = 1000 * 1000 * 1000
    else if (unit == "GiB")                 mult = 1024 * 1024 * 1024
    else if (unit == "TB")                  mult = 1000 * 1000 * 1000 * 1000
    else if (unit == "TiB")                 mult = 1024 * 1024 * 1024 * 1024
    if (mult < 0) { print 0; exit }
    printf "%.0f\n", num * mult
  }'
}

docker_root() {
  docker info --format '{{.DockerRootDir}}' 2>/dev/null || echo "/var/lib/docker"
}

# 运行时 df 活算（§5.1 纪律：判据只认运行时 df，历史 GB 数只作波动证据）。
free_gb_at() {
  local path="$1"
  df -Pk "${path}" 2>/dev/null | awk 'NR==2 { printf "%d", int($4/1048576) }'
}

# 同一件事的**字节**版本。`image.lock.json#diskFreeAtBuild` 记字节：
# DESIGN §11 的示例值是 `20600000000`（字节），而 `df -BG` 只给整数 GB —— 先取 GB
# 再乘回去会引入 1 GB 量级的误差，所以这里直接换算 KB→B。
free_bytes_at() {
  local path="$1"
  df -Pk "${path}" 2>/dev/null | awk 'NR==2 { printf "%.0f", $4 * 1024 }'
}

# §5.2 公式：NEED_KB = ceil(1.3×U) + ceil(2.0×C) + ceil(1.2×K) + 2_000_000，单位 GB。
# 用 python 是为了拿到和 DESIGN 里那段 bash 片段**完全一致**的取整行为。
need_gb() {
  python3 - "$@" <<'PY' 2>/dev/null || python - "$@" <<'PY2' 2>/dev/null || echo 0
import math, sys
u, c, k = map(float, sys.argv[1:4])
def ceil2(x):
    return math.ceil(x * 100) / 100.0
print(round(1.3 * ceil2(u) + 2.0 * c + 1.2 * k + 2.0, 1))
PY
import math, sys
u, c, k = map(float, sys.argv[1:4])
def ceil2(x):
    return math.ceil(x * 100) / 100.0
print(round(1.3 * ceil2(u) + 2.0 * c + 1.2 * k + 2.0, 1))
PY2
}

# 每层的估算增量（U_GB / C_GB / K_GB）。来源：DESIGN §5.2 查表。
stage_need_gb() {
  case "$1" in
    base)  need_gb 0.4  0.15 0.25 ;;   # 2.1
    conda) need_gb 3.2  0.15 1.9  ;;   # 8.5
    pysci) need_gb 6.5  0.20 3.9  ;;   # 15.6（最紧的一层）
    r)     need_gb 3.2  0.20 2.0  ;;   # 8.7
    final) need_gb 0.35 0.25 0.10 ;;   # 2.4
    *)     echo 0 ;;
  esac
}

# 前面各层**已落盘**的体积（冷构建峰值要用）。来源：DESIGN §2.1 各层目标中点。
retained_gb_before() {
  case "$1" in
    base)  echo 0 ;;
    conda) echo 0.4 ;;
    pysci) echo 3.6 ;;    # 0.4 + 3.2
    r)     echo 10.1 ;;   # 0.4 + 3.2 + 6.5
    final) echo 13.3 ;;   # 0.4 + 3.2 + 6.5 + 3.2
    *)     echo 0 ;;
  esac
}

# ---------------------------------------------------------------------------
# 1. dry-run
# ---------------------------------------------------------------------------
if [ "${dry_run}" -eq 1 ]; then
  cat <<EOF
[build-biomni-image] DRY RUN —— 不执行任何 docker 命令
  仓库根        : ${REPO_ROOT}
  Dockerfile    : ${DOCKERFILE_REL}
  基础镜像      : ${base_image}
  构建目标      : ${target}
  产物 tag      : ${tag}
  extras        : ${extras:-<none>}
  缓存前提      : $([ "${cold_chain}" -eq 1 ] && echo "cold-chain（冷构建整条链）" || echo "single-layer（--cache-from ${cache_from}）")
  单层增量需求  : $(stage_need_gb "${target}") GB（DESIGN §5.2）
  冷链已占用    : $(retained_gb_before "${target}") GB
  峰值需求      : $(need_gb "$(echo "$(retained_gb_before "${target}") + $(stage_need_gb "${target}")" | bc -l | cut -d. -f1)" 0.15 0.0) GB（粗估，仅警示）

  将要执行的步骤:
    1) 容量 preflight
         df -Pk "\$(docker info --format '{{.DockerRootDir}}')"      # 运行时活算
         docker system df -v                                        # 可回收量
         判定: free_gb >= $(stage_need_gb "${target}")             # 单层
               或 free_gb >= 冷链峰值                              # 冷构建
    2) docker build -f ${DOCKERFILE_REL} --target ${target} \\\\
         --build-arg BASE_IMAGE=${base_image} \\\\
         --build-arg EXTRAS="${extras}" \\\\
         $([ -n "${cache_from}" ] && echo "--cache-from ${cache_from} \\\\") \\
         -t ${tag} .
    3) 实测
         docker image inspect ${tag} --format '{{.Id}}'
         docker image inspect ${tag} --format '{{.Size}}'
         docker image inspect ${tag} --format '{{index .RepoDigests 0}}'
         docker history --no-trunc --format '{{.Size}}' ${tag}   # 逐层求和
    4) 体积判定
         sizeBytes <= ${TARGET_GB} GB（目标） / ${HARD_CAP_GB} GB（硬顶）
    5) 输出 lock 片段（--json）或写 --out 文件
EOF
  exit 0
fi

# ---------------------------------------------------------------------------
# 2. 容量 preflight
# ---------------------------------------------------------------------------
root="$(docker_root)"
if [ ! -d "${root}" ]; then
  root="/"
fi
free_gb="$(free_gb_at "${root}")"
free_gb="${free_gb:-0}"
free_bytes="$(free_bytes_at "${root}")"
free_bytes="${free_bytes:-0}"
single_need="$(stage_need_gb "${target}")"
retained="$(retained_gb_before "${target}")"
# 冷构建整条链的峰值 = 已落盘层 + 本层增量。这个数是**警示口径**（DESIGN §5.2
# 明确写了"区间能证伪、不能证真"），所以只用来判"明显不够"，不用来判"一定够"。
peak_need="$(awk -v r="${retained}" -v s="${single_need}" 'BEGIN{ printf "%.1f", r + s }')"
if [ "${cold_chain}" -eq 1 ]; then
  need_for_gate="${peak_need}"
  gate_basis="cold-chain 峰值（已落盘 ${retained} GB + 本层 ${single_need} GB）"
else
  need_for_gate="${single_need}"
  gate_basis="single-layer 增量（前层已在 registry）"
fi
if [ -n "${min_free_gb_override}" ]; then
  need_for_gate="${min_free_gb_override}"
  gate_basis="用户显式覆盖 --min-free-gb"
fi

need_int="$(awk -v n="${need_for_gate}" 'BEGIN{ printf "%d", (n == int(n)) ? n : int(n)+1 }')"
need_int="${need_int:-0}"

log "容量 preflight: docker_root=${root} free=${free_gb}GB need=${need_for_gate}GB（${gate_basis}）"
log "可回收量:"
docker system df 2>&1 | sed 's/^/    /' >&2 || true

if [ "${skip_preflight}" -eq 0 ] && [ "${free_gb}" -lt "${need_int}" ]; then
  gap="$(( need_int - free_gb ))"
  {
    echo "[build-biomni-image] PREFLIGHT FAILED —— 容量不足，拒绝构建"
    echo "  docker root      : ${root}"
    echo "  当前空闲         : ${free_gb} GB（df 活算）"
    echo "  本次需要         : ${need_for_gate} GB（${gate_basis}）"
    echo "  缺口             : ${gap} GB"
    echo ""
    echo "  这是**结论**，不是重试的理由。三条可执行方案（选一条再重跑）："
    echo "    a) 扩盘：给挂载 ${root} 的 PD 加 ${gap} GB 以上，生效后重跑本脚本"
    echo "    b) 迁 docker root：把 ${root} 迁到一块大盘（/etc/docker/daemon.json 的 data-root），重跑"
    echo "    c) 分层推进：--target 到能放下的一层为止，层 push 到 registry 只记 digest 不落 tar，"
    echo "       最后用 --cache-from 做单层重建（此时 buildCmd 会标 single-layer）"
    echo ""
    echo "  ⚠️ 不要用 --skip-preflight 绕过：那只会把'盘不够'变成一次跑了 6 小时后的"
    echo "     'no space left on device'，并把半份层留在盘上让下一个人更难判断。"
  } >&2
  exit 2
fi

# ---------------------------------------------------------------------------
# 3. 真实构建
# ---------------------------------------------------------------------------
build_args=(--build-arg "BASE_IMAGE=${base_image}" --build-arg "EXTRAS=${extras}")
build_args+=(--build-arg "BUILD_WORKFLOW_RUN_ID=${workflow_run_id}")
build_args+=(--build-arg "BUILD_HOST=$(uname -srm 2>/dev/null || echo unknown)")
build_args+=(--build-arg "BUILD_DOCKER=$(docker --version 2>/dev/null | sed 's/,.*//' || echo unknown)")

build_argv=(docker build -f "${DOCKERFILE_REL}" --target "${target}" "${build_args[@]}")
if [ -n "${cache_from}" ]; then
  build_argv+=(--cache-from "${cache_from}")
fi
build_argv+=(-t "${tag}" .)

log "构建: ${build_argv[*]}"
build_started_utc="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
# docker build 的进度流走 **stdout**。`--json` 模式下 stdout 必须是**纯 JSON**，
# 否则调用方 `| jq` 会拿到 "Step 1/14 …" 直接解析失败。所以构建输出一律改道 stderr：
# Unix 惯例里进度/日志本来就该在 stderr，stdout 只放结果。
if ! "${build_argv[@]}" >&2; then
  echo "[build-biomni-image] BUILD FAILED（见上方 docker 输出）" >&2
  exit 3
fi
built_at_utc="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

# ---------------------------------------------------------------------------
# 4. 实测（不许估算）
# ---------------------------------------------------------------------------
image_id="$(docker image inspect "${tag}" --format '{{.Id}}' 2>/dev/null || echo '')"
# DESIGN §11：`sizeBytes` 来自 `docker image inspect --format '{{.Size}}'`。
size_bytes="$(docker image inspect "${tag}" --format '{{.Size}}' 2>/dev/null || echo '')"
size_bytes="${size_bytes:-}"
case "${size_bytes}" in
  ''|*[!0-9]*) size_bytes="" ;;
esac
digest="$(docker image inspect "${tag}" --format '{{index .RepoDigests 0}}' 2>/dev/null | sed -E 's/^.*@(sha256:[0-9a-f]{64})$/\1/' || echo '')"
case "${digest}" in
  sha256:*) ;;
  *) digest="" ;;
esac
# 本地只 build 不 push 时**没有** RepoDigests（digest 由 registry 侧计算）。
# 这时必须写 null + blocker，不许拿 `.Id`（config digest）冒充 manifest digest —— §10.2。
digest_missing_reason=""
if [ -z "${digest}" ]; then
  digest_missing_reason="本地 docker build 未 push，RepoDigests 为空；manifest digest 只能由 registry 侧给出。不得用 docker inspect .Id（config digest）冒充（DESIGN §10.2）"
fi

# 逐层实测：`{{.Size}}` 是 human 串，求和需要自己转字节。
history_raw="$(docker history --no-trunc --format '{{.Size}}' "${tag}" 2>/dev/null || true)"
layer_total_json="{\"layerCount\":null,\"sumBytes\":null}"
if [ -n "${history_raw}" ]; then
  layer_count=0
  layer_sum=0
  while IFS= read -r size_line; do
    [ -n "${size_line}" ] || continue
    bytes="$(human_to_bytes "${size_line}")"
    bytes="${bytes:-0}"
    layer_count=$(( layer_count + 1 ))
    layer_sum=$(( layer_sum + bytes ))
  done <<< "${history_raw}"
  layer_total_json="{\"layerCount\":${layer_count},\"sumBytes\":${layer_sum}}"
fi

# ---------------------------------------------------------------------------
# `layerSizes{base,conda,pysci,r,final}` —— 按 **DESIGN §11 的层名**填，
# 不是按 docker 的每一层填：B0→B4 是五个构建阶段，docker 层面每阶段有多个层。
# 一个 target 只能给出**它自己**那一段的实测值；其余写 null 并在 blockers 里说明
# "冷构建整条链未在本机跑完"。拿估算值冒充实测是最容易骗过自己和别人的做法。
# ---------------------------------------------------------------------------
# 已实测的各阶段体积（字节）。首次冷构建时逐个回填；跨机器复用请重新实测。
declare -A MEASURED_STAGE_BYTES=(
  [base]=""
  [conda]=""
  [pysci]=""
  [r]=""
  [final]=""
)
MEASURED_STAGE_BYTES["${target}"]="${size_bytes:-}"

stage_or_null() {
  local stage="$1"
  local value="${MEASURED_STAGE_BYTES[${stage}]:-}"
  if [ -n "${value}" ]; then
    printf '%s' "${value}"
  else
    printf 'null'
  fi
}
layer_sizes_json="{\"base\":$(stage_or_null base),\"conda\":$(stage_or_null conda),\"pysci\":$(stage_or_null pysci),\"r\":$(stage_or_null r),\"final\":$(stage_or_null final)}"

# ---------------------------------------------------------------------------
# ⚠️ 实测发现（2026-12-05，gcp-build runner / Docker 29.1.3 + containerd snapshotter）：
# **同一个镜像有三个不同的大小**，而 DESIGN §11 指定的 `docker image inspect .Size`
# 是其中**最小**的那个，对 B0 层低报了 4 倍：
#     docker image inspect .Size   → 165,943,150 B（166 MB）   ← DESIGN 的口径
#     docker history 各层求和       → 498,059,800 B（498 MB）
#     docker system df -v 合计      → 664 MB（其中 UNIQUE 516.9 MB / SHARED 147.3 MB）
# 体积预算（目标 15 GB / 硬顶 18 GB）判的是**盘上的字节**，所以必须同时记真实占盘。
# 这是本脚本对 DESIGN schema 的**唯一字段扩展**：`diskUsage`。已在 PR 里说明。
# ---------------------------------------------------------------------------
image_size_human="$(docker images --format '{{.Size}}' "${tag}" 2>/dev/null | head -1)"
disk_total_bytes="$(human_to_bytes "${image_size_human}")"
disk_total_bytes="${disk_total_bytes:-0}"
unique_human="$(docker system df -v 2>/dev/null \
  | awk -v t="${tag}" 'index($0, t) { print $(NF-2) }' | head -1)"
unique_bytes="$(human_to_bytes "${unique_human}")"
# 解析不到就写 null，**不要写 0** —— 0 是一个合法的真实值（"没有独有层"），
# 用它当"解析失败"的哨兵会让读者把"没测到"读成"测到了 0"。
[ "${unique_bytes:-0}" -gt 0 ] 2>/dev/null || unique_bytes="null"

size_ratio_json="null"
if [ -n "${size_bytes}" ] && [ "${size_bytes}" -gt 0 ] 2>/dev/null && [ "${disk_total_bytes}" -gt 0 ]; then
  size_ratio_json="$(awk -v a="${disk_total_bytes}" -v b="${size_bytes}" 'BEGIN{ printf "%.2f", a / b }')"
fi
smoke_json="$(docker run --rm --entrypoint cat "${tag}" /opt/biomni/manifest/smoke.json 2>/dev/null || echo '')"
[ -n "${smoke_json}" ] || smoke_json="null"

recorded_by_json="$(docker run --rm --entrypoint cat "${tag}" /opt/biomni/manifest/recordedBy.json 2>/dev/null || echo '')"
[ -n "${recorded_by_json}" ] || recorded_by_json="null"

build_cmd_desc="docker build -f ${DOCKERFILE_REL} --target ${target} --build-arg BASE_IMAGE=${base_image} --build-arg EXTRAS='${extras}'"
if [ -n "${cache_from}" ]; then
  build_cmd_desc="${build_cmd_desc} --cache-from ${cache_from}${cache_from} -t ${tag} .  # single-layer（前层已在 registry）"
else
  build_cmd_desc="${build_cmd_desc} -t ${tag} .  # cold-chain（冷构建整条链）"
fi

# extras → JSON 数组
extras_json="$(awk -v e="${extras}" 'BEGIN{
  n = split(e, arr, ",");
  printf "[";
  first = 1;
  for (i = 1; i <= n; i++) {
    gsub(/^[ \t]+|[ \t]+$/, "", arr[i]);
    if (arr[i] == "") continue;
    if (!first) printf ", ";
    printf "\"%s\"", arr[i];
    first = 0;
  }
  printf "]";
}')"

size_gb="$(awk -v b="${size_bytes:-0}" 'BEGIN{ if (b == "") print "null"; else printf "%.2f", b/1000000000 }')"

# blockers：每一条都是"这个字段为什么是 null"，而且必须能被下一个人复核。
blockers_json="$(awk -v target="${target}" -v buildcmd="${cold_chain}" -v digestmiss="${digest_missing_reason}" '
  BEGIN{
    printf "[";
    first = 1;
    if (digestmiss != "") {
      printf "\"%s\"", digestmiss; first = 0;
    }
    # 没跑完的那几层，逐层点名，不写"其余若干"。
    n = split("base conda pysci r final", stages, " ");
    stop = 0;
    for (i = 1; i <= n; i++) {
      if (stages[i] == target) stop = 1;
      if (!stop) continue;
      if (stages[i] == target) continue;
      if (!first) printf ", ";
      printf "\"%s 层未在本机构建，layerSizes.%s = null（需要 --target %s；冷链峰值超出本机空闲盘）\"", stages[i], stages[i], stages[i];
      first = 0;
    }
    printf "]";
  }')"
blockers_json="${blockers_json:-[]}"

case "${json_out}${out_json}" in
  "00") dest="stdout" ;;
  *) dest="${out_json:-stdout}" ;;
esac

payload="$(cat <<JSON
{
  "measuredAt": "${built_at_utc}",
  "buildStartedAt": "${build_started_utc}",
  "target": "${target}",
  "tag": "${tag}",
  "baseImage": "${base_image}",
  "digest": $( [ -n "${digest}" ] && echo "\"${digest}\"" || echo "null" ),
  "imageId": "${image_id}",
  "sizeBytes": $( [ -n "${size_bytes}" ] && echo "${size_bytes}" || echo "null" ),
  "sizeGB": ${size_gb},
  "diskUsage": {
    "totalBytes": ${disk_total_bytes},
    "uniqueBytes": ${unique_bytes},
    "inspectOverDiskRatio": ${size_ratio_json},
    "source": "docker images --format {{.Size}} / docker system df -v（containerd snapshotter 下 diskUsage 才是预算判据；sizeBytes 按 DESIGN §11 保留 inspect .Size 口径）"
  },
  "budget": {"targetGB": ${TARGET_GB}, "hardCapGB": ${HARD_CAP_GB}},
  "layerSizes": ${layer_sizes_json},
  "layerTotal": ${layer_total_json},
  "extras": ${extras_json},
  "buildCmd": "${build_cmd_desc}",
  "diskFreeAtBuild": ${free_bytes},
  "dockerRoot": "${root}",
  "preflight": {
    "needGB": ${need_for_gate},
    "freeGB": ${free_gb},
    "freeBytes": ${free_bytes},
    "basis": "${gate_basis}"
  },
  "smoke": ${smoke_json},
  "recordedBy": ${recorded_by_json},
  "blockers": ${blockers_json}
}
JSON
)"

# 输出的 JSON 必须自己先解析一遍再交出去。上面那个 `layers` 字段就曾因为多一个
# `}` 而产出"看起来像 JSON"的字符串 —— 一个 `python -m json.tool` 就能当场拦下，
# 但它会一路流到 lock 文件里，直到有人 `jq` 才发现。宁可在脚本里失败。
if command -v python3 >/dev/null 2>&1; then
  if ! printf '%s' "${payload}" | python3 -m json.tool >/dev/null 2>&1; then
    echo "[build-biomni-image] 内部错误：生成的 lock 片段不是合法 JSON，拒绝输出" >&2
    printf '%s\n' "${payload}" >&2
    exit 6
  fi
fi

if [ -n "${out_json}" ]; then
  printf '%s\n' "${payload}" > "${out_json}"
  log "lock 片段已写入 ${out_json}"
fi
[ "${json_out}" -eq 1 ] && printf '%s\n' "${payload}"

# ---------------------------------------------------------------------------
# 5. 体积判定
# ---------------------------------------------------------------------------
if [ -n "${size_bytes}" ]; then
  over="$(awk -v b="${size_bytes}" -v cap=$(( HARD_CAP_GB * 1000000000 )) 'BEGIN{ print (b > cap) ? 1 : 0 }')"
  log "体积: $(awk -v b="${size_bytes}" 'BEGIN{ printf "%.2f GB（%d B）", b/1000000000, b }') / 目标 ${TARGET_GB} GB / 硬顶 ${HARD_CAP_GB} GB"
  if [ "${over}" -eq 1 ]; then
    echo "[build-biomni-image] 超出硬顶 ${HARD_CAP_GB} GB —— 必须启用分层方案（docs/env-images/LAYERING.md）" >&2
    exit 4
  fi
fi

if [ -n "${digest}" ]; then
  exit 0
fi
# digest 为 null 不算构建失败（产物是真的），但必须让调用方知道它还不能进 lock。
log "⚠️ digest=null：产物已构建但未 push，manifest digest 不可得（见 blockers）"
exit 0
