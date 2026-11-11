"""P0 hardening primitives for the BioGenius gateway.

Stdlib-only module so unit tests (tests/gateway-auth.test.py) never import
FastAPI or the vendor LLM stack. gateway.py wires these into middleware and
route handlers:

- service-to-service token for every endpoint except GET /health
  (constant-time comparison, header X-BioGenius-Gateway-Token);
- server-generated task ids only (client-chosen ids and path traversal via
  taskId rejected — ids become output filenames);
- client-supplied workDir resolved against a server-provided allowlist
  (BIOGENIUS_WORK_DIR_ROOTS) so the gateway never writes outside it.
"""

from __future__ import annotations

import hmac
import os
import re
import secrets
import time
from pathlib import Path

GATEWAY_TOKEN_ENV = "BIOGENIUS_GATEWAY_TOKEN"
GATEWAY_TOKEN_HEADER = "X-BioGenius-Gateway-Token"
WORK_DIR_ROOTS_ENV = "BIOGENIUS_WORK_DIR_ROOTS"

# Endpoints reachable without the service token.
PUBLIC_PATHS = frozenset({"/health"})

# Server-generated task ids: alphanumeric first char, then [A-Za-z0-9_-].
# Rejects ".", "..", "/", "\\", ":", whitespace, leading "-", etc. — task ids
# are interpolated into output paths, so this doubles as traversal protection.
_TASK_ID_RE = re.compile(r"\A[A-Za-z0-9][A-Za-z0-9_-]{0,63}\Z")

TASK_ID_MAX_LEN = 64


class GatewayError(Exception):
    """Reject a gateway request with an explicit HTTP status and detail."""

    def __init__(self, status_code: int, detail: str):
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


def gateway_token() -> str:
    """Configured service-to-service token ('' when unset — callers fail closed)."""
    return (os.environ.get(GATEWAY_TOKEN_ENV) or "").strip()


def tokens_match(provided: object, expected: object) -> bool:
    """Constant-time token comparison; empty/None values never match."""
    if not isinstance(provided, str) or not isinstance(expected, str):
        return False
    if not provided or not expected:
        return False
    try:
        return hmac.compare_digest(provided.encode("utf-8"), expected.encode("utf-8"))
    except (UnicodeEncodeError, TypeError):  # pragma: no cover — defensive
        return False


def authorize_request(path: str, header_token: object, server_token: str) -> None:
    """Enforce the service token on every path except PUBLIC_PATHS.

    Raises:
        GatewayError(503): gateway has no token configured (fail closed —
            protected endpoints are never served unauthenticated).
        GatewayError(401): missing or invalid token.
    """
    normalized = path.rstrip("/") or "/"
    if normalized in PUBLIC_PATHS:
        return
    if not server_token:
        raise GatewayError(
            503,
            f"{GATEWAY_TOKEN_ENV} is not configured; refusing to serve protected endpoints",
        )
    if not tokens_match(header_token, server_token):
        raise GatewayError(401, f"missing or invalid {GATEWAY_TOKEN_HEADER}")


def is_safe_task_id(task_id: object) -> bool:
    """True only for server-generated safe identifiers (traversal-proof)."""
    return isinstance(task_id, str) and bool(_TASK_ID_RE.match(task_id))


def require_task_id(task_id: object) -> str:
    """Validate a task id before it is used in any file path."""
    if is_safe_task_id(task_id):
        return str(task_id)
    raise GatewayError(
        400,
        "invalid taskId: expected a server-generated identifier matching "
        f"[A-Za-z0-9][A-Za-z0-9_-]{{0,{TASK_ID_MAX_LEN - 1}}}",
    )


def new_task_id() -> str:
    """Generate a task id server-side ('zs' + unix seconds + random suffix)."""
    return f"zs{int(time.time())}{secrets.token_hex(4)}"


def work_dir_roots() -> list[Path]:
    """Server-provided allowlist of work-dir roots (os path-list separator split)."""
    raw = (os.environ.get(WORK_DIR_ROOTS_ENV) or "").strip()
    roots: list[Path] = []
    for part in raw.split(os.pathsep):
        part = part.strip()
        if not part:
            continue
        try:
            roots.append(Path(part).expanduser().resolve())
        except (OSError, RuntimeError, ValueError):
            continue
    return roots


def resolve_work_dir(work_dir: object) -> Path | None:
    """Resolve a client-supplied work dir against the allowlisted roots.

    Returns the real (symlink-resolved) path, or None when no work dir was
    supplied. Raises GatewayError(400) unless the resolved path is inside a
    root configured via BIOGENIUS_WORK_DIR_ROOTS — arbitrary client-chosen
    write targets (path traversal, /etc, C:\\Windows) are never accepted.
    """
    if not isinstance(work_dir, str) or not work_dir.strip():
        return None
    if "\x00" in work_dir:
        raise GatewayError(400, "invalid workDir")
    try:
        resolved = Path(work_dir).expanduser().resolve()
    except (OSError, RuntimeError, ValueError):
        raise GatewayError(400, "invalid workDir") from None
    for root in work_dir_roots():
        if resolved == root or resolved.is_relative_to(root):
            return resolved
    raise GatewayError(
        400,
        "workDir rejected: path is not inside any allowlisted "
        f"{WORK_DIR_ROOTS_ENV} root",
    )
