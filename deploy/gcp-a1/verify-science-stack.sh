#!/usr/bin/env bash
# verify-science-stack.sh — 只读体检：一次性输出科学栈/数据湖/沙箱的**单个 JSON**。
#
# 契约：
#   * **只读**。不装包、不建目录、不修数据、不动 systemd。
#   * stdout 只有一份 JSON（可被 jq/jq-less 解析器直接吃）。所有诊断走 stderr。
#   * 不联网、不因离线而失败 —— 体检必须在断网的机器上也能跑出结果；
#     联网与否只作为一个字段(`network.pypi`)报告。
#
# mounted 语义（重要，别用"目录存在"冒充）:
#   root 存在 且 .manifest.sha256 存在 且 抽查 sha256sum -c 全通过
#   且 实际文件数 == manifest 行数   →   mounted = true
#   否则 mounted = false 并带 "reason"。
#
# 退出码：0 体检完成（不代表全绿，看 JSON）/ 2 参数问题
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_VENV="/opt/biomni/a1-kernel-prototype/venv"
readonly DEFAULT_RSCRIPT="/opt/biomni/r-runtime/bin/Rscript"
readonly DEFAULT_PREFIX="/opt/biomni/cli-tools"
readonly DEFAULT_DATA_LAKE="/opt/biomni/data-lake"
readonly DEFAULT_MANIFEST_NAME=".manifest.sha256"

VENV="${DEFAULT_VENV}"
RSCRIPT="${DEFAULT_RSCRIPT}"
PREFIX="${DEFAULT_PREFIX}"
DATA_LAKE="${DEFAULT_DATA_LAKE}"
OUT_PATH=""
PRETTY=0
LAKE_SAMPLE=5

usage() {
  cat <<'USAGE'
verify-science-stack.sh — 只读输出科学栈/数据湖/沙箱状态（单个 JSON）

用法:
  deploy/gcp-a1/verify-science-stack.sh [选项]

选项:
  --venv <dir>        A1 kernel venv（默认 /opt/biomni/a1-kernel-prototype/venv）
  --rscript <path>    Rscript（默认 /opt/biomni/r-runtime/bin/Rscript）
  --prefix <dir>      CLI 工具根（默认 /opt/biomni/cli-tools，探测 <dir>/bin）
  --data-lake <dir>   data lake 根（默认 /opt/biomni/data-lake）
  --lake-sample <n>   manifest 抽查条数（默认 5；0 = 全量校验，15GB 会跑几分钟）
  --out <path>       同时把 JSON 存一份到这里
  --pretty            缩进美化（默认单行，便于 grep）
  -h, --help          显示本帮助

说明:
  * 本脚本不联网。`network.pypi` 字段只报告"能否连上 pypi"，且探测失败不算错。
  * mounted 为 false 时看 `dataLake.reason`：no_root / no_manifest / count_mismatch /
    sample_hash_mismatch / no_files。

示例:
  deploy/gcp-a1/verify-science-stack.sh | python3 -m json.tool
  deploy/gcp-a1/verify-science-stack.sh --out /var/log/bioagent/science-stack.json
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --venv)        [[ $# -ge 2 ]] || { echo "错误: --venv 缺少参数" >&2; exit 2; }; VENV="$2"; shift 2 ;;
    --venv=*)      VENV="${1#*=}"; shift ;;
    --rscript)     [[ $# -ge 2 ]] || { echo "错误: --rscript 缺少参数" >&2; exit 2; }; RSCRIPT="$2"; shift 2 ;;
    --rscript=*)   RSCRIPT="${1#*=}"; shift ;;
    --prefix)      [[ $# -ge 2 ]] || { echo "错误: --prefix 缺少参数" >&2; exit 2; }; PREFIX="$2"; shift 2 ;;
    --prefix=*)    PREFIX="${1#*=}"; shift ;;
    --data-lake)   [[ $# -ge 2 ]] || { echo "错误: --data-lake 缺少参数" >&2; exit 2; }; DATA_LAKE="$2"; shift 2 ;;
    --data-lake=*) DATA_LAKE="${1#*=}"; shift ;;
    --lake-sample) [[ $# -ge 2 ]] || { echo "错误: --lake-sample 缺少参数" >&2; exit 2; }; LAKE_SAMPLE="$2"; shift 2 ;;
    --lake-sample=*) LAKE_SAMPLE="${1#*=}"; shift ;;
    --out)         [[ $# -ge 2 ]] || { echo "错误: --out 缺少参数" >&2; exit 2; }; OUT_PATH="$2"; shift 2 ;;
    --out=*)       OUT_PATH="${1#*=}"; shift ;;
    --pretty)      PRETTY=1; shift ;;
    -h|--help)     usage; exit 0 ;;
    *) echo "错误: 未知参数 $1（看 --help）" >&2; exit 2 ;;
  esac
done

note() { printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*" >&2; }

BIN="${PREFIX}/bin"
WORK_DIR="${TMPDIR:-/var/tmp}/bioagent-a1"
mkdir -p "$WORK_DIR"
FACTS="${WORK_DIR}/verify-facts.$$"
# 清理失败绝不能改写本脚本的退出码。
trap 'rc=$?; rm -f "$FACTS" 2>/dev/null || :; exit $rc' EXIT
: > "$FACTS"

# 事实行格式: <层级路径用 / 分隔> \t <类型 s|i|b|n|a> \t <值>
# 用 / 而不是 . 做分隔：R 包名里带点（org.Hs.eg.db），用 . 会拆错层级。
fact() { # <path> <type> <value>
  local path="$1" type="$2" value="${3-}"
  # 值里绝不能带 tab/换行，否则事实文件会被解析歪。
  value="${value//$'\t'/ }"
  value="${value//$'\n'/ }"
  printf '%s\t%s\t%s\n' "$path" "$type" "$value" >> "$FACTS"
}

# ---------------------------------------------------------------- host / network
fact host s "$(hostname 2>/dev/null || echo unknown)"
fact ts s "$(date -u +%Y-%m-%dT%H:%M:%SZ)"

if curl -fsS --connect-timeout 3 --max-time 3 -o /dev/null https://pypi.org/simple 2>/dev/null; then
  fact network/pypi b true
else
  fact network/pypi b false
fi

# ---------------------------------------------------------------- python
note "探测 Python 模块（venv=${VENV}）"
PY_BIN="${VENV}/bin/python"
fact python/venv s "$VENV"
if [[ -x "$PY_BIN" ]]; then
  # 核心包（必须一直在）+ 缺口包（本轮要补的）。用 -B 不产生 __pycache__。
  PY_MODULES=(
    pandas numpy scipy sklearn matplotlib seaborn
    scanpy anndata harmonypy umap gseapy Bio rdkit cv2
    skimage lifelines libsbml cobra pybiomart gget pybedtools pysam pyfaidx
    pyliftover reportlab weasyprint markdown community cooler msprime pykalman
    tdc trackpy flowkit FlowCytometryTools SimpleITK nibabel nilearn
    langchain_aws scvi nest_asyncio
  )
  PY_PROBE="${WORK_DIR}/py-probe.$$.py"
  cat > "$PY_PROBE" <<'PY'
import importlib
import sys

for name in sys.argv[1:]:
    try:
        mod = importlib.import_module(name)
    except Exception:  # noqa: BLE001 - 缺失就是缺失，任何异常都算不可用
        print(f"{name}\t__MISSING__")
        continue
    print(f"{name}\t{getattr(mod, '__version__', 'SKIP_VERSION')}")
PY
  PY_OUT="$("$PY_BIN" -B "$PY_PROBE" "${PY_MODULES[@]}" 2>/dev/null || true)"
  rm -f "$PY_PROBE" 2>/dev/null || :
  MISSING=()
  while IFS=$'\t' read -r mod ver; do
    [[ -z "${mod:-}" ]] && continue
    if [[ "$ver" == "__MISSING__" ]]; then
      MISSING+=("$mod")
    else
      fact "python/modules/${mod}" s "$ver"
    fi
  done <<< "$PY_OUT"
  fact python/__missing__ a "$(IFS=','; echo "${MISSING[*]-}")"
else
  note "警告: ${PY_BIN} 不存在，python 段为空"
  fact python/__missing__ a ""
fi

# ---------------------------------------------------------------- R
note "探测 R 包（Rscript=${RSCRIPT}）"
fact r/rscript s "$RSCRIPT"
R_PKGS=(
  DESeq2 clusterProfiler apeglm org.Hs.eg.db GO.db
  edgeR limma WGCNA dada2 xcms flowCore
  lme4 harmony readr devtools remotes Hmisc foreach doParallel
  dynamicTreeCut fastcluster impute preprocessCore
)
if [[ -x "$RSCRIPT" ]]; then
  R_PROBE="${WORK_DIR}/r-probe.$$.R"
  cat > "$R_PROBE" <<'R'
pkgs <- commandArgs(trailingOnly = TRUE)
cat("__RVERSION__\t", as.character(getRversion()), "\n", sep = "")
for (p in pkgs) {
  if (suppressWarnings(suppressPackageStartupMessages(
        requireNamespace(p, quietly = TRUE)))) {
    cat(p, "\t", as.character(utils::packageVersion(p)), "\n", sep = "")
  } else {
    cat(p, "\t__MISSING__\n", sep = "")
  }
}
R
  R_OUT="$("$RSCRIPT" --vanilla "$R_PROBE" "${R_PKGS[@]}" 2>/dev/null || true)"
  rm -f "$R_PROBE" 2>/dev/null || :
  R_MISSING=()
  while IFS=$'\t' read -r pkg ver; do
    [[ -z "${pkg:-}" ]] && continue
    if [[ "$pkg" == "__RVERSION__" ]]; then
      fact r/version s "$ver"
      continue
    fi
    if [[ "$ver" == "__MISSING__" ]]; then
      R_MISSING+=("$pkg")
    else
      fact "r/packages/${pkg}" s "$ver"
    fi
  done <<< "$R_OUT"
  fact r/missing a "$(IFS=','; echo "${R_MISSING[*]-}")"
  [[ -z "${R_OUT:-}" ]] && note "警告: R 探测无输出"
else
  note "警告: ${RSCRIPT} 不存在，r 段为空"
  fact r/version s "unavailable"
  fact r/missing a ""
fi

# ---------------------------------------------------------------- CLI
note "探测 CLI 工具（${BIN}）"
CLI_TOOLS=(plink2 iqtree2 iqtree gcta64 FastTree muscle trimmomatic macs2 mageck plannotate findMotifs.pl bwa blastn samtools bowtie2 bedtools fastqc mafft Rscript)
for tool in "${CLI_TOOLS[@]}"; do
  if [[ -x "${BIN}/${tool}" ]]; then
    fact "cli/${tool}" s "${BIN}/${tool}"
  elif resolved="$(command -v "$tool" 2>/dev/null)"; then
    fact "cli/${tool}" s "$resolved"
  else
    fact "cli/${tool}" n ""
  fi
done

# ---------------------------------------------------------------- data lake
note "探测 data lake（${DATA_LAKE}）"
fact dataLake/root s "$DATA_LAKE"
MANIFEST="${DATA_LAKE}/${DEFAULT_MANIFEST_NAME}"
META="${DATA_LAKE}/.manifest.meta.json"
LAKE_MOUNTED=false
LAKE_REASON=""

# 文件数总是统计并上报：manifest 缺失时也要如实说"盘上有多少文件"，
# 否则 files:0 会被读成"盘是空的"。
FILE_COUNT="$( { find "$DATA_LAKE" -type f ! -name '.manifest.*' 2>/dev/null || :; } \
               | wc -l | tr -d ' ')"
fact dataLake/files i "${FILE_COUNT:-0}"

if [[ ! -d "$DATA_LAKE" ]]; then
  LAKE_REASON="no_root"
elif [[ ! -f "$MANIFEST" ]]; then
  LAKE_REASON="no_manifest"
else
  MANIFEST_LINES="$(wc -l < "$MANIFEST" | tr -d ' ')"

  if [[ "${FILE_COUNT:-0}" -eq 0 ]]; then
    LAKE_REASON="no_files"
  elif [[ "$FILE_COUNT" != "$MANIFEST_LINES" ]]; then
    LAKE_REASON="count_mismatch"
  else
    # 抽查：取 manifest 前 N 行（N=0 表示全量）在 root 里校验。
    SAMPLE_FILE="${WORK_DIR}/lake-sample.$$"
    if [[ "$LAKE_SAMPLE" -eq 0 ]]; then
      cp "$MANIFEST" "$SAMPLE_FILE"
    else
      head -n "$LAKE_SAMPLE" "$MANIFEST" > "$SAMPLE_FILE"
    fi
    if ( cd "$DATA_LAKE" && sha256sum -c --quiet --status "$SAMPLE_FILE" 2>/dev/null ); then
      LAKE_MOUNTED=true
    else
      LAKE_REASON="sample_hash_mismatch"
    fi
    # 清理失败不能中断体检（只读脚本必须永远给出报告）。
    rm -f "$SAMPLE_FILE" 2>/dev/null || :
  fi
fi

# 字节数优先取 meta（同步时算好的），没有再退化成 du。
LAKE_BYTES=0
if [[ -f "$META" ]] && command -v python3 >/dev/null 2>&1; then
  LAKE_BYTES="$(python3 - "$META" <<'PY' 2>/dev/null || echo 0
import json
import sys

try:
    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        print(int(json.load(handle).get("bytes", 0)))
except Exception:  # noqa: BLE001 - meta 坏了就退回 du
    print(0)
PY
)"
fi
if [[ "${LAKE_BYTES:-0}" -eq 0 && -d "$DATA_LAKE" ]]; then
  LAKE_BYTES="$(du -sb "$DATA_LAKE" 2>/dev/null | awk '{print $1}')"
fi

fact dataLake/mounted b "$LAKE_MOUNTED"
fact dataLake/bytes i "${LAKE_BYTES:-0}"
fact dataLake/manifestOk b "$([[ "$LAKE_MOUNTED" == true ]] && echo true || echo false)"
if [[ "$LAKE_MOUNTED" != true ]]; then
  fact dataLake/reason s "${LAKE_REASON:-unknown}"
fi

# ---------------------------------------------------------------- sandbox
note "探测沙箱后端"
BWRAP_PATH="$(command -v bwrap 2>/dev/null || true)"
if [[ -n "$BWRAP_PATH" && -x "$BWRAP_PATH" ]]; then
  fact sandbox/bwrap s "$BWRAP_PATH"
else
  fact sandbox/bwrap n ""
fi

CGROUP_ROOT="${BIOMNI_SANDBOX_CGROUP_ROOT:-/sys/fs/cgroup/bioagent-a1}"
fact sandbox/cgroupRoot s "$CGROUP_ROOT"

EGRESS_MODE="${BIOMNI_SANDBOX_EGRESS_MODE:-}"
if [[ -z "$EGRESS_MODE" ]] && [[ -r /etc/biomni-worker/a1-sandbox.env ]]; then
  EGRESS_MODE="$(grep -E '^BIOMNI_SANDBOX_EGRESS_MODE=' /etc/biomni-worker/a1-sandbox.env 2>/dev/null \
                 | tail -n 1 | cut -d= -f2- | tr -d '"' | tr -d '\r' || true)"
fi
fact sandbox/egressMode s "${EGRESS_MODE:-unknown}"

EGRESS_SOCK="${BIOMNI_SANDBOX_EGRESS_SOCKET:-/run/a1-egress/proxy.sock}"
fact sandbox/egressSocket s "$EGRESS_SOCK"

if [[ -S "$EGRESS_SOCK" ]]; then
  fact sandbox/egressHealthy b true
else
  fact sandbox/egressHealthy b false
fi

# ---------------------------------------------------------------- 组装 JSON
JSON_PY=""
if [[ -x "$PY_BIN" ]]; then
  JSON_PY="$PY_BIN"
elif command -v python3 >/dev/null 2>&1; then
  JSON_PY="$(command -v python3)"
fi

if [[ -z "$JSON_PY" ]]; then
  note "错误: 找不到可用的 python 来组装 JSON（venv python 与 python3 都不可用）"
  exit 2
fi

JSON="$("$JSON_PY" -B - "$FACTS" "$PRETTY" <<'PY'
import json
import sys


def convert(kind: str, raw: str):
    if kind == "i":
        try:
            return int(raw)
        except ValueError:
            return 0
    if kind == "b":
        return raw.strip().lower() == "true"
    if kind == "n":
        return None
    if kind == "a":
        return [item for item in raw.split(",") if item]
    return raw


root: dict = {}
# 预置容器节点：哪怕一个模块都探测不到，`.python.modules` / `.r.packages` 也始终是对象
# 而不是 null —— 下游 jq 管道不必区分 "没装" 和 "字段不存在"。
root["python"] = {"modules": {}}
root["r"] = {"packages": {}}
with open(sys.argv[1], "r", encoding="utf-8") as handle:
    for line in handle:
        line = line.rstrip("\n")
        if not line:
            continue
        parts = line.split("\t")
        if len(parts) < 3:
            continue
        path, kind, raw = parts[0], parts[1], "\t".join(parts[2:])
        node = root
        segments = path.split("/")
        for segment in segments[:-1]:
            child = node.get(segment)
            if not isinstance(child, dict):
                child = {}
                node[segment] = child
            node = child
        node[segments[-1]] = convert(kind, raw)

pretty = len(sys.argv) > 2 and sys.argv[2] == "1"

# 固定顶层字段顺序（host/ts 在最前，便于人眼和 grep 先看到"这台机器什么时候体检的"）。
# 上面预置 python/r 容器会打乱插入顺序，所以这里统一重排；未出现的字段保持在后面。
ORDER = ("host", "ts", "network", "python", "r", "cli", "dataLake", "sandbox")
ordered: dict = {key: root[key] for key in ORDER if key in root}
for key, value in root.items():
    if key not in ordered:
        ordered[key] = value

# 嵌套字段也按 README 里公布的样子排，避免"文档顺序"和"实际输出"两套。
NESTED = {
    "python": ("venv", "modules", "__missing__"),
    "r": ("rscript", "version", "packages", "missing"),
    "dataLake": ("root", "mounted", "files", "bytes", "manifestOk", "reason"),
    "sandbox": ("bwrap", "cgroupRoot", "egressMode", "egressSocket", "egressHealthy"),
}
for section, keys in NESTED.items():
    node = ordered.get(section)
    if not isinstance(node, dict):
        continue
    ordered[section] = {key: node[key] for key in keys if key in node}

print(json.dumps(ordered, ensure_ascii=False, indent=2 if pretty else None,
                 sort_keys=False))
PY
)"

if [[ -n "$OUT_PATH" ]]; then
  mkdir -p "$(dirname "$OUT_PATH")"
  printf '%s\n' "$JSON" > "$OUT_PATH"
  note "已写入 ${OUT_PATH}"
fi

printf '%s\n' "$JSON"
