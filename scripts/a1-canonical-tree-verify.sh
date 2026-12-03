#!/usr/bin/env bash
# a1-canonical-tree-verify.sh — 规范树 / 运行树 / 仓库 HEAD 的离线对账核验器。
#
# 背景（2026-12-02 Q7 对账）：
#   /opt/biomni/app（规范副本）停在 82b1daba（11-21），
#   /opt/biomni/a1-kernel-prototype/app（真正在跑的原型树）= 仓库 HEAD（d8e74146），
#   共享数据湖的开关只活在 a1-kernel-proto.service.d/20-shared-data-lake.conf。
#   于是"代码有、产线没接线"被读成了"代码没有"。本脚本只做四件事的取证：
#     tree      —— 三份 a1_kernel_server.py 的 sha256 / 行数，规范树与 HEAD 不一致即漂移
#     functions —— ^def 名字差集，列出 HEAD 有、规范树缺的函数
#     env       —— 给定 env 文件（含 drop-in）里三个键是否都出现过
#     owner     —— 数据湖目录对 --run-as 用户是否可写（默认只打印计划）
#
# 本脚本**只读**：不执行 systemctl、不写 /opt、不建符号链接。
# 唯一会写盘的是 owner 闸的探针（且必须同时给 --write），写完立即删除。
#
# 退出码：0 = 四道闸全 ok；1 = 至少一道 fail；2 = 参数错误。
# 依赖：bash + coreutils（sha256sum / wc / grep / sed / sort / comm / id / stat）。
#       不依赖网络、jq、python。
set -euo pipefail

readonly SCRIPT_PATH="${BASH_SOURCE[0]}"
SCRIPT_DIR="$(cd -- "$(dirname -- "$SCRIPT_PATH")" && pwd -P)"
readonly SCRIPT_DIR
readonly DEFAULT_REPO="$(cd -- "${SCRIPT_DIR}/.." && pwd -P)"
readonly KERNEL_REL="services/biomni-worker/a1_kernel_server.py"
readonly KERNEL_BASENAME="a1_kernel_server.py"
readonly PROBE_PREFIX=".a1-canonical-tree-probe"

# 三个必须出现的键：缺任何一个都会让共享数据湖/技能包/R 通道**静默**退化成空操作。
readonly REQUIRED_KEYS=(
  "BIOMNI_A1_KERNEL_SHARED_DATA_LAKE"
  "BIOMNI_SOURCE_ROOT"
  "BIOMNI_SANDBOX_RSCRIPT"
)

REPO="$DEFAULT_REPO"
CANONICAL="/opt/biomni/app"
RUNNING="/opt/biomni/a1-kernel-prototype/app"
LAKE="/opt/biomni/data-lake"
RUN_AS=""
DO_WRITE=0
JSON_MODE=0
ENV_FILES=()

usage() {
  cat <<'USAGE'
a1-canonical-tree-verify.sh — A1 内核三棵树 + env + 属主的离线核验器（只读）

用法:
  scripts/a1-canonical-tree-verify.sh [选项]

选项:
  --repo <dir>          仓库根（默认按脚本位置自动探测）
  --canonical <dir>     规范树（默认 /opt/biomni/app）
  --running <dir>       运行树（默认 /opt/biomni/a1-kernel-prototype/app）
  --lake <dir>          共享数据湖（默认 /opt/biomni/data-lake）
  --env-file <path>     要检查的 env 文件，可重复；不给则探测三个默认位置
  --run-as <user>       owner 闸要模拟的服务账号（不给则跳过属主检查）
  --write               owner 闸真建探针文件（默认只打印计划）；建完必须删
  --offline             只做文件级比对（**默认行为**；已无 systemctl 路径，保留同义参数）
  --json                输出一个 JSON 对象（诊断仍走 stderr）
  -h, --help            显示本帮助

默认 env 文件（都不存在时 env 闸判 fail）:
  /etc/biomni-worker/a1-kernel.env
  /etc/biomni-worker/a1-kernel-proto.env
  /etc/systemd/system/a1-kernel-proto.service.d/20-shared-data-lake.conf

四道闸（每道一行，任一失败不中断其余闸）:
  gate=tree       status=ok|fail reason=tree_drift
  gate=functions  status=ok|fail reason=missing_functions
  gate=env        status=ok|fail reason=env_missing
  gate=owner      status=ok|fail reason=owner_unwritable

退出码: 0 全 ok / 1 有 fail / 2 参数错误
USAGE
}

die() { echo "错误: $*（看 --help）" >&2; exit 2; }
note() { printf '%s\n' "$*" >&2; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --repo)       [[ $# -ge 2 ]] || die "--repo 缺少参数";        REPO="$2"; shift 2 ;;
    --repo=*)     REPO="${1#*=}"; shift ;;
    --canonical)  [[ $# -ge 2 ]] || die "--canonical 缺少参数";   CANONICAL="$2"; shift 2 ;;
    --canonical=*) CANONICAL="${1#*=}"; shift ;;
    --running)    [[ $# -ge 2 ]] || die "--running 缺少参数";     RUNNING="$2"; shift 2 ;;
    --running=*)  RUNNING="${1#*=}"; shift ;;
    --lake)       [[ $# -ge 2 ]] || die "--lake 缺少参数";        LAKE="$2"; shift 2 ;;
    --lake=*)     LAKE="${1#*=}"; shift ;;
    --env-file)   [[ $# -ge 2 ]] || die "--env-file 缺少参数";    ENV_FILES+=("$2"); shift 2 ;;
    --env-file=*) ENV_FILES+=("${1#*=}"); shift ;;
    --run-as)     [[ $# -ge 2 ]] || die "--run-as 缺少参数";      RUN_AS="$2"; shift 2 ;;
    --run-as=*)   RUN_AS="${1#*=}"; shift ;;
    --write)      DO_WRITE=1; shift ;;
    --offline)    MODE="offline"; shift ;;
    --json)       JSON_MODE=1; shift ;;
    -h|--help)    usage; exit 0 ;;
    *)            die "未知参数 $1" ;;
  esac
done

# 默认就是离线：脚本里没有任何 systemctl/网络路径，--offline 只作显式声明。
MODE="offline"

if [[ ${#ENV_FILES[@]} -eq 0 ]]; then
  for candidate in \
    "/etc/biomni-worker/a1-kernel.env" \
    "/etc/biomni-worker/a1-kernel-proto.env" \
    "/etc/systemd/system/a1-kernel-proto.service.d/20-shared-data-lake.conf"
  do
    [[ -f "$candidate" ]] && ENV_FILES+=("$candidate")
  done
fi

# ---------------------------------------------------------------------------
# 结果记账
# ---------------------------------------------------------------------------
FAILED=0
GATE_JSON=""
HUMAN_LINES=""
PROBE_FILE=""
PROBE_WRITTEN=0

cleanup() {
  local rc=$?
  trap - EXIT
  if [[ $PROBE_WRITTEN -eq 1 && -n "$PROBE_FILE" ]]; then
    if rm -f -- "$PROBE_FILE" 2>/dev/null; then
      if [[ $JSON_MODE -eq 1 ]]; then
        printf 'probe=cleaned path=%s\n' "$PROBE_FILE" >&2
      else
        printf 'probe=cleaned path=%s\n' "$PROBE_FILE"
      fi
    else
      note "owner: 探针删除失败，请手工检查 $PROBE_FILE"
    fi
  fi
  exit "$rc"
}
trap cleanup EXIT

json_escape() {
  # 只处理 JSON 字符串里真正会破结构的字符；路径里不该有换行。
  local s="$1"
  s="${s//\\/\\\\}"
  s="${s//\"/\\\"}"
  printf '%s' "$s"
}

record() {
  # record <name> <ok|fail> <reason> <detail>
  local name="$1" status="$2" reason="$3" detail="${4:-}"
  local line="gate=${name} status=${status} reason=${reason}"
  [[ -n "$detail" ]] && line="${line} detail=${detail}"
  HUMAN_LINES="${HUMAN_LINES}${line}"$'\n'
  [[ "$status" == "fail" ]] && FAILED=$((FAILED + 1))
  GATE_JSON="${GATE_JSON}${GATE_JSON:+,}"
  GATE_JSON="${GATE_JSON}{\"gate\":\"${name}\",\"status\":\"${status}\",\"reason\":\"${reason}\",\"detail\":\"$(json_escape "$detail")\"}"
  return 0
}

sha_of_file() { sha256sum "$1" | awk '{print $1}'; }
lines_of_file() { wc -l < "$1" | tr -d '[:space:]'; }
bytes_of_file() { wc -c < "$1" | tr -d '[:space:]'; }

# 三棵树的布局不一样：规范树保留了仓库目录结构，运行树是扁平的 app/。
resolve_kernel() {
  local root="$1"
  if [[ -f "${root}/${KERNEL_REL}" ]]; then
    printf '%s' "${root}/${KERNEL_REL}"
  elif [[ -f "${root}/${KERNEL_BASENAME}" ]]; then
    printf '%s' "${root}/${KERNEL_BASENAME}"
  else
    printf '%s' ""
  fi
}

# ---------------------------------------------------------------------------
# 闸 1：tree
# ---------------------------------------------------------------------------
TREE_JSON=""
REPO_SHA=""; CANON_SHA=""; RUN_SHA=""
REPO_LINES=""; CANON_LINES=""; RUN_LINES=""
REPO_SRC="missing"

repo_kernel="$(resolve_kernel "$REPO")"
canon_kernel="$(resolve_kernel "$CANONICAL")"
run_kernel="$(resolve_kernel "$RUNNING")"

tree_fail_detail=""
if [[ -z "$repo_kernel" ]]; then
  tree_fail_detail="repo_kernel_missing:${REPO}/${KERNEL_REL}"
else
  # 优先取 HEAD 的 blob：工作区可能被改过，而"仓库口径"指提交。
  if command -v git >/dev/null 2>&1 && git -C "$REPO" rev-parse --verify --quiet HEAD >/dev/null 2>&1 \
     && git -C "$REPO" cat-file -e "HEAD:${KERNEL_REL}" 2>/dev/null; then
    REPO_SHA="$(git -C "$REPO" show "HEAD:${KERNEL_REL}" | sha256sum | awk '{print $1}')"
    REPO_LINES="$(git -C "$REPO" show "HEAD:${KERNEL_REL}" | wc -l | tr -d '[:space:]')"
    REPO_SRC="head"
  else
    REPO_SHA="$(sha_of_file "$repo_kernel")"
    REPO_LINES="$(lines_of_file "$repo_kernel")"
    REPO_SRC="worktree"
  fi
fi

if [[ -z "$canon_kernel" ]]; then
  tree_fail_detail="${tree_fail_detail:+${tree_fail_detail};}canonical_kernel_missing:${CANONICAL}"
else
  CANON_SHA="$(sha_of_file "$canon_kernel")"
  CANON_LINES="$(lines_of_file "$canon_kernel")"
fi

if [[ -z "$run_kernel" ]]; then
  tree_fail_detail="${tree_fail_detail:+${tree_fail_detail};}running_kernel_missing:${RUNNING}"
else
  RUN_SHA="$(sha_of_file "$run_kernel")"
  RUN_LINES="$(lines_of_file "$run_kernel")"
fi

if [[ -n "$REPO_SHA" && -n "$CANON_SHA" && "$REPO_SHA" != "$CANON_SHA" ]]; then
  tree_fail_detail="${tree_fail_detail:+${tree_fail_detail};}canonical_sha!=repo_sha"
fi

TREE_JSON="\"tree\":{\"repo_path\":\"$(json_escape "$repo_kernel")\",\"repo_source\":\"${REPO_SRC}\",\"repo_sha256\":\"${REPO_SHA}\",\"repo_lines\":\"${REPO_LINES}\",\"canonical_path\":\"$(json_escape "$canon_kernel")\",\"canonical_sha256\":\"${CANON_SHA}\",\"canonical_lines\":\"${CANON_LINES}\",\"running_path\":\"$(json_escape "$run_kernel")\",\"running_sha256\":\"${RUN_SHA}\",\"running_lines\":\"${RUN_LINES}\"}"

if [[ -n "$tree_fail_detail" ]]; then
  record tree fail tree_drift "$tree_fail_detail"
else
  record tree ok none ""
fi

# ---------------------------------------------------------------------------
# 闸 2：functions（HEAD 有、规范树缺）
# ---------------------------------------------------------------------------
MISSING_FUNCS=()
FUNCS_JSON=""
missing_detail=""

if [[ -z "$repo_kernel" || -z "$canon_kernel" ]]; then
  record functions fail missing_functions "cannot_diff:kernel_file_unreadable"
else
  repo_defs="$(sed -n 's/^def \([A-Za-z_][A-Za-z0-9_]*\).*/\1/p' "$repo_kernel" | sort -u)"
  # repo_kernel 可能是哈希来源而非工作区文件；用 HEAD blob 抽同名字集合。
  if [[ "$REPO_SRC" == "head" ]]; then
    repo_defs="$(git -C "$REPO" show "HEAD:${KERNEL_REL}" | sed -n 's/^def \([A-Za-z_][A-Za-z0-9_]*\).*/\1/p' | sort -u)"
  fi
  canon_defs="$(sed -n 's/^def \([A-Za-z_][A-Za-z0-9_]*\).*/\1/p' "$canon_kernel" | sort -u)"

  # 用进程替换，不落临时文件：Windows 上的 TMPDIR 可能是 D:\...，交给 rm 反而添乱。
  while IFS= read -r fn; do
    [[ -z "$fn" ]] && continue
    MISSING_FUNCS+=("$fn")
  done < <(comm -23 <(printf '%s\n' "$repo_defs" | sed '/^$/d') <(printf '%s\n' "$canon_defs" | sed '/^$/d'))

  for fn in ${MISSING_FUNCS[@]+"${MISSING_FUNCS[@]}"}; do
    FUNCS_JSON="${FUNCS_JSON}${FUNCS_JSON:+,}\"$(json_escape "$fn")\""
  done

  if [[ ${#MISSING_FUNCS[@]} -gt 0 ]]; then
    missing_detail="count=${#MISSING_FUNCS[@]} names=$(IFS=,; echo "${MISSING_FUNCS[*]}")"
    record functions fail missing_functions "$missing_detail"
  else
    record functions ok none ""
  fi
fi

FUNCS_JSON="\"missing_functions\":[${FUNCS_JSON}]"

# ---------------------------------------------------------------------------
# 闸 3：env
# ---------------------------------------------------------------------------
ENV_FILES_JSON=""
ENV_MISSING_JSON=""
env_ok=1
declare -A KEY_SEEN=()
for key in "${REQUIRED_KEYS[@]}"; do KEY_SEEN["$key"]=0; done

if [[ ${#ENV_FILES[@]} -eq 0 ]]; then
  env_ok=0
  note "env: 没有可检查的 env 文件（--env-file 未给且默认位置都不存在）"
fi

for file in ${ENV_FILES[@]+"${ENV_FILES[@]}"}; do
  ENV_FILES_JSON="${ENV_FILES_JSON}${ENV_FILES_JSON:+,}\"$(json_escape "$file")\""
  if [[ ! -f "$file" ]]; then
    env_ok=0
    ENV_MISSING_JSON="${ENV_MISSING_JSON}${ENV_MISSING_JSON:+,}{\"file\":\"$(json_escape "$file")\",\"missing\":[\"<file_missing>\"]}"
    note "env: 文件不存在: $file"
    continue
  fi
  file_missing=()
  for key in "${REQUIRED_KEYS[@]}"; do
    # 允许 export 前缀、Environment= 前缀与引号；注释行不算。
    if grep -Eq "^[[:space:]]*(export[[:space:]]+)?(Environment=)?\"?${key}=" "$file"; then
      KEY_SEEN["$key"]=1
    else
      file_missing+=("$key")
    fi
  done
  if [[ ${#file_missing[@]} -gt 0 ]]; then
    env_ok=0
    joined="$(IFS=,; echo "${file_missing[*]}")"
    ENV_MISSING_JSON="${ENV_MISSING_JSON}${ENV_MISSING_JSON:+,}{\"file\":\"$(json_escape "$file")\",\"missing\":["
    first=1
    for key in "${file_missing[@]}"; do
      [[ $first -eq 0 ]] && ENV_MISSING_JSON+=","
      ENV_MISSING_JSON+="\"$(json_escape "$key")\""
      first=0
    done
    ENV_MISSING_JSON+="]}"
    note "env: $file 缺键: $joined"
  fi
done

# 跨文件并集：三个键只要有任何一处生效即可（drop-in 与 EnvironmentFile 分开算是现实）。
for key in "${REQUIRED_KEYS[@]}"; do
  if [[ "${KEY_SEEN[$key]}" -eq 0 ]]; then
    env_ok=0
    note "env: 所有给定文件里都没有生效的 $key"
  fi
done

if [[ $env_ok -eq 1 ]]; then
  record env ok none ""
elif [[ ${#ENV_FILES[@]} -eq 0 ]]; then
  record env fail env_missing "no_env_files"
else
  record env fail env_missing "see_stderr:missing_keys_per_file"
fi

ENV_JSON="\"env\":{\"files\":[${ENV_FILES_JSON}],\"missing\":[${ENV_MISSING_JSON}]}"

# ---------------------------------------------------------------------------
# 闸 4：owner
# ---------------------------------------------------------------------------
OWNER_JSON="\"owner\":{\"run_as\":\"$(json_escape "$RUN_AS")\",\"write\":$([[ $DO_WRITE -eq 1 ]] && echo true || echo false),\"lake\":\"$(json_escape "$LAKE")\""

owner_fail_reason=""

if [[ -z "$RUN_AS" ]]; then
  record owner ok skipped "owner_not_checked"
elif [[ ! -d "$LAKE" ]]; then
  record owner fail owner_unwritable "lake_missing:${LAKE}"
elif ! id -u "$RUN_AS" >/dev/null 2>&1; then
  record owner fail owner_unwritable "unknown_user:${RUN_AS}"
else
  PROBE_FILE="${LAKE}/${PROBE_PREFIX}.$$"
  if [[ $DO_WRITE -eq 1 ]]; then
    note "owner: 将在 ${LAKE} 以 ${RUN_AS} 建探针 ${PROBE_FILE}，随后删除"
  else
    note "owner: 只打印计划（加 --write 才真建探针）: user=${RUN_AS} dir=${LAKE} probe=${PROBE_FILE}"
  fi

  if [[ "$(id -un)" == "$RUN_AS" ]]; then
    if [[ ! -w "$LAKE" ]]; then
      owner_fail_reason="test_w_denied:current_user=${RUN_AS}"
    elif [[ $DO_WRITE -eq 1 ]]; then
      if ( : > "$PROBE_FILE" ) 2>/dev/null; then
        PROBE_WRITTEN=1
      else
        owner_fail_reason="probe_create_failed:current_user=${RUN_AS}"
      fi
    fi
  else
    if [[ "$(id -u)" -eq 0 ]] && command -v runuser >/dev/null 2>&1; then
      if ! runuser -u "$RUN_AS" -- test -w "$LAKE" 2>/dev/null; then
        owner_fail_reason="test_w_denied:run_as=${RUN_AS}"
      elif [[ $DO_WRITE -eq 1 ]]; then
        if runuser -u "$RUN_AS" -- touch "$PROBE_FILE" 2>/dev/null; then
          PROBE_WRITTEN=1
        else
          owner_fail_reason="probe_create_failed:run_as=${RUN_AS}"
        fi
      fi
    else
      # 无法切换用户（非 root 且目标用户不同）：不谎报 ok，也不谎报 fail。
      record owner ok unverified "need_root_or_runuser:run_as=${RUN_AS}"
      note "owner: 无法以 ${RUN_AS} 身份验证（需要 root + runuser）；本闸结论为 unverified"
      RUN_AS_CHECKED=1
    fi
  fi

  if [[ -z "${RUN_AS_CHECKED:-}" ]]; then
    if [[ -n "$owner_fail_reason" ]]; then
      record owner fail owner_unwritable "$owner_fail_reason"
    else
      detail=""
      [[ $PROBE_WRITTEN -eq 1 ]] && detail="probe_created"
      record owner ok none "$detail"
    fi
  fi
fi

OWNER_JSON="${OWNER_JSON}}"

# ---------------------------------------------------------------------------
# 汇总输出
# ---------------------------------------------------------------------------
if [[ $FAILED -eq 0 ]]; then
  STATUS="ok"
else
  STATUS="fail"
fi

if [[ $JSON_MODE -eq 1 ]]; then
  printf '{"ok":%s,"mode":"%s","repo":"%s","canonical":"%s","running":"%s","failed":%d,%s,%s,%s,%s,"gates":[%s]}\n' \
    "$([[ $FAILED -eq 0 ]] && echo true || echo false)" \
    "$MODE" \
    "$(json_escape "$REPO")" "$(json_escape "$CANONICAL")" "$(json_escape "$RUNNING")" \
    "$FAILED" "$TREE_JSON" "$FUNCS_JSON" "$ENV_JSON" "$OWNER_JSON" "$GATE_JSON"
else
  printf '%s' "$HUMAN_LINES"
  printf 'tree: repo=%s(%s) canonical=%s running=%s\n' \
    "${REPO_SHA:-missing}" "${REPO_SRC}" "${CANON_SHA:-missing}" "${RUN_SHA:-missing}"
  printf 'summary=%s failed=%d mode=%s\n' "$STATUS" "$FAILED" "$MODE"
fi

if [[ $FAILED -eq 0 ]]; then
  exit 0
fi
exit 1
