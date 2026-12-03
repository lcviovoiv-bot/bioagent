#!/usr/bin/env bash
# DRAFT — healthcheck for the formal A1 upstream-kernel unit.
#
# Proves the route is alive WITHOUT spending model tokens:
#   1. GET /healthz                 must be 200 with {"status":"ok","kernel":"upstream"}
#   2. GET turn/<unknown> + bearer  must be 404 kernel_turn_not_found
#                                   (auth accepted + route wired; no turn created)
#   3. GET turn/<unknown> no bearer must be 401 unauthorized
#   4. systemctl is-active <unit>   optional (skipped when systemd is absent)
#
# Plus two READ-ONLY science probes (added for the A1 science-stack alignment):
#   5. data lake 完整性 —— 调 deploy/gcp-a1/data-lake-probe.sh，要求 mounted:true。
#      mounted = 根存在 + .manifest.sha256 存在 + 抽查 sha256sum -c 通过 + 文件数吻合；
#      "目录存在" 不算 mounted。
#   6. 沙箱后端 —— bwrap 可执行 + BIOMNI_SANDBOX_CGROUP_ROOT 满足 _cgroup_root 的三个条件
#      （属主 uid、group/other 不可写、subtree_control 含 cpu memory pids）。
#
# Exit codes: 0 healthy, 1 unhealthy, 2 configuration problem.
# Output: one JSON line on stdout (journald friendly); never prints the token.
#
# Usage:
#   BIOMNI_A1_KERNEL_PORT=18796 BIOMNI_A1_KERNEL_TOKEN=... deploy/a1-kernel/healthcheck-a1-kernel.sh
#   deploy/a1-kernel/healthcheck-a1-kernel.sh --token-file /etc/biomni-worker/a1-kernel.env
#   deploy/a1-kernel/healthcheck-a1-kernel.sh --skip-systemd
#   deploy/a1-kernel/healthcheck-a1-kernel.sh --skip-science    # 只验 HTTP 面（老行为）
set -u

BASE_URL="${BIOMNI_A1_KERNEL_BASE_URL:-http://127.0.0.1:${BIOMNI_A1_KERNEL_PORT:-18796}}"
TOKEN="${BIOMNI_A1_KERNEL_TOKEN:-}"
TIMEOUT="${A1_KERNEL_HEALTHCHECK_TIMEOUT:-5}"
UNIT="${A1_KERNEL_HEALTHCHECK_UNIT:-a1-kernel.service}"
CHECK_SYSTEMD=1
CHECK_SCIENCE=1
TOKEN_FILE=""

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

while [[ $# -gt 0 ]]; do
  case "$1" in
    --token-file) [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--token-file"}'; exit 2; }; TOKEN_FILE="$2"; shift 2 ;;
    --skip-systemd) CHECK_SYSTEMD=0; shift ;;
    --skip-science) CHECK_SCIENCE=0; shift ;;
    --timeout) [[ $# -ge 2 ]] || { echo '{"status":"error","reason":"missing_argument","arg":"--timeout"}'; exit 2; }; TIMEOUT="$2"; shift 2 ;;
    # 帮助 = 文件头注释块（第 1 行 shebang 之后到 `set -u` 之前），不写死行号，
    # 免得以后改注释就漏出代码。
    -h|--help) awk 'NR > 1 && $0 == "set -u" { exit } NR > 1 { print }' "$0"; exit 0 ;;
    *) echo "{\"status\":\"error\",\"reason\":\"unknown_argument\",\"arg\":\"$1\"}"; exit 2 ;;
  esac
done

if [[ -z "$TOKEN" && -n "$TOKEN_FILE" ]]; then
  # The env file is KEY=VALUE; only read the token line, never echo the file.
  TOKEN="$(grep -E '^BIOMNI_A1_KERNEL_TOKEN=' "$TOKEN_FILE" 2>/dev/null | tail -n 1 | cut -d= -f2- | tr -d '"' | tr -d '\r')"
fi
if [[ -z "$TOKEN" ]]; then
  echo '{"status":"error","reason":"kernel_token_missing"}'
  exit 2
fi
if ! command -v curl >/dev/null 2>&1; then
  echo '{"status":"error","reason":"curl_missing"}'
  exit 2
fi

tmp_body="$(mktemp "${TMPDIR:-/tmp}/a1-kernel-healthcheck.XXXXXX")" || exit 2
lake_out="$(mktemp "${TMPDIR:-/tmp}/a1-kernel-lake.XXXXXX")" || exit 2
# 清理失败绝不能改写退出码（0/1/2 是本脚本的契约）。
trap 'rc=$?; rm -f "$tmp_body" "$lake_out" 2>/dev/null || :; exit $rc' EXIT

request() {
  # $1 method, $2 path, rest: extra curl args
  local method="$1" path="$2"; shift 2
  curl -sS -o "$tmp_body" -w '%{http_code}' --max-time "$TIMEOUT" -X "$method" "$@" "${BASE_URL}${path}" 2>/dev/null
}

fail() {
  echo "{\"status\":\"unhealthy\",\"reason\":\"$1\",\"detail\":\"$2\",\"baseUrl\":\"${BASE_URL}\"}"
  exit 1
}

# 1. public liveness
code="$(request GET /healthz)" || fail "healthz_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "200" ]] || fail "healthz_status" "$code"
grep -q '"status":"ok"' <<<"$body" || fail "healthz_body" "status_not_ok"
grep -q '"kernel":"upstream"' <<<"$body" || fail "healthz_body" "kernel_not_upstream"

# 2. authenticated route (unknown turn id is a pure lookup, never a turn)
code="$(request GET /v1/chat/a1/kernel/turn/__healthcheck__ -H "Authorization: Bearer ${TOKEN}")" \
  || fail "turn_route_unreachable" "curl_error"
body="$(cat "$tmp_body")"
[[ "$code" == "404" ]] || fail "turn_route_status" "$code"
grep -q '"code":"kernel_turn_not_found"' <<<"$body" || fail "turn_route_body" "unexpected_body"

# 3. auth boundary: same route without the bearer must be 401
code="$(request GET /v1/chat/a1/kernel/turn/__healthcheck__)" || fail "turn_route_unreachable" "curl_error"
[[ "$code" == "401" ]] || fail "auth_boundary" "$code"

# 4. process supervision (optional: not every host runs this unit)
if [[ "$CHECK_SYSTEMD" == "1" ]] && command -v systemctl >/dev/null 2>&1; then
  state="$(systemctl is-active "$UNIT" 2>/dev/null || true)"
  if [[ -n "$state" && "$state" != "active" && "$state" != "unknown" ]]; then
    fail "unit_not_active" "$state"
  fi
fi

# ---------------------------------------------------------------- science probes
LAKE_MOUNTED="false"
LAKE_FILES="0"
SANDBOX_OK="true"
SANDBOX_DETAIL="ok"
CG_ROOT=""
SCIENCE_JSON=""

if [[ "$CHECK_SCIENCE" == "1" ]]; then
  # 5. data lake（只读）：复用 data-lake-probe.sh，避免出现第二套 "mounted" 定义。
  probe="${SCRIPT_DIR}/../gcp-a1/data-lake-probe.sh"
  if [[ ! -f "$probe" ]]; then
    echo "{\"status\":\"error\",\"reason\":\"data_lake_probe_missing\",\"detail\":\"${probe}\",\"baseUrl\":\"${BASE_URL}\"}"
    exit 2
  fi
  # probe 在 mounted=false 时故意 exit 1；这里要的是它输出的 JSON，不是它的退出码。
  lake_json="$(bash "$probe" --out "$lake_out" 2>/dev/null || true)"
  if [[ -z "$lake_json" ]]; then
    fail "data_lake_probe_no_output" "probe_crashed"
  fi
  if grep -q '"mounted":true' <<<"$lake_json"; then
    LAKE_MOUNTED="true"
  fi
  LAKE_FILES="$(sed -n 's/.*"files":\([0-9]\+\).*/\1/p' <<<"$lake_json" | head -n 1)"
  [[ -z "$LAKE_FILES" ]] && LAKE_FILES="0"
  if [[ "$LAKE_MOUNTED" != "true" ]]; then
    lake_reason="$(sed -n 's/.*"reason":"\([a-z_]*\)".*/\1/p' <<<"$lake_json" | head -n 1)"
    fail "data_lake_not_mounted" "${lake_reason:-unknown}"
  fi

  # 6. 沙箱后端（只读）：bwrap 可执行 + cgroup 委派的三个条件。
  bwrap_path="$(command -v bwrap 2>/dev/null || true)"
  if [[ -z "$bwrap_path" ]]; then
    SANDBOX_OK="false"; SANDBOX_DETAIL="bwrap_missing"
  elif [[ ! -x "$bwrap_path" ]]; then
    SANDBOX_OK="false"; SANDBOX_DETAIL="bwrap_not_executable"
  fi

  # 默认取本 unit 自己的委派子树（跨 slice 的全局子树在内核层无法加入，见
  # deploy/gcp-a1/setup-a1-cgroup.sh 文件头；AI02 在 GCP systemd 249 上实测）。
  CG_ROOT="${BIOMNI_SANDBOX_CGROUP_ROOT:-/sys/fs/cgroup/system.slice/a1-kernel.service/sandbox}"
  if [[ "$SANDBOX_OK" == "true" && ! -d "$CG_ROOT" ]]; then
    SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_root_missing"
  fi

  if [[ "$SANDBOX_OK" == "true" ]]; then
    # 条件 1: 属主 uid。本脚本常以 root 跑，而 kernel 以 worker 用户跑，所以期望 uid
    # 优先取 A1_KERNEL_RUN_USER；两者都缺且本进程是 root 时跳过该项，避免把
    # "root 做体检" 误判成 "cgroup 委派坏了"。
    expected_uid=""
    if [[ -n "${A1_KERNEL_RUN_USER:-}" ]]; then
      expected_uid="$(id -u "$A1_KERNEL_RUN_USER" 2>/dev/null || true)"
    fi
    owner_uid="$(stat -c %u "$CG_ROOT" 2>/dev/null || true)"
    if [[ -n "$expected_uid" && -n "$owner_uid" && "$owner_uid" != "$expected_uid" ]]; then
      SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_owner_uid_${owner_uid}_expected_${expected_uid}"
    elif [[ -z "$expected_uid" && "$(id -u)" != "0" && -n "$owner_uid" && "$owner_uid" != "$(id -u)" ]]; then
      SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_owner_uid_${owner_uid}_expected_$(id -u)"
    fi
  fi

  if [[ "$SANDBOX_OK" == "true" ]]; then
    # 条件 2: group/other 不可写（权限位不得含 2/3/6/7）
    mode="$(stat -c %a "$CG_ROOT" 2>/dev/null || true)"
    if [[ -n "$mode" ]]; then
      m3="${mode: -3}"
      [[ "$m3" =~ ^[0-7]{3}$ ]] || m3="000"
      case "${m3:1:1}" in
        2|3|6|7) SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_group_writable_${mode}" ;;
      esac
      if [[ "$SANDBOX_OK" == "true" ]]; then
        case "${m3:2:1}" in
          2|3|6|7) SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_other_writable_${mode}" ;;
        esac
      fi
    fi
  fi

  if [[ "$SANDBOX_OK" == "true" ]]; then
    # 条件 3: subtree_control 已开 cpu/memory/pids
    ctl_file="${CG_ROOT}/cgroup.subtree_control"
    if [[ ! -r "$ctl_file" ]]; then
      SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_subtree_control_unreadable"
    else
      ctl=" $(cat "$ctl_file" 2>/dev/null) "
      for c in cpu memory pids; do
        if [[ "$ctl" != *" ${c} "* ]]; then
          SANDBOX_OK="false"; SANDBOX_DETAIL="cgroup_subtree_control_missing_${c}"
          break
        fi
      done
    fi
  fi

  if [[ "$SANDBOX_OK" != "true" ]]; then
    fail "sandbox_backend_unhealthy" "$SANDBOX_DETAIL"
  fi

  SCIENCE_JSON=",\"dataLake\":{\"mounted\":${LAKE_MOUNTED},\"files\":${LAKE_FILES}},\"sandbox\":{\"ok\":${SANDBOX_OK},\"detail\":\"${SANDBOX_DETAIL}\",\"cgroupRoot\":\"${CG_ROOT}\"}"
fi

echo "{\"status\":\"ok\",\"healthz\":200,\"turnRoute\":404,\"authBoundary\":401,\"baseUrl\":\"${BASE_URL}\"${SCIENCE_JSON}}"
exit 0
