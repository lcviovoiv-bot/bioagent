#!/usr/bin/env bash
# data-lake-probe.sh — 供 systemd timer 每 10 分钟跑一次的**只读**数据湖体检。
#
# 只回答一个问题：本地 data lake 现在是不是"完整可用"的只读卷？
#   mounted = root 存在 且 .manifest.sha256 存在 且 抽查 sha256sum -c 通过
#             且 实盘文件数 == manifest 行数
# 不做任何修复：不补文件、不重算 manifest、不删东西。
#
# 输出：/var/lib/bioagent/data-lake-probe.json（原子写，tmp + mv），
#       同时往 stdout 打同一份 JSON，方便手工跑。
#
# 退出码：0 = mounted:true / 1 = mounted:false（timer 会把它记进 journal）
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly DEFAULT_ROOT="/opt/biomni/data-lake"
readonly DEFAULT_OUT="/var/lib/bioagent/data-lake-probe.json"
readonly MANIFEST_NAME=".manifest.sha256"

ROOT="${DEFAULT_ROOT}"
OUT="${DEFAULT_OUT}"
SAMPLE=3
QUIET=0

usage() {
  cat <<'USAGE'
data-lake-probe.sh — 只读探测本地 data lake 是否完整可用（输出 JSON）

用法:
  deploy/gcp-a1/data-lake-probe.sh [选项]

选项:
  --root <dir>     数据湖根（默认 /opt/biomni/data-lake）
  --out <path>     结果文件（默认 /var/lib/bioagent/data-lake-probe.json；原子写）
  --sample <n>     manifest 抽查条数（默认 3；0 = 全量，15GB 会跑几分钟，timer 别用）
  --quiet          不往 stdout 打 JSON（只写文件）
  -h, --help       显示本帮助

输出字段:
  {"root":"...","mounted":true,"files":76,"bytes":16106127360,
   "manifestOk":true,"checkedAt":"2026-11-30T12:00:00Z"}
  mounted=false 时额外带 "reason"。

退出码:
  0 mounted:true   1 mounted:false   2 参数问题

systemd timer 用法（由 deploy/gcp-a1/ 下另一名工程师接线）:
  ExecStart=/opt/biomni/deploy/gcp-a1/data-lake-probe.sh
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --root)    [[ $# -ge 2 ]] || { echo "错误: --root 缺少参数" >&2; exit 2; }; ROOT="$2"; shift 2 ;;
    --root=*)  ROOT="${1#*=}"; shift ;;
    --out)     [[ $# -ge 2 ]] || { echo "错误: --out 缺少参数" >&2; exit 2; }; OUT="$2"; shift 2 ;;
    --out=*)   OUT="${1#*=}"; shift ;;
    --sample)  [[ $# -ge 2 ]] || { echo "错误: --sample 缺少参数" >&2; exit 2; }; SAMPLE="$2"; shift 2 ;;
    --sample=*) SAMPLE="${1#*=}"; shift ;;
    --quiet)   QUIET=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "错误: 未知参数 $1（看 --help）" >&2; exit 2 ;;
  esac
done

note() { [[ "$QUIET" == "1" ]] && return 0; printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*" >&2; }

MANIFEST="${ROOT}/${MANIFEST_NAME}"
META="${ROOT}/.manifest.meta.json"

WORK_DIR="${TMPDIR:-/var/tmp}/bioagent-a1"
mkdir -p "$WORK_DIR"
SAMPLE_FILE="$(mktemp "${WORK_DIR}/lake-probe.XXXXXX")"
# 清理失败绝不能改写本脚本的退出码（bash 会拿 trap 里最后一条命令的状态当退出码）。
trap 'rc=$?; rm -f "$SAMPLE_FILE" 2>/dev/null || :; exit $rc' EXIT

MOUNTED=false
REASON=""
FILES=0
BYTES=0
MANIFEST_OK=false

# 文件数**总是**统计：即使 manifest 缺失，也要如实报告盘上有多少文件。
# 否则 mounted:false + files:0 会被读成"盘是空的"，而实际可能是"76 个文件但没 manifest"。
if [[ -d "$ROOT" ]]; then
  FILES="$(find "$ROOT" -type f ! -name '.manifest.*' 2>/dev/null | wc -l | tr -d ' ')"
fi
FILES="${FILES:-0}"

if [[ ! -d "$ROOT" ]]; then
  REASON="no_root"
elif [[ ! -f "$MANIFEST" ]]; then
  REASON="no_manifest"
else
  MANIFEST_LINES="$(wc -l < "$MANIFEST" | tr -d ' ')"

  if [[ "${FILES:-0}" -eq 0 ]]; then
    REASON="no_files"
  elif [[ "$FILES" != "$MANIFEST_LINES" ]]; then
    REASON="count_mismatch"
  else
    MANIFEST_OK=true
    if [[ "$SAMPLE" -eq 0 ]]; then
      cp "$MANIFEST" "$SAMPLE_FILE"
    else
      head -n "$SAMPLE" "$MANIFEST" > "$SAMPLE_FILE"
    fi
    # --status: 只看退出码，不把几百行 OK 灌进 journald。
    if ( cd "$ROOT" && sha256sum -c --quiet --status "$SAMPLE_FILE" 2>/dev/null ); then
      MOUNTED=true
    else
      REASON="sample_hash_mismatch"
    fi
  fi
fi

# 字节数：meta 优先（同步时算过一次，不必每次重走 76 个文件）。
if [[ -f "$META" ]] && command -v python3 >/dev/null 2>&1; then
  BYTES="$(python3 - "$META" <<'PY' 2>/dev/null || echo 0
import json
import sys

try:
    with open(sys.argv[1], "r", encoding="utf-8") as handle:
        print(int(json.load(handle).get("bytes", 0)))
except Exception:  # noqa: BLE001 - meta 损坏就退回下面的 du
    print(0)
PY
)"
fi
if [[ "${BYTES:-0}" -eq 0 && -d "$ROOT" ]]; then
  BYTES="$(du -sb "$ROOT" 2>/dev/null | awk '{print $1}' || echo 0)"
fi
[[ -z "${BYTES:-}" ]] && BYTES=0

CHECKED_AT="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
REASON_JSON=""
if [[ "$MOUNTED" != true ]]; then
  REASON_JSON=",\"reason\":\"${REASON:-unknown}\""
fi

JSON="{\"root\":\"${ROOT}\",\"mounted\":${MOUNTED},\"files\":${FILES:-0},\"bytes\":${BYTES},\"manifestOk\":${MANIFEST_OK},\"checkedAt\":\"${CHECKED_AT}\"${REASON_JSON}}"

# 原子写：同一目录下 tmp + mv，避免 timer 与读方看到半截 JSON。
OUT_DIR="$(dirname "$OUT")"
TMP_OUT="${OUT}.tmp.$$"
if mkdir -p "$OUT_DIR" 2>/dev/null && [[ -w "$OUT_DIR" ]]; then
  printf '%s\n' "$JSON" > "$TMP_OUT"
  mv "$TMP_OUT" "${OUT}"
else
  note "警告: ${OUT_DIR} 不可写，跳过落盘（仍会往 stdout 输出）"
fi

if [[ "$QUIET" != "1" ]]; then
  printf '%s\n' "$JSON"
fi

note "data lake probe: mounted=${MOUNTED} files=${FILES} ${REASON:+reason=${REASON}}"

if [[ "$MOUNTED" == true ]]; then
  exit 0
fi
exit 1
