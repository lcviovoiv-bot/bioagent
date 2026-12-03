"""Pure event/persistence contract for the upstream A1 kernel SSE turn.

The browser's existing strict-A1 client already understands this shape
(src/lib/agent/stream-client.ts):
  event: a1    data = {type:"thinking"|"execute"|"observation"|"solution"|"parse_error", round, ...}
  event: reply data = {reply}
  event: done  data = {conversationId, mode, turnId, rounds, reply}
  event: error data = {code, message, retryable}

This module only maps and validates; it never imports the upstream kernel, the
worker, or any production module.
"""
from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from datetime import datetime, timezone
from typing import Any, Mapping, Sequence

MAX_QUERY_CHARS = 100_000
MAX_HISTORY_ITEMS = 200
MAX_HISTORY_CONTENT_CHARS = 100_000
MAX_HISTORY_TOTAL_CHARS = 1_000_000
# A5-b: the turn names the input files staged for it. The kernel prunes the
# conversation data lake to exactly this set before the turn and registers the
# files with upstream add_data. Bounded so one request cannot list/keep an
# unbounded data lake.
MAX_INPUT_FILES = 16
_INPUT_NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")
_TURN_ID = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,119}\Z")
# Settings → Projects is captured when the task is created; this turn carries
# that snapshot as one pre-rendered block (the web app owns the wording) and the
# project's auto-attached skill slugs. The block is bounded here as a whole
# because the three blocks have independent caps upstream
# (context 8000 + 20 instructions × 2000) that would otherwise sum past any
# sensible prompt budget. Over the cap is truncated, not rejected: a long
# project context must never block a turn.
MAX_PROJECT_CONTEXT_CHARS = 16_000
MAX_PROJECT_SKILLS = 30
_PROJECT_SKILL = re.compile(r"[a-z0-9][a-z0-9-]{0,63}\Z")
_STATUSES = {"running", "completed", "cancelled", "timeout", "failed"}


class KernelRequestError(ValueError):
    """Stable validation refusal; the message is only the code."""

    def __init__(self, code: str):
        super().__init__(code)
        self.code = code


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _text(value: Any) -> str:
    return value if isinstance(value, str) else ""


def map_kernel_event(event: Mapping[str, Any]) -> dict[str, Any] | None:
    """Map one adapter event to the existing A1StreamEvent shape.

    Returns None for anything the browser contract does not know, so an
    adapter-side diagnostic can never break the SSE stream.
    """
    if not isinstance(event, Mapping):
        return None
    event_type = event.get("type")
    round_value = event.get("round")
    if isinstance(round_value, bool) or not isinstance(round_value, int) or round_value < 0:
        return None
    if event_type == "think":
        return {"type": "thinking", "round": round_value, "text": _text(event.get("text"))}
    if event_type == "execute":
        return {"type": "execute", "round": round_value, "code": _text(event.get("code"))}
    if event_type == "observation":
        return {"type": "observation", "round": round_value, "text": _text(event.get("text"))}
    if event_type == "solution":
        return {"type": "solution", "round": round_value, "text": _text(event.get("text"))}
    if event_type == "parse_error":
        return {"type": "parse_error", "round": round_value, "text": _text(event.get("text"))}
    return None


def sse_frame(event: str, payload: Mapping[str, Any]) -> bytes:
    """One SSE frame in the exact event/data form the existing client parses."""
    data = json.dumps(dict(payload), ensure_ascii=False, separators=(",", ":"))
    return f"event: {event}\ndata: {data}\n\n".encode("utf-8")


def _valid_identifier(value: Any, code: str, default: str | None = None) -> str:
    if value is None and default is not None:
        return default
    if not isinstance(value, str) or not _TURN_ID.fullmatch(value):
        raise KernelRequestError(code)
    return value


def validate_history(value: Any) -> list[dict[str, str]]:
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_HISTORY_ITEMS:
        raise KernelRequestError("kernel_history_invalid")
    history: list[dict[str, str]] = []
    total = 0
    for item in value:
        if not isinstance(item, Mapping):
            raise KernelRequestError("kernel_history_invalid")
        role = item.get("role")
        content = item.get("content")
        if role not in ("user", "assistant") or not isinstance(content, str):
            raise KernelRequestError("kernel_history_invalid")
        if len(content) > MAX_HISTORY_CONTENT_CHARS:
            raise KernelRequestError("kernel_history_invalid")
        total += len(content)
        if total > MAX_HISTORY_TOTAL_CHARS:
            raise KernelRequestError("kernel_history_invalid")
        history.append({"role": role, "content": content})
    return history


def validate_input_files(value: Any) -> list[str]:
    """The current turn's staged file names (A5-b per-conversation data lake).

    An absent value means "no inputs for this turn"; the kernel then keeps an
    empty data lake for the conversation. Names are data-lake basenames only:
    no paths, no traversal, bounded count.
    """
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_INPUT_FILES:
        raise KernelRequestError("kernel_input_files_invalid")
    names: list[str] = []
    for item in value:
        if not isinstance(item, str) or not _INPUT_NAME.fullmatch(item):
            raise KernelRequestError("kernel_input_files_invalid")
        if item in names:
            raise KernelRequestError("kernel_input_files_invalid")
        names.append(item)
    return names


def validate_project_context(value: Any) -> str:
    """The project-settings block for this turn (already rendered by the app).

    Absent/blank means the project has no settings. A value over the cap is
    truncated with a marker rather than refused: losing the tail of a long
    project context is strictly better than failing the user's analysis, and the
    truncation is visible in the prompt so the model can say so.
    """
    if value is None:
        return ""
    if not isinstance(value, str):
        raise KernelRequestError("kernel_project_context_invalid")
    text = value.strip("\n")
    if len(text) <= MAX_PROJECT_CONTEXT_CHARS:
        return text
    marker = "\n[truncated: project settings exceeded %d characters]" % MAX_PROJECT_CONTEXT_CHARS
    return text[: MAX_PROJECT_CONTEXT_CHARS - len(marker)] + marker


def validate_project_skills(value: Any) -> list[str]:
    """Auto-attached skill slugs for this turn; these are staged into ./skills/."""
    if value is None:
        return []
    if not isinstance(value, list) or len(value) > MAX_PROJECT_SKILLS:
        raise KernelRequestError("kernel_project_skills_invalid")
    slugs: list[str] = []
    for item in value:
        if not isinstance(item, str) or not _PROJECT_SKILL.fullmatch(item):
            raise KernelRequestError("kernel_project_skills_invalid")
        if item not in slugs:
            slugs.append(item)
    return slugs


def validate_turn_request(payload: Any, *, default_timeout_seconds: int = 600) -> dict[str, Any]:
    """Validate the POST body and return a normalized turn request.

    ``default_timeout_seconds`` comes from the server env (see
    BIOMNI_A1_KERNEL_TIMEOUT_SECONDS); a client-supplied ``timeoutSeconds``
    still wins and is range-checked.
    """
    if not isinstance(payload, Mapping):
        raise KernelRequestError("kernel_body_invalid")
    query = payload.get("query")
    if not isinstance(query, str) or not query.strip() or len(query) > MAX_QUERY_CHARS:
        raise KernelRequestError("kernel_query_invalid")
    conversation_id = _valid_identifier(payload.get("conversationId"), "kernel_conversation_id_invalid", default="kernel")
    turn_id = _valid_identifier(payload.get("turnId"), "kernel_turn_id_invalid", default="")
    timeout_seconds = payload.get("timeoutSeconds", default_timeout_seconds)
    if isinstance(timeout_seconds, bool) or not isinstance(timeout_seconds, int) or not 1 <= timeout_seconds <= 3600:
        raise KernelRequestError("kernel_timeout_invalid")
    return {
        "query": query,
        "conversationId": conversation_id,
        "turnId": turn_id,
        "history": validate_history(payload.get("history")),
        "timeoutSeconds": timeout_seconds,
        "inputFiles": validate_input_files(payload.get("inputFiles")),
        "projectContext": validate_project_context(payload.get("projectContext")),
        "projectSkills": validate_project_skills(payload.get("projectSkills")),
    }


@dataclass
class TurnRecord:
    """The local persistence shape (in-memory only in this prototype)."""

    turn_id: str
    conversation_id: str
    query: str
    history: list[dict[str, str]]
    status: str = "running"
    events: list[dict[str, Any]] = field(default_factory=list)
    reply: str = ""
    error: dict[str, Any] | None = None
    rounds: int = 0
    created_at: str = field(default_factory=utc_now)
    updated_at: str = field(default_factory=utc_now)

    def touch(self) -> None:
        self.updated_at = utc_now()

    def set_status(self, status: str, *, reply: str = "", error: dict[str, Any] | None = None, rounds: int = 0) -> None:
        if status not in _STATUSES:
            raise ValueError("kernel_status_invalid")
        self.status = status
        self.reply = reply
        self.error = error
        self.rounds = rounds
        self.touch()

    def to_dict(self) -> dict[str, Any]:
        return {
            "turnId": self.turn_id,
            "conversationId": self.conversation_id,
            "status": self.status,
            "query": self.query,
            "history": list(self.history),
            "events": list(self.events),
            "reply": self.reply,
            "error": dict(self.error) if self.error is not None else None,
            "rounds": self.rounds,
            "createdAt": self.created_at,
            "updatedAt": self.updated_at,
            "mode": "biomni-a1-kernel",
        }
