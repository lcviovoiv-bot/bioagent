#!/usr/bin/env bash
# Production guards for /opt/biogenius/biogenius.env.
#
#   preflight-env.sh <env-file> [production]
#
# The second argument forces the gates. install.sh and deploy.sh pass
# "production" because biogenius.service sets NODE_ENV=production even when
# the file omits it. A manual run against a non-production file skips the
# gates.
#
# Fails when a production env has any of:
#   - a Windows path (drive letter or backslash), including BIOGENIUS_WORK_DIR_ROOTS
#   - BIOGENIUS_WORK_DIR_ROOTS missing /opt/biogenius/app/blobs
#   - BIOGENIUS_ALLOW_STUB_PRODUCTION=1
#   - SMS_SANDBOX other than 0, or SMS_PROVIDER other than tencent
#   - PAYMENT_SANDBOX=1
#   - PAYMENT_NOTIFY_SECRET missing or shared with object-store uploads, or any
#     value equal to a seeded demo/admin password or the development fallback
#   - a production SQLite file that still contains the demo user or an admin
#     row whose password hash is the seeded default
#   - DATABASE_URL that Prisma would resolve to prisma/prisma/dev.db
#   - BIOGENIUS_GATEWAY_HOST other than 127.0.0.1
#
# Safe to source: defines preflight_production_env and does not run it.
set -euo pipefail

preflight_production_env() {
  local file="${1:-}"
  local force="${2:-}"
  if [[ -z "${file}" || ! -f "${file}" ]]; then
    echo "[preflight] 环境文件不存在: ${file:-<empty>}" >&2
    return 1
  fi

  local node_env="" app_env="" biogenius_env="" bioagent_env=""
  local database_url="" work_roots="" allow_stub=""
  local sms_sandbox="" sms_provider="" payment_sandbox="" gateway_host=""
  local control_proxy="" payment_notify_secret="" object_store_upload_secret=""
  local kernel_flag="" kernel_url="" kernel_token="" chat_url="" chat_token=""
  local -a windows_keys=()
  local -a default_secret_keys=()
  local line key val trimmed

  while IFS= read -r line || [[ -n "${line}" ]]; do
    line="${line%$'\r'}"
    [[ "${line}" =~ ^[[:space:]]*# ]] && continue
    [[ "${line}" =~ ^[[:space:]]*$ ]] && continue
    line="${line#"${line%%[![:space:]]*}"}"
    [[ "${line}" == export[[:space:]]* ]] && line="${line#export }"
    line="${line#"${line%%[![:space:]]*}"}"
    [[ "${line}" == *=* ]] || continue
    key="${line%%=*}"
    key="${key%"${key##*[![:space:]]}"}"
    val="${line#*=}"
    val="${val#"${val%%[![:space:]]*}"}"
    val="${val%"${val##*[![:space:]]}"}"
    if [[ "${val}" == \"*\" && "${val}" == *\" ]]; then
      val="${val:1:${#val}-2}"
    elif [[ "${val}" == \'*\' && "${val}" == *\' ]]; then
      val="${val:1:${#val}-2}"
    fi
    trimmed="${val#"${val%%[![:space:]]*}"}"
    trimmed="${trimmed%"${trimmed##*[![:space:]]}"}"

    case "${key}" in
      NODE_ENV) node_env="${val}" ;;
      APP_ENV) app_env="${val}" ;;
      BIOGENIUS_ENV) biogenius_env="${val}" ;;
      BIOAGENT_ENV) bioagent_env="${val}" ;;
      DATABASE_URL) database_url="${val}" ;;
      BIOGENIUS_WORK_DIR_ROOTS) work_roots="${val}" ;;
      BIOGENIUS_ALLOW_STUB_PRODUCTION) allow_stub="${val}" ;;
      SMS_SANDBOX) sms_sandbox="${val}" ;;
      SMS_PROVIDER) sms_provider="${val}" ;;
      PAYMENT_SANDBOX) payment_sandbox="${val}" ;;
      PAYMENT_NOTIFY_SECRET) payment_notify_secret="${trimmed}" ;;
      OBJECT_STORE_UPLOAD_SECRET) object_store_upload_secret="${trimmed}" ;;
      BIOGENIUS_GATEWAY_HOST) gateway_host="${val}" ;;
      BIOGENIUS_CONTROL_PROXY) control_proxy="${val}" ;;
      BIOGENIUS_A1_KERNEL) kernel_flag="${val}" ;;
      BIOGENIUS_A1_KERNEL_URL) kernel_url="${val}" ;;
      BIOGENIUS_A1_KERNEL_TOKEN) kernel_token="${val}" ;;
      BIOGENIUS_A1_CHAT_URL) chat_url="${val}" ;;
      BIOGENIUS_A1_CHAT_TOKEN) chat_token="${val}" ;;
    esac

    case "${trimmed}" in
      admin123|demo1234|biogenius-dev-pay-notify)
        default_secret_keys+=("${key}")
        ;;
    esac

    if [[ "${val}" == *\\* ]] || [[ "${val}" =~ (^|[^A-Za-z])[A-Za-z]:[/\\] ]]; then
      windows_keys+=("${key}")
    fi
  done < "${file}"

  if [[ "${force}" != "production" && "${node_env}" != "production" && "${app_env}" != "production" &&
        "${biogenius_env}" != "production" && "${bioagent_env}" != "production" ]]; then
    echo "[preflight] 非生产环境，跳过生产门禁 (${file})"
    return 0
  fi

  local fail=0
  local provider_lc="${sms_provider,,}"

  local blobs_root="/opt/biogenius/app/blobs"
  local root_part rest roots_ok=0
  if [[ -z "${work_roots}" ]]; then
    echo "[preflight] BIOGENIUS_WORK_DIR_ROOTS 未设置。生产必须包含 Linux 路径 ${blobs_root}。Windows 路径（D:\\...）会让所有 BioGenius 作业失败。" >&2
    fail=$((fail + 1))
  else
    rest="${work_roots}:"
    while [[ "${rest}" == *:* ]]; do
      root_part="${rest%%:*}"
      rest="${rest#*:}"
      root_part="${root_part#"${root_part%%[![:space:]]*}"}"
      root_part="${root_part%"${root_part##*[![:space:]]}"}"
      root_part="${root_part%/}"
      [[ -z "${root_part}" ]] && continue
      if [[ "${root_part}" == *\\* ]] || [[ "${root_part}" =~ (^|[^A-Za-z])[A-Za-z]:[/\\] ]] || [[ "${root_part}" != /* ]]; then
        echo "[preflight] BIOGENIUS_WORK_DIR_ROOTS 含非 Linux 绝对路径: ${root_part}" >&2
        fail=$((fail + 1))
      fi
      [[ "${root_part}" == "${blobs_root}" ]] && roots_ok=1
    done
    if [[ "${roots_ok}" -ne 1 ]]; then
      echo "[preflight] BIOGENIUS_WORK_DIR_ROOTS 必须包含 ${blobs_root}（当前作业目录在 app/blobs 下）。" >&2
      fail=$((fail + 1))
    fi
  fi

  if [[ "${#windows_keys[@]}" -gt 0 ]]; then
    local win_key
    for win_key in "${windows_keys[@]}"; do
      [[ "${win_key}" == "BIOGENIUS_WORK_DIR_ROOTS" ]] && continue
      echo "[preflight] ${win_key} 的值像 Windows 路径（盘符或反斜杠）。这台机器只接受 Linux 路径。" >&2
      fail=$((fail + 1))
    done
  fi

  if [[ "${allow_stub}" == "1" ]]; then
    echo "[preflight] BIOGENIUS_ALLOW_STUB_PRODUCTION=1 会放行未接线的 stub/hybrid 流水线（tme-immune）。生产保持未设置或 0。" >&2
    fail=$((fail + 1))
  fi

  if [[ -z "${sms_sandbox}" ]]; then
    echo "[preflight] SMS_SANDBOX 未设置。缺省即沙箱，验证码会回到 API 响应里，找回密码即可接管账号。生产必须是 0。" >&2
    fail=$((fail + 1))
  elif [[ "${sms_sandbox}" != "0" ]]; then
    echo "[preflight] SMS_SANDBOX=${sms_sandbox}：沙箱把验证码返回给调用方，可通过找回密码接管账号。生产必须是 0。" >&2
    fail=$((fail + 1))
  fi

  if [[ -z "${provider_lc}" || "${provider_lc}" == "sandbox" ]]; then
    echo "[preflight] SMS_PROVIDER=${sms_provider:-unset}。sandbox（含缺省）即使 SMS_SANDBOX=0 也会把验证码放进响应。本部署设为 tencent。" >&2
    fail=$((fail + 1))
  elif [[ "${provider_lc}" != "tencent" ]]; then
    echo "[preflight] SMS_PROVIDER=${sms_provider}。本部署生产通道是 tencent。凭据未就绪时保持 tencent，并把 SMS_REQUIRED 设为 0（注册/重置返回 503，不回显验证码）。" >&2
    fail=$((fail + 1))
  fi

  if [[ "${payment_sandbox}" == "1" ]]; then
    echo "[preflight] PAYMENT_SANDBOX=1 会给钱包记入虚假充值。生产必须是 0。systemd unit 固定 NODE_ENV=production，这台机器不能当支付演示。" >&2
    fail=$((fail + 1))
  fi

  if [[ "${#default_secret_keys[@]}" -gt 0 ]]; then
    local secret_key
    for secret_key in "${default_secret_keys[@]}"; do
      echo "[preflight] ${secret_key} 使用了仓库种子里的默认口令，或开发用的支付回调密钥。生产必须换成单独生成的值。登录接口也会拒绝这些口令。" >&2
      fail=$((fail + 1))
    done
  fi

  if [[ -z "${payment_notify_secret}" ]]; then
    echo "[preflight] PAYMENT_NOTIFY_SECRET 未设置。生产不能依赖代码里的开发回调密钥，回调验签会直接失败。" >&2
    fail=$((fail + 1))
  elif [[ "${payment_notify_secret}" == "${object_store_upload_secret}" ]]; then
    echo "[preflight] PAYMENT_NOTIFY_SECRET 必须独立于 OBJECT_STORE_UPLOAD_SECRET。" >&2
    fail=$((fail + 1))
  fi

  local demo_db=""
  case "${database_url}" in
    file:./dev.db|file:dev.db)
      if [[ -f "${PWD}/prisma/dev.db" ]]; then
        demo_db="${PWD}/prisma/dev.db"
      elif [[ -f "/opt/biogenius/app/prisma/dev.db" ]]; then
        demo_db="/opt/biogenius/app/prisma/dev.db"
      fi
      ;;
    file:/*)
      demo_db="${database_url#file:}"
      ;;
  esac
  if [[ -n "${demo_db}" && -f "${demo_db}" ]]; then
    if ! command -v python3 >/dev/null 2>&1; then
      echo "[preflight] 生产库 ${demo_db} 存在，但没有 python3，无法确认演示用户和默认管理员口令已清除。" >&2
      fail=$((fail + 1))
    elif ! python3 - "${demo_db}" <<'PY'
import hashlib, sqlite3, sys
from pathlib import Path
con = sqlite3.connect(Path(sys.argv[1]).resolve().as_uri() + "?mode=ro", uri=True)
def has_table(name: str) -> bool:
    return con.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?", (name,)).fetchone() is not None
fail = 0
if has_table("User"):
    n = con.execute(
        "SELECT COUNT(*) FROM User WHERE id=? OR replace(replace(replace(phone, '-', ''), ' ', ''), char(9), '') IN (?,?)",
        ("user-demo", "13800138000", "13800000000"),
    ).fetchone()[0]
    if n:
        print(f"[preflight] 生产库含 {n} 个演示用户（user-demo 或保留手机号）。先停用或改掉该账号再发布。", file=sys.stderr)
        fail += 1
if has_table("AdminUser"):
    for username, stored in con.execute("SELECT username, passwordHash FROM AdminUser"):
        if not isinstance(stored, str) or ":" not in stored:
            continue
        salt, hashhex = stored.split(":", 1)
        try:
            expected = bytes.fromhex(hashhex)
        except ValueError:
            continue
        if not expected:
            continue
        actual = hashlib.scrypt(b"admin123", salt=salt.encode(), n=16384, r=8, p=1, dklen=len(expected))
        if actual == expected:
            print(f"[preflight] 管理员 {username} 的口令仍是种子默认值。生产登录会拒绝，请先改掉再发布。", file=sys.stderr)
            fail += 1
sys.exit(1 if fail else 0)
PY
    then
      fail=$((fail + 1))
    fi
  fi

  case "${database_url}" in
    "file:./dev.db" | "file:/opt/biogenius/app/prisma/dev.db")
      ;;
    "file:./prisma/dev.db")
      echo "[preflight] DATABASE_URL=file:./prisma/dev.db 会解析到 prisma/prisma/dev.db（相对 prisma/schema.prisma）。改为 file:./dev.db，对应磁盘文件 app/prisma/dev.db。" >&2
      fail=$((fail + 1))
      ;;
    file:/*)
      if [[ "${database_url}" == *prisma/prisma* ]]; then
        echo "[preflight] DATABASE_URL=${database_url} 落在 prisma/prisma/ 下。Prisma 相对 schema 目录解析，应使用 file:./dev.db（app/prisma/dev.db）。" >&2
        fail=$((fail + 1))
      elif [[ "${database_url}" != *"/prisma/dev.db" ]]; then
        echo "[preflight] DATABASE_URL=${database_url} 不是 app/prisma/dev.db。使用 file:./dev.db。" >&2
        fail=$((fail + 1))
      fi
      ;;
    "")
      echo "[preflight] DATABASE_URL 未设置。使用 file:./dev.db（Prisma 相对 schema 目录解析为 app/prisma/dev.db）。" >&2
      fail=$((fail + 1))
      ;;
    *)
      echo "[preflight] DATABASE_URL=${database_url} 不正确。使用 file:./dev.db，不要用 file:./prisma/dev.db。" >&2
      fail=$((fail + 1))
      ;;
  esac

  if [[ -n "${gateway_host}" && "${gateway_host}" != "127.0.0.1" ]]; then
    echo "[preflight] BIOGENIUS_GATEWAY_HOST=${gateway_host}。网关只能监听 127.0.0.1，不能是 0.0.0.0。" >&2
    fail=$((fail + 1))
  fi

  if [[ "${control_proxy}" == "1" ]]; then
    echo "[preflight] 警告：BIOGENIUS_CONTROL_PROXY=1 会要求本机 biogeniusd。这台腾讯云部署应保持 0。" >&2
  fi

  # Validate basic endpoint shape only when the app explicitly selects the kernel.
  case "${kernel_flag,,}" in
    upstream|1|true|biomni-a1-upstream)
      local endpoint_url="${kernel_url:-${chat_url}}" endpoint_token="${kernel_token:-${chat_token}}"
      if [[ ! "${endpoint_url,,}" =~ ^https?://[^/?#[:space:]]+ || ${#endpoint_token} -lt 32 ]]; then
        echo "[preflight] 警告：已显式启用 A1 内核。请检查内核 HTTP(S) 地址和至少 32 个字符的令牌。" >&2
      fi
      ;;
  esac

  if [[ "${fail}" -gt 0 ]]; then
    echo "[preflight] 未通过（${fail} 项）: ${file}" >&2
    return 1
  fi
  echo "[preflight] 通过 ${file}"
  return 0
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  preflight_production_env "${1:-}" "${2:-}"
fi
