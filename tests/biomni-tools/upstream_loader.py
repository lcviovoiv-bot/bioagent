"""Load the pinned upstream Biomni tool source without installing the biomni package.

Downgrade path used by the WP4 A-batch oracle tests
---------------------------------------------------
`import biomni.tool.<module>` would import `biomni/tool/__init__.py`, which imports
`biomni.utils`; several upstream domain modules also import pandas / requests / bs4 /
torch at module scope. The worker sandbox is offline and does not install the biomni
package, so the package import is the first failure.

This loader imports a single upstream `biomni/tool/<module>.py` file directly through
`importlib.util.spec_from_file_location`, i.e. it never executes `biomni/__init__.py`.
That is enough for modules whose top-level imports are satisfiable with the standard
library; for the rest the loader raises `UpstreamImportUnavailable` naming the missing
module, and the oracle test skips that tool with the reason instead of pretending.

Nothing in here executes a tool on import. `load_upstream_module` only compiles and
executes the module body.
"""

from __future__ import annotations

import hashlib
import importlib.util
import sys
from contextlib import contextmanager
from pathlib import Path
from types import ModuleType

REPO = Path(__file__).resolve().parents[2]
UPSTREAM_TOOL_DIR = REPO / "upstream" / "biomni" / "biomni" / "tool"
OFFLINE_TOOLS_PATH = REPO / "services" / "biomni-worker" / "offline_tools.py"


class UpstreamImportUnavailable(RuntimeError):
    """The upstream module body itself needs a package this interpreter lacks."""


def _load_file(module_key: str, path: Path) -> ModuleType:
    spec = importlib.util.spec_from_file_location(module_key, path)
    if spec is None or spec.loader is None:  # pragma: no cover - defensive
        raise UpstreamImportUnavailable(f"cannot build a spec for {path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[module_key] = module
    try:
        spec.loader.exec_module(module)
    except ModuleNotFoundError as exc:
        sys.modules.pop(module_key, None)
        raise UpstreamImportUnavailable(
            f"{path.name} needs {exc.name!r} at import time ({exc})"
        ) from exc
    return module


def load_upstream_module(module_name: str) -> ModuleType:
    """Import `upstream/biomni/biomni/tool/<module_name>.py` by file path.

    Mode: `file-path-import` (the documented downgrade path). No biomni package
    `__init__` runs, no tool executes.
    """
    path = UPSTREAM_TOOL_DIR / f"{module_name}.py"
    if not path.exists():
        raise UpstreamImportUnavailable(f"no upstream module file at {path}")
    return _load_file(f"biomni_upstream_{module_name}", path)


def load_biogenius_mirror() -> ModuleType:
    """Import services/biomni-worker/offline_tools.py (the BioAgent-side mirror)."""
    return _load_file("biogenius_offline_tools", OFFLINE_TOOLS_PATH)


def module_sha256(module_name: str) -> str:
    path = UPSTREAM_TOOL_DIR / f"{module_name}.py"
    return hashlib.sha256(path.read_bytes()).hexdigest()


@contextmanager
def network_disabled():
    """Make any socket open fail, so a test can prove a tool never went online."""

    import socket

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


@contextmanager
def frozen_datetime(fixed: str = "2026-11-09 12:00:00"):
    """Freeze `datetime.datetime.now()` and `today()` for deterministic oracle output.

    Tools that do `from datetime import datetime` inside the function body rebind the
    patched attribute at call time, so replacing it on the datetime module is enough.
    """
    import datetime as datetime_module

    real_datetime = datetime_module.datetime
    frozen = real_datetime.fromisoformat(fixed)

    class _FrozenDatetime(real_datetime):  # type: ignore[misc, valid-type]
        @classmethod
        def now(cls, tz=None):
            return frozen

        @classmethod
        def today(cls):
            return frozen

        @classmethod
        def utcnow(cls):
            return frozen

    datetime_module.datetime = _FrozenDatetime  # type: ignore[assignment]
    try:
        yield
    finally:
        datetime_module.datetime = real_datetime  # type: ignore[assignment]


@contextmanager
def seeded_random(seed: int = 20261109):
    """Seed the stdlib RNG so `random.randint`-driven output is reproducible."""
    import random

    state = random.getstate()
    random.seed(seed)
    try:
        yield
    finally:
        random.setstate(state)
