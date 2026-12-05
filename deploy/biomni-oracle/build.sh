#!/usr/bin/env bash
# biomni-oracle 的构建 + 实测脚本。**这是 `oracle.lock.json` 的唯一合法产出路径**：
# 不跑本脚本就没有实测值，也就没有 lock。
#
# 为什么把脚本入库：上一轮的环境身份之所以永久不可复现，就是因为镜像来自
# "某次手工 docker build + 一个 tag"，命令没留下来、digest 没记下来。脚本入库 +
# 每个值都从 `docker` 现场读出来，才有下一次。
#
# 用法（构建上下文 = 本目录；脚本会自己 cd 过去）：
#   bash deploy/biomni-oracle/build.sh                        # 默认 EXTRAS，--target final
#   TARGET=baseline bash deploy/biomni-oracle/build.sh        # v2 的 87 包基线（重录用这一个）
#   TARGET=core EXTRAS='' bash deploy/biomni-oracle/build.sh   # 最小可用层
#   TAG=biomni-oracle:dev bash deploy/biomni-oracle/build.sh
#
# 两个正式 target 的用途（为什么不是"一个镜像搞定"）见 Dockerfile 文件头「两个 target」
# 与 README 同名一节：baseline = 复刻 v2 的 87 包（重录那 23 条 fail-closed 期望值必须先
# 用这个），final（别名 full）= 117 包、覆盖 22 个域模块。tag 里因此**必须带 target**
# 名字，否则第二次构建会把第一次的 tag 顶掉 —— 那正是"tag 当身份"的老毛病。
#
# 产物：
#   * 本机镜像（tag 只是把手，**不是**身份 → 身份是证据里的 manifestDigest / imageId）
#   * `<本目录>/build-evidence-<target>.json` —— 实测证据（lock 的机器可读来源）
#
# 退出码：0 成功；3 容量 preflight 失败（**报缺口，不硬跑**）；4 镜像里没有 pip freeze；
# 其它 = docker 构建失败。
set -euo pipefail

CONTEXT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${CONTEXT_DIR}/../.." && pwd)"

# 基础镜像：digest 必须在这里写死（与 Dockerfile 的默认值同源）。
BASE_IMAGE="${BASE_IMAGE:-python:3.12.16-slim-bookworm@sha256:44cf1793efa7c7a476bb0f2cff81443f4a072c90c1cb127e2924933daa3e8c64}"
BASE_DIGEST="${BASE_IMAGE##*@}"

TARGET="${TARGET:-final}"
EXTRAS="${EXTRAS-simpleitk gget googlesearch-python}"
# target 名进 tag：两个 target 各有各的 digest，共用一个 tag 就是"tag 当身份"。
TAG="${TAG:-biomni-oracle:${TARGET}-$(date -u +%Y%m%d)-${BASE_DIGEST:7:8}}"
MIN_FREE_GB="${MIN_FREE_GB:-3}"
DOCKER_ROOT="${DOCKER_ROOT:-/var/lib/docker}"
WORKFLOW_RUN_ID="${GITHUB_RUN_ID:-}"
SCRATCH_REGISTRY="${SCRATCH_REGISTRY:-127.0.0.1:5000}"

log() { printf '[build-biomni-oracle] %s\n' "$*" >&2; }

case "${TARGET}" in
  base|core|final|full|baseline) ;;
  *) log "ERROR: 未知 TARGET='${TARGET}'（允许：base / core / final / full / baseline）"; exit 2 ;;
esac
if [ "${TARGET}" = "full" ] && [ -z "${TAG_EXPLICIT:-}" ]; then
  # `full` 是 `final` 的别名（Dockerfile 里 `FROM final AS full`），digest 相同；
  # 不要为它产第二份 evidence/lock 条目，否则同一个 digest 会出现两行。
  log "NOTE: TARGET=full 与 final 是同一镜像（别名），evidence 仍按 final 记录"
fi

# ---------------------------------------------------------------------------
# 1. 容量 preflight —— 不够就报缺口，别把"缺盘"伪装成"构建失败"
# ---------------------------------------------------------------------------
free_gb=""
if [ -d "${DOCKER_ROOT}" ]; then
  free_gb=$(df -BG --output=avail "${DOCKER_ROOT}" 2>/dev/null | tail -1 | tr -dc '0-9' || true)
fi
if [ -z "${free_gb}" ]; then
  # 非 Linux（例如开发者 Windows + Docker Desktop）读不到 /var/lib/docker：
  # **显式降级并打印**，不当成"够用"。
  free_gb=""
  log "WARNING: 无法读 ${DOCKER_ROOT}（非 Linux 宿主？），容量闸门**未执行**，请自行确认空闲 ≥ ${MIN_FREE_GB}G"
else
  log "docker root free: ${free_gb}G (require >= ${MIN_FREE_GB}G)"
  if [ "${free_gb}" -lt "${MIN_FREE_GB}" ]; then
    log "ERROR: 空闲磁盘不足：需要 ${MIN_FREE_GB}G，实测 ${free_gb}G。先清理**自己创建的 tag 前缀**再重跑。"
    log "清理纪律见 data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md §6（禁止 docker system prune -a / 禁止 gcp-build/* 通配）。"
    exit 3
  fi
fi

build_host=$(hostname)
docker_version=$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)
log "builder: host=${build_host} docker=${docker_version} target=${TARGET} extras='${EXTRAS}'"

# ---------------------------------------------------------------------------
# 2. 构建
# ---------------------------------------------------------------------------
build_started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
# 自托管宿主只有 8 核且被 3 倍超卖（load ~24），所以构建必须降优先级，
# 否则会把同一宿主上的 runner 全部拖红。
nice -n 19 docker build \
  -f "${CONTEXT_DIR}/Dockerfile" \
  --target "${TARGET}" \
  --build-arg BASE_IMAGE="${BASE_IMAGE}" \
  --build-arg EXTRAS="${EXTRAS}" \
  --build-arg BUILD_HOST="${build_host}" \
  --build-arg BUILD_DOCKER="${docker_version}" \
  --build-arg BUILD_WORKFLOW_RUN_ID="${WORKFLOW_RUN_ID}" \
  -t "${TAG}" \
  "${CONTEXT_DIR}"
build_finished=$(date -u +%Y-%m-%dT%H:%M:%SZ)
log "build finished: ${build_started} -> ${build_finished}"

# ---------------------------------------------------------------------------
# 3. 可解析 digest：push 到宿主上的 scratch registry
# ---------------------------------------------------------------------------
# 本地构建的镜像**没有 RepoDigests**，所以 `docker images --digests` 只会显示 <none>。
# 要拿到一个真能被 `docker pull <ref>@sha256:…` 解析的 manifest digest，必须让它
# 进一次 registry。gcp-build 宿主上有 127.0.0.1:5000（registry:2，已在跑），
# 用它而不是 ghcr：一是不用 token，二是不用把 1 GB 镜像推过代理。
# push 失败**不伪造 digest** —— 证据里 manifestDigest 记 null，让 builderMode 说明原因。
pushed_ref="${SCRATCH_REGISTRY}/biomni-oracle:${TAG##*:}"
registry_ref=""
# `docker push` 要求镜像**本地已有**对应 ref 的 tag，所以先 tag 再 push。
# 第一版漏了这一步，得到的是 `tag does not exist` —— 而脚本把失败当成了
# "registry 不可用"，差点把 manifestDigest 记成 null。
if docker tag "${TAG}" "${pushed_ref}" && docker push "${pushed_ref}" >/dev/null 2>&1; then
  registry_ref="${pushed_ref}"
  log "pushed to scratch registry: ${pushed_ref}"
else
  log "WARNING: scratch registry push 失败（${SCRATCH_REGISTRY}）→ manifestDigest 记 null，imageId 仍可用"
fi

# ---------------------------------------------------------------------------
# 4. 实测（在镜像内跑，不在宿主上算）
# ---------------------------------------------------------------------------
python3 "${CONTEXT_DIR}/measure-image.py" \
  --tag "${TAG}" \
  --target "${TARGET}" \
  --base-image "${BASE_IMAGE}" \
  --registry-ref "${registry_ref}" \
  --extras "${EXTRAS}" \
  --requirements-path "${REPO_ROOT}/services/biomni-worker/requirements-parity-science.txt" \
  --out "${CONTEXT_DIR}/build-evidence-${TARGET}.json"

log "done. Next: 把 build-evidence-${TARGET}.json 的值回填 deploy/biomni-oracle/oracle.lock.json"
log "      的 targets.${TARGET} 段，再跑 python3 scripts/check-oracle-lock.py 自检。"
