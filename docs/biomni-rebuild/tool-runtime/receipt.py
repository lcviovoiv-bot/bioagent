#!/usr/bin/env python3
"""Record an execution receipt without ever inventing success.

Usage:
  python receipt.py --tool biochemistry.analyze_circular_dichroism_spectra \
    --image sha256:... --input in.json --output out.txt -- python /work/run_tool.py

A receipt becomes `runnable` only when the command exits 0 AND the declared
output exists. It becomes `validated` only when the caller supplies a separate
validation assertion; this script never infers scientific validity.
"""
import argparse
import datetime as dt
import hashlib
import json
import pathlib
import subprocess

def sha256(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()

def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--tool", required=True)
    ap.add_argument("--image", default="")
    ap.add_argument("--input", type=pathlib.Path)
    ap.add_argument("--output", type=pathlib.Path)
    ap.add_argument("--timeout", type=int, default=600)
    ap.add_argument("--validation", default="")
    ap.add_argument("--receipts", type=pathlib.Path, default=pathlib.Path("tool-execution-receipts.json"))
    ap.add_argument("command", nargs=argparse.REMAINDER)
    args = ap.parse_args()
    command = args.command[1:] if args.command[:1] == ["--"] else args.command
    if not command:
        ap.error("command required")

    started = dt.datetime.now(dt.timezone.utc).isoformat()
    try:
        proc = subprocess.run(command, text=True, capture_output=True, timeout=args.timeout)
        exit_code = proc.returncode
        stdout = proc.stdout
        stderr = proc.stderr
        timed_out = False
    except subprocess.TimeoutExpired as exc:
        exit_code = 124
        stdout = (exc.stdout or "") if isinstance(exc.stdout, str) else ""
        stderr = "timeout"
        timed_out = True

    output_ok = bool(args.output and args.output.is_file() and args.output.stat().st_size > 0)
    runnable = exit_code == 0 and output_ok and not timed_out
    receipt = {
        "tool": args.tool,
        "image": args.image,
        "command": command,
        "startedAt": started,
        "endedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "exitCode": exit_code,
        "timedOut": timed_out,
        "inputSha256": sha256(args.input) if args.input and args.input.is_file() else None,
        "outputSha256": sha256(args.output) if output_ok else None,
        "stdoutSha256": hashlib.sha256(stdout.encode()).hexdigest(),
        "stderrSha256": hashlib.sha256(stderr.encode()).hexdigest(),
        "outputPresent": output_ok,
        "status": "runnable" if runnable else "failed",
        "validated": False,
        "validation": args.validation,
    }

    doc = {"schemaVersion": 1, "receipts": []}
    if args.receipts.exists():
        doc = json.loads(args.receipts.read_text(encoding="utf-8"))
    doc.setdefault("receipts", []).append(receipt)
    doc["summary"] = {
        "total": len(doc["receipts"]),
        "runnable": sum(1 for r in doc["receipts"] if r.get("status") == "runnable"),
        "validated": sum(1 for r in doc["receipts"] if r.get("validated") is True),
    }
    args.receipts.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(receipt, ensure_ascii=False))
    return 0 if runnable else 1

if __name__ == "__main__":
    raise SystemExit(main())
