"""The one places that decides which ``language`` values the A1 worker accepts.

Why this module exists: the same set was hard-coded in seven files. A change to
one of them looked complete, passed the unit tests (which used a fake session),
and only failed in production with ``503 a1_request_invalid`` instead of a clean
``422 chat_language_invalid`` -- because a later layer still rejected the value.

``cli`` is not a fourth interpreter. Upstream biomni collapses a ``#!CLI`` body
to a single shell command (agent/a1.py ``normalizeCliCommand``) and runs it
through bash, so accepting ``cli`` here means "route to bash", which
``a1_sandbox_payload._request`` does.

Exception: ``a1_sandbox_payload.py`` runs *inside* the sandbox with ``python -I``
and an entry point that does not put this directory on ``sys.path``. It must
stay self-contained and therefore keeps its own literal; ``test_a1_languages.py``
asserts the two never drift apart.
"""
from __future__ import annotations

LANGUAGES: frozenset[str] = frozenset({"python", "bash", "r", "cli"})

#: Languages whose body is executed by bash rather than an interpreter of their own.
SHELL_ALIASES: frozenset[str] = frozenset({"bash", "cli"})
