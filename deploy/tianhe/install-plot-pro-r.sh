#!/usr/bin/env bash
# Probe (default) or create the plot-pro figure prefix.
#
# Default: ask pipelines/tianhe/plots/render.py whether ZS_VIZ_PREFIX can
# load the R packages the templates import. Exit 3 when the core set is
# missing. This does not install anything and does not mean Tianhe already
# has the packages.
#
# The ln2 module R 4.2.2 is not this prefix. It has historically shipped
# about 29 packages (survival yes; ggplot2, DESeq2, edgeR, limma,
# clusterProfiler, Seurat no). plot-pro will not use that module just
# because `module load` would find an Rscript.
#
# --install is refused unless ZS_PLOT_R_INSTALL=1 and ZS_VIZ_PREFIX is set.
# It creates a new prefix from pipelines/tianhe/plots/env-zs_viz.yml with
# micromamba. It does not install edgeR or limma (heatmap --norm voom reads
# those from r_bio / ZS_EXTRA_RLIB). It will not modify a prefix that already
# contains bin/Rscript unless ZS_PLOT_R_FORCE_CREATE=1. Do not run --install
# on a Tianhe login or compute node: those hosts have no internet.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
RENDER="$ROOT/pipelines/tianhe/plots/render.py"
YML="$ROOT/pipelines/tianhe/plots/env-zs_viz.yml"
MODE="probe"
if [[ "${1:-}" == "--install" ]]; then
  MODE="install"
elif [[ -n "${1:-}" ]]; then
  echo "usage: $0 [--install]" >&2
  exit 2
fi

if [[ ! -f "$RENDER" ]]; then
  echo "拒绝执行：找不到 $RENDER" >&2
  exit 2
fi

manifest="$(python3 "$RENDER" --list-r-packages)"
core="$(printf '%s' "$manifest" | python3 -c '
import json, sys
data = json.load(sys.stdin)
order = []
for kind in ("volcano", "heatmap", "box", "survival", "bar"):
    for name in data["kinds"][kind]:
        if name not in order:
            order.append(name)
print(",".join(order))
')"
voom="$(printf '%s' "$manifest" | python3 -c 'import json,sys; print(",".join(json.load(sys.stdin)["voomExtra"]))')"

echo "plot-pro R probe. This output does not mean the packages are installed on Tianhe."
echo "core: $core"
echo "voom extra (heatmap --norm voom only): $voom"

probe() {
  local pkgs="$1"
  python3 "$RENDER" --require-r-packages "$pkgs"
}

set +e
probe "$core"
core_rc=$?
probe "$voom"
voom_rc=$?
set -e

if [[ "$voom_rc" -ne 0 ]]; then
  echo "heatmap --norm voom 目前不可用（edgeR/limma 不在 ZS_VIZ_PREFIX，也不在 ZS_EXTRA_RLIB / r_bio）。log2 与 cpm 不需要这两个包。"
fi

if [[ "$MODE" == "probe" ]]; then
  if [[ "$core_rc" -ne 0 ]]; then
    echo "拒绝执行：出图 R 包未齐。volcano / heatmap / box / survival / panel 不会画占位图。PCA 仍只走 Python 模板。" >&2
    exit 3
  fi
  echo "ZS_R_STATUS ok for the core plot-pro R packages in ${ZS_VIZ_PREFIX:-<default zs_viz>}."
  exit 0
fi

if [[ "${ZS_PLOT_R_INSTALL:-}" != "1" ]]; then
  echo "拒绝执行：--install 需要 ZS_PLOT_R_INSTALL=1。默认只探测。" >&2
  exit 2
fi
if [[ -z "${ZS_VIZ_PREFIX:-}" ]]; then
  echo "拒绝执行：--install 需要 ZS_VIZ_PREFIX 指向要创建的前缀。不会写入天河家目录的默认路径。" >&2
  exit 2
fi
if [[ -x "${ZS_VIZ_PREFIX}/bin/Rscript" && "${ZS_PLOT_R_FORCE_CREATE:-}" != "1" ]]; then
  echo "拒绝执行：${ZS_VIZ_PREFIX} 已有 Rscript。探测失败只说明当前缺包。本脚本不往已有环境里安装。若确要对该前缀执行 micromamba，请再设 ZS_PLOT_R_FORCE_CREATE=1。" >&2
  exit 2
fi

mamba_root="${TIANHE_MAMBA_ROOT:-${HOME}/biomni-e1}"
mamba_bin="${TIANHE_MAMBA_BIN:-${mamba_root}/bin/micromamba}"
if [[ ! -x "$mamba_bin" ]]; then
  echo "拒绝执行：找不到 micromamba（${mamba_bin}）。没有安装任何包。" >&2
  exit 2
fi

echo "creating ${ZS_VIZ_PREFIX} from ${YML}. edgeR and limma are not in that file."
"$mamba_bin" create -y -p "$ZS_VIZ_PREFIX" -f "$YML"
probe "$core"
echo "prefix created at ${ZS_VIZ_PREFIX}. Re-run this script without --install on the machine that will draw. Do not treat this log line as a Tianhe install record."
