#!/usr/bin/env bash
# ============================================================
# 域名上线自检 —— 验证：解析是否生效 / 是否指向正确 IP / HTTP 与 HTTPS 是否可用 / 证书信息
# 用法：
#   bash check-domain.sh biogenius.online
#   bash check-domain.sh biogenius.online 1.2.3.4     # 同时校验是否指向指定公网 IP
# ============================================================
set -uo pipefail

DOMAIN="${1:-}"
EXPECT_IP="${2:-}"
[ -n "${DOMAIN}" ] || { echo "用法: bash check-domain.sh <域名> [期望的公网IP]"; exit 1; }

say() { printf '\033[36m%s\033[0m\n' "== $*"; }
ok()  { printf '\033[32m  [OK]\033[0m %s\n' "$*"; }
bad() { printf '\033[31m  [!!]\033[0m %s\n' "$*"; }
info(){ printf '       %s\n' "$*"; }

command -v nslookup >/dev/null || command -v dig >/dev/null || { bad "需要 nslookup 或 dig"; exit 1; }

DNS_SERVER="${DNS_SERVER:-119.29.29.29}"

# nslookup 输出第一段是「DNS 服务器自身」的地址，需要跳过，否则会误报成解析结果
lookup() {
  local name="$1"; local type="$2"
  if command -v dig >/dev/null 2>&1; then
    dig +short "@${DNS_SERVER}" "$name" "$type" 2>/dev/null | grep -v '^$'
    return
  fi
  case "$type" in
    NS) nslookup "-type=NS" "$name" "${DNS_SERVER}" 2>/dev/null \
          | sed -n 's/.*nameserver = //p' | tr -d '\r' | grep -v '^$' ;;
    A)  nslookup "$name" "${DNS_SERVER}" 2>/dev/null \
          | awk '/^Address|^地址[[:space:]]*:/{print $NF}' | tr -d '\r' | sed '1d' ;;
    *)  nslookup "-type=$type" "$name" "${DNS_SERVER}" 2>/dev/null ;;
  esac
}

# ---------- 1. NS 是否生效 ----------
say "1/5 域名 NS 托管状态"
NS="$(lookup "${DOMAIN}" NS)"
if [ -n "${NS}" ]; then
  ok "NS 已生效"; info "$(echo "${NS}" | tr '\n' ' ')"
else
  bad "查不到 NS —— 域名可能未完成实名认证（serverhold）或尚未生效"
fi

# ---------- 2. A 记录 ----------
say "2/5 A 记录解析"
for host in "${DOMAIN}" "www.${DOMAIN}"; do
  A="$(lookup "${host}" A)"
  if [ -n "${A}" ]; then ok "${host} -> $(echo "${A}" | tr '\n' ' ')"
  else bad "${host} 无 A 记录（还没添加，或尚未传播完成，通常 10 分钟内生效）"; fi
done

# ---------- 3. 是否指向期望 IP ----------
if [ -n "${EXPECT_IP}" ]; then
  say "3/5 校验是否指向 ${EXPECT_IP}"
  A="$(lookup "${DOMAIN}" A | head -1)"
  if [ "${A}" = "${EXPECT_IP}" ]; then ok "解析正确"; else bad "当前解析为 ${A:-无}，期望 ${EXPECT_IP}"; fi
else
  say "3/5 未指定期望 IP，跳过校验"
fi

# ---------- 4. HTTP / HTTPS ----------
say "4/5 服务可达性"
probe() {
  local url="$1"
  local code
  code="$(curl -s -o /dev/null -w '%{http_code}' -L --max-time 12 "${url}" 2>/dev/null)"
  if [ -n "${code}" ] && [ "${code}" != "000" ]; then ok "${url} -> HTTP ${code}"; else bad "${url} 不可达（请确认 Nginx 已启动、安全组放行 80/443）"; fi
}
probe "http://${DOMAIN}"
probe "https://${DOMAIN}"

# ---------- 5. 证书 ----------
say "5/5 HTTPS 证书信息"
CERT="$(echo | openssl s_client -connect "${DOMAIN}:443" -servername "${DOMAIN}" 2>/dev/null | openssl x509 -noout -subject -dates 2>/dev/null)"
if [ -n "${CERT}" ]; then
  ok "证书已签发"
  echo "${CERT}" | sed 's/^/       /'
else
  bad "未取到证书 —— 可执行： sudo certbot --nginx -d ${DOMAIN} -d www.${DOMAIN}"
fi

echo
say "提示：DNS 修改后通常 10 分钟内生效，个别地区最长 24 小时。"
