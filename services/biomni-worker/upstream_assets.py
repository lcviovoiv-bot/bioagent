"""Upstream biomni content inventory: descriptions, protocols, schema DBs, manifest.

Why this module exists
----------------------
BioAgent vendors the whole upstream biomni source tree under ``upstream/biomni``
and the integration requirement is *explicit*: nothing from biomni may be dropped
silently. Running the 227 tool functions is ``upstream_bridge.py``'s job; the job
here is the **content and metadata** side:

* the 22 ``tool/tool_description/*.py`` modules that carry biomni's own LLM-facing
  tool schema (224 entries: name, description, required/optional parameters),
* the protocol corpus (``tool/protocols/{addgene,thermofisher}/*.txt``),
* the pickled database schema cache (``tool/schema_db/*.pkl``),
* the MCP example tool, the conda/env definitions, and
* a **complete manifest of every file** in the vendored snapshot, each one
  classified, so "did we skip something?" is answerable from data instead of
  from memory.

The honest accounting matters more than the totals: the description file and the
function file disagree for a handful of names (biomni itself has 4 functions with
no description and 1 description with no function). Those are reported as
``missing`` / ``orphans`` and pinned in the test suite as ``KNOWN_*`` constants —
never back-filled with invented text.

Design constraints
------------------
* **Standard library only at module scope.** This module must import under the
  bare interpreter (``python -S``, no site-packages). It therefore does not
  import numpy/pandas and, crucially, does not import the real ``biomni`` package
  (``biomni/__init__.py`` pulls langchain). Everything is read with ``ast.parse``
  + ``ast.literal_eval`` — the description modules are *never* executed.
* **Self-contained path resolution.** ``tool_root()`` / ``package_root()`` follow
  the same resolution order as ``upstream_bridge`` but are implemented here on
  purpose: importing the bridge would couple the two integration lines (a broken
  bridge must not take the inventory down, and vice versa).
* **Cached, because hashing every file is not free.** Results are memoised per
  resolved root inside the process.
* **Deterministic output.** Paths are POSIX-style relative to the snapshot root,
  digests are computed over LF-normalised bytes, and JSON is emitted with sorted
  keys so two checkouts on two operating systems produce the same document.

Public surface::

    SCHEMA, KINDS, tool_root, package_root, source_root, tool_functions,
    descriptions, description_parse_errors, description_coverage, protocols,
    search_protocols, schema_dbs, content_manifest, coverage_report,
    fallback_classifications, AssetUnavailable
"""

from __future__ import annotations

import ast
import hashlib
import os
import pathlib
import re
from typing import Any

#: Version tag of the JSON document produced by :func:`coverage_report`.
SCHEMA = "bioagent.upstream-assets/v1"

#: Every file in the snapshot must land in exactly one of these buckets.
KINDS = (
    "tool_module",
    "tool_description",
    "protocol_corpus",
    "schema_db",
    "mcp_example",
    "env_definition",
    "data",
    "runtime",
)

#: Repository root (``<repo>/services/biomni-worker/upstream_assets.py`` -> ``<repo>``).
_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]

#: Environment variable that overrides the tool directory (same name as the bridge).
_TOOL_ROOT_ENV = "BIOMNI_TOOL_ROOT"

#: Sandbox layout used by the A1 worker image.
_SANDBOX_TOOL_ROOT = pathlib.Path("/upstream/biomni/biomni/tool")

#: The 22 domain modules of ``biomni/tool``. Any other ``.py`` sitting directly in
#: ``tool/`` (``__init__``, ``tool_registry``) is package plumbing, not a domain.
DOMAIN_MODULES = (
    "biochemistry",
    "bioengineering",
    "bioimaging",
    "biophysics",
    "cancer_biology",
    "cell_biology",
    "database",
    "genetics",
    "genomics",
    "glycoengineering",
    "immunology",
    "lab_automation",
    "literature",
    "microbiology",
    "molecular_biology",
    "pathology",
    "pharmacology",
    "physiology",
    "protocols",
    "support_tools",
    "synthetic_biology",
    "systems_biology",
)

#: Module-level files in the package root that are plumbing, not tool surface.
_RUNTIME_ROOT_FILES = frozenset(
    {
        "__init__.py",
        "config.py",
        "env_desc.py",
        "env_desc_cm.py",
        "llm.py",
        "mcp_client.py",
        "utils.py",
        "version.py",
    }
)

#: Directories whose Python code is biomni's own runtime/benchmark scaffolding.
_RUNTIME_DIRS = {
    "agent": (
        "biomni 自带的 LangGraph/LangChain agent 运行时（任务规划、资源检索、工具调度）。"
        "接入 BioAgent 后由我们自己的编排层承担，属于'上游 agent 实现'而不是工具函数面。"
    ),
    "eval": (
        "biomni 自带的评测脚本（把 biomni 当被测系统跑 benchmark）。"
        "BioAgent 用 services/biomni-worker/test_*.py 里自己的回执体系评测，不消费这份评测驱动。"
    ),
    "task": (
        "biomni 的 benchmark 任务定义（base_task / hle / lab_bench），"
        "是'给 biomni agent 跑什么题'的数据，不是可执行的生物信息学工具。"
    ),
    "know_how": (
        "agent 提示词用的知识库加载器（loader.py）。"
        "它产出的文本指南与语料表按数据资产纳入（kind=data），加载器本身是运行时胶水。"
    ),
    "model": (
        "检索/embedding 模型适配层（retriever.py），"
        "服务于 agent 的资源检索，不提供任何工具函数。"
    ),
    "biorxiv_scripts": (
        "预印本抓取辅助脚本（biorxiv_scripts），是上游的一次性数据采集脚本，不进工具面。"
    ),
}

#: Directory names that are build/VCS artefacts, never upstream content.
_SKIP_DIR_NAMES = frozenset({"__pycache__", ".git", ".pytest_cache", ".ipynb_checkpoints"})

#: Skip files that are OS/editor noise rather than upstream content.
_SKIP_FILE_NAMES = frozenset({".DS_Store", "Thumbs.db"})

#: pathlib-free cache key -> value. Values are built once per resolved root.
_CACHE: dict[tuple[str, str], Any] = {}

#: Files that only got a kind from the extension fallback (must stay empty).
_FALLBACKS: list[str] = []


class AssetUnavailable(RuntimeError):
    """The vendored upstream tree cannot be read (missing or unusable directory)."""


# --------------------------------------------------------------------------- #
# path resolution (deliberately independent of upstream_bridge)
# --------------------------------------------------------------------------- #
def _tool_root_candidates() -> list[pathlib.Path]:
    candidates: list[pathlib.Path] = []
    override = os.environ.get(_TOOL_ROOT_ENV)
    if override:
        candidates.append(pathlib.Path(override))
    candidates.append(_SANDBOX_TOOL_ROOT)
    candidates.append(_REPO_ROOT / "upstream" / "biomni" / "biomni" / "tool")
    return candidates


def tool_root(root: str | pathlib.Path | None = None) -> pathlib.Path:
    """Return the directory holding the upstream ``biomni/tool/*.py`` files.

    Resolution order (identical to ``upstream_bridge.tool_root``, implemented here
    so the two modules stay independent):

    1. ``root`` when given,
    2. ``$BIOMNI_TOOL_ROOT``,
    3. ``/upstream/biomni/biomni/tool`` (A1 worker sandbox layout),
    4. ``<repo>/upstream/biomni/biomni/tool`` (this checkout).

    A candidate only wins when it is a directory containing ``*.py`` files. When
    ``root`` is given it may be the tool dir, the package dir (``biomni/``) or the
    snapshot dir (the one containing ``biomni/`` and ``biomni_env/``); the right
    level is detected. When nothing matches, the last candidate is returned so
    error messages carry a stable path instead of raising from a path helper.
    """
    if root is not None:
        return _levels(pathlib.Path(root))[0]
    for candidate in _tool_root_candidates():
        try:
            if candidate.is_dir() and any(candidate.glob("*.py")):
                return candidate.resolve()
        except OSError:  # unreadable mount: keep looking
            continue
    return _tool_root_candidates()[-1]


def package_root(root: str | pathlib.Path | None = None) -> pathlib.Path:
    """Return the ``biomni`` package directory (the parent of :func:`tool_root`)."""
    if root is not None:
        return _levels(pathlib.Path(root))[1]
    return tool_root().parent


def source_root(root: str | pathlib.Path | None = None) -> pathlib.Path:
    """Return the vendored upstream snapshot root (the parent of :func:`package_root`).

    For this checkout that is ``<repo>/upstream/biomni``, i.e. the directory that
    holds ``biomni/`` (the package), ``biomni_env/`` (conda/env definitions),
    ``docs/``, ``tutorials/`` and the repository metadata. The manifest walks
    *this* root rather than only the package, because the requirement is to
    account for every upstream file — ``biomni_env/`` is a sibling of the package,
    so a package-only walk would silently lose the env definitions.
    """
    if root is not None:
        return _levels(pathlib.Path(root))[2]
    return package_root().parent


def _levels(root: pathlib.Path) -> tuple[pathlib.Path, pathlib.Path, pathlib.Path]:
    """Split a user supplied root into (tool, package, source) without validating."""
    root = pathlib.Path(root)
    if (root / "tool").is_dir():  # package dir
        package = root
    elif (root / "biomni" / "tool").is_dir():  # snapshot dir
        package = root / "biomni"
    elif root.name == "tool":  # tool dir
        package = root.parent
    else:  # best guess: treat as package dir so error messages stay meaningful
        package = root
    return package / "tool", package, package.parent


def _require_tool(root: str | pathlib.Path | None) -> pathlib.Path:
    """Return the tool dir, raising :class:`AssetUnavailable` when it is unusable."""
    tool = tool_root(root)
    try:
        ok = tool.is_dir() and any(tool.glob("*.py"))
    except OSError as exc:  # pragma: no cover - unreadable mount
        raise AssetUnavailable(f"upstream tool dir unreadable: {tool}: {exc}") from exc
    if not ok:
        raise AssetUnavailable(
            f"upstream tool dir not found: {tool} (set ${_TOOL_ROOT_ENV} to override)"
        )
    return tool


# --------------------------------------------------------------------------- #
# small helpers
# --------------------------------------------------------------------------- #
def _normalised(path: pathlib.Path) -> bytes:
    """Read a file and normalise CRLF to LF so digests are cross-platform stable."""
    return path.read_bytes().replace(b"\r\n", b"\n")


def _digest(path: pathlib.Path) -> tuple[int, str]:
    """Return ``(size, sha256)`` of the LF-normalised content of ``path``."""
    raw = _normalised(path)
    return len(raw), hashlib.sha256(raw).hexdigest()


def _rel(path: pathlib.Path, source: pathlib.Path) -> str:
    """POSIX relative path of ``path`` under ``source`` (stable across platforms)."""
    try:
        return path.relative_to(source).as_posix()
    except ValueError:  # pragma: no cover - path outside the root
        return path.as_posix()


def _walk(source: pathlib.Path) -> list[pathlib.Path]:
    """Every content file under ``source``, sorted, build artefacts excluded."""
    files: list[pathlib.Path] = []
    for current, dirnames, filenames in os.walk(source):
        dirnames[:] = sorted(d for d in dirnames if d not in _SKIP_DIR_NAMES)
        for name in sorted(filenames):
            if name in _SKIP_FILE_NAMES:
                continue
            files.append(pathlib.Path(current) / name)
    files.sort(key=lambda p: _rel(p, source))
    return files


def _cached(kind: str, root: str | pathlib.Path | None, factory):
    """Memoise ``factory()`` under ``(kind, resolved source root)``."""
    key = (kind, source_root(root).as_posix())
    if key not in _CACHE:
        _CACHE[key] = factory()
    return _CACHE[key]


def clear_cache() -> None:
    """Drop every memoised result (tests and long-lived workers use this)."""
    _CACHE.clear()
    _FALLBACKS.clear()


# --------------------------------------------------------------------------- #
# tool functions (AST only, never imported)
# --------------------------------------------------------------------------- #
def tool_functions(root: str | pathlib.Path | None = None) -> dict[str, dict[str, Any]]:
    """Return ``{name: {"module","stem","line"}}`` for the 22 upstream domain modules.

    Public *top-level* functions only (``ast.parse`` on the source text); private
    helpers such as ``_validate_pylabrobot_imports`` are excluded because biomni
    does not expose them as tools either. Modules that cannot be parsed are
    reported through :func:`description_parse_errors`-style visibility: the
    exception is collected in ``_CACHE[("tool_errors", ...)]`` and surfaced by
    :func:`coverage_report` under ``parseErrors``.
    """
    return _cached("functions", root, lambda: _scan_functions(_require_tool(root)))


def _scan_functions(tool: pathlib.Path) -> dict[str, dict[str, Any]]:
    found: dict[str, dict[str, Any]] = {}
    errors: list[dict[str, str]] = []
    for path in sorted(tool.glob("*.py")):
        stem = path.stem
        if stem not in DOMAIN_MODULES:
            continue
        try:
            tree = ast.parse(_normalised(path).decode("utf-8"), filename=str(path))
        except (SyntaxError, UnicodeDecodeError) as exc:
            errors.append({"module": stem, "error": f"{type(exc).__name__}: {exc}"})
            continue
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                if node.name.startswith("_"):
                    continue
                found[node.name] = {
                    "module": f"biomni.tool.{stem}",
                    "stem": stem,
                    "line": node.lineno,
                }
    _CACHE[("function_errors", str(tool))] = errors
    return found


def tool_parse_errors(root: str | pathlib.Path | None = None) -> list[dict[str, str]]:
    """Modules under ``tool/`` that could not be parsed (must be empty in practice)."""
    tool_functions(root)  # populates the cache entry
    return list(_CACHE.get(("function_errors", str(_require_tool(root))), []))


# --------------------------------------------------------------------------- #
# tool descriptions (biomni's own LLM schema)
# --------------------------------------------------------------------------- #
def descriptions(root: str | pathlib.Path | None = None) -> dict[str, dict[str, Any]]:
    """Return ``{name: {...}}`` parsed from ``tool/tool_description/*.py``.

    Each value is ``{"name", "module", "stem", "description", "required",
    "optional"}`` where ``required``/``optional`` are lists of
    ``{"name","type","default","description"}``. Order inside those lists is the
    upstream order and is preserved.

    The modules assign a single literal ``description = [...]``; they are read with
    ``ast.literal_eval`` so the file is **never executed** (executing it would drag
    in pandas via the package ``__init__``). Modules that fail to yield a literal
    list are recorded by :func:`description_parse_errors` instead of being dropped.
    """
    return _cached("descriptions", root, lambda: _scan_descriptions(_require_tool(root)))


def _scan_descriptions(tool: pathlib.Path) -> dict[str, dict[str, Any]]:
    desc_dir = tool / "tool_description"
    entries: dict[str, dict[str, Any]] = {}
    errors: list[dict[str, str]] = []
    if not desc_dir.is_dir():
        errors.append({"module": "*", "path": "tool/tool_description", "error": "missing directory"})
        _CACHE[("description_errors", str(tool))] = errors
        return entries

    for path in sorted(desc_dir.glob("*.py")):
        stem = path.stem
        if stem == "__init__":
            continue
        rel = f"tool/tool_description/{path.name}"
        try:
            tree = ast.parse(_normalised(path).decode("utf-8"), filename=str(path))
        except (SyntaxError, UnicodeDecodeError) as exc:
            errors.append({"module": stem, "path": rel, "error": f"{type(exc).__name__}: {exc}"})
            continue

        literal = _description_literal(tree)
        if literal is None:
            errors.append(
                {"module": stem, "path": rel, "error": "no module-level `description = [...]`"}
            )
            continue
        try:
            rows = ast.literal_eval(literal)
        except (ValueError, SyntaxError) as exc:
            errors.append(
                {
                    "module": stem,
                    "path": rel,
                    "error": f"literal_eval failed: {type(exc).__name__}: {exc}",
                }
            )
            continue
        if not isinstance(rows, (list, tuple)):
            errors.append(
                {"module": stem, "path": rel, "error": f"description is {type(rows).__name__}"}
            )
            continue

        for index, row in enumerate(rows):
            if not isinstance(row, dict) or not isinstance(row.get("name"), str) or not row["name"]:
                errors.append(
                    {
                        "module": stem,
                        "path": rel,
                        "error": f"entry #{index} is not a mapping with a string name",
                    }
                )
                continue
            name = row["name"]
            if name in entries:
                errors.append(
                    {
                        "module": stem,
                        "path": rel,
                        "error": f"duplicate name {name!r} (already in {entries[name]['stem']})",
                    }
                )
                continue
            entries[name] = {
                "name": name,
                "module": f"biomni.tool.tool_description.{stem}",
                "stem": stem,
                "description": row.get("description"),
                "required": _params(row.get("required_parameters")),
                "optional": _params(row.get("optional_parameters")),
            }
    _CACHE[("description_errors", str(tool))] = errors
    return entries


def _description_literal(tree: ast.Module) -> ast.expr | None:
    """Return the value node of the module-level ``description = [...]`` assignment."""
    for node in tree.body:
        if isinstance(node, ast.Assign):
            targets = [t.id for t in node.targets if isinstance(t, ast.Name)]
            if "description" in targets:
                return node.value
        elif isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name):
            if node.target.id == "description" and node.value is not None:
                return node.value
    return None


def _params(value: Any) -> list[dict[str, Any]]:
    """Normalise a ``required_parameters`` / ``optional_parameters`` list."""
    if not isinstance(value, (list, tuple)):
        return []
    out: list[dict[str, Any]] = []
    for item in value:
        if not isinstance(item, dict):
            continue
        out.append(
            {
                "name": item.get("name"),
                "type": item.get("type"),
                "default": item.get("default"),
                "description": item.get("description"),
            }
        )
    return out


def description_parse_errors(root: str | pathlib.Path | None = None) -> list[dict[str, str]]:
    """Description modules that could not be read as a literal list of mappings.

    Never silently empty: a module without a ``description = [...]`` literal, with
    invalid Python, or with a duplicate tool name appears here.
    """
    descriptions(root)  # populate
    return list(_CACHE.get(("description_errors", str(_require_tool(root))), []))


def description_coverage(
    tool_names: Any, root: str | pathlib.Path | None = None
) -> dict[str, list[str]]:
    """Cross-check upstream functions against upstream descriptions.

    Args:
        tool_names: iterable of function names to check. Pass
            ``tool_functions()`` (keys), a list from
            ``data/biomni-tools/tool-matrix.json``, or any other vocabulary; the
            comparison is purely set arithmetic on the snapshot.
        root: optional root override, see :func:`tool_root`.

    Returns:
        ``{"covered": [...], "missing": [...], "orphans": [...]}`` — covered =
        has both function and description; missing = function but no description;
        orphans = description but no function (all sorted).
    """
    names = set(tool_names)
    descs = set(descriptions(root))
    return {
        "covered": sorted(names & descs),
        "missing": sorted(names - descs),
        "orphans": sorted(descs - names),
    }


# --------------------------------------------------------------------------- #
# protocol corpus
# --------------------------------------------------------------------------- #
_PROTOCOL_SOURCES = ("addgene", "thermofisher")

_TITLE_PREFIX = "PROTOCOL:"


def protocols(root: str | pathlib.Path | None = None) -> list[dict[str, Any]]:
    """Return the protocol corpus: one record per ``tool/protocols/**/*.txt``.

    Record: ``{"path","source","title","stem","bytes","sha256"}`` where ``path`` is
    relative to :func:`source_root`, ``source`` is ``addgene``/``thermofisher``
    (the sub-directory the corpus came from), and ``title`` is the ``PROTOCOL:``
    header the scraper wrote into the file (falling back to the file stem).
    """
    return _cached("protocols", root, lambda: _scan_protocols(_require_tool(root)))


def _scan_protocols(tool: pathlib.Path) -> list[dict[str, Any]]:
    base = tool / "protocols"
    out: list[dict[str, Any]] = []
    if not base.is_dir():
        return out
    for path in sorted(base.rglob("*.txt")):
        source = path.parent.name if path.parent.name in _PROTOCOL_SOURCES else "unknown"
        size, sha = _digest(path)
        out.append(
            {
                "path": path.relative_to(base.parents[2]).as_posix(),
                "source": source,
                "title": _protocol_title(path),
                "stem": path.stem,
                "bytes": size,
                "sha256": sha,
            }
        )
    out.sort(key=lambda r: r["path"])
    return out


def _protocol_title(path: pathlib.Path) -> str:
    try:
        text = _normalised(path).decode("utf-8", "replace")
    except OSError:  # pragma: no cover - unreadable file
        return path.stem
    for line in text.splitlines()[:8]:
        stripped = line.strip()
        if stripped.upper().startswith(_TITLE_PREFIX):
            title = stripped[len(_TITLE_PREFIX) :].strip()
            if title:
                return title
    return path.stem


def _protocol_texts(root: str | pathlib.Path | None) -> dict[str, str]:
    """Lower-cased titles and bodies for :func:`search_protocols` (cached)."""

    def build() -> dict[str, dict[str, str]]:
        _require_tool(root)  # fail early with a clear message when absent
        source = source_root(root)
        texts: dict[str, dict[str, str]] = {}
        for record in protocols(root):
            path = source / record["path"]
            try:
                body = _normalised(path).decode("utf-8", "replace")
            except OSError:  # pragma: no cover
                body = ""
            texts[record["path"]] = {
                "title": record["title"].lower(),
                "body": body.lower(),
                "raw": body,
            }
        return texts

    return _cached("protocol_texts", root, build)


_TOKEN_RE = re.compile(r"[0-9a-z]+")


def search_protocols(
    query: str, limit: int = 20, root: str | pathlib.Path | None = None
) -> list[dict[str, Any]]:
    """Rank protocols against ``query``; a title hit outweighs a body hit.

    Scoring is deliberately simple and explainable: each query token contributes
    ``3 * <occurrences in title> + <occurrences in body>``, case-insensitive.
    Ties break on path so the ranking is deterministic. Each hit carries a
    ``snippet`` (the first ~160 characters around the first body hit) so callers
    can show context without reading the whole file.

    Raises:
        ValueError: when the query contains no alphanumeric token.
    """
    tokens = _TOKEN_RE.findall(query.lower())
    if not tokens:
        raise ValueError("search_protocols: query needs at least one alphanumeric token")
    texts = _protocol_texts(root)
    records = {r["path"]: r for r in protocols(root)}
    hits: list[dict[str, Any]] = []
    for path, record in records.items():
        blob = texts.get(path)
        if blob is None:  # pragma: no cover - defensive
            continue
        title_hits = sum(blob["title"].count(token) for token in tokens)
        body_hits = sum(blob["body"].count(token) for token in tokens)
        if not title_hits and not body_hits:
            continue
        hits.append(
            {
                "path": record["path"],
                "source": record["source"],
                "title": record["title"],
                "score": 3 * title_hits + body_hits,
                "titleHits": title_hits,
                "bodyHits": body_hits,
                "snippet": _snippet(blob["raw"], tokens),
            }
        )
    hits.sort(key=lambda h: (-h["score"], h["path"]))
    return hits[: max(0, limit)]


def _snippet(raw: str, tokens: list[str], width: int = 160) -> str:
    """Return a whitespace-flattened window around the first token occurrence."""
    lowered = raw.lower()
    positions = [lowered.find(token) for token in tokens]
    positions = [p for p in positions if p >= 0]
    if not positions:
        return " ".join(raw.split())[:width]
    start = max(0, min(positions) - width // 3)
    window = " ".join(raw[start : start + width].split())
    return window


# --------------------------------------------------------------------------- #
# schema DB pickles
# --------------------------------------------------------------------------- #
def schema_dbs(root: str | pathlib.Path | None = None) -> list[dict[str, Any]]:
    """Return the pickled database schema cache: ``{"name","path","bytes","sha256"}``.

    ``name`` is the database key biomni's ``database.py`` looks up (file stem),
    e.g. ``cbioportal``/``chembl``/``uniprot``. Empty pickles would mean a broken
    snapshot, so callers should treat ``bytes == 0`` as an error.
    """
    return _cached("schema_dbs", root, lambda: _scan_schema_dbs(_require_tool(root)))


def _scan_schema_dbs(tool: pathlib.Path) -> list[dict[str, Any]]:
    base = tool / "schema_db"
    out: list[dict[str, Any]] = []
    if not base.is_dir():
        return out
    for path in sorted(base.glob("*.pkl")):
        size, sha = _digest(path)
        out.append(
            {
                "name": path.stem,
                "path": path.relative_to(base.parents[2]).as_posix(),
                "bytes": size,
                "sha256": sha,
            }
        )
    return out


# --------------------------------------------------------------------------- #
# full content manifest
# --------------------------------------------------------------------------- #
def content_manifest(root: str | pathlib.Path | None = None) -> list[dict[str, Any]]:
    """Classify **every** file of the vendored snapshot.

    Record: ``{"path","bytes","sha256","kind"}`` with ``path`` relative to
    :func:`source_root` (POSIX form) and ``kind`` one of :data:`KINDS`:

    ==================== ========================================================
    kind                 what it is
    ==================== ========================================================
    tool_module          the 22 ``tool/<domain>.py`` domain modules
    tool_description     ``tool/tool_description/*.py`` (LLM tool schema)
    protocol_corpus      ``tool/protocols/{addgene,thermofisher}/*.txt``
    schema_db            ``tool/schema_db/*.pkl``
    mcp_example          ``tool/example_mcp_tools/*``
    env_definition       ``biomni_env/*`` (conda envs, CLI tool config/installers)
    data                 non-executable content: docs, tutorials, notebooks, figs,
                         know_how guides/corpora, repository metadata
    runtime              Python code that is not tool surface (agent/eval/task/
                         model/biorxiv_scripts/utils/bootstrap/upstream tests)
    ==================== ========================================================

    Nothing is ever dropped: a file that no explicit rule matches is classified by
    extension and recorded by :func:`fallback_classifications` (the test suite
    asserts that list is empty, which is what "no unclassified file" means here).
    Build artefacts (``__pycache__``, ``.git``) are not upstream content and are
    skipped entirely.
    """
    return _cached("manifest", root, lambda: _scan_manifest(source_root(root)))


def _scan_manifest(source: pathlib.Path) -> list[dict[str, Any]]:
    if not source.is_dir():
        raise AssetUnavailable(f"upstream snapshot root not found: {source}")
    files = _walk(source)
    rows: list[dict[str, Any]] = []
    for path in files:
        rel = _rel(path, source)
        kind, rule = _classify(rel)
        if rule == "fallback":
            _FALLBACKS.append(rel)
        size, sha = _digest(path)
        rows.append({"path": rel, "bytes": size, "sha256": sha, "kind": kind})
    return rows


def _classify(rel: str) -> tuple[str, str]:
    """Return ``(kind, rule)`` for one snapshot-relative POSIX path."""
    parts = rel.split("/")
    head = parts[0]

    if head == "biomni_env":
        return "env_definition", "env"
    if head == "biomni" and len(parts) >= 2:
        second = parts[1]
        if second == "tool":
            if len(parts) == 3 and rel.endswith(".py"):
                stem = parts[2][:-3]
                if stem in DOMAIN_MODULES:
                    return "tool_module", "domain"
                return "runtime", "tool-plumbing"
            if len(parts) >= 3:
                third = parts[2]
                if third == "tool_description":
                    return "tool_description", "description"
                if third == "protocols":
                    return "protocol_corpus", "protocol"
                if third == "schema_db":
                    return "schema_db", "schema"
                if third == "example_mcp_tools":
                    return "mcp_example", "mcp"
        if second in _RUNTIME_DIRS:
            return ("runtime", "runtime-dir") if rel.endswith(".py") else ("data", "knowledge")
        if len(parts) == 2 and parts[1] in _RUNTIME_ROOT_FILES:
            return "runtime", "bootstrap"
    if head == "tests":
        return "runtime", "upstream-tests"
    if head in {"docs", "tutorials", "figs"} or len(parts) == 1:
        return "data", "documentation"
    # last resort: classify by extension so nothing is ever unclassified
    return ("runtime", "fallback") if rel.endswith(".py") else ("data", "fallback")


def fallback_classifications() -> list[str]:
    """Paths that only got a kind from the extension fallback (expected: empty)."""
    content_manifest()  # populate the fallback list if needed
    return list(_FALLBACKS)


# --------------------------------------------------------------------------- #
# aggregate report
# --------------------------------------------------------------------------- #
def _kind_totals(manifest: list[dict[str, Any]]) -> dict[str, dict[str, int]]:
    totals = {kind: {"files": 0, "bytes": 0} for kind in KINDS}
    for row in manifest:
        totals[row["kind"]]["files"] += 1
        totals[row["kind"]]["bytes"] += row["bytes"]
    return totals


def _runtime_groups(manifest: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Group runtime files by the directory that explains why they are not tools.

    A group can collect more than one reason (e.g. ``biomni/tool`` holds both
    ``__init__.py`` and ``tool_registry.py``); every distinct reason is kept so the
    explanation stays complete instead of describing only the first file seen.
    """
    groups: dict[str, dict[str, Any]] = {}
    reasons: dict[str, list[str]] = {}
    for row in manifest:
        if row["kind"] != "runtime":
            continue
        parts = row["path"].split("/")
        if parts[0] == "biomni" and len(parts) >= 2:
            key = f"biomni/{parts[1]}"
        else:
            key = parts[0] if len(parts) > 1 else row["path"]
        bucket = groups.setdefault(key, {"path": key, "why": "", "files": 0, "bytes": 0})
        bucket["files"] += 1
        bucket["bytes"] += row["bytes"]
        why = _runtime_why(parts)
        collected = reasons.setdefault(key, [])
        if why not in collected:
            collected.append(why)
    for key, bucket in groups.items():
        bucket["why"] = " ".join(reasons.get(key, []))
    return [groups[key] for key in sorted(groups)]


def _runtime_why(parts: list[str]) -> str:
    """Human-readable reason why this runtime path stays out of the tool surface."""
    head = parts[0]
    if head == "biomni" and len(parts) >= 2:
        second = parts[1]
        if second in _RUNTIME_DIRS:
            return _RUNTIME_DIRS[second]
        if second == "tool":
            if len(parts) == 3 and parts[2] == "__init__.py":
                return (
                    "tool/__init__.py 只是工具注册 bootstrap（from biomni.utils import "
                    "get_tool_decorated_functions），执行它会拉起 pandas/langchain；"
                    "工具函数本身由 upstream_bridge 的合成包 shim 直接加载。"
                )
            if len(parts) == 3 and parts[2] == "tool_registry.py":
                return (
                    "tool/tool_registry.py 是给 biomni 自己的 agent 用的注册表；"
                    "函数清单由本模块的 AST 扫描提供，不通过执行它获得。"
                )
            return "tool/ 下的辅助代码，不属于工具函数面。"
        if second == "tests" or head == "tests":
            return "上游自带的回归测试，验证的是 biomni 内部行为，不进工具面。"
        if parts[-1] in _RUNTIME_ROOT_FILES:
            return (
                f"包级基础模块 {parts[-1]}（bootstrap/配置/LLM/版本），"
                "服务于 biomni 自身的 agent 与包加载，不是可执行工具。"
            )
        return "上游运行时代码，服务于 biomni 自身的 agent/评测，不是工具函数。"
    if head == "tests":
        return (
            "上游 tests/ 是 biomni 自己的 pytest 套件（openfda、fda outcome 统计），"
            "用于验证上游实现；BioAgent 用 services/biomni-worker 下的回执测试评测同一批函数。"
        )
    return "非工具面的上游运行时代码。"


def coverage_report(root: str | pathlib.Path | None = None) -> dict[str, Any]:
    """Return the ``bioagent.upstream-assets/v1`` coverage document.

    Shape::

        {
          "schema": "bioagent.upstream-assets/v1",
          "counts": {...},                        # headline totals
          "kinds": {kind: {"files": n, "bytes": n}},
          "descriptions": {"covered": [...], "missing": [...], "orphans": [...]},
          "protocols": {"addgene": n, "thermofisher": n, "total": n, "bytes": n},
          "schemaDb": {"count": n, "names": [...]},
          "runtimeExcluded": [{"path","why","files","bytes"}],
          "parseErrors": {"toolModules": [...], "descriptions": [...]}
        }

    ``runtimeExcluded`` is the *explanation* half of "skip nothing": every runtime
    file is listed with the reason it is not tool surface, so a reviewer can see
    the decision instead of having to trust a count. The full inventory
    (:func:`content_manifest`) is written next to this report by
    ``scripts/biomni-upstream-assets.py``.
    """
    manifest = content_manifest(root)
    functions = tool_functions(root)
    descs = descriptions(root)
    kinds = _kind_totals(manifest)
    records = protocols(root)
    dbs = schema_dbs(root)
    coverage = description_coverage(functions, root)
    by_source: dict[str, int] = {}
    for record in records:
        by_source[record["source"]] = by_source.get(record["source"], 0) + 1
    return {
        "schema": SCHEMA,
        "counts": {
            "snapshotFiles": len(manifest),
            "snapshotBytes": sum(row["bytes"] for row in manifest),
            "toolModules": len({r["stem"] for r in functions.values()}),
            "toolFunctions": len(functions),
            "descriptionModules": len({d["stem"] for d in descs.values()}),
            "descriptionEntries": len(descs),
            "covered": len(coverage["covered"]),
            "missing": len(coverage["missing"]),
            "orphans": len(coverage["orphans"]),
            "protocols": len(records),
            "schemaDbs": len(dbs),
            "runtimeFiles": kinds["runtime"]["files"],
        },
        "kinds": kinds,
        "descriptions": coverage,
        "protocols": {
            "addgene": by_source.get("addgene", 0),
            "thermofisher": by_source.get("thermofisher", 0),
            "total": len(records),
            "bytes": sum(record["bytes"] for record in records),
        },
        "schemaDb": {"count": len(dbs), "names": [db["name"] for db in dbs]},
        "runtimeExcluded": _runtime_groups(manifest),
        "parseErrors": {
            "toolModules": tool_parse_errors(root),
            "descriptions": description_parse_errors(root),
        },
    }


__all__ = [
    "SCHEMA",
    "KINDS",
    "DOMAIN_MODULES",
    "AssetUnavailable",
    "clear_cache",
    "content_manifest",
    "coverage_report",
    "description_coverage",
    "description_parse_errors",
    "descriptions",
    "fallback_classifications",
    "package_root",
    "protocols",
    "schema_dbs",
    "search_protocols",
    "source_root",
    "tool_functions",
    "tool_parse_errors",
    "tool_root",
]
