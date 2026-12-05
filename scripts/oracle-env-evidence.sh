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
#   IMAGE='127.0.0.1:5000/biomni-oracle@sha256:...' TARGET=baseline bash scripts/oracle-env-evidence.sh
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
  -e ORACLE_EVIDENCE_TARGET="${TARGET}" \
  --entrypoint python \
  "${IMAGE}" \
  /evidence/env-evidence.py --out "/evidence/out/report.json"

[ -s "${scratch}/report.json" ] || { log "ERROR: 容器内没有产出 report.json"; exit 4; }

# 3. 落盘（JSON + 纯文本 freeze，纯文本是为了让人能直接 diff）
cp "${scratch}/report.json" "${OUT_DIR}/${TARGET}-findspec.json"
python3 - "${scratch}/report.json" "${OUT_DIR}/${TARGET}-pip-freeze.txt" <<'PY'
import json, pathlib, sys
report = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
lines = report["pipFreeze"]["lines"]
pathlib.Path(sys.argv[2]).write_text("\n".join(lines) + ("\n" if lines else ""), encoding="utf-8")
print(f"pipFreezeCount={report['pipFreeze']['count']} sha256={report['pipFreeze']['sha256']}")
print(f"moduleAbsent={report['summary']['moduleAbsent']}")
print(f"moduleImportOk={report['summary']['moduleImportOk']}")
PY

log "wrote ${OUT_DIR}/${TARGET}-findspec.json + ${TARGET}-pip-freeze.txt"
log "generator sha256: $(sha256sum "${SCRIPT}" | cut -d' ' -f1)"
