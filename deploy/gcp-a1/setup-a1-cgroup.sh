#!/usr/bin/env bash
# setup-a1-cgroup.sh — 为 A1 kernel 的 bwrap 沙箱准备一个**已委派**的 cgroup v2 子树。
#
# 为什么需要这一步
# ----------------
# `services/biomni-worker/sandbox_backend.py::_cgroup_root()` 以非 root 服务账号
# 运行，并对根目录做三项硬校验：
#   1. 属主是当前 uid（委派给服务账号）；
#   2. group/other **不可写**（`mode & 0o022 == 0`，因此 0755 合格、0775 不合格）；
#   3. `cgroup.subtree_control` 已开启 `cpu memory pids`（否则 `cpu.max`/
#      `memory.max`/`pids.max` 写不进去，会话直接起不来）。
# 另外需要 `cgroup.kill`（Linux ≥ 5.14）与 `cgroup.events` 才能做"杀干净并证明
# 已空"的清理。这些都由本脚本一次性完成，且**幂等**：已就绪时只打印
# `already-configured` 并以 0 退出，systemd oneshot 单元可以每次开机重跑。
#
# 为什么**不能**用全局子树（A02 在 GCP 产机实测，systemd 249 / Ubuntu 22.04）
# ---------------------------------------------------------------------------
# 最初的设计是建一个全局根 `/sys/fs/cgroup/bioagent-a1` 供多个 unit 共用。
# 实机验证证明这条路走不通，原因是内核规则而不是脚本 bug：
#   * 迁移进程需要在"源与目标的共同祖先"上对 `cgroup.procs` 有写权限。ssh 会话与
#     `/bioagent-a1` 的共同祖先是 `/`，而 `/` 的 `cgroup.procs` 属于 root —— 于是
#     `write(/sys/fs/cgroup/bioagent-a1/<child>/cgroup.procs)` 返回 EACCES，
#     `sandbox_backend._place_then_release` 报 `sandbox_cgroup_membership_failed`；
#   * 在仍有进程的 cgroup 上开启 `memory` 这种 domain controller 会被内核拒绝
#     （EOPNOTSUPP），因此"先跑起来再补委派"也不行。
# 可行的形态就是产线 `biomni-rpc-a1.service` 已经在用的那一种：**每个 unit 用自己
# 的委派子树**（`<unit>/sandbox`，`Delegate=cpu memory pids`），子 cgroup 与进程
# 同源，迁移不需要跨子树。本脚本的 `--unit` 模式就是照这个形态provision。
#
# 关键约束：必须在目标 unit **停止**时执行（或该 unit 从未启动过）。unit 一旦有
# 进程，`memory` 就开不上；脚本会先检查并拒绝，而不是留下一个半残的根。

#
# 退出码: 0 就绪/已就绪 | 1 失败 | 2 配置问题 | 3 非 root
#
# 用法:
#   sudo deploy/gcp-a1/setup-a1-cgroup.sh
#   sudo deploy/gcp-a1/setup-a1-cgroup.sh --user ubuntu --group ubuntu
#   sudo deploy/gcp-a1/setup-a1-cgroup.sh --root /sys/fs/cgroup/bioagent-a1
#   deploy/gcp-a1/setup-a1-cgroup.sh --dry-run      # 只打印将执行的命令
set -Eeuo pipefail

readonly SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
# cgroup v2 统一层次结构的挂载点（固定，不可配置：这是内核约定）。
readonly CGROUP_FS="/sys/fs/cgroup"
readonly DEFAULT_ROOT="${CGROUP_FS}/bioagent-a1"
readonly DEFAULT_USER="ubuntu"
readonly -a CONTROLLERS=(cpu memory pids)

CG_ROOT="${A1_CGROUP_ROOT:-$DEFAULT_ROOT}"
SVC_USER="${A1_CGROUP_SVC_USER:-$DEFAULT_USER}"
SVC_GROUP="${A1_CGROUP_SVC_GROUP:-}"
DRY_RUN=0
FORCE=0
UNIT=""
ROOT_EXPLICIT=0

usage() {
  cat <<'USAGE'
setup-a1-cgroup.sh — 准备 A1 沙箱用的已委派 cgroup v2 子树（root 执行、幂等）

用法:
  sudo setup-a1-cgroup.sh --unit a1-kernel.service [--user ubuntu]   # 推荐
  sudo setup-a1-cgroup.sh --root /sys/fs/cgroup/<某处> [--user ubuntu]

选项:
  --unit <name>    按单元形态 provision：准备 `<unit>/sandbox` 并把 unit 自己的
                   subtree_control 一起打开（要求该 unit 当前**未运行**）
  --root <dir>     cgroup 子树路径（默认 /sys/fs/cgroup/bioagent-a1；见文件头：
                   跨 slice 的全局子树在内核层无法加入，只适合与进程同源的路径）
  --user <name>    委派给哪个服务账号（默认 ubuntu，即 a1-kernel.service 的 User=）
  --group <name>   属组（默认与 --user 相同）
  --dry-run        只打印将执行的命令，不改任何东西
  --force          跳过"unit 必须未运行"的前置检查（可能只开得上 cpu/pids）
  -h, --help       显示本帮助

退出码: 0 就绪/已就绪 | 1 失败 | 2 配置问题 | 3 非 root
USAGE
}

log()  { printf '[setup-a1-cgroup] %s\n' "$*"; }
fail() { printf '[setup-a1-cgroup] ERROR %s\n' "$1" >&2; exit "${2:-1}"; }

while [[ $# -gt 0 ]]; do
  case "$1" in
    --root)    [[ $# -ge 2 ]] || fail "--root 缺少参数" 2; CG_ROOT="$2"; ROOT_EXPLICIT=1; shift 2 ;;
    --root=*)  CG_ROOT="${1#*=}"; ROOT_EXPLICIT=1; shift ;;
    --unit)    [[ $# -ge 2 ]] || fail "--unit 缺少参数" 2; UNIT="$2"; shift 2 ;;
    --unit=*)  UNIT="${1#*=}"; shift ;;
    --user)    [[ $# -ge 2 ]] || fail "--user 缺少参数" 2; SVC_USER="$2"; shift 2 ;;
    --user=*)  SVC_USER="${1#*=}"; shift ;;
    --group)   [[ $# -ge 2 ]] || fail "--group 缺少参数" 2; SVC_GROUP="$2"; shift 2 ;;
    --group=*) SVC_GROUP="${1#*=}"; shift ;;
    --dry-run) DRY_RUN=1; shift ;;
    --force)   FORCE=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) fail "未知参数 $1（看 --help）" 2 ;;
  esac
done
[[ -n "$SVC_GROUP" ]] || SVC_GROUP="$SVC_USER"

# ---------------------------------------------------------------- 运行命令
# dry-run 时必须把真实命令原样打印出来，运维才敢照着执行。
run() {
  if ((DRY_RUN)); then
    printf '%s\n' "$*"
    return 0
  fi
  "$@"
}

write_atomic() {
  # $1 = 目标文件, $2 = 内容。cgroup 控制文件不支持 O_TRUNC 语义的重定向语义
  # 差异，因此统一用 `printf > file`（与内核文档一致）。
  local target="$1" value="$2"
  if ((DRY_RUN)); then
    printf "printf '%%s' '%s' > %s\n" "$value" "$target"
    return 0
  fi
  printf '%s' "$value" > "$target"
}

# ---------------------------------------------------------------- 前置条件
[[ "$(id -u)" -eq 0 ]] || fail "必须以 root 执行（cgroup 子树需要 root 才能创建与 chown）" 3

if [[ ! -f "${CGROUP_FS}/cgroup.controllers" ]]; then
  fail "这不是 cgroup v2 统一层次结构：缺少 ${CGROUP_FS}/cgroup.controllers" 2
fi
if ! grep -qE '[[:space:]]cgroup2[[:space:]]' /proc/self/mountinfo 2>/dev/null; then
  fail "/proc/self/mountinfo 里没有 cgroup2 挂载" 2
fi
if ! id "$SVC_USER" >/dev/null 2>&1; then
  fail "服务账号不存在: ${SVC_USER}" 2
fi
if ! getent group "$SVC_GROUP" >/dev/null 2>&1; then
  fail "属组不存在: ${SVC_GROUP}" 2
fi

if [[ -n "$UNIT" ]]; then
  ((ROOT_EXPLICIT)) && fail "--unit 与 --root 只能二选一" 2
  if ! systemctl cat "$UNIT" >/dev/null 2>&1; then
    fail "找不到 unit: ${UNIT}" 2
  fi
  # unit 已在运行 → 它的 cgroup 里有进程，`+memory` 会被内核拒绝（EOPNOTSUPP）。
  if systemctl is-active --quiet "$UNIT"; then
    ((FORCE)) || fail "${UNIT} 正在运行；请先 systemctl stop ${UNIT} 再执行（否则 memory controller 开不上）" 2
    log "警告：${UNIT} 仍在运行，--force 继续；可能只开得上 cpu/pids"
  fi
  unit_cgroup="$(systemctl show -p ControlGroup --value "$UNIT" 2>/dev/null || true)"
  [[ -n "$unit_cgroup" ]] || unit_cgroup="/system.slice/${UNIT}"
  CG_UNIT="${CGROUP_FS}${unit_cgroup}"
  [[ -d "$CG_UNIT" ]] || fail "unit 的 cgroup 目录不存在: ${CG_UNIT}（先 systemctl start 一次让 systemd 建出来，再 stop）" 2
  CG_ROOT="${CG_UNIT}/sandbox"
  log "unit 模式: ${UNIT} -> ${CG_ROOT}"
fi

[[ "$CG_ROOT" == "$CGROUP_FS"/* ]] || fail "--root 必须在 ${CGROUP_FS} 下: ${CG_ROOT}" 2
readonly CG_PARENT="$(dirname "$CG_ROOT")"
readonly SVC_UID="$(id -u "$SVC_USER")"
readonly SVC_GID="$(getent group "$SVC_GROUP" | cut -d: -f3)"

# ---------------------------------------------------------------- 就绪判定
# 与 sandbox_backend._cgroup_root() 的三项条件保持一致（属主 uid、无 group/other
# 写位、subtree_control 含 cpu memory pids），外加 cgroup.kill/cgroup.events。
subtree_has_controllers() {
  local file="$1" value
  [[ -r "$file" ]] || return 1
  value="$(cat "$file" 2>/dev/null || true)"
  local controller
  for controller in "${CONTROLLERS[@]}"; do
    [[ " $value " == *" $controller "* ]] || return 1
  done
  return 0
}

within_mode() {
  # group/other 写位必须全关：等价于 (mode & 0o022) == 0。755/750 合格，775 不合格。
  local mode="$1" group_digit other_digit
  group_digit="${mode: -2:1}"
  other_digit="${mode: -1}"
  [[ "$group_digit" =~ [01245] && "$other_digit" =~ [01245] ]]
}

already_ready() {
  [[ -d "$CG_ROOT" ]] || return 1
  [[ "$(stat -c %u "$CG_ROOT" 2>/dev/null || echo x)" == "$SVC_UID" ]] || return 1
  within_mode "$(stat -c %a "$CG_ROOT" 2>/dev/null || echo 999)" || return 1
  subtree_has_controllers "${CG_ROOT}/cgroup.subtree_control" || return 1
  [[ -e "${CG_ROOT}/cgroup.kill" ]] || return 1
  [[ -f "${CG_ROOT}/cgroup.events" ]] || return 1
  return 0
}

if already_ready; then
  log "already-configured ${CG_ROOT} (owner ${SVC_USER}, mode $(stat -c %a "$CG_ROOT"), controllers: ${CONTROLLERS[*]})"
  exit 0
fi

# ---------------------------------------------------------------- 1. 父级放行 controller
# 子 cgroup 只有在父级 subtree_control 里已开启某 controller 时才能使用它。
log "parent subtree_control: ${CG_PARENT}/cgroup.subtree_control"
for controller in "${CONTROLLERS[@]}"; do
  if ! grep -qE "(^|[[:space:]])${controller}([[:space:]]|$)" "${CG_PARENT}/cgroup.controllers" 2>/dev/null; then
    fail "父级不支持 controller ${controller}（${CG_PARENT}/cgroup.controllers）" 2
  fi
  if grep -qE "(^|[[:space:]])${controller}([[:space:]]|$)" "${CG_PARENT}/cgroup.subtree_control" 2>/dev/null; then
    log "parent already has +${controller}"
    continue
  fi
  log "enabling +${controller} on ${CG_PARENT}"
  # 注意：若父级 cgroup 里有进程且自身是 domain，内核会拒绝（no-internal-process
  # 规则）。实测：`memory` 在仍有进程的 unit 上返回 EOPNOTSUPP，`cpu`/`pids` 有时
  # 仍能开——所以**不能**靠"能开两个就算过"，必须三个都开上，否则后面的
  # `_cgroup_root()` 会在 `sandbox_cgroup_controllers_missing` 上 fail-closed。
  if ! write_atomic "${CG_PARENT}/cgroup.subtree_control" "+${controller}" 2>/dev/null; then
    if [[ -n "$UNIT" ]]; then
      fail "无法在 ${CG_PARENT}/cgroup.subtree_control 开启 +${controller}：${UNIT} 仍持有进程（内核 no-internal-process 规则）。请 systemctl stop ${UNIT} 后重跑本脚本。" 1
    fi
    fail "无法在 ${CG_PARENT}/cgroup.subtree_control 开启 +${controller}（EBUSY/EOPNOTSUPP：父级里还有进程）。跨 slice 的全局子树无法加入，改用 --unit <name>。" 1
  fi
done

# ---------------------------------------------------------------- 2. 创建子树
if [[ -d "$CG_ROOT" ]]; then
  log "subtree already exists: ${CG_ROOT}"
else
  log "creating ${CG_ROOT}"
  run mkdir -p "$CG_ROOT"
fi

# ---------------------------------------------------------------- 3. 子树自身开启 controller
# 这一条就是 sandbox_backend._cgroup_root() 的第 3 项校验：
# `set((root/"cgroup.subtree_control").read_text().split())` 必须包含三个 controller。
for controller in "${CONTROLLERS[@]}"; do
  if grep -qE "(^|[[:space:]])${controller}([[:space:]]|$)" "${CG_ROOT}/cgroup.subtree_control" 2>/dev/null; then
    log "subtree already has +${controller}"
    continue
  fi
  log "enabling +${controller} on ${CG_ROOT}"
  write_atomic "${CG_ROOT}/cgroup.subtree_control" "+${controller}"
done

# ---------------------------------------------------------------- 4. 委派给服务账号
# 0755：group/other 无写位（_cgroup_root 会拒绝 mode & 0o022）。
log "chown ${SVC_USER}:${SVC_GROUP} ${CG_ROOT} (uid=${SVC_UID} gid=${SVC_GID})"
run chown "${SVC_UID}:${SVC_GID}" "$CG_ROOT"
log "chmod 0755 ${CG_ROOT}"
run chmod 0755 "$CG_ROOT"

# ---------------------------------------------------------------- 5. 复核
if ((DRY_RUN)); then
  log "dry-run: 未做任何修改；去掉 --dry-run 才会真正执行上面的命令"
  exit 0
fi

if [[ ! -e "${CG_ROOT}/cgroup.kill" ]]; then
  fail "${CG_ROOT}/cgroup.kill 不存在（需要 Linux >= 5.14 才有 cgroup.kill）" 1
fi
if [[ ! -f "${CG_ROOT}/cgroup.events" ]]; then
  fail "${CG_ROOT}/cgroup.events 不存在，无法证明 cgroup 已空" 1
fi
if ! subtree_has_controllers "${CG_ROOT}/cgroup.subtree_control"; then
  fail "${CG_ROOT}/cgroup.subtree_control 缺 controller（当前: $(cat "${CG_ROOT}/cgroup.subtree_control" 2>/dev/null || echo empty)）" 1
fi
if [[ "$(stat -c %u "$CG_ROOT")" != "$SVC_UID" ]]; then
  fail "${CG_ROOT} 属主不是 ${SVC_USER}（uid $(stat -c %u "$CG_ROOT") != ${SVC_UID}）" 1
fi
if ! within_mode "$(stat -c %a "$CG_ROOT")"; then
  fail "${CG_ROOT} group/other 可写（mode $(stat -c %a "$CG_ROOT")），_cgroup_root 会拒绝" 1
fi

log "configured ${CG_ROOT} (owner ${SVC_USER}, mode $(stat -c %a "$CG_ROOT"), controllers: ${CONTROLLERS[*]})"
log "下一步: 在 kernel 的环境文件里设置 BIOMNI_SANDBOX_CGROUP_ROOT=${CG_ROOT}"
exit 0
