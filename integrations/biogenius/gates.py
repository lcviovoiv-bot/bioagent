"""BioMaster L4 hard gates for Plan → Confirm → Execute → Debug → Check."""

from __future__ import annotations

from typing import Any

WORKFLOW_STAGES = ("plan", "confirm", "execute", "debug", "check")


class GateError(Exception):
    def __init__(self, required: str, current: str, detail: str = ""):
        self.required = required
        self.current = current
        self.detail = detail or f"gate blocked: need {required}, at {current}"
        super().__init__(self.detail)


def _idx(stage: str) -> int:
    if stage == "revise_draft":
        return -1
    if stage == "completed":
        return len(WORKFLOW_STAGES)
    try:
        return WORKFLOW_STAGES.index(stage)
    except ValueError:
        return -1


def assert_at_least(current: str, required: str) -> None:
    if current == "revise_draft":
        raise GateError(required, current, "Check failed; plan in revise_draft — re-confirm required")
    if _idx(current) < _idx(required):
        raise GateError(required, current)


def init_task_state(task_id: str, *, goal: str = "", files: list | None = None) -> dict[str, Any]:
    return {
        "taskId": task_id,
        "stage": "plan",
        "gates": {s: "pending" for s in WORKFLOW_STAGES},
        "confirmed": False,
        "confirmToken": "",
        "goal": goal,
        "files": files or [],
        "currentStep": 0,
        "totalSteps": 0,
        "steps": {},
        "checkFailed": False,
        "reportBlocked": False,
        "log": "",
        "error": "",
        "started": None,
        "events": [],
    }


def mark_plan_complete(rec: dict[str, Any], total_steps: int) -> None:
    rec["gates"]["plan"] = "passed"
    rec["stage"] = "confirm"
    rec["totalSteps"] = total_steps


def mark_confirmed(rec: dict[str, Any], token: str) -> None:
    assert_at_least(rec.get("stage", "plan"), "confirm")
    if not rec.get("gates", {}).get("plan") == "passed":
        raise GateError("plan", rec.get("stage", "plan"), "PLAN gate not passed")
    rec["confirmed"] = True
    rec["confirmToken"] = token
    rec["gates"]["confirm"] = "passed"
    rec["stage"] = "execute"


def assert_confirmed(rec: dict[str, Any]) -> None:
    if not rec.get("confirmed"):
        raise GateError("confirm", rec.get("stage", "plan"), "user confirm required before Execute")
    assert_at_least(rec.get("stage", "plan"), "execute")


def step_key(step: int) -> str:
    return str(step)


def assert_step_phase(rec: dict[str, Any], step: int, phase: str) -> None:
    if rec.get("checkFailed") or rec.get("reportBlocked"):
        raise GateError("check", "revise_draft", "Check failed: next step and REPORT.md forbidden")
    assert_confirmed(rec)
    steps = rec.setdefault("steps", {})
    sk = step_key(step)
    st = steps.get(sk) or {}
    if phase == "execute":
        return
    if phase == "debug":
        if st.get("execute") != "passed":
            raise GateError("execute", "debug", f"step {step} execute not passed")
    if phase == "check":
        if st.get("debug") != "passed":
            raise GateError("debug", "check", f"step {step} debug not passed")


def record_step_phase(rec: dict[str, Any], step: int, phase: str, *, passed: bool, analysis: str = "") -> None:
    steps = rec.setdefault("steps", {})
    sk = step_key(step)
    st = steps.setdefault(sk, {"step": step})
    st[phase] = "passed" if passed else "failed"
    if analysis:
        st["checkAnalysis"] = analysis
    rec["currentStep"] = step
    rec["stage"] = phase
    if phase == "check" and not passed:
        rec["checkFailed"] = True
        rec["reportBlocked"] = True
        rec["stage"] = "revise_draft"
        for g in ("execute", "debug", "check"):
            rec["gates"][g] = "failed"
    elif phase == "check" and passed:
        rec["gates"]["check"] = "passed"
        if step >= rec.get("totalSteps", step):
            rec["stage"] = "completed"
            rec["status"] = "completed"
    elif passed:
        rec["gates"][phase] = "passed"


def forbid_report(rec: dict[str, Any]) -> None:
    if rec.get("reportBlocked") or rec.get("checkFailed"):
        raise GateError("check", "revise_draft", "REPORT.md forbidden until all checks pass")
