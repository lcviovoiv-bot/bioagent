"""Run fixed, reviewed upstream functions; never accepts Python code or imports arbitrary tools.

Each supported tool is a named, undecorated function in the locked upstream
`biomni/tool/molecular_biology.py`. The whole file's SHA256 is checked against
SOURCE.lock.json, the exact function(s) are extracted by name (dependency
order), their signature and body are reused unchanged, and only the fixed
namespace imports they need are injected. No model code, shell, file, network
or subprocess is reachable from inside these functions.
"""
from __future__ import annotations

import ast
import hashlib
import inspect
import json
import re
from pathlib import Path
import sys

SOURCE_PATH = "upstream/biomni/biomni/tool/molecular_biology.py"
LOCK_KEY = "biomni/tool/molecular_biology.py"
IUPAC_BASES = re.compile(r"[ACGTRYSWKMBDHVNacgtryswkmbdhvn]+")
ENZYME_NAME = re.compile(r"[A-Z][A-Za-z0-9]{0,31}")

# Dependency-ordered top-level functions each reviewed tool needs. Only these
# names are ever extracted; anything else in the module is never executed.
TOOL_FUNCTIONS = {
    "find_restriction_sites": ["find_restriction_sites"],
    "pcr_simple": ["align_sequences", "pcr_simple"],
}


def _namespace_for(tool: str) -> dict:
    # The fixed source functions use only these upstream imports. Extracting
    # their reviewed ASTs avoids loading unrelated pandas/network modules.
    import Bio
    from Bio.Seq import Seq
    if tool == "find_restriction_sites":
        from Bio import Restriction
        return {"Seq": Seq, "Restriction": Restriction, "biopythonVersion": Bio.__version__}
    return {"Seq": Seq, "biopythonVersion": Bio.__version__}


def _validate_find_restriction_sites(args: dict) -> None:
    if set(args) != {"dna_sequence", "enzymes", "is_circular"}:
        raise ValueError("reviewed_arguments_invalid")
    sequence = args["dna_sequence"]
    enzymes = args["enzymes"]
    if not isinstance(sequence, str) or not 1 <= len(sequence) <= 100_000 or not IUPAC_BASES.fullmatch(sequence):
        raise ValueError("reviewed_sequence_invalid")
    if not isinstance(enzymes, list) or not 1 <= len(enzymes) <= 16 or len(set(enzymes)) != len(enzymes):
        raise ValueError("reviewed_enzymes_invalid")
    if any(not isinstance(enzyme, str) or not ENZYME_NAME.fullmatch(enzyme) for enzyme in enzymes):
        raise ValueError("reviewed_enzymes_invalid")
    if not isinstance(args["is_circular"], bool):
        raise ValueError("reviewed_topology_invalid")


def _validate_pcr_simple(args: dict) -> None:
    if not {"sequence", "forward_primer", "reverse_primer"} <= set(args) <= {"sequence", "forward_primer", "reverse_primer", "circular"}:
        raise ValueError("reviewed_arguments_invalid")
    sequence = args["sequence"]
    if not isinstance(sequence, str) or not 1 <= len(sequence) <= 100_000 or not IUPAC_BASES.fullmatch(sequence):
        raise ValueError("reviewed_sequence_invalid")
    for key in ("forward_primer", "reverse_primer"):
        primer = args[key]
        # Bound primer length: align_sequences is O(sequence * primer); an
        # unbounded primer would turn the reviewed child into a DoS.
        if not isinstance(primer, str) or not 1 <= len(primer) <= 500 or not IUPAC_BASES.fullmatch(primer):
            raise ValueError("reviewed_primer_invalid")
    if "circular" in args and not isinstance(args["circular"], bool):
        raise ValueError("reviewed_topology_invalid")


def execute(request: dict) -> dict:
    tool = request.get("tool")
    if tool not in TOOL_FUNCTIONS:
        raise ValueError("reviewed_tool_not_allowed")
    root = Path(__file__).resolve().parents[2]
    source = root / SOURCE_PATH
    locked = json.loads((Path(__file__).parent / "SOURCE.lock.json").read_text(encoding="utf-8"))
    raw = source.read_bytes().replace(b"\r\n", b"\n")
    actual_sha = hashlib.sha256(raw).hexdigest()
    if actual_sha != locked["files"][LOCK_KEY]:
        raise ValueError("reviewed_source_lock_mismatch")
    tree = ast.parse(raw.decode("utf-8"))
    by_name = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}
    functions = []
    for name in TOOL_FUNCTIONS[tool]:
        node = by_name.get(name)
        if node is None or node.decorator_list:
            raise ValueError("reviewed_source_invalid")
        functions.append(node)

    args = request.get("args")
    if not isinstance(args, dict):
        raise ValueError("reviewed_arguments_invalid")
    if tool == "find_restriction_sites":
        _validate_find_restriction_sites(args)
    else:
        _validate_pcr_simple(args)

    namespace = _namespace_for(tool)
    module = ast.Module(body=functions, type_ignores=[])
    exec(compile(module, str(source), "exec"), namespace)
    function = namespace[tool]
    bound = inspect.signature(function).bind(**args)
    result = function(*bound.args, **bound.kwargs)
    provenance = {
        "source": SOURCE_PATH,
        "sourceSha256": actual_sha,
        "implementationAstHash": hashlib.sha256(ast.dump(functions[-1], include_attributes=False).encode()).hexdigest(),
        "biopythonVersion": namespace["biopythonVersion"],
        "execution": "reviewed-upstream-function-child",
    }
    if tool == "pcr_simple":
        # pcr_simple reuses align_sequences verbatim; record the full dependency
        # set so multi-product/mismatch/circular behaviour stays auditable.
        provenance["implementationAstHashes"] = {
            name: hashlib.sha256(ast.dump(node, include_attributes=False).encode()).hexdigest()
            for name, node in zip(TOOL_FUNCTIONS[tool], functions)
        }
    return {"tool": tool, "result": result, "provenance": provenance}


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
