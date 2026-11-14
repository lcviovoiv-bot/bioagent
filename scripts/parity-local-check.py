"""parity-local-check.py — 本地实现一致性检查（回执链的另一半）

回执链需要两侧同时成立：
  A) 上游函数 == 冻结夹具      -> parity-receipt.py（生产 venv）
  B) offline_tools == 夹具      -> 本脚本（纯标准库即可）

2026-11-14：本脚本不再自己写一套比对。它复用 `parity-receipt.run_tool`，
只把「被测对象」从上游模块换成 offline_tools 的函数。原因是两套手写比对
曾经漂移过（expected_error、namedtuple 形状、fixture 落地都只在一边实现），
漂移被误读成「还原度不一致」。一把尺子，两个被测对象。

用法：
    python scripts/parity-local-check.py                # 全部
    python scripts/parity-local-check.py --tool align_sequences
    python scripts/parity-local-check.py --module path/to/other_offline_tools.py
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VECTORS = ROOT / "services" / "biomni-worker" / "offline_tools_vectors.json"
LOCAL = ROOT / "services" / "biomni-worker" / "offline_tools.py"


def _load(path: Path, name: str):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    return mod


def load_local(path: Path = LOCAL):
    return _load(path, "offline_tools")


def load_receipt():
    return _load(ROOT / "scripts" / "parity-receipt.py", "parity_receipt")


def _first_problem(receipt: dict) -> str:
    if receipt.get("status") == "upstream_import_error":
        return (receipt.get("issues") or ["import_error"])[0][:160]
    for case in receipt.get("cases", []):
        if case.get("ok"):
            continue
        if case.get("error"):
            return case["error"][:160]
        if "expectedPreview" in case:
            return "value mismatch"
        if "expectedError" in case:
            return f"expected {case['expectedError'].get('type')} was not raised"
    return ""


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tool", action="append", default=[])
    ap.add_argument("--seed", type=int, default=None)
    ap.add_argument("--freeze", default=None)
    ap.add_argument("--module", default=None, help="覆盖被测模块路径（用于新旧实现 A/B 对比）")
    args = ap.parse_args()

    tools = json.loads(VECTORS.read_text(encoding="utf-8"))["tools"]
    names = args.tool or sorted(tools)
    local = load_local(Path(args.module).resolve() if args.module else LOCAL)
    receipt = load_receipt()

    rows = []
    for name in names:
        vector = tools.get(name)
        if not vector:
            continue
        fn = getattr(local, name, None)
        if fn is None:
            rows.append({"tool": name, "status": "no_local_fn"})
            print(f"NOLOCAL  {name}")
            continue
        result = receipt.run_tool(
            name, vector, [], args.freeze, args.seed,
            restore_types=True, fn_override=fn,
        )
        cases = result.get("cases", [])
        ok = sum(1 for c in cases if c.get("ok"))
        total = len(cases) or len(vector.get("cases", []))
        problem = _first_problem(result)
        status = "pass" if total and ok == total else "fail"
        rows.append({"tool": name, "status": status, "passed": ok, "failed": total - ok, "error": problem})
        print(f"{'PASS' if status == 'pass' else 'FAIL'}  {name}  {ok}/{total}  {problem}")

    total_tools = len(rows)
    passed = sum(1 for r in rows if r["status"] == "pass")
    print(f"\n本地实现：{total_tools} 个工具，pass {passed}，其它 {total_tools - passed}")
    return 0 if passed == total_tools else 1


if __name__ == "__main__":
    sys.exit(main())
