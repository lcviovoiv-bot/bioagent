#!/usr/bin/env python3
"""Synthetic smoke harness for the 224 upstream tools.

This never marks validated. A tool is "runnable_synthetic" only when the callable
returns without exception and produces a non-empty result/file/stdout inside a
disposable directory. Missing dependencies/timeouts/unsupported signatures are
reported as blocked.

Usage:
  python biomni-tool-smoke.py --matrix /work/tool-runtime-matrix.json --out /out --limit 20
"""
import argparse
import contextlib
import inspect
import io
import json
import os
import pathlib
import signal
import tempfile
import time
import traceback

def synth_value(name: str, annotation, index: int):
    n = name.lower()
    a = str(annotation).lower() if annotation is not inspect._empty else ""
    if "path" in n or "file" in n or "dir" in n:
        return None  # handled by caller with a real path
    if "sequence" in n or n in {"seq", "dna", "rna"}:
        return "ACGTACGTACGTACGTACGT"
    if "gene" in n or "target" in n or "protein" in n:
        return "TP53"
    if "smiles" in n:
        return "CCO"
    if "url" in n or "host" in n:
        return "https://example.invalid"
    if "n_" in n or n.endswith("_n") or n in {"n", "count", "k", "top_k"}:
        return 3
    if "time" in n or "duration" in n:
        return [0, 1, 2]
    if "concentration" in n or "dose" in n:
        return [0.1, 1.0, 10.0]
    if a in {"int", "builtins.int"} or isinstance(annotation, int):
        return 3
    if a in {"float", "builtins.float"} or isinstance(annotation, float):
        return 1.0
    if a in {"bool", "builtins.bool"} or isinstance(annotation, bool):
        return False
    if a.startswith("list") or a.startswith("typing.list") or a.startswith("sequence"):
        return [0, 1, 2]
    if a.startswith("dict") or a.startswith("typing.dict"):
        return {}
    return f"test_{index}"

def make_file(work: pathlib.Path, name: str, index: int) -> str:
    n = name.lower()
    if "image" in n or "png" in n:
        p = work / f"input_{index}.png"
        try:
            from PIL import Image
            Image.new("RGB", (64, 64), (index % 255, 0, 0)).save(p)
        except Exception:
            p.write_bytes(b"")
        return str(p)
    if "csv" in n or "table" in n or "count" in n:
        p = work / f"input_{index}.csv"
        p.write_text("sample,value\na,1\nb,2\n", encoding="utf-8")
        return str(p)
    if "fasta" in n or "fa" in n:
        p = work / f"input_{index}.fasta"
        p.write_text(">seq1\nACGTACGTACGT\n", encoding="utf-8")
        return str(p)
    if "json" in n:
        p = work / f"input_{index}.json"
        p.write_text('{"value": 1}', encoding="utf-8")
        return str(p)
    p = work / f"input_{index}.txt"
    p.write_text("ACGTACGTACGT\n", encoding="utf-8")
    return str(p)

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--matrix", type=pathlib.Path, required=True)
    ap.add_argument("--out", type=pathlib.Path, required=True)
    ap.add_argument("--limit", type=int, default=0)
    ap.add_argument("--timeout", type=int, default=20)
    ap.add_argument("--module", default="")
    args = ap.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    matrix = json.loads(args.matrix.read_text(encoding="utf-8"))
    tools = matrix.get("tools", matrix if isinstance(matrix, list) else [])
    if args.module:
        tools = [t for t in tools if t.get("module") == args.module]
    if args.limit:
        tools = tools[: args.limit]

    results = []
    for i, tool in enumerate(tools):
        module, name = tool.get("module"), tool.get("name")
        record = {"module": module, "name": name, "status": "blocked", "reason": ""}
        if not module or not name:
            record["reason"] = "missing module/name"
            results.append(record)
            continue
        work = pathlib.Path(tempfile.mkdtemp(prefix="smoke_"))
        old = os.getcwd()
        os.chdir(work)
        try:
            mod = __import__(f"biomni.tool.{module}", fromlist=["*"])
            fn = getattr(mod, name)
            sig = inspect.signature(fn)
            params = list(sig.parameters.values())
            kwargs = {}
            for p in params:
                if p.kind in {p.VAR_POSITIONAL, p.VAR_KEYWORD}:
                    continue
                if p.default is not inspect._empty:
                    continue
                value = synth_value(p.name, p.annotation, i)
                if value is None:
                    value = make_file(work, p.name, i)
                kwargs[p.name] = value
            buf = io.StringIO()
            err = io.StringIO()
            started = time.time()
            def _timeout(_signum, _frame):
                raise TimeoutError("smoke timeout")
            old_handler = signal.signal(signal.SIGALRM, _timeout)
            signal.alarm(args.timeout)
            try:
                with contextlib.redirect_stdout(buf), contextlib.redirect_stderr(err):
                    value = fn(**kwargs)
            finally:
                signal.alarm(0)
                signal.signal(signal.SIGALRM, old_handler)
            elapsed = round(time.time() - started, 3)
            files = [p for p in work.rglob("*") if p.is_file()]
            payload = {
                "ok": True,
                "tool": f"{module}.{name}",
                "args": {k: (v if isinstance(v, (str, int, float, bool, list, dict)) else repr(v)) for k, v in kwargs.items()},
                "result": repr(value)[:4000],
                "stdout": buf.getvalue()[-4000:],
                "stderr": err.getvalue()[-4000:],
                "files": [str(p) for p in files],
                "elapsed": elapsed,
            }
            out = args.out / f"{module}__{name}.json"
            out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
            nonempty = value is not None or bool(buf.getvalue().strip()) or bool(files)
            record.update({"status": "runnable_synthetic" if nonempty else "blocked", "reason": "" if nonempty else "no_output", "output": str(out), "elapsed": elapsed})
        except Exception as exc:
            record["reason"] = f"{type(exc).__name__}: {str(exc)[:300]}"
            record["trace"] = traceback.format_exc()[-1000:]
        finally:
            os.chdir(old)
        results.append(record)
        print(json.dumps(record, ensure_ascii=False))

    summary = {
        "tools": len(results),
        "runnable_synthetic": sum(1 for r in results if r["status"] == "runnable_synthetic"),
        "blocked": sum(1 for r in results if r["status"] == "blocked"),
        "validated": 0,
    }
    (args.out / "summary.json").write_text(json.dumps({"summary": summary, "results": results}, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(summary))
    return 0

if __name__ == "__main__":
    raise SystemExit(main())
