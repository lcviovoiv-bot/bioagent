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


def run_class1_local_step(
    task_id: str,
    step: int,
    step_meta: dict[str, Any] | None,
    output_dir: Path,
    phase: str = "execute",
    data_path: Path | None = None,
) -> dict[str, Any]:
    """Deterministic Class-1 / chain-template step without LLM manager.

    Execute phase performs honest local demo compute for outputs the plan
    DECLARES and local_analyze can produce (numpy DESeq2-methodology demo);
    other steps stay local-stub. Check phase verifies declared producible
    outputs actually exist. Real conda/Squidpy execution still requires deploy
    envs — not production bioinformatics.
    """
    import local_analyze

    output_dir.mkdir(parents=True, exist_ok=True)
    sku = ""
    label = ""
    if step_meta:
        tools = str(step_meta.get("tools") or "")
        sku = tools.split("(")[0].strip() or str(step_meta.get("sku") or "")
        label = str(step_meta.get("description") or "")
    declared = [
        Path(str(f).split(":")[0].strip()).name
        for f in (step_meta or {}).get("output_filename") or []
        if str(f).strip()
    ]
    producible = [b for b in declared if local_analyze.is_producible(b)]
    skipped = [b for b in declared if not local_analyze.is_producible(b)]

    payload: dict[str, Any] = {
        "stats": True,
        "shell": True,
        "mode": "local-stub-no-llm",
        "phase": phase,
        "step": step,
        "sku": sku,
        "description": label,
        "analyze": (
            f"Class-1 local stub execute for step {step}"
            + (f" ({sku})" if sku else "")
            + " — no LLM key required; real compute needs conda/deploy env"
        ),
    }

    if phase == "execute" and producible and data_path and data_path.exists():
        produced = local_analyze.produce(declared, output_dir / task_id, data_path)
        if produced:
            payload["mode"] = "local-demo-compute"
            payload["output_filename"] = [p.name for p in produced]
            payload["analyze"] = (
                f"本地真实计算产出 {len(produced)} 个计划声明文件"
                + f"（{', '.join(p.name for p in produced)}）。"
                + local_analyze.METHOD_NOTE
            )

    if phase == "debug":
        payload["analyze"] = (
            f"DEBUG for step {step}: "
            + ("本地产出文件已生成（见 output_filename）。" if producible else "存根模式，无产出文件。")
        )

    if phase == "check":
        task_out = output_dir / task_id
        missing = [b for b in producible if not (task_out / b).exists()]
        ok = not missing
        payload["stats"] = ok
        analysis = (
            f"声明产出核验：{len(producible) - len(missing)}/{len(producible)} 个本地可产出文件存在。"
            + (f"缺失：{missing}。" if missing else "")
            + (f"本地不执行（生产环境运行）：{skipped}。" if skipped else "")
            + ("未声明产出文件，按存根通过。" if not declared else "")
        )
        payload["analyze"] = analysis
        payload["checkRecord"] = {
            "step": step,
            "status": "pass" if ok else "fail",
            "analysis": analysis,
            "output_filename": declared,
        }

    dbg = _debug_path(output_dir, task_id, step)
    existing: dict[str, Any] = {}
    if dbg.exists():
        try:
            existing = json.loads(dbg.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            existing = {}
    merged = {**existing, **payload}
    dbg.write_text(json.dumps(merged, indent=2, ensure_ascii=False), encoding="utf-8")
    return merged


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


def write_report_if_allowed(
    work_dir: str | None,
    task_id: str,
    rec: dict,
    root: Path | None = None,
    here: Path | None = None,
) -> None:
    """Assemble the four-category delivery package (gated: checks must pass)."""
    from gates import forbid_report

    forbid_report(rec)
    if not work_dir:
        return
    from delivery import assemble_delivery

    assemble_delivery(
        work_dir,
        task_id,
        rec,
        root or Path.cwd(),
        here or Path(__file__).resolve().parent,
    )
