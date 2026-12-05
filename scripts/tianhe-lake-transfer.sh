#!/usr/bin/env bash
# 把 biomni 数据湖（GCP /opt/biomni/data-lake，76 文件 / 15,050,945,988 B）
# 搬到天河 `/vol8/home/hnyy_lc/biomni-data-lake/`，逐文件在天河侧实算 sha256。
#
# 为什么不是 `rsync -a --partial --inplace`
# ----------------------------------------
# rsync 需要一个 A→B 的 TCP 通道。实测 GCP↔天河**双向都不可直连**
# （两边互相 `/dev/tcp` 22 端口失败、ICMP 100% 丢包，见 docs/biomni-lake-tianhe-transfer.md
# 的探测表），天河又完全不出网，所以只能 GCP → 本机 → 天河。本机做中继有两种写法：
#   (a) 先落本机盘再上传（store-and-forward），(b) 边下边推（zero-disk pipe）。
# 这里用 (b)：`ssh gcp "tail -c +N file" | ssh tianhe "cat >> file"`，
# 语义上就是 rsync 的 `--partial --inplace` —— 从远端已有字节偏移处续写同一 inode，
# 不建临时文件、不在本机落 15 GB 副本、失败重跑只补缺口。
#
# 纪律（沿用 deploy/gcp-a1/sync-data-lake.sh 的既有约定）
# -----------------------------------------------------
# 1. 绝不 `--delete` / 绝不通配符删。要重传只把**自己写的那个文件**截断为 0 字节。
# 2. 动手前查 /vol8 配额，剩余不足则 exit 4。
# 3. 每个文件落盘后**在天河侧重算 sha256**，与台账 sha256（S3 实算）比对，不等即失败。
# 4. GCP 侧只读：`nice -n 19 ionice -c3`，并发默认 3（GCP 同时在跑 CI，load 已 19-22）。
# 5. 全程双日志：本机 `.tmp/tianhe-lake/journal.jsonl` + 天河 `$REMOTE_ROOT/transfer-journal.jsonl`。
#
# 断点续跑
# --------
# 每个文件开工前先问天河"现在多少字节"，然后只补缺口；已完成且 sha 对上的文件直接跳过
# （journal 有记录就不再复算 sha）。所以 Ctrl-C / 掉线 / 重开机后原命令重跑即可。
#
# 批次
# ----
# `--phase small`（默认）只跑 72 个小件（3.96 GB）；4 个大件（11.09 GB）用 `--phase big`。
# 这是按实测吞吐定的：GCP 腿 ~0.19 MB/s，大件长尾 15-25 h，先让小件出全量清单。
#
# 用法
# ----
#   bash scripts/tianhe-lake-transfer.sh --dry-run
#   bash scripts/tianhe-lake-transfer.sh --phase small --parallel 3
#   bash scripts/tianhe-lake-transfer.sh --phase big --parallel 2
#   bash scripts/tianhe-lake-transfer.sh --only kg.csv
#
# 退出码
#   0 全部落盘且两端 sha256 相等   1 有失败   2 参数/输入错误   4 天河配额不足
set -uo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MANIFEST="$REPO_ROOT/data/biomni-data-lake/manifest.json"
GCP="${GCP_HOST:-ubuntu@35.201.147.195}"
GCP_LAKE="${GCP_LAKE_ROOT:-/opt/biomni/data-lake}"
REMOTE="${TIANHE_HOST:-csns-th}"
REMOTE_ROOT="${VOL8_LAKE_ROOT:-/vol8/home/hnyy_lc/biomni-data-lake}"
STATE_DIR="${STATE_DIR:-$REPO_ROOT/.tmp/tianhe-lake}"
PARALLEL="${PARALLEL:-3}"
PHASE="small"
DRY_RUN=0
LIMIT=0
ONLY=""
RETRIES=3
MIN_FREE_BYTES=$((20 * 1024 * 1024 * 1024))   # 给 /vol8 留 20 GiB 余量
PY="${PYTHON:-python}"; command -v "$PY" >/dev/null 2>&1 || PY=python3

usage() { sed -n '2,50p' "${BASH_SOURCE[0]}" | sed 's/^# \{0,1\}//'; }

while [ $# -gt 0 ]; do
  case "$1" in
    --manifest) MANIFEST="$2"; shift 2 ;;
    --gcp) GCP="$2"; shift 2 ;;
    --gcp-lake) GCP_LAKE="$2"; shift 2 ;;
    --remote) REMOTE="$2"; shift 2 ;;
    --remote-root) REMOTE_ROOT="$2"; shift 2 ;;
    --state-dir) STATE_DIR="$2"; shift 2 ;;
    --phase) PHASE="$2"; shift 2 ;;
    --parallel) PARALLEL="$2"; shift 2 ;;
    --limit) LIMIT="$2"; shift 2 ;;
    --only) ONLY="$2"; shift 2 ;;
    --retries) RETRIES="$2"; shift 2 ;;
    --dry-run) DRY_RUN=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "unknown arg: $1" >&2; usage; exit 2 ;;
  esac
done

case "$PHASE" in small|big|all) ;; *) echo "--phase 只能是 small|big|all" >&2; exit 2 ;; esac
[ -s "$MANIFEST" ] || { echo "manifest 不存在：$MANIFEST" >&2; exit 2; }

mkdir -p "$STATE_DIR"
RUN_ID="$(date -u +%Y%m%dT%H%M%SZ)"
LOG="$STATE_DIR/transfer-$RUN_ID.log"
JOURNAL="$STATE_DIR/journal.jsonl"
SSH_OPTS=(-o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=20 -o ServerAliveCountMax=3)

say() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$LOG"; }
die() { printf '[%s] ERR %s\n' "$(date -u +%H:%M:%S)" "$*" | tee -a "$LOG" >&2; }
mb() { awk -v b="$1" 'BEGIN{printf "%.2f", b/1000000}'; }

ssh_gcp() { ssh "${SSH_OPTS[@]}" "$GCP" "$@"; }
ssh_th()  { ssh "${SSH_OPTS[@]}" "$REMOTE" "$@"; }
# 注意：凡是不靠管道喂数据的 ssh 调用都必须 </dev/null，否则它会吃掉调用处 while-read 的 stdin
# （第一版就是这么在 6 个文件后静默退出的：ssh 读走 heredoc，read 直接 EOF）。

# ---- 选批次：按 sizeBytes 降序，前 4 个是大件（6.25/1.66/1.66/1.52 GB）----
WORK_LIST="$(MANIFEST="$MANIFEST" PHASE="$PHASE" ONLY="$ONLY" LIMIT="$LIMIT" "$PY" - <<'PY'
import json, os
d = json.load(open(os.environ["MANIFEST"], encoding="utf-8"))
rows = [r for r in d["resources"] if r.get("sha256") and r.get("sizeBytes")]
rows.sort(key=lambda r: -r["sizeBytes"])
big = {r["id"] for r in rows[:4]}
phase = os.environ["PHASE"]
only = {x for x in os.environ["ONLY"].replace(",", " ").split() if x}
if only:
    sel = [r for r in rows if r["id"] in only]
elif phase == "small":
    sel = [r for r in rows if r["id"] not in big]
elif phase == "big":
    sel = [r for r in rows if r["id"] in big]
else:
    sel = rows
sel.sort(key=lambda r: r["sizeBytes"])          # 同批内先小后大，早出清单
limit = int(os.environ["LIMIT"] or 0)
if limit:
    sel = sel[:limit]
for r in sel:
    print("\t".join([r["id"], r["sha256"], str(r["sizeBytes"])]))
PY
)"
WORK_LIST="$(printf '%s' "$WORK_LIST" | tr -d '\r')"
[ -n "$WORK_LIST" ] || { echo "批次为空（manifest/--only/--phase 不匹配）" >&2; exit 2; }

N_FILES=$(printf '%s\n' "$WORK_LIST" | wc -l | tr -d ' ')
N_BYTES=$(printf '%s\n' "$WORK_LIST" | awk -F'\t' '{s+=$3} END{print s+0}')

say "run=$RUN_ID phase=$PHASE files=$N_FILES bytes=$N_BYTES ($(mb "$N_BYTES") MB) parallel=$PARALLEL"
say "GCP=$GCP:$GCP_LAKE -> 本机中继 -> $REMOTE:$REMOTE_ROOT"
say "journal=$JOURNAL"

# ---- 远端前置：可达 / 可写 / 配额 ----
if ! ssh_th true </dev/null 2>/dev/null; then die "ssh $REMOTE 不可达"; exit 1; fi
if ! ssh_th "mkdir -p '$REMOTE_ROOT'" </dev/null 2>/dev/null; then die "$REMOTE_ROOT 无法创建（无写权限/配额）"; exit 4; fi
QUOTA="$(ssh_th "lfs quota -h -u \$(whoami) /vol8 2>/dev/null | awk 'NR==3{print \$2\" \"\$3}'" </dev/null 2>/dev/null | tr -d '\r')"
AVAIL_BYTES="$("$PY" - "$QUOTA" <<'PY'
import sys
u = (sys.argv[1] if len(sys.argv) > 1 else "").split()
unit = {"K": 1e3, "M": 1e6, "G": 1e9, "T": 1e12, "P": 1e15}
def num(x):
    try:
        return float(x[:-1]) * unit.get(x[-1].upper(), 1)
    except Exception:
        return 0.0
print(int(num(u[1]) - num(u[0])) if len(u) >= 2 else 0)
PY
)"
AVAIL_BYTES="${AVAIL_BYTES:-0}"
say "天河 /vol8: used/soft=$QUOTA -> avail≈$((AVAIL_BYTES / 1000000000)) GB（本批需 $(mb "$N_BYTES") MB）"
if [ "$AVAIL_BYTES" -lt "$MIN_FREE_BYTES" ]; then die "/vol8 剩余低于 20 GiB 安全线，拒绝开工"; exit 4; fi

if [ "$DRY_RUN" -eq 1 ]; then
  printf '%s\n' "$WORK_LIST" | awk -F'\t' '{printf "  %12s B  %s\n", $3, $1}' | tee -a "$LOG"
  say "dry-run 结束，未传输"
  exit 0
fi

# ---- 已完成的 id（journal 里 verified 且 sha 对得上）----
DONE_FILE="$STATE_DIR/done-$PHASE.txt"
: > "$DONE_FILE"
[ -s "$JOURNAL" ] && "$PY" - "$JOURNAL" "$DONE_FILE" <<'PY'
import json, sys
seen = {}
for line in open(sys.argv[1], encoding="utf-8"):
    line = line.strip()
    if not line:
        continue
    try:
        r = json.loads(line)
    except Exception:
        continue
    k = r.get("id")
    if k and r.get("outcome") == "verified" and r.get("sha256AtVol8") == r.get("sha256Expected"):
        seen[k] = True
open(sys.argv[2], "w", encoding="utf-8").write("".join(f"{k}\n" for k in seen))
PY
say "已校验完成（journal）: $(wc -l < "$DONE_FILE" | tr -d ' ') 个"

is_done() { grep -qxF "$1" "$DONE_FILE" 2>/dev/null; }

# 远端已有字节数 / 远端 sha
r_size() { ssh_th "stat -c %s '$1' 2>/dev/null || echo 0" </dev/null 2>/dev/null | tr -d '\r'; }
r_sha()  { ssh_th "sha256sum '$1' 2>/dev/null | awk '{print \$1}'" </dev/null 2>/dev/null | tr -d '\r'; }

journal_local() { printf '%s\n' "$1" >> "$JOURNAL"; printf '%s\n' "$1" >> "$LOG"; }

# 远端 journal 追加（每文件一条，用 stdin 传，避免引号转义地狱）
journal_remote() { printf '%s\n' "$1" | ssh_th "cat >> '$REMOTE_ROOT/transfer-journal.jsonl'" 2>/dev/null || true; }

# ---- 单文件搬运 ----
transfer_one() {
  local id="$1" want_sha="$2" size="$3" worker="$4"
  local dst="$REMOTE_ROOT/$id"
  local src="$GCP_LAKE/$id"
  local attempt=0 off=0 from_bytes=0 t0 t1 elapsed got_sha got_size out

  if is_done "$id"; then
    say "[w$worker] SKIP $id（journal 已 verified）"
    return 0
  fi

  while [ "$attempt" -lt "$RETRIES" ]; do
    attempt=$((attempt + 1))
    off=$(r_size "$dst"); off="${off:-0}"
    if [ -z "$off" ] || ! [ "$off" -ge 0 ] 2>/dev/null; then off=0; fi
    if [ "$off" -gt "$size" ]; then
      say "[w$worker] $id 远端 $off > 台账 $size，截断重传（只截本文件）"
      ssh_th ": > '$dst'" </dev/null 2>/dev/null; off=0
    fi
    if [ "$off" -eq "$size" ]; then
      say "[w$worker] $id 远端字节已齐，跳过传输只对账"
      from_bytes=0
    else
      say "[w$worker] $id 第 $attempt/$RETRIES 次：从 $off / $size 续传（缺口 $(mb $((size - off))) MB）"
      t0=$(date +%s)
      # 边下边推：GCP 只读 + 低优先级；天河侧 append 到同一 inode（in-place）
      ssh_gcp "nice -n 19 ionice -c3 tail -c +$((off + 1)) '$src'" </dev/null 2>/dev/null \
        | ssh_th "cat >> '$dst'" 2>/dev/null
      t1=$(date +%s)
      elapsed=$((t1 - t0))
      from_bytes=$off
      got_size=$(r_size "$dst"); got_size="${got_size:-0}"
      local moved=$((got_size - off))
      say "[w$worker] $id 传完一轮：远端 $got_size / $size B，本轮 $(mb $moved) MB，用时 ${elapsed}s，$(awk -v b="$moved" -v s="$elapsed" 'BEGIN{if(s>0)printf "%.3f MB/s",b/1e6/s; else print "n/a"}')"
      if [ "$got_size" -eq "$size" ]; then break; fi
      local backoff=$((30 * attempt))
      say "[w$worker] $id 未齐（$got_size/$size），${backoff}s 退避后重试"
      sleep "$backoff"
    fi
    if [ "$off" -eq "$size" ]; then break; fi
  done

  got_size=$(r_size "$dst"); got_size="${got_size:-0}"
  if [ "$got_size" -ne "$size" ]; then
    out="{\"id\":\"$id\",\"outcome\":\"size_mismatch\",\"bytesExpected\":$size,\"bytesAtVol8\":$got_size,\"attempts\":$attempt,\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}"
    journal_local "$out"; journal_remote "$out"
    return 1
  fi

  say "[w$worker] $id 天河侧实算 sha256 …"
  got_sha=$(r_sha "$dst")
  local mbps
  mbps=$(awk -v b=$((size - from_bytes)) -v s="${elapsed:-1}" 'BEGIN{if(s>0)printf "%.4f",b/1e6/s; else print "0"}')
  if [ "$got_sha" != "$want_sha" ]; then
    out="{\"id\":\"$id\",\"outcome\":\"sha_mismatch\",\"sha256Expected\":\"$want_sha\",\"sha256AtVol8\":\"${got_sha:-none}\",\"bytes\":$size,\"attempts\":$attempt,\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}"
    journal_local "$out"; journal_remote "$out"
    return 1
  fi
  out="{\"id\":\"$id\",\"outcome\":\"verified\",\"sha256Expected\":\"$want_sha\",\"sha256AtVol8\":\"$got_sha\",\"bytes\":$size,\"bytesResumed\":$from_bytes,\"elapsedS\":${elapsed:-0},\"attempts\":$attempt,\"mbPerS\":$mbps,\"at\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}"
  journal_local "$out"; journal_remote "$out"
  say "[w$worker] OK $id  sha256=${got_sha:0:16}…  $(mb "$size") MB  ${elapsed:-0}s  ${mbps} MB/s"
  echo "$id" >> "$DONE_FILE"
  return 0
}

worker() {
  local w="$1" list="$2"   # list 是本 worker 的任务文件路径，不靠 heredoc：heredoc 会被 ssh 吃掉
  local id sha size rc fails=0
  while IFS=$'\t' read -r id sha size; do
    [ -n "${id:-}" ] || continue
    size="${size%$'\r'}"
    transfer_one "$id" "$sha" "$size" "$w"
    rc=$?
    [ "$rc" -ne 0 ] && fails=$((fails + 1))
  done < "$list"
  echo "$fails" > "$STATE_DIR/.fails-$RUN_ID-$w"
}

# 轮转切分到 N 个 worker（每 worker 一条 ssh 到 GCP，压住并发）
TMP_WORK="$STATE_DIR/.work-$RUN_ID"
: > "$TMP_WORK"
i=0
while IFS= read -r line; do
  [ -n "$line" ] || continue
  i=$((i + 1))
  printf '%s\n' "$line" >> "$TMP_WORK.$(( (i - 1) % PARALLEL + 1 ))"
done <<<"$WORK_LIST"

say "启动 $PARALLEL 路并发（每路 1 条 GCP ssh 流 + 1 条天河 ssh 流）"
pids=()
for k in $(seq 1 "$PARALLEL"); do
  [ -s "$TMP_WORK.$k" ] || continue
  worker "$k" "$TMP_WORK.$k" &
  pids+=($!)
done
for p in "${pids[@]}"; do wait "$p"; done

fails=0
for k in $(seq 1 "$PARALLEL"); do
  [ -f "$STATE_DIR/.fails-$RUN_ID-$k" ] && fails=$((fails + $(cat "$STATE_DIR/.fails-$RUN_ID-$k")))
done
ok=$(wc -l < "$DONE_FILE" | tr -d ' ')

# 汇总：本次日志 + 远端日志各留一份
SUMMARY="{\"run\":\"$RUN_ID\",\"phase\":\"$PHASE\",\"targetFiles\":$N_FILES,\"verifiedInJournal\":$ok,\"failed\":$fails,\"bytesRequested\":$N_BYTES,\"finishedAt\":\"$(date -u +%Y-%m-%dT%H:%M:%SZ)\"}"
journal_local "$SUMMARY"
journal_remote "$SUMMARY"
{ echo "# tianhe-lake-transfer run=$RUN_ID phase=$PHASE"; cat "$LOG"; } | ssh_th "cat >> '$REMOTE_ROOT/transfer-$RUN_ID.log'" 2>/dev/null || true
say "汇总：verified=$ok/$N_FILES failed=$fails（远端日志 $REMOTE_ROOT/transfer-$RUN_ID.log）"

[ "$fails" -eq 0 ] && exit 0 || exit 1
