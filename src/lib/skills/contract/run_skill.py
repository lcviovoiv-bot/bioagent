#!/usr/bin/env python3
"""Know-How 技能包的契约执行器（stdlib only）。

为什么是这个形态：Top 15 技能包是从上游整包抓下来的**分步**脚本集合（`01_*.R`
→ `02_*.R` → …），没有单一 `main`，也不该由我们在别人的分析代码里塞门控。所以
入口点收敛成一个「契约执行器」，它做三件上游脚本不做、而科学验收必须有的事：

1. **输入校验**：契约里声明的输入文件、必需列、数值域、最小行数，缺什么报什么。
2. **步骤编排**：按 `contract.pipeline.steps` 打印/校验要依次执行的脚本清单，
   并确认它们在包内真实存在（防「SKILL.md 说有三步，包里少一步」）。
3. **指标门控**：把分析产出的 `metrics.json`（例如 `{"significant_up":454}`）
   对着 `contract.gates` 求值。**缺指标 = 不通过**，不给静默放行。

它不重算统计、不搬运结果文件。R/Python 的分析仍由 `pipeline.steps` 里的上游脚本
完成，`run_skill.py` 只回答「输入齐不齐、交付全不全、数字过不过线」。

退出码：0 通过 / 2 输入不合法或缺失 / 3 门控未过 / 4 契约本身有问题。

用法：
    python scripts/run_skill.py --check-inputs --input-dir ./data
    python scripts/run_skill.py --check-inputs --input-dir ./data \
        --result-dir ./results --metrics ./results/metrics.json
    python scripts/run_skill.py --list-steps
"""
from __future__ import annotations

import argparse
import csv
import json
import os
import sys

SCHEMA = "bioagent.know-how-contract/v1"
MAX_SCAN_ROWS = 200000


def load_contract(path: str) -> dict:
    with open(path, encoding="utf-8") as handle:
        contract = json.load(handle)
    if not isinstance(contract, dict):
        raise ValueError("contract 不是 JSON 对象")
    return contract


def validate_contract(contract: dict, skill_root: str) -> list[str]:
    problems: list[str] = []
    if contract.get("schema") != SCHEMA:
        problems.append("schema_mismatch:期望 %s" % SCHEMA)
    if not contract.get("id"):
        problems.append("id_missing")
    entry = contract.get("entrypoint") or ""
    if entry and not os.path.isfile(os.path.join(skill_root, entry)):
        problems.append("entrypoint_missing:%s" % entry)
    steps = (contract.get("pipeline") or {}).get("steps") or []
    for step in steps:
        if not os.path.isfile(os.path.join(skill_root, step)):
            problems.append("step_missing:%s" % step)
    for gate in contract.get("gates") or []:
        if gate.get("op") not in (">=", "<=", ">", "<", "==", "!=", "between"):
            problems.append("gate_op_invalid:%s" % gate.get("id"))
        if gate.get("op") == "between" and not isinstance(gate.get("value"), list):
            problems.append("gate_value_invalid:%s" % gate.get("id"))
    return problems


def _read_rows(path: str, fmt: str):
    """返回 (header, rows)。rows 必须在 with 块内读出来 —— csv.reader 是懒的，
    把 reader 带出 with 会踩 `I/O operation on closed file`。"""
    delimiter = "\t" if fmt in ("tsv", "tab") else ","
    rows: list[list[str]] = []
    with open(path, newline="", encoding="utf-8-sig") as handle:
        reader = csv.reader(handle, delimiter=delimiter)
        header = next(reader, None)
        if header is None:
            return [], []
        for row in reader:
            rows.append(row)
            if len(rows) > MAX_SCAN_ROWS:
                break
    return [cell.strip() for cell in header], rows


def _numeric(value: str) -> float | None:
    try:
        return float(str(value).strip())
    except (TypeError, ValueError):
        return None


def check_input(spec: dict, input_dir: str | None) -> dict:
    """校验单个输入。返回 {"path","ok","problems","rows","columns"}。"""
    rel = spec.get("path") or ""
    absolute = rel if os.path.isabs(rel) else os.path.join(input_dir or ".", rel)
    entry = {"path": rel, "ok": True, "problems": [], "rows": None, "columns": None}
    if not os.path.isfile(absolute):
        if spec.get("required", True):
            entry["ok"] = False
            entry["problems"].append("missing_file")
        return entry

    fmt = (spec.get("format") or "").lower()
    if fmt not in ("csv", "tsv", "tab"):
        return entry

    try:
        header, rows = _read_rows(absolute, fmt)
    except (OSError, UnicodeDecodeError, csv.Error) as cause:
        entry["ok"] = False
        entry["problems"].append("unreadable:%s" % type(cause).__name__)
        return entry

    entry["columns"] = header
    entry["rows"] = len(rows)

    for column in spec.get("columns") or []:
        name = column.get("name")
        if name not in header:
            if column.get("required", True):
                entry["ok"] = False
                entry["problems"].append("missing_column:%s" % name)
            continue
        if column.get("type") != "number":
            continue
        index = header.index(name)
        bad = below = above = 0
        for row in rows:
            if index >= len(row):
                bad += 1
                continue
            value = _numeric(row[index])
            if value is None:
                bad += 1
                continue
            if "min" in column and value < column["min"]:
                below += 1
            if "max" in column and value > column["max"]:
                above += 1
        if bad:
            entry["ok"] = False
            entry["problems"].append("non_numeric:%s=%d" % (name, bad))
        if below:
            entry["ok"] = False
            entry["problems"].append("below_min:%s=%d" % (name, below))
        if above:
            entry["ok"] = False
            entry["problems"].append("above_max:%s=%d" % (name, above))

    min_rows = spec.get("min_rows")
    if isinstance(min_rows, int) and len(rows) < min_rows:
        entry["ok"] = False
        entry["problems"].append("too_few_rows:%d<%d" % (len(rows), min_rows))
    return entry


def check_output(spec: dict, result_dir: str | None) -> dict:
    rel = spec.get("path") or ""
    absolute = rel if os.path.isabs(rel) else os.path.join(result_dir or ".", rel)
    present = os.path.exists(absolute)
    ok = present or spec.get("required", True) is False
    problems = [] if ok else ["missing_output"]
    size = os.path.getsize(absolute) if present and os.path.isfile(absolute) else None
    if present and size == 0 and spec.get("required", True):
        ok = False
        problems.append("empty_output")
    return {"path": rel, "kind": spec.get("kind") or "file", "ok": ok, "present": present,
            "bytes": size, "problems": problems}


def evaluate_gate(gate: dict, metrics: dict) -> dict:
    metric = gate.get("metric")
    actual = metrics.get(metric)
    if not isinstance(actual, (int, float)) or isinstance(actual, bool):
        actual = None
    expected = gate.get("value")
    op = gate.get("op")
    ok = False
    if actual is not None:
        if op == "between" and isinstance(expected, list) and len(expected) == 2:
            low, high = min(expected), max(expected)
            ok = low <= actual <= high
        elif isinstance(expected, (int, float)):
            ok = {
                ">=": actual >= expected,
                "<=": actual <= expected,
                ">": actual > expected,
                "<": actual < expected,
                "==": actual == expected,
                "!=": actual != expected,
            }.get(op, False)
    return {"id": gate.get("id"), "metric": metric, "op": op, "expected": expected,
            "actual": actual, "ok": ok, "severity": gate.get("severity") or "block",
            "why": gate.get("why") or ""}


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Know-How 契约执行器（输入校验 + 步骤编排 + 指标门控）")
    parser.add_argument("--contract", default=os.path.join(os.path.dirname(os.path.dirname(
        os.path.abspath(__file__))), "contract.json"), help="contract.json 路径")
    parser.add_argument("--input-dir", default=".", help="输入文件所在目录")
    parser.add_argument("--result-dir", default=None, help="结果目录（校验交付物时必填）")
    parser.add_argument("--metrics", default=None, help="分析产出的 metrics.json")
    parser.add_argument("--check-inputs", action="store_true", help="校验输入")
    parser.add_argument("--list-steps", action="store_true", help="只打印步骤清单")
    args = parser.parse_args(argv)

    try:
        contract = load_contract(args.contract)
    except (OSError, ValueError) as cause:
        print(json.dumps({"ok": False, "error": "contract_unreadable", "detail": str(cause)}, ensure_ascii=False))
        return 4

    skill_root = os.path.dirname(os.path.abspath(args.contract))
    problems = validate_contract(contract, skill_root)
    steps = (contract.get("pipeline") or {}).get("steps") or []

    if args.list_steps:
        print(json.dumps({"ok": not problems, "skill": contract.get("id"), "entrypoint": contract.get("entrypoint"),
                          "steps": steps, "problems": problems}, ensure_ascii=False, indent=2))
        return 0 if not problems else 4

    report = {
        "schema": "bioagent.know-how-contract-report/v1",
        "skill": contract.get("id"),
        "entrypoint": contract.get("entrypoint"),
        "contract_problems": problems,
        "steps": steps,
        "inputs": [],
        "outputs": [],
        "gates": [],
        "ok": False,
    }

    if args.check_inputs:
        for spec in contract.get("inputs") or []:
            report["inputs"].append(check_input(spec, args.input_dir))
    if args.result_dir:
        for spec in contract.get("outputs") or []:
            report["outputs"].append(check_output(spec, args.result_dir))

    metrics = {}
    if args.metrics:
        try:
            with open(args.metrics, encoding="utf-8") as handle:
                loaded = json.load(handle)
            if isinstance(loaded, dict):
                metrics = {k: v for k, v in loaded.items() if isinstance(v, (int, float)) and not isinstance(v, bool)}
        except (OSError, ValueError) as cause:
            report["metrics_error"] = "%s: %s" % (type(cause).__name__, cause)
    for gate in contract.get("gates") or []:
        report["gates"].append(evaluate_gate(gate, metrics))

    inputs_ok = all(item["ok"] for item in report["inputs"])
    outputs_ok = all(item["ok"] for item in report["outputs"])
    gates_ok = all(gate["ok"] or gate["severity"] == "warn" for gate in report["gates"])
    report["ok"] = not problems and inputs_ok and outputs_ok and gates_ok

    print(json.dumps(report, ensure_ascii=False, indent=2))
    if problems:
        return 4
    if not inputs_ok:
        return 2
    if not gates_ok or not outputs_ok:
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
