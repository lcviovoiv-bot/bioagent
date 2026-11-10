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
#   - DATABASE_URL that Prisma would resolve to prisma/prisma/dev.db
#   - BIOGENIUS_GATEWAY_HOST other than 127.0.0.1
#
# Warns, and still exits 0, when BIOGENIUS_A1_KERNEL is not 0/false/off and
# the kernel URL plus a token of at least 32 characters are missing. The
# BIOGENIUS_A1_CHAT_URL/TOKEN pair counts only when the kernel-specific pair
# is empty. The app defaults the kernel on and does not fall back to the
# plan dialogue.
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

  local node_env="" database_url="" work_roots="" allow_stub=""
  local sms_sandbox="" sms_provider="" payment_sandbox="" gateway_host=""
  local control_proxy=""
  local kernel_flag="" kernel_url="" kernel_token="" chat_url="" chat_token=""
  local -a windows_keys=()
  local line key val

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

    case "${key}" in
      NODE_ENV) node_env="${val}" ;;
      DATABASE_URL) database_url="${val}" ;;
      BIOGENIUS_WORK_DIR_ROOTS) work_roots="${val}" ;;
      BIOGENIUS_ALLOW_STUB_PRODUCTION) allow_stub="${val}" ;;
      SMS_SANDBOX) sms_sandbox="${val}" ;;
      SMS_PROVIDER) sms_provider="${val}" ;;
      PAYMENT_SANDBOX) payment_sandbox="${val}" ;;
      BIOGENIUS_GATEWAY_HOST) gateway_host="${val}" ;;
      BIOGENIUS_CONTROL_PROXY) control_proxy="${val}" ;;
      BIOGENIUS_A1_KERNEL) kernel_flag="${val}" ;;
      BIOGENIUS_A1_KERNEL_URL) kernel_url="${val}" ;;
      BIOGENIUS_A1_KERNEL_TOKEN) kernel_token="${val}" ;;
      BIOGENIUS_A1_CHAT_URL) chat_url="${val}" ;;
      BIOGENIUS_A1_CHAT_TOKEN) chat_token="${val}" ;;
    esac

    if [[ "${val}" == *\\* ]] || [[ "${val}" =~ (^|[^A-Za-z])[A-Za-z]:[/\\] ]]; then
      windows_keys+=("${key}")
    fi
  done < "${file}"

  local effective="${force}"
  if [[ -z "${effective}" ]]; then
    effective="${node_env}"
  fi
  if [[ "${effective}" != "production" ]]; then
    echo "[preflight] NODE_ENV=${effective:-unset}，不是 production，跳过门禁 (${file})"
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

  # Warning only: a missing kernel endpoint must not block deploy. The app
  # defaults BIOGENIUS_A1_KERNEL on and will not fall back to the plan dialogue.
  local kernel_flag_lc="${kernel_flag,,}"
  if [[ "${kernel_flag_lc}" != "0" && "${kernel_flag_lc}" != "false" && "${kernel_flag_lc}" != "off" ]]; then
    local endpoint_url="${kernel_url}" endpoint_token="${kernel_token}"
    if [[ -z "${endpoint_url}" ]]; then endpoint_url="${chat_url}"; fi
    if [[ -z "${endpoint_token}" ]]; then endpoint_token="${chat_token}"; fi
    if [[ -z "${endpoint_url}" || ${#endpoint_token} -lt 32 ]]; then
      echo "[preflight] 警告：BIOGENIUS_A1_KERNEL 默认走上游内核，但 BIOGENIUS_A1_KERNEL_URL/TOKEN（或 BIOGENIUS_A1_CHAT_URL/TOKEN 回退）不是可用的内核地址（需要 URL，且令牌至少 32 字符）。未配置时不会改走计划对话：只配了较短的 CHAT 令牌时改用 TypeScript 严格循环，两者都没有则对话报 a1_kernel_configuration_unavailable。请在 biogenius.env 写上内核地址和令牌。deploy/a1-kernel/a1-kernel.service 仍是草稿；内核路径需要正在运行的 a1-kernel-proto.service（或已安装的正式单元）。" >&2
    fi
  fi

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
