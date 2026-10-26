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
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime
from pathlib import Path
from typing import Any

SAFE_COMPONENT = re.compile(r"^[A-Za-z0-9._-]+$")
JOB_ID_RE = re.compile(r"^job_[A-Za-z0-9._-]+$")
DEFAULT_PIPELINE = "bulk-rnaseq-fastq-v1"
# Heavy SKUs share one yhbatch entry (stage-1 matrices, batch-B NGS tables,
# annotation and spatial statistics, Perturb-seq, and batch-E signature / interval tables).
# They are not claimed unless listed in BIOGENIUS_AGENT_PIPELINES; the map only
# stops "pipeline is not installed" once an operator allowlists them.
HEAVY_RUN_TASK_PIPELINES = (
    "scrna-seq-v1",
    "proteomics-v1",
    "multiomics-grn-v1",
    "cell-comm-v1",
    "flow-cyto-v1",
    "trajectory-v1",
    "bulk-bridge-v1",
    "chipseq-v1",
    "atac-bulk-v1",
    "mirna-seq-v1",
    "methylation-v1",
    "sc-annotation-v1",
    "sc-batch-v1",
    "spatial-tx-v1",
    "spatial-neighbors-v1",
    "spatial-stats-v1",
    "spatial-domains-v1",
    "spatial-comm-v1",
    "perturb-seq-v1",
    "spatial-deconv-v1",
    "cancer-cnv-v1",
    "enhancer-gene-v1",
    "chromatin-state-v1",
    "infercnv-v1",
    "hic-v1",
    "scatac-multiome-v1",
    "longread-v1",
    "gwas-v1",
    "wgs-v1",
    "wes-v1",
    "plot-pro-v1",
    "enrichment-v1",
    "enzyme-kinetics-v1",
    "glycoengineering-v1",
    "molbio-clone-v1",
    "immunology-assay-v1",
    "physiology-v1",
    "tf-motif-v1",
    "crispr-edit-v1",
    "bioengineering-v1",
    "tcr-bcr-v1",
    "metagenome-v1",
    "tumor-mut-pack-v1",
    "bacterial-genome-v1",
    "cell-free-tx-v1",
    "heritability-v1",
    "protocols-lookup-v1",
    "tme-immune-v1",
    "synbio-circuit-v1",
    "lab-liquid-handler-v1",
    "pathology-image-v1",
    "bioimaging-seg-v1",
    "plot-agent-v1",
    "bulk-rnaseq-v1",
    "ngs-analysis-v1",
    "st-agent-v1",
    "spatial-agent-v1",
    "sc-cellagent-v1",
    "tooluniverse-bus-v1",
    "fba-metabolic-v1",
)
TERMINAL = {"completed", "failed", "cancelled"}


def env_list(name: str, default: str = "") -> list[str]:
    return [item.strip() for item in os.environ.get(name, default).split(",") if item.strip()]


def requested_resource(job: dict[str, Any], name: str, default: int, minimum: int, maximum: int) -> int:
    """Validate the approved request; never silently raise or truncate its limits."""
    value = job.get(name, default)
    if type(value) is not int or not minimum <= value <= maximum:
        raise ValueError(f"invalid resource request: {name}")
    return value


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


def parse_iso_time(value: Any) -> float | None:
    """Parse an ISO-8601 (or epoch float) timestamp from a claim payload."""
    if value is None or not str(value).strip():
        return None
    text = str(value).strip()
    try:
        return float(text)
    except ValueError:
        pass
    try:
        if text.endswith("Z"):
            text = text[:-1] + "+00:00"
        return float(datetime.fromisoformat(text).timestamp())
    except ValueError:
        return None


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
        # Artifact delivery: direct base64 upload is allowed only for files at
        # or below this strict bound (mirrors the cloud's
        # BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES). Larger outputs must be
        # published to shared storage and referenced as share:// URIs; without a
        # shared root the agent refuses to report completion.
        self.direct_upload_max_bytes = max(
            64 * 1024,
            int(os.environ.get("BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES", "8388608")),
        )
        shared_root = os.environ.get("BIOGENIUS_SHARED_ARTIFACT_ROOT", "").strip()
        self.shared_artifact_root = Path(shared_root).resolve() if shared_root else None
        self.state_dir = Path(
            os.environ.get("BIOGENIUS_AGENT_STATE_DIR", "") or (self.scratch_root / "agent-state")
        ).resolve()
        # A fast job can leave yhqueue before yhacct accounting settles. Keep
        # polling as "running" for this many consecutive misses before declaring
        # the job truly missing/lost.
        self.max_missing_polls = max(2, int(os.environ.get("BIOGENIUS_MAX_MISSING_POLLS", "6")))
        self.missing_polls = 0
        run_task = Path(
            os.environ.get("BIOGENIUS_SCRIPT_RUN_TASK", "").strip()
            or str(
                Path(os.environ.get("TIANHE_PIPELINE_ROOT", "/vol8/home/hnyy_lc/biogenius-agent"))
                / "pipelines"
                / "tianhe"
                / "run_task.sh"
            )
        )
        self.script_map = {
            DEFAULT_PIPELINE: Path(
                os.environ.get(
                    "BIOGENIUS_SCRIPT_BULK_RNASEQ_FASTQ_V1",
                    "/opt/biogenius/pipelines/submit_rna_seq.yhbatch.sh",
                )
            ).resolve()
        }
        for pipeline in HEAVY_RUN_TASK_PIPELINES:
            self.script_map[pipeline] = run_task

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
            # Machine-readable dry-run markers on EVERY callback so the cloud
            # never mistakes a dry-run terminal for a billable completion.
            "dryRun": self.dry_run,
            "executionMode": "dry_run" if self.dry_run else "live",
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
        """Deliver result files back to the cloud, manifest-first.

        Small files (<= direct_upload_max_bytes) travel as verified base64
        payloads with sha256. Larger files are published to shared storage and
        sent only as share:// references, never as base64 JSON. Any artifact
        that cannot be delivered raises so the caller reports the job as
        failed, never completed.
        """
        manifest = artifact_manifest(out_dir)
        if not manifest:
            return {"jobId": job_id, "manifest": [], "written": [], "referenced": [], "note": "out_dir empty"}
        files: list[dict[str, Any]] = []
        references: list[dict[str, Any]] = []
        ref_by_path: dict[str, str] = {}
        for entry in manifest:
            source = out_dir / entry["path"]
            if entry["sizeBytes"] <= self.direct_upload_max_bytes:
                files.append(
                    {
                        "path": entry["path"],
                        "sizeBytes": entry["sizeBytes"],
                        "sha256": entry["sha256"],
                        "contentBase64": base64.b64encode(source.read_bytes()).decode("ascii"),
                    }
                )
            else:
                ref = self._publish_reference(job_id, entry["path"], source)
                ref_by_path[entry["path"]] = ref
                references.append(
                    {
                        "path": entry["path"],
                        "sizeBytes": entry["sizeBytes"],
                        "sha256": entry["sha256"],
                        "ref": ref,
                    }
                )
                # The manifest must carry the ref too: the control plane's
                # completeness gate treats a manifest entry as covered only if
                # it was written directly or resolved via its own ref field.
                entry["ref"] = ref
        payload: dict[str, Any] = {
            "agentId": self.agent_id,
            "leaseToken": lease_token,
            "manifest": manifest,
            "files": files,
            "references": references,
        }
        response = self.request("POST", f"/api/agents/jobs/{job_id}/upload", payload)

        # The control plane echoes written as path strings and referenced as
        # rich objects ({path, sha256, ref, ...}); accept either shape so the
        # completeness check below compares paths, never dict reprs.
        def delivery_paths(entries: Any) -> set:
            out: set = set()
            for item in entries or []:
                if isinstance(item, dict):
                    if item.get("path"):
                        out.add(str(item["path"]))
                elif item:
                    out.add(str(item))
            return out

        written = delivery_paths(response.get("written"))
        referenced = delivery_paths(response.get("referenced"))
        server_failed = list(response.get("failed") or [])
        if references and "referenced" not in response:
            # Old control planes predate the reference protocol and silently
            # ignore `references`; that must never be mistaken for delivery.
            raise RuntimeError(
                f"cloud ignored {len(references)} shared-storage reference(s); "
                "control plane is too old for the manifest/reference protocol"
            )
        missing = [
            entry["path"]
            for entry in manifest
            if entry["path"] not in written and entry["path"] not in referenced
        ]
        if missing:
            raise RuntimeError(
                "artifact delivery incomplete; cloud out/ missing: " + ", ".join(sorted(missing))
            )
        if server_failed:
            reasons = "; ".join(
                f"{item.get('path')}: {item.get('reason')}" if isinstance(item, dict) else str(item)
                for item in server_failed
            )
            raise RuntimeError(f"artifact upload failed: {reasons}")
        manifest_out = [
            {**entry, **({"ref": ref_by_path[entry["path"]]} if entry["path"] in ref_by_path else {})}
            for entry in manifest
        ]
        return {
            "jobId": job_id,
            "manifest": manifest_out,
            "written": sorted(written),
            "referenced": sorted(referenced),
        }

    # --- durable resume state ------------------------------------------------
    # The cloud only learns a scheduler id from the first "running" callback. A
    # crash between yhbatch success and that callback would otherwise cause a
    # duplicate submit after restart; the state file bridges that window.

    def load_state(self, job_id: str) -> dict[str, Any]:
        try:
            with (self.state_dir / f"{job_id}.json").open("r", encoding="utf-8") as handle:
                data = json.load(handle)
                return data if isinstance(data, dict) else {}
        except (OSError, json.JSONDecodeError):
            return {}

    def save_state(self, job_id: str, **fields: Any) -> dict[str, Any]:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        data = self.load_state(job_id)
        data.update(fields)
        data["updatedAt"] = time.time()
        tmp = self.state_dir / f"{job_id}.tmp"
        with tmp.open("w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, sort_keys=True)
        tmp.replace(self.state_dir / f"{job_id}.json")
        return data

    def drop_state(self, job_id: str) -> None:
        for name in (f"{job_id}.json", f"{job_id}.tmp"):
            try:
                (self.state_dir / name).unlink(missing_ok=True)
            except OSError:
                pass

    def load_cancelled(self) -> set[str]:
        try:
            with (self.state_dir / "cancelled.json").open("r", encoding="utf-8") as handle:
                data = json.load(handle)
                return set(str(x) for x in (data.get("externalIds") or []))
        except (OSError, json.JSONDecodeError):
            return set()

    def record_cancelled(self, external_id: str) -> None:
        self.state_dir.mkdir(parents=True, exist_ok=True)
        known = self.load_cancelled()
        known.add(external_id)
        tmp = self.state_dir / "cancelled.tmp"
        with tmp.open("w", encoding="utf-8") as handle:
            json.dump({"externalIds": sorted(known), "updatedAt": time.time()}, handle, ensure_ascii=False)
        tmp.replace(self.state_dir / "cancelled.json")

    def _decide_external(self, job: dict[str, Any], local_external: str) -> tuple[str, str]:
        """Pick the scheduler external id for a job, resuming when possible.

        Priority: cloud resume payload / scheduler id, then this agent's
        durable local state (covers the crash window before the first "running"
        callback reached the cloud). An empty return means a fresh yhbatch
        submit.
        """
        cloud_external = str(job.get("externalId") or "")
        if bool(job.get("resume")) or cloud_external.startswith("yh-"):
            return cloud_external, "agent resumed existing yh job (cloud externalId)"
        if local_external.startswith("yh-"):
            return local_external, "agent resumed yh job from local state (cloud not yet updated)"
        return "", ""

    def _effective_started_at(
        self, job_id: str, job: dict[str, Any], state: dict[str, Any]
    ) -> float | None:
        """Immutable elapsed baseline for this job.

        Prefers the claim payload's startedAt (set once by the cloud at first
        claim, returned again on resume) and falls back to durable local state;
        otherwise None and the caller seeds it on the first "running" poll.
        """
        return parse_iso_time(job.get("startedAt")) or parse_iso_time(state.get("startedAt"))

    def _publish_reference(self, job_id: str, rel: str, source: Path) -> str:
        """Place an artifact on shared storage and return its share:// ref."""
        if self.shared_artifact_root is None:
            raise RuntimeError(
                f"artifact {rel} is too large for direct upload "
                f"(BIOGENIUS_AGENT_DIRECT_UPLOAD_MAX_BYTES={self.direct_upload_max_bytes}) "
                "and BIOGENIUS_SHARED_ARTIFACT_ROOT is not configured"
            )
        safe_rel = Path(rel)
        if safe_rel.is_absolute() or ".." in safe_rel.parts:
            raise RuntimeError(f"unsafe artifact path for shared storage: {rel}")
        dest = self.shared_artifact_root / self.agent_id / job_id / safe_rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        try:
            if dest.exists() or dest.is_symlink():
                dest.unlink()
            os.link(source, dest)
        except OSError:
            shutil.copy2(source, dest)
        return f"share://{self.agent_id}/{job_id}/{rel}"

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
        copied = 0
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
            # Dereference-copy instead of symlinking: the Tianhe Lustre
            # compute nodes resolve job-dir symlinks as the link itself
            # (reads return the ~55-byte target string), so every staged
            # input must be a real copy of the source bytes.
            shutil.copy2(source_path, target)
            copied += 1
        if copied == 0:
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
        # The claim may echo the operator's pin, but it cannot select another
        # existing script on this host. Check before creating task state or
        # invoking the scheduler, including in dry-run mode.
        claimed_script = job.get("script")
        if claimed_script not in (None, "") and claimed_script != str(script):
            raise ValueError("job script does not match the locally configured pipeline")
        cpus = requested_resource(job, "cpus", 1, 1, self.max_cpus)
        mem_mb = requested_resource(job, "memMb", 512, 512, self.max_mem_mb)
        time_sec = requested_resource(job, "timeSec", 60, 60, self.max_time_sec)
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
        job_id = safe_component(str(job["jobId"]), "job id")
        user_id = safe_component(str(job["userId"]), "user id")
        params = job.get("params") if isinstance(job.get("params"), dict) else {}
        species = str(params.get("species") or os.environ.get("ZS_SPECIES") or "")
        genome_build = str(params.get("genomeBuild") or params.get("build") or os.environ.get("ZS_GENOME_BUILD") or "")
        ref_root = os.environ.get("TIANHE_REF_ROOT") or os.environ.get("ZS_REF_ROOT") or "/vol8/home/hnyy_lc/zhisheng-test/ref"
        code_dir = work_dir / "code"
        code_dir.mkdir(parents=True, exist_ok=True)
        (code_dir / "genome.json").write_text(
            json.dumps(
                {
                    "species": species,
                    "build": genome_build,
                    "genomeBuild": genome_build,
                    "refRoot": ref_root,
                    "manifest": f"{ref_root.rstrip('/')}/{species}/{genome_build}/manifest.json" if species and genome_build else "",
                },
                ensure_ascii=False,
            ),
            encoding="utf-8",
        )
        (code_dir / "task.json").write_text(
            json.dumps({"pipelineId": pipeline, "species": species, "genomeBuild": genome_build}, ensure_ascii=False),
            encoding="utf-8",
        )
        env = {
            **os.environ,
            "ZS_USER_ID": user_id,
            "ZS_JOB_ID": job_id,
            "ZS_CPUS": str(cpus),
            "ZS_MEM_MB": str(mem_mb),
            "ZS_TIME_HMS": format_hms(time_sec),
            "ZS_QUEUE": queue,
            "ZS_SCRATCH_DIR": str(work_dir),
            "ZS_SPECIES": species,
            "ZS_GENOME_BUILD": genome_build,
            "ZS_REF_ROOT": ref_root,
            "ZS_PIPELINE_ID": pipeline,
            "CONTAINER_SIF": os.environ.get("CONTAINER_SIF", ""),
            "REF_DIR": ref_root,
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
                # Scheduler allocation requests are not proof of aggregate
                # enforcement when the site uses task/affinity without cgroups.
                "-t",
                format_hms(time_sec),
                "--mem",
                str(mem_mb),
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
                        "ZS_SPECIES",
                        "ZS_GENOME_BUILD",
                        "ZS_REF_ROOT",
                        "ZS_PIPELINE_ID",
                        "CONTAINER_SIF",
                        "REF_DIR",
                        # Pipeline tool overrides (absolute paths deployed under
                        # the scratch QC dir); empty when unset, and the batch
                        # script treats empty as "use the default".
                        "FASTP",
                        "FASTQC",
                        "BIOGENIUS_QC_PYTHON",
                        "BIOGENIUS_QC_HELPER",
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
                ref_root,                           # $9 ref root, not a single species index
                species,                            # $10
                genome_build,                       # $11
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
        # Only rows carrying this job id describe its state; scanning the whole
        # table would let other jobs' rows (or headers) match the state regex.
        rows = "\n".join(line for line in text.splitlines() if cluster_id in line)
        # Rows use a compact State token, terminal (COMPLETED/CD, FAILED/F,
        # CANCELLED/CA) or live (RUNNING/R, PENDING/PD).
        state_match = re.search(
            r"\b(COMPLETED|CD|DONE|RUNNING|R|PENDING|PD|FAILED|FAIL|CANCELLED|CANCELED|CA)\b",
            rows,
            re.IGNORECASE,
        )
        if state_match:
            state = state_match.group(0).upper()
            self.missing_polls = 0
            if state in {"RUNNING", "R", "PENDING", "PD"}:
                return "running", rows.strip()[-2000:]
            if state in {"COMPLETED", "CD", "DONE"}:
                # ExitCode column like "0:0" indicates success; non-zero exit is a failed run.
                exit_match = re.search(r"\b([1-9][0-9]*):[0-9]+\b", rows)
                if exit_match:
                    return "failed", rows.strip()[-2000:]
                return "completed", rows.strip()[-2000:]
            if state in {"CANCELLED", "CANCELED", "CA"}:
                return "cancelled", rows.strip()[-2000:]
            return "failed", rows.strip()[-2000:]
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
        state = self.load_state(job_id)
        try:
            self.prepare_inputs(job, work_dir)
            # Restart-safe resume: claim payload carries the scheduler external
            # id for jobs this agent already submitted; durable local state
            # covers the crash window before the first "running" callback.
            external_id, log_tail = self._decide_external(job, str(state.get("externalId") or ""))
            if external_id:
                state = self.save_state(job_id, externalId=external_id)
            else:
                external_id, log_tail = self.submit(job, work_dir)
                state = self.save_state(job_id, externalId=external_id)
            self.callback(job_id, lease, "running", external_id=external_id, log_tail=log_tail)

            started_at = self._effective_started_at(job_id, job, state)
            while True:
                status, scheduler_log = self.scheduler_status(external_id)
                if status == "running" and started_at is None:
                    started_at = time.time()
                    state = self.save_state(job_id, startedAt=started_at)
                elapsed = max(1, int(time.time() - started_at)) if started_at else 1
                if status in TERMINAL:
                    artifacts = None
                    if status == "completed":
                        # Upload before the terminal callback so the lease is
                        # still valid. Any delivery failure raises and the job
                        # is reported "failed" with the audited error instead
                        # of a false "completed".
                        delivery = self.upload_artifacts(job_id, lease, work_dir / "out")
                        artifacts = delivery.get("manifest")
                    self.callback(
                        job_id,
                        lease,
                        status,
                        external_id=external_id,
                        elapsed_sec=elapsed,
                        log_tail=scheduler_log,
                        artifacts=artifacts,
                    )
                    self.drop_state(job_id)
                    return
                self.callback(job_id, lease, status, external_id=external_id, elapsed_sec=elapsed, log_tail=scheduler_log)
                time.sleep(self.poll_seconds)
        except Exception as error:
            message = str(error)
            print(f"[biogenius-agent] job {job_id} failed: {message}", file=sys.stderr)
            try:
                self.callback(
                    job_id,
                    lease,
                    "failed",
                    external_id=str(state.get("externalId") or ""),
                    log_tail=message,
                )
            except Exception:
                pass
            # Keep the state file: the yhbatch job may still be alive and must
            # be resumed (never re-submitted) after a restart.

    def run(self) -> None:
        cancelled = self.load_cancelled()
        while True:
            try:
                response = self.claim()
                for item in response.get("cancel") or []:
                    external_id = str(item.get("externalId") or "")
                    # The cancel list is returned on every claim; dedupe so a
                    # scheduler job is yhcancelled at most once (idempotent).
                    if external_id and external_id not in cancelled:
                        self.cancel(external_id)
                        cancelled.add(external_id)
                        self.record_cancelled(external_id)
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
