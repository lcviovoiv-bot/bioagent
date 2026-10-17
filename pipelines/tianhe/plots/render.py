#!/usr/bin/env python3
"""Dispatch one plot request to its R or Python template, then run the QA gate.

Called by pipelines/tianhe/analysis.py `plot_pro`. Fails loudly: a template
error or a QA failure exits non-zero. There is no fallback drawing.

R kinds (volcano, heatmap, box, survival, bar, and any panel that includes
them) run only after Rscript prints `ZS_R_STATUS ok` for that kind's packages.
Exit 0 from a stub Rscript is not a figure. Missing packages, a probe that
does not speak the status line, or a zero exit with empty outputs is
`拒绝执行` and no placeholder is written.

Usage: render.py --data DIR --out DIR --kind K [--padj .. --abs-log2fc .. --top-n .. --title ..]
       render.py --list-r-packages
       render.py --require-r-packages ggplot2,jsonlite

`--kind panel` draws every figure whose input files are present. If any of
those figures needs R and the probe fails, nothing is drawn (PCA is not a
substitute panel).

Environment:
  ZS_VIZ_PREFIX   conda env with Rscript + python (default ~/biomni-e1/mamba-root/envs/zs_viz)
  ZS_EXTRA_RLIB   extra library for heatmap --norm voom (edgeR, limma)
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import platform
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent

# kind -> (engine, template, input names tried in order, needs meta)
SPECS = {
    "volcano": ("r", "volcano", ["deg.tsv", "table.tsv"], False),
    "heatmap": ("r", "heatmap", ["counts.tsv", "expression.tsv"], False),
    "pca": ("python", "pca", ["counts.tsv", "expression.tsv"], False),
    "box": ("r", "box", ["counts.tsv", "expression.tsv"], True),
    "survival": ("r", "km", ["survival.tsv"], False),
    "bar": ("r", "bar", ["table.tsv", "bars.tsv"], False),
}
PANEL = ["volcano", "heatmap", "pca", "box", "survival"]
META_NAMES = ["metadata.tsv", "meta.tsv"]

# Packages the R templates actually load (library() or ::). grid, stats,
# grDevices and utils are base R. This table is not a claim that Tianhe
# currently has the packages; see deploy/tianhe/plot-pro-r-packages.txt.
R_REQUIRED: dict[str, list[str]] = {
    "volcano": ["ggplot2", "jsonlite", "systemfonts", "ggrepel", "scales", "svglite", "ragg"],
    "heatmap": ["ggplot2", "jsonlite", "systemfonts", "ComplexHeatmap", "circlize", "svglite", "ragg"],
    "box": ["ggplot2", "jsonlite", "systemfonts", "ggbeeswarm", "svglite", "ragg"],
    "survival": ["ggplot2", "jsonlite", "systemfonts", "survival", "survminer", "svglite", "ragg"],
    "bar": ["ggplot2", "jsonlite", "systemfonts", "svglite", "ragg"],
}
# heatmap.R loads these only for --norm voom, from zs_viz or ZS_EXTRA_RLIB / r_bio.
VOOM_EXTRA = ["edgeR", "limma"]
# Often missing from the ln2 R 4.2.2 module, and not loaded by these templates.
NOT_REQUIRED_BY_TEMPLATES = ["DESeq2", "clusterProfiler", "Seurat", "EnhancedVolcano"]

# A template that exits 0 must have written every one of these, non-empty.
FIGURE_FILES: dict[str, list[str]] = {
    "volcano": ["volcano.pdf", "volcano.svg", "volcano.png", "volcano.provenance.json", "volcano.result.tsv"],
    "heatmap": ["heatmap.pdf", "heatmap.svg", "heatmap.png", "heatmap.provenance.json", "heatmap.result.tsv"],
    "pca": ["pca.pdf", "pca.svg", "pca.png", "pca.provenance.json", "pca.result.tsv"],
    "box": ["box.pdf", "box.svg", "box.png", "box.provenance.json", "box.result.tsv"],
    "survival": ["km.pdf", "km.svg", "km.png", "km.provenance.json", "km.result.tsv"],
    "bar": ["bar.pdf", "bar.svg", "bar.png", "bar.provenance.json", "bar.result.tsv"],
}

# Exit 0 is not enough. A real Rscript prints exactly one of these lines.
R_PROBE = r"""
extra <- Sys.getenv("ZS_R_PROBE_EXTRA_LIB", "")
if (nzchar(extra) && dir.exists(extra)) .libPaths(c(.libPaths(), extra))
raw <- Sys.getenv("ZS_R_PROBE_PKGS", "")
pkgs <- if (nzchar(raw)) strsplit(raw, ",", fixed = TRUE)[[1]] else character()
pkgs <- pkgs[nzchar(pkgs)]
miss <- character()
if (length(pkgs)) {
  ok <- vapply(pkgs, function(p) isTRUE(requireNamespace(p, quietly = TRUE)), logical(1))
  miss <- pkgs[!ok]
}
caps <- tryCatch(capabilities(), error = function(e) c(cairo = FALSE))
if (!isTRUE(caps[["cairo"]])) miss <- c(miss, "cairo")
if (length(miss)) {
  cat("ZS_R_STATUS missing", paste(miss, collapse = " "), "\n")
  flush(stdout())
  quit(status = 3)
}
cat("ZS_R_STATUS ok\n")
flush(stdout())
"""


def first(data: Path, names: list[str]) -> Path | None:
    for n in names:
        p = data / n
        if p.is_file():
            return p
    return None


def sha256_of(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for block in iter(lambda: fh.read(1 << 20), b""):
            h.update(block)
    return h.hexdigest()


def capture_environment(pre: Path, env: dict, out: Path, inputs: list[Path]) -> None:
    """Record what actually ran: tool versions, platform, and file hashes.

    Written next to the figures so the delivered bundle can be re-run and
    audited without trusting the plan text.
    """

    def text(cmd: list[str]) -> str:
        r = subprocess.run(cmd, env=env, capture_output=True, text=True)
        return (r.stdout + r.stderr).strip()

    r_info = text([str(pre / "bin/Rscript"), "--vanilla", "-e",
                   "pk<-c('ggplot2','EnhancedVolcano','ComplexHeatmap','survminer','survival','svglite','ragg');"
                   "cat(R.version.string,'\\n');for(p in pk) cat(p,as.character(packageVersion(p)),'\\n')"])
    py_info = text([str(pre / "bin/python"), "-c",
                    "import sys,numpy,matplotlib;print(sys.version.split()[0]);print('numpy',numpy.__version__);"
                    "print('matplotlib',matplotlib.__version__)"])
    env_dir = out / "environment"
    env_dir.mkdir(exist_ok=True)
    # Exact package set of the plotting env, for rebuilding it elsewhere.
    mm = Path.home() / "biomni-e1/bin/micromamba"
    if mm.exists():
        explicit = subprocess.run(
            [str(mm), "list", "-p", str(pre), "--json"], env=env, capture_output=True, text=True
        ).stdout
        (env_dir / "conda-packages.json").write_text(explicit or "[]", encoding="utf-8")
    record = {
        "platform": platform.platform(),
        "machine": platform.machine(),
        "plot_env": str(pre.name),
        "r": r_info.splitlines(),
        "python": py_info.splitlines(),
        "templates": {p.name: sha256_of(p) for p in sorted(HERE.rglob("*")) if p.suffix in {".R", ".py"}},
        "inputs": {p.name: {"sha256": sha256_of(p), "bytes": p.stat().st_size} for p in inputs if p.is_file()},
    }
    (env_dir / "environment.json").write_text(json.dumps(record, indent=2, ensure_ascii=False), encoding="utf-8")


def prefix() -> Path:
    # Same default as env.sh: ${TIANHE_MAMBA_ROOT}/mamba-root/envs/zs_viz.
    root = Path(os.environ.get("TIANHE_MAMBA_ROOT") or Path.home() / "biomni-e1")
    return Path(os.environ.get("ZS_VIZ_PREFIX") or root / "mamba-root/envs/zs_viz")


def child_env(pre: Path) -> dict[str, str]:
    env = {k: v for k, v in os.environ.items() if k != "R_HOME"}
    env["PATH"] = f"{pre / 'bin'}:{os.environ.get('PATH', '')}"
    return env


def one_line(text: str, limit: int = 160) -> str:
    flat = " ".join((text or "").split())
    return flat[:limit]


def package_manifest() -> dict:
    return {
        "kinds": R_REQUIRED,
        "voomExtra": VOOM_EXTRA,
        "notRequiredByTemplates": NOT_REQUIRED_BY_TEMPLATES,
        "cairoDevice": True,
        "note": "Packages the templates load. This is not a statement that Tianhe has them installed.",
    }


def voom_extra_lib(env: dict[str, str]) -> str:
    explicit = env.get("ZS_EXTRA_RLIB", "").strip()
    if explicit:
        return explicit
    return str(Path(env.get("HOME") or str(Path.home())) / "biomni-e1/mamba-root/envs/r_bio/lib/R/library")


def probe_r(rscript: Path, packages: list[str], env: dict[str, str], extra_lib: str | None) -> tuple[str, list[str], str]:
    """Return (ok|missing|unusable, missing names, one-line echo).

    A stub that exits 0 without printing ZS_R_STATUS is unusable.
    """
    probe_env = dict(env)
    probe_env["ZS_R_PROBE_PKGS"] = ",".join(packages)
    if extra_lib:
        probe_env["ZS_R_PROBE_EXTRA_LIB"] = extra_lib
    else:
        probe_env.pop("ZS_R_PROBE_EXTRA_LIB", None)
    ran = subprocess.run(
        [str(rscript), "--vanilla", "-e", R_PROBE],
        env=probe_env,
        capture_output=True,
        text=True,
    )
    echo = one_line((ran.stdout or "") + " " + (ran.stderr or ""))
    status = next((line.strip() for line in (ran.stdout or "").splitlines() if line.startswith("ZS_R_STATUS ")), "")
    if status == "ZS_R_STATUS ok" and ran.returncode == 0:
        return "ok", [], echo
    if status.startswith("ZS_R_STATUS missing"):
        missing = status.split()[2:]
        return "missing", missing, echo
    return "unusable", [], echo


def refuse(message: str) -> int:
    print(f"拒绝执行：{message}", file=sys.stderr)
    return 3


def format_blocked(requested: str, blocked: list[tuple[str, str, str]]) -> str:
    """blocked rows are (kind, code, detail)."""
    if blocked and all(code == "unusable" for _, code, _ in blocked):
        names = "、".join(kind for kind, _, _ in blocked)
        echo = blocked[0][2] or "空"
        return (
            f"kind={requested} 需要出图 R 环境，{names} 未绘制。"
            f"Rscript 未报告 ZS_R_STATUS ok（{echo}）。不返回占位图，也不改画其余图种。"
        )
    parts = []
    for kind, code, detail in blocked:
        if code == "missing":
            parts.append(f"kind={kind} 缺少 R 包或 cairo 设备：{detail}")
        else:
            parts.append(f"kind={kind} 的 Rscript 不是出图环境（{detail}）")
    return "；".join(parts) + "。不返回占位图，也不改画其余图种。"


def missing_outputs(out: Path, kind: str) -> list[str]:
    missing = []
    for name in FIGURE_FILES[kind]:
        path = out / name
        if not path.is_file() or path.stat().st_size == 0:
            missing.append(name)
    return missing


def run(cmd: list[str], env: dict) -> int:
    print("[render] " + " ".join(cmd), flush=True)
    return subprocess.run(cmd, env=env).returncode


def require_packages(names: list[str]) -> int:
    pre = prefix()
    rscript = pre / "bin/Rscript"
    if not rscript.exists():
        return refuse(f"缺少 {rscript}。plot-pro 的 R 图种需要 ZS_VIZ_PREFIX 里的 Rscript。不返回占位图。")
    env = child_env(pre)
    # Same search path as heatmap --norm voom: zs_viz, then ZS_EXTRA_RLIB / r_bio.
    extra = voom_extra_lib(env) if any(name in VOOM_EXTRA for name in names) else None
    code, missing, echo = probe_r(rscript, names, env, extra)
    if code == "ok":
        print("ZS_R_STATUS ok")
        return 0
    if code == "missing":
        print("ZS_R_STATUS missing " + " ".join(missing))
        return refuse(f"缺少 R 包或 cairo 设备：{'、'.join(missing)}。不返回占位图。")
    return refuse(f"Rscript 未报告 ZS_R_STATUS ok（{echo or '空'}）。不返回占位图。")


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data")
    ap.add_argument("--out")
    ap.add_argument("--kind", default="panel")
    ap.add_argument("--padj", default="0.05")
    ap.add_argument("--abs-log2fc", default="1")
    ap.add_argument("--top-n", default="10")
    ap.add_argument("--norm", default="log2", choices=["log2", "cpm", "voom"], help="Heatmap normalization")
    ap.add_argument("--title", default="")
    ap.add_argument("--list-r-packages", action="store_true", help="Print the package manifest as JSON and exit")
    ap.add_argument("--require-r-packages", default="", help="Comma-separated package probe. Exit 0 only on ZS_R_STATUS ok")
    a = ap.parse_args()

    if a.list_r_packages:
        print(json.dumps(package_manifest(), indent=2, ensure_ascii=False))
        return 0
    if a.require_r_packages:
        names = [part.strip() for part in a.require_r_packages.split(",") if part.strip()]
        if not names:
            return refuse("--require-r-packages 没有包名。")
        return require_packages(names)
    if not a.data or not a.out:
        print("[render] ERROR --data and --out are required to draw", file=sys.stderr)
        return 2

    data, out = Path(a.data), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    pre = prefix()
    rscript, py = pre / "bin/Rscript", pre / "bin/python"
    for tool in (rscript, py):
        if not tool.exists():
            print(f"[render] ERROR missing {tool}; the plotting environment is not installed", file=sys.stderr)
            return 3
    env = child_env(pre)

    kinds = PANEL if a.kind == "panel" else [a.kind]
    unknown = [k for k in kinds if k not in SPECS]
    if unknown:
        print(f"[render] ERROR unsupported kind {unknown}", file=sys.stderr)
        return 4

    meta = first(data, META_NAMES)
    drawn: list[str] = []
    skipped: list[str] = []
    used_inputs: list[Path] = []
    blocked: list[tuple[str, str, str]] = []
    jobs: list[tuple[str, list[str], Path, bool]] = []
    for kind in kinds:
        engine, template, names, needs_meta = SPECS[kind]
        src = first(data, names)
        if src is None or (needs_meta and meta is None):
            if a.kind != "panel":
                print(f"[render] ERROR kind={kind} needs {names}" + (" and metadata.tsv" if needs_meta else ""), file=sys.stderr)
                return 5
            skipped.append(kind)
            continue
        common = ["--input", str(src), "--out", str(out)]
        if kind in ("heatmap", "pca", "box") and meta is not None:
            common += ["--meta", str(meta)]
        if a.title and a.kind != "panel":
            common += ["--title", a.title]
        if engine == "r":
            packages = list(R_REQUIRED[kind])
            extra_lib = None
            if kind == "heatmap" and a.norm == "voom":
                packages = packages + VOOM_EXTRA
                extra_lib = voom_extra_lib(env)
            code, missing, echo = probe_r(rscript, packages, env, extra_lib)
            if code != "ok":
                detail = "、".join(missing) if code == "missing" else (echo or "空")
                if code != "missing":
                    detail = f"需要 {'、'.join(packages)}；输出：{detail}"
                blocked.append((kind, code, detail))
                continue
            extra = ["--padj", a.padj, "--abs-log2fc", a.abs_log2fc, "--top-n", a.top_n] if kind == "volcano" else []
            if kind == "heatmap":
                extra = ["--top-n", a.top_n, "--norm", a.norm]
            cmd = [str(rscript), "--vanilla", str(HERE / "r" / f"{template}.R"), *common, *extra]
        else:
            cmd = [str(py), str(HERE / "py" / f"{template}.py"), *common]
        jobs.append((kind, cmd, src, meta is not None and "--meta" in common))

    if blocked:
        return refuse(format_blocked(a.kind, blocked))

    for kind, cmd, src, with_meta in jobs:
        rc = run(cmd, env)
        if rc != 0:
            print(f"拒绝执行：kind={kind} 的模板退出码为 {rc}。不返回占位图。", file=sys.stderr)
            return rc or 1
        absent = missing_outputs(out, kind)
        if absent:
            return refuse(
                f"kind={kind} 的模板退出码为 0，但没有写出非空文件 {'、'.join(absent)}。不把空结果当成成功。"
            )
        drawn.append(kind)
        used_inputs += [src] + ([meta] if with_meta and meta is not None else [])

    if not drawn:
        print("[render] ERROR no figure could be drawn from the supplied inputs", file=sys.stderr)
        return 5
    capture_environment(pre, env, out, sorted(set(used_inputs)))
    rc = run([str(py), str(HERE / "py" / "figure_qa.py"), "--dir", str(out)], env)
    (out / "render.json").write_text(
        json.dumps({"requested": a.kind, "drawn": drawn, "skipped": skipped, "qa_exit": rc}, indent=2),
        encoding="utf-8",
    )
    return rc


if __name__ == "__main__":
    raise SystemExit(main())
