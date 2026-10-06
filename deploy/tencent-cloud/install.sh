#!/usr/bin/env bash
# ============================================================
# BioGenius - 腾讯云服务器初始化（Ubuntu 22.04 / 24.04）
# 用法: sudo bash install.sh
# 幂等：重复执行安全，不会覆盖已存在的 biogenius.env
# ============================================================
set -euo pipefail

APP_USER="biogenius"
APP_ROOT="/opt/biogenius"
APP_DIR="${APP_ROOT}/app"
CONF_DIR="${APP_ROOT}"
BACKUP_DIR="${APP_ROOT}/backups"
NODE_MAJOR="${NODE_MAJOR:-22}"
KIT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO="${REPO:-git@github.com:lcviovoiv-bot/BioGenius.git}"
BRANCH="${BRANCH:-main}"

log() { echo -e "\033[36m[install]\033[0m $*"; }
warn() { echo -e "\033[33m[warn]\033[0m $*"; }
die() { echo -e "\033[31m[error]\033[0m $*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || die "请用 sudo 运行：sudo bash install.sh"

# ---------- 1. 基础软件 ----------
log "安装基础软件 (git / nginx / sqlite3 / python3-venv / curl)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
# python3-venv：Plan/Execute 网关（biogenius-gateway.service）要建 venv。
apt-get install -y git nginx sqlite3 curl ca-certificates gnupg python3 python3-venv

# ---------- 2. Node 22 ----------
if command -v node >/dev/null 2>&1 && [ "$(node -v | cut -d. -f1 | tr -d v)" = "${NODE_MAJOR}" ]; then
  log "Node 已就绪: $(node -v)"
else
  log "安装 Node ${NODE_MAJOR}.x (NodeSource)"
  install -d /etc/apt/keyrings
  [ -f /etc/apt/keyrings/nodesource.gpg ] || \
    curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
      | gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
    > /etc/apt/sources.list.d/nodesource.list
  apt-get update -y
  apt-get install -y nodejs
  log "Node 安装完成: $(node -v) / npm $(npm -v)"
fi

# ---------- 2b. Swap 兜底（小内存机器必需） ----------
# 物理内存 <= 4GB 时自动创建 2GB swap：防止峰值时被 OOM Killer 杀掉进程。
MEM_TOTAL_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
SWAP_MB="${SWAP_MB:-2048}"
if [ "$(swapon --show 2>/dev/null | wc -l)" -gt 0 ]; then
  log "已存在 swap，跳过"
elif [ "${MEM_TOTAL_MB}" -le 4096 ]; then
  log "内存仅 ${MEM_TOTAL_MB}MB，创建 ${SWAP_MB}MB swap 作为兜底"
  if [ ! -f /swapfile ]; then
    fallocate -l "${SWAP_MB}M" /swapfile || dd if=/dev/zero of=/swapfile bs=1M count="${SWAP_MB}"
    chmod 600 /swapfile
    mkswap /swapfile >/dev/null
  fi
  swapon /swapfile || ln -sf /swapfile /etc/init.d/swapfile 2>/dev/null
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  # 小内存机器上尽量少用 swap，避免抖动
  sysctl -w vm.swappiness=10 >/dev/null
  grep -q 'vm.swappiness' /etc/sysctl.conf || echo 'vm.swappiness=10' >> /etc/sysctl.conf
  free -h | head -2
else
  log "内存 ${MEM_TOTAL_MB}MB 充足，无需 swap"
fi

# ---------- 3. 运行账号与目录 ----------
log "准备运行账号与目录"
id -u "${APP_USER}" >/dev/null 2>&1 || useradd --system --home "${APP_ROOT}" --shell /bin/bash "${APP_USER}"
mkdir -p "${APP_ROOT}" "${BACKUP_DIR}"
chown -R "${APP_USER}:${APP_USER}" "${APP_ROOT}"

# ---------- 4. systemd 单元 ----------
log "安装 systemd 单元（Next + Plan/Execute 网关）"
install_unit() {
  local src="$1" dest="$2"
  sed "s#__APP_DIR__#${APP_DIR}#g; s#__APP_USER__#${APP_USER}#g; s#__APP_ROOT__#${APP_ROOT}#g" \
    "${src}" > "${dest}"
}
install_unit "${KIT_DIR}/biogenius.service" /etc/systemd/system/biogenius.service
install_unit "${KIT_DIR}/biogenius-gateway.service" /etc/systemd/system/biogenius-gateway.service
systemctl daemon-reload
# 网关只监听 127.0.0.1（unit 写死 BIOGENIUS_GATEWAY_HOST）。代码或 token 未就绪时先 enable，不 start。
systemctl enable biogenius biogenius-gateway

# ---------- 5. Nginx 站点 ----------
# DOMAIN 环境变量：有备案完成的域名就填它，没有则保持 "_"（先用 IP 访问）
DOMAIN="${DOMAIN:-_}"
log "安装 Nginx 站点配置 (server_name=${DOMAIN})"
sed "s#__DOMAIN__#${DOMAIN}#g" "${KIT_DIR}/nginx-biogenius.conf" > /etc/nginx/sites-available/biogenius
ln -sf /etc/nginx/sites-available/biogenius /etc/nginx/sites-enabled/biogenius
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl enable nginx
systemctl reload nginx || systemctl start nginx

# ---------- 6. 部署脚本与备份脚本 ----------
log "安装 deploy.sh / backup-db.sh / preflight-env.sh"
install -m 0755 "${KIT_DIR}/deploy.sh" "${APP_ROOT}/deploy.sh"
install -m 0755 "${KIT_DIR}/backup-db.sh" "${APP_ROOT}/backup-db.sh"
install -m 0755 "${KIT_DIR}/preflight-env.sh" "${APP_ROOT}/preflight-env.sh"

# ---------- 7. 环境变量模板 ----------
# DATABASE_URL 用 file:./dev.db。Prisma 相对 prisma/schema.prisma 解析，
# 磁盘文件是 ${APP_DIR}/prisma/dev.db。file:./prisma/dev.db 会落到 prisma/prisma/dev.db。
if [ ! -f "${CONF_DIR}/biogenius.env" ]; then
  log "生成环境变量模板 ${CONF_DIR}/biogenius.env（来自 biogenius.env.example）"
  install -m 600 -o "${APP_USER}" -g "${APP_USER}" \
    "${KIT_DIR}/biogenius.env.example" "${CONF_DIR}/biogenius.env"
else
  warn "已存在 ${CONF_DIR}/biogenius.env，未覆盖"
fi

# biogenius.service 固定 NODE_ENV=production，所以无论文件里写没写都按生产门禁检查。
# shellcheck disable=SC1091
source "${KIT_DIR}/preflight-env.sh"
preflight_production_env "${CONF_DIR}/biogenius.env" production \
  || die "生产环境预检未通过。修正 ${CONF_DIR}/biogenius.env 后重跑 install.sh"

token_line="$(grep -E '^[[:space:]]*(export[[:space:]]+)?BIOGENIUS_GATEWAY_TOKEN[[:space:]]*=' "${CONF_DIR}/biogenius.env" | tail -n 1 || true)"
token_val="${token_line#*=}"
token_val="${token_val%\"}"
token_val="${token_val#\"}"
token_val="${token_val%\'}"
token_val="${token_val#\'}"
if [ -z "$(printf '%s' "${token_val}" | tr -d '[:space:]')" ]; then
  warn "BIOGENIUS_GATEWAY_TOKEN 仍为空。写入 ${CONF_DIR}/biogenius.env 后再 deploy，否则网关拒绝启动。"
  warn "生成：python3 -c \"import secrets; print(secrets.token_urlsafe(32))\""
fi

# ---------- 8. 每日备份 cron ----------
CRON_LINE="0 3 * * * ${APP_ROOT}/backup-db.sh >> ${APP_ROOT}/backups/cron.log 2>&1"
touch "${APP_ROOT}/backups/cron.log"
if ! crontab -l 2>/dev/null | grep -Fq "${APP_ROOT}/backup-db.sh"; then
  log "写入每日备份 cron (03:00)"
  ( crontab -l 2>/dev/null; echo "${CRON_LINE}" ) | crontab -
else
  warn "备份 cron 已存在，跳过"
fi

# ---------- 9. 代码克隆（未完成则提示） ----------
if [ -d "${APP_DIR}/.git" ]; then
  log "代码目录已存在：${APP_DIR}"
  mkdir -p "${APP_DIR}/blobs"
  chown "${APP_USER}:${APP_USER}" "${APP_DIR}/blobs"
else
  warn "尚未克隆代码。请在配置 Deploy Key 后执行："
  cat <<TIP

    sudo -u ${APP_USER} -H git clone -b ${BRANCH} ${REPO} ${APP_DIR}
    sudo nano ${CONF_DIR}/biogenius.env
    # 至少写入 BIOGENIUS_GATEWAY_TOKEN（网关与 Next 共用这一份）
    # 短信凭据未就绪时保持 SMS_SANDBOX=0 SMS_PROVIDER=tencent SMS_REQUIRED=0
    sudo ${APP_ROOT}/preflight-env.sh ${CONF_DIR}/biogenius.env production
    sudo ${APP_ROOT}/deploy.sh

TIP
fi

log "初始化完成。"
log "服务: systemctl status biogenius biogenius-gateway"
log "上线命令: sudo ${APP_ROOT}/deploy.sh"
