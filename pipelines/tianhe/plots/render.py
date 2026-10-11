#!/usr/bin/env python3
"""Dispatch one plot request to its R or Python template, then run the QA gate.

Called by pipelines/tianhe/analysis.py `plot_pro`. Fails loudly: a template
error or a QA failure exits non-zero. There is no fallback drawing.

Usage: render.py --data DIR --out DIR --kind K [--padj .. --abs-log2fc .. --top-n .. --title ..]

`--kind panel` draws every figure whose input files are present.
Environment:
  ZS_VIZ_PREFIX   conda env with Rscript + python (default ~/biomni-e1/mamba-root/envs/zs_viz)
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


def run(cmd: list[str], env: dict) -> int:
    print("[render] " + " ".join(cmd), flush=True)
    return subprocess.run(cmd, env=env).returncode


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--kind", default="panel")
    ap.add_argument("--padj", default="0.05")
    ap.add_argument("--abs-log2fc", default="1")
    ap.add_argument("--top-n", default="10")
    ap.add_argument("--norm", default="log2", choices=["log2", "cpm", "voom"], help="Heatmap normalization")
    ap.add_argument("--title", default="")
    a = ap.parse_args()

    data, out = Path(a.data), Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    pre = prefix()
    rscript, py = pre / "bin/Rscript", pre / "bin/python"
    for tool in (rscript, py):
        if not tool.exists():
            print(f"[render] ERROR missing {tool}; the plotting environment is not installed", file=sys.stderr)
            return 3
    env = {k: v for k, v in os.environ.items() if k != "R_HOME"}
    env["PATH"] = f"{pre / 'bin'}:{os.environ.get('PATH', '')}"

    kinds = PANEL if a.kind == "panel" else [a.kind]
    unknown = [k for k in kinds if k not in SPECS]
    if unknown:
        print(f"[render] ERROR unsupported kind {unknown}", file=sys.stderr)
        return 4

    meta = first(data, META_NAMES)
    drawn: list[str] = []
    skipped: list[str] = []
    used_inputs: list[Path] = []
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
            extra = ["--padj", a.padj, "--abs-log2fc", a.abs_log2fc, "--top-n", a.top_n] if kind == "volcano" else []
            if kind == "heatmap":
                extra = ["--top-n", a.top_n, "--norm", a.norm]
            cmd = [str(rscript), "--vanilla", str(HERE / "r" / f"{template}.R"), *common, *extra]
        else:
            cmd = [str(py), str(HERE / "py" / f"{template}.py"), *common]
        rc = run(cmd, env)
        if rc != 0:
            print(f"[render] ERROR template {template} exited {rc}", file=sys.stderr)
            return rc
        drawn.append(kind)
        used_inputs += [src] + ([meta] if meta is not None and "--meta" in common else [])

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
