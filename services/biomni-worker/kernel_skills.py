"""Per-turn staging of the curated skill packages into the kernel work dir.

The chat product ships curated skill packages (an ``SKILL.md``-style workflow,
R/Python scripts and reference notes) to the browser as
``public/skill-files/<skillId>.json``; ``src/components/workbench/biomni/
SkillDetailView.tsx`` is the only other consumer. Until this module existed the
kernel had no Python-side consumer at all, so the model only ever saw the static
one-line DESeq2 description in the prompt and ``source()``-ing a package script
could only fail.

Staging rules:

* The destination is ``<workDir>/skills/<skillId>/<relative path>``, where
  ``<workDir>`` is ``conversation_root(conversationId)`` -- the executor's cwd
  for the turn. The model can therefore read a real file with
  ``source('./skills/<skillId>/scripts/basic_workflow.R')``.
* The destination is deliberately **not** ``biomni_data/data_lake``:
  ``a1_kernel_server.prepare_conversation_workdir`` deletes everything in the
  data lake that is not one of the turn's ``inputFiles``, so staged scripts
  there would be pruned silently at the next turn.
* Staging is idempotent. A file that already has the expected byte length is
  reported under ``skipped`` and not rewritten, so repeated turns do not churn
  the conversation directory.
* Fail-closed, like ``kernel_extensions``: a missing/invalid package, a rejected
  path or a write error is recorded in the returned state (and logged by the
  server), never raised. A bad skill package must not fail a turn.

Path safety: package keys are relative POSIX paths inside the skill directory.
Absolute paths, any ``..`` segment, NUL bytes, ``:`` (Windows drive/ADS) and
anything resolving outside ``<workDir>/skills/<skillId>/`` are refused and
recorded as an error for that file only.
"""
from __future__ import annotations

import json
import os
import re
from pathlib import Path, PurePosixPath
from typing import Any, Mapping

SCHEMA = "bioagent.kernel-skills/v1"
ROOT_ENV = "BIOMNI_KERNEL_SKILL_FILES_ROOT"
SKILLS_ENV = "BIOMNI_KERNEL_SKILLS"

# The airway / bulk RNA-seq flow is the product's reference analysis; enabling
# it by default is what makes `source('./skills/.../basic_workflow.R')` work on
# a stock deploy. Operators widen or narrow the set through SKILLS_ENV.
DEFAULT_SKILLS = ("bulk-rnaseq-counts-to-de-deseq2",)
SKILLS_DIRNAME = "skills"

MAX_SKILL_ID_CHARS = 128
MAX_RELATIVE_PATH_CHARS = 512
_SKILL_ID_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]*\Z")


def skill_files_root(root: str | Path | None = None) -> Path:
    """Where the ``<skillId>.json`` packages live.

    ``BIOMNI_KERNEL_SKILL_FILES_ROOT`` wins; the default is the repo's
    ``public/skill-files`` (``<module>/../../public/skill-files``). The deployed
    app directory is not inside the repo, so a deployment that ships the
    packages elsewhere must set the env var -- an absent root only produces
    ``missing`` entries, it never fails a turn.
    """
    if root is not None:
        return Path(root)
    configured = (os.environ.get(ROOT_ENV) or "").strip()
    if configured:
        return Path(configured)
    # kernel_skills.py -> biomni-worker -> services -> repository root
    return Path(__file__).resolve().parents[2] / "public" / "skill-files"


def enabled_skills(spec: str | None = None) -> list[str]:
    """The skill ids staged on every turn.

    ``spec`` (or ``BIOMNI_KERNEL_SKILLS``) is a comma-separated list; blank
    entries are ignored, order is preserved and duplicates collapse. An unset
    or empty value yields ``DEFAULT_SKILLS``.
    """
    raw = os.environ.get(SKILLS_ENV, "") if spec is None else spec
    ids: list[str] = []
    for item in (raw or "").split(","):
        skill_id = item.strip()
        if skill_id and skill_id not in ids:
            ids.append(skill_id)
    return ids or list(DEFAULT_SKILLS)


def _valid_skill_id(skill_id: Any) -> bool:
    return (
        isinstance(skill_id, str)
        and 0 < len(skill_id) <= MAX_SKILL_ID_CHARS
        and _SKILL_ID_RE.fullmatch(skill_id) is not None
    )


def _relative_parts(relative: Any) -> tuple[str, ...] | None:
    """Split a package key into safe path segments, or ``None`` to refuse it."""
    if not isinstance(relative, str) or not relative or "\x00" in relative:
        return None
    if len(relative) > MAX_RELATIVE_PATH_CHARS:
        return None
    normalized = relative.replace("\\", "/")
    if normalized.startswith("/") or PurePosixPath(normalized).is_absolute():
        return None
    parts = tuple(part for part in normalized.split("/") if part not in ("", "."))
    if not parts:
        return None
    if any(part == ".." or ":" in part for part in parts):
        return None
    return parts


def _file_text(value: Any) -> str | None:
    """Package value is either the text itself or ``{"chars": n, "text": ...}``."""
    if isinstance(value, str):
        return value
    if isinstance(value, Mapping):
        text = value.get("text")
        if isinstance(text, str):
            return text
    return None


def _stage_skill(work: Path, skill_id: Any, files_root: Path) -> dict[str, Any]:
    entry: dict[str, Any] = {"staged": [], "skipped": [], "missing": [], "error": None}
    if not _valid_skill_id(skill_id):
        # Validate before touching the filesystem: the id becomes a directory
        # name and a package file name.
        entry["error"] = "skill_id_invalid"
        return entry
    package = files_root / f"{skill_id}.json"
    if not package.is_file():
        entry["missing"].append(str(package))
        return entry
    try:
        document = json.loads(package.read_text(encoding="utf-8"))
    except OSError:
        entry["error"] = "skill_package_unreadable"
        return entry
    except (ValueError, TypeError):
        entry["error"] = "skill_package_json_invalid"
        return entry
    if not isinstance(document, Mapping) or not isinstance(document.get("files"), Mapping):
        entry["error"] = "skill_package_shape_invalid"
        return entry

    dest_root = work / SKILLS_DIRNAME / skill_id
    try:
        dest_root.mkdir(parents=True, exist_ok=True)
        resolved_root = dest_root.resolve()
    except OSError:
        entry["error"] = "skill_dir_create_failed"
        return entry

    for relative, value in document["files"].items():
        text = _file_text(value)
        parts = _relative_parts(relative)
        if text is None or parts is None:
            entry["error"] = f"skill_file_invalid:{str(relative)[:120]}"
            continue
        target = dest_root.joinpath(*parts)
        try:
            resolved = target.resolve()
        except OSError:
            entry["error"] = f"skill_file_invalid:{relative}"
            continue
        if resolved_root not in resolved.parents:
            entry["error"] = f"skill_file_path_rejected:{relative}"
            continue
        data = text.encode("utf-8")
        try:
            if target.is_file() and target.stat().st_size == len(data):
                entry["skipped"].append(relative)
                continue
        except OSError:
            pass
        try:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            try:
                # Scripts are read by R/Python, never executed from this path,
                # so no executable bit is needed.
                target.chmod(0o644)
            except OSError:
                pass
        except OSError:
            entry["error"] = f"skill_file_write_failed:{relative}"
            continue
        entry["staged"].append(relative)
    return entry


def materialize(
    work_dir: str | Path,
    skills: list[str] | None = None,
    root: str | Path | None = None,
) -> dict[str, Any]:
    """Stage the selected skill packages under ``<work_dir>/skills/<skillId>/``.

    Returns the log/test-friendly state::

        {"schema": SCHEMA, "root": str(root),
         "skills": {"<skillId>": {"staged": [...], "skipped": [...],
                                  "missing": [...], "error": None}}}

    Never raises: every failure is confined to one skill's (or one file's)
    entry so the turn keeps running without that file.
    """
    files_root = skill_files_root(root)
    work = Path(work_dir)
    selected = enabled_skills() if skills is None else list(skills)
    state: dict[str, Any] = {"schema": SCHEMA, "root": str(files_root), "skills": {}}
    for skill_id in selected:
        key = skill_id if isinstance(skill_id, str) else repr(skill_id)
        try:
            state["skills"][key] = _stage_skill(work, skill_id, files_root)
        except Exception as cause:  # fail-closed: staging never aborts a turn
            state["skills"][key] = {
                "staged": [],
                "skipped": [],
                "missing": [],
                "error": f"skill_stage_failed:{type(cause).__name__}",
            }
    return state
