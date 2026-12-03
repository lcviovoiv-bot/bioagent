"""parity-evidence.py — 交叉证据汇总（A 上游回执 × B 本地一致）

判定规则（与方案「回执不过就不改状态」一致）：
  verified_dual   A=pass 且 B=pass   -> 该行 full 有完整证据，可升级
  upstream_only   A=pass 且 B!=pass  -> 上游对得上，本地实现不符，仍是 partial
  local_only      B=pass 且 A!=pass  -> 本地对得上，缺上游回执（多因缺包）
  blocked         A 因缺包/缺网无法执行
  none            两侧都没有

用法：
    python scripts/parity-evidence.py
    python scripts/parity-evidence.py --receipts <回执目录>    # 默认 docs/biomni-parity/receipts
"""
from __future__ import annotations

import argparse
import importlib.util
import json
import random
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VECTORS = ROOT / "services" / "biomni-worker" / "offline_tools_vectors.json"
LOCAL = ROOT / "services" / "biomni-worker" / "offline_tools.py"
DEFAULT_RECEIPTS = ROOT / "docs" / "biomni-parity" / "receipts"
OUT = ROOT / "docs" / "biomni-parity" / "EVIDENCE-20261113.json"

FREEZE = "2026-11-05T12:00:00"
SEED = 1


def canon(v) -> str:
    def norm(x):
        if isinstance(x, dict):
            return {str(k): norm(y) for k, y in x.items()}
        if isinstance(x, (list, tuple, set)):
            return [norm(y) for y in x]
        return x
    return json.dumps(norm(v), sort_keys=True, ensure_ascii=False, default=str)


def install_clock(iso: str) -> None:
    import datetime as _dt
    frozen = _dt.datetime.fromisoformat(iso)

    class FrozenDatetime(_dt.datetime):
        @classmethod
        def now(cls, tz=None):
            return cls.fromtimestamp(frozen.timestamp(), tz) if tz else cls.fromtimestamp(frozen.timestamp())

    _dt.datetime = FrozenDatetime  # type: ignore[misc]


def load_local():
    spec = importlib.util.spec_from_file_location("offline_tools", LOCAL)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    return mod


def check_local(local, name: str, vec: dict) -> dict:
    fn = getattr(local, name, None)
    if fn is None:
        return {"status": "no_local_fn", "passed": 0, "failed": 0, "error": ""}
    ok = fail = 0
    err = ""
    for c in vec.get("cases", []):
        try:
            random.seed(SEED)
            got = fn(*c.get("args", []), **c.get("kwargs", {}))
            if canon(got) == canon(c["expected"]):
                ok += 1
            else:
                fail += 1
                err = err or "value mismatch"
        except Exception as exc:  # noqa: BLE001
            fail += 1
            err = err or f"{type(exc).__name__}: {exc}"[:160]
    return {"status": "pass" if fail == 0 and ok else "fail", "passed": ok, "failed": fail, "error": err}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--receipts", default=str(DEFAULT_RECEIPTS))
    args = ap.parse_args()

    install_clock(FREEZE)
    tools = json.loads(VECTORS.read_text(encoding="utf-8"))["tools"]
    local = load_local()
    rdir = Path(args.receipts)

    rows = []
    for name in sorted(tools):
        vec = tools[name]
        b = check_local(local, name, vec)

        receipt_path = rdir / f"{name}.json"
        a = {"status": "missing"}
        if receipt_path.exists():
            r = json.loads(receipt_path.read_text(encoding="utf-8"))
            a = {"status": r.get("status"), "clock": r.get("clock"), "seed": r.get("seed"),
                 "env": (r.get("env") or {}).get("python"), "summary": r.get("summary")}

        if a["status"] == "pass" and b["status"] == "pass":
            verdict = "verified_dual"
        elif a["status"] == "pass":
            verdict = "upstream_only"
        elif b["status"] == "pass":
            verdict = "local_only"
        elif a["status"] in ("upstream_import_error", "missing") and b["status"] != "pass":
            verdict = "blocked"
        else:
            verdict = "none"

        rows.append({"tool": name, "upstream": a, "local": b, "verdict": verdict})

    counts: dict[str, int] = {}
    for r in rows:
        counts[r["verdict"]] = counts.get(r["verdict"], 0) + 1

    out = {
        "schema": "bioagent.parity-evidence/v1",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "fixture": "services/biomni-worker/offline_tools_vectors.json",
        "determinism": {"clock": FREEZE, "seed": SEED},
        "counts": counts,
        "rows": rows,
    }
    OUT.write_text(json.dumps(out, ensure_ascii=False, indent=1), encoding="utf-8")

    print(f"工具 {len(rows)}")
    for k, v in sorted(counts.items(), key=lambda kv: -kv[1]):
        print(f"  {k:<16} {v:>3}")
    print("\nverified_dual（可升级 full）：")
    for r in rows:
        if r["verdict"] == "verified_dual":
            print(f"  {r['tool']}")
    print(f"\n-> {OUT}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
