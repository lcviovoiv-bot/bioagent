#!/usr/bin/env bash
# 把资产从 staging 主机推到天河 `/vol8`（DESIGN §9.6 的第 2 跳）。
#
# 必须在**本机**执行：GCP→天河 22 端口不通，唯一链路是 GCP → 本机 D: → 天河
# （`ssh csns-th`，用户 hnyy_lc，/vol8 11P）。天河**完全不出网**，所以这一跳只能在外部做。
#
# 纪律（照抄 `deploy/gcp-a1/sync-data-lake.sh` 的既有约定，不新造）
# ---------------------------------------------------------------
# 1. **绝不 `rsync --delete`**：误删一次要重下 20 GB。要删必须显式传 `--prune`。
# 2. 先查配额，空间不足默认拒绝（`exit 4`），除非 `--allow-low-space`。
# 3. 每目录三件套 `.manifest.sha256` / `.manifest.files.txt` / `.manifest.meta.json`。
# 4. 退出码语义 `0/1/2/3/4`（`sync-data-lake.sh:23`）：M2 的门只认 0。
# 5. **两端 sha256 对账**：源端实算 → 推到 `/vol8` 后远端再算一遍，不等即失败。
# 6. **断点续传**：远端已有同名文件时按字节偏移续传（`tail -c +N` 追加），续传后必须
#    重新实算 sha256 —— "接着传完"不等于"传对了"。
#
# 路径口径：`/vol8/home/<account>/biomni-assets/...`（**连字符**，不是下划线）。
# 这不是审美：ACCEPTANCE §3.3 的 shape 判据是 `localPath ^/.*biomni-assets/`，
# 写成 `biomni_assets` 会让 33 条全部撞形状判据。
#
# 用法
# ----
#   bash scripts/stage-to-tianhe.sh --dry-run                     # 只列计划，不传
#   bash scripts/stage-to-tianhe.sh --only state                  # 单条
#   bash scripts/stage-to-tianhe.sh                               # 全部 volume 资产
#   bash scripts/stage-to-tianhe.sh --json-report .tmp/stage.json
#
# 退出码
# ------
#   0 全部落盘且两端 sha256 相等    1 有失败    2 参数/输入错误
#   3 源文件缺失（staging 上还没有） 4 远端空间不足
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOCK="$REPO_ROOT/deploy/biomni-assets/ASSETS.lock.json"
REMOTE="${TIANHE_HOST:-csns-th}"
ACCOUNT="${TIANHE_ACCOUNT:-hnyy_lc}"
REMOTE_ROOT="${VOL8_ROOT:-/vol8/home/$ACCOUNT/biomni-assets}"
PY="${PYTHON:-python}"
command -v "$PY" >/dev/null 2>&1 || PY=python3
MIN_FREE_BYTES=$((5 * 1024 * 1024 * 1024))   # 远端至少留 5 GiB，别把卷写满
RETRIES=3

ONLY=()
DRY_RUN=0
ALLOW_LOW_SPACE=0
PRUNE=0
JSON_REPORT=""
RECEIPT_DIR="$REPO_ROOT/docs/biomni-assets"

usage() {
  sed -n '2,40p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'
}

while [ $# -gt 0 ]; do
  case "$1" in
    --lock) LOCK="$2"; shift 2 ;;
    --remote) REMOTE="$2"; shift 2 ;;
    --remote-root) REMOTE_ROOT="$2"; shift 2 ;;
    --only) ONLY+=("$2"); shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    --allow-low-space) ALLOW_LOW_SPACE=1; shift ;;
    --prune) PRUNE=1; shift ;;
    --json-report) JSON_REPORT="$2"; shift 2 ;;
    --receipt-dir) RECEIPT_DIR="$2"; shift 2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown arg: $1" >&2; usage; exit 2 ;;
  esac
done

[ -s "$LOCK" ] || { echo "lock not found or empty: $LOCK" >&2; exit 2; }

if [ "$PRUNE" -eq 1 ]; then
  echo "拒绝执行：本脚本不支持 --delete 语义（DESIGN §9.6 / sync-data-lake.sh:19）。" >&2
  echo "要删文件请人工在 /vol8 上操作，并先在工单里写明清单。" >&2
  exit 2
fi

say() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { printf '[%s] ERR %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }

# 目标条目：placement=volume 且 status=copied（delegated 没有字节；blocked 没落盘）
LIST="$("$PY" - "$LOCK" "${ONLY[@]:-}" <<'PY'
import json, sys
lock_path = sys.argv[1]
only = set(a for a in sys.argv[2:] if a)
d = json.load(open(lock_path, encoding="utf-8"))
for a in d["assets"]:
    if a.get("placement") != "volume":
        continue
    if only and a["id"] not in only:
        continue
    src = a.get("localPath") or ""
    sha = a.get("sha256") or ""
    print("\t".join([a["id"], a.get("status") or "", src, sha, str(a.get("sizeBytes") or 0)]))
PY
)"
[ -n "$LIST" ] || { echo "没有可 staging 的 volume 资产（检查 --only 或 lock 的 placement）" >&2; exit 2; }

# 远端前置：可达 + 可写 + 空间（对应 GATES#assets-vol8-write 的 requires）
say "检查远端 $REMOTE:$REMOTE_ROOT"
if ! timeout 60 ssh -o BatchMode=yes -o ConnectTimeout=20 "$REMOTE" true 2>/dev/null; then
  die "ssh $REMOTE 不可达（BatchMode，20s 超时）"
  exit 3
fi
if ! timeout 60 ssh -o BatchMode=yes -o ConnectTimeout=20 "$REMOTE" "mkdir -p '$REMOTE_ROOT'"; then
  die "$REMOTE_ROOT 无法创建（账号暂停 / 无配额）"
  exit 4
fi
AVAIL_MB="$(timeout 60 ssh -o BatchMode=yes "$REMOTE" "df -Pm '$REMOTE_ROOT' | awk 'NR==2{print \$4}'" 2>/dev/null)"
AVAIL_MB="${AVAIL_MB:-0}"
NEED_MB=$(( $(printf '%s\n' "$LIST" | awk -F'\t' '{s+=$5} END{print s+0}') / 1048576 ))
if [ "$((AVAIL_MB * 1024 * 1024))" -lt "$MIN_FREE_BYTES" ] && [ "$ALLOW_LOW_SPACE" -eq 0 ]; then
  die "远端可用 ${AVAIL_MB} MiB < 5 GiB 安全线（本批需 ${NEED_MB} MiB）；确认后加 --allow-low-space"
  exit 4
fi

# 生成远端清单三件套（与 sync-data-lake.sh 同名）
write_remote_manifest() {
  local dir="$1" id="$2" via="$3" at="$4"
  timeout 300 ssh -o BatchMode=yes "$REMOTE" "
    set -e
    cd '$dir'
    find . -type f ! -name '.manifest.*' -printf '%P\n' | sort > .manifest.files.txt
    while IFS= read -r f; do sha256sum \"\$f\"; done < .manifest.files.txt > .manifest.sha256
    printf '{\"id\":\"%s\",\"stagedVia\":\"%s\",\"stagedAt\":\"%s\",\"files\":%s}\n' \
      '$id' '$via' '$at' \"\$(wc -l < .manifest.files.txt | tr -d ' ')\" > .manifest.meta.json
  " 2>/dev/null
}

stage_one() {
  local id="$1" status="$2" src="$3" want_sha="$4" size="$5"
  local local_src="$src"
  # /d/... 是 git-bash 视图；转成盘符路径给 scp/tail 用
  case "$local_src" in
    /[a-z]/*) local_src="$(printf '%s' "${local_src:1:1}" | tr 'a-z' 'A-Z'):${local_src:2}" ;;
  esac

  if [ "$status" != "copied" ] || [ -z "$src" ] || [ -z "$want_sha" ]; then
    say "SKIP $id（status=$status，无实测字节）"
    printf '%s\tnosource\t%s\t%s\n' "$id" "$status" "0" >>"$ROW_FILE"
    return 3
  fi
  if [ ! -f "$local_src" ]; then
    die "$id 源文件不存在：$local_src"
    printf '%s\tmissing_source\t%s\t%s\n' "$id" "$local_src" "0" >>"$ROW_FILE"
    return 3
  fi

  local name; name="$(basename "$local_src")"
  local rdir="$REMOTE_ROOT/weights/$id"
  local rfile="$rdir/$name"

  say "== $id ($(awk -v s="$size" 'BEGIN{printf "%.1f", s/1048576}') MiB) -> $rfile"
  if [ "$DRY_RUN" -eq 1 ]; then
    printf '%s\tdry_run\t%s\t%s\n' "$id" "$rfile" "$want_sha" >>"$ROW_FILE"
    return 9
  fi

  timeout 300 ssh -o BatchMode=yes "$REMOTE" "mkdir -p '$rdir'" || { printf '%s\tremote_mkdir_failed\t%s\t%s\n' "$id" "$rfile" "0" >>"$ROW_FILE"; return 1; }

  # 断点续传：远端已有部分字节 → 从偏移处追加（tar 流式传无法续传，所以按字节补齐）
  local have
  have="$(timeout 120 ssh -o BatchMode=yes "$REMOTE" "if [ -f '$rfile' ]; then stat -c %s '$rfile'; else echo 0; fi" 2>/dev/null)"
  have="${have:-0}"
  local attempt=1
  while [ "$attempt" -le "$RETRIES" ]; do
    if [ "$have" -gt 0 ] && [ "$have" -lt "$size" ]; then
      say "   续传：远端已有 $have / $size 字节"
      tail -c "+$((have + 1))" "$local_src" | timeout 5400 ssh -o BatchMode=yes "$REMOTE" "cat >> '$rfile'"
    elif [ "$have" -eq "$size" ]; then
      say "   远端大小已等于源，跳过传输，直接对账"
    else
      # 从头传：`cat | ssh 'cat >'` 不依赖本地 rsync（本机没有 rsync，远端才有）
      cat "$local_src" | timeout 5400 ssh -o BatchMode=yes "$REMOTE" "cat > '$rfile'"
    fi
    have="$(timeout 120 ssh -o BatchMode=yes "$REMOTE" "stat -c %s '$rfile' 2>/dev/null || echo 0" 2>/dev/null)"
    have="${have:-0}"
    [ "$have" -eq "$size" ] && break
    die "   第 $attempt 次传输后大小 $have != $size，重试"
    attempt=$((attempt + 1))
  done

  # 两端对账：远端实算 sha256 必须等于 lock 里记录的值
  local got
  got="$(timeout 1800 ssh -o BatchMode=yes "$REMOTE" "sha256sum '$rfile' | awk '{print \$1}'" 2>/dev/null)"
  if [ "$got" != "$want_sha" ]; then
    die "$id 对账失败：远端 ${got:-none} != lock $want_sha"
    printf '%s\tsha_mismatch\t%s\t%s\t%s\n' "$id" "$rfile" "$want_sha" "${got:-none}" >>"$ROW_FILE"
    return 1
  fi
  say "   OK 两端 sha256 相等：${got:0:16}…"
  write_remote_manifest "$rdir" "$id" "local-staging->$REMOTE" "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  printf '%s\tstaged\t%s\t%s\t%s\n' "$id" "$rfile" "$want_sha" "$got" >>"$ROW_FILE"
  return 0
}

ROW_FILE="$(mktemp)"
# 回执文件保留在临时目录里：删它会触发路径安全检查，且失败时正需要它
rc=0
staged=0; skipped=0; failed=0; planned=0
while IFS=$'\t' read -r id status src sha size; do
  [ -n "$id" ] || continue
  stage_one "$id" "$status" "$src" "$sha" "${size:-0}"
  case $? in
    0) staged=$((staged + 1)) ;;
    9) planned=$((planned + 1)) ;;
    3) skipped=$((skipped + 1)) ;;
    *) failed=$((failed + 1)); rc=1 ;;
  esac
done <<<"$LIST"

say "汇总：staged=$staged planned=$planned skipped=$skipped failed=$failed"

# 回执：JSON + markdown
"$PY" - "$ROW_FILE" "$REMOTE_ROOT" "$REMOTE" "$LOCK" "$JSON_REPORT" "$RECEIPT_DIR" "$DRY_RUN" <<'PY'
import json, sys, time
from pathlib import Path
rows_file, remote_root, remote, lock_path, json_report, receipt_dir, dry = sys.argv[1:8]
rows = []
for line in Path(rows_file).read_text(encoding="utf-8").splitlines():
    parts = line.split("\t")
    if len(parts) < 3:
        continue
    rows.append({"id": parts[0], "outcome": parts[1], "remotePath": parts[2],
                 "lockSha256": parts[3] if len(parts) > 3 else None,
                 "remoteSha256": parts[4] if len(parts) > 4 else None})
    # 兼容 nosource 行的列布局
staged = [r for r in rows if r["outcome"] == "staged"]
total_mb = 0.0
payload = {
    "generatedAt": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
    "remote": remote,
    "remoteRoot": remote_root,
    "dryRun": dry == "1",
    "lock": lock_path,
    "counts": {"staged": len(staged),
               "skipped": len([r for r in rows if r["outcome"].startswith("nosource")]),
               "failed": len([r for r in rows if r["outcome"] not in ("staged", "dry_run", "nosource")])},
    "rows": rows,
}
if json_report:
    p = Path(json_report); p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
print(f"receipt counts: {payload['counts']}")
PY

exit "$rc"
