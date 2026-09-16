"""HTTP gateway wrapping BioGenius Plan / Execute / Debug / Check agents."""

from __future__ import annotations

import json
import logging
import os
import shutil
import sys
import threading
import time
from pathlib import Path
from typing import Any

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

load_dotenv(Path(__file__).resolve().parents[2] / ".env")

ROOT = Path(__file__).resolve().parents[2] / "vendor" / "biogenius"
HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
sys.path.insert(0, str(ROOT))
os.chdir(ROOT)

from agents.BioGenius import BioGenius  # noqa: E402
from hash_embeddings import HashingEmbeddings  # noqa: E402

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
log = logging.getLogger("biogenius-gateway")

app = FastAPI(title="智生云算 · BioGenius Gateway", version="0.1.0")

JOBS: dict[str, dict[str, Any]] = {}
LOCK = threading.Lock()


def api_key() -> str:
    return (os.environ.get("LLM_API_KEY") or os.environ.get("DEEPSEEK_API_KEY") or "").strip()


def base_url() -> str:
    raw = (os.environ.get("DEEPSEEK_BASE_URL") or "https://api.deepseek.com").rstrip("/")
    return raw if raw.endswith("/v1") else f"{raw}/v1"


def model_name() -> str:
    return os.environ.get("DEEPSEEK_MODEL") or os.environ.get("BIOGENIUS_MODEL") or "deepseek-chat"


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


class PlanRequest(BaseModel):
    goal: str
    files: list[str] = Field(default_factory=list)
    taskId: str | None = None


class ExecuteRequest(BaseModel):
    taskId: str
    files: list[str] = Field(default_factory=list)
    goal: str = ""
    workDir: str | None = None


def plan_path(task_id: str) -> Path:
    return ROOT / "output" / f"{task_id}_PLAN.json"


def status_payload(task_id: str) -> dict[str, Any]:
    rec = JOBS.get(task_id) or {}
    plan = None
    if plan_path(task_id).exists():
        plan = json.loads(plan_path(task_id).read_text(encoding="utf-8"))
    steps = []
    if isinstance(plan, dict):
        for i, step in enumerate(plan.get("plan") or [], start=1):
            dbg_path = ROOT / "output" / f"{task_id}_DEBUG_Output_{i}.json"
            dbg = json.loads(dbg_path.read_text(encoding="utf-8")) if dbg_path.exists() else None
            steps.append(
                {
                    "step": i,
                    "description": step.get("description"),
                    "tools": step.get("tools"),
                    "stats": None if dbg is None else dbg.get("stats"),
                    "analyze": None if dbg is None else dbg.get("analyze"),
                }
            )
    log_tail = rec.get("log") or ""
    return {
        "taskId": task_id,
        "status": rec.get("status") or ("planned" if plan else "unknown"),
        "error": rec.get("error") or "",
        "elapsedSec": int(time.time() - rec["started"]) if rec.get("started") else 0,
        "logTail": log_tail[-4000:],
        "plan": plan,
        "steps": steps,
    }


@app.get("/health")
def health():
    return {
        "ok": True,
        "llm": bool(api_key()),
        "root": str(ROOT),
        "agents": ["PLAN", "TASK/EXECUTE", "DEBUG", "CHECK"],
        "source": "BioGenius Plan/Execute/Debug/Check (Patterns)",
    }


@app.post("/plan")
def plan(req: PlanRequest):
    task_id = (req.taskId or f"zs{int(time.time())}")[:24]
    files = req.files or ["./data/demo-counts.tsv: gene-by-sample count matrix"]
    try:
        manager = make_manager(task_id, executor=False)
        result = manager.execute_PLAN(req.goal, files)
        if not result:
            raise RuntimeError("PLAN agent returned empty result")
        with LOCK:
            JOBS[task_id] = {"status": "planned", "log": "PLAN complete\n", "started": time.time(), "files": files, "goal": req.goal}
        return {"taskId": task_id, "plan": result, "status": "planned"}
    except Exception as e:
        log.exception("plan failed")
        raise HTTPException(status_code=500, detail=str(e)) from e


def _copy_artifacts(task_id: str, work_dir: str | None) -> None:
    if not work_dir:
        return
    dest = Path(work_dir) / "out"
    dest.mkdir(parents=True, exist_ok=True)
    src = ROOT / "output" / task_id
    if src.exists():
        shutil.copytree(src, dest, dirs_exist_ok=True)
    for p in (ROOT / "output").glob(f"{task_id}_*"):
        if p.is_file():
            shutil.copy(p, dest / p.name)
    if plan_path(task_id).exists():
        shutil.copy(plan_path(task_id), dest / "PLAN.json")


def _run_execute(task_id: str, files: list[str], work_dir: str | None):
    try:
        manager = make_manager(task_id, executor=True)
        manager.execute_TASK(files)
        _copy_artifacts(task_id, work_dir)
        st = status_payload(task_id)
        failed = any(s.get("stats") is False for s in st.get("steps") or [])
        with LOCK:
            JOBS[task_id]["status"] = "failed" if failed else "completed"
            JOBS[task_id]["log"] = (JOBS[task_id].get("log") or "") + ("EXECUTE finished with failed steps\n" if failed else "EXECUTE+DEBUG+CHECK finished\n")
    except Exception as e:
        log.exception("execute failed")
        _copy_artifacts(task_id, work_dir)
        with LOCK:
            JOBS[task_id]["status"] = "failed"
            JOBS[task_id]["error"] = str(e)
            JOBS[task_id]["log"] = (JOBS[task_id].get("log") or "") + str(e) + "\n"


@app.post("/execute")
def execute(req: ExecuteRequest):
    files = req.files or (JOBS.get(req.taskId) or {}).get("files") or []
    if not plan_path(req.taskId).exists() and req.goal:
        plan(PlanRequest(goal=req.goal, files=files, taskId=req.taskId))
    if not plan_path(req.taskId).exists():
        raise HTTPException(status_code=404, detail="plan missing; call /plan first")
    with LOCK:
        JOBS.setdefault(req.taskId, {"log": "", "files": files, "goal": req.goal})
        JOBS[req.taskId]["status"] = "running"
        JOBS[req.taskId]["started"] = time.time()
        JOBS[req.taskId]["log"] = (JOBS[req.taskId].get("log") or "") + "EXECUTE started (TASK+DEBUG+CHECK)\n"
    threading.Thread(target=_run_execute, args=(req.taskId, files, req.workDir), daemon=True).start()
    return {"taskId": req.taskId, "status": "running", "externalId": f"biogenius-{req.taskId}"}


@app.get("/jobs/{task_id}")
def job_status(task_id: str):
    payload = status_payload(task_id)
    if payload["status"] == "unknown" and not plan_path(task_id).exists():
        raise HTTPException(status_code=404, detail="unknown task")
    return payload


@app.post("/jobs/{task_id}/stop")
def stop(task_id: str):
    with LOCK:
        if task_id in JOBS:
            JOBS[task_id]["status"] = "cancelled"
            JOBS[task_id]["log"] = (JOBS[task_id].get("log") or "") + "stop requested\n"
    return {"taskId": task_id, "status": "cancelled"}
