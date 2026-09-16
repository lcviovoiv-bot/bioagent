"""Stepwise Execute / Debug / Check for BioGenius orchestration (BioMaster L3)."""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Any

log = logging.getLogger("biogenius-step-runner")


def _debug_path(output_dir: Path, task_id: str, step: int) -> Path:
    return output_dir / f"{task_id}_DEBUG_Output_{step}.json"


def plan_step_count(plan_path: Path) -> int:
    if not plan_path.exists():
        return 0
    data = json.loads(plan_path.read_text(encoding="utf-8"))
    plan = data.get("plan") if isinstance(data, dict) else None
    return len(plan or [])


def run_execute_step(manager: Any, step: int, datalist: list[str], output_dir: Path) -> dict[str, Any]:
    manager._orchestration_step = step
    manager._orchestration_stop_after = "execute"
    manager.excutor = True
    manager.execute_TASK(datalist)
    dbg = _debug_path(output_dir, manager.id, step)
    if dbg.exists():
        return json.loads(dbg.read_text(encoding="utf-8"))
    return {"stats": False, "analyze": "no DEBUG output after execute-step"}


def run_debug_step(manager: Any, step: int, datalist: list[str], output_dir: Path) -> dict[str, Any]:
    manager._orchestration_step = step
    manager._orchestration_stop_after = "debug"
    manager.excutor = True
    manager.execute_TASK(datalist)
    dbg = _debug_path(output_dir, manager.id, step)
    if dbg.exists():
        return json.loads(dbg.read_text(encoding="utf-8"))
    return {"stats": False, "analyze": "no DEBUG output after debug step"}


def run_check_step(manager: Any, step: int, output_dir: Path) -> dict[str, Any]:
    dbg = _debug_path(output_dir, manager.id, step)
    if not dbg.exists():
        return {"stats": False, "analysis": "DEBUG output missing", "checkRecord": {"step": step, "status": "fail"}}
    check_path = output_dir / f"{manager.id}_DEBUG_Output_{step}.json"
    results = manager.check_agent.check_output_files(str(check_path))
    record = {
        "step": step,
        "status": "pass" if results.get("stats", False) else "fail",
        "analysis": results.get("analysis", ""),
        "output_filename": results.get("output_filename", []),
    }
    data = json.loads(dbg.read_text(encoding="utf-8"))
    data["checkRecord"] = record
    data["stats"] = results.get("stats", False)
    dbg.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    return {"stats": results.get("stats", False), "analysis": results.get("analysis", ""), "checkRecord": record}


def write_report_if_allowed(work_dir: str | None, task_id: str, rec: dict) -> None:
    from gates import forbid_report

    forbid_report(rec)
    if not work_dir:
        return
    dest = Path(work_dir) / "out" / "REPORT.md"
    dest.parent.mkdir(parents=True, exist_ok=True)
    lines = [f"# BioGenius delivery report — {task_id}", "", "All checks passed.", ""]
    for sk, st in sorted(rec.get("steps", {}).items(), key=lambda x: int(x[0])):
        lines.append(f"- Step {sk}: execute={st.get('execute')} debug={st.get('debug')} check={st.get('check')}")
    dest.write_text("\n".join(lines) + "\n", encoding="utf-8")
