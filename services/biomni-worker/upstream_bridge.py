"""Upstream biomni tool bridge: run the vendored biomni functions instead of mirrors.

Why this module exists
----------------------
``offline_tools.py`` used to answer 125 of the 224 matrix tools with *fabricated*
fail-closed entries: the function body simply did ``raise ModuleNotFoundError("No
module named 'xxx'")``. Those strings were a static inference made in 2026-11, not
a runtime measurement. When the real scientific stack is installed the inference is
wrong, and the honest answer is to run biomni's own code.

Blocking problem
----------------
``import biomni.tool.<domains>`` fails for **all 22 domains** even on a fully
provisioned interpreter, because ``biomni/tool/__init__.py`` does
``from biomni.utils import get_tool_decorated_functions`` and ``biomni/utils.py``
imports pandas / requests / tqdm / langchain_core / pydantic at module scope. That
bootstrap exists only so biomni's own LangChain agent can register tools; it has
nothing to do with the tool bodies.

Two strategies exist, tried in this order (``$BIOMNI_BRIDGE_BOOTSTRAP``):

``real``   a genuine package import (``upstream/biomni`` put on ``sys.path`` for the
           duration of the attempt), i.e. biomni's own ``__init__.py`` and
           ``biomni/utils.py`` bootstrap really run. Nothing in biomni is skipped.
``shim``   two empty ``ModuleType`` objects named ``biomni`` and ``biomni.tool``
           whose ``__path__`` points at the real directories. Python then imports
           ``biomni.tool.genomics`` normally while never executing either
           ``__init__.py`` — a bootstrap that exists only for biomni's LangChain
           agent, not for the tool bodies.

``auto`` (the default) tries ``real`` first and only falls back to ``shim`` when the
real import fails *before* the module's own file runs — typically an ``ImportError``
raised inside the bootstrap (e.g. ``No module named 'tqdm'``). ``shim`` pins the
2026-12-04 behaviour for regression tests. With either strategy the 22 domains
measure 17 importable / 5 blocked on a genuine third-party package (nibabel /
langchain_core / torch / gget / googlesearch), and every failure is a measured
error instead of a guess.

Design constraints
------------------
* **Standard library only at module scope** (``services/biomni-worker/
  test_layera_p0_lazy_imports.py`` enforces this for the worker layer). Every
  import here is stdlib; nothing third-party is needed to import this file.
* **Lazy, cached, one attempt per module.** 172 tools share 22 modules, so a
  failed import must be remembered, not retried on every call.
* **Never fabricate.** When a module cannot be imported the caller gets
  :class:`BridgeUnavailable` carrying the *real* exception object, so a traceback
  keeps its original frames and the failure stays inspectable.

Public surface (probe + A1 capability wiring depend on these names)::

    SCHEMA, tool_root, package_root, install_shim, discover, signature, status,
    resolve, available, probe, call, bootstrap_mode, BridgeUnavailable
"""

from __future__ import annotations

import ast
import importlib
import os
import pathlib
import sys
import types
from typing import Any, Iterable

#: Version tag of the JSON shape produced by :func:`probe`.
SCHEMA = "bioagent.upstream-bridge/v1"

#: Repository root (``<repo>/services/biomni-worker/upstream_bridge.py`` -> ``<repo>``).
_REPO_ROOT = pathlib.Path(__file__).resolve().parents[2]

#: Files that live in the tool directory but never define a tool.
_SKIP_STEMS = frozenset({"__init__", "tool_registry", "setup", "conftest"})

#: Environment variable that disables the synthetic package shim entirely.
_NO_SHIM_ENV = "BIOMNI_BRIDGE_NO_SHIM"

#: Environment variable that overrides the tool directory.
_TOOL_ROOT_ENV = "BIOMNI_TOOL_ROOT"

#: Environment variable that selects the bootstrap strategy: ``real`` / ``shim`` / ``auto``.
_BOOTSTRAP_ENV = "BIOMNI_BRIDGE_BOOTSTRAP"

#: Allowed :data:`_BOOTSTRAP_ENV` values. Anything else (typos included) means ``auto``:
#: this switch must never become a startup failure.
_BOOTSTRAP_MODES = ("auto", "real", "shim")

#: Outcome of the *real* bootstrap attempt, cached for the process. ``broken`` means the
#: real ``biomni`` / ``biomni.utils`` bootstrap cannot run here, so the remaining modules
#: skip straight to the shim instead of replaying the same failing import 22 times.
_BOOTSTRAP_STATE: dict[str, Any] = {"broken": False, "error": None, "stem": None}

#: Sandbox layout used by the A1 worker image.
_SANDBOX_TOOL_ROOT = pathlib.Path("/upstream/biomni/biomni/tool")

#: Per-module import cache: stem -> record. Populated lazily, never invalidated.
_MODULE_CACHE: dict[str, dict[str, Any]] = {}

#: Cached result of :func:`discover`.
_DISCOVERY: dict[str, dict[str, Any]] | None = None

#: Duplicate tool names seen while scanning: name -> [first module, later modules...].
_DUPLICATES: dict[str, list[str]] = {}

#: Last shim report, for ``install_shim()`` idempotency and diagnostics.
_SHIM_STATE: dict[str, str] = {"shim": "absent", "reason": "not installed yet"}

#: Parsed AST per source file. ``signature()`` is called per tool name, and the big
#: modules (``database.py``, ``genomics.py``) are thousands of lines; re-parsing them
#: for every name made a 227-name sweep take ~80 s instead of ~0.2 s.
_TREE_CACHE: dict[str, ast.Module | None] = {}


class BridgeUnavailable(RuntimeError):
    """The upstream implementation cannot be reached on this interpreter.

    Attributes:
        name: The tool name that was requested.
        reason: A short, stable code, e.g. ``module_import_failed:genetics``.
        original_error: The real exception raised by the failed import (or ``None``
            when the failure is not an import error, e.g. an unmapped name).
    """

    def __init__(self, name: str, reason: str, original_error: BaseException | None) -> None:
        self.name = name
        self.reason = reason
        self.original_error = original_error
        detail = f"upstream tool {name!r} unavailable: {reason}"
        if original_error is not None:
            detail = f"{detail} ({type(original_error).__name__}: {original_error})"
        super().__init__(detail)


# --------------------------------------------------------------------------- #
# path resolution
# --------------------------------------------------------------------------- #
def tool_root() -> pathlib.Path:
    """Return the directory that holds the upstream ``biomni/tool/*.py`` files.

    Resolution order:

    1. ``$BIOMNI_TOOL_ROOT`` (explicit override, used by tests and the probe),
    2. ``/upstream/biomni/biomni/tool`` (A1 worker sandbox layout),
    3. ``<repo>/upstream/biomni/biomni/tool`` (this checkout).

    A candidate only wins when it is a directory containing ``*.py`` files. When
    none matches, the last candidate is returned so callers get a stable path in
    their error messages instead of an exception from a path helper.
    """
    candidates: list[pathlib.Path] = []
    override = os.environ.get(_TOOL_ROOT_ENV)
    if override:
        candidates.append(pathlib.Path(override))
    candidates.append(_SANDBOX_TOOL_ROOT)
    candidates.append(_REPO_ROOT / "upstream" / "biomni" / "biomni" / "tool")

    for candidate in candidates:
        try:
            if candidate.is_dir() and any(candidate.glob("*.py")):
                return candidate.resolve()
        except OSError:  # unreadable mount: keep looking
            continue
    return candidates[-1]


def package_root() -> pathlib.Path:
    """Return the ``biomni`` package directory (the parent of :func:`tool_root`)."""
    return tool_root().parent


def _stem(module: str) -> str:
    """Return the last dotted component of a module name."""
    return module.rsplit(".", 1)[-1] if module else ""


def bootstrap_mode() -> str:
    """Return the configured bootstrap strategy: ``real`` / ``shim`` / ``auto``.

    Read from ``$BIOMNI_BRIDGE_BOOTSTRAP`` on every call (so a test can flip it
    in-process); an unset, empty or misspelled value means ``auto``.
    """
    raw = (os.environ.get(_BOOTSTRAP_ENV) or "auto").strip().lower()
    return raw if raw in _BOOTSTRAP_MODES else "auto"


# --------------------------------------------------------------------------- #
# synthetic package shim
# --------------------------------------------------------------------------- #
def install_shim(*, force: bool = False) -> dict[str, str]:
    """Install synthetic ``biomni`` / ``biomni.tool`` packages that skip ``__init__``.

    The two real ``__init__.py`` files are bootstrap for biomni's LangChain agent
    (``biomni.tool.__init__`` -> ``biomni.utils`` -> pandas/requests/tqdm/
    langchain_core/pydantic) and are irrelevant to the tool bodies. Injecting empty
    package objects whose ``__path__`` points at the real directories lets
    ``importlib.import_module("biomni.tool.genomics")`` execute ``genomics.py``
    without ever executing those two files.

    Args:
        force: Replace an already-imported *real* ``biomni`` package. Refused
            otherwise, so a host that genuinely imported biomni keeps working.

    Returns:
        A small report: ``{"shim": "installed"|"present"|"skipped"|"disabled",
        "reason": <human readable>, "toolRoot": ..., "packageRoot": ...}``.
        Repeated calls are idempotent: our own shim modules carry no ``__file__``,
        so ``shim == "present"`` on the second call.
    """
    troot = tool_root()
    proot = package_root()
    report = {
        "shim": "skipped",
        "reason": "",
        "toolRoot": str(troot),
        "packageRoot": str(proot),
    }

    if os.environ.get(_NO_SHIM_ENV) == "1":
        report["shim"] = "disabled"
        report["reason"] = f"{_NO_SHIM_ENV}=1"
        _SHIM_STATE.update(report)
        return report

    if not troot.is_dir():
        report["shim"] = "error"
        report["reason"] = f"tool directory not found: {troot}"
        _SHIM_STATE.update(report)
        return report

    current_biomni = sys.modules.get("biomni")
    current_tool = sys.modules.get("biomni.tool")
    real_biomni = current_biomni is not None and getattr(current_biomni, "__file__", None)
    real_tool = current_tool is not None and getattr(current_tool, "__file__", None)

    if (real_biomni or real_tool) and not force:
        report["shim"] = "skipped"
        report["reason"] = "a real biomni package is already imported; shim not installed"
        _SHIM_STATE.update(report)
        return report

    if (
        not force
        and getattr(current_biomni, "__bridge_shim__", False)
        and getattr(current_tool, "__bridge_shim__", False)
    ):
        report["shim"] = "present"
        report["reason"] = "shim already installed"
        _SHIM_STATE.update(report)
        return report

    biomni = types.ModuleType("biomni")
    biomni.__path__ = [str(proot)]  # type: ignore[attr-defined]
    biomni.__doc__ = (
        "Synthetic biomni package injected by BioAgent's upstream_bridge: the real "
        "package directory on __path__, the LangChain bootstrap in __init__.py skipped."
    )
    biomni.__bridge_shim__ = True  # type: ignore[attr-defined]

    tool = types.ModuleType("biomni.tool")
    tool.__path__ = [str(troot)]  # type: ignore[attr-defined]
    tool.__doc__ = (
        "Synthetic biomni.tool package injected by BioAgent's upstream_bridge: the real "
        "tool directory on __path__, the biomni.utils bootstrap skipped."
    )
    tool.__bridge_shim__ = True  # type: ignore[attr-defined]
    tool.__package__ = "biomni.tool"

    setattr(biomni, "tool", tool)
    sys.modules["biomni"] = biomni
    sys.modules["biomni.tool"] = tool

    report["shim"] = "installed"
    report["reason"] = "synthetic biomni / biomni.tool packages installed"
    _SHIM_STATE.update(report)
    return report


def shim_state() -> dict[str, str]:
    """Return the last :func:`install_shim` report (empty-ish before the first call)."""
    return dict(_SHIM_STATE)


# --------------------------------------------------------------------------- #
# AST discovery
# --------------------------------------------------------------------------- #
def _parse(path: pathlib.Path) -> ast.Module | None:
    """Parse one source file (cached), returning ``None`` when it is not valid Python."""
    key = str(path)
    if key in _TREE_CACHE:
        return _TREE_CACHE[key]
    tree: ast.Module | None
    try:
        tree = ast.parse(path.read_text(encoding="utf-8", errors="replace"), filename=key)
    except (OSError, SyntaxError, ValueError):
        tree = None
    _TREE_CACHE[key] = tree
    return tree


def discover(*, refresh: bool = False) -> dict[str, dict[str, Any]]:
    """AST-scan the tool directory and map every public top-level function.

    Returns:
        ``{name: {"name", "module", "stem", "path", "lineno"}}``. Names beginning
        with ``_``, ``__init__.py``, ``tool_registry.py`` and non-module entries are
        skipped. When the same function name appears in two modules the first one in
        ``sorted(glob)`` order wins; the collision is also recorded in the winner's
        ``"duplicates"`` list (never raised as an error) and is available from
        :func:`discover_duplicates`.
    """
    global _DISCOVERY
    if _DISCOVERY is not None and not refresh:
        return _DISCOVERY

    found: dict[str, dict[str, Any]] = {}
    duplicates: dict[str, list[str]] = {}
    troot = tool_root()

    paths: list[pathlib.Path] = []
    try:
        paths = sorted(p for p in troot.glob("*.py") if p.is_file())
    except OSError:
        paths = []

    for path in paths:
        stem = path.stem
        if stem in _SKIP_STEMS:
            continue
        tree = _parse(path)
        if tree is None:
            continue
        for node in tree.body:
            if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
                continue
            name = node.name
            if name.startswith("_"):
                continue
            module = f"biomni.tool.{stem}"
            if name in found:
                duplicates.setdefault(name, [found[name]["module"]]).append(module)
                continue
            found[name] = {
                "name": name,
                "module": module,
                "stem": stem,
                "path": str(path),
                "lineno": int(node.lineno),
            }

    for name, modules in duplicates.items():
        found[name]["duplicates"] = list(modules[1:])

    _DUPLICATES.clear()
    _DUPLICATES.update(duplicates)
    _DISCOVERY = found
    return found


def discover_duplicates() -> dict[str, list[str]]:
    """Return ``{name: [first module, other modules...]}`` for colliding names."""
    discover()
    return {name: list(modules) for name, modules in _DUPLICATES.items()}


# --------------------------------------------------------------------------- #
# signatures (pure AST, never imports)
# --------------------------------------------------------------------------- #
def signature(name: str) -> list[dict[str, Any]]:
    """Return the parsed parameter table of an upstream tool.

    Built purely from the AST, so this works on an interpreter where the module
    cannot be imported. Never raises: an unknown name, an unparsable file or a
    missing function all return ``[]``.

    Each entry is ``{"name": str, "kind": one of pos|pos_or_kw|kw|var_pos|var_kw,
    "has_default": bool}``.
    """
    try:
        info = discover().get(name)
        if info is None:
            return []
        path = pathlib.Path(info["path"])
        tree = _parse(path)
        if tree is None:
            return []
        node: ast.FunctionDef | ast.AsyncFunctionDef | None = None
        for candidate in tree.body:
            if isinstance(candidate, (ast.FunctionDef, ast.AsyncFunctionDef)) and candidate.name == name:
                node = candidate
                break
        if node is None:
            return []
        return _args_table(node.args)
    except Exception:  # noqa: BLE001 - a signature probe must never break a caller
        return []


def _args_table(args: ast.arguments) -> list[dict[str, Any]]:
    """Convert an ``ast.arguments`` node into the documented parameter table."""
    table: list[dict[str, Any]] = []

    def add(arg: ast.arg, kind: str, has_default: bool) -> None:
        table.append({"name": arg.arg, "kind": kind, "has_default": bool(has_default)})

    positional = list(getattr(args, "posonlyargs", []) or []) + list(args.args or [])
    defaults = list(args.defaults or [])
    first_default = len(positional) - len(defaults)
    posonly_count = len(getattr(args, "posonlyargs", []) or [])

    for index, arg in enumerate(positional):
        kind = "pos" if index < posonly_count else "pos_or_kw"
        # ``first_default`` is len(positional) when nothing has a default, so the
        # comparison is False for every parameter in that case.
        add(arg, kind, index >= first_default)

    if args.vararg is not None:
        add(args.vararg, "var_pos", False)

    for index, arg in enumerate(args.kwonlyargs or []):
        kw_defaults = list(args.kw_defaults or [])
        default = kw_defaults[index] if index < len(kw_defaults) else None
        add(arg, "kw", default is not None)

    if args.kwarg is not None:
        add(args.kwarg, "var_kw", False)

    return table


# --------------------------------------------------------------------------- #
# module import (lazy, cached)
# --------------------------------------------------------------------------- #
def _import_module(module: str) -> tuple[Any | None, BaseException | None]:
    """Import ``module`` with the current sys.modules layout; return (module, error)."""
    try:
        return importlib.import_module(module), None
    except BaseException as exc:  # noqa: BLE001 - ImportError *and* import-time crashes
        return None, exc


# --------------------------------------------------------------------------- #
# real (unskipped) bootstrap
# --------------------------------------------------------------------------- #
def _bootstrap_in_effect() -> str:
    """Which bootstrap is currently in ``sys.modules``: ``real`` / ``shim`` / ``none``."""
    biomni = sys.modules.get("biomni")
    if biomni is None:
        return "none"
    if getattr(biomni, "__bridge_shim__", False):
        return "shim"
    return "real" if getattr(biomni, "__file__", None) else "none"


def _suspend_shim() -> dict[str, Any] | None:
    """Temporarily remove our own synthetic packages so a real import can be attempted.

    Returns the removed modules (``None`` when no shim is installed) for
    :func:`_restore_shim`. A host that imported the *real* biomni is never touched.
    """
    biomni = sys.modules.get("biomni")
    tool = sys.modules.get("biomni.tool")
    if not (
        getattr(biomni, "__bridge_shim__", False) and getattr(tool, "__bridge_shim__", False)
    ):
        return None
    saved: dict[str, Any] = {}
    for key in ("biomni", "biomni.tool"):
        module = sys.modules.pop(key, None)
        if module is not None:
            saved[key] = module
    return saved


def _restore_shim(saved: dict[str, Any] | None) -> None:
    """Put a suspended shim back, unless a real package took its place meanwhile."""
    if not saved:
        return
    if _bootstrap_in_effect() != "none":
        return
    sys.modules.update(saved)


def _drop_new_biomni_modules(keys_before: set[str]) -> list[str]:
    """Remove ``biomni*`` entries added by a failed real import attempt.

    A failed ``import biomni.tool.genomics`` can leave a half-initialised
    ``biomni`` / ``biomni.utils`` behind. :func:`install_shim` (and Python's own
    import machinery) would then treat that wreck as "a real biomni package is
    already imported" and refuse to run. Only entries that did not exist before the
    attempt are removed: a package the caller imported itself is never touched.
    """
    removed: list[str] = []
    for key in [
        key for key in list(sys.modules) if key == "biomni" or key.startswith("biomni.")
    ]:
        if key in keys_before:
            continue
        sys.modules.pop(key, None)
        removed.append(key)
    return removed


def _error_touches_module(exc: BaseException, stem: str) -> bool:
    """True when ``stem``'s own source file is on the traceback of ``exc``.

    Used to tell "the bootstrap I try to run first is broken" from "this particular
    tool module needs a package that is not installed". Only the former is a reason
    to fall back to the shim: the shim cannot make ``nibabel`` appear either.
    """
    import traceback

    try:
        target = str((tool_root() / f"{stem}.py").resolve())
    except OSError:  # pragma: no cover - unreadable mount
        target = str(tool_root() / f"{stem}.py")
    try:
        frames = traceback.extract_tb(exc.__traceback__)
    except Exception:  # noqa: BLE001 - a traceback probe must never mask the import error
        return False
    for frame in frames:
        filename = frame.filename
        try:
            if str(pathlib.Path(filename).resolve()) == target:
                return True
        except OSError:  # pragma: no cover - unreadable mount
            if filename == target:
                return True
    return False


def _import_via_real(module: str, stem: str) -> tuple[Any | None, BaseException | None, str]:
    """Import ``module`` through biomni's own ``__init__`` chain; nothing is skipped.

    The vendored source directory is appended to ``sys.path`` for the duration of the
    attempt (and removed afterwards), our synthetic shim — if one is installed from an
    earlier attempt — is suspended, and a failed attempt is cleaned up so that
    :func:`install_shim` does not see a half-built package.

    Returns:
        ``(module, None, "real")`` on success, ``(None, error, bootstrap)`` on failure,
        where ``bootstrap`` is ``"real"`` when biomni's bootstrap itself ran (so the
        failure is the module's own missing dependency) and ``"none"`` when the
        bootstrap is what failed.
    """
    preloaded = sys.modules.get(module)
    if preloaded is not None:
        # Already imported by an earlier attempt in this process: report the bootstrap
        # that is really in effect rather than claiming a import that did not happen.
        return preloaded, None, _bootstrap_in_effect()

    saved_shim = _suspend_shim()
    keys_before = set(sys.modules)
    vendored = str(package_root().parent)
    added_path = False
    try:
        if vendored not in sys.path:
            # Position 0: the vendored source is what the probe must measure, and the
            # entry is removed again in ``finally`` so nothing leaks into the host.
            sys.path.insert(0, vendored)
            added_path = True
        try:
            module_obj = importlib.import_module(module)
        except BaseException as exc:  # noqa: BLE001 - ImportError *and* import-time crashes
            if _error_touches_module(exc, stem):
                return None, exc, _bootstrap_in_effect()
            _drop_new_biomni_modules(keys_before)
            if not _BOOTSTRAP_STATE["broken"]:
                _BOOTSTRAP_STATE.update({"broken": True, "error": exc, "stem": stem})
            return None, exc, "none"
        return module_obj, None, "real"
    finally:
        if added_path:
            try:
                sys.path.remove(vendored)
            except ValueError:  # pragma: no cover - someone else removed it first
                pass
        _restore_shim(saved_shim)


def _load_module(module: str) -> dict[str, Any]:
    """Import one upstream tool module once and cache the outcome.

    Strategy order, from ``$BIOMNI_BRIDGE_BOOTSTRAP`` (default ``auto``):

    ``real``     a genuine package import, so biomni's own ``__init__.py`` and
                 ``biomni/utils.py`` bootstrap really execute. Nothing is skipped.
    ``shim``     synthetic ``biomni``/``biomni.tool`` packages, so the bootstrap never
                 runs. Used by ``auto`` only when the real import fails before the
                 module's own file is reached (typically an ``ImportError`` from the
                 bootstrap), and by ``shim`` mode for regression.
    ``package``  a plain import with neither of the above, used when the shim is
                 disabled or refused.

    Whatever happens is cached per module, so 172 tools across 22 modules cost at
    most 22 import attempts for the lifetime of the process, and a broken real
    bootstrap is proven once instead of replayed per module.
    """
    stem = _stem(module)
    cached = _MODULE_CACHE.get(stem)
    if cached is not None:
        return cached

    record: dict[str, Any] = {
        "module": module,
        "stem": stem,
        "importable": False,
        "strategy": None,
        "bootstrap": "none",
        "error": None,
        "missing": None,
        "exception": None,
        "obj": None,
    }

    mode = bootstrap_mode()
    attempts: list[str] = []
    last_error: BaseException | None = None
    bootstrap = "none"

    if mode in {"real", "auto"}:
        if _BOOTSTRAP_STATE["broken"]:
            # Proven once already: replaying the same failing bootstrap cannot succeed.
            attempts.append("real:skipped_broken_bootstrap")
            last_error = _BOOTSTRAP_STATE.get("error")
        else:
            module_obj, error, bootstrap = _import_via_real(module, stem)
            if module_obj is not None:
                record.update(
                    importable=True,
                    strategy="real",
                    bootstrap=bootstrap,
                    obj=module_obj,
                    attempts=attempts + ["real"],
                )
                _MODULE_CACHE[stem] = record
                return record
            attempts.append("real")
            last_error = error

    if mode in {"shim", "auto"}:
        report = install_shim()
        if report.get("shim") in {"installed", "present"}:
            module_obj, error = _import_module(module)
            if module_obj is not None:
                record.update(
                    importable=True,
                    strategy="shim",
                    bootstrap="shim",
                    obj=module_obj,
                    attempts=attempts + ["shim"],
                )
                _MODULE_CACHE[stem] = record
                return record
            attempts.append("shim")
            last_error = error
            bootstrap = "shim"
        elif not attempts:
            # Nothing has been tried yet (shim disabled or refused): keep the historical
            # plain-import path so ``BIOMNI_BRIDGE_NO_SHIM=1`` still measures honestly.
            module_obj, error = _import_module(module)
            if module_obj is not None:
                record.update(
                    importable=True,
                    strategy="package",
                    bootstrap=_bootstrap_in_effect(),
                    obj=module_obj,
                    attempts=attempts + ["package"],
                )
                _MODULE_CACHE[stem] = record
                return record
            attempts.append("package")
            last_error = error
            bootstrap = _bootstrap_in_effect()

    record["attempts"] = attempts
    record["bootstrap"] = bootstrap
    if last_error is not None:
        record["error"] = f"{type(last_error).__name__}: {last_error}"
        record["exception"] = last_error
        missing = getattr(last_error, "name", None)
        record["missing"] = missing if isinstance(missing, str) else None
    else:  # pragma: no cover - defensive: no attempt was made at all
        record["error"] = "no import strategy could be attempted"

    _MODULE_CACHE[stem] = record
    return record


def reset_cache() -> None:
    """Drop the module cache, the AST cache, the discovery cache and the bootstrap probe."""
    _MODULE_CACHE.clear()
    _TREE_CACHE.clear()
    _BOOTSTRAP_STATE.update({"broken": False, "error": None, "stem": None})
    global _DISCOVERY
    _DISCOVERY = None


# --------------------------------------------------------------------------- #
# per-tool status / resolution
# --------------------------------------------------------------------------- #
def status(name: str) -> dict[str, Any]:
    """Report whether one tool can run on this interpreter.

    Returns:
        ``{"name", "module", "importable", "error", "strategy", "missing",
        "signature"}``. ``error`` is ``"<ExceptionType>: <message>"`` of the real
        import failure, or a short ``unmapped: ...`` code when the upstream source
        has no such function (``create_registration_visualization`` is the one such
        matrix row). ``missing`` is the package name the failed import reported
        (``exc.name``) or ``None`` - ``None`` means "no measurement", which is what
        an unmapped name and an importable module both return, so a caller must
        never read it as "nothing is missing".
    """
    info = discover().get(name)
    if info is None:
        return {
            "name": name,
            "module": None,
            "importable": False,
            "error": "unmapped: no upstream function with this name",
            "strategy": None,
            "missing": None,
            "signature": [],
        }
    record = _load_module(info["module"])
    importable = bool(record["importable"])
    error = record["error"]
    if importable and not callable(getattr(record["obj"], name, None)):
        importable = False
        error = f"AttributeError: module {info['module']!r} has no attribute {name!r}"
    return {
        "name": name,
        "module": info["module"],
        "importable": importable,
        "error": error,
        "strategy": record["strategy"],
        "missing": None if importable else record["missing"],
        "signature": signature(name),
    }


def resolve(name: str) -> Any | None:
    """Return the upstream function object, or ``None`` when it cannot be imported."""
    info = discover().get(name)
    if info is None:
        return None
    record = _load_module(info["module"])
    if not record["importable"]:
        return None
    function = getattr(record["obj"], name, None)
    return function if callable(function) else None


def available(name: str) -> bool:
    """True when the upstream implementation of ``name`` is callable right now."""
    return resolve(name) is not None


def call(name: str, /, *args: Any, **kwargs: Any) -> Any:
    """Call the upstream implementation of ``name`` verbatim.

    Raises:
        BridgeUnavailable: the tool is unmapped or its module cannot be imported.
            ``original_error`` is the real exception object, so a caller that wants
            fail-closed parity can re-raise it and keep the original traceback.
    """
    info = discover().get(name)
    if info is None:
        raise BridgeUnavailable(name, "unmapped", None)
    record = _load_module(info["module"])
    if not record["importable"]:
        raise BridgeUnavailable(
            name, f"module_import_failed:{record['stem']}", record["exception"]
        )
    function = getattr(record["obj"], name, None)
    if not callable(function):
        raise BridgeUnavailable(name, f"attribute_missing:{record['stem']}", None)
    return function(*args, **kwargs)


# --------------------------------------------------------------------------- #
# full measurement
# --------------------------------------------------------------------------- #
def _python_version() -> str:
    """Interpreter identity string, stable across platforms for the JSON artifact."""
    info = sys.version_info
    return f"{info.major}.{info.minor}.{info.micro} ({sys.implementation.name})"


def probe(names: Iterable[str] | None = None) -> dict[str, Any]:
    """Measure every tool / module and return the JSON-safe report.

    Args:
        names: Optional subset of tool names. ``None`` measures every function found
            by :func:`discover`.

    Returns:
        ``{"schema", "toolRoot", "packageRoot", "python", "bootstrapMode", "shim",
        "modules", "tools", "summary"}``. ``modules`` is keyed by stem and carries
        ``"bootstrap"`` (``real``/``shim``/``none``: which bootstrap was in effect
        while that module was imported), ``tools`` is keyed by tool name. Nothing is
        hard-coded: every ``importable`` flag comes from a real import attempt in this
        process.
    """
    registry = discover()
    if names is None:
        selected = sorted(registry)
    else:
        selected = [str(name) for name in names]

    tools: dict[str, dict[str, Any]] = {}
    for name in selected:
        info = registry.get(name)
        if info is None:
            tools[name] = {
                "importable": False,
                "module": None,
                "strategy": None,
                "error": "unmapped: no upstream function with this name",
                "missing": None,
            }
            continue
        record = _load_module(info["module"])
        importable = bool(record["importable"]) and callable(getattr(record["obj"], name, None))
        tools[name] = {
            "importable": importable,
            "module": info["module"],
            "strategy": record["strategy"],
            "error": None
            if importable
            else (
                record["error"]
                or f"AttributeError: module {info['module']!r} has no attribute {name!r}"
            ),
            "missing": None if importable else record["missing"],
        }

    # ``tools`` may name modules that discover() never touched (unmapped rows keep
    # module=None), so the module table is built from the tools actually measured
    # plus every cached module record.
    module_names = sorted({info["module"] for info in registry.values() if info["module"]})
    modules: dict[str, dict[str, Any]] = {}
    for module in module_names:
        record = _load_module(module)
        stem = record["stem"]
        affected = sum(1 for info in registry.values() if info["module"] == module)
        modules[stem] = {
            "module": module,
            "importable": bool(record["importable"]),
            "strategy": record["strategy"],
            "bootstrap": record.get("bootstrap", "none"),
            "error": record["error"],
            "missing": record["missing"],
            "tools": affected,
        }

    bindable = sum(1 for tool in tools.values() if tool["importable"])
    unmapped = sorted(name for name, tool in tools.items() if tool["module"] is None)
    blocked_by_module: dict[str, dict[str, Any]] = {}
    for stem, record in modules.items():
        if record["importable"]:
            continue
        blocked_by_module[stem] = {
            "error": record["error"],
            "missing": record["missing"],
            "tools": record["tools"],
        }

    missing_counter: dict[str, int] = {}
    for record in blocked_by_module.values():
        key = record["missing"] or "unknown"
        missing_counter[key] = missing_counter.get(key, 0) + int(record["tools"])

    # How many modules ran under each bootstrap. ``none`` (neither mechanism could be
    # applied) is deliberately not a key of its own: it is 0 in every configuration
    # that can import anything at all, and consumers of ``summary`` only expect counts.
    bootstrap_counter: dict[str, int] = {"real": 0, "shim": 0}
    for record in modules.values():
        label = record.get("bootstrap")
        if label in bootstrap_counter:
            bootstrap_counter[label] += 1

    summary = {
        "tools": len(tools),
        "bindable": bindable,
        "blocked": len(tools) - bindable,
        "unmapped": unmapped,
        "modules": len(modules),
        "modulesImportable": sum(1 for record in modules.values() if record["importable"]),
        "modulesBlocked": len(blocked_by_module),
        "blockers": dict(sorted(blocked_by_module.items())),
        "missingPackages": dict(sorted(missing_counter.items())),
        "bootstrap": bootstrap_counter,
    }

    return {
        "schema": SCHEMA,
        "toolRoot": str(tool_root()),
        "packageRoot": str(package_root()),
        "python": _python_version(),
        "bootstrapMode": bootstrap_mode(),
        "shim": shim_state(),
        "modules": dict(sorted(modules.items())),
        "tools": dict(sorted(tools.items())),
        "summary": summary,
    }


__all__ = [
    "SCHEMA",
    "BridgeUnavailable",
    "available",
    "bootstrap_mode",
    "call",
    "discover",
    "discover_duplicates",
    "install_shim",
    "package_root",
    "probe",
    "reset_cache",
    "resolve",
    "shim_state",
    "signature",
    "status",
    "tool_root",
]
