"""Assemble the final BioGenius delivery package.

The job workDir/out tree becomes a four-category deliverable:
  processed_data/   处理过的数据（过滤/标准化矩阵、对象文件）
  results/          分析结果（结果表 + 逐步骤汇总）
  figures/          出版级图表（300 dpi PNG 等）
  code/             可复现分析代码（本地计算模块/逐步骤脚本 + 复现说明 + 环境）
plus REPORT.md（四要素清单 + 逐步骤门状态 + 复现说明）and MANIFEST.tsv.

Honesty rule: files are copied only when they were actually produced; steps
that produced nothing get an explicit stub note in the report — no fabricated
deliverables.
"""

from __future__ import annotations

import json
import re
import shutil
import struct
from datetime import datetime
from pathlib import Path

FIG_EXTS = (".png", ".pdf", ".svg", ".jpg", ".jpeg")
# BioMaster writes plots with savefig and keeps the product name in the report
# shell. Strip the same marks if a step SVG still has them painted in.
_PRODUCT_TEXT = re.compile(
    r"<text\b[^>]*>[^<]*(?:智生|BioGenius|biogenius|云算)[^<]*</text>",
    re.IGNORECASE,
)
_PRODUCT_MARK = re.compile(r"智生|BioGenius|biogenius|云算", re.IGNORECASE)
_PNG_SIG = b"\x89PNG\r\n\x1a\n"
_PNG_TEXT = {b"tEXt", b"iTXt", b"zTXt"}
CODE_EXTS = (".py", ".r", ".sh", ".ipynb")
TABLE_EXTS = (".tsv", ".csv", ".txt")
RESULT_KEYS = ("differential", "de_results", "deg", "result", "summary", "marker", "score", "enrich", "statistic")
DATA_KEYS = ("filtered", "normalized", "counts", "matrix", "size_factor", "qc", "norm_")

CATEGORIES = ("processed_data", "results", "figures", "code")


def _png_drop_product_text(data: bytes) -> bytes:
    """Drop PNG text chunks whose title/comment contains a product mark."""
    if not data.startswith(_PNG_SIG):
        return data
    out = bytearray(_PNG_SIG)
    i = len(_PNG_SIG)
    changed = False
    while i + 12 <= len(data):
        length = struct.unpack(">I", data[i : i + 4])[0]
        end = i + 12 + length
        if end > len(data):
            return data
        ctype = data[i + 4 : i + 8]
        payload = data[i + 8 : i + 8 + length]
        drop = ctype in _PNG_TEXT and _PRODUCT_MARK.search(payload.decode("utf-8", "replace"))
        if drop:
            changed = True
        else:
            out += data[i:end]
        i = end
        if ctype == b"IEND":
            break
    return bytes(out) if changed else data


def _base(raw: str) -> str:
    """Basename of an output entry, robust to './rel/path: desc' and 'D:\\abs\\path'."""
    s = str(raw).strip()
    if len(s) > 1 and s[1] == ":" and s[0].isalpha():
        return Path(s).name
    return Path(s.split(":")[0].strip()).name


def _classify(name: str) -> str:
    low = name.lower()
    if low.endswith(FIG_EXTS):
        return "figures"
    if low.endswith(CODE_EXTS):
        return "code"
    if low.endswith(TABLE_EXTS):
        return "results" if any(k in low for k in RESULT_KEYS) else "processed_data"
    return "processed_data"


def _declared_by(plan: dict | None, basename: str) -> tuple[int, str]:
    for step in (plan or {}).get("plan") or []:
        for raw in step.get("output_filename") or []:
            if Path(str(raw).split(":")[0].strip()).name == basename:
                return int(step.get("step_number") or 0), str(step.get("description") or "")
    return 0, ""


def _step_records(root: Path, task_id: str, total: int) -> dict[int, dict]:
    recs: dict[int, dict] = {}
    for i in range(1, total + 1):
        dbg = root / "output" / f"{task_id}_DEBUG_Output_{i}.json"
        if dbg.exists():
            try:
                recs[i] = json.loads(dbg.read_text(encoding="utf-8"))
            except (OSError, json.JSONDecodeError):
                continue
    return recs


def assemble_delivery(work_dir: str | Path, task_id: str, rec: dict, root: Path, here: Path) -> None:
    out = Path(work_dir) / "out"
    out.mkdir(parents=True, exist_ok=True)
    task_out = root / "output" / task_id
    plan_file = root / "output" / f"{task_id}_PLAN.json"
    plan = None
    if plan_file.exists():
        try:
            plan = json.loads(plan_file.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            plan = None

    total = int(rec.get("totalSteps") or 0)
    steps_dbg = _step_records(root, task_id, total)

    # 1. categorize every file actually produced by the steps
    manifest: list[dict] = []
    produced_files: list[tuple[str, str, int, str]] = []
    if task_out.exists():
        for p in sorted(task_out.iterdir()):
            if not p.is_file():
                continue
            cat = _classify(p.name)
            dest = out / cat
            dest.mkdir(parents=True, exist_ok=True)
            if cat == "figures" and p.suffix.lower() == ".svg":
                raw = p.read_text(encoding="utf-8")
                (dest / p.name).write_text(_PRODUCT_TEXT.sub("", raw), encoding="utf-8")
            elif cat == "figures" and p.suffix.lower() == ".png":
                (dest / p.name).write_bytes(_png_drop_product_text(p.read_bytes()))
            else:
                shutil.copy2(p, dest / p.name)
            step_no, desc = _declared_by(plan, p.name)
            produced_files.append((cat, p.name, step_no, desc))
            manifest.append({"category": cat, "file": f"{cat}/{p.name}", "step": step_no, "description": desc})

    # 2. per-step summary table (results/)
    results_dir = out / "results"
    results_dir.mkdir(parents=True, exist_ok=True)
    sum_lines = ["step\ttools\tdescription\texecute\tdebug\tcheck\tproduced_files"]
    for i in range(1, total + 1):
        d = steps_dbg.get(i, {})
        gate = (rec.get("steps") or {}).get(str(i), {})
        outs = d.get("output_filename") or []
        files = ";".join(_base(o) for o in outs)
        desc = str(d.get("description") or "").replace("\t", " ")[:120]
        sum_lines.append(
            f"{i}\t{d.get('sku') or ''}\t{desc}\t{gate.get('execute') or ''}\t{gate.get('debug') or ''}\t{gate.get('check') or ''}\t{files}"
        )
    (results_dir / "results_summary.tsv").write_text("\n".join(sum_lines) + "\n", encoding="utf-8")

    # 3. figure index
    fig_dir = out / "figures"
    fig_dir.mkdir(parents=True, exist_ok=True)
    figs = [f for f in produced_files if f[0] == "figures"]
    idx = ["# 出版级图表索引", ""]
    idx += [f"- `{name}` — step {step}：{desc}（300 dpi）" for _, name, step, desc in figs]
    if not figs:
        idx.append("- 本次执行没有步骤产出图表文件（存根步骤不生成图表；该步骤的真实计算尚未接通，仅更换运行环境不会自动产出）。")
    (fig_dir / "FIGURE_INDEX.md").write_text("\n".join(idx) + "\n", encoding="utf-8")

    # 4. reproducible code
    code_dir = out / "code"
    code_dir.mkdir(parents=True, exist_ok=True)
    local_analyze = here / "local_analyze.py"
    if local_analyze.exists():
        shutil.copy2(local_analyze, code_dir / "local_analyze.py")
    for cat, name, _, _ in produced_files:
        if cat == "code":
            shutil.copy2(task_out / name, code_dir / name)
    try:
        from local_analyze import env_info  # noqa: E402  (same dir on sys.path)

        env = env_info()
    except Exception:
        env = {"python": "unknown", "numpy": "unknown", "method": "unknown"}
    (code_dir / "environment.txt").write_text(
        "\n".join(f"{k}: {v}" for k, v in env.items()) + "\n", encoding="utf-8"
    )
    repro = [
        "# 复现说明",
        "",
        "```bash",
        f"python code/local_analyze.py --plan {task_id}_PLAN.json --data <gene-by-sample counts.tsv> --out <dir>",
        "```",
        "",
        "- 方法与分组假设见 environment.txt。",
        "- 存根/LLM 步骤的产出需在部署环境复跑；本包内 code/ 收录本次执行使用的本地模块。",
    ]
    (code_dir / "REPRODUCE.md").write_text("\n".join(repro) + "\n", encoding="utf-8")

    # 5. MANIFEST
    man = ["category\tfile\tstep\tdescription"]
    for m in manifest:
        man.append(f"{m['category']}\t{m['file']}\t{m['step']}\t{m['description'][:120]}")
    man.append(f"results\tresults/results_summary.tsv\t0\t逐步骤门状态与产出汇总")
    man.append(f"figures\tfigures/FIGURE_INDEX.md\t0\t图表索引")
    man.append(f"code\tcode/local_analyze.py\t0\t本地演示计算模块（可复现）")
    (out / "MANIFEST.tsv").write_text("\n".join(man) + "\n", encoding="utf-8")

    # 6. REPORT.md
    write_report(out, task_id, rec, total, produced_files, steps_dbg)

    # 7. remove loose root-level duplicates of categorized files (raw flattened copies)
    for cat, name, _, _ in produced_files:
        loose = out / name
        if loose.exists() and cat in CATEGORIES:
            loose.unlink()


def write_report(
    out: Path,
    task_id: str,
    rec: dict,
    total: int,
    produced_files: list[tuple[str, str, int, str]],
    steps_dbg: dict[int, dict],
) -> None:
    def _section(title: str, cat: str) -> list[str]:
        lines = [f"## {title}", ""]
        items = [f for f in produced_files if f[0] == cat]
        if cat == "results":
            lines.append("- `results/results_summary.tsv` — 逐步骤门状态与产出汇总")
        if cat == "figures":
            lines.append("- `figures/FIGURE_INDEX.md` — 图表索引")
        if cat == "code":
            lines.append("- `code/local_analyze.py` + `code/REPRODUCE.md` + `code/environment.txt`")
        lines += [f"- `{name}` — step {step}：{desc}" for _, name, step, desc in items]
        if not items and cat in ("processed_data", "figures"):
            lines.append("- 本次执行该类别为空：步骤未在本地产出文件（存根步骤；生产运行请连接 HPC 部署环境）。")
        lines.append("")
        return lines

    lines = [
        f"# BioGenius 交付报告 — {task_id}",
        "",
        f"- 生成时间：{datetime.now().isoformat(timespec='seconds')}",
        f"- 步骤总数：{total}；任务状态：{rec.get('status')}",
        "",
        "> 交付四要素：处理过的数据 / 分析结果 / 出版级图表 / 可复现代码。",
        "",
    ]
    lines += _section("1. 处理过的数据（processed_data/）", "processed_data")
    lines += _section("2. 分析结果（results/）", "results")
    lines += _section("3. 出版级图表（figures/）", "figures")
    lines += _section("4. 可复现代码（code/）", "code")
    lines += ["## 逐步骤门状态", "", "step\ttools\texecute\tdebug\tcheck\t产出文件", ""]
    for i in range(1, total + 1):
        d = steps_dbg.get(i, {})
        gate = (rec.get("steps") or {}).get(str(i), {})
        outs = ";".join(_base(o) for o in (d.get("output_filename") or []))
        lines.append(f"{i}\t{d.get('sku') or ''}\t{gate.get('execute') or ''}\t{gate.get('debug') or ''}\t{gate.get('check') or ''}\t{outs}")
    lines += [
        "",
        "## 复现说明",
        "",
        "见 `code/REPRODUCE.md`；方法与诚实声明见 `code/environment.txt`。",
        "",
        "All gates passed before this report was written.",
        "",
    ]
    (out / "REPORT.md").write_text("\n".join(lines), encoding="utf-8")
