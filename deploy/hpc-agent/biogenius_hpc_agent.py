#!/usr/bin/env python3
"""Pull-only execution agent for a Tianhe login node.

The agent never listens on a port and never executes a command supplied by the
cloud. It claims only allowlisted pipeline IDs, runs a local script template,
submits it with yhbatch, and sends scheduler state back over HTTPS.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

SAFE_COMPONENT = re.compile(r"^[A-Za-z0-9._-]+$")
JOB_ID_RE = re.compile(r"^job_[A-Za-z0-9._-]+$")
DEFAULT_PIPELINE = "bulk-rnaseq-fastq-v1"
TERMINAL = {"completed", "failed", "cancelled"}


def env_list(name: str, default: str = "") -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


def parse_yhbatch_job_id(stdout: str, stderr: str = "") -> str | None:
    text = f"{stdout}\n{stderr}"
    match = re.search(r"Submitted\s+batch\s+job\s+(\d+)", text, re.IGNORECASE)
    if match:
        return match.group(1)
    match = re.search(r"(?:job\s*id|JOBID)\s*[:=]?\s*(\d+)", text, re.IGNORECASE)
    if match:
        return match.group(1)
    for line in reversed([line.strip() for line in text.splitlines() if line.strip()]):
        if line.isdigit():
            return line
    return None


def map_yh_status(raw: str) -> str:
    state = raw.strip().upper()
    if state in {"PD", "PENDING", "CF", "CONFIGURING"}:
        return "queued"
    if state in {"R", "RUNNING", "CG", "COMPLETING"}:
        return "running"
    if state in {"CD", "COMPLETED", "DONE", "OK"}:
        return "completed"
    if state in {"CA", "CANCELLED", "CANCELED"}:
        return "cancelled"
    return "failed"


def parse_yhqueue_status(text: str, job_id: str) -> tuple[str, str]:
    for line in text.splitlines():
        if job_id not in line:
            continue
        parts = line.strip().split()
        for token in parts[1:]:
            if token.upper() in {
                "PD",
                "PENDING",
                "CF",
                "R",
                "RUNNING",
                "CG",
                "CD",
                "COMPLETED",
                "F",
                "FAILED",
                "CA",
                "CANCELLED",
            }:
                return map_yh_status(token), line.strip()
        if len(parts) > 1:
            return map_yh_status(parts[1]), line.strip()
    return "failed", text.strip()[-2000:]


def format_hms(seconds: int) -> str:
    seconds = max(1, int(seconds))
    return f"{seconds // 3600:02d}:{(seconds % 3600) // 60:02d}:{seconds % 60:02d}"


def safe_component(value: str, field: str) -> str:
    if not value or not SAFE_COMPONENT.fullmatch(value):
        raise ValueError(f"invalid {field}")
    return value


def parse_hpc_path(value: str) -> str | None:
    raw = value.strip()
    if raw.startswith("hpc://"):
        # Split only after the hpc:// scheme, preserving the scheme colon.
        uri = "hpc://" + raw[6:].split(":", 1)[0]
        parsed = urllib.parse.urlparse(uri)
        if parsed.netloc not in {"", "localhost"}:
            raise ValueError("hpc URI host is not allowed")
        return urllib.parse.unquote(parsed.path)
    raw = raw.split(":", 1)[0]
    if raw.startswith("/"):
        return raw
    return None


def inside_allowed_root(path: Path, roots: list[Path]) -> bool:
    resolved = path.resolve(strict=True)
    return any(os.path.commonpath([str(resolved), str(root)]) == str(root) for root in roots)


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def artifact_manifest(root: Path) -> list[dict[str, Any]]:
    if not root.exists():
        return []
    result: list[dict[str, Any]] = []
    for path in sorted(p for p in root.rglob("*") if p.is_file()):
        result.append(
            {
                "path": str(path.relative_to(root)),
                "sizeBytes": path.stat().st_size,
                "sha256": sha256_file(path),
            }
        )
    return result


class Agent:
    def __init__(self) -> None:
        self.cloud_url = os.environ["BIOGENIUS_CLOUD_URL"].rstrip("/")
        self.agent_id = safe_component(os.environ["BIOGENIUS_AGENT_ID"], "agent id")
        self.token = os.environ["BIOGENIUS_AGENT_TOKEN"].strip()
        if not self.token:
            raise ValueError("BIOGENIUS_AGENT_TOKEN is empty")
        self.poll_seconds = max(2, int(os.environ.get("BIOGENIUS_AGENT_POLL_SECONDS", "10")))
        self.max_jobs = max(1, int(os.environ.get("BIOGENIUS_AGENT_MAX_JOBS", "1")))
        self.scratch_root = Path(os.environ.get("BIOGENIUS_SCRATCH_ROOT", "/scratch/zhisheng")).resolve()
        self.allowed_roots = [
            Path(item).resolve()
            for item in env_list("BIOGENIUS_ALLOWED_INPUT_ROOTS", "/data,/scratch")
        ]
        self.queues = set(env_list("BIOGENIUS_ALLOWED_QUEUES", "ft_test,mt_test"))
        self.pipelines = env_list("BIOGENIUS_AGENT_PIPELINES", DEFAULT_PIPELINE)
        self.yhbatch = os.environ.get("BIOGENIUS_YHBATCH", "yhbatch")
        self.yhqueue = os.environ.get("BIOGENIUS_YHQUEUE", "yhqueue")
        self.yhacct = os.environ.get("BIOGENIUS_YHACCT", "yhacct")
        self.max_cpus = max(1, int(os.environ.get("BIOGENIUS_MAX_CPUS", "8")))
        self.max_mem_mb = max(512, int(os.environ.get("BIOGENIUS_MAX_MEM_MB", "20000")))
        self.max_time_sec = max(60, int(os.environ.get("BIOGENIUS_MAX_TIME_SEC", "86400")))
        # Dry-run mode: no yhbatch binary, scheduler, or HPC input files required.
        # Validates claim → auth → allowlist → status callback against the cloud.
        self.dry_run = os.environ.get("BIOGENIUS_AGENT_DRY_RUN", "0").strip() in {"1", "true", "yes"}
        self.dry_poll = 0
        # A fast job can leave yhqueue before yhacct accounting settles. Keep
        # polling as "running" for this many consecutive misses before declaring
        # the job truly missing/lost.
        self.max_missing_polls = max(2, int(os.environ.get("BIOGENIUS_MAX_MISSING_POLLS", "6")))
        self.missing_polls = 0
        self.script_map = {
            DEFAULT_PIPELINE: Path(
                os.environ.get(
                    "BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1",
                    "/opt/biogenius/pipelines/submit_rna_seq.yhbatch.sh",
                )
            ).resolve()
        }

    def request(self, method: str, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        request = urllib.request.Request(
            f"{self.cloud_url}{path}",
            data=body,
            method=method,
            headers={
                "Authorization": f"Bearer {self.token}",
                "Content-Type": "application/json",
                "User-Agent": f"biogenius-hpc-agent/{self.agent_id}",
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                data = json.loads(response.read().decode("utf-8"))
                return data if isinstance(data, dict) else {}
        except urllib.error.HTTPError as error:
            detail = error.read().decode("utf-8", errors="replace")[-500:]
            raise RuntimeError(f"cloud HTTP {error.code}: {detail}") from error
        except urllib.error.URLError as error:
            raise RuntimeError(f"cloud unavailable: {error.reason}") from error

    def claim(self) -> dict[str, Any]:
        return self.request(
            "POST",
            "/api/agents/claim",
            {
                "agentId": self.agent_id,
                "maxJobs": self.max_jobs,
                "capabilities": self.pipelines,
            },
        )

    def callback(
        self,
        job_id: str,
        lease_token: str,
        status: str,
        *,
        external_id: str = "",
        elapsed_sec: int = 0,
        log_tail: str = "",
        artifacts: list[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        payload: dict[str, Any] = {
            "agentId": self.agent_id,
            "leaseToken": lease_token,
            "status": status,
            "elapsedSec": elapsed_sec,
            "logTail": log_tail[-4000:],
        }
        if external_id:
            payload["externalId"] = external_id
        if artifacts is not None:
            payload["artifacts"] = artifacts
        return self.request("POST", f"/api/agents/jobs/{job_id}/status", payload)

    def upload_artifacts(
        self,
        job_id: str,
        lease_token: str,
        out_dir: Path,
    ) -> dict[str, Any]:
        """Upload result files from agent scratch out/ back to the cloud.

        Large files should use shared storage or multipart in production; this
        base64 path is the minimal portable fallback for tables and reports.
        """
        files: list[dict[str, Any]] = []
        for path in sorted(p for p in out_dir.rglob("*") if p.is_file()):
            rel = str(path.relative_to(out_dir)).replace("\\", "/")
            data = path.read_bytes()
            files.append(
                {
                    "path": rel,
                    "contentBase64": base64.b64encode(data).decode("ascii"),
                    "sha256": hashlib.sha256(data).hexdigest(),
                }
            )
        if not files:
            return {"jobId": job_id, "written": [], "failed": [], "note": "out_dir empty"}
        return self.request(
            "POST",
            f"/api/agents/jobs/{job_id}/upload",
            {
                "agentId": self.agent_id,
                "leaseToken": lease_token,
                "files": files,
            },
        )

    def job_dir(self, job: dict[str, Any]) -> Path:
        user_id = safe_component(str(job["userId"]), "user id")
        job_id = str(job["jobId"])
        if not JOB_ID_RE.fullmatch(job_id):
            raise ValueError("invalid job id")
        path = (self.scratch_root / user_id / job_id).resolve()
        if os.path.commonpath([str(path), str(self.scratch_root)]) != str(self.scratch_root):
            raise ValueError("job path escapes scratch root")
        return path

    def prepare_inputs(self, job: dict[str, Any], work_dir: Path) -> None:
        if self.dry_run:
            # HPC paths are validated on the real agent host only; a dry-run
            # must not fail just because /data is absent on a laptop.
            return
        input_dir = work_dir / "in"
        input_dir.mkdir(parents=True, exist_ok=True)
        files = job.get("files") or []
        linked = 0
        for item in files:
            source = parse_hpc_path(str(item))
            if not source:
                continue
            source_path = Path(source)
            if not inside_allowed_root(source_path, self.allowed_roots):
                raise ValueError(f"input path outside allowlist: {source_path}")
            target = input_dir / source_path.name
            if target.exists() or target.is_symlink():
                target.unlink()
            target.symlink_to(source_path)
            linked += 1
        if linked == 0:
            raise ValueError("no hpc:/// input was provided; production agent will not use demo data")

    def submit(self, job: dict[str, Any], work_dir: Path) -> tuple[str, str]:
        pipeline = str(job["pipelineId"])
        script = self.script_map.get(pipeline)
        if pipeline not in self.pipelines or script is None:
            raise ValueError(f"pipeline is not installed on this agent: {pipeline}")
        if not self.dry_run and not script.is_file():
            raise ValueError(f"pipeline script is not installed on this agent: {script}")
        queue = str(job.get("queue") or "")
        if queue not in self.queues:
            raise ValueError(f"queue is not allowlisted: {queue}")
        if self.dry_run:
            cluster_id = str(900000 + self.dry_poll)
            out_dir = work_dir / "out"
            out_dir.mkdir(parents=True, exist_ok=True)
            # Pseudo outputs so dry-run can exercise upload / delivery.
            (out_dir / "differential_expression_results.tsv").write_text(
                "gene\tbase_mean\tlog2_fold_change\tpadj\n"
                "GeneA\t307.72\t2.03\t3.0e-119\n"
                "GeneB\t140.51\t-1.33\t6.7e-32\n",
                encoding="utf-8",
            )
            (out_dir / "REPORT.md").write_text(
                "# Dry-run pseudo report\n\n"
                "- pipeline: bulk-rnaseq-fastq-v1\n"
                "- adapter: hpc-agent\n"
                "- status: completed (dry-run)\n"
                "- 本交付为 dry-run 伪结果，用于验证回传链路。\n",
                encoding="utf-8",
            )
            return f"yh-{cluster_id}", "dry-run: yhbatch call skipped (BIOGENIUS_AGENT_DRY_RUN=1)"
        cpus = min(self.max_cpus, max(1, int(job.get("cpus") or 1)))
        mem_mb = min(self.max_mem_mb, max(512, int(job.get("memMb") or 512)))
        time_sec = min(self.max_time_sec, max(60, int(job.get("timeSec") or 60)))
        job_id = safe_component(str(job["jobId"]), "job id")
        user_id = safe_component(str(job["userId"]), "user id")
        env = {
            **os.environ,
            "ZS_USER_ID": user_id,
            "ZS_JOB_ID": job_id,
            "ZS_CPUS": str(cpus),
            "ZS_MEM_MB": str(mem_mb),
            "ZS_TIME_HMS": format_hms(time_sec),
            "ZS_QUEUE": queue,
            "ZS_SCRATCH_DIR": str(work_dir),
            "CONTAINER_SIF": os.environ.get("CONTAINER_SIF", ""),
            "REF_DIR": os.environ.get("REF_DIR", ""),
        }
        result = subprocess.run(
            [
                self.yhbatch,
                "-N",
                "1",
                "-n",
                str(cpus),
                "-p",
                queue,
                "--job-name",
                f"zs-{job_id[4:16]}",
                "--export",
                ",".join(
                    [
                        "ZS_USER_ID",
                        "ZS_JOB_ID",
                        "ZS_CPUS",
                        "ZS_MEM_MB",
                        "ZS_TIME_HMS",
                        "ZS_QUEUE",
                        "ZS_SCRATCH_DIR",
                        "CONTAINER_SIF",
                        "REF_DIR",
                    ]
                ),
                str(script),
                job_id,                 # $1
                user_id,                # $2
                str(cpus),              # $3
                str(mem_mb),            # $4
                format_hms(time_sec),   # $5
                queue,                  # $6
                str(work_dir),          # $7
                os.environ.get("CONTAINER_SIF", ""),  # $8
                os.environ.get("REF_DIR", ""),        # $9
            ],
            cwd=str(script.parent),
            env=env,
            capture_output=True,
            text=True,
            timeout=60,
            check=False,
        )
        output = f"{result.stdout}\n{result.stderr}".strip()
        cluster_id = parse_yhbatch_job_id(result.stdout, result.stderr)
        if result.returncode != 0 or not cluster_id:
            raise RuntimeError(f"yhbatch submit failed: {output[-1200:]}")
        return f"yh-{cluster_id}", output[-1200:]

    def scheduler_status(self, external_id: str) -> tuple[str, str]:
        if not external_id.startswith("yh-") or not external_id[3:].isdigit():
            return "failed", "invalid external id"
        if self.dry_run:
            self.dry_poll += 1
            if self.dry_poll <= 2:
                return "queued", f"dry-run yhqueue: {external_id} PD"
            if self.dry_poll <= 4:
                return "running", f"dry-run yhqueue: {external_id} R"
            return "completed", f"dry-run yhacct: {external_id} COMPLETED"
        cluster_id = external_id[3:]
        queue = subprocess.run(
            [self.yhqueue, "-u", os.environ.get("BIOGENIUS_HPC_ACCOUNT", "")],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        status, raw = parse_yhqueue_status(f"{queue.stdout}\n{queue.stderr}", cluster_id)
        if cluster_id in f"{queue.stdout}\n{queue.stderr}":
            self.missing_polls = 0
            return status, raw
        account = subprocess.run(
            [self.yhacct, "-j", cluster_id],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )
        text = f"{account.stdout}\n{account.stderr}"
        # Rows use a compact State token (e.g. COMPLETED/CD, FAILED/F, CANCELLED/CA).
        state_match = re.search(rf"\b(?:COMPLETED|CD|DONE|FAILED|FAIL|CANCELLED|CANCELED|CA)\b", text, re.IGNORECASE)
        if state_match:
            state = state_match.group(0).upper()
            self.missing_polls = 0
            if state in {"COMPLETED", "CD", "DONE"}:
                # ExitCode column like "0:0" indicates success; non-zero exit is a failed run.
                exit_match = re.search(r"\b([1-9][0-9]*):[0-9]+\b", text)
                if exit_match:
                    return "failed", text.strip()[-2000:]
                return "completed", text.strip()[-2000:]
            if state in {"CANCELLED", "CANCELED", "CA"}:
                return "cancelled", text.strip()[-2000:]
            return "failed", text.strip()[-2000:]
        self.missing_polls += 1
        if self.missing_polls <= self.max_missing_polls:
            return "running", (
                f"job {cluster_id} left queue; yhacct not settled yet "
                f"(poll {self.missing_polls}/{self.max_missing_polls})"
            )
        return "failed", f"job {cluster_id} not found in yhqueue/yhacct after {self.missing_polls} polls"

    def cancel(self, external_id: str) -> None:
        if not external_id.startswith("yh-") or not external_id[3:].isdigit():
            return
        subprocess.run(
            ["yhcancel", external_id[3:]],
            capture_output=True,
            text=True,
            timeout=30,
            check=False,
        )

    def run_job(self, job: dict[str, Any]) -> None:
        job_id = str(job["jobId"])
        lease = str(job["leaseToken"])
        work_dir = self.job_dir(job)
        work_dir.mkdir(parents=True, exist_ok=True)
        (work_dir / "out").mkdir(exist_ok=True)
        try:
            self.prepare_inputs(job, work_dir)
            current_external = str(job.get("externalId") or "")
            if current_external.startswith("yh-"):
                external_id, log_tail = current_external, "agent resumed existing yh job"
            else:
                external_id, log_tail = self.submit(job, work_dir)
            self.callback(job_id, lease, "running", external_id=external_id, log_tail=log_tail)
            while True:
                status, scheduler_log = self.scheduler_status(external_id)
                elapsed = max(1, int(time.time() - float(job.get("startedAt") or time.time())))
                if status in TERMINAL:
                    # Upload before the terminal callback so the lease is still valid.
                    if status == "completed":
                        try:
                            self.upload_artifacts(job_id, lease, work_dir / "out")
                        except Exception as upload_error:
                            print(f"[biogenius-agent] upload failed: {upload_error}", file=sys.stderr)
                    self.callback(
                        job_id,
                        lease,
                        status,
                        external_id=external_id,
                        elapsed_sec=elapsed,
                        log_tail=scheduler_log,
                        artifacts=artifact_manifest(work_dir / "out") if status == "completed" else None,
                    )
                    return
                self.callback(job_id, lease, status, external_id=external_id, elapsed_sec=elapsed, log_tail=scheduler_log)
                time.sleep(self.poll_seconds)
        except Exception as error:
            self.callback(job_id, lease, "failed", log_tail=str(error))

    def run(self) -> None:
        while True:
            try:
                response = self.claim()
                for item in response.get("cancel") or []:
                    self.cancel(str(item.get("externalId") or ""))
                jobs = response.get("jobs") or []
                if jobs:
                    for job in jobs:
                        self.run_job(job)
                else:
                    time.sleep(self.poll_seconds)
            except KeyboardInterrupt:
                return
            except Exception as error:
                print(f"[biogenius-agent] {error}", file=sys.stderr)
                time.sleep(self.poll_seconds)


def main() -> int:
    Agent().run()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
