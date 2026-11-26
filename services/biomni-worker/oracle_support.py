"""Shared harness for the WP4 A-batch oracle parity tests (B2-2 / B2-3).

What an oracle test proves
--------------------------
For one input, the **pinned upstream function** (loaded from
`upstream/biomni/biomni/tool/<module>.py` by file path, never executing
`biomni/__init__.py`) and the **BioAgent call path**
(`services/biomni-worker/offline_tools.py`) must produce the same output.

The comparison is exact for shapes/text after two documented normalisations:

* ``to_plain`` turns a namedtuple record into a dict, ``numpy`` arrays/scalars
  into builtin Python values. This is the only shape change the mirror declares
  (``ORF`` namedtuple -> plain dict); everything else is compared byte for byte.
* ``root_aliases`` rewrites absolute path prefixes that legitimately differ
  between the two call paths (upstream reads ``/opt/biomni/...`` in the worker
  image, the mirror reads ``<repo>/upstream/biomni/...``). The *relative* part
  of every path must still match. Each side also runs in its own
  ``b2-oracle-<random>`` temp directory, so that directory name is collapsed to
  ``b2-oracle-<case>`` before comparison; nothing else about the path is hidden.

Floats are compared with relative error ``1e-9`` (B2 plan); ``nan``/``inf`` are
compared exactly.

Parity modes
------------
``exact``      values must match after the normalisations above       -> validated
``subset``     at the declared paths the mirror may expose a strict
               subset (keys) of upstream, but every shared value must
               match; used only for documented catalog subsets         -> runnable only
``structural`` text must match after masking numeric literals; used only
               for tools whose upstream draws unseeded numpy random
               numbers and whose mirror is stdlib-only               -> runnable only
``raises``     both sides must raise the same exception type+message   -> validated

Every case is executed with sockets disabled, so a test can never call a real
service. Cases are restricted to A-batch tools that already have an offline
mirror (``offline_tools.py`` has the same-named function) per
``docs/biomni-tools/tool-batches-20261109.json``.
"""

from __future__ import annotations

import ast
import contextlib
import hashlib
import importlib.util
import math
import os
import random
import re
import socket
import sys
import tempfile
import unittest
from pathlib import Path

REPO = Path(__file__).resolve().parents[2]
UPSTREAM_TOOL_DIR = REPO / "upstream" / "biomni" / "biomni" / "tool"
OFFLINE_TOOLS_PATH = REPO / "services" / "biomni-worker" / "offline_tools.py"
BATCH_JSON_PATH = REPO / "docs" / "biomni-tools" / "tool-batches-20261109.json"
FLOAT_REL_TOL = 1e-9

_module_cache: dict[str, object] = {}
_mirror_cache: list[object] = []


class UpstreamImportUnavailable(RuntimeError):
    """The upstream module needs a package this interpreter does not have."""


# --------------------------------------------------------------------------- #
# loading
# --------------------------------------------------------------------------- #
def _load_file(key: str, path: Path):
    spec = importlib.util.spec_from_file_location(key, path)
    if spec is None or spec.loader is None:  # pragma: no cover - defensive
        raise UpstreamImportUnavailable(f"cannot build an import spec for {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[key] = module
    try:
        spec.loader.exec_module(module)
    except ModuleNotFoundError as exc:
        sys.modules.pop(key, None)
        raise UpstreamImportUnavailable(
            f"{path.name} needs {exc.name!r} at import time ({exc})"
        ) from exc
    return module


def load_upstream_module(module_name: str):
    """Import one pinned upstream tool module by file path (no biomni package)."""
    if module_name in _module_cache:
        return _module_cache[module_name]
    path = UPSTREAM_TOOL_DIR / f"{module_name}.py"
    if not path.is_file():
        raise UpstreamImportUnavailable(f"no upstream module file at {path}")
    module = _load_file(f"b2_oracle_upstream_{module_name}", path)
    _module_cache[module_name] = module
    return module


def load_mirror():
    """Import the BioAgent-side mirror module (services/biomni-worker/offline_tools.py)."""
    if not _mirror_cache:
        _mirror_cache.append(_load_file("b2_oracle_mirror", OFFLINE_TOOLS_PATH))
    return _mirror_cache[0]


def load_batch_rows() -> dict[str, dict]:
    import json

    if not BATCH_JSON_PATH.is_file():  # pragma: no cover - repo invariant
        raise RuntimeError(f"missing {BATCH_JSON_PATH}")
    data = json.loads(BATCH_JSON_PATH.read_text(encoding="utf-8"))
    return {f"{row['module']}.{row['name']}": row for row in data["tools"]}


def file_sha256(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def upstream_module_sha256(module_name: str) -> str:
    return file_sha256(UPSTREAM_TOOL_DIR / f"{module_name}.py")


def mirror_sha256() -> str:
    return file_sha256(OFFLINE_TOOLS_PATH)


# --------------------------------------------------------------------------- #
# determinism + isolation controls
# --------------------------------------------------------------------------- #
@contextlib.contextmanager
def network_disabled():
    """Turn any socket creation into a hard failure for the duration of a case."""

    class _NoNetwork(socket.socket):  # type: ignore[misc]
        def __init__(self, *args, **kwargs):  # pragma: no cover - always raises
            raise AssertionError("oracle test attempted network access")

    real_socket = socket.socket
    real_create_connection = socket.create_connection
    socket.socket = _NoNetwork  # type: ignore[assignment]
    socket.create_connection = lambda *a, **k: (_ for _ in ()).throw(  # type: ignore[assignment]
        AssertionError("oracle test attempted network access")
    )
    try:
        yield
    finally:
        socket.socket = real_socket  # type: ignore[assignment]
        socket.create_connection = real_create_connection  # type: ignore[assignment]


@contextlib.contextmanager
def frozen_datetime(fixed: str = "2026-11-09 12:00:00"):
    """Freeze ``datetime.datetime.now()/today()`` so timestamped text is reproducible.

    Two bindings must be covered:
    * ``import datetime`` + ``datetime.datetime.now()`` - patched on the module;
    * ``from datetime import datetime`` + ``datetime.now()`` - the module holds a
      direct reference to the immutable C type, so every module-level name that
      aliases the real class is swapped for a frozen subclass and restored after.
    """
    import datetime as datetime_module

    real_datetime = datetime_module.datetime
    frozen = real_datetime.fromisoformat(fixed)

    class _FrozenDatetime(real_datetime):  # type: ignore[misc, valid-type]
        @classmethod
        def now(cls, tz=None):
            if tz is None:
                return frozen
            return frozen.replace(tzinfo=tz)

        @classmethod
        def today(cls):
            return frozen

        @classmethod
        def utcnow(cls):
            return frozen

    rebound: list[tuple[object, str]] = []
    for module in list(sys.modules.values()):
        namespace = getattr(module, "__dict__", None)
        if not namespace:
            continue
        for name, value in list(namespace.items()):
            if value is real_datetime:
                rebound.append((module, name))
    for module, name in rebound:
        try:
            setattr(module, name, _FrozenDatetime)
        except (AttributeError, TypeError):  # pragma: no cover - immutable module
            continue
    datetime_module.datetime = _FrozenDatetime  # type: ignore[assignment]
    try:
        yield
    finally:
        datetime_module.datetime = real_datetime  # type: ignore[assignment]
        for module, name in rebound:
            try:
                setattr(module, name, real_datetime)
            except (AttributeError, TypeError):  # pragma: no cover - immutable module
                continue


@contextlib.contextmanager
def seeded_random(seed: int = 20261109):
    """Seed the stdlib RNG (and instances created afterwards)."""
    state = random.getstate()
    real_random = random.Random

    class _SeededRandom(real_random):  # type: ignore[misc, valid-type]
        def __init__(self, x=None):  # noqa: D401 - seed override
            super().__init__(seed if x is None else x)

    random.seed(seed)
    random.Random = _SeededRandom  # type: ignore[assignment]
    try:
        yield
    finally:
        random.Random = real_random  # type: ignore[assignment]
        random.setstate(state)


@contextlib.contextmanager
def seeded_numpy(seed: int = 20261109):
    """Seed numpy's global RNG when numpy is installed; no-op otherwise."""
    try:
        import numpy as np
    except ModuleNotFoundError:  # pragma: no cover - stdlib-only environments
        yield
        return
    state = np.random.get_state()
    np.random.seed(seed)
    try:
        yield
    finally:
        np.random.set_state(state)


@contextlib.contextmanager
def in_temp_cwd(prefix: str = "b2-oracle-"):
    """Run a case in a fresh temporary working directory (tools write files there)."""
    old = os.getcwd()
    directory = tempfile.mkdtemp(prefix=prefix)
    os.chdir(directory)
    try:
        yield directory
    finally:
        os.chdir(old)


@contextlib.contextmanager
def frozen_time(fixed: str = "2026-11-09 12:00:00"):
    """Freeze ``time.time()/time.strftime()`` for tools that log wall-clock strings.

    A few upstream tools call ``time.strftime(...)`` directly instead of going
    through ``datetime``; both must see the same instant for a byte-identical log.
    """
    import time as time_module

    frozen_epoch = __import__("datetime").datetime.fromisoformat(fixed).timestamp()
    real_time = time_module.time
    real_strftime = time_module.strftime

    def _time():
        return frozen_epoch

    def _strftime(fmt, *args):
        import datetime as datetime_module

        struct = datetime_module.datetime.fromtimestamp(frozen_epoch).timetuple()
        return real_strftime(fmt, struct)

    time_module.time = _time  # type: ignore[assignment]
    time_module.strftime = _strftime  # type: ignore[assignment]
    try:
        yield
    finally:
        time_module.time = real_time  # type: ignore[assignment]
        time_module.strftime = real_strftime  # type: ignore[assignment]


def _write_vcog_fixture(path: Path) -> None:
    path.write_text(
        "subject_id,time_point,symptom,severity,measurement\n"
        "M1,Day 1,neutropenia,markedly decreased,800\n"
        "M1,Day 1,anemia,moderate,9.5\n"
        "M2,Day 1,thrombocytopenia,mild,120000\n"
        "M2,Day 8,neutropenia,moderate,1200\n",
        encoding="utf-8",
    )


def _write_gc_fixture(path: Path) -> None:
    rows = ["retention_time,peak_area"]
    for index in range(12):
        rows.append(f"{5.0 + index * 1.5:.2f},{1000.0 + index * 250.0:.2f}")
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")


def _write_xenograft_fixture(path: Path) -> None:
    rows = ["Day,Volume,Group,Subject"]
    for day in (0, 3, 7, 10, 14):
        for subject, group, base in ((1, "vehicle", 100.0), (2, "vehicle", 110.0),
                                     (3, "treated", 95.0), (4, "treated", 105.0)):
            rows.append(f"{day},{base + day * 8.0 + subject:.2f},{group},{subject}")
    path.write_text("\n".join(rows) + "\n", encoding="utf-8")


FIXTURE_BUILDERS = {
    "vcog": _write_vcog_fixture,
    "gc": _write_gc_fixture,
    "xenograft": _write_xenograft_fixture,
}


@contextlib.contextmanager
def case_environment(case: dict):
    """Apply every determinism control declared by a case."""
    with contextlib.ExitStack() as stack:
        stack.enter_context(network_disabled())
        if case.get("seed_random") is not None:
            stack.enter_context(seeded_random(case["seed_random"]))
        if case.get("seed_numpy") is not None:
            stack.enter_context(seeded_numpy(case["seed_numpy"]))
        if case.get("freeze_datetime"):
            stack.enter_context(frozen_datetime(case["freeze_datetime"]))
        if case.get("freeze_time"):
            stack.enter_context(frozen_time(case["freeze_time"]))
        directory = stack.enter_context(in_temp_cwd())
        for filename, builder in (case.get("fixtures") or {}).items():
            FIXTURE_BUILDERS[builder](Path(directory) / filename)
        yield


# --------------------------------------------------------------------------- #
# value normalisation + comparison
# --------------------------------------------------------------------------- #
def to_plain(value):
    """Normalise upstream/mirror return values into comparable builtin shapes."""
    if hasattr(value, "_asdict"):  # namedtuple record (upstream ORF)
        return {key: to_plain(item) for key, item in value._asdict().items()}
    if isinstance(value, dict):
        return {str(key): to_plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [to_plain(item) for item in value]
    if isinstance(value, Path):
        return str(value)
    module = type(value).__module__
    if module.startswith("numpy"):
        if hasattr(value, "tolist"):
            return to_plain(value.tolist())
        if hasattr(value, "item"):
            return value.item()
    return value


def _default_root_aliases() -> list[tuple[str, str]]:
    """Absolute roots that legitimately differ between the two call paths.

    Longest root first so ``<repo>/upstream/biomni`` is rewritten before the
    generic ``<repo>`` prefix (the mirror reads the vendored upstream tree, the
    worker image reads its installed ``/opt/biomni`` copy).
    """
    aliases = [
        (str(REPO / "upstream" / "biomni"), "<BIOMNI>"),
        (str(REPO), "<REPO>"),
        ("/opt/biomni", "<BIOMNI>"),
        ("/repo", "<REPO>"),
    ]
    return sorted(aliases, key=lambda pair: len(pair[0]), reverse=True)


def _rewrite_roots(value, aliases: list[tuple[str, str]]):
    if isinstance(value, str):
        # Each side runs in its own ``b2-oracle-<random>`` temp dir, so tools that
        # echo ``os.path.abspath(...)`` would differ by directory name alone.
        value = _TEMP_CASE_DIR_RE.sub("b2-oracle-<case>", value)
        for root, marker in aliases:
            value = value.replace(root, marker)
        return value
    if isinstance(value, list):
        return [_rewrite_roots(item, aliases) for item in value]
    if isinstance(value, dict):
        return {key: _rewrite_roots(item, aliases) for key, item in value.items()}
    return value


_NUMBER_RE = re.compile(r"\d+(?:[.,]\d+)*")
#: `in_temp_cwd` directory names; rewritten to one marker before comparison.
_TEMP_CASE_DIR_RE = re.compile(r"b2-oracle-[A-Za-z0-9_]+")


def mask_numbers(value):
    """Replace numeric literals in text/containers with ``#`` (structural parity)."""
    if isinstance(value, str):
        return _NUMBER_RE.sub("#", value)
    if isinstance(value, list):
        return [mask_numbers(item) for item in value]
    if isinstance(value, dict):
        return {key: mask_numbers(item) for key, item in value.items()}
    if isinstance(value, float) or (isinstance(value, int) and not isinstance(value, bool)):
        return "#"
    return value


def compare_values(
    expected,
    actual,
    *,
    rel_tol: float = FLOAT_REL_TOL,
    path: str = "root",
    differences: list[str] | None = None,
    subset_paths: set[str] | None = None,
) -> list[str]:
    """Recursively compare two plain values; float tolerance is relative 1e-9."""
    if differences is None:
        differences = []
    if subset_paths and path in subset_paths:
        if not isinstance(expected, dict) or not isinstance(actual, dict):
            differences.append(f"{path}: subset parity needs a mapping on both sides")
            return differences
        extra = sorted(set(actual) - set(expected))
        if extra:
            differences.append(f"{path}: mirror exposes keys upstream lacks: {extra}")
        for key in sorted(set(actual) & set(expected)):
            compare_values(
                expected[key],
                actual[key],
                rel_tol=rel_tol,
                path=f"{path}.{key}",
                differences=differences,
                subset_paths=subset_paths,
            )
        return differences
    if type(expected) is not type(actual):
        differences.append(f"{path}: type {type(expected).__name__} != {type(actual).__name__}")
        return differences
    if isinstance(expected, dict):
        for key in sorted(set(expected) | set(actual)):
            if key not in actual:
                differences.append(f"{path}.{key}: missing on mirror side")
            elif key not in expected:
                differences.append(f"{path}.{key}: extra on mirror side")
            else:
                compare_values(
                    expected[key],
                    actual[key],
                    rel_tol=rel_tol,
                    path=f"{path}.{key}",
                    differences=differences,
                    subset_paths=subset_paths,
                )
        return differences
    if isinstance(expected, (list, tuple)):
        if len(expected) != len(actual):
            differences.append(f"{path}: length {len(expected)} != {len(actual)}")
        for index, (left, right) in enumerate(zip(expected, actual)):
            compare_values(
                left,
                right,
                rel_tol=rel_tol,
                path=f"{path}[{index}]",
                differences=differences,
                subset_paths=subset_paths,
            )
        return differences
    if isinstance(expected, float):
        left_nan, right_nan = math.isnan(expected), math.isnan(actual)
        if left_nan or right_nan:
            if left_nan != right_nan:
                differences.append(f"{path}: nan mismatch")
            return differences
        if math.isinf(expected) or math.isinf(actual):
            if expected != actual:
                differences.append(f"{path}: inf mismatch ({expected!r} != {actual!r})")
            return differences
        scale = max(abs(expected), abs(actual), 1e-12)
        if abs(expected - actual) / scale > rel_tol:
            differences.append(f"{path}: {expected!r} != {actual!r} (relative error above {rel_tol})")
        return differences
    if isinstance(expected, str):
        if expected != actual:
            differences.append(
                f"{path}: text differs ({len(expected)} vs {len(actual)} chars) "
                f"first mismatch at {_first_difference(expected, actual)}"
            )
        return differences
    if expected != actual:
        differences.append(f"{path}: {expected!r} != {actual!r}")
    return differences


def _first_difference(left: str, right: str) -> int:
    for index, (a, b) in enumerate(zip(left, right)):
        if a != b:
            return index
    return min(len(left), len(right))


def compare(case: dict, expected, actual) -> list[str]:
    """Compare upstream (expected) vs mirror (actual) according to the case parity mode."""
    mode = case.get("parity", "exact")
    aliases = _default_root_aliases() + [tuple(pair) for pair in case.get("root_aliases", [])]
    aliases = sorted(aliases, key=lambda pair: len(pair[0]), reverse=True)
    expected_plain = _rewrite_roots(to_plain(expected), aliases)
    actual_plain = _rewrite_roots(to_plain(actual), aliases)
    if mode == "structural":
        expected_plain = mask_numbers(expected_plain)
        actual_plain = mask_numbers(actual_plain)
    subset_paths = set(case.get("subset_paths", [])) if mode == "subset" else set()
    return compare_values(expected_plain, actual_plain, subset_paths=subset_paths)


# --------------------------------------------------------------------------- #
# case execution
# --------------------------------------------------------------------------- #
def _call(case: dict, module, function_name: str):
    function = getattr(module, function_name)
    try:
        return {"ok": True, "value": function(**dict(case.get("kwargs", {})))}
    except Exception as exc:  # noqa: BLE001 - the parity assertion inspects it
        return {"ok": False, "error_type": type(exc).__name__, "error": str(exc)}


def run_case(case: dict) -> dict:
    """Execute one oracle case and return a machine-readable result record."""
    result: dict = {
        "id": case["id"],
        "module": case["module"],
        "function": case["function"],
        "tool": case.get("tool") or f"{case['module']}.{case['function']}",
        "parity": case.get("parity", "exact"),
        "status": "fail",
        "detail": [],
    }
    try:
        upstream_module = load_upstream_module(case["module"])
    except UpstreamImportUnavailable as exc:
        result["status"] = "skip"
        result["detail"] = [f"upstream module not importable: {exc}"]
        return result
    try:
        mirror = load_mirror()
        mirror_function = getattr(mirror, case["function"], None)
        if mirror_function is None:
            result["status"] = "skip"
            result["detail"] = [f"offline_tools.py has no {case['function']} mirror"]
            return result
    except Exception as exc:  # noqa: BLE001 - honest failure, never fabricated
        result["status"] = "fail"
        result["detail"] = [f"cannot import offline_tools.py mirror: {type(exc).__name__}: {exc}"]
        return result

    with case_environment(case):
        upstream_result = _call(case, upstream_module, case["function"])
    with case_environment(case):
        mirror_result = _call(case, mirror, case["function"])

    result["upstream"] = {
        "ok": upstream_result["ok"],
        "errorType": upstream_result.get("error_type"),
    }
    result["mirror"] = {
        "ok": mirror_result["ok"],
        "errorType": mirror_result.get("error_type"),
    }
    result["upstreamModuleSha256"] = upstream_module_sha256(case["module"])

    mode = case.get("parity", "exact")
    if mode == "raises":
        expected_type = case.get("expected_exception_type")
        if upstream_result["ok"] or mirror_result["ok"]:
            result["detail"].append(
                "raises parity expects both sides to raise, got "
                f"upstream_ok={upstream_result['ok']} mirror_ok={mirror_result['ok']}"
            )
            return result
        if expected_type and upstream_result["error_type"] != expected_type:
            result["detail"].append(
                f"upstream raised {upstream_result['error_type']}, expected {expected_type}"
            )
        if mirror_result["error_type"] != upstream_result["error_type"]:
            result["detail"].append(
                f"exception type {upstream_result['error_type']} != {mirror_result['error_type']}"
            )
        differences = compare_values(
            upstream_result["error"], mirror_result["error"]
        )
        result["detail"].extend(differences)
    elif not upstream_result["ok"] and not mirror_result["ok"]:
        # Both sides raise identically -> parity of the failure (fail-closed path).
        if mirror_result["error_type"] != upstream_result["error_type"]:
            result["detail"].append(
                f"exception type {upstream_result['error_type']} != {mirror_result['error_type']}"
            )
        result["detail"].extend(
            compare_values(upstream_result["error"], mirror_result["error"])
        )
    elif not upstream_result["ok"]:
        result["detail"].append(
            f"upstream raised {upstream_result['error_type']}: {upstream_result['error']}"
        )
    elif not mirror_result["ok"]:
        result["detail"].append(
            f"mirror raised {mirror_result['error_type']}: {mirror_result['error']}"
        )
    else:
        result["detail"].extend(compare(case, upstream_result["value"], mirror_result["value"]))

    if not result["detail"]:
        result["status"] = "pass"
    return result


# --------------------------------------------------------------------------- #
# unittest integration
# --------------------------------------------------------------------------- #
def _sanitize(identifier: str) -> str:
    return re.sub(r"[^0-9a-zA-Z_]+", "_", identifier)


def _case_test(case: dict):
    def test(self):
        outcome = run_case(case)
        if outcome["status"] == "skip":
            self.skipTest("; ".join(outcome["detail"]))
        self.assertEqual(
            outcome["status"],
            "pass",
            f"{case['id']}: " + " | ".join(outcome["detail"][:10]),
        )

    test.__doc__ = case.get("note") or f"{case['module']}.{case['function']} parity"
    return test


def mirror_functions_reading_clock() -> set[str]:
    """Mirror functions whose body reads ``datetime.now()``/``today()``.

    Parsed from source rather than imported so the check works in interpreters
    where the mirror's third-party imports (scipy, rdkit, ...) are absent.
    """
    tree = ast.parse(Path(OFFLINE_TOOLS_PATH).read_text(encoding="utf-8"))
    reading: set[str] = set()
    for node in ast.walk(tree):
        if not isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            continue
        for inner in ast.walk(node):
            if (
                isinstance(inner, ast.Call)
                and isinstance(inner.func, ast.Attribute)
                and inner.func.attr in {"now", "today", "utcnow"}
            ):
                reading.add(node.name)
                break
    return reading


class OracleBatchIntegrityMixin:
    """Checks that keep the case list honest (A-batch + mirrored + offline)."""

    def test_cases_are_a_batch_tools_with_offline_mirror(self):
        rows = load_batch_rows()
        for case in type(self).CASES:
            with self.subTest(case=case["id"]):
                tool = case.get("tool") or f"{case['module']}.{case['function']}"
                row = rows.get(tool)
                self.assertIsNotNone(row, f"{tool} is not one of the 229 batch rows")
                self.assertEqual(row["batch"], "A", f"{tool} is batch {row['batch']}, not A")
                self.assertTrue(
                    row["offlineMirror"], f"{tool} has no offline mirror declared in the batch JSON"
                )
                self.assertFalse(row["apiHosts"], f"{tool} declares API hosts {row['apiHosts']}")
                self.assertFalse(row["lakeFiles"], f"{tool} declares lake files {row['lakeFiles']}")
                self.assertFalse(row["binaries"], f"{tool} declares binaries {row['binaries']}")

    def test_no_case_needs_network(self):
        for case in type(self).CASES:
            self.assertFalse(case.get("network"), f"{case['id']} declares network access")

    def test_timestamped_cases_pin_the_clock(self):
        """A case whose mirror echoes the wall clock must declare ``freeze_datetime``.

        ``frozen_datetime`` covers both spellings the tool bodies use, but nothing
        forced a case author to declare it: ``microbiology-biofilm-biomass`` echoed
        ``datetime.now()`` in its log's ``Date:`` line without freezing, so the two
        calls raced across a second boundary and produced text of identical length
        differing from character 88 onwards -- a parse-time race that reads exactly
        like a parity regression.
        """
        clock_readers = mirror_functions_reading_clock()
        for case in type(self).CASES:
            with self.subTest(case=case["id"]):
                if case["function"] in clock_readers:
                    self.assertTrue(
                        case.get("freeze_datetime"),
                        f"{case['id']} echoes datetime.now() without freeze_datetime",
                    )


def make_oracle_tests(cases: list[dict], class_name: str = "OracleParityTests") -> type:
    """Build a TestCase class with one test method per oracle case."""
    attributes: dict[str, object] = {
        "CASES": cases,
        "maxDiff": 20_000,
    }
    for case in cases:
        attributes["test_" + _sanitize(case["id"])] = _case_test(case)
    return type(class_name, (OracleBatchIntegrityMixin, unittest.TestCase), attributes)


def main(cases: list[dict], class_name: str = "OracleParityTests") -> None:
    """Entry point shared by every ``test_oracle_<module>.py`` file."""
    suite = unittest.defaultTestLoader.loadTestsFromTestCase(make_oracle_tests(cases, class_name))
    result = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if result.wasSuccessful() else 1)
