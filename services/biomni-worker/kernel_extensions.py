"""Operator-only extension policy for the upstream A1 kernel.

Upstream ``A1`` can be extended at runtime through four in-process methods
(``upstream/biomni/biomni/agent/a1.py``):

===========================  ==================================================
``add_tool(api)``            (line 233) imports a Python callable's source,
                             asks the LLM for an API schema
                             (``function_to_api_schema``), registers it in
                             ``module2api``/``tool_registry`` and exposes it to
                             the upstream REPL
``add_data(data)``           (line 684) ``{path: description}`` added to the
                             data lake prompt
``add_software(software)``   (line 785) ``{name: description}`` added to the
                             software/library prompt
``list_*`` / ``remove_*``    (lines 611/622, 745/756, 844/855) inspect and
                             undo the three registries above
===========================  ==================================================

The BioAgent chat product must never expose these methods to a user: they are
code/registry extensions inside the kernel process, not sandboxed
``<execute>`` code. This module is the *only* input path the adapter allows,
and it is deliberately pure (no ``biomni`` import, no file execution):

* the sole source is the operator's process environment
  (``BIOGENIUS_A1_KERNEL_EXTENSIONS`` pointing at a root-only JSON document,
  plus ``BIOGENIUS_A1_KERNEL_EXTENSION_TOOL_ALLOWLIST`` for tools);
* nothing from a user prompt, an HTTP request body, the database or the TS
  client is read here — ``a1_kernel_contract.validate_turn_request`` has no
  field that reaches this module;
* tools are callables imported by dotted ``module:function`` reference, so
  every reference must appear verbatim in the allowlist (exact match, not a
  prefix) — the allowlist is the second gate, the operator config is the
  first;
* any error rejects the *whole* document: the kernel keeps serving turns with
  no extensions rather than loading a partial/unsafe set. An unset env var is
  the normal "no extensions" state and returns ``enabled=False`` with no
  errors.

Document shape (JSON; the kernel has no upstream config format to imitate
because upstream only offers Python calls)::

    {
      "data": {"data_lake/airway_metadata.csv": "sample metadata for GSE..."},
      "software": {"scanpy": "single-cell analysis toolkit"},
      "tools": ["biogenius_kernel_tools:summarize_counts"]
    }

Every section is optional, but a present section must be non-empty and a
document with no sections is rejected. ``data``/``software`` values become
plain text in the upstream system prompt; control characters are rejected so a
value cannot split the prompt structure. ``tools`` values are imported and
passed to upstream ``A1.add_tool`` unchanged; only operator-allowlisted dotted
references are accepted.

Trust boundary: this document and the allowlist have the same trust level as
the systemd unit that starts the kernel (root-only files). A user-reachable
path into this module is a privilege-escalation bug; the tests in
``test_kernel_extensions.py`` assert that no user-data parameter exists.
"""
from __future__ import annotations

import json
import os
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Mapping

CONFIG_ENV = "BIOGENIUS_A1_KERNEL_EXTENSIONS"
TOOL_ALLOWLIST_ENV = "BIOGENIUS_A1_KERNEL_EXTENSION_TOOL_ALLOWLIST"

# Defensive bounds; upstream has none. Keep the per-turn prompt growth and the
# per-turn tool-schema LLM calls finite.
MAX_CONFIG_BYTES = 256 * 1024
MAX_DATA_ITEMS = 32
MAX_SOFTWARE_ITEMS = 32
MAX_TOOLS = 8
MAX_PATH_CHARS = 512
MAX_DESCRIPTION_CHARS = 2000

SECTIONS = ("data", "software", "tools")

# Upstream add_data keys the prompt by the *basename* of the configured path
# (a1.py: ``os.path.basename(file_path) if "/" in file_path else file_path``).
# The kernel uses the same "/" rule so the plan records the name upstream will
# actually register (this also catches two paths that collapse to one name).
_DATA_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}\Z")
_SOFTWARE_NAME_RE = re.compile(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,63}\Z")
_TOOL_REF_RE = re.compile(
    r"(?:[A-Za-z_][A-Za-z0-9_]*\.)*[A-Za-z_][A-Za-z0-9_]*:[A-Za-z_][A-Za-z0-9_]*\Z"
)
# C0 controls (including newlines) and DEL: rejected in every prompt-visible
# string so one config value cannot inject prompt structure.
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")


class ExtensionToolUnavailable(RuntimeError):
    """An allowlisted tool reference could not be imported as a callable."""


def upstream_data_name(file_path: str) -> str:
    """The registry name upstream ``add_data`` derives for a configured path."""
    return file_path.rsplit("/", 1)[-1] if "/" in file_path else file_path


def _is_prompt_text(value: Any, limit: int) -> bool:
    return (
        isinstance(value, str)
        and 0 < len(value) <= limit
        and "\x00" not in value
        and _CONTROL_RE.search(value) is None
    )


@dataclass(frozen=True)
class ExtensionPlan:
    """The pure decision result: apply these extensions now, or reject them."""

    enabled: bool
    config_path: str | None
    errors: tuple[str, ...] = ()
    # Validated in config order. The descriptions only ever go to the upstream
    # prompt; ``to_dict`` intentionally exposes names/refs only (log-safe).
    data: tuple[tuple[str, str], ...] = ()
    software: tuple[tuple[str, str], ...] = ()
    tools: tuple[str, ...] = ()

    def data_mapping(self) -> dict[str, str]:
        return {path: description for path, description in self.data}

    def software_mapping(self) -> dict[str, str]:
        return {name: description for name, description in self.software}

    def data_names(self) -> tuple[str, ...]:
        return tuple(upstream_data_name(path) for path, _description in self.data)

    def to_dict(self) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "configPath": self.config_path,
            "errors": list(self.errors),
            "data": list(self.data_names()),
            "software": [name for name, _description in self.software],
            "tools": list(self.tools),
        }


def _reject(config_path: str | None, errors: list[str]) -> ExtensionPlan:
    return ExtensionPlan(enabled=False, config_path=config_path, errors=tuple(errors))


def _parse_tool_allowlist(raw: str) -> tuple[frozenset[str] | None, str | None]:
    """Return (allowlist, error_code). Missing/invalid always yields an error."""
    if not raw.strip():
        return None, "kernel_extension_tool_allowlist_missing"
    try:
        value = json.loads(raw)
    except (ValueError, TypeError):
        return None, "kernel_extension_tool_allowlist_invalid"
    if not isinstance(value, list):
        return None, "kernel_extension_tool_allowlist_invalid"
    if not value:
        return None, "kernel_extension_tool_allowlist_empty"
    allowed: set[str] = set()
    for item in value:
        if not isinstance(item, str) or not item.strip() or not _TOOL_REF_RE.fullmatch(item):
            return None, "kernel_extension_tool_allowlist_invalid"
        allowed.add(item)
    return frozenset(allowed), None


def _validate_data(value: Any) -> tuple[list[tuple[str, str]], list[str]]:
    entries: list[tuple[str, str]] = []
    errors: list[str] = []
    if not isinstance(value, Mapping):
        return [], ["kernel_extensions_data_not_mapping"]
    if not value:
        return [], ["kernel_extensions_data_empty"]
    if len(value) > MAX_DATA_ITEMS:
        return [], ["kernel_extensions_data_too_many"]
    seen_names: set[str] = set()
    for index, (file_path, description) in enumerate(value.items()):
        if not _is_prompt_text(file_path, MAX_PATH_CHARS):
            errors.append(f"kernel_extensions_data_path_invalid:{index}")
            continue
        if str(file_path).endswith("/"):
            errors.append(f"kernel_extensions_data_path_invalid:{index}")
            continue
        name = upstream_data_name(str(file_path))
        if not _DATA_NAME_RE.fullmatch(name):
            errors.append(f"kernel_extensions_data_name_invalid:{index}")
            continue
        if name in seen_names:
            # Upstream keys data_lake_dict by basename: two paths would silently
            # collapse into one entry. Fail closed instead.
            errors.append(f"kernel_extensions_data_name_conflict:{name}")
            continue
        if not _is_prompt_text(description, MAX_DESCRIPTION_CHARS):
            errors.append(f"kernel_extensions_data_description_invalid:{index}")
            continue
        seen_names.add(name)
        entries.append((str(file_path), str(description)))
    return entries, errors


def _validate_software(value: Any) -> tuple[list[tuple[str, str]], list[str]]:
    entries: list[tuple[str, str]] = []
    errors: list[str] = []
    if not isinstance(value, Mapping):
        return [], ["kernel_extensions_software_not_mapping"]
    if not value:
        return [], ["kernel_extensions_software_empty"]
    if len(value) > MAX_SOFTWARE_ITEMS:
        return [], ["kernel_extensions_software_too_many"]
    for index, (name, description) in enumerate(value.items()):
        if not isinstance(name, str) or not _SOFTWARE_NAME_RE.fullmatch(name):
            errors.append(f"kernel_extensions_software_name_invalid:{index}")
            continue
        if not _is_prompt_text(description, MAX_DESCRIPTION_CHARS):
            errors.append(f"kernel_extensions_software_description_invalid:{index}")
            continue
        entries.append((name, str(description)))
    return entries, errors


def _validate_tools(
    value: Any, allowlist_raw: str
) -> tuple[list[str], list[str]]:
    tools: list[str] = []
    errors: list[str] = []
    if not isinstance(value, list):
        return [], ["kernel_extensions_tools_not_list"]
    if not value:
        return [], ["kernel_extensions_tools_empty"]
    if len(value) > MAX_TOOLS:
        return [], ["kernel_extensions_tools_too_many"]
    allowlist, allowlist_error = _parse_tool_allowlist(allowlist_raw)
    if allowlist_error is not None:
        return [], [allowlist_error]
    seen: set[str] = set()
    for index, reference in enumerate(value):
        if not isinstance(reference, str) or not _TOOL_REF_RE.fullmatch(reference):
            errors.append(f"kernel_extensions_tool_ref_invalid:{index}")
            continue
        if reference in seen:
            errors.append(f"kernel_extensions_tool_ref_duplicate:{index}")
            continue
        if reference not in allowlist:
            errors.append(f"kernel_extension_tool_not_allowed:{index}")
            continue
        seen.add(reference)
        tools.append(reference)
    return tools, errors


def load_plan(env: Mapping[str, str] | None = None) -> ExtensionPlan:
    """Validate the operator extension document without side effects.

    Unset ``BIOGENIUS_A1_KERNEL_EXTENSIONS`` is the normal "no extensions"
    state: ``enabled=False``, no errors, and the caller must not call any
    upstream ``add_*``/``remove_*`` method. Any other failure returns
    ``enabled=False`` plus stable error codes; the kernel keeps serving turns
    without extensions (fail-closed for the extension, not fatal for the turn).
    """
    source = env if env is not None else os.environ
    raw_path = (source.get(CONFIG_ENV) or "").strip()
    if not raw_path:
        return ExtensionPlan(enabled=False, config_path=None)
    config_path = raw_path
    path = Path(raw_path)
    if not path.is_file():
        return _reject(config_path, ["kernel_extensions_config_not_found"])
    try:
        if path.stat().st_size > MAX_CONFIG_BYTES:
            return _reject(config_path, ["kernel_extensions_config_too_large"])
        text = path.read_text(encoding="utf-8")
    except OSError:
        return _reject(config_path, ["kernel_extensions_config_unreadable"])
    try:
        document = json.loads(text)
    except (ValueError, TypeError):
        return _reject(config_path, ["kernel_extensions_json_invalid"])
    if not isinstance(document, Mapping):
        return _reject(config_path, ["kernel_extensions_root_invalid"])
    unknown = sorted(key for key in document if key not in SECTIONS)
    if unknown:
        # Do not echo a config-controlled key into logs/routes.
        return _reject(config_path, ["kernel_extensions_unknown_key"])
    present = [section for section in SECTIONS if section in document]
    if not present:
        return _reject(config_path, ["kernel_extensions_empty"])

    errors: list[str] = []
    data: list[tuple[str, str]] = []
    software: list[tuple[str, str]] = []
    tools: list[str] = []
    if "data" in document:
        data, data_errors = _validate_data(document["data"])
        errors.extend(data_errors)
    if "software" in document:
        software, software_errors = _validate_software(document["software"])
        errors.extend(software_errors)
    if "tools" in document:
        tools, tool_errors = _validate_tools(document["tools"], source.get(TOOL_ALLOWLIST_ENV) or "")
        errors.extend(tool_errors)
    if errors:
        return _reject(config_path, errors)
    return ExtensionPlan(
        enabled=True,
        config_path=config_path,
        errors=(),
        data=tuple(data),
        software=tuple(software),
        tools=tuple(tools),
    )
