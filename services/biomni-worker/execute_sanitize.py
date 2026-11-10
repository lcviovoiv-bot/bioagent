"""Strip leaked DeepSeek DSML tool-call markup before code reaches a runtime.

Upstream Biomni A1 extracts <execute>...</execute> (biomni/utils.py and a1.py).
When DeepSeek also emits DSML invoke/parameter wrappers inside that block,
bash reports a syntax error near leftover tags such as
</｜DSML｜parameter> or the garbled </｜｜DSML｜｜ parameter> form.
"""
from __future__ import annotations

import re

_DSML_TAG = re.compile(r"[<＜]\s*/?\s*[|｜]{1,4}\s*DSML\s*[|｜]{1,4}\s*[^>＞]*[>＞]", re.IGNORECASE)
_DSML_PARAM = re.compile(
    r"[<＜]\s*[|｜]{1,4}\s*DSML\s*[|｜]{1,4}\s*parameter\b[^>]*>(.*?)"
    r"[<＜]\s*/\s*[|｜]{1,4}\s*DSML\s*[|｜]{1,4}\s*parameter\s*[>＞]",
    re.IGNORECASE | re.DOTALL,
)


def sanitize_execute_code(code: str) -> str:
    """Return executable source with DSML wrappers removed.

    If the payload is a DSML wrapper, use the longest parameter body
    (typically the command or script). Otherwise strip leftover tags.
    """
    if not isinstance(code, str) or "DSML" not in code.upper():
        return code
    params = [match.group(1).strip() for match in _DSML_PARAM.finditer(code)]
    stripped = _DSML_TAG.sub("", code)
    stripped = re.sub("\n{3,}", "\n\n", stripped).strip()
    if params:
        candidate = max(params, key=len)
        if not stripped or len(candidate) >= max(20, len(stripped) // 2):
            return candidate
    return stripped


def format_timeout_observation(timeout_seconds: int, session_id: str = "") -> str:
    """User-facing timeout text matching hosted Biomni, plus kernel reuse hint."""
    try:
        seconds = int(timeout_seconds)
    except (TypeError, ValueError):
        seconds = 0
    if seconds <= 0:
        seconds = 1
    if seconds >= 90:
        minutes = max(1, round(seconds / 60))
        head = f"[Execution timed out after {minutes} minutes. Partial output above may still be usable.]"
    else:
        head = f"[Execution timed out after {seconds} seconds. Partial output above may still be usable.]"
    kernel = session_id.strip() if isinstance(session_id, str) else ""
    if not kernel:
        kernel = "session"
    tail = (
        f"Kernel {kernel} is idle; its variables and imports are preserved. "
        "Continue in this kernel."
    )
    return head + "\n" + tail
