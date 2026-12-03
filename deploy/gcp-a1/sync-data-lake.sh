#!/usr/bin/env bash
# sync-data-lake.sh — data lake 对账 / 补 manifest / 按需传输（默认**不搬**）。
#
# 现状（2026-11-30 GCP 实测，务必先读）：
#   /opt/biomni/data-lake 已经是 15G、76 文件量级（最大 BindingDB_All_202409.tsv 6.2G），
#   即"脱离天河"的物理搬运**已经完成**。
#   所以本脚本的默认行为是「先核对，再决定要不要传」：
#     - 目标已存在且文件数/字节数与源一致  → 打印 already-synced，只补 manifest，exit 0
#     - 不一致                            → 增量 rsync（**不加 --delete**）
#     - --force-sync                      → 无条件重传
#   带宽和磁盘都很紧：根盘 194G 已用 187G，只剩 6.9G。重传 15G 不但没必要，还会写满盘。
#
# 天河侧的背景（只在真的要再传时才相关）:
#   源 89.72.100.40:/vol8/home/hnyy_lc/biomni-e1/data/data_lake 走 o2ib 私网，GCP 不可直连；
#   且 hnyy_lc 账号 **2026-12-01 起暂停原生态用户体系**。
#   ⇒ 之后只可能走 --from-dir（已搬走的盘）或 --from-cos（对象存储）。
#
# 安全默认:
#   * 绝不 `rsync --delete`。要删目标里的多余文件必须显式 --prune。
#   * 空间不足默认拒绝执行（exit 4），除非 --allow-low-space。
#   * 本脚本**不删除**任何用户数据；只写 manifest 与（可选）传输新文件。
#
# 退出码：0 成功/已同步 / 1 传输或校验失败 / 2 参数问题 / 3 网络不可用 / 4 空间不足
set -Eeuo pipefail

SCRIPT_NAME="$(basename "${BASH_SOURCE[0]}" .sh)"
readonly SCRIPT_NAME
readonly TIANHE_DEFAULT_SRC="89.72.100.40:/vol8/home/hnyy_lc/biomni-e1/data/data_lake"
readonly TIANHE_FROZEN_NOTE="hnyy_lc 账号自 2026-12-01 起暂停原生态用户体系 → 之后请改用 --from-dir 或 --from-cos"
readonly DEFAULT_DEST="/opt/biomni/data-lake"
readonly DEFAULT_LOG_DIR="/var/log/bioagent"
readonly MANIFEST_NAME=".manifest.sha256"
readonly MANIFEST_FILES_NAME=".manifest.files.txt"
readonly META_NAME=".manifest.meta.json"
readonly ONE_GIB=1073741824

MODE=""
SRC_DIR=""
TIANHE_SRC="$TIANHE_DEFAULT_SRC"
DEST="$DEFAULT_DEST"
LOG_DIR="${DEFAULT_LOG_DIR}"
MIN_FREE_AFTER=$(( 8 * ONE_GIB ))
ALLOW_LOW_SPACE=0
SUBSET_FILE=""
COS_REMOTE=""
COS_PATH="data_lake"
DRY_RUN=0
FORCE_SYNC=0
PRUNE=0
NO_HASH=0
VERIFY_ONLY=0
MANIFEST_ONLY=0

usage() {
  cat <<'USAGE'
sync-data-lake.sh — data lake 对账 / 补 manifest / 按需传输（默认不传）

用法:
  deploy/gcp-a1/sync-data-lake.sh [选项]

默认行为（不传 --force-sync）:
  目标已存在且 (文件数, 字节数) 与源一致 → 打印 already-synced，只补 manifest，exit 0
  不一致                                → 增量 rsync（不加 --delete）
  目标为空                              → 正常搬运

源（四选一，默认 --from-tianhe）:
  --from-tianhe           从天河 rsync（源 89.72.100.40:/vol8/home/hnyy_lc/.../data_lake）
  --from-dir <path>       从本地/已挂载目录拷（含 NFS 挂载点）
  --from-cos              从对象存储拉（需已装 rclone 并配好 remote）
  --verify                只校验，不传输
  --manifest-only         只对现有目标生成 manifest，不传不校验

选项:
  --dest <dir>            目标根（默认 /opt/biomni/data-lake）
  --tianhe-src <spec>     覆盖天河源
  --cos-remote <name>     rclone remote 名（--from-cos 必需）
  --cos-path <path>       remote 内路径（默认 data_lake）
  --subset <file>         只处理名单里的相对路径（每行一个，# 注释）
  --force-sync            目标已一致也重传（仍不加 --delete）
  --prune                 允许 rsync --delete 删除目标多余文件（危险，显式才开）
  --no-hash               快速模式：manifest 只记字节数+文件名，不算 sha256（15G 省几分钟）
  --min-free-after <size> 搬完必须剩下的空间，默认 8GiB（支持 8G / 512M / 纯字节）
  --allow-low-space       空间不足也硬上（自负风险）
  --dry-run               只打印命令
  --log-dir <dir>         日志目录（默认 /var/log/bioagent）
  -h, --help              显示本帮助

产物（--dest 下，全部 .tmp + mv 原子落盘）:
  .manifest.sha256        `hash  ./relpath`，可直接 `sha256sum -c .manifest.sha256`
  .manifest.files.txt     --no-hash 时的轻量对账表 `<bytes>\t<relpath>`
  .manifest.meta.json     {"files":N,"bytes":N,"source":"...","ts":"...","hashes":true}

注意:
  * --no-hash 之后 data-lake-probe.sh 的 mounted 仍为 false（没有 hash 就无法证明完整），
    等有窗口时跑一次 `--manifest-only`（默认带 hash）即可转 true。
  * 空间预检：avail >= need*1.15 + --min-free-after；不足则 exit 4 并给三个方案。

示例:
  # 现状下最常用：确认已同步 + 补 manifest
  sudo deploy/gcp-a1/sync-data-lake.sh --from-dir /mnt/old-lake --dest /opt/biomni/data-lake
  # 只补 manifest（不算 hash，几秒）
  sudo deploy/gcp-a1/sync-data-lake.sh --manifest-only --no-hash
  # 校验
  deploy/gcp-a1/sync-data-lake.sh --verify
USAGE
}

parse_size() {
  local raw="$1"
  case "$raw" in
    *[Gg]|[Gg][Ii][Bb]) echo $(( ${raw%[Gg]*} * ONE_GIB )) ;;
    *[Mm]|[Mm][Ii][Bb]) echo $(( ${raw%[Mm]*} * 1048576 )) ;;
    *[Kk]|[Kk][Ii][Bb]) echo $(( ${raw%[Kk]*} * 1024 )) ;;
    *[!0-9]*) echo "错误: 无法解析容量 ${raw}（支持 8G / 512M / 纯字节数）" >&2; exit 2 ;;
    *) echo "$raw" ;;
  esac
}

parse_args() {
  while [[ $# -gt 0 ]]; do
    case "$1" in
      --from-tianhe) MODE="tianhe"; shift ;;
      --from-dir)    [[ $# -ge 2 ]] || { echo "错误: --from-dir 缺少参数" >&2; exit 2; }; MODE="dir"; SRC_DIR="$2"; shift 2 ;;
      --from-dir=*)  MODE="dir"; SRC_DIR="${1#*=}"; shift ;;
      --from-cos)    MODE="cos"; shift ;;
      --verify)      VERIFY_ONLY=1; shift ;;
      --manifest-only) MANIFEST_ONLY=1; shift ;;
      --dest)        [[ $# -ge 2 ]] || { echo "错误: --dest 缺少参数" >&2; exit 2; }; DEST="$2"; shift 2 ;;
      --dest=*)      DEST="${1#*=}"; shift ;;
      --tianhe-src)  [[ $# -ge 2 ]] || { echo "错误: --tianhe-src 缺少参数" >&2; exit 2; }; TIANHE_SRC="$2"; shift 2 ;;
      --tianhe-src=*) TIANHE_SRC="${1#*=}"; shift ;;
      --cos-remote)  [[ $# -ge 2 ]] || { echo "错误: --cos-remote 缺少参数" >&2; exit 2; }; COS_REMOTE="$2"; shift 2 ;;
      --cos-remote=*) COS_REMOTE="${1#*=}"; shift ;;
      --cos-path)    [[ $# -ge 2 ]] || { echo "错误: --cos-path 缺少参数" >&2; exit 2; }; COS_PATH="$2"; shift 2 ;;
      --cos-path=*)  COS_PATH="${1#*=}"; shift ;;
      --subset)      [[ $# -ge 2 ]] || { echo "错误: --subset 缺少参数" >&2; exit 2; }; SUBSET_FILE="$2"; shift 2 ;;
      --subset=*)    SUBSET_FILE="${1#*=}"; shift ;;
      --force-sync)  FORCE_SYNC=1; shift ;;
      --prune)       PRUNE=1; shift ;;
      --no-hash)     NO_HASH=1; shift ;;
      --min-free-after) [[ $# -ge 2 ]] || { echo "错误: --min-free-after 缺少参数" >&2; exit 2; }; MIN_FREE_AFTER="$(parse_size "$2")"; shift 2 ;;
      --min-free-after=*) MIN_FREE_AFTER="$(parse_size "${1#*=}")"; shift ;;
      --allow-low-space) ALLOW_LOW_SPACE=1; shift ;;
      --dry-run)     DRY_RUN=1; shift ;;
      --log-dir)     [[ $# -ge 2 ]] || { echo "错误: --log-dir 缺少参数" >&2; exit 2; }; LOG_DIR="$2"; shift 2 ;;
      --log-dir=*)   LOG_DIR="${1#*=}"; shift ;;
      -h|--help)     usage; exit 0 ;;
      *) echo "错误: 未知参数 $1（看 --help）" >&2; exit 2 ;;
    esac
  done
}

parse_args "$@"

LOG_FILE="${LOG_DIR}/${SCRIPT_NAME}-$(date -u +%Y%m%dT%H%M%SZ).log"
init_log() {
  if mkdir -p "$LOG_DIR" 2>/dev/null && [[ -w "$LOG_DIR" ]]; then
    return 0
  fi
  LOG_DIR="${TMPDIR:-/var/tmp}/bioagent-logs"
  mkdir -p "$LOG_DIR"
  LOG_FILE="${LOG_DIR}/${SCRIPT_NAME}-$(date -u +%Y%m%dT%H%M%SZ).log"
  echo "警告: 原日志目录不可写，改用 ${LOG_DIR}" >&2
}
init_log
exec > >(tee -a "$LOG_FILE") 2>&1

log()  { printf '[%s] %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
warn() { printf '[%s] WARN  %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
err()  { printf '[%s] ERROR %s\n' "$(date -u +%H:%M:%SZ)" "$*"; }
DRY()  { printf '%s\n' "$*"; }

human() { numfmt --to=iec --suffix=B "$1" 2>/dev/null || echo "$1 bytes"; }

# ---------------------------------------------------------------- 校验参数
validate() {
  if (( VERIFY_ONLY || MANIFEST_ONLY )); then
    if [[ ! -d "$DEST" ]]; then
      err "目标不存在: ${DEST}"
      exit 2
    fi
    return 0
  fi

  case "$MODE" in
    tianhe|dir|cos) : ;;
    *) err "必须指定源：--from-tianhe / --from-dir <path> / --from-cos / --verify / --manifest-only"; exit 2 ;;
  esac

  if [[ "$MODE" == "dir" && ! -d "$SRC_DIR" ]]; then
    err "--from-dir 源不存在或不是目录: ${SRC_DIR}"
    exit 2
  fi

  if [[ "$MODE" == "cos" ]]; then
    if [[ -z "$COS_REMOTE" ]]; then
      err "--from-cos 必须同时给 --cos-remote <name>"
      exit 2
    fi
    if ! command -v rclone >/dev/null 2>&1; then
      err "找不到 rclone —— COS 模式需要它"
      err "安装: curl -fsSL https://rclone.org/install.sh | sudo bash"
      err "配置: rclone config  (选 s3/cos，region 按 COS 桶填，endpoint https://cos.<region>.myqcloud.com)"
      exit 2
    fi
  fi

  if [[ -n "$SUBSET_FILE" && ! -r "$SUBSET_FILE" ]]; then
    err "--subset 文件不可读: ${SUBSET_FILE}"
    exit 2
  fi

  if (( PRUNE )) && (( ! FORCE_SYNC )); then
    # --prune 只对真正传输的动作有意义；只对账时不删除任何东西。
    warn "--prune 已给，但本次未开 --force-sync（可能走 already-synced 快路径），不会删除文件"
  fi
}

# ---------------------------------------------------------------- 统计
# 目标侧：文件数 + 字节数（排除 manifest 自身）
dest_stats() {
  local dest="$1"
  if [[ ! -d "$dest" ]]; then
    printf '0 0\n'
    return 0
  fi
  local files bytes
  files="$(find "$dest" -type f ! -name '.manifest.*' 2>/dev/null | wc -l | tr -d ' ')"
  bytes="$( { find "$dest" -type f ! -name '.manifest.*' -printf '%s\n' 2>/dev/null || :; } \
            | awk '{ total += $1 } END { print total + 0 }')"
  printf '%s %s\n' "${files:-0}" "${bytes:-0}"
}

# 源侧：文件数 + 字节数。三种源各走各的探测。
# 注意 subset 模式下"源"只算名单内的文件（dir 模式可精确；tianhe/cos 退化为全量上界）。
source_stats() {
  local files=0 bytes=0 host path
  if [[ -n "$SUBSET_FILE" && "$MODE" == "dir" ]]; then
    local rel size
    while IFS= read -r rel || [[ -n "$rel" ]]; do
      rel="${rel%$'\r'}"
      [[ -z "$rel" || "$rel" == \#* ]] && continue
      size="$(stat -c %s "${SRC_DIR}/${rel}" 2>/dev/null || echo 0)"
      bytes=$(( bytes + size ))
      files=$(( files + 1 ))
    done < "$SUBSET_FILE"
    printf '%s %s\n' "$files" "$bytes"
    return 0
  fi

  case "$MODE" in
    dir)
      # 排除 .manifest.*：目标是排除统计的，源不排除的话"源比目标多 2 个文件"永远对不上。
      files="$(find "$SRC_DIR" -type f ! -name '.manifest.*' 2>/dev/null | wc -l | tr -d ' ')"
      bytes="$( { find "$SRC_DIR" -type f ! -name '.manifest.*' -printf '%s\n' 2>/dev/null || :; } \
                | awk '{ total += $1 } END { print total + 0 }')"
      ;;
    tianhe)
      host="${TIANHE_SRC%%:*}"
      path="${TIANHE_SRC#*:}"
      if (( DRY_RUN )); then
        DRY "ssh -o BatchMode=yes -o ConnectTimeout=10 ${host} 'find ${path} -type f | wc -l'"
        DRY "ssh -o BatchMode=yes -o ConnectTimeout=10 ${host} 'du -sb ${path}'"
      else
        files="$("ssh" -o BatchMode=yes -o ConnectTimeout=10 "$host" "find '${path}' -type f | wc -l" 2>/dev/null | tr -d ' ')"
        bytes="$("ssh" -o BatchMode=yes -o ConnectTimeout=10 "$host" "du -sb '${path}'" 2>/dev/null | awk '{print $1}')"
      fi
      ;;
    cos)
      if (( DRY_RUN )); then
        DRY "rclone size --json ${COS_REMOTE}:${COS_PATH}"
      else
        local json
        json="$(rclone size --json "${COS_REMOTE}:${COS_PATH}" 2>/dev/null || :)"
        files="$(sed -n 's/.*"count":\([0-9]*\).*/\1/p' <<<"$json" | head -n 1)"
        bytes="$(sed -n 's/.*"bytes":\([0-9]*\).*/\1/p' <<<"$json" | head -n 1)"
      fi
      ;;
  esac
  printf '%s %s\n' "${files:-0}" "${bytes:-0}"
}

# ---------------------------------------------------------------- 空间预检
# 根盘 194G / 已用 187G / 剩 6.9G —— 这条是硬约束，宁可不传也不能写满盘。
space_precheck() {
  local need="$1" avail require
  if [[ "${need:-0}" -le 0 ]]; then
    warn "源大小未知（探测失败），无法做空间预检"
    if (( ! ALLOW_LOW_SPACE )); then
      err "拒绝在\"大小未知\"时盲拷（会写满 6.9G 的剩余空间）→ exit 4"
      err "绕过: --allow-low-space（自负风险）"
      exit 4
    fi
    return 0
  fi

  local probe_dir="$DEST"
  while [[ ! -d "$probe_dir" ]]; do
    probe_dir="$(dirname "$probe_dir")"
  done

  # df 失败不能让预检把自己打死；失败就报错退出。
  avail="$( { df -B1 --output=avail "$probe_dir" 2>/dev/null || :; } | tail -n 1 | tr -d ' ')"
  if [[ ! "$avail" =~ ^[0-9]+$ ]]; then
    err "无法读取 ${probe_dir} 的可用空间（df 失败）；请确认路径存在或换 --dest"
    exit 2
  fi

  require=$(( need + need / 7 + MIN_FREE_AFTER ))

  log "空间预检: 需要 $(human "$need")，缓冲后要求 $(human "$require")，可用 $(human "$avail")，搬完须剩 $(human "$MIN_FREE_AFTER")"

  if (( avail >= require )); then
    log "空间预检通过"
    return 0
  fi

  err "================ 空间不足，已拒绝执行 (exit 4) ================"
  err "需要:      $(human "$require")  （源 $(human "$need") + 15% 缓冲 + 保留 $(human "$MIN_FREE_AFTER")）"
  err "现有可用:  $(human "$avail")"
  err "缺口:      $(human $(( require - avail )))"
  err ""
  err "三个可选方案（选一个）："
  err "  1) 先腾空间：/opt/build 3.2G 与 /opt/release-build 1.6G 是构建产物，"
  err "     与运行无关，经人工确认后可清理（本脚本不会替你删）"
  err "  2) 只搬子集：--subset subset.txt（先搬关键几 GB）"
  err "  3) 不落盘：--from-cos 走对象存储只读挂载"
  err ""
  err "确认算过账再绕过: --allow-low-space"
  err "=============================================================="
  if (( ALLOW_LOW_SPACE )); then
    warn "--allow-low-space 已开启：继续，但会吃掉剩余空间"
    return 0
  fi
  exit 4
}

# ---------------------------------------------------------------- 传输
build_rsync_opts() {
  RSYNC_OPTS=(-a --partial --info=progress2)
  if (( PRUNE )); then
    RSYNC_OPTS+=(--delete)
    warn "--prune 已开启：目标里源没有的文件会被删除"
  fi
  if [[ -n "$SUBSET_FILE" ]]; then
    RSYNC_OPTS+=("--files-from=${SUBSET_FILE}")
  fi
}

do_transfer() {
  build_rsync_opts
  case "$MODE" in
    dir)
      log "传输: rsync ${SRC_DIR} → ${DEST}（${RSYNC_OPTS[*]}）"
      if (( DRY_RUN )); then
        DRY "mkdir -p ${DEST}"
        DRY "rsync ${RSYNC_OPTS[*]} ${SRC_DIR%/}/ ${DEST}/"
      else
        mkdir -p "$DEST"
        rsync "${RSYNC_OPTS[@]}" "${SRC_DIR%/}/" "${DEST}/"
      fi
      ;;
    tianhe)
      log "传输: 天河 ${TIANHE_SRC} → ${DEST}"
      if (( DRY_RUN )); then
        DRY "mkdir -p ${DEST}"
        DRY "rsync ${RSYNC_OPTS[*]} -e 'ssh -o BatchMode=yes -o ConnectTimeout=15' ${TIANHE_SRC%/}/ ${DEST}/"
      else
        mkdir -p "$DEST"
        if ! rsync "${RSYNC_OPTS[@]}" -e 'ssh -o BatchMode=yes -o ConnectTimeout=15' \
             "${TIANHE_SRC%/}/" "${DEST}/"; then
          err "天河 rsync 失败"
          err "提示: ${TIANHE_FROZEN_NOTE}"
          err "现在可用: --from-dir <已搬走的盘> 或 --from-cos --cos-remote <name>"
          exit 1
        fi
      fi
      ;;
    cos)
      log "传输: rclone ${COS_REMOTE}:${COS_PATH} → ${DEST}"
      local -a copts=(copy --progress)
      [[ -n "$SUBSET_FILE" ]] && copts+=(--files-from-raw "$SUBSET_FILE")
      if (( DRY_RUN )); then
        DRY "mkdir -p ${DEST}"
        DRY "rclone ${copts[*]} ${COS_REMOTE}:${COS_PATH} ${DEST}"
      else
        mkdir -p "$DEST"
        rclone "${copts[@]}" "${COS_REMOTE}:${COS_PATH}" "$DEST"
      fi
      ;;
  esac
}

source_label() {
  case "$MODE" in
    dir)    echo "dir:${SRC_DIR}" ;;
    tianhe) echo "tianhe:${TIANHE_SRC}" ;;
    cos)    echo "cos:${COS_REMOTE}:${COS_PATH}" ;;
    *)      echo "dest:${DEST}" ;;
  esac
}

# ---------------------------------------------------------------- manifest
# 原子落盘：先写 .tmp 再 mv，避免半截 manifest 被 data-lake-probe.sh 当成"完整"。
generate_manifest() {
  local dest="$1"
  local tmp_manifest="${dest}/${MANIFEST_NAME}.tmp"
  local tmp_files="${dest}/${MANIFEST_FILES_NAME}.tmp"
  local tmp_meta="${dest}/${META_NAME}.tmp"

  if (( DRY_RUN )); then
    if (( NO_HASH )); then
      DRY "cd ${dest} && find . -type f ! -name '.manifest.*' -printf '%s\t%p\n' | LC_ALL=C sort -k2 > ${tmp_files}"
      DRY "mv ${tmp_files} ${dest}/${MANIFEST_FILES_NAME}"
    else
      DRY "cd ${dest} && find . -type f ! -name '.manifest.*' -print0 | LC_ALL=C sort -z | xargs -0 -r sha256sum > ${tmp_manifest}"
      DRY "mv ${tmp_manifest} ${dest}/${MANIFEST_NAME}"
    fi
    DRY "# meta → ${dest}/${META_NAME}  (files/bytes/source/ts/hashes)"
    return 0
  fi

  local files bytes src ts hashes="true"
  if (( NO_HASH )); then
    hashes="false"
    log "生成轻量对账表（--no-hash，不算 sha256）"
    ( cd "$dest" && find . -type f ! -name '.manifest.*' -printf '%s\t%p\n' | LC_ALL=C sort -k2 ) > "$tmp_files"
    files="$(wc -l < "$tmp_files" | tr -d ' ')"
    bytes="$(awk -F'\t' '{ total += $1 } END { print total + 0 }' "$tmp_files")"
  else
    log "生成哈希 manifest: ${dest}/${MANIFEST_NAME}（15G 约几分钟）"
    ( cd "$dest" && find . -type f ! -name '.manifest.*' -print0 \
        | LC_ALL=C sort -z | xargs -0 -r sha256sum ) > "$tmp_manifest"
    files="$(wc -l < "$tmp_manifest" | tr -d ' ')"
    bytes="$( { find "$dest" -type f ! -name '.manifest.*' -printf '%s\n' || :; } \
              | awk '{ total += $1 } END { print total + 0 }')"
  fi

  src="$(source_label)"
  ts="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

  cat > "$tmp_meta" <<EOF
{"files":${files},"bytes":${bytes},"source":"${src}","ts":"${ts}","hashes":${hashes}}
EOF

  if (( NO_HASH )); then
    mv "$tmp_files" "${dest}/${MANIFEST_FILES_NAME}"
  else
    mv "$tmp_manifest" "${dest}/${MANIFEST_NAME}"
  fi
  mv "$tmp_meta" "${dest}/${META_NAME}"
  log "manifest 完成: files=${files} bytes=$(human "$bytes") hashes=${hashes}"
}

# ---------------------------------------------------------------- 校验
do_verify() {
  local manifest="${DEST}/${MANIFEST_NAME}"
  local light="${DEST}/${MANIFEST_FILES_NAME}"
  local meta="${DEST}/${META_NAME}"
  local ok=1

  # 先取实盘统计，两种 manifest 都要跟它比。
  local stats files_now bytes_now
  stats="$(dest_stats "$DEST")"
  files_now="${stats%% *}"
  bytes_now="${stats##* }"

  if [[ -f "$manifest" ]]; then
    log "校验: sha256sum -c ${manifest}（在 ${DEST} 下）"
    if (( DRY_RUN )); then
      DRY "cd ${DEST} && sha256sum -c ${manifest} --quiet"
    elif ! ( cd "$DEST" && sha256sum -c "$manifest" --quiet ); then
      err "存在哈希不匹配的文件（见上面列出的行）"
      ok=0
    fi

    local manifest_lines
    manifest_lines="$(wc -l < "$manifest" | tr -d ' ')"
    log "文件数: 实盘 ${files_now} / manifest ${manifest_lines}"
    if [[ "$files_now" != "$manifest_lines" ]]; then
      err "文件数与 manifest 不一致（多出的可能是新文件，少的可能没搬全）"
      ok=0
    fi
  elif [[ -f "$light" ]]; then
    # 轻量对账表只能证明"文件数对得上"，证明不了字节完整 —— 不要在这里打 ✅。
    warn "只有轻量对账表（--no-hash）：只能做计数核对，**字节完整性未校验**"
    local light_lines
    light_lines="$(wc -l < "$light" | tr -d ' ')"
    log "文件数: 实盘 ${files_now} / 对账表 ${light_lines}"
    if [[ "$files_now" != "$light_lines" ]]; then
      err "文件数与对账表不一致"
      ok=0
    fi
    log "实盘: files=${files_now} bytes=$(human "${bytes_now:-0}")（字节数未与源比对）"
    if [[ -f "$meta" ]]; then log "meta: $(cat "$meta")"; fi
    if (( ok )); then
      log "计数核对通过（未校验字节）。要拿到 mounted=true，请跑一次带 hash 的 --manifest-only"
      return 0
    fi
    return 1
  else
    err "找不到 ${manifest} 或 ${light}，无法校验"
    return 1
  fi

  log "实盘: files=${files_now} bytes=$(human "${bytes_now:-0}")"
  if [[ -f "$meta" ]]; then
    log "meta: $(cat "$meta")"
  fi

  if (( ok )); then
    log "校验完成 ✅（哈希 + 计数全部通过）"
    return 0
  fi
  return 1
}

# ---------------------------------------------------------------- 主流程
# 目标是否已经和源一致（already-synced 的判据）
stats_match() {
  local src_files="$1" src_bytes="$2" dst_files="$3" dst_bytes="$4"

  # 空目标永远不算已同步（否则会跳过第一次搬运）。
  if [[ "${dst_files:-0}" -eq 0 ]]; then
    return 1
  fi
  # subset 模式下只搬名单里的子集，目标文件数必然少于源全量 —— 不做整体比对。
  if [[ -n "$SUBSET_FILE" && "${MODE}" != "dir" ]]; then
    return 1
  fi

  if [[ "$src_files" != "$dst_files" ]]; then
    log "对账: 文件数不一致（源 ${src_files} / 目标 ${dst_files}）"
    return 1
  fi
  # 字节数允许 1% 容差（不同文件系统的块/sparse 处理会有细微差别）。
  local diff=$(( src_bytes > dst_bytes ? src_bytes - dst_bytes : dst_bytes - src_bytes ))
  local tolerance=$(( src_bytes / 100 ))
  if (( diff > tolerance )); then
    log "对账: 字节数不一致（源 $(human "$src_bytes") / 目标 $(human "$dst_bytes")，差 $(human "$diff")）"
    return 1
  fi
  return 0
}

main() {
  log "== ${SCRIPT_NAME} ==  mode=${MODE:-verify} dest=${DEST} dry-run=${DRY_RUN} force-sync=${FORCE_SYNC}"
  validate

  if (( VERIFY_ONLY )); then
    do_verify && exit 0 || exit 1
  fi

  if (( MANIFEST_ONLY )); then
    if (( DRY_RUN )); then
      log "MANIFEST-ONLY（dry-run）"
    fi
    generate_manifest "$DEST"
    exit 0
  fi

  local src_stats src_files src_bytes dst_stats dst_files dst_bytes
  src_stats="$(source_stats)"
  src_files="${src_stats%% *}"
  src_bytes="${src_stats##* }"
  dst_stats="$(dest_stats "$DEST")"
  dst_files="${dst_stats%% *}"
  dst_bytes="${dst_stats##* }"

  log "源:   files=${src_files} bytes=$(human "${src_bytes:-0}")"
  log "目标: files=${dst_files} bytes=$(human "${dst_bytes:-0}")"

  # ---- 核心变更：默认先对账，一致就只补 manifest，不再重传 15G ----
  if (( ! FORCE_SYNC )) && stats_match "$src_files" "$src_bytes" "$dst_files" "$dst_bytes"; then
    log "already-synced: 目标与源一致，跳过传输"
    if [[ -f "${DEST}/${MANIFEST_NAME}" ]]; then
      log "manifest 已存在，直接校验"
      do_verify && exit 0 || exit 1
    fi
    log "manifest 缺失 → 只补 manifest（不传数据）"
    generate_manifest "$DEST"
    do_verify && exit 0 || exit 1
  fi

  if (( FORCE_SYNC )); then
    warn "--force-sync：即使目标已一致也重传（磁盘仅剩 6.9G，确认过再继续）"
  elif [[ "${dst_files:-0}" -gt 0 ]]; then
    warn "目标已有 ${dst_files} 个文件但与源不一致 → 走增量 rsync（不加 --delete，不会删多出来的文件）"
  fi

  space_precheck "$src_bytes"
  do_transfer
  generate_manifest "$DEST"
  do_verify || exit 1

  log "完成。后续只读: --dest ${DEST}；体检: deploy/gcp-a1/data-lake-probe.sh"
}

main
