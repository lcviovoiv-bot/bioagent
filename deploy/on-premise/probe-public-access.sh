#!/usr/bin/env bash
# ============================================================
# 公网可达性诊断 —— 判断这台机器能否被域名直接访问到
# 适用：Ubuntu / Debian / CentOS，也可在 Windows 的 Git Bash 里跑（部分探测会跳过）
# 用法：bash probe-public-access.sh
# ============================================================
set -uo pipefail

say() { printf '\033[36m%s\033[0m\n' "== $*"; }
ok()  { printf '\033[32m  [OK]\033[0m %s\n' "$*"; }
bad() { printf '\033[31m  [!!]\033[0m %s\n' "$*"; }

say "1/4 本机网卡 IPv4 地址"
if command -v ip >/dev/null 2>&1; then
  ip -4 addr | grep -E 'inet ' | awk '{print "      " $2 "  (" $NF ")"}'
else
  ipconfig 2>/dev/null | grep -iE 'IPv4|IPv6' | sed 's/^/      /'
fi

say "2/4 出口公网 IP（多源交叉确认）"
EGRESS=""
for svc in https://api.ipify.org https://ipv4.icanhazip.com http://myip.ipip.net; do
  v="$(curl -s --max-time 8 "$svc" 2>/dev/null | tr -d '\r\n' | head -c 120)"
  [ -n "$v" ] && { echo "      ${svc} -> ${v}"; [ -z "$EGRESS" ] && EGRESS="$(echo "$v" | grep -oE '([0-9]{1,3}\.){3}[0-9]{1,3}' | head -1)"; }
done
[ -z "$EGRESS" ] && EGRESS="$(curl -s --max-time 8 https://api.ipify.org 2>/dev/null | tr -d '\r\n')"
echo "      >>> 出口 IP = ${EGRESS:-未取到（可能离线或需代理）}"

say "3/4 CGNAT / 私网地址判定"
if [ -n "$EGRESS" ]; then
  case "$EGRESS" in
    10.*)                                     bad "出口 IP 属 10.0.0.0/8 私网 -> 在 NAT 之后，外部无法主动连入" ;;
    192.168.*)                                bad "出口 IP 属 192.168.0.0/16 私网 -> 在 NAT 之后" ;;
    172.1[6-9].*|172.2[0-9].*|172.3[0-1].*)   bad "出口 IP 属 172.16.0.0/12 私网 -> 在 NAT 之后" ;;
    100.6[4-9].*|100.[7-9][0-9].*|100.1[0-1][0-9].*|100.12[0-7].*)
                                              bad "出口 IP 属 100.64.0.0/10 -> 运营商级 NAT (CGNAT)，典型 4G/5G CPE 特征，外部完全无法连入" ;;
    127.*|169.254.*)                          bad "无效/链路本地地址" ;;
    *)                                        ok  "出口 IP ${EGRESS} 看起来是公网地址 -> 再验证第 4 步端口是否放行" ;;
  esac
else
  echo "      跳过判定"
fi

say "4/4 IPv6 与入站端口提示"
v6="$(curl -s --max-time 8 https://api64.ipify.org 2>/dev/null | tr -d '\r\n')"
if [ -n "$v6" ] && echo "$v6" | grep -q ':'; then
  ok "检测到公网 IPv6: ${v6} —— 若用户侧也支持 IPv6，可尝试 AAAA 直连（需 CPE 放行 IPv6 入站）"
else
  echo "      未检测到可用 IPv6"
fi
echo
echo "      入站 80/443 是否被封，请在本机临时起服务后用手机流量访问验证："
echo "        python3 -m http.server 8080        # 或用任意服务占用端口"
echo "        然后用手机(关闭WiFi、走蜂窝网络) 访问 http://${EGRESS:-<出口IP>}:8080"
echo "        连不上 => 运营商封锁入站，必须走隧道或云服务器方案"
echo

say "结论指引"
cat <<'TIP'
      CGNAT / 入站被封
          -> 隧道方案（cloudflared / frp）或 云服务器做前端；详见 BioGenius-部署规划-物理机与云服务器.md
      有公网 IP 且入站可达
          -> 可做 DDNS + Nginx + HTTPS；但域名对外服务仍需按规完成 ICP 备案，
             且备案需由有接入资质的服务商提交（家庭/移动宽带通常不满足）
TIP
