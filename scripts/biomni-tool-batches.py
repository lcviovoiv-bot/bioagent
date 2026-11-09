#!/usr/bin/env python3
"""Generate the WP4 A/B/C tool batch inventory and its Markdown report.

Inputs (all static, no upstream code is imported or executed here):

  data/biomni-tools/tool-matrix.json          229 registry-joined tools (source of truth for the denominator)
  data/biomni-tools/inventory.json            AST inventory of upstream/biomni (224 schemas + function list)
  data/biomni-tools/tool-runtime-matrix.json  per-tool static dependency probe (network/gpu/missing packages)
  data/biomni-tools/tool-runtime-blockers.json per-tool module-import probe
  docs/biomni-tools/registry-params-20261109.json TypeScript registry snapshot (scripts/dump-biomni-registry-params.ts)
  src/lib/agent/biomni/data-lake-catalog.json 76 data-lake file ids
  upstream/biomni/biomni/tool/*.py            upstream function source, parsed with ast (never imported)

Outputs:

  docs/biomni-tools/tool-batches-20261109.json machine-readable rows + evidence
  docs/biomni-tools/TOOL-BATCHES-20261109.md   report

Batch rules (see the report's method section; every rule is a stated field, not a guess):

  C  if any of: data-lake path/catalog id, GPU tag, external binary, credentialed
     Synapse dataset, upstream module import failed in the CPU probe.
  B  if the tool issues a public-DB/API network call (runtime probe `network`, or a
     listed source override where the probe is demonstrably wrong).
  A  otherwise: no network, no lake, no GPU, no external binary, no credentials.

Run: python scripts/biomni-tool-batches.py
"""

from __future__ import annotations

import ast
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
TODAY = "20261109"

MATRIX_PATH = ROOT / "data" / "biomni-tools" / "tool-matrix.json"
INVENTORY_PATH = ROOT / "data" / "biomni-tools" / "inventory.json"
RUNTIME_PATH = ROOT / "data" / "biomni-tools" / "tool-runtime-matrix.json"
BLOCKERS_PATH = ROOT / "data" / "biomni-tools" / "tool-runtime-blockers.json"
REGISTRY_PATH = ROOT / "docs" / "biomni-tools" / f"registry-params-{TODAY}.json"
LAKE_CATALOG_PATH = ROOT / "src" / "lib" / "agent" / "biomni" / "data-lake-catalog.json"
TOOL_DIR = ROOT / "upstream" / "biomni" / "biomni" / "tool"
OFFLINE_TOOLS_PATH = ROOT / "services" / "biomni-worker" / "offline_tools.py"

OUT_JSON = ROOT / "docs" / "biomni-tools" / f"tool-batches-{TODAY}.json"
OUT_MD = ROOT / "docs" / "biomni-tools" / f"TOOL-BATCHES-{TODAY}.md"

STDLIB = set(sys.stdlib_module_names) | {"__future__"}

# Import root -> installable package name (only where the root is not the package name).
DEP_DISPLAY = {
    "Bio": "biopython",
    "sklearn": "scikit-learn",
    "skimage": "scikit-image",
    "cv2": "opencv-python-headless",
    "yaml": "pyyaml",
    "PIL": "Pillow",
    "bs4": "beautifulsoup4",
    "PyPDF2": "PyPDF2",
    "SimpleITK": "SimpleITK",
    "nibabel": "nibabel",
    "nnunet": "nnunet",
    "torch": "torch",
    "esm": "fair-esm",
    "scanpy": "scanpy",
    "anndata": "anndata",
    "scvi": "scvi-tools",
    "harmony": "harmonypy",
    "multiprocessing": "stdlib",
}

# Third-party roots that make a module non importable in a stdlib-only sandbox.
NETWORK_ROOTS = {
    "requests",
    "urllib",
    "urllib3",
    "http",
    "httpx",
    "aiohttp",
    "Bio",
    "pymed",
    "arxiv",
    "scholarly",
    "googlesearch",
    "anthropic",
    "openai",
    "langchain_core",
    "langchain",
    "gget",
    "pybiomart",
    "gseapy",
    "selenium",
    "websocket",
}

# External command-line binaries that upstream tool bodies invoke via subprocess.
BINARY_TOKENS = {
    "prokka": "prokka",
    "plannotate": "plannotate",
    "macs2": "macs2",
    "macs3": "macs2",
    "homer": "HOMER",
    "findMotifs.pl": "HOMER",
    "muscle": "MUSCLE",
    "FastTree": "FastTree",
    "fasttree": "FastTree",
    "iqtree": "IQ-TREE",
    "iqtree2": "IQ-TREE",
    "bwa": "BWA",
    "samtools": "samtools",
    "bcftools": "bcftools",
    "vep": "VEP",
    "snpeff": "SnpEff",
    "bcftools": "bcftools",
    "plink": "PLINK 2.0",
    "plink2": "PLINK 2.0",
    "gcta64": "GCTA",
    "docker": "docker",
    "git clone": "git",
    "pip install": "pip",
    "conda create": "conda",
    "conda run": "conda",
    "autosite": "AutoSite",
    "vina": "AutoDock Vina",
    "diffdock": "DiffDock",
}

# runtime-matrix `network` is a static AST probe; these entries are demonstrably wrong.
# Each override carries the line evidence recorded in the report.
NETWORK_OVERRIDES = {
    ("database", "blast_sequence"): "Bio.Blast.NCBIWWW.qblast",
    ("molecular_biology", "get_gene_coding_sequence"): "Bio.Entrez.efetch",
    ("literature", "advanced_web_search_claude"): "anthropic client + googlesearch",
}

# Source-level network calls, checked over the function body plus its same-module
# helper closure. This is a *second* signal next to tool-runtime-matrix `network`,
# because the prior AST probe misses calls reached through two helpers or classes.
NETWORK_TOKEN_PATTERNS = [
    r"\brequests\.",
    r"\burllib\b",
    r"NCBIWWW",
    r"\bEntrez\.",
    r"_make_api_request",
    r"_query_ncbi_database",
    r"googlesearch",
    r"\bpymed\b",
    r"\bscholarly\b",
    r"\barxiv\b",
    r"\bgget\.",
    r"pybiomart",
    r"\banthropic\b",
    r"\bopenai\b",
    r"_query_llm_for_api",
    r"BASE_URL\s*=",
    r"\bclient\.query",
    r"api\.fda\.gov",
    r"\.enrichr\(",
]
NETWORK_TOKEN_RE = re.compile("|".join(NETWORK_TOKEN_PATTERNS))

# Pretrained model / weight downloads run behind a network fetch of model artifacts,
# so these tools are C (GPU/model-weights) even when the AST probe sees no URL literal.
MODEL_WEIGHT_TOKEN_RE = re.compile(
    r"DeepPurpose|from tdc import|model_pretrained|from transformers|ChatNT|cellpose|"
    r"esm\.pretrained|scvi\.|scvi-tools|pyscreener"
)
MODEL_WEIGHT_PACKAGES = {
    "DeepPurpose",
    "PyTDC",
    "transformers",
    "cellpose",
    "fair-esm",
    "scvi-tools",
    "accelerate",
}

# Tools whose upstream schema name has no same-named function (AST inventory mismatch).
NAME_MISMATCH = {
    ("bioimaging", "create_registration_visualization"): "create_segmentation_visualization"
}

REGISTRY_ONLY_BATCH = {
    # module, name -> (batch, why)
    ("data_lake", "list_biomni_data_lake"): (
        "A",
        "registry-only: reads the local data-lake catalog JSON; no upstream biomni/tool/ function",
    ),
    ("data_lake", "search_biomni_data_lake"): (
        "A",
        "registry-only: reads the local data-lake catalog JSON; no upstream biomni/tool/ function",
    ),
    ("data_lake", "describe_biomni_data_lake_file"): (
        "C",
        "registry-only: previews a data-lake file when BIOMNI_DATA_LAKE_PATH is mounted",
    ),
    ("source_catalog", "list_official_biomni_tools"): (
        "A",
        "registry-only: reads the locked official source catalog; no upstream biomni/tool/ function",
    ),
    ("a1_proposal", "propose_official_biomni_research"): (
        "C",
        "registry-only: requires the A1 kernel + model API to draft a plan (routed)",
    ),
}

URL_RE = re.compile(r"https?://[^\s\"'`)]+")


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def dep_name(root: str) -> str:
    if root in STDLIB:
        return ""
    return DEP_DISPLAY.get(root, root)


def is_third_party(root: str) -> bool:
    return root not in STDLIB and root not in {"", "biomni", "typing", "collections"}


class ModuleInfo:
    """AST facts for one upstream module file. Never imports the module."""

    def __init__(self, module: str, path: Path):
        self.module = module
        self.path = path
        self.src = path.read_text(encoding="utf-8")
        self.tree = ast.parse(self.src)
        # module-level import bindings: local name -> root package
        self.module_bindings: dict[str, str] = {}
        for node in self.tree.body:
            if isinstance(node, ast.Import):
                for alias in node.names:
                    self.module_bindings[alias.asname or alias.name.split(".")[0]] = alias.name.split(".")[0]
            elif isinstance(node, ast.ImportFrom) and node.module:
                root = node.module.split(".")[0]
                for alias in node.names:
                    self.module_bindings[alias.asname or alias.name] = root
        self.funcs = {
            node.name: node
            for node in self.tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        self.classes = {
            node.name: node for node in self.tree.body if isinstance(node, ast.ClassDef)
        }

    def segment(self, node: ast.AST) -> str:
        return ast.get_source_segment(self.src, node) or ""

    def facts(self, node: ast.AST) -> dict:
        """Imports, referenced names, in-function imports and called helpers."""
        body = self.segment(node)
        in_imports: set[str] = set()
        used_names: set[str] = set()
        called: set[str] = set()
        for inner in ast.walk(node):
            if isinstance(inner, ast.Import):
                in_imports |= {a.name.split(".")[0] for a in inner.names}
            elif isinstance(inner, ast.ImportFrom) and inner.module:
                in_imports.add(inner.module.split(".")[0])
            elif isinstance(inner, ast.Name):
                used_names.add(inner.id)
            elif isinstance(inner, ast.Call) and isinstance(inner.func, ast.Name):
                called.add(inner.func.id)
        module_used = {root for name, root in self.module_bindings.items() if name in used_names}
        helpers = {name for name in called if name in self.funcs and name != getattr(node, "name", None)}
        return {
            "body": body,
            "in_imports": sorted(in_imports),
            "module_used": sorted(module_used),
            "helpers": sorted(helpers),
        }


def build_ast_index(modules: set[str]) -> dict:
    index = {}
    for module in sorted(modules):
        path = TOOL_DIR / f"{module}.py"
        if path.exists():
            index[module] = ModuleInfo(module, path)
    return index


def helper_evidence(info: ModuleInfo, node: ast.AST) -> dict:
    """Transitive closure over same-module helper functions/classes called from `node`.

    Depth is capped at 6 so a `main()`-style hub cannot pull the whole module in.
    Prior tool-runtime docs used one hop; two hops were already needed for
    `lab_automation` (function -> _load_pylabrobot_tutorial_content -> _collect_docs_from_github_zip).
    """
    bodies = [info.segment(node)]
    helpers: list[str] = []
    scanned: set[str] = set()
    queue = [
        call.func.id
        for call in ast.walk(node)
        if isinstance(call, ast.Call) and isinstance(call.func, ast.Name)
    ]
    depth = 0
    while queue and depth < 6:
        depth += 1
        next_queue: list[str] = []
        for name in queue:
            if name in scanned:
                continue
            scanned.add(name)
            target = info.funcs.get(name) or info.classes.get(name)
            if target is None:
                continue
            helpers.append(name)
            bodies.append(info.segment(target))
            next_queue.extend(
                call.func.id
                for call in ast.walk(target)
                if isinstance(call, ast.Call) and isinstance(call.func, ast.Name)
            )
        queue = next_queue
    return {
        "bodies": bodies,
        "helpers": sorted(helpers),
        "urls": {u.rstrip(".,;:") for body in bodies for u in URL_RE.findall(body)},
    }


def classify_api_hosts(urls: set[str]) -> list[str]:
    hosts = set()
    for url in urls:
        match = re.match(r"https?://([^/]+)", url)
        if match:
            hosts.add(match.group(1))
    return sorted(hosts)


def canonical_binaries(labels) -> list[str]:
    """Dedupe binary labels case-insensitively, preferring the canonical uppercase form."""
    canonical: dict[str, str] = {}
    for label in labels:
        key = label.casefold()
        current = canonical.get(key)
        if current is None or (label.isupper() and not current.isupper()):
            canonical[key] = label
    return sorted(canonical.values(), key=str.casefold)


def extract_data_lake_ids(text: str, lake_ids: list[str]) -> list[str]:
    return [lake_id for lake_id in lake_ids if lake_id in text]


def main() -> int:
    matrix = load_json(MATRIX_PATH)
    inventory = load_json(INVENTORY_PATH)
    runtime = load_json(RUNTIME_PATH)
    blockers = load_json(BLOCKERS_PATH)
    registry = load_json(REGISTRY_PATH)
    lake_catalog = load_json(LAKE_CATALOG_PATH)
    lake_ids = [entry["id"] for entry in lake_catalog]

    inventory_tools = inventory["sources"][0]["tools"]
    inventory_by_key = {(t["module"], t["name"]): t for t in inventory_tools}
    # Schema pickles shipped inside the upstream package tree are import-time local data,
    # not data-lake downloads. Several share a filename with a data-lake catalog entry
    # (gwas_catalog.pkl, hp.obo), so exclude every file that ships in tool/schema_db.
    schema_db = TOOL_DIR / "schema_db"
    vendored_schema_ids = {p.name for p in schema_db.iterdir()} if schema_db.exists() else set()
    lake_ids = [i for i in lake_ids if i not in vendored_schema_ids]
    runtime_by_key = {(t["module"], t["name"]): t for t in runtime["tools"]}
    blockers_by_key = {(t["module"], t["name"]): t for t in blockers["tools"]}
    registry_by_key = {(t["module"], t["name"]): t for t in registry["tools"]}

    offline_names = set()
    if OFFLINE_TOOLS_PATH.exists():
        offline_tree = ast.parse(OFFLINE_TOOLS_PATH.read_text(encoding="utf-8"))
        offline_names = {
            node.name
            for node in offline_tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }

    modules = {t["module"] for t in matrix["tools"]}
    ast_index = build_ast_index({m for m in modules if (TOOL_DIR / f"{m}.py").exists()})

    rows = []
    c_reasons = Counter()
    for tool in matrix["tools"]:
        module, name = tool["module"], tool["name"]
        key = (module, name)
        inv = inventory_by_key.get(key)
        rt = runtime_by_key.get(key)
        blocker = blockers_by_key.get(key)
        reg = registry_by_key.get(key)
        reasons: list[str] = []
        batch: str | None = None

        upstream_function = name
        upstream_node = None
        info = ast_index.get(module)
        if name not in NAME_MISMATCH and info is not None and name in info.funcs:
            upstream_node = info.funcs[name]
        facts = {"body": "", "in_imports": [], "module_used": [], "helpers": []}
        helper = {"urls": set(), "bodies": [""], "helpers": []}
        if info is not None and upstream_node is not None:
            facts = info.facts(upstream_node)
            helper = helper_evidence(info, upstream_node)

        all_body = "\n".join(helper["bodies"])
        lake_param = False
        if inv:
            param_names = [p["name"] for p in inv.get("required", [])] + [
                p["name"] for p in inv.get("optional", [])
            ]
            lake_param = "data_lake_path" in param_names
        lake_refs = extract_data_lake_ids(all_body, lake_ids)
        urls = {u.rstrip(".,;:") for u in helper["urls"]}
        # URL literals in an A-batch body are documentation/output text (e.g. the
        # curated glycoengineering resource list), not API calls: only a B/C row
        # records them as API hosts. The raw literals stay in `urlLiterals`.
        api_hosts = classify_api_hosts(urls)
        binaries = sorted({label for token, label in BINARY_TOKENS.items() if token in all_body})
        has_subprocess = bool(re.search(r"subprocess\.|os\.system", all_body))
        rt_binaries = list(rt["missingBinaries"]) if rt else []
        credentials = []
        if "SYNAPSE_AUTH_TOKEN" in all_body or "synapseclient" in all_body:
            credentials.append("SYNAPSE_AUTH_TOKEN")
        protocols_token = (
            "PROTOCOLS_IO_ACCESS_TOKEN" in all_body
            or "BIOMNI_PROTOCOLS_IO_ACCESS_TOKEN" in all_body
        )
        if protocols_token:
            credentials.append("PROTOCOLS_IO_ACCESS_TOKEN")
        llm_prompt_mode = bool(re.search(r"_query_llm_for_api|from biomni\.llm|import biomni\.llm", all_body))

        # ---- C tier (fail closed: data lake / GPU / external binary / licensed credential / unimportable module)
        if lake_param or lake_refs:
            batch = "C"
            reasons.append("data-lake")
            c_reasons["data-lake"] += 1
        if rt and rt.get("gpu"):
            batch = "C"
            reasons.append("gpu")
            c_reasons["gpu"] += 1
        if rt_binaries or (has_subprocess and binaries):
            batch = "C"
            reasons.append("external-binary")
            c_reasons["external-binary"] += 1
        model_weight_tokens = sorted(set(MODEL_WEIGHT_TOKEN_RE.findall(all_body)))
        missing_model_packages = sorted(
            MODEL_WEIGHT_PACKAGES & set(rt["missingPackages"] if rt else [])
        )
        if model_weight_tokens or missing_model_packages:
            batch = "C"
            reasons.append("model-weights")
            c_reasons["model-weights"] += 1
        # Synapse is private licensed data; a Protocols.io token is still a public API.
        if "SYNAPSE_AUTH_TOKEN" in credentials:
            batch = "C"
            reasons.append("credentialed-data")
            c_reasons["credentialed-data"] += 1
        if blocker and blocker.get("moduleImport") != "ok":
            batch = "C"
            reasons.append("module-import-failed")
            c_reasons["module-import-failed"] += 1

        # ---- B tier (public database / web API)
        network_evidence = ""
        if rt and rt.get("network"):
            network_evidence = "tool-runtime-matrix.json network=true"
        if key in NETWORK_OVERRIDES:
            network_evidence = f"source override: {NETWORK_OVERRIDES[key]}"
        source_network = sorted(set(NETWORK_TOKEN_RE.findall(all_body)))
        if not network_evidence and source_network:
            network_evidence = "source token: " + "、".join(source_network)
        if network_evidence and batch != "C":
            batch = "B"
            reasons.append("network")
        if batch is None:
            batch = "A"

        if key in REGISTRY_ONLY_BATCH:
            forced, why = REGISTRY_ONLY_BATCH[key]
            batch = forced
            reasons = ["registry-only"]
            if forced == "C":
                c_reasons["registry-only"] += 1

        # ---- dependencies
        call_deps = sorted(
            {dep_name(r) for r in facts["in_imports"] + facts["module_used"] if is_third_party(r)}
        )
        import_deps = sorted({dep_name(r) for r in info.module_bindings.values() if is_third_party(r)}) if info else []
        deps = call_deps
        if batch == "B":
            deps = sorted(set(call_deps) | {"requests"})
        if batch == "A" and not deps:
            deps = []
        stdlib_only = batch == "A" and not call_deps and not facts["in_imports"]

        upstream = None
        if info is not None and upstream_node is not None:
            upstream = {
                "file": f"upstream/biomni/biomni/tool/{module}.py",
                "line": upstream_node.lineno,
                "endLine": upstream_node.end_lineno,
                "function": upstream_function,
            }
        elif key in NAME_MISMATCH:
            target = NAME_MISMATCH[key]
            node = info.funcs.get(target) if info else None
            upstream = {
                "file": f"upstream/biomni/biomni/tool/{module}.py",
                "line": node.lineno if node else None,
                "endLine": node.end_lineno if node else None,
                "function": target,
                "nameMismatch": f"schema `{name}` has no function; nearest function is `{target}`",
            }

        rows.append(
            {
                "module": module,
                "name": name,
                "kind": tool["kind"],
                "registered": tool["registered"],
                "inInventory": tool["inInventory"],
                "batch": batch,
                "reasons": reasons,
                "stdlibOnly": stdlib_only,
                "upstream": upstream,
                "runtimeDeps": call_deps,
                "importDeps": import_deps,
                "apiHosts": api_hosts if batch != "A" else [],
                "urlLiterals": sorted(urls),
                "networkEvidence": network_evidence,
                "llmPromptMode": llm_prompt_mode,
                "sourceNetworkTokens": source_network,
                "lakeFiles": lake_refs,
                "lakeParam": lake_param,
                "binaries": canonical_binaries(
                    set(rt_binaries) | (set(binaries) if has_subprocess else set())
                ),
                "modelWeightTokens": model_weight_tokens,
                "credentials": credentials,
                "helpers": helper["helpers"],
                "registryNeeds": reg["needs"] if reg else [],
                "offlineMirror": name in offline_names,
                "runtimeStatus": rt.get("environmentStatus") if rt else None,
                "missingPackages": list(rt["missingPackages"]) if rt else [],
                "blockerReasons": list(blocker["reasons"]) if blocker else [],
                "paramParity": tool.get("paramParity"),
            }
        )

    rows.sort(key=lambda r: (r["batch"], r["module"], r["name"]))
    batch_counts = Counter(r["batch"] for r in rows)
    a_stdlib = sum(1 for r in rows if r["batch"] == "A" and r["stdlibOnly"])
    a_mirror = sum(1 for r in rows if r["batch"] == "A" and r["offlineMirror"])
    b_network = sum(1 for r in rows if r["batch"] == "B" and r["networkEvidence"])
    c_only_reason = sum(1 for r in rows if r["batch"] == "C")

    # ---- 17 parameter differences
    param_diffs = []
    for tool in matrix["tools"]:
        parity = tool.get("paramParity")
        if not parity:
            continue
        key = (tool["module"], tool["name"])
        inv = inventory_by_key.get(key, {})
        reg = registry_by_key.get(key, {})
        python_required = [p["name"] for p in inv.get("required", [])]
        python_optional = [p["name"] for p in inv.get("optional", [])]
        ts_params = [
            {"name": p["name"], "type": p.get("type", ""), "required": p.get("required", False)}
            for p in reg.get("params", [])
        ]
        if not ts_params:
            # reconstruct from the parity diff if the registry snapshot is missing
            ts_names = (set(python_required) | set(python_optional)) - set(parity["pythonOnly"])
            ts_names |= set(parity["tsOnly"])
            ts_params = [{"name": n, "type": "", "required": n in python_required} for n in sorted(ts_names)]
        param_diffs.append(
            {
                "module": tool["module"],
                "name": tool["name"],
                "kind": tool["kind"],
                "pythonRequired": python_required,
                "pythonOptional": python_optional,
                "tsParams": ts_params,
                "pythonOnly": parity["pythonOnly"],
                "tsOnly": parity["tsOnly"],
                "requiredMismatch": parity["requiredMismatch"],
                "impact": impact_for(tool["module"], tool["name"], parity),
                "fix": fix_for(tool["module"], tool["name"], parity, python_required, python_optional),
            }
        )

    summary = {
        "total": len(rows),
        "A": batch_counts["A"],
        "B": batch_counts["B"],
        "C": batch_counts["C"],
        "A_stdlib_only": a_stdlib,
        "A_with_scientific_stack": batch_counts["A"] - a_stdlib,
        "A_with_offline_mirror": a_mirror,
        "B_network_evidence": b_network,
        "C_by_reason": dict(sorted(c_reasons.items())),
        "paramDifferences": len(param_diffs),
        "registryOnly": sum(1 for r in rows if r["reasons"] == ["registry-only"]),
        "nameMismatches": sum(1 for r in rows if r["upstream"] and r["upstream"].get("nameMismatch")),
    }

    artifact = {
        "schemaVersion": 1,
        "generatedBy": "scripts/biomni-tool-batches.py",
        "date": TODAY,
        "method": (
            "static join only: tool-matrix.json (229 registry rows) x inventory.json (224 AST schemas) "
            "x tool-runtime-matrix.json (network/gpu/missing-package probe) x registry snapshot "
            "x upstream/biomni/biomni/tool/*.py AST (function line numbers, body imports, URLs, catalog ids). "
            "No upstream tool is imported or executed."
        ),
        "inputs": {
            "toolMatrix": str(MATRIX_PATH.relative_to(ROOT)),
            "inventory": str(INVENTORY_PATH.relative_to(ROOT)),
            "runtimeMatrix": str(RUNTIME_PATH.relative_to(ROOT)),
            "runtimeBlockers": str(BLOCKERS_PATH.relative_to(ROOT)),
            "registryParams": str(REGISTRY_PATH.relative_to(ROOT)),
            "dataLakeCatalog": str(LAKE_CATALOG_PATH.relative_to(ROOT)),
            "upstreamSources": "upstream/biomni/biomni/tool/*.py",
        },
        "summary": summary,
        "tools": rows,
        "paramDiffs": param_diffs,
    }
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)
    OUT_JSON.write_text(json.dumps(artifact, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    OUT_JSON.write_bytes(OUT_JSON.read_text(encoding="utf-8").replace("\r\n", "\n").encode("utf-8"))

    write_markdown(artifact, matrix, inventory)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    print(f"wrote {OUT_JSON.relative_to(ROOT)}")
    print(f"wrote {OUT_MD.relative_to(ROOT)}")
    return 0


def impact_for(module: str, name: str, parity: dict) -> str:
    ts_registry_only = not parity["pythonOnly"] and parity["tsOnly"]
    if module == "database" and parity["pythonOnly"] and parity["tsOnly"]:
        return (
            "native REST wrapper: TS keeps the direct-identifier parameter and drops the "
            "prompt/endpoint/verbose natural-language parameters"
        )
    if module == "database" and parity["pythonOnly"]:
        return "native REST wrapper drops upstream optional parameters"
    if module == "literature":
        return "native wrapper keeps a direct parameter and drops the upstream fetch/retry knobs"
    if ts_registry_only:
        return "routed tool exposes a shorter routing contract than the upstream signature"
    if parity["requiredMismatch"]:
        return "requiredness differs, and an upstream parameter is missing at the routing layer"
    return "routed plan contract is a strict subset of the upstream signature"


def fix_for(module: str, name: str, parity: dict, python_required: list[str], python_optional: list[str]) -> str:
    parts = []
    if parity["pythonOnly"]:
        parts.append(
            "在 TS schema 保留上游参数的透传位置（至少可选标注 `advanced: true`），"
            "或在 manifest 登记为 `intentional-simplification` 并写明调用方无法使用这些参数"
        )
    if parity["tsOnly"]:
        parts.append(
            "把 TS-only 参数映射回上游参数名（如 `protein_id`→`uniprot_id`、`limit`→`max_results`），"
            "或在 native 实现里做显式转换并加契约测试"
        )
    if parity["requiredMismatch"]:
        for item in parity["requiredMismatch"]:
            parts.append(
                f"`{item['name']}` 上游 required={item['python']}、TS required={item['ts']}，按上游改必填性"
            )
    return "；".join(parts) if parts else "无"


def md_escape(text: str) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def write_markdown(artifact: dict, matrix: dict, inventory: dict) -> None:
    s = artifact["summary"]
    rows = artifact["tools"]
    by_batch = defaultdict(list)
    for row in rows:
        by_batch[row["batch"]].append(row)

    matrix_summary = matrix["summary"]
    inv_counts = inventory["sources"][0]["counts"]
    runtime_summary = load_json(RUNTIME_PATH)["summary"]
    runtime_reasons = load_json(BLOCKERS_PATH)["summary"]["reasons"]

    lines: list[str] = []
    add = lines.append

    add(f"# Biomni 工具 A/B/C 分批清单（{TODAY}）")
    add("")
    add("> 由 `scripts/biomni-tool-batches.py` 从静态证据生成，**不导入、不执行任何上游工具**。")
    add("> 机器可读版本：`docs/biomni-tools/tool-batches-20261109.json`。")
    add("> 本文件所有数字都能追到 JSON 字段或源码行号；没有执行过的东西不写成执行过。")
    add("")
    add("## 1. 结论")
    add("")
    add(f"- 分母 **{s['total']}** 个工具 = `data/biomni-tools/tool-matrix.json` → `summary.matrixTools` = {matrix_summary['matrixTools']}。")
    add(f"- **A 批（可离线）{s['A']} 个**，其中纯标准库 {s['A_stdlib_only']} 个、需要科学计算栈 {s['A_with_scientific_stack']} 个；已有 `services/biomni-worker/offline_tools.py` 镜像 {s['A_with_offline_mirror']} 个。")
    add(f"- **B 批（公共数据库/API）{s['B']} 个**，全部带网络证据（`tool-runtime-matrix.json` `network=true` 或源码 override）。")
    add(f"- **C 批（数据湖/GPU/外部二进制/凭据）{s['C']} 个**。")
    add(f"- 与 tool-matrix 的参数差异 **{s['paramDifferences']}** 条 = `tool-matrix.json` → `summary.paramParityDiffs` = {matrix_summary['paramParityDiffs']}，逐条见第 6 节。")
    add("")
    add("| 批次 | 数量 | 含义 | 运行方式 |")
    add("|---|---|---|---|")
    add(f"| A | {s['A']} | 无网络、无数据湖、无 GPU、无外部二进制、无凭据 | worker 沙箱内直接调用上游函数 |")
    add(f"| B | {s['B']} | 公共数据库/文献 API 网络往返 | worker 出网走 GCP 海外节点 + 白名单 + 速率限制；失败返回上游同样错误文本 |")
    add(f"| C | {s['C']} | 数据湖、GPU/模型权重、外部二进制、凭据数据 | 入口保留、fail closed，错误语义与上游一致 |")
    add("")
    add("## 2. 口径与证据来源")
    add("")
    add("| 证据 | 文件/字段 | 本次用到的值 |")
    add("|---|---|---|")
    add(f"| 工具分母（229） | `data/biomni-tools/tool-matrix.json` → `summary.matrixTools` | {matrix_summary['matrixTools']} |")
    add(f"| 上游 schema 数（224） | `data/biomni-tools/inventory.json` → `sources[0].counts.schemaCount` | {inv_counts['schemaCount']} |")
    add(f"| 上游公开模块函数（229） | `data/biomni-tools/inventory.json` → `sources[0].counts.publicModuleFunctions` | {inv_counts['publicModuleFunctions']} |")
    add(f"| schema 有、函数无（1） | `sources[0].counts.schemaOnlyCount` | {inv_counts['schemaOnlyCount']} |")
    add(f"| 函数有、schema 无（6） | `sources[0].counts.functionOnlyCount` | {inv_counts['functionOnlyCount']} |")
    add(f"| 网络标记工具（57） | `data/biomni-tools/tool-runtime-matrix.json` → 逐条 `tools[].network` | {sum(1 for t in load_json(RUNTIME_PATH)['tools'] if t['network'])} |")
    add(f"| GPU 标记工具（7） | `data/biomni-tools/tool-runtime-matrix.json` → 逐条 `tools[].gpu` | {sum(1 for t in load_json(RUNTIME_PATH)['tools'] if t['gpu'])} |")
    add(f"| 模块导入失败（bioimaging 10） | `data/biomni-tools/tool-runtime-blockers.json` → `tools[].moduleImport != ok` | {sum(1 for t in load_json(BLOCKERS_PATH)['tools'] if t['moduleImport'] != 'ok')} |")
    add(f"| 缺外部二进制（3） | `tool-runtime-matrix.json` → `tools[].missingBinaries` 非空 | {sum(1 for t in load_json(RUNTIME_PATH)['tools'] if t['missingBinaries'])} |")
    add(f"| 数据湖目录（76 个文件） | `src/lib/agent/biomni/data-lake-catalog.json` | {len(load_json(LAKE_CATALOG_PATH))} |")
    add(f"| TS 注册表参数 | `docs/biomni-tools/registry-params-20261109.json`（`scripts/dump-biomni-registry-params.ts` 生成） | {load_json(REGISTRY_PATH)['count']} 个工具 |")
    add(f"| 上游函数行号/函数体 | `upstream/biomni/biomni/tool/*.py`，Python `ast` 解析 | 22 个模块 |")
    add("")
    add("### 2.1 判定规则（C > B > A）")
    add("")
    add("- **C 批**，任一条件的第一个命中即锁 C，全部命中原因都记在 JSON `tools[].reasons`：")
    add("  1. `data-lake`：函数签名有 `data_lake_path`，或函数体（含一层同模块 helper）出现 `data-lake-catalog.json` 里的文件名。")
    add("  2. `gpu`：`tool-runtime-matrix.json` 的 `gpu=true`。")
    add("  3. `external-binary`：`tool-runtime-matrix.json` 的 `missingBinaries` 非空，或函数体 `subprocess`/`os.system` 调外部命令。")
    add("  4. `credentialed-data`：函数体读 `SYNAPSE_AUTH_TOKEN` / `PROTOCOLS_IO_ACCESS_TOKEN`。")
    add("  5. `module-import-failed`：`tool-runtime-blockers.json` 的 `moduleImport != ok`（当前只有 `bioimaging`，缺 `nnunet`）。")
    add("- **B 批**：`tool-runtime-matrix.json` 的 `network=true`；或下方 3 条源码 override（runtime 探针漏报）。")
    add("- **A 批**：以上都不命中。`A_stdlib_only` = 函数体不引用任何第三方 import。")
    add("")
    add("### 2.2 runtime 探针漏报的 3 条网络工具（本次 override，附源码证据）")
    add("")
    add("| 工具 | 源码证据 | 为什么归 B |")
    add("|---|---|---|")
    add("| `database.blast_sequence` | `Bio.Blast.NCBIWWW.qblast`（`upstream/biomni/biomni/tool/database.py:2852` 起） | 探针只看到了 `Bio` 包名，没有展开到 NCBI 网络调用 |")
    add("| `molecular_biology.get_gene_coding_sequence` | `Bio.Entrez.efetch`（`molecular_biology.py` 内该函数体） | 同上 |")
    add("| `literature.advanced_web_search_claude` | `anthropic` 客户端 + `googlesearch`（`literature.py` 内该函数体） | 探针未把 helper 内的 SDK 调用计入 |")
    add("")
    add("### 2.3 两个已知的口径不一致（已核对，不改上游）")
    add("")
    add("1. **schema 名与函数名不一致 1 处**：`inventory.json` → `counts.schemaOnlyCount=1` 就是 `bioimaging.create_registration_visualization`（有 tool schema、无同名函数）；同一模块 `create_segmentation_visualization` 是 `functionOnlyCount` 之一（有函数、无 tool schema）。本表行号指向 `create_segmentation_visualization`。")
    add("2. **注册表 GPU 标记比 runtime 探针多 4 个**：注册表 `needs` 含 `gpu` 的工具 9 个，runtime `gpu=true` 7 个；多出来的 4 个（`analyze_rna_secondary_structure_features`、`create_harmony_embeddings_scRNA`、`compare_protein_structures`、`predict_rna_secondary_structure`）源码里没有 CUDA/权重加载，属于注册表过度标注。本表按源码证据分类，不按 `needs`。")
    add("")
    add("## 3. A 批 —— 可离线（%d 个）" % s["A"])
    add("")
    add("`外部依赖` 列 = 函数体（含一层 helper）实际用到的第三方包；`导入依赖` 见 3.1。`镜像` 列 = `services/biomni-worker/offline_tools.py` 是否已有同名函数（有镜像不等于已验证）。")
    add("")
    add("| # | 上游模块 | 函数 | 上游源码 | 注册 | 外部依赖 | 镜像 | 备注 |")
    add("|---|---|---|---|---|---|---|---|")
    for i, row in enumerate(by_batch["A"], 1):
        src = row["upstream"]
        loc = f"`{src['file'].split('/')[-1]}:{src['line']}`" if src and src["line"] else "—"
        deps = "、".join(row["runtimeDeps"]) if row["runtimeDeps"] else "—（仅标准库）"
        note = "stdlib-only" if row["stdlibOnly"] else "scientific stack"
        if row["reasons"] == ["registry-only"]:
            note = "registry-only"
        if row["missingPackages"]:
            note += "；镜像缺 " + "、".join(row["missingPackages"])
        if row["upstream"] and row["upstream"].get("nameMismatch"):
            note += "；上游 schema/函数名不一致"
        add(
            f"| {i} | {row['module']} | `{row['name']}` | {loc} | {row['kind']} | "
            f"{md_escape(deps)} | {'yes' if row['offlineMirror'] else ''} | {note} |"
        )
    add("")
    add("### 3.1 上游模块 import-time 依赖（决定 worker 镜像必须装什么）")
    add("")
    add("`upstream/biomni/biomni/tool/*.py` 模块顶层 import 的第三方包（AST 提取）。A 批工具要能 import 所属模块，这些包都必须在镜像里；缺任何一个，整个模块的所有工具都会 `ModuleNotFoundError`。")
    add("")
    add("| 上游模块 | 顶层第三方依赖 | 工具数 |")
    add("|---|---|---|")
    import_deps_by_module: dict[str, list[str]] = defaultdict(set)
    for row in rows:
        if row["importDeps"]:
            import_deps_by_module[row["module"]].update(row["importDeps"])
    module_tool_count = Counter(row["module"] for row in rows)
    for module in sorted(module_tool_count):
        deps = sorted(import_deps_by_module.get(module, []))
        add(f"| {module} | {md_escape('、'.join(deps)) if deps else '—'} | {module_tool_count[module]} |")
    add("")
    add("## 4. B 批 —— 公共数据库 / API（%d 个）" % s["B"])
    add("")
    add("`API host` 列从函数体（含一层 helper）里的 URL 字面量提取；“—”表示 endpoint 由参数/内部常量拼出，源码里没有完整字面量（仍然有网络证据）。")
    add("")
    add("| # | 上游模块 | 函数 | 上游源码 | API host | 网络证据 | 镜像 |")
    add("|---|---|---|---|---|---|---|")
    for i, row in enumerate(by_batch["B"], 1):
        src = row["upstream"]
        loc = f"`{src['file'].split('/')[-1]}:{src['line']}`" if src and src["line"] else "—"
        hosts = "、".join(row["apiHosts"]) if row["apiHosts"] else "—"
        add(
            f"| {i} | {row['module']} | `{row['name']}` | {loc} | {md_escape(hosts)} | "
            f"{md_escape(row['networkEvidence'])} | {'yes' if row['offlineMirror'] else ''} |"
        )
    add("")
    add("## 5. C 批 —— 数据湖 / GPU / 外部二进制 / 凭据（%d 个）" % s["C"])
    add("")
    add("| # | 上游模块 | 函数 | 上游源码 | 命中原因 | 具体依赖（数据湖文件 / GPU 包 / 二进制 / 凭据） |")
    add("|---|---|---|---|---|---|")
    for i, row in enumerate(by_batch["C"], 1):
        src = row["upstream"]
        if src and src.get("nameMismatch"):
            loc = "—（schema-only，无同名函数）"
        elif src and src["line"]:
            loc = f"`{src['file'].split('/')[-1]}:{src['line']}`"
        else:
            loc = "—"
        detail = []
        if row["lakeParam"]:
            detail.append("参数 `data_lake_path`")
        if row["lakeFiles"]:
            detail.append("数据湖文件：" + "、".join(row["lakeFiles"]))
        if row["binaries"]:
            detail.append("二进制：" + "、".join(row["binaries"]))
        if row["modelWeightTokens"]:
            detail.append("模型/权重：" + "、".join(row["modelWeightTokens"]))
        if row["credentials"]:
            detail.append("凭据：" + "、".join(row["credentials"]))
        if row["missingPackages"]:
            detail.append("镜像缺包：" + "、".join(row["missingPackages"]))
        if row["reasons"] == ["registry-only"]:
            detail.append(REGISTRY_ONLY_BATCH.get((row["module"], row["name"]), ("", ""))[1])
        add(
            f"| {i} | {row['module']} | `{row['name']}` | {loc} | "
            f"{md_escape(' + '.join(row['reasons']))} | {md_escape('；'.join(detail)) or '—'} |"
        )
    add("")
    add("## 6. 与 tool-matrix 的 17 个参数差异（逐条）")
    add("")
    add("来源：`data/biomni-tools/tool-matrix.json` 每条 `tools[].paramParity`（`category=needs_review`）；上游参数来自 `inventory.json` 的 `required`/`optional`，TS 参数来自 `docs/biomni-tools/registry-params-20261109.json`。")
    add("")
    add("| # | 工具 | 注册类型 | 上游 Python 参数（必填/可选） | TS 参数 | Python 有 TS 无 | TS 有 Python 无 | 必填性不一致 | 影响 | 修法 |")
    add("|---|---|---|---|---|---|---|---|---|---|")
    for i, diff in enumerate(artifact["paramDiffs"], 1):
        py = " / ".join(diff["pythonRequired"]) or "—"
        if diff["pythonOptional"]:
            py += "（可选：" + "、".join(diff["pythonOptional"]) + "）"
        ts = "、".join(
            f"{p['name']}{'*' if p['required'] else ''}" for p in diff["tsParams"]
        ) or "—"
        rm = "、".join(
            f"{m['name']}(TS={m['ts']},Py={m['python']})" for m in diff["requiredMismatch"]
        ) or "—"
        add(
            f"| {i} | `{diff['module']}.{diff['name']}` | {diff['kind']} | {md_escape(py)} | "
            f"{md_escape(ts)} | {md_escape('、'.join(diff['pythonOnly']) or '—')} | "
            f"{md_escape('、'.join(diff['tsOnly']) or '—')} | {md_escape(rm)} | "
            f"{md_escape(diff['impact'])} | {md_escape(diff['fix'])} |"
        )
    add("")
    add("> `TS 参数` 列里 `*` 表示 `required=true`。这 17 条全部是静态名字/必填性比较，类型与默认值仍需人工复核（`tool-matrix.json` 的 `definitions.paramParity` 明确写了这一点）。")
    add("")
    add("## 7. 5 个 registry-only 工具（上游 `biomni/tool/` 无对应函数）")
    add("")
    add("`tool-matrix.json` → `summary.registryOnlyTools` = %d；它们来自 `src/lib/agent/biomni/registry.ts`，不在 224 个上游 schema 里。" % matrix_summary["registryOnlyTools"])
    add("")
    add("| 工具 | 批次 | 依据 |")
    add("|---|---|---|")
    for key, (batch, why) in REGISTRY_ONLY_BATCH.items():
        add(f"| `{key[0]}.{key[1]}` | {batch} | {why} |")
    add("")
    add("## 8. 已知限制（source-insufficient）")
    add("")
    add("- 判定是**静态**的：函数体 import/URL/文件名字面量 + 既有静态探针。`getattr`/动态拼 URL、运行时才决定的依赖不会被识别；`tool-runtime-matrix.json` 自己也声明“import use is resolved by local binding, not by runtime control flow”。")
    add("- “外部依赖”是静态上界：可选分支里的 import 也会被计入（与 `docs/biomni-rebuild/tool-runtime/README.md` 的声明一致）。")
    add("- A 批“可离线”指不需要网络/数据湖/GPU/二进制/凭据，**不代表已验证**：`tool-matrix.json` 的 `summary.validated` 仍是 %d，`runnable` 仍是 %d。" % (matrix_summary["validated"], matrix_summary["runnable"]))
    add("- B 批没有录制响应，所以本次没有 B 批 oracle 断言；harness 已建好（`tests/biomni-tools/`），录制后即可回放。")
    add("- 注册表 `needs` 字段（`gpu`/`large-data`）与源码证据不一致的 4 条 GPU 标注已在 2.3 记录；`large-data` 把 `align_sequences` 等纯本地工具也标了，未采信。")
    add("")
    add("## 9. 复现")
    add("")
    add("```powershell")
    add("npx tsx scripts/dump-biomni-registry-params.ts   # 生成 registry-params-20261109.json")
    add("python scripts/biomni-tool-batches.py            # 生成 JSON + 本文件")
    add("python -B tests/biomni-tools/test_a_batch_oracle.py       # A 批真跑 oracle（7 工具 / 9 用例）")
    add("```")
    add("")
    add("阈值：脚本重跑后 `summary` 与本节数字必须一致；`tests/biomni-tools/tool-batches.test.mjs` 会校验 229 行齐全、批次计数与 JSON 一致、17 条参数差异齐全。")

    OUT_MD.write_text("\n".join(lines) + "\n", encoding="utf-8")
    OUT_MD.write_bytes(OUT_MD.read_text(encoding="utf-8").replace("\r\n", "\n").encode("utf-8"))


if __name__ == "__main__":
    raise SystemExit(main())
