"""HTTP gateway wrapping BioGenius Plan / Execute / Debug / Check agents."""

from __future__ import annotations

import json
import logging
import os
import shutil
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

ROOT = Path(__file__).resolve().parents[2] / "vendor" / "biogenius"
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)

from agents.BioGenius import BioGenius  # noqa: E402
from hash_embeddings import HashingEmbeddings  # noqa: E402
from gateway_auth import (  # noqa: E402
    GATEWAY_TOKEN_HEADER,
    GatewayError,
    authorize_request,
    gateway_token,
    new_task_id,
    require_task_id,
    resolve_work_dir,
)
from gates import (  # noqa: E402
    GateError,
    assert_confirmed,
    assert_step_phase,
    forbid_report,
    init_task_state,
    mark_confirmed,
    mark_plan_complete,
    record_step_phase,
)
from step_runner import (  # noqa: E402
    plan_step_count,
    run_check_step,
    run_class1_local_step,
    run_debug_step,
    run_execute_step,
    write_report_if_allowed,
)

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("biogenius-gateway")

app = FastAPI(title="智生云算 · BioGenius Gateway", version="0.2.0")


@app.middleware("http")
async def require_service_token(request: Request, call_next):
    """P0: every endpoint except GET /health requires the service token.

    Client-supplied BIOGENIUS_GATEWAY_TOKEN is compared in constant time; a
    gateway without a token configured serves nothing but /health (503 fail
    closed). Covers /docs, /redoc and /openapi.json too.
    """
    try:
        authorize_request(
            request.url.path,
            request.headers.get(GATEWAY_TOKEN_HEADER, ""),
            gateway_token(),
        )
    except GatewayError as e:
        log.warning("auth rejected %s %s: %s", request.method, request.url.path, e.detail)
        return JSONResponse({"detail": e.detail}, status_code=e.status_code)
    return await call_next(request)


@app.exception_handler(GatewayError)
async def gateway_error_handler(_request: Request, exc: GatewayError) -> JSONResponse:
    """Map handler-level hardening rejections (bad taskId / workDir) to 4xx."""
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


JOBS: dict[str, dict[str, Any]] = {}
LOCK = threading.Lock()
STATE_SUFFIX = "_STATE.json"


def api_key() -> str:
    return (os.environ.get("LLM_API_KEY") or os.environ.get("DEEPSEEK_API_KEY") or "").strip()


def base_url() -> str:
    raw = (os.environ.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com").rstrip("/")
    return raw if raw.endswith("/v1") else f"{raw}/v1"


def model_name() -> str:
    return os.environ.get("DEEPSEEK_MODEL") or os.environ.get("BIOGENIUS_MODEL") or "deepseek-chat"


# Class 2/3/4/5 SKUs — LLM is decision/codegen/orchestrator (see openclaw-39-execution-classes).
LLM_REQUIRED_SKUS = frozenset(
    {
        "biogenius-v1",
        "spatial-agent-v1",
        "st-agent-v1",
        "tme-immune-v1",
        "tooluniverse-bus-v1",
        "sc-cellagent-v1",
        "sc-foundation-v1",
    }
)


def _sku_from_plan_step(step_obj: dict[str, Any] | None) -> str:
    if not step_obj:
        return ""
    tools = str(step_obj.get("tools") or "")
    # tools may be "scrna-seq-v1" or "scrna-seq-v1 (single-cell-rna-qc)"
    sku = tools.split("(")[0].strip()
    if sku:
        return sku
    return str(step_obj.get("sku") or "").strip()


def _normalize_plan_step(step: dict[str, Any]) -> dict[str, Any]:
    """Ensure the filename lists the vendor BioGenius agent mutates always exist.

    LLM-generated plans omit input_filename/output_filename on some steps;
    agents/BioGenius.py then dies with KeyError('input_filename').
    """
    for key in ("input_filename", "output_filename"):
        if not isinstance(step.get(key), list):
            step[key] = []
    return step


def load_plan_step(task_id: str, step: int) -> dict[str, Any] | None:
    path = ROOT / "output" / f"{task_id}_PLAN.json"
    if not path.exists():
        return None
    data = json.loads(path.read_text(encoding="utf-8"))
    plan = data.get("plan") if isinstance(data, dict) else None
    if not isinstance(plan, list):
        return None
    for item in plan:
        if isinstance(item, dict) and int(item.get("step_number") or 0) == step:
            return _normalize_plan_step(item)
    if 1 <= step <= len(plan) and isinstance(plan[step - 1], dict):
        return _normalize_plan_step(plan[step - 1])
    return None


def step_requires_llm(task_id: str, step: int) -> bool:
    """Class-1 local/stub template steps do not need an LLM key; Class 2/5 agents do."""
    step_obj = load_plan_step(task_id, step)
    sku = _sku_from_plan_step(step_obj)
    if sku in LLM_REQUIRED_SKUS:
        return True
    tools = str((step_obj or {}).get("tools") or "").lower()
    for needle in (
        "biogenius-v1",
        "biomni",
        "spatial-agent",
        "spatialagent",
        "st-agent",
        "stagent",
        "tme-immune",
        "tooluniverse",
        "sc-cellagent",
        "sc-foundation",
    ):
        if needle in tools:
            return True
    return False


def make_manager(task_id: str, executor: bool) -> BioGenius:
    key = api_key()
    if not key:
        raise RuntimeError("LLM_API_KEY / DEEPSEEK_API_KEY is empty")
    return BioGenius(
        key,
        base_url(),
        Model=model_name(),
        embedding_model="hashing-local",
        tool_model=model_name(),
        excutor=executor,
        Repeat=int(os.environ.get("BIOGENIUS_REPEAT") or "2"),
        id=task_id,
        output_dir=str(ROOT / "output"),
        chroma_db_dir=str(ROOT / "chroma_db_zhisheng"),
        token_log_path=str(ROOT / "token.txt"),
        use_ollama=False,
        embeddings_override=HashingEmbeddings(),
    )


class ChainStepModel(BaseModel):
    sku: str
    fiDir: str | None = None
    label: str
    layer: str | None = None
    phase: int | None = None
    spatialStep: str | None = None


class PlanRequest(BaseModel):
    """Client-chosen taskId is NOT accepted — /plan always generates one server-side."""

    goal: str
    files: list[str] = Field(default_factory=list)
    chainTemplateId: str | None = None
    chainSteps: list[ChainStepModel] = Field(default_factory=list)


class ConfirmRequest(BaseModel):
    taskId: str
    confirmToken: str = ""


class StepRequest(BaseModel):
    taskId: str
    step: int = Field(ge=1)
    files: list[str] = Field(default_factory=list)
    workDir: str | None = None
    script: str | None = None


class ExecuteRequest(BaseModel):
    taskId: str
    files: list[str] = Field(default_factory=list)
    goal: str = ""
    workDir: str | None = None
    confirmToken: str = ""


def plan_path(task_id: str) -> Path:
    return ROOT / "output" / f"{task_id}_PLAN.json"


def state_path(task_id: str) -> Path:
    return ROOT / "output" / f"{task_id}{STATE_SUFFIX}"


def persist_task_state(task_id: str, rec: dict[str, Any]) -> None:
    """Persist the orchestration gate so a gateway restart can resume safely."""
    path = state_path(task_id)
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(rec, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, path)


def load_task_state(task_id: str) -> dict[str, Any] | None:
    path = state_path(task_id)
    if not path.exists():
        return None
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    return data if isinstance(data, dict) else None


def task_state(task_id: str) -> dict[str, Any] | None:
    rec = JOBS.get(task_id)
    if rec is not None:
        return rec
    rec = load_task_state(task_id)
    if rec is not None:
        JOBS[task_id] = rec
    return rec


def status_payload(task_id: str) -> dict[str, Any]:
    rec = task_state(task_id) or {}
    plan = None
    if plan_path(task_id).exists():
        plan = json.loads(plan_path(task_id).read_text(encoding="utf-8"))
    steps = []
    if isinstance(plan, dict):
        for i, step in enumerate(plan.get("plan") or [], start=1):
            dbg_path = ROOT / "output" / f"{task_id}_DEBUG_Output_{i}.json"
            dbg = json.loads(dbg_path.read_text(encoding="utf-8")) if dbg_path.exists() else None
            gate_step = (rec.get("steps") or {}).get(str(i), {})
            steps.append(
                {
                    "step": i,
                    "description": step.get("description"),
                    "tools": step.get("tools"),
                    "stats": None if dbg is None else dbg.get("stats"),
                    "analyze": None if dbg is None else dbg.get("analyze"),
                    "execute": gate_step.get("execute"),
                    "debug": gate_step.get("debug"),
                    "check": gate_step.get("check"),
                    "checkRecord": dbg.get("checkRecord") if isinstance(dbg, dict) else None,
                }
            )
    log_tail = rec.get("log") or ""
    return {
        "taskId": task_id,
        "status": rec.get("status") or ("planned" if plan else "unknown"),
        "workflowStage": rec.get("stage") or ("plan" if plan else "unknown"),
        "gates": rec.get("gates") or {},
        "confirmed": bool(rec.get("confirmed")),
        "checkFailed": bool(rec.get("checkFailed")),
        "reportBlocked": bool(rec.get("reportBlocked")),
        "currentStep": rec.get("currentStep") or 0,
        "totalSteps": rec.get("totalSteps") or plan_step_count(plan_path(task_id)),
        "error": rec.get("error") or "",
        "elapsedSec": int(time.time() - rec["started"]) if rec.get("started") else 0,
        "logTail": log_tail[-4000:],
        "plan": plan,
        "steps": steps,
    }


def _event(task_id: str, event: str, payload: dict[str, Any]) -> None:
    with LOCK:
        rec = JOBS.get(task_id) or load_task_state(task_id)
        if rec is None:
            return
        events = rec.setdefault("events", [])
        events.append({"event": event, "at": time.time(), **payload})
        rec["events"] = events[-200:]
        persist_task_state(task_id, rec)


def _gate_http(e: GateError) -> HTTPException:
    return HTTPException(status_code=403, detail=e.detail)


def _copy_artifacts(task_id: str, work_dir: Path | None) -> None:
    if work_dir is None:
        return
    dest = work_dir / "out"
    dest.mkdir(parents=True, exist_ok=True)
    src = ROOT / "output" / task_id
    if src.exists():
        shutil.copytree(src, dest, dirs_exist_ok=True)
    for p in (ROOT / "output").glob(f"{task_id}_*"):
        if p.is_file():
            shutil.copy(p, dest / p.name)
    if plan_path(task_id).exists():
        shutil.copy(plan_path(task_id), dest / "PLAN.json")


def _run_execute(task_id: str, files: list[str], work_dir: Path | None):
    try:
        with LOCK:
            rec = JOBS[task_id]
            assert_confirmed(rec)
        manager = make_manager(task_id, executor=True)
        manager._orchestration_step = None
        manager._orchestration_stop_after = None
        manager.execute_TASK(files)
        _copy_artifacts(task_id, work_dir)
        st = status_payload(task_id)
        failed = any(s.get("stats") is False for s in st.get("steps") or [])
        with LOCK:
            JOBS[task_id]["status"] = "failed" if failed else "completed"
            JOBS[task_id]["stage"] = "revise_draft" if failed else "completed"
            JOBS[task_id]["log"] = (JOBS[task_id].get("log") or "") + (
                "EXECUTE finished with failed steps\n" if failed else "EXECUTE+DEBUG+CHECK finished\n"
            )
            if failed:
                JOBS[task_id]["checkFailed"] = True
                JOBS[task_id]["reportBlocked"] = True
    except GateError as e:
        with LOCK:
            JOBS[task_id]["status"] = "failed"
            JOBS[task_id]["error"] = e.detail
    except Exception as e:
        log.exception("execute failed")
        _copy_artifacts(task_id, work_dir)
        with LOCK:
            JOBS[task_id]["status"] = "failed"
            JOBS[task_id]["error"] = str(e)
            JOBS[task_id]["log"] = (JOBS[task_id].get("log") or "") + str(e) + "\n"


@app.get("/health")
def health():
    return {
        "ok": True,
        "llm": bool(api_key()),
        "gatewayTokenConfigured": bool(gateway_token()),
        "root": str(ROOT),
        "agents": ["PLAN", "TASK/EXECUTE", "DEBUG", "CHECK"],
        "endpoints": ["/plan", "/confirm", "/execute-step", "/debug", "/check", "/execute"],
        "source": "BioGenius Plan/Execute/Debug/Check (L3/L4 gates)",
    }


def _step_output_filenames(step: ChainStepModel) -> list[str]:
    """Declared outputs per chain step (mirrors chain-templates.ts stepOutputFilenames)."""
    sku = step.sku
    spatial = step.spatialStep
    if sku == "spatial-tx-v1":
        if spatial == "io":
            return ["processed_data/spatial_counts.tsv"]
        if spatial == "qc":
            return ["results/qc_metrics.tsv"]
        if spatial == "normalize":
            return ["processed_data/normalized_spatial_counts.tsv"]
        if spatial == "multiomics":
            return ["results/multiomics_stub.tsv"]
        return []
    if sku == "spatial-neighbors-v1":
        return ["results/neighbor_graph.tsv"]
    if sku == "spatial-stats-v1":
        return ["results/spatial_autocorrelation.tsv"]
    if sku == "spatial-domains-v1":
        return ["results/spatial_domains.tsv"]
    if sku == "spatial-comm-v1":
        return ["results/cell_communication.tsv"]
    if sku == "spatial-deconv-v1":
        return ["results/deconvolution_fractions.tsv"]
    if sku == "scrna-seq-v1":
        if spatial == "preprocess":
            return ["processed_data/scrna_normalized_counts.tsv"]
        if spatial and spatial.startswith("qc"):
            return ["results/qc_metrics.tsv"]
        if spatial == "cluster":
            return ["results/clusters.tsv"]
        if spatial == "downstream":
            return ["results/differential_expression_results.tsv"]
        if spatial == "velocity":
            return ["results/trajectory_pseudotime.tsv"]
        return []
    if sku == "sc-annotation-v1":
        return ["results/celltype_annotations.tsv"]
    if sku == "trajectory-v1":
        return ["results/trajectory_pseudotime.tsv"]
    if sku == "enrichment-v1":
        return ["results/enrichment_results.tsv"]
    if sku == "tme-immune-v1":
        if spatial == "biomarker":
            return ["results/biomarker_candidates.tsv"]
        return ["results/immune_phenotype.tsv"]
    if sku == "plot-pro-v1":
        return ["figures/visualization_plot.svg"]
    if sku in ("bulk-rnaseq-v1", "bulk-rnaseq-fastq-v1"):
        return [
            "processed_data/filtered_counts.tsv",
            "processed_data/normalized_counts.tsv",
            "results/differential_expression_results.tsv",
            "figures/MA_plot.png",
            "figures/volcano_plot.png",
        ]
    return []


def _plan_from_chain_template(
    goal: str,
    steps: list[ChainStepModel],
    template_id: str | None = None,
) -> dict[str, Any]:
    """Template-first PLAN.json — steps bound to FI SKUs, not LLM-invented."""
    plan_steps = []
    for i, step in enumerate(steps, start=1):
        tools = step.sku
        if step.fiDir:
            tools = f"{step.sku} ({step.fiDir})"
        plan_steps.append(
            {
                "step_number": i,
                "description": step.label,
                "tools": tools,
                "fi_dir": step.fiDir,
                "spatial_step": step.spatialStep,
                "layer": step.layer,
                "phase": step.phase,
                "output_filename": _step_output_filenames(step),
            }
        )
    out: dict[str, Any] = {"goal": goal, "plan": plan_steps}
    if template_id:
        out["chainTemplateId"] = template_id
    return out


@app.post("/plan")
def plan(req: PlanRequest):
    # P0: task ids are server-generated; a client-supplied taskId is ignored.
    task_id = new_task_id()
    files = req.files or ["./data/demo-counts.tsv: gene-by-sample count matrix"]
    try:
        if req.chainSteps:
            result = _plan_from_chain_template(req.goal, req.chainSteps, req.chainTemplateId)
            log.info("PLAN from chain template %s (%d steps)", req.chainTemplateId, len(req.chainSteps))
        else:
            manager = make_manager(task_id, executor=False)
            result = manager.execute_PLAN(req.goal, files)
        if not result:
            raise RuntimeError("PLAN agent returned empty result")
        # Boundary normalization: every step must carry the filename lists the
        # vendor agent mutates in place, whatever the LLM returned.
        for step in result.get("plan") or []:
            if isinstance(step, dict):
                _normalize_plan_step(step)
        plan_file = plan_path(task_id)
        plan_file.parent.mkdir(parents=True, exist_ok=True)
        plan_file.write_text(json.dumps(result, indent=2, ensure_ascii=False), encoding="utf-8")
        total = len(result.get("plan") or [])
        with LOCK:
            rec = init_task_state(task_id, goal=req.goal, files=files)
            rec["status"] = "planned"
            rec["started"] = time.time()
            rec["log"] = "PLAN complete\n"
            mark_plan_complete(rec, total)
            JOBS[task_id] = rec
            persist_task_state(task_id, rec)
        return {"taskId": task_id, "plan": result, "status": "planned", "workflowStage": "confirm"}
    except Exception as e:
        log.exception("plan failed")
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/confirm")
def confirm(req: ConfirmRequest):
    task_id = require_task_id(req.taskId)
    with LOCK:
        rec = task_state(task_id) or init_task_state(task_id)
        JOBS[task_id] = rec
        if not plan_path(task_id).exists():
            raise HTTPException(status_code=404, detail="plan missing; call /plan first")
        try:
            token = req.confirmToken or str(uuid.uuid4())
            mark_confirmed(rec, token)
            rec["log"] = (rec.get("log") or "") + "CONFIRM gate passed\n"
            persist_task_state(task_id, rec)
        except GateError as e:
            raise _gate_http(e) from e
    return {"taskId": task_id, "workflowStage": "execute", "confirmToken": rec["confirmToken"]}


@app.post("/execute-step")
def execute_step(req: StepRequest):
    task_id = require_task_id(req.taskId)
    # P0: work dir must resolve inside the server allowlist (BIOGENIUS_WORK_DIR_ROOTS).
    work_dir = resolve_work_dir(req.workDir)
    rec = task_state(task_id) or init_task_state(task_id)
    JOBS[task_id] = rec
    files = req.files or rec.get("files") or []
    if not plan_path(task_id).exists():
        raise HTTPException(status_code=404, detail="plan missing; call /plan first")
    with LOCK:
        try:
            assert_step_phase(rec, req.step, "execute")
        except GateError as e:
            raise _gate_http(e) from e
        rec["status"] = "running"
        rec.setdefault("started", time.time())
        rec["log"] = (rec.get("log") or "") + f"EXECUTE step {req.step} started\n"
        persist_task_state(task_id, rec)
    try:
        if step_requires_llm(task_id, req.step):
            manager = make_manager(task_id, executor=True)
            out = run_execute_step(manager, req.step, files, ROOT / "output")
        else:
            meta = load_plan_step(task_id, req.step)
            out = run_class1_local_step(
                task_id,
                req.step,
                meta,
                ROOT / "output",
                phase="execute",
                data_path=ROOT / "data" / "demo-counts.tsv",
            )
            log.info("EXECUTE step %s via Class-1 local path (mode=%s)", req.step, out.get("mode"))
        passed = out.get("stats") is not False and out.get("shell")
        with LOCK:
            record_step_phase(rec, req.step, "execute", passed=bool(passed))
            rec["log"] = (rec.get("log") or "") + f"EXECUTE step {req.step} {'passed' if passed else 'failed'}\n"
            persist_task_state(task_id, rec)
        _event(task_id, "step", {"step": req.step, "phase": "execute", "passed": bool(passed), "output": out})
        _copy_artifacts(task_id, work_dir)
        return {
            "taskId": task_id,
            "step": req.step,
            "phase": "execute",
            "passed": passed,
            "mode": out.get("mode") or "llm",
            "output": out,
        }
    except GateError as e:
        raise _gate_http(e) from e
    except Exception as e:
        log.exception("execute-step failed")
        with LOCK:
            rec["status"] = "failed"
            rec["error"] = str(e)
            persist_task_state(task_id, rec)
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/debug")
def debug_step(req: StepRequest):
    task_id = require_task_id(req.taskId)
    rec = task_state(task_id) or init_task_state(task_id)
    JOBS[task_id] = rec
    files = req.files or rec.get("files") or []
    with LOCK:
        try:
            assert_step_phase(rec, req.step, "debug")
        except GateError as e:
            raise _gate_http(e) from e
        rec["log"] = (rec.get("log") or "") + f"DEBUG step {req.step} started\n"
        persist_task_state(task_id, rec)
    try:
        if step_requires_llm(task_id, req.step):
            manager = make_manager(task_id, executor=True)
            out = run_debug_step(manager, req.step, files, ROOT / "output")
        else:
            meta = load_plan_step(task_id, req.step)
            out = run_class1_local_step(task_id, req.step, meta, ROOT / "output", phase="debug")
        passed = out.get("stats") is True
        with LOCK:
            record_step_phase(rec, req.step, "debug", passed=passed, analysis=out.get("analyze", ""))
            rec["stage"] = "check"
            rec["log"] = (rec.get("log") or "") + f"DEBUG step {req.step} {'passed' if passed else 'failed'}\n"
            persist_task_state(task_id, rec)
        _event(task_id, "step", {"step": req.step, "phase": "debug", "passed": passed, "output": out})
        return {"taskId": task_id, "step": req.step, "phase": "debug", "passed": passed, "output": out}
    except GateError as e:
        raise _gate_http(e) from e
    except Exception as e:
        log.exception("debug failed")
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/check")
def check_step(req: StepRequest):
    task_id = require_task_id(req.taskId)
    # P0: work dir must resolve inside the server allowlist (BIOGENIUS_WORK_DIR_ROOTS).
    work_dir = resolve_work_dir(req.workDir)
    rec = task_state(task_id) or init_task_state(task_id)
    JOBS[task_id] = rec
    with LOCK:
        try:
            assert_step_phase(rec, req.step, "check")
        except GateError as e:
            raise _gate_http(e) from e
        rec["log"] = (rec.get("log") or "") + f"CHECK step {req.step} started\n"
        persist_task_state(task_id, rec)
    try:
        if step_requires_llm(task_id, req.step):
            manager = make_manager(task_id, executor=False)
            out = run_check_step(manager, req.step, ROOT / "output")
        else:
            meta = load_plan_step(task_id, req.step)
            out = run_class1_local_step(task_id, req.step, meta, ROOT / "output", phase="check")
        passed = out.get("stats") is True
        _copy_artifacts(task_id, work_dir)
        with LOCK:
            record_step_phase(rec, req.step, "check", passed=passed, analysis=out.get("analysis", out.get("analyze", "")))
            if passed and req.step >= rec.get("totalSteps", req.step):
                rec["status"] = "completed"
                try:
                    forbid_report(rec)
                    write_report_if_allowed(
                        str(work_dir) if work_dir is not None else None,
                        task_id,
                        rec,
                        ROOT,
                        HERE,
                    )
                except GateError:
                    pass
            rec["log"] = (rec.get("log") or "") + f"CHECK step {req.step} {'passed' if passed else 'FAILED → revise_draft'}\n"
            persist_task_state(task_id, rec)
        _event(task_id, "step", {"step": req.step, "phase": "check", "passed": passed, "checkRecord": out.get("checkRecord")})
        status = 403 if not passed else 200
        body = {
            "taskId": task_id,
            "step": req.step,
            "phase": "check",
            "passed": passed,
            "workflowStage": rec.get("stage"),
            "checkRecord": out.get("checkRecord"),
            "reportBlocked": rec.get("reportBlocked"),
        }
        if not passed:
            raise HTTPException(status_code=403, detail=body)
        return body
    except HTTPException:
        raise
    except GateError as e:
        raise _gate_http(e) from e
    except Exception as e:
        log.exception("check failed")
        raise HTTPException(status_code=500, detail=str(e)) from e


@app.post("/execute")
def execute(req: ExecuteRequest):
    """Legacy fused TASK+DEBUG+CHECK — hard-gated: requires explicit confirm, no auto-plan."""
    task_id = require_task_id(req.taskId)
    # P0: work dir must resolve inside the server allowlist (BIOGENIUS_WORK_DIR_ROOTS).
    work_dir = resolve_work_dir(req.workDir)
    if not plan_path(task_id).exists():
        raise HTTPException(status_code=404, detail="plan missing; call /plan first — auto-plan from goal forbidden")
    with LOCK:
        rec = task_state(task_id) or init_task_state(task_id)
        JOBS[task_id] = rec
        if not rec.get("confirmed"):
            if req.confirmToken:
                try:
                    mark_confirmed(rec, req.confirmToken)
                except GateError as e:
                    raise _gate_http(e) from e
            else:
                raise HTTPException(status_code=403, detail="confirm required before /execute; call /confirm first")
        try:
            assert_confirmed(rec)
        except GateError as e:
            raise _gate_http(e) from e
        files = req.files or rec.get("files") or []
        rec["status"] = "running"
        rec["started"] = time.time()
        rec["log"] = (rec.get("log") or "") + "EXECUTE started (legacy fused TASK+DEBUG+CHECK)\n"
        persist_task_state(task_id, rec)
    threading.Thread(target=_run_execute, args=(task_id, files, work_dir), daemon=True).start()
    return {"taskId": task_id, "status": "running", "externalId": f"biogenius-{task_id}"}


@app.get("/jobs/{task_id}")
def job_status(task_id: str):
    task_id = require_task_id(task_id)
    payload = status_payload(task_id)
    if payload["status"] == "unknown" and not plan_path(task_id).exists():
        raise HTTPException(status_code=404, detail="unknown task")
    return payload


@app.get("/jobs/{task_id}/events")
def job_events(task_id: str, after: int = 0):
    task_id = require_task_id(task_id)
    if after < 0:
        raise HTTPException(status_code=400, detail="after must be non-negative")
    rec = task_state(task_id)
    if rec is None and not plan_path(task_id).exists():
        raise HTTPException(status_code=404, detail="unknown task")
    events = (rec or {}).get("events") or []
    return {"taskId": task_id, "events": events[after:], "next": len(events)}


@app.post("/jobs/{task_id}/stop")
def stop(task_id: str):
    task_id = require_task_id(task_id)
    with LOCK:
        rec = task_state(task_id)
        if rec is not None:
            rec["status"] = "cancelled"
            rec["log"] = (rec.get("log") or "") + "stop requested\n"
            JOBS[task_id] = rec
            persist_task_state(task_id, rec)
    return {"taskId": task_id, "status": "cancelled"}
