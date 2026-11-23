#!/usr/bin/env bash
# 双站实测（BioAgent × Biomni）复测辅助脚本 —— 2026-11-21 批次
#
# 本脚本只做「本地可复算」的部分：造样本、算哈希、比对下载件、检查 ZIP 条目。
# 需要登录态的站点操作（上传、点「全部打包下载」、改个性化后刷新）由人工按
# docs/biomni-parity/RETEST-20261121.md 执行，脚本负责给出可比对的基准值。
#
# 用法：
#   ./scripts/parity-retest-20261121.sh prepare [dir]      造 3 个字节级样本
#   ./scripts/parity-retest-20261121.sh verify <原件> <下载件>
#   ./scripts/parity-retest-20261121.sh zip <下载的 zip>
#   ./scripts/parity-retest-20261121.sh anchors            打印锚点哈希表
#
# 退出码：0 通过；1 不通过；2 用法错误。

set -u

# 与 tests/fixtures/upload-fidelity/index.ts 同源。用 base64 而不是落盘文件，
# 因为 .gitattributes 会规范化换行，把 CRLF 样本悄悄变成 LF —— 而 CRLF 正是
# 这些样本要证明的东西。
B64_A="c2FtcGxlLGdyb3VwLHZhbHVlCnMxLE5vcnRoLDEwCnMyLE5vcnRoLApzMyxOb3J0aCwxNApzNCxTb3V0aCwyMQpzNSxTb3V0aCwyNwpzNixTb3V0aCwzMAo="
B64_B="aWQsbGFiZWwsdmFsdWUNCnExLCJhbHBoYSxiZXRhIiw3DQpxMiwidHdvICIicXVvdGVzIiIiLA0K"
B64_C="77u/aWQ7bm90ZTt2DQp1MTsibGluZTENCmxpbmUyIjsxDQp1Mjs7MA0K"

SHA_A="f2f15fcdc8c26645f9b6e8c915a24dd19075e4bebfb8ed4e8ed5918f033506d1"
SHA_B="2ed2f3cac3148c749d5f31807ff47a6361211e70a99c53c56a7f17b43b25f5c8"
SHA_C="348facdf6e2e83204b81869501dd0bfd9ccaac3095a5679f680ab1a23efb03f9"

NAME_A="audit_missing_1120.csv"
NAME_B="audit_quoted_1120.csv"
NAME_C="qa_semicolon_bom_v17.csv"

say() { printf '%s\n' "$*"; }
fail() { printf 'FAIL  %s\n' "$*" >&2; }

sha256_of() {
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum "$1" | awk '{print $1}'
  elif command -v shasum >/dev/null 2>&1; then
    shasum -a 256 "$1" | awk '{print $1}'
  else
    fail "找不到 sha256sum / shasum"
    exit 2
  fi
}

decode_b64() {
  # GNU coreutils 用 -d，BusyBox/macOS 用 -D
  if printf '%s' "$1" | base64 -d >"$2" 2>/dev/null; then return 0; fi
  printf '%s' "$1" | base64 -D >"$2"
}

cmd_anchors() {
  say "anchors (sha256)"
  say "  A  89 B  $SHA_A  $NAME_A      逗号 / LF / 无 BOM / 空单元格"
  say "  B  57 B  $SHA_B  $NAME_B      逗号 / CRLF / 引号内含逗号 + \"\" 转义"
  say "  C  42 B  $SHA_C  $NAME_C      分号 / BOM / 引号内含 CRLF"
}

cmd_prepare() {
  local dir="${1:-./retest-samples}"
  mkdir -p "$dir" || { fail "无法创建 $dir"; exit 2; }
  decode_b64 "$B64_A" "$dir/$NAME_A"
  decode_b64 "$B64_B" "$dir/$NAME_B"
  decode_b64 "$B64_C" "$dir/$NAME_C"
  say "样本已写入 $dir"
  say ""
  local ok=1
  _check() {
    local f="$1" want="$2" label="$3"
    local got
    got="$(sha256_of "$dir/$f")"
    if [ "$got" = "$want" ]; then
      say "  ok    $f  $(wc -c <"$dir/$f" | tr -d ' ') B  $got"
    else
      fail "$f  $label"
      say "        want $want"
      say "        got  $got"
      ok=0
    fi
  }
  _check "$NAME_A" "$SHA_A" "A 样本字节不符（多半是被文本编辑器/换行规范化改过）"
  _check "$NAME_B" "$SHA_B" "B 样本字节不符"
  _check "$NAME_C" "$SHA_C" "C 样本字节不符"
  say ""
  if [ "$ok" = 1 ]; then
    say "准备完成：把这三个文件逐个上传，再下载回来用 verify 子命令比对。"
    exit 0
  fi
  exit 1
}

cmd_verify() {
  local src="${1:-}" got="${2:-}"
  if [ -z "$src" ] || [ -z "$got" ]; then
    say "用法: $0 verify <原件> <下载件>"
    exit 2
  fi
  [ -f "$src" ] || { fail "原件不存在: $src"; exit 2; }
  [ -f "$got" ] || { fail "下载件不存在: $got"; exit 2; }

  local a b
  a="$(sha256_of "$src")"
  b="$(sha256_of "$got")"
  say "原件   $(wc -c <"$src" | tr -d ' ') B  $a  $src"
  say "下载件 $(wc -c <"$got" | tr -d ' ') B  $b  $got"

  local rc=0
  if [ "$a" = "$b" ]; then
    say "sha256 相同"
  else
    fail "sha256 不同 —— 下载的不是原件"
    rc=1
  fi
  if cmp -s "$src" "$got"; then
    say "cmp    逐字节相同"
  else
    fail "cmp    存在字节差异，首个差异："
    cmp "$src" "$got" 2>&1 | head -3 || true
    rc=1
  fi
  [ "$rc" = 0 ] && say "结果   PASS" || say "结果   FAIL"
  exit "$rc"
}

cmd_zip() {
  local z="${1:-}"
  if [ -z "$z" ]; then
    say "用法: $0 zip <下载的 zip>"
    exit 2
  fi
  [ -f "$z" ] || { fail "zip 不存在: $z"; exit 2; }
  command -v unzip >/dev/null 2>&1 || { fail "需要 unzip"; exit 2; }
  say "条目："
  unzip -l "$z" | sed -n '1,200p'
  say ""
  if unzip -l "$z" | grep -q "execution_trace"; then
    say "含 execution_trace —— 与 Biomni 对齐"
  else
    say "不含 execution_trace（W2 交付后应出现；若仍缺失，记一条遗留）"
  fi
}

case "${1:-}" in
  prepare) shift; cmd_prepare "${1:-}" ;;
  verify) shift; cmd_verify "${1:-}" "${2:-}" ;;
  zip) shift; cmd_zip "${1:-}" ;;
  anchors) cmd_anchors ;;
  *)
    say "用法: $0 {prepare [dir] | verify <原件> <下载件> | zip <zip> | anchors}"
    exit 2
    ;;
esac
