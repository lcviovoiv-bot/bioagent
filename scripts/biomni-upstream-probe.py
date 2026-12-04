#!/usr/bin/env python3
"""Measure the upstream-biomni bridge and join it with the parity matrix.

What this reports
-----------------
``docs/biomni-parity/matrix.csv`` says 224 tools are either ``full``, ``partial`` or
``fail-closed``. Until now the 125 ``fail-closed`` rows were answered by
``services/biomni-worker/offline_tools.py`` with *fabricated* failures:
``raise ModuleNotFoundError("No module named 'xxx'")``. Those strings were a static
inference, not a measurement.

This script replaces the inference with a measurement. It imports each upstream
``biomni.tool.<domain>`` module **for real** (through
``services/biomni-worker/upstream_bridge.py``, which injects synthetic ``biomni`` /
``biomni.tool`` packages so the LangChain bootstrap in ``biomni/utils.py`` is
skipped) and records, per tool, whether the real function is callable in *this*
interpreter.

Outputs
-------
``data/biomni-tools/upstream-probe-20261204.json`` - one row per matrix tool with
its ledger status next to the measured result, plus a summary that names the exact
packages standing between us and the blocked rows. ``generatedAt`` is the fixed
string ``2026-12-04`` so the artifact is reproducible: re-running on the same
interpreter must produce a byte-identical file.

The script prints three Markdown tables: totals, ledger-status breakdown, and the
blocker list with the ``pip install`` command that would unlock it.

Run (either interpreter; the numbers differ, that is the point):

    D:/biomni-parity-venv/Scripts/python.exe scripts/biomni-upstream-probe.py
    python scripts/biomni-upstream-probe.py            # bare, stdlib only
"""

from __future__ import annotations

import csv
import io
import json
import sys
from collections import Counter
from contextlib import redirect_stderr, redirect_stdout
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TODAY = "20261204"  # fixed on purpose: see the module docstring
WORKER_DIR = ROOT / "services" / "biomni-worker"
MATRIX_PATH = ROOT / "docs" / "biomni-parity" / "matrix.csv"
OUT_PATH = ROOT / "data" / "biomni-tools" / f"upstream-probe-{TODAY}.json"

#: The A1 capability ledger uses this domain for its own resolution rows, which are
#: not Biomni tools; every other row is one tool.
LEDGER_META_DOMAIN = "rea-20261103"

#: Expected number of tool rows. The matrix is the denominator of every claim in
#: ``docs/biomni-parity``; a silent change here would invalidate all of them.
EXPECTED_ROWS = 224

#: Import root -> installable package name, where the two differ. Copied in spirit
#: from ``scripts/biomni-tool-batches.py`` (same table, same purpose).
DEP_DISPLAY = {
    "torch": "torch",
    "gget": "gget",
    "googlesearch": "googlesearch-python",
    "nibabel": "nibabel",
    "langchain_core": "langchain-core",
    "Bio": "biopython",
    "sklearn": "scikit-learn",
    "skimage": "scikit-image",
    "cv2": "opencv-python-headless",
    "yaml": "pyyaml",
    "PIL": "Pillow",
    "bs4": "beautifulsoup4",
    "esm": "fair-esm",
    "scanpy": "scanpy",
    "anndata": "anndata",
    "numpy": "numpy",
    "pandas": "pandas",
    "scipy": "scipy",
    "matplotlib": "matplotlib",
    "rdkit": "rdkit",
    "requests": "requests",
    "statsmodels": "statsmodels",
    "lifelines": "lifelines",
    "seaborn": "seaborn",
    "networkx": "networkx",
    "sympy": "sympy",
}

if str(WORKER_DIR) not in sys.path:
    sys.path.insert(0, str(WORKER_DIR))

import upstream_bridge  # noqa: E402  (stdlib-only module; path set above)


def load_matrix() -> list[dict[str, str]]:
    """Read the parity ledger and return its 224 tool rows."""
    with MATRIX_PATH.open(encoding="utf-8-sig", newline="") as handle:
        rows = [row for row in csv.DictReader(handle) if row.get("domain") != LEDGER_META_DOMAIN]
    if len(rows) != EXPECTED_ROWS:  # pragma: no cover - repo invariant
        raise SystemExit(
            f"{MATRIX_PATH.relative_to(ROOT)} has {len(rows)} tool rows, expected {EXPECTED_ROWS}"
        )
    return rows


def measure() -> dict:
    """Run ``upstream_bridge.probe()`` with import-time chatter suppressed."""
    sink = io.StringIO()
    with redirect_stdout(sink), redirect_stderr(sink):
        return upstream_bridge.probe()


def build_artifact(rows: list[dict[str, str]], measurement: dict) -> dict:
    """Join the ledger rows with the measured per-tool result."""
    probe_tools = measurement["tools"]
    modules = measurement["modules"]

    tools: dict[str, dict] = {}
    for row in rows:
        name = row["tool"]
        measured = probe_tools.get(name)
        if measured is None:  # the bridge found no source file for this name at all
            tools[name] = {
                "domain": row["domain"],
                "coverage": row["coverage"],
                "module": None,
                "importable": False,
                "strategy": None,
                "error": "unmapped: no upstream function with this name",
                "missing": None,
            }
            continue
        tools[name] = {
            "domain": row["domain"],
            "coverage": row["coverage"],
            "module": measured["module"],
            "importable": bool(measured["importable"]),
            "strategy": measured["strategy"],
            "error": measured["error"],
            "missing": measured["missing"],
        }

    bindable = sum(1 for tool in tools.values() if tool["importable"])
    blocked = len(tools) - bindable

    coverage_groups: dict[str, dict[str, int]] = {}
    for status in sorted({tool["coverage"] for tool in tools.values()}):
        group = [tool for tool in tools.values() if tool["coverage"] == status]
        coverage_groups[status] = {
            "tools": len(group),
            "bindable": sum(1 for tool in group if tool["importable"]),
            "blocked": sum(1 for tool in group if not tool["importable"]),
        }

    # Blockers are grouped by module, then re-expressed as the pip package that
    # would remove them. Only modules a matrix tool actually depends on are listed.
    per_module: dict[str, list[str]] = {}
    for name, tool in tools.items():
        if tool["importable"] or not tool["module"]:
            continue
        stem = tool["module"].rsplit(".", 1)[-1]
        per_module.setdefault(stem, []).append(name)

    blockers: dict[str, dict] = {}
    for stem in sorted(per_module):
        record = modules.get(stem, {})
        blockers[stem] = {
            "module": f"biomni.tool.{stem}",
            "error": record.get("error"),
            "missing": record.get("missing"),
            "tools": len(per_module[stem]),
            "names": sorted(per_module[stem]),
        }

    unblock_plan: dict[str, dict] = {}
    for stem, blocker in blockers.items():
        missing = blocker["missing"] or "unknown"
        plan = unblock_plan.setdefault(
            missing,
            {
                "importName": missing,
                "pipPackage": DEP_DISPLAY.get(missing, missing),
                "modules": [],
                "tools": 0,
            },
        )
        plan["modules"].append(stem)
        plan["tools"] += blocker["tools"]
    for plan in unblock_plan.values():
        plan["modules"].sort()

    unmapped = sorted(name for name, tool in tools.items() if tool["module"] is None)
    unblockable = sum(plan["tools"] for plan in unblock_plan.values())

    summary = {
        "tools": len(tools),
        "bindable": bindable,
        "blocked": blocked,
        "coverage": coverage_groups,
        "modules": {
            "total": len(modules),
            "importable": sum(1 for record in modules.values() if record["importable"]),
            "blocked": sum(1 for record in modules.values() if not record["importable"]),
        },
        "blockers": blockers,
        "unblockPlan": dict(sorted(unblock_plan.items())),
        "unblockable": unblockable,
        "unmapped": unmapped,
        "discoveredFunctions": len(probe_tools),
        "python": measurement["python"],
        "toolRoot": measurement["toolRoot"],
        "shim": measurement.get("shim", {}),
    }

    return {
        "schema": upstream_bridge.SCHEMA,
        "generatedAt": "2026-12-04",
        "generatedBy": "scripts/biomni-upstream-probe.py",
        "python": measurement["python"],
        "toolRoot": measurement["toolRoot"],
        "packageRoot": measurement["packageRoot"],
        "modules": modules,
        "tools": tools,
        "summary": summary,
    }


def write_artifact(artifact: dict) -> None:
    """Write the JSON artifact with LF endings so re-runs are byte-identical."""
    OUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(artifact, ensure_ascii=False, indent=2) + "\n"
    OUT_PATH.write_bytes(text.replace("\r\n", "\n").encode("utf-8"))


def md_escape(value: object) -> str:
    """Escape a value for a Markdown table cell."""
    return str(value).replace("|", "\\|").replace("\n", " ")


def print_report(artifact: dict) -> None:
    """Print the three tables: totals, ledger breakdown, blockers + unblock plan."""
    summary = artifact["summary"]
    tools = artifact["tools"]

    print("## 实测总表（scripts/biomni-upstream-probe.py）")
    print()
    print(f"- 解释器：`{summary['python']}`")
    print(f"- 上游 tool 目录：`{summary['toolRoot']}`")
    print(f"- 合成包 shim：`{summary['shim'].get('shim')}`（{summary['shim'].get('reason')}）")
    print(f"- 上游 AST 发现函数：{summary['discoveredFunctions']} 个；台账工具行：{summary['tools']} 个")
    print()
    print("| 指标 | 数值 |")
    print("|---|---|")
    print(f"| 工具行（分母） | {summary['tools']} |")
    print(f"| 可绑定真实上游（实测） | **{summary['bindable']}** |")
    print(f"| 仍被阻塞 | {summary['blocked']} |")
    print(f"| 模块可导入 | {summary['modules']['importable']} / {summary['modules']['total']} |")
    print(f"| 上游无同名实现 | {len(summary['unmapped'])} |")
    print()

    print("## 按台账状态分组")
    print()
    print("| 台账状态 | 工具数 | 可绑定 | 被阻塞 |")
    print("|---|---|---|---|")
    for status, group in summary["coverage"].items():
        print(f"| `{status}` | {group['tools']} | {group['bindable']} | {group['blocked']} |")
    print()

    print("## 阻塞清单（模块 → 缺的包 → 受影响工具）")
    print()
    if summary["blockers"]:
        print("| 上游模块 | 真实导入错误 | 缺的 import 名 | 受影响工具 |")
        print("|---|---|---|---|")
        for stem, blocker in summary["blockers"].items():
            print(
                f"| `biomni.tool.{md_escape(stem)}` | `{md_escape(blocker['error'])}` | "
                f"`{md_escape(blocker['missing'])}` | {blocker['tools']} |"
            )
    else:
        print("（无：全部模块都能导入）")
    print()

    print("## 解锁计划")
    print()
    plan = summary["unblockPlan"]
    if plan:
        print("| pip 包 | import 名 | 覆盖模块 | 可解锁工具 |")
        print("|---|---|---|---|")
        for missing, item in plan.items():
            print(
                f"| `{md_escape(item['pipPackage'])}` | `{md_escape(missing)}` | "
                f"{md_escape('、'.join(item['modules']))} | {item['tools']} |"
            )
        print()
        command = "pip install " + " ".join(item["pipPackage"] for item in plan.values())
        print(
            f"**装这 {len(plan)} 个包即可解锁 {summary['unblockable']} 条工具"
            f"（{summary['tools']} 条里占 {summary['unblockable'] * 100 // summary['tools']}%）。**"
        )
        print()
        print(f"```bash\n{command}\n```")
    else:
        print("（无：没有模块因缺包而阻塞）")
    print()

    if summary["unmapped"]:
        print("## 上游无同名实现（须单独标注，不能算作可绑定）")
        print()
        print("| 工具 | 说明 |")
        print("|---|---|")
        for name in summary["unmapped"]:
            print(
                f"| `{md_escape(name)}` | 只存在于上游 tool schema 描述表，"
                f"`biomni/tool/*.py` 里没有同名函数 |"
            )
        print()

    by_strategy = Counter(
        tool["strategy"] for tool in tools.values() if tool["importable"] and tool["strategy"]
    )
    if by_strategy:
        print("## 绑定策略")
        print()
        print("| 策略 | 工具数 | 含义 |")
        print("|---|---|---|")
        for strategy, count in sorted(by_strategy.items()):
            meaning = (
                "合成 biomni / biomni.tool 包，跳过 `__init__.py` bootstrap"
                if strategy == "shim"
                else "真实 biomni 包已在 sys.modules，走普通 import"
            )
            print(f"| `{strategy}` | {count} | {meaning} |")
        print()


def main() -> int:
    rows = load_matrix()
    measurement = measure()
    artifact = build_artifact(rows, measurement)
    write_artifact(artifact)
    print_report(artifact)
    print(f"wrote {OUT_PATH.relative_to(ROOT)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
