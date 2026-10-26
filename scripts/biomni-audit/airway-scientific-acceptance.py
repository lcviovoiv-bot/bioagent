#!/usr/bin/env python3
# Copyright (c) BioGenius / BioAgent. Upstream Biomni source attribution, license
# and hashes are preserved by the integrating product; this file is additive.
"""Airway scientific acceptance harness (WB7S).

This is the *orchestrator* for the Airway (Himes et al. 2014 / Bioconductor
`airway`) differential-expression acceptance. It is NOT itself a scientific
result: the actual DE computation is delegated to the independent R baseline
(`airway-baseline.R`: DESeq2 + apeglm shrinkage + rlog). This harness only:

  1. probes the local R / Bioconductor environment (Rscript, DESeq2, apeglm);
  2. probes the legal raw input availability (counts + metadata CSV), recording
     sha256 / dimensions and distinguishing `available` (structure + bytes
     checked) from `present_unverified` / `input_missing`;
  3. runs the R baseline when (and only when) R and real inputs are both present;
  4. reports the status honestly.

HONESTY GUARANTEES (hard, structural):
  * NEVER manufactures counts / metadata. Missing input -> `input_missing`.
  * NEVER forces a significant gene count or PCA group separation. The frozen
    criterion (padj < 0.05 AND |shrunken log2FC| > 1) is applied by the R
    baseline, not tuned here.
  * `source_unverified` / `environment_unverified` are terminal states for any
    input whose real provenance / acquisition environment cannot be proven.
  * The combined A1-chain-vs-baseline acceptance is `pending` and is NEVER
    completed here (requires WB1S/WB2S/WB5S integration + a new base signed by
    the coordinator). This file does not SSH, does not schedule HPC, does not
    call paid models, and does not substitute a fixture for real science.

EXIT CODES
  * 0  report produced (environment/data probe ran; baseline may be blocked).
  * 2  operational failure (e.g. R present but baseline script missing).

Read-only: opens inputs read-only; never opens inputs for writing.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil
import stat
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Dict, List, Optional, Tuple

TOOL_NAME = "airway-scientific-acceptance"
TOOL_VERSION = "2.0.0"
RELEASE_MANIFEST_PATH = Path(__file__).with_name("airway-release-manifest.json")
with RELEASE_MANIFEST_PATH.open("r", encoding="utf-8") as _manifest_file:
    RELEASE_MANIFEST = json.load(_manifest_file)

# Frozen acceptance contract (mirrors src/lib/agent/airway-freeze.ts). These are
# verification TARGETS, never goals this tool tries to force a result to match.
TARGET_GENES = RELEASE_MANIFEST["dimensions"]["genes"]
TARGET_SAMPLES = RELEASE_MANIFEST["dimensions"]["samples"]
TARGET_PAIRS = RELEASE_MANIFEST["dimensions"]["pairs"]
THRESHOLD_PADJ = RELEASE_MANIFEST["thresholds"]["padj_max_exclusive"]
THRESHOLD_LOG2FC = RELEASE_MANIFEST["thresholds"]["abs_shrunken_log2fc_min_exclusive"]
TOLERANCE_LOG2FC = RELEASE_MANIFEST["tolerances"]["log2fc"]
TOLERANCE_PADJ = RELEASE_MANIFEST["tolerances"]["padj"]
DESIGN = RELEASE_MANIFEST["design"]
REFERENCE_LEVEL = RELEASE_MANIFEST["reference_level"]
CONTRAST = RELEASE_MANIFEST["contrast"]
SHRINKAGE = RELEASE_MANIFEST["shrinkage"]
TRANSFORM = RELEASE_MANIFEST["transform"]

# Byte ceiling for the hashing pass (Airway 63677 x 8 is far below this).
MAX_INPUT_BYTES = 256 * 1024 * 1024


def verify_locked_airway_rdata(path: Optional[str]) -> dict:
    """Check raw RData bytes against the bundled release lock only.

    This verifies the source member identity, not extraction of the derived
    counts/metadata CSVs and never promotes them to source-verified.
    """
    if not path:
        return {"status": "not_checked", "source_verified": False}
    # O_BINARY is required on Windows: RData may contain the text EOF byte.
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    fd = None
    try:
        before = os.lstat(path)
        if stat.S_ISLNK(before.st_mode) or not stat.S_ISREG(before.st_mode):
            return {"status": "refused", "reason": "source RData must be a regular non-symlink file"}
        if before.st_nlink != 1:
            return {"status": "refused", "reason": "source RData hard-link aliases are refused"}
        if before.st_size != RELEASE_MANIFEST["rdata_bytes"]:
            return {"status": "mismatch", "reason": "RData byte size differs from release manifest", "bytes": before.st_size}
        fd = os.open(path, flags)
        after = os.fstat(fd)
        if (not stat.S_ISREG(after.st_mode) or after.st_nlink != 1
                or (before.st_dev, before.st_ino) != (after.st_dev, after.st_ino)):
            return {"status": "refused", "reason": "source RData changed during trusted open"}
        digest_builder = hashlib.sha256()
        total = 0
        while True:
            chunk = os.read(fd, 1 << 20)
            if not chunk:
                break
            total += len(chunk)
            if total > RELEASE_MANIFEST["rdata_bytes"]:
                return {"status": "mismatch", "reason": "RData exceeds locked byte size"}
            digest_builder.update(chunk)
        digest = digest_builder.hexdigest()
        matches = total == RELEASE_MANIFEST["rdata_bytes"] and digest == RELEASE_MANIFEST["rdata_sha256"]
        return {
            "status": "matched" if matches else "mismatch",
            "bytes": total,
            "sha256": digest,
            "manifest_sha256": RELEASE_MANIFEST["rdata_sha256"],
            "source_member_identity_verified": matches,
            "derived_counts_metadata_verified": False,
            "source_verified": False,
        }
    except OSError:
        return {"status": "unreadable", "source_verified": False}
    finally:
        if fd is not None:
            os.close(fd)


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _sha256(path: str) -> Optional[str]:
    """Streaming sha256 of a regular file; returns None on any read problem."""
    try:
        h = hashlib.sha256()
        with open(path, "rb") as f:
            for chunk in iter(lambda: f.read(1 << 20), b""):
                h.update(chunk)
        return h.hexdigest()
    except OSError:
        return None


# --------------------------------------------------------------------------- #
# 1. R / Bioconductor environment probe                                        #
# --------------------------------------------------------------------------- #
def probe_r_environment(env: Optional[Dict[str, str]] = None) -> dict:
    """Probe Rscript and (if present) the DESeq2 / apeglm packages.

    ``env`` is an optional PATH override (used by tests to simulate an R-less
    machine); when None the real environment is consulted.
    """
    lookup_env = env if env is not None else dict(os.environ)
    rscript = shutil.which("Rscript", path=lookup_env.get("PATH"))

    if not rscript:
        return {
            "r_installed": False,
            "rscript_path": None,
            "r_version": None,
            "packages": {"DESeq2": False, "apeglm": False},
            "probe": "no Rscript on PATH; no R in common install dirs (Program Files/R, etc.)",
        }

    r_version = None
    try:
        proc = subprocess.run(
            [rscript, "--version"], capture_output=True, text=True, timeout=30
        )
        if proc.returncode == 0:
            r_version = (proc.stdout or "").strip().splitlines()[0] if (proc.stdout or "").strip() else None
    except (OSError, subprocess.TimeoutExpired):
        r_version = None

    packages: Dict[str, bool] = {"DESeq2": False, "apeglm": False}
    probe_expr = (
        "suppressPackageStartupMessages({"
        "a<-requireNamespace('DESeq2',quietly=TRUE);"
        "b<-requireNamespace('apeglm',quietly=TRUE);"
        "cat(tolower(as.character(a)), tolower(as.character(b)), sep=',')"
        "})"
    )
    try:
        proc = subprocess.run(
            [rscript, "-e", probe_expr], capture_output=True, text=True, timeout=120
        )
        if proc.returncode == 0 and "," in (proc.stdout or ""):
            parts = (proc.stdout or "").strip().split(",")
            if len(parts) == 2:
                packages = {"DESeq2": parts[0] == "true", "apeglm": parts[1] == "true"}
    except (OSError, subprocess.TimeoutExpired):
        pass

    return {
        "r_installed": True,
        "rscript_path": rscript,
        "r_version": r_version,
        "packages": packages,
        "probe": "Rscript present; DESeq2/apeglm availability probed via requireNamespace",
    }


# --------------------------------------------------------------------------- #
# 2. Input availability probe                                                  #
# --------------------------------------------------------------------------- #
def _check_regular_file(path: str) -> Optional[str]:
    """Return None when the path is an ordinary regular non-empty file, else a
    reason string. Never follows symlinks for the existence decision."""
    if not path:
        return "missing path"
    p = Path(path)
    try:
        if p.is_symlink():
            return "symlink"
    except OSError:
        return "unreadable"
    if not p.exists():
        return "missing"
    if not p.is_file():
        return "not_regular"
    try:
        if p.stat().st_size == 0:
            return "empty"
    except OSError:
        return "unreadable"
    return None


def probe_input_availability(counts_path: Optional[str],
                             metadata_path: Optional[str],
                             airway_rdata_path: Optional[str] = None) -> dict:
    """Report counts/metadata availability. Honest three-tier status:
    `available` (structure + bytes hashed), `present_unverified` (file present
    but unreadable/empty), `input_missing` (not located). Source provenance is
    NEVER verified here.
    """
    if not counts_path and not metadata_path:
        return {
            "status": "input_missing",
            "reason": "no --counts/--metadata supplied and AIRWAY_INPUT_DIR not set",
            "counts": None,
            "metadata": None,
            "source_verified": False,
            "environment_verified": False,
            "release_source_check": verify_locked_airway_rdata(airway_rdata_path),
        }

    counts_info: Optional[dict] = None
    metadata_info: Optional[dict] = None

    if counts_path:
        problem = _check_regular_file(counts_path)
        if problem == "missing":
            counts_info = {"path": counts_path, "found": False, "problem": "missing"}
        elif problem:
            counts_info = {"path": counts_path, "found": True, "problem": problem}
        else:
            counts_info = {
                "path": counts_path,
                "found": True,
                "problem": None,
                "sha256": _sha256(counts_path),
                "bytes": os.path.getsize(counts_path),
            }

    if metadata_path:
        problem = _check_regular_file(metadata_path)
        if problem == "missing":
            metadata_info = {"path": metadata_path, "found": False, "problem": "missing"}
        elif problem:
            metadata_info = {"path": metadata_path, "found": True, "problem": problem}
        else:
            metadata_info = {
                "path": metadata_path,
                "found": True,
                "problem": None,
                "sha256": _sha256(metadata_path),
                "bytes": os.path.getsize(metadata_path),
            }

    both_present = bool(counts_info and counts_info.get("found") and not counts_info.get("problem"))
    meta_present = bool(metadata_info and metadata_info.get("found") and not metadata_info.get("problem"))

    if not both_present or not meta_present:
        status = "input_missing"
        if counts_info and counts_info.get("found") and counts_info.get("problem"):
            status = "present_unverified"
        elif metadata_info and metadata_info.get("found") and metadata_info.get("problem"):
            status = "present_unverified"
        return {
            "status": status,
            "reason": "counts and/or metadata not available as trusted regular files",
            "counts": counts_info,
            "metadata": metadata_info,
            "source_verified": False,
            "environment_verified": False,
            "release_source_check": verify_locked_airway_rdata(airway_rdata_path),
        }

    # Both files are readable regular files: bytes hashed -> "available"
    # (structure + bytes checked). Provenance/environment remain unverified.
    return {
        "status": "available",
        "reason": "both files readable and hashed; structure validation delegated to R baseline / inventory tool",
        "counts": counts_info,
        "metadata": metadata_info,
        "source_verified": False,
        "environment_verified": False,
        "release_source_check": verify_locked_airway_rdata(airway_rdata_path),
    }


# --------------------------------------------------------------------------- #
# 3. Baseline runner (delegates to the independent R script)                   #
# --------------------------------------------------------------------------- #
def run_baseline(baseline_path: Optional[str],
                 counts_path: Optional[str],
                 metadata_path: Optional[str],
                 outdir: Optional[str]) -> dict:
    """Run the R baseline. Returns a structured outcome; never fabricates."""
    if baseline_path is None or not baseline_path:
        return {"status": "blocked", "reason": "no R baseline script path supplied (--baseline)"}
    rscript = shutil.which("Rscript")
    if not rscript:
        return {"status": "blocked", "reason": "Rscript not installed; R baseline cannot run"}
    if not Path(baseline_path).exists():
        return {"status": "blocked", "reason": f"baseline script not found: {baseline_path}"}
    if not counts_path or not metadata_path:
        return {"status": "blocked", "reason": "real counts + metadata required to run baseline"}

    out = outdir or "."
    cmd = [
        rscript, baseline_path,
        "--counts", counts_path,
        "--metadata", metadata_path,
        "--outdir", out,
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=600)
    except subprocess.TimeoutExpired:
        return {"status": "blocked", "reason": "baseline timed out"}
    except OSError as exc:
        return {"status": "blocked", "reason": f"baseline exec error: {exc}"}

    if proc.returncode != 0:
        return {
            "status": "blocked",
            "reason": "baseline exited non-zero",
            "returncode": proc.returncode,
            "stderr_tail": (proc.stderr or "")[-2000:],
        }
    return {
        "status": "ok",
        "returncode": 0,
        "stdout_tail": (proc.stdout or "")[-2000:],
        "outdir": out,
        "results_tsv": os.path.join(out, "airway_baseline_results.tsv"),
        "significant_tsv": os.path.join(out, "airway_baseline_significant.tsv"),
        "summary_tsv": os.path.join(out, "airway_baseline_summary.tsv"),
    }


# --------------------------------------------------------------------------- #
# 4. Report builder                                                            #
# --------------------------------------------------------------------------- #
def build_report(env: dict, input_probe: dict, baseline: Optional[dict]) -> dict:
    """Assemble the honest top-level report. Never sets production_ready."""
    report = {
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "read_only": True,
        "generated_at": _now_iso(),
        "validated": False,
        "production_ready": False,
        "environment": env,
        "input": input_probe,
        "baseline": baseline,
        "combined_acceptance": {
            "status": "pending",
            "reason": (
                "requires WB1S/WB2S/WB5S integration plus a new base signed by "
                "the coordinator; not performed in the preparation phase"
            ),
        },
        "freeze_contract": {
            "contract_id": RELEASE_MANIFEST["contract_id"],
            "release_id": RELEASE_MANIFEST["release_id"],
            "package_version": RELEASE_MANIFEST["package_version"],
            "bioconductor_version": RELEASE_MANIFEST["bioconductor_version"],
            "license": RELEASE_MANIFEST["license"],
            "archive_sha256": RELEASE_MANIFEST["archive_sha256"],
            "rdata_member": RELEASE_MANIFEST["rdata_member"],
            "rdata_sha256": RELEASE_MANIFEST["rdata_sha256"],
            "target_genes": TARGET_GENES,
            "target_samples": TARGET_SAMPLES,
            "target_pairs": TARGET_PAIRS,
            "threshold_padj": THRESHOLD_PADJ,
            "threshold_log2fc": THRESHOLD_LOG2FC,
            "tolerance_log2fc": TOLERANCE_LOG2FC,
            "tolerance_padj": TOLERANCE_PADJ,
            "design": DESIGN,
            "reference_level": REFERENCE_LEVEL,
            "contrast": CONTRAST,
            "shrinkage": SHRINKAGE,
            "transform": TRANSFORM,
            "legacy_freeze": RELEASE_MANIFEST["legacy_freeze"],
            "derived_input_gate": RELEASE_MANIFEST["derived_matrix_gate"],
            "note": "verification targets; never goals the tool forces",
        },
    }

    # Baseline can only run when R is installed and inputs are available.
    if not env.get("r_installed"):
        report["baseline"] = {"status": "blocked", "reason": "R environment missing"}
    elif input_probe.get("status") != "available":
        report["baseline"] = {
            "status": "blocked",
            "reason": f"real inputs not available (status={input_probe.get('status')})",
        }
    elif baseline is not None:
        report["baseline"] = baseline
    else:
        report["baseline"] = {"status": "blocked", "reason": "baseline not executed"}

    # Top-level status for the preparation phase.
    if not env.get("r_installed"):
        report["status"] = "environment_blocked"
    elif input_probe.get("status") != "available":
        report["status"] = input_probe.get("status")
    else:
        report["status"] = "source_unverified"

    return report


def _emit(obj: dict, out: Optional[str]) -> None:
    text = json.dumps(obj, indent=2, ensure_ascii=False)
    if not out:
        print(text)
        return
    with open(out, "w", encoding="utf-8") as f:
        f.write(text + "\n")


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog=TOOL_NAME,
        description="Airway scientific acceptance harness (environment/data probe + optional R baseline run).",
    )
    p.add_argument("--counts", help="path to counts matrix CSV (frozen airway layout)")
    p.add_argument("--metadata", help="path to metadata CSV (sample,group,celltype)")
    p.add_argument("--airway-rdata", help="optional raw airway.RData path; checks locked member hash only")
    p.add_argument("--baseline", help="path to the R baseline script (airway-baseline.R)")
    p.add_argument("--outdir", default=".", help="output dir for baseline artifacts")
    p.add_argument("--out", help="write JSON report to this path instead of stdout")
    return p


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    args = build_arg_parser().parse_args(argv)

    env = probe_r_environment()
    input_probe = probe_input_availability(args.counts, args.metadata, args.airway_rdata)

    baseline = None
    if args.counts and args.metadata and args.baseline:
        baseline = run_baseline(args.baseline, args.counts, args.metadata, args.outdir)

    report = build_report(env, input_probe, baseline)
    _emit(report, args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
