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
``revived_parity`` (case key, not a mode)
               optional mode (``exact``/``structural``/``subset``) to apply when a
               ``raises`` case's declared dependency turns out to be **installed**
               on this interpreter and both sides therefore execute. The two
               executed values are compared under that mode: a match upgrades the
               case to validated evidence, a mismatch is recorded in the receipt
               without failing the fail-closed contract. Without the key, a
               ``raises`` case that executes stays runnable-only on purpose.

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
import json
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
# output artefacts + the *machine-checkable* `validated` predicate
# --------------------------------------------------------------------------- #
# Rationale: the A-batch receipts used to prove "upstream == mirror" by leaving a
# one-line `detail` string and nothing a reviewer could recompute. QA Round 3
# showed this lets a *tautology* (a `bridge.call` pass-through compared against
# the very function it wraps) and a *missing-input error string* both read as
# "validated". The predicate below replaces the prose with three conditions plus a
# per-category shape check, all computable from the recorded artefacts.

#: sha256 of the empty byte string. A naive "hash str(value)" implementation maps
#: an empty return (`""`, and every other empty return after ``str``) to this
#: value; a real result must never equal it.
EMPTY_SHA256 = "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"

#: Upstream strings that are *error messages dressed as successful returns*, not
#: results: the tool never ran its real function because its input was missing.
#: Each entry names the source line that produces it. A validated claim must
#: exclude these, both by exact hash (below) and by signature (``output_is_valid``).
_KNOWN_ERROR_OUTPUTS: dict[str, str] = {
    "error: could not load image from plate.png. please check if the file exists and is a valid image format.": (
        "upstream/biomni/biomni/tool/microbiology.py:426 (count_bacterial_colonies)"
    ),
    "error: file img.png not found": (
        "upstream/biomni/biomni/tool/pathology.py:40 (analyze_aortic_diameter_and_geometry)"
    ),
    "error: could not open video file video.avi": (
        "upstream/biomni/biomni/tool/physiology.py:258 (analyze_ciliary_beat_frequency)"
    ),
    "error: could not load image img.png": (
        "upstream/biomni/biomni/tool/biophysics.py:357 (Could not load image family)"
    ),
    "error: viennarna python package not installed. install with 'pip install viennarna'": (
        "services/biomni-worker/offline_tools.py:3106 (predict_rna_secondary_structure) — "
        "the mirror returns the upstream ImportError string, so an exact match is two identical "
        "error strings, never a product (QA Round 4 §B)"
    ),
}

#: Substrings (case-insensitive) that mark a *returned* string as an error, not a
#: product. The filename varies per case, so the hash table cannot enumerate every
#: variant; this catches the family.
#: Prefixes that mark a *returned* string as an error, matched at the start of a
#: line / sentence -- never anywhere in the text. The earlier "substring anywhere"
#: rule used a bare ``" not found"``, which rejected real products such as
#: ``"PAM: Not found"``; dropping it entirely then accepted real errors such as
#: ``"File not found"`` / ``"image not found: img.png"`` /
#: ``"Library file for human not found at path: …"``. Anchoring is the narrow fix:
#: those error strings start with the phrase, a research log mentions it mid-line.
ERROR_OUTPUT_PREFIXES: tuple[str, ...] = (
    "error:",
    "could not load image",
    "could not open video",
    "file not found",
    "image not found",
    "library file for",
    "no module named",
    "package not installed",
)


def _looks_like_error_text(text: str) -> bool:
    """True when any line starts with a known dependency/input error prefix."""
    for line in text.splitlines():
        stripped = line.strip().lstrip("-*#> ").lower()
        if stripped.startswith(ERROR_OUTPUT_PREFIXES):
            return True
    return False


def normalize_for_comparison(value):
    """Canonicalise *value* exactly as :func:`compare` does (roots rewritten, plain)."""
    return _rewrite_roots(to_plain(value), _default_root_aliases())


def serialize_output(value) -> bytes:
    """Byte-stable canonical serialisation of a produced value, for hashing.

    ``sort_keys`` removes dict-order noise, ``ensure_ascii`` removes locale noise,
    and the compact separators make the two call paths comparable byte for byte.
    Note this serialises the *typed* value via :func:`to_plain`, so an empty
    string becomes ``b'""'`` (never the empty-bytes hash) while a genuinely empty
    return is still caught by :func:`output_is_valid`.
    """
    plain = normalize_for_comparison(value)
    return json.dumps(
        plain, sort_keys=True, ensure_ascii=True, separators=(",", ":"), default=repr
    ).encode("utf-8")


def output_sha256(value) -> tuple[str | None, int, str | None]:
    """Return ``(sha256, byte_len, kind)`` of *value*, or ``(None, 0, None)`` when None."""
    if value is None:
        return None, 0, None
    payload = serialize_output(value)
    return hashlib.sha256(payload).hexdigest(), len(payload), classify_output(value)


#: Exact hashes of :data:`_KNOWN_ERROR_OUTPUTS`, keyed by hash. Built from the same
#: canonical serialisation the recorder uses, so it can never drift from it.
KNOWN_ERROR_OUTPUT_HASHES: dict[str, str] = {
    hashlib.sha256(serialize_output(text).rstrip(b"\n")).hexdigest(): source
    for text, source in _KNOWN_ERROR_OUTPUTS.items()
}


def classify_output(value) -> str:
    """Name the shape family of a produced value: scalar / text / image / table / sequence."""
    plain = to_plain(value)
    if isinstance(plain, bool):
        return "scalar"
    if isinstance(plain, (int, float)):
        return "scalar"
    if isinstance(plain, str):
        return "text"
    if isinstance(plain, (bytes, bytearray)):
        return "image"
    if isinstance(plain, dict):
        if any(key in plain for key in ("image", "shape", "array", "pixels")):
            return "image"
        return "table"
    if isinstance(plain, (list, tuple)):
        if plain and all(isinstance(item, (dict, list, tuple)) for item in plain):
            return "table"
        return "sequence"
    return "text"


def _is_empty_value(value) -> bool:
    """True for returns that carry no product regardless of shape ("" / None / [] / {} / b"")."""
    if value is None:
        return True
    plain = to_plain(value)
    if isinstance(plain, (str, bytes, bytearray, list, tuple, dict, set)):
        return len(plain) == 0
    return False


def output_is_valid(value) -> tuple[bool, str]:
    """The per-category shape gate of the `validated` predicate.

    Returns ``(ok, reason)``. A produced value is a valid *product* only when it is
    non-empty, is not an error string, and meets its category's shape rule:

    * scalar  -> a finite number (``nan``/``inf`` are not results);
    * table   -> parses to >0 rows (a dict maps to >0 keys, a list-of-rows to >0);
    * image   -> >0 bytes / >0 pixels (a decoded, non-empty image);
    * text/sequence -> non-empty and not an error string.
    """
    if value is None:
        return False, "output is None (no product)"
    if _is_empty_value(value):
        return False, "output is empty (\"\", [], {}, b\"\")"
    kind = classify_output(value)
    plain = to_plain(value)
    if kind == "scalar":
        if isinstance(plain, bool):
            return True, "scalar bool"
        if isinstance(plain, float) and not math.isfinite(plain):
            return False, f"scalar is not finite ({plain!r})"
        return True, "finite scalar"
    if kind == "text":
        text = plain if isinstance(plain, str) else str(plain)
        lowered = text.strip().lower()
        if lowered.startswith("error:"):
            return False, f"text is an error message: {text[:60]!r}"
        if _looks_like_error_text(text):
            return False, f"text starts with an error prefix: {text[:60]!r}"
        return True, "text"
    if kind == "image":
        if isinstance(plain, (bytes, bytearray)):
            return (len(plain) > 0, "image bytes" if plain else "empty image")
        # dict-like image record: require a positive shape / non-empty array
        shape = plain.get("shape") if isinstance(plain, dict) else None
        if isinstance(shape, (list, tuple)) and shape:
            if all(isinstance(dim, int) and dim > 0 for dim in shape):
                return True, f"image shape {tuple(shape)}"
            return False, f"image shape has a non-positive dimension: {tuple(shape)}"
        return True, "image record"
    if kind in ("table", "sequence"):
        rows = len(plain)
        if rows <= 0:
            return False, f"{kind} has 0 rows"
        return True, f"{kind} {rows} row(s)"
    return True, kind


# --------------------------------------------------------------------------- #
# mirror independence: decided from the CODE, never from the receipt's own claim
# --------------------------------------------------------------------------- #
# `offline_tools.py` exposes three kinds of names, and only the first is a mirror
# implementation that can be compared against upstream as independent evidence:
#
#   1. a real top-level `def` that `install_upstream_first()` does not rewire;
#   2. a name in `FAIL_CLOSED_TOOLS` -> `install_upstream_first()` (default `auto`)
#      overwrites the local stub with `_bridge_first(name, recorded)`, whose first
#      branch is `bridge.call(name)` — the *same* upstream function;
#   3. a name with no local def at all -> the module-level `__getattr__`
#      (offline_tools.py:7183) synthesises `_bridge_first(name, None)` ->
#      `bridge.call(name)`.
#
# `hasattr(offline_tools, name)` is useless for this: `__getattr__` makes it true
# for every upstream-only name, so a pass-through looks exactly like a mirror.
# Hence the AST scan below. 2 and 3 are both tautologies (upstream vs itself).

_MIRROR_FACTS: list[dict] = []


def _error_string_only(node: ast.AST) -> bool:
    """True when *node* only ever returns a (dependency) error string.

    Such a "mirror" cannot produce a product by construction, so an `exact` case
    on it is a comparison of two identical error strings — never validated.
    """
    returns = [n for n in ast.walk(node) if isinstance(n, ast.Return)]
    if not returns:
        return False
    for ret in returns:
        value = ret.value
        if not (isinstance(value, ast.Constant) and isinstance(value.value, str)):
            return False
        text = value.value.strip().lower()
        if not (text.startswith("error") or "not installed" in text):
            return False
    return True


def _runtime_bridged_names() -> frozenset[str]:
    """``FAIL_CLOSED_TOOLS`` names as the loaded module actually holds them.

    The AST scan below only sees dict *literals*; a few dozen entries are appended by
    generated batches, so the loaded tuple is authoritative. Read fresh each call (it
    is a 122-entry tuple) and stay tolerant: an unimportable or stubbed mirror must
    never turn "not proven independent" into "independent".
    """
    try:
        mirror = load_mirror()
    except Exception:  # noqa: BLE001 - never crash the ledger over a mirror import
        return frozenset()
    names = set()
    for entry in getattr(mirror, "FAIL_CLOSED_TOOLS", ()) or ():
        if isinstance(entry, dict) and isinstance(entry.get("name"), str):
            names.add(entry["name"])
    return frozenset(names)


def _bridged_tool_names(tree: ast.Module) -> frozenset[str]:
    """Names ``install_upstream_first()`` rewires to ``bridge.call(name)``.

    Read from the source, not from the imported module: the loader is the very
    thing tests monkeypatch, and this verdict must not depend on it. The tuple is
    assembled by concatenating five batches, so only the assignments that build
    ``FAIL_CLOSED_TOOLS`` / ``C_BATCH_FAIL_CLOSED_MIRRORS`` are scanned — a whole-file
    dict scan would also pick up the ``OFFLINE_TOOLS`` registry (136 vs 122 names).
    """
    targets = {"FAIL_CLOSED_TOOLS", "C_BATCH_FAIL_CLOSED_MIRRORS"}
    names: set[str] = set()
    for node in tree.body:
        value = getattr(node, "value", None)
        assigned = {
            t.id for t in getattr(node, "targets", []) if isinstance(t, ast.Name)
        }
        if not (assigned & targets) or value is None:
            continue
        for dictnode in ast.walk(value):
            if not isinstance(dictnode, ast.Dict):
                continue
            keys = {k.value for k in dictnode.keys if isinstance(k, ast.Constant)}
            if not {"name", "upstream_module"} <= keys:
                continue
            for key, item in zip(dictnode.keys, dictnode.values):
                if isinstance(key, ast.Constant) and key.value == "name":
                    if isinstance(item, ast.Constant) and isinstance(item.value, str):
                        names.add(item.value)
    return frozenset(names)


def mirror_code_facts() -> dict:
    """``{defs, errorOnly, bridged}`` for offline_tools.py, computed once from source."""
    if not _MIRROR_FACTS:
        tree = ast.parse(OFFLINE_TOOLS_PATH.read_text(encoding="utf-8"))
        funcs = {
            node.name: node
            for node in tree.body
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef))
        }
        _MIRROR_FACTS.append(
            {
                "defs": frozenset(funcs),
                "errorOnly": frozenset(n for n, node in funcs.items() if _error_string_only(node)),
                "bridged": _bridged_tool_names(tree),
            }
        )
    return _MIRROR_FACTS[0]


def mirror_independence(name: str) -> tuple[bool, str]:
    """Decide, from the code, whether the mirror for *name* is an independent impl.

    Order matters: a ``FAIL_CLOSED_TOOLS`` name is checked **before** the local
    ``def`` because ``install_upstream_first()`` overwrites that def with the
    bridge wrapper — a local def that is rewired is not an independent mirror.
    """
    facts = mirror_code_facts()
    leaf = str(name).rsplit(".", 1)[-1]
    if leaf in facts["bridged"] or leaf in _runtime_bridged_names():
        return False, (
            f"{leaf} is in FAIL_CLOSED_TOOLS: install_upstream_first() replaces it with "
            "_bridge_first() -> bridge.call(), i.e. the upstream function itself"
        )
    if leaf in facts["errorOnly"]:
        return False, (
            f"{leaf} only returns a dependency error string, so an exact match is two "
            "identical error strings, not a product"
        )
    if leaf in facts["defs"]:
        return True, f"{leaf} has a local def in offline_tools.py"
    return False, (
        f"{leaf} has no local def: module __getattr__ -> _bridge_first(name, None) -> "
        "bridge.call(), i.e. the upstream function itself"
    )


def mirror_is_independent(target) -> bool:
    """True when *target* is a real mirror implementation, False for a pass-through.

    Accepts either a tool name (decided from the code, see
    :func:`mirror_independence`) or a callable. For a callable the only runtime
    signal is the wrapper attribute set by ``offline_tools._bridge_first`` —
    every wrapper produced by either bridge path carries
    ``__bioagent_upstream_name__``, and a real mirror def does not.
    """
    if isinstance(target, str):
        return mirror_independence(target)[0]
    return getattr(target, "__bioagent_upstream_name__", None) is None


MIRROR_PARITY = "mirror-parity"
UPSTREAM_DIRECT = "upstream-direct"


def _upstream_cases(cases) -> list[dict]:
    """Upstream-direct cases that executed a full deterministic assertion."""
    return [
        case for case in cases or []
        if case.get("status") == "pass"
        and case.get("caseSource") == "upstream"
        and (case.get("parity") or None) is None
        and case.get("assertionMode", "exact") == "exact"
    ]


def _mirror_cases(cases) -> list[dict]:
    """Mirror-parity cases (legacy records without caseSource count as mirror)."""
    return [
        case for case in cases or []
        if case.get("status") == "pass"
        and case.get("caseSource") != "upstream"
        and case.get("caseSource") != "mocked"
        and case.get("parity") == "exact"
    ]


def validation_kind(cases) -> str | None:
    """``mirror-parity`` only. Upstream-direct is NOT a validation kind.

    It is reported separately as ``upstreamExecuted``: it proves the pinned
    upstream can produce the artefact, never that a local implementation matches
    upstream (there is none). Keeping it out of ``validated`` is what stops the
    number from being read as "independent checks".
    """
    return MIRROR_PARITY if _mirror_cases(cases) else None


def _check_output(case: dict) -> str | None:
    """Return a failure reason for one contributing case's artefact, else None."""
    label = case.get("case")
    sha = case.get("outputSha256")
    if sha is None:
        return f"{label}: no outputSha256 (unverifiable output)"
    if not _is_lowercase_hex64(sha):
        return f"{label}: outputSha256 is not 64 lowercase hex"
    if sha == EMPTY_SHA256:
        return f"{label}: output is the empty-bytes hash"
    if sha in KNOWN_ERROR_OUTPUT_HASHES:
        return f"{label}: output is a known error string"
    if case.get("outputValid") is not True:
        return f"{label}: output failed the shape gate"
    return None


def upstream_executed_evidence(
    *, status: str, partial: bool, cases
) -> tuple[bool, str]:
    """``upstreamExecuted`` -- upstream ran and produced a hashed product.

    Conditions: status=pass; at least one upstream-direct case whose parity is null
    and whose assertionMode is ``exact`` (structural/subset are weaker and do not
    count); the offline mirror is not ``matrix_coverage=partial`` (a known-incomplete
    local implementation means we do not adopt the upstream run as a substitute);
    every such case carries a valid ``outputSha256`` that passed the shape gate.

    This is deliberately **not** ``validated``: there is no local implementation to
    compare against, so it cannot prove parity. Reported under its own key.
    """
    if status != "pass":
        return False, "not a passing tool"
    if partial:
        return False, "offline mirror is matrix_coverage=partial"
    upstream = _upstream_cases(cases)
    if not upstream:
        return False, "no upstream-direct case with assertionMode=exact"
    for case in upstream:
        reason = _check_output(case)
        if reason:
            return False, reason
    return True, f"upstream-direct execution with {len(upstream)} exact assertion(s)"


def validated_evidence(
    *,
    status: str,
    executed: bool,
    parity_modes,
    partial: bool,
    cases,
) -> tuple[bool, str]:
    """The machine-checkable `validated` predicate: **mirror parity only**.

    A tool is ``validated`` iff every condition holds:

    1. ``status == "pass"`` and it executed at least one mirror ``exact`` case;
    2. that case's mirror is an independent implementation
       (``mirrorIndependent is True``, decided from the code, never ``hasattr``);
    3. the case carries an ``outputSha256`` that is 64 lowercase hex, is not
       :data:`EMPTY_SHA256`, is not a known error string, and passed the shape gate;
    4. the offline mirror is not ``matrix_coverage=partial``.

    An ``upstream``-direct case (``parity`` is null, there is no mirror) never
    contributes here; it is reported by :func:`upstream_executed_evidence` as
    ``upstreamExecuted``. Legacy records without ``caseSource`` count as mirror
    cases, so the independence requirement still applies to them (default: no pass).
    """
    if status != "pass" or not executed:
        return False, "not an executed pass"
    if partial:
        return False, "offline mirror is matrix_coverage=partial"
    mirror = _mirror_cases(cases)
    if not mirror:
        return False, "no executed exact mirror case (upstream-direct is not validated)"
    for case in mirror:
        label = case.get("case")
        if case.get("mirrorIndependent") is not True:
            return False, f"{label}: mirror is a pass-through bridge (tautology)"
        if case.get("premise") == "premise_void":
            return False, f"{label}: revived_parity tautology (bridge vs upstream)"
    for case in mirror:
        reason = _check_output(case)
        if reason:
            return False, reason
    return True, f"all conditions met ({MIRROR_PARITY})"


def _is_lowercase_hex64(text) -> bool:
    """64-character ``[0-9a-f]`` string check for a recorded sha256."""
    return isinstance(text, str) and len(text) == 64 and all(c in "0123456789abcdef" for c in text)


# --------------------------------------------------------------------------- #
# fail-closed verdicts: measured on this interpreter, never a hard-coded name

# --------------------------------------------------------------------------- #
#: `No module named 'x'` - the only shape both CPython and the mirror use.
_MISSING_NAME_RE = re.compile(r"No module named '([^']+)'")

#: `note` tokens that name a scipy *function* rather than an importable package.
DEPENDENCY_ALIASES = {"differential_evolution": "scipy"}

#: A declared value is a *package claim* only when it is one bare identifier.
#: Some mirror cases put a whole sentence in ``expected_error_contains``
#: (``"missing protocol fails closed with the upstream error text"``); that is a
#: human note about the contract, not an importable name, and the mirror-side
#: check never enforced it (``run_case`` compares error text directly).
_PACKAGE_NAME_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_.]*$")


def dependency_names(case: dict) -> list[str]:
    """Return the packages a ``raises`` case claims are absent on the host.

    Two author-written sources, both used by existing suites:

    * ``expected_error_contains`` - the literal the old assertion required in the
      error text (``"matplotlib"``, ``"cv2"``), kept only when it is a bare
      identifier (see :data:`_PACKAGE_NAME_RE`);
    * ``note`` - the ``"cv2/trackpy absent"`` shorthand of the B2-5 suite.

    ``differential_evolution`` is a scipy function, not a package, so it is
    mapped through :data:`DEPENDENCY_ALIASES` before being probed.
    """
    names: list[str] = []
    declared = case.get("expected_error_contains")
    if isinstance(declared, str) and _PACKAGE_NAME_RE.match(declared):
        names.append(declared)
    note = str(case.get("note", ""))
    if "absent" in note:
        # Only the "cv2/trackpy absent" shorthand is a package list. Notes that
        # merely *describe* the contract ("missing protocol fails closed with the
        # upstream error text") carry no importable name and must not be probed.
        for token in note.split("absent")[0].split("/"):
            token = token.strip()
            if _PACKAGE_NAME_RE.match(token):
                names.append(DEPENDENCY_ALIASES.get(token, token))
    return names


def is_importable(package: str) -> bool:
    """True when ``package`` can be imported by this interpreter (never raises).

    ``find_spec`` raises ``ImportError`` / ``ValueError`` when a *parent* package
    is absent; that is not "present", so it is folded into ``False``.
    """
    if not package:
        return False
    try:
        return importlib.util.find_spec(package) is not None
    except (ImportError, ValueError):
        return False


def missing_module_from_error(message: str) -> str | None:
    """Return the package named by a ``No module named 'x'`` message, else ``None``."""
    match = _MISSING_NAME_RE.search(message or "")
    return match.group(1) if match else None


def measured_missing_package(module: str, function: str) -> str | None:
    """Module-level missing package `upstream_bridge` measured for this tool.

    Reads ``upstream_bridge.status(function)["missing"]``, i.e. the ``exc.name``
    of the *real* import failure in this process - not a literal.

    Returns ``None`` when there is nothing to compare, for three distinct cases:

    * the module imports fine here (nothing is missing);
    * the name is not in the AST registry (**unmapped**: the bridge never
      measured this stem at all);
    * the bridge is not importable or probed a different stem.

    ``None`` therefore means "no measurement". Callers must branch on that and
    never treat it as an empty set of missing names, otherwise an unmapped tool
    would silently pass any error at all.
    """
    try:
        import upstream_bridge
    except Exception:  # pragma: no cover - bridge is stdlib-only, but never fatal
        return None
    try:
        info = upstream_bridge.status(function)
    except Exception:  # pragma: no cover - a probe must never break a verdict
        return None
    if not isinstance(info, dict):
        return None
    reported = info.get("module")
    if not isinstance(reported, str):
        return None  # unmapped: no module, therefore no measured missing set
    if reported.rsplit(".", 1)[-1] != module.rsplit(".", 1)[-1]:
        return None  # the registry maps this function into another module
    missing = info.get("missing")
    return missing if isinstance(missing, str) and missing else None


def check_fail_closed(
    case: dict, *, ok: bool, error_type: str | None, error: str
) -> dict:
    """Judge one ``raises`` case against *this interpreter*, not against a literal.

    What a ``raises`` case claims is: *this tool cannot run here because a
    dependency is absent, so it must fail closed with the same error on both
    sides.* A hard-coded package name cannot express that, because which packages
    are absent is a property of the interpreter: the v2 oracle image is Linux
    with ``matplotlib`` / ``cv2`` / ``nibabel`` / ``scikit-learn`` installed and
    ``trackpy`` / ``pykalman`` / ``skimage`` / ``statsmodels`` missing, while the
    Windows venv the literals were written on was the other way round
    (``docs/biomni-parity/ORACLE-V2-20261205.md`` §5).

    Args:
        case: The oracle case (``expected_exception_type``,
            ``expected_error_contains``, ``note``, ``module``, ``function``).
        ok: Did the upstream side return instead of raising?
        error_type: Exception class name when it raised, else ``None``.
        error: Exception message when it raised, else ``""``.

    Returns:
        ``{"ok": bool, "note": str | None, "detail": [str, ...], "premise":
        "dependency_absent" | "premise_void" | "unknown" | None}``.

    Verdicts:

    ``dependency_absent`` - pass
        The upstream raised, and the package it named is really absent here
        (checked with :func:`is_importable`, cross-checked with
        :func:`measured_missing_package`). The name may differ from the literal:
        that is the stale-name case, and it passes because the claim "a
        dependency is missing" is still true.
    ``premise_void`` - pass
        Every declared dependency imports here and the tool executed. The case
        predicates on an absence that no longer exists: this is evidence the
        tool **runs** (runnable), never that its output was verified, so callers
        keep the parity mode as ``raises`` and nothing becomes ``validated``.
    ``unknown`` - strict fallback
        The bridge could not measure the stem (unmapped) and the message does not
        name an importable-checkable package: the literal rule applies unchanged.
    """
    expected_type = case.get("expected_exception_type") or "ModuleNotFoundError"
    declared = dependency_names(case)
    verdict: dict = {"ok": False, "note": None, "detail": [], "premise": None}

    if ok:
        absent = [name for name in declared if not is_importable(name)]
        if absent:
            verdict["detail"].append(
                "expected fail-closed exception, but upstream succeeded even though "
                + ", ".join(repr(name) for name in absent)
                + " cannot be imported here"
            )
            return verdict
        measured = measured_missing_package(case["module"], case["function"])
        if measured:
            verdict["detail"].append(
                "expected fail-closed exception, but upstream succeeded although the "
                f"bridge measured missing package {measured!r}"
            )
            return verdict
        verdict["ok"] = True
        verdict["premise"] = "premise_void"
        declared_text = ", ".join(declared) if declared else "<none declared>"
        verdict["note"] = (
            "premise void: declared dependency "
            f"({declared_text}) imports on this interpreter and upstream executed; "
            "runnable evidence, not fail-closed evidence"
        )
        return verdict

    actual_missing = missing_module_from_error(error)

    if expected_type and error_type != expected_type:
        if error_type in {"ModuleNotFoundError", "ImportError"} and actual_missing and not is_importable(actual_missing):
            verdict["ok"] = True
            verdict["premise"] = "dependency_absent"
            verdict["note"] = (
                f"exception type {error_type} (expected {expected_type}) names "
                f"{actual_missing!r}, which is genuinely absent here"
            )
            return verdict
        verdict["detail"].append(
            f"upstream raised {error_type}, expected {expected_type}: {error}"
        )
        return verdict

    if declared and not any(name in error for name in declared):
        if not actual_missing:
            verdict["premise"] = "unknown"
            verdict["detail"].append(
                f"error {error!r} missing expected substring {declared[0]!r} and names "
                "no package the bridge can verify"
            )
            return verdict
        measured = measured_missing_package(case["module"], case["function"])
        if actual_missing in declared or measured == actual_missing or not is_importable(actual_missing):
            verdict["ok"] = True
            verdict["premise"] = "dependency_absent"
            verdict["note"] = (
                f"stale assertion name: declared {declared} but this interpreter is "
                f"missing {actual_missing!r}"
                + (f" (bridge measured {measured!r})" if measured else "")
            )
            return verdict
        verdict["premise"] = "unknown"
        verdict["detail"].append(
            f"error {error!r} names {actual_missing!r}, which imports fine here; "
            f"expected one of {declared} to be the missing package"
        )
        return verdict

    if declared:
        verdict["ok"] = True
        verdict["premise"] = "dependency_absent"
        return verdict

    # No package claim at all (a legacy sentence, or a case with no dependency
    # written down). The evidence is the exception itself; correctness is then
    # decided by the caller's error-text comparison, not by a package probe.
    verdict["ok"] = True
    verdict["premise"] = "error_parity"
    return verdict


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
        # `note` never fails a case: it records *why* a `raises` verdict was
        # reached (premise void / stale package name) instead of staying silent.
        "note": None,
        "premise": None,
        # Which path produced this record: a mirror-parity comparison (`mirror`),
        # a pinned-upstream direct execution (`upstream`, no mirror involved), or a
        # mocked-HTTP contract (`mocked`). The independence requirement only applies
        # to `mirror`: an upstream-direct case never compares against its own
        # wrapper, so it cannot be a tautology.
        "caseSource": "mirror",
        # Output artefacts + independence: the machine-checkable `validated`
        # evidence. Defaults are the "not produced" shape so validated_evidence()
        # never accidentally trusts an unset field.
        "mirrorIndependent": None,
        "outputSha256": None,
        "outputBytes": 0,
        "outputKind": None,
        "outputValid": False,
        "outputValidityReason": "case did not execute",
        "revivedParity": case.get("revived_parity"),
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

    # Is the mirror a real implementation or a `bridge.call` pass-through? Decided
    # from the code (local def? rewired by install_upstream_first?) rather than from
    # the object's own attribute alone, so a parity match against upstream is never
    # mistaken for independent evidence.
    mirror_independent, independence_reason = mirror_independence(case["function"])
    result["mirrorIndependent"] = mirror_independent
    result["mirrorIndependenceReason"] = independence_reason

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
        if not upstream_result["ok"] and not mirror_result["ok"]:
            # Both sides fail closed: judge the *claim* (a dependency is absent),
            # then require byte-identical error text on the two paths.
            if mirror_result["error_type"] != upstream_result["error_type"]:
                result["detail"].append(
                    f"exception type {upstream_result['error_type']} != {mirror_result['error_type']}"
                )
            verdict = check_fail_closed(
                case,
                ok=False,
                error_type=upstream_result["error_type"],
                error=upstream_result["error"],
            )
            result["detail"].extend(verdict["detail"])
            result["detail"].extend(
                compare_values(upstream_result["error"], mirror_result["error"])
            )
            result["premise"] = verdict["premise"]
            result["note"] = verdict["note"]
        elif upstream_result["ok"] and mirror_result["ok"]:
            # Both sides ran: the absence this case predicates on may be gone on
            # this interpreter. That is runnable evidence, never validated evidence,
            # so the parity mode stays `raises` and nothing gains `validated` -
            # unless the case declares `revived_parity`, in which case the two
            # executed values are actually compared under that mode. Passing it is
            # real validated evidence (the mirror reproduced upstream's output); a
            # mismatch is recorded but never fails the fail-closed contract.
            verdict = check_fail_closed(case, ok=True, error_type=None, error="")
            result["detail"].extend(verdict["detail"])
            result["premise"] = verdict["premise"]
            result["note"] = verdict["note"]
            revived = case.get("revived_parity")
            if verdict["ok"] and revived and not mirror_independent:
                # The mirror is a `bridge.call` pass-through: comparing it against
                # upstream is the same function twice, so a byte-identical result is
                # a tautology, never validated evidence. Keep the case runnable-only.
                result["note"] = (
                    f"{result['note']}; revived_parity={revived} ignored: the mirror is a "
                    "bridge.call pass-through (comparing upstream against itself), so this "
                    "is runnable evidence only, not validated"
                )
            elif verdict["ok"] and revived:
                differences = compare(
                    dict(case, parity=revived),
                    upstream_result["value"],
                    mirror_result["value"],
                )
                if differences:
                    result["note"] = (
                        f"{result['note']}; revived {revived} comparison found "
                        f"{len(differences)} difference(s): {differences[:3]}"
                    )
                else:
                    result["parity"] = revived
                    result["note"] = (
                        f"{result['note']}; both sides executed and matched under "
                        f"parity={revived}, which is validated evidence"
                    )
        else:
            result["detail"].append(
                "raises parity expects both sides to raise or both to run, got "
                f"upstream_ok={upstream_result['ok']} ({upstream_result.get('error_type')}), "
                f"mirror_ok={mirror_result['ok']} ({mirror_result.get('error_type')})"
            )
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

    # Record the produced artefact (BioAgent-side value) so `validated` is
    # recomputable instead of resting on the `detail` prose.
    mirror_value = mirror_result.get("value") if mirror_result.get("ok") else None
    sha, nbytes, kind = output_sha256(mirror_value)
    ok_shape, shape_reason = output_is_valid(mirror_value)
    result["outputSha256"] = sha
    result["outputBytes"] = nbytes
    result["outputKind"] = kind
    result["outputValid"] = bool(ok_shape)
    result["outputValidityReason"] = shape_reason

    # The parity label must never claim independence the mirror does not have: an
    # `exact` case on a pass-through compares upstream against itself.
    if result["parity"] == "exact" and not mirror_independent:
        result["parity"] = "passthrough"
        result["note"] = (
            f"{result['note']}; parity demoted exact -> passthrough: {independence_reason}"
            if result["note"]
            else f"parity demoted exact -> passthrough: {independence_reason}"
        )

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
        detail = list(outcome["detail"])
        if outcome.get("note"):
            detail.append(outcome["note"])
        self.assertEqual(
            outcome["status"],
            "pass",
            f"{case['id']}: " + " | ".join(detail[:10]),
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
