#!/usr/bin/env bash
# 产出一份**容器内实测**的环境证据（find_spec 逐条 + pip freeze 全文），并落到
# `data/biomni-tools/oracle-env-evidence/`。
#
# 为什么要有这个脚本（而不是"在宿主上 pip freeze 一遍"）
# ------------------------------------------------------
# `data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md` 记录的根因之一，是上一轮在**自托管
# runner 宿主的 venv** 里录数字，然后把"装了什么"写进叙述 —— 宿主一变，证据就没了。
# QA 第三轮 §1② 的 A 类 6 条用例正是因为这个才无法独立复验（没有 committed 的
# find_spec / pip-freeze 产物）。
#
# 本脚本做三件事：
#   1. 用 digest 引用镜像（tag 不是身份；没有 RepoDigests 就直接拒绝）
#   2. 把 `env-evidence.py` **挂进容器**、用镜像里的 python 执行 —— 证据在容器内产生
#   3. 把 JSON（含 findSpec/origin/版本/pip freeze 全文）与纯文本 freeze 一起写到
#      `data/biomni-tools/oracle-env-evidence/<target>-*`
#
# 用法（仓库根执行；脚本自己找路径）：
#   IMAGE='biomni-oracle@sha256:...' TARGET=final    bash scripts/oracle-env-evidence.sh
#   IMAGE='127.0.0.1:5000/biomni-oracle@sha256:...' TARGET=baseline HOST_ADDRESS=35.201.147.195 bash scripts/oracle-env-evidence.sh
#
# 退出码：0 证据已落盘；2 镜像没有可解析的 digest（拒绝产出一份"身份未知"的证据）；
#         其它 = docker 运行失败。
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
IMAGE="${IMAGE:?IMAGE is required (use <repo>@sha256:...)}"
TARGET="${TARGET:?TARGET is required (final|baseline)}"
OUT_DIR="${OUT_DIR:-${REPO_ROOT}/data/biomni-tools/oracle-env-evidence}"
SCRIPT="${REPO_ROOT}/deploy/biomni-oracle/env-evidence.py"

log() { printf '[oracle-env-evidence] %s\n' "$*" >&2; }

[ -f "${SCRIPT}" ] || { log "missing ${SCRIPT}"; exit 2; }

# 1. 身份：digest 必须来自宿主 docker，不接受手填。
case "${IMAGE}" in
  *@sha256:*) digest="${IMAGE##*@}" ;;
  *) digest="" ;;
esac
if [ -z "${digest}" ]; then
  # tag 引用时尝试从 RepoDigests 读出来（本地 build 但没 push 过的镜像读不到 → 拒绝）。
  digest="$(docker image inspect "${IMAGE}" --format '{{index .RepoDigests 0}}' 2>/dev/null | sed 's/.*@//' || true)"
fi
if ! printf '%s' "${digest}" | grep -Eq '^sha256:[0-9a-f]{64}$'; then
  log "ERROR: ${IMAGE} 没有可解析的 manifest digest（实测 '${digest}'）。tag 不是环境身份 —— 先 push 到 registry 再来。"
  exit 2
fi
image_id="$(docker image inspect "${IMAGE}" --format '{{.Id}}')"
log "image=${IMAGE} digest=${digest} id=${image_id:0:19} target=${TARGET}"

# 2. 容器内实测：把脚本以只读方式挂进去，用镜像自带的 python 跑。
mkdir -p "${OUT_DIR}"
scratch="$(mktemp -d)"
trap 'rm -rf "${scratch}"' EXIT

docker run --rm \
  -v "${SCRIPT}:/evidence/env-evidence.py:ro" \
  -v "${scratch}:/evidence/out" \
  -e ORACLE_EVIDENCE_IMAGE_REF="${IMAGE}" \
  -e ORACLE_EVIDENCE_IMAGE_DIGEST="${digest}" \
  -e ORACLE_EVIDENCE_IMAGE_ID="${image_id}" \
  -e ORACLE_EVIDENCE_TARGET="${TARGET}" \
  -e ORACLE_EVIDENCE_HOST_ADDRESS="${HOST_ADDRESS:-}" \
  -e ORACLE_EVIDENCE_DOCKER_VERSION="$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)" \
  --entrypoint python \
  "${IMAGE}" \
  /evidence/env-evidence.py --out "/evidence/out/report.json"

[ -s "${scratch}/report.json" ] || { log "ERROR: 容器内没有产出 report.json"; exit 4; }

# 3. 落盘（JSON + 纯文本 freeze，纯文本是为了让人能直接 diff）
#
#    在写盘前补一个 `generation` 块：**生成命令原文** + 包装脚本 sha256 + 宿主 + docker 版本 +
#    完成时间。理由很实际 —— 证据文件一旦只有数字没有命令，下一个人就只能选择"相信"或
#    "重跑一遍猜参数"。命令原文是让这条链可以被照着重跑的最小信息。
#
#    注意：这段 python 在**宿主**上跑（只做文本整理，不量任何环境事实）；所有环境事实
#    （find_spec / import / pip freeze）都已经在容器那份 report.json 里了。
docker_version="$(docker version --format '{{.Server.Version}}' 2>/dev/null || echo unknown)"
wrapper_sha="$(sha256sum "${BASH_SOURCE[0]}" | cut -d' ' -f1)"
python3 - "${scratch}/report.json" "${OUT_DIR}/${TARGET}-pip-freeze.txt" "${OUT_DIR}/${TARGET}-findspec.json" \
  "${IMAGE}" "${digest}" "${TARGET}" "${HOST_ADDRESS:-}" "${docker_version}" "${wrapper_sha}" <<'PY'
import datetime, json, pathlib, socket, sys

src, txt_out, json_out, image, digest, target, host_address, docker_version, wrapper_sha = sys.argv[1:10]
report = json.loads(pathlib.Path(src).read_text(encoding="utf-8"))
lines = report["pipFreeze"]["lines"]
pathlib.Path(txt_out).write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")

report["generation"] = {
    "command": (
        f"HOST_ADDRESS='{host_address}' IMAGE='{image}' TARGET={target} bash scripts/oracle-env-evidence.sh\n"
        f"# 等价展开：docker run --rm -v <repo>/deploy/biomni-oracle/env-evidence.py:/evidence/env-evidence.py:ro "
        f"-v <tmp>:/evidence/out -e ORACLE_EVIDENCE_IMAGE_REF='{image}' "
        f"-e ORACLE_EVIDENCE_IMAGE_DIGEST='{digest}' -e ORACLE_EVIDENCE_TARGET={target} "
        f"--entrypoint python '{image}' /evidence/env-evidence.py --out /evidence/out/report.json"
    ),
    "where": "容器内（镜像自带 python 执行 env-evidence.py；不在 runner/宿主的 venv 里）",
    "wrapperPath": "scripts/oracle-env-evidence.sh",
    "wrapperSha256": wrapper_sha,
    "host": socket.gethostname(),
    "hostAddress": host_address or None,
    "dockerVersion": docker_version,
    "finishedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
}
pathlib.Path(json_out).write_text(
    json.dumps(report, ensure_ascii=False, indent=2, sort_keys=True) + "\n", encoding="utf-8"
)
print(f"pipFreezeCount={report['pipFreeze']['count']} sha256={report['pipFreeze']['sha256']}")
print(f"moduleAbsent={report['summary']['moduleAbsent']}")
print(f"moduleImportOk={report['summary']['moduleImportOk']}")
PY

log "wrote ${OUT_DIR}/${TARGET}-findspec.json + ${TARGET}-pip-freeze.txt"
log "generator sha256: $(sha256sum "${SCRIPT}" | cut -d' ' -f1)"
