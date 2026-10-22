"""Run one fixed, reviewed upstream function; never accepts Python code or imports arbitrary tools."""
from __future__ import annotations

import ast
import hashlib
import inspect
import json
from pathlib import Path
import sys


def execute(request: dict) -> dict:
    if request.get("tool") != "find_restriction_sites":
        raise ValueError("reviewed_tool_not_allowed")
    root = Path(__file__).resolve().parents[2]
    source = root / "upstream/biomni/biomni/tool/molecular_biology.py"
    locked = json.loads((Path(__file__).parent / "SOURCE.lock.json").read_text(encoding="utf-8"))
    raw = source.read_bytes().replace(b"\r\n", b"\n")
    actual_sha = hashlib.sha256(raw).hexdigest()
    if actual_sha != locked["files"]["biomni/tool/molecular_biology.py"]:
        raise ValueError("reviewed_source_lock_mismatch")
    tree = ast.parse(raw.decode("utf-8"))
    matches = [node for node in tree.body if isinstance(node, ast.FunctionDef) and node.name == request["tool"]]
    if len(matches) != 1 or matches[0].decorator_list:
        raise ValueError("reviewed_source_invalid")
    args = request.get("args")
    if not isinstance(args, dict) or set(args) != {"dna_sequence", "enzymes", "is_circular"}:
        raise ValueError("reviewed_arguments_invalid")
    sequence = args["dna_sequence"]
    enzymes = args["enzymes"]
    import re
    if not isinstance(sequence, str) or not 1 <= len(sequence) <= 100_000 or not re.fullmatch(r"[ACGTRYSWKMBDHVNacgtryswkmbdhvn]+", sequence):
        raise ValueError("reviewed_sequence_invalid")
    if not isinstance(enzymes, list) or not 1 <= len(enzymes) <= 16 or len(set(enzymes)) != len(enzymes):
        raise ValueError("reviewed_enzymes_invalid")
    if any(not isinstance(enzyme, str) or not re.fullmatch(r"[A-Z][A-Za-z0-9]{0,31}", enzyme) for enzyme in enzymes):
        raise ValueError("reviewed_enzymes_invalid")
    if not isinstance(args["is_circular"], bool):
        raise ValueError("reviewed_topology_invalid")
    # The fixed source function uses only these two upstream imports. Extracting
    # its reviewed AST avoids loading unrelated pandas/network modules. Its body
    # and signature are reused unchanged; it has no file, network or spawn calls.
    import Bio
    from Bio import Restriction
    from Bio.Seq import Seq
    namespace = {"Seq": Seq, "Restriction": Restriction}
    module = ast.Module(body=matches, type_ignores=[])
    exec(compile(module, str(source), "exec"), namespace)
    function = namespace[request["tool"]]
    bound = inspect.signature(function).bind(**args)
    result = function(*bound.args, **bound.kwargs)
    return {"tool": request["tool"], "result": result, "provenance": {
        "source": "upstream/biomni/biomni/tool/molecular_biology.py",
        "sourceSha256": actual_sha,
        "implementationAstHash": hashlib.sha256(ast.dump(matches[0], include_attributes=False).encode()).hexdigest(),
        "biopythonVersion": Bio.__version__,
        "execution": "reviewed-upstream-function-child",
    }}


if __name__ == "__main__":
    try:
        body = sys.stdin.buffer.read(1_100_001)
        if len(body) > 1_100_000:
            raise ValueError("reviewed_request_too_large")
        request = json.loads(body)
        print(json.dumps(execute(request), ensure_ascii=False, separators=(",", ":")))
    except Exception as error:
        # Avoid persisting input data or arbitrary exception strings in logs.
        print(json.dumps({"error": type(error).__name__}), file=sys.stderr)
        raise SystemExit(2)
