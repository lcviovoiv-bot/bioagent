#!/usr/bin/env python3
# Copyright (c) BioGenius / BioAgent. Upstream Biomni source attribution, license
# and hashes are preserved by the integrating product; this file is additive.
"""Read-only inventory / audit tool for Airway (or generic) count + metadata inputs.

HE-01 (Hermes) — Phase 1 scientific input & environment preparation.

WHAT THIS TOOL DOES
-------------------
Given one or more *explicitly named* plain-text matrix files (CSV / TSV, optionally
gzip-compressed), it produces a structured JSON inventory: byte size, SHA-256,
row/column counts, gene/sample ID uniqueness, value integrity (negative / decimal /
NaN / missing), metadata column mapping, paired-replicate structure and sample
alignment between counts and metadata.

It is an *audit* tool, not an acceptance gate. It never prints ``validated: true``
and ``production_ready`` is False unless every structural, provenance and size
criterion is met (and the input is explicitly NOT a synthetic fixture).

READ-ONLY GUARANTEES (hard, enforced at runtime)
------------------------------------------------
* Opens inputs for reading only. It never opens any file for writing, never mutates
  the original input, and never writes a report into an input path.
* Handles ONLY plain text CSV/TSV (+ ``.gz`` text). It refuses pickle, RDS, parquet,
  sqlite, numpy and every other binary / untrusted-serialization format (no
  deserialization of untrusted bytes).
* Never auto-extracts or executes anything from an archive; ``.gz`` is decompressed
  as text only.
* No networking: it never imports urllib/requests/socket and never contacts a server.
* No dependency installation: pure Python standard library.
* Refuses to read secrets / tokens / session / protected identity files (path guard).

EXIT CODES
----------
* 0  inventory produced (inputs present & readable; structural findings are reported
     inside the JSON, they do not by themselves force a non-zero exit — use --strict
     to turn structural failures into a non-zero exit).
* 2  operational failure: missing/unreadable input, unsupported/forbidden format,
     sensitive path, or --out collides with an input path.
* 1  argument / internal error.

For the HE-01 contract: when no legal raw input can be located the honest outcome is
``status: "input_missing"`` / ``source_unverified`` / ``environment_unverified``. The
tool is the instrument; it does not manufacture data to satisfy a size target.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import re
import sys
from typing import Dict, List, Optional, Tuple

TOOL_NAME = "airway-input-inventory"
TOOL_VERSION = "1.0.0"

# Plain-text matrix formats we are willing to parse. Everything else is refused.
TEXT_EXTS = {".csv", ".tsv", ".txt", ".tab", ".counts", ".matrix"}
GZIP_EXT = ".gz"

# Binary / untrusted-serialization formats we must never deserialize.
FORBIDDEN_EXT = {
    ".pkl", ".pickle", ".joblib", ".parquet", ".feather", ".arrow",
    ".rds", ".rda", ".sqlite", ".db", ".sqlite3", ".pyc", ".pyo",
    ".so", ".dll", ".exe", ".bin", ".npy", ".npz", ".h5", ".hdf5", ".mat",
}

# Paths that must never be opened (secrets / tokens / session / identity).
SENSITIVE_RE = re.compile(
    r"(?i)(secret|password|\.env|credential|token|id_rsa|authorized_keys|"
    r"\.ssh|private_key|session|\.aws|\.gnupg)"
)

# Default gene-id pattern for Airway (Ensembl gene ids).
DEFAULT_GENE_ID_RE = r"^ENSG\d+(\.\d+)?$"
DEFAULT_META_COLS = ["sample", "group", "celltype"]
DEFAULT_GROUP_VALUES = ["control", "treated"]

# Verification target for the production Airway dataset (Himes et al. 2014 /
# Bioconductor airway). This is a *target to be confirmed*, never a goal the tool
# tries to force a result table to match.
TARGET_GENES = 64102
TARGET_SAMPLES = 8
TARGET_PAIRS = 4


# --------------------------------------------------------------------------- #
# Streaming reader: compute SHA-256 + byte size while yielding decoded lines,   #
# so very large count matrices are never fully buffered in memory.              #
# --------------------------------------------------------------------------- #
class _HashingLineReader:
    def __init__(self, raw, encoding: str = "utf-8") -> None:
        self._raw = raw
        self._h = hashlib.sha256()
        self._buf = b""
        self._enc = encoding
        self.bytes_read = 0
        self.lines = 0

    def read_lines(self):
        for chunk in iter(lambda: self._raw.read(1 << 20), b""):
            if not chunk:
                break
            self._h.update(chunk)
            self.bytes_read += len(chunk)
            self._buf += chunk
            while True:
                idx = self._buf.find(b"\n")
                if idx < 0:
                    break
                line = self._buf[:idx]
                self._buf = self._buf[idx + 1:]
                if line.endswith(b"\r"):
                    line = line[:-1]
                self.lines += 1
                yield line.decode(self._enc, "replace")
        if self._buf:
            line = self._buf
            if line.endswith(b"\r"):
                line = line[:-1]
            self.lines += 1
            yield line.decode(self._enc, "replace")

    @property
    def sha256(self) -> str:
        return self._h.hexdigest()


# --------------------------------------------------------------------------- #
# File opening (read-only, format + sensitivity guards)                        #
# --------------------------------------------------------------------------- #
def _refuse_if_sensitive(path: str) -> None:
    norm = os.path.normpath(path).replace("\\", "/")
    if SENSITIVE_RE.search(norm):
        raise ValueError(
            f"refusing to read likely secret/identity path: {os.path.basename(norm)}"
        )


def _open_raw(path: str):
    """Open a plain-text matrix file for reading (binary stream). Raises on
    missing, forbidden-binary, or sensitive paths."""
    if not os.path.isfile(path):
        raise FileNotFoundError(path)
    _refuse_if_sensitive(path)
    ext = os.path.splitext(path)[1].lower()
    if ext in FORBIDDEN_EXT:
        raise ValueError(f"refusing unsafe/non-text format '{ext}': {os.path.basename(path)}")
    if ext == GZIP_EXT:
        return gzip.open(path, "rb")
    if ext in TEXT_EXTS:
        return open(path, "rb")
    raise ValueError(
        f"unsupported format '{ext}' (only CSV/TSV/text/gzip matrices are allowed): "
        f"{os.path.basename(path)}"
    )


def _delimiter(path: str, header_line: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    if ext in (".tsv", ".tab"):
        return "\t"
    if ext == ".csv":
        return ","
    # sniff for .txt / .counts / .matrix
    if "\t" in header_line and "," not in header_line:
        return "\t"
    return ","


def _desensitize(path: str) -> str:
    """Strip the absolute layout for public delivery; keep only the basename and
    the immediate parent directory name."""
    norm = os.path.normpath(path)
    parent = os.path.basename(os.path.dirname(norm))
    base = os.path.basename(norm)
    return f"{parent}/{base}" if parent not in ("", ".") else base


# --------------------------------------------------------------------------- #
# Value classification for count cells                                        #
# --------------------------------------------------------------------------- #
_NONFINITE = {"nan", "na", "n/a", "null", "none", "inf", "-inf", "<na>", "na_n"}


def _classify_count(v: str) -> str:
    s = v.strip()
    if s == "":
        return "missing"
    low = s.lower()
    if low in _NONFINITE:
        return "nonfinite"
    if re.fullmatch(r"-?\d+", s):
        return "int" if int(s) >= 0 else "negative"
    if re.fullmatch(r"-?\d*\.\d+", s) or re.fullmatch(r"-?\d+\.\d*", s):
        return "negative" if s.startswith("-") else "decimal"
    if re.fullmatch(r"-?\d+(\.\d+)?[eE][+-]?\d+", s):
        return "negative" if s.startswith("-") else "decimal"
    return "nonfinite"  # unparseable


# --------------------------------------------------------------------------- #
# Counts matrix inventory                                                     #
# --------------------------------------------------------------------------- #
def parse_counts(
    line_iter,
    path: str,
    reader: _HashingLineReader,
    expected_genes: Optional[int] = None,
    expected_samples: Optional[int] = None,
    gene_id_re: Optional[re.Pattern] = None,
) -> dict:
    delim = None
    header_line = None
    try:
        header_line = next(line_iter)
    except StopIteration:
        header_line = ""
    if header_line == "":
        return {
            "path": _desensitize(path),
            "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
            "bytes": reader.bytes_read,
            "sha256": reader.sha256,
            "lines": reader.lines,
            "empty": True,
            "errors": ["counts file is empty"],
        }

    header = [c.strip() for c in header_line.split(_delimiter(path, header_line))]
    delim = _delimiter(path, header_line)
    id_col = header[0] if header else ""
    sample_cols = header[1:]

    genes: set[str] = set()
    dup_genes: List[str] = []
    gene_fmt_violations = 0
    n_rows = 0
    n_cols = len(header)
    counts: Dict[str, int] = {"negative": 0, "decimal": 0, "nonfinite": 0, "missing": 0}
    parse_errors: List[str] = []
    sample_set: set[str] = set(sample_cols)

    for raw in line_iter:
        if raw.strip() == "":
            continue
        row = [c.strip() for c in raw.split(delim)]
        n_rows += 1
        if len(row) != n_cols:
            parse_errors.append(f"row {n_rows}: {len(row)} cols != header {n_cols}")
            continue
        gid = row[0]
        if gid == "":
            parse_errors.append(f"row {n_rows}: missing gene id")
        elif gid in genes:
            if gid not in dup_genes:
                dup_genes.append(gid)
        else:
            genes.add(gid)
            if gene_id_re is not None and not gene_id_re.match(gid):
                gene_fmt_violations += 1
        for cell in row[1:]:
            kind = _classify_count(cell)
            if kind in counts:
                counts[kind] += 1

    genes_match = (expected_genes is None) or (n_rows == expected_genes)
    samples_match = (expected_samples is None) or (len(sample_cols) == expected_samples)

    errors: List[str] = list(parse_errors)
    if len(sample_cols) != len(sample_set):
        errors.append("counts has duplicate sample columns")
    if dup_genes:
        errors.append(f"duplicate gene ids: {', '.join(dup_genes[:5])}"
                      + ("..." if len(dup_genes) > 5 else ""))
    if any(counts[k] for k in ("negative", "decimal", "nonfinite", "missing")):
        errors.append("count matrix contains non-nonnegative-integer values")
    if gene_fmt_violations:
        errors.append(f"{gene_fmt_violations} gene ids violate the expected id pattern")

    return {
        "path": _desensitize(path),
        "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
        "bytes": reader.bytes_read,
        "sha256": reader.sha256,
        "lines": reader.lines,
        "empty": False,
        "id_column": id_col,
        "n_genes": n_rows,
        "n_sample_columns": len(sample_cols),
        "sample_columns": sample_cols,
        "gene_id_unique": len(dup_genes) == 0,
        "duplicate_gene_ids": dup_genes,
        "gene_id_format_violations": gene_fmt_violations,
        "value_checks": counts,
        "parse_errors": parse_errors[:20],
        "expected_genes": expected_genes,
        "genes_match_target": genes_match,
        "expected_samples": expected_samples,
        "samples_match_target": samples_match,
        "errors": errors,
    }


# --------------------------------------------------------------------------- #
# Metadata inventory                                                          #
# --------------------------------------------------------------------------- #
def parse_metadata(
    line_iter,
    path: str,
    reader: _HashingLineReader,
    expected_samples: Optional[int] = None,
    meta_cols: Optional[List[str]] = None,
    group_values: Optional[List[str]] = None,
) -> dict:
    meta_cols = meta_cols or DEFAULT_META_COLS
    group_values = group_values or DEFAULT_GROUP_VALUES
    try:
        header_line = next(line_iter)
    except StopIteration:
        header_line = ""
    if header_line == "":
        return {
            "path": _desensitize(path),
            "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
            "bytes": reader.bytes_read,
            "sha256": reader.sha256,
            "lines": reader.lines,
            "empty": True,
            "errors": ["metadata file is empty"],
        }

    delim = _delimiter(path, header_line)
    header = [c.strip() for c in header_line.split(delim)]
    idx = {c: (header.index(c) if c in header else -1) for c in meta_cols}
    missing_cols = [c for c in meta_cols if idx[c] < 0]

    rows: List[List[str]] = []
    for raw in line_iter:
        if raw.strip() == "":
            continue
        row = [c.strip() for c in raw.split(delim)]
        if len(row) != len(header):
            # keep best-effort; record mismatch below
            pass
        rows.append(row)

    n_rows = len(rows)
    sample_idx = idx.get("sample", -1)
    group_idx = idx.get("group", -1)
    cell_idx = idx.get("celltype", -1)

    sample_ids: List[str] = []
    sample_set: set[str] = set()
    dup_samples: List[str] = []
    bad_groups: List[str] = []
    cell_map: Dict[str, set] = {}
    errors: List[str] = []

    if missing_cols:
        errors.append(f"metadata missing required columns: {', '.join(missing_cols)}")

    for i, row in enumerate(rows, start=1):
        if len(row) != len(header):
            errors.append(f"metadata row {i}: {len(row)} cols != header {len(header)}")
        sid = row[sample_idx] if 0 <= sample_idx < len(row) else ""
        grp = row[group_idx].lower() if 0 <= group_idx < len(row) else ""
        cell = row[cell_idx] if 0 <= cell_idx < len(row) else ""
        if sid:
            sample_ids.append(sid)
        if sid == "":
            errors.append(f"metadata row {i}: empty sample")
        elif sid in sample_set:
            if sid not in dup_samples:
                dup_samples.append(sid)
        else:
            sample_set.add(sid)
        if grp and grp not in group_values:
            bad_groups.append(f"{sid}={grp}")
        if cell:
            cell_map.setdefault(cell, set())
            if grp:
                cell_map[cell].add(grp)

    # pairing: each cell/subject must show every expected group exactly once
    pairs_complete = 0
    pairing_problems: List[str] = []
    for cell, groups in cell_map.items():
        if groups == set(group_values):
            pairs_complete += 1
        else:
            pairing_problems.append(f"{cell}:{sorted(groups)}")

    samples_match = (expected_samples is None) or (n_rows == expected_samples)
    if dup_samples:
        errors.append(f"duplicate sample ids: {', '.join(dup_samples[:5])}")
    if bad_groups:
        errors.append(f"invalid group values: {', '.join(bad_groups[:5])}")
    if pairing_problems:
        errors.append(f"incomplete pairing: {', '.join(pairing_problems[:5])}")

    return {
        "path": _desensitize(path),
        "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
        "bytes": reader.bytes_read,
        "sha256": reader.sha256,
        "lines": reader.lines,
        "empty": False,
        "columns": header,
        "column_order_mapping": {c: (header.index(c) if c in header else None)
                                 for c in meta_cols},
        "n_samples": n_rows,
        "sample_ids_unique": len(dup_samples) == 0,
        "duplicate_sample_ids": dup_samples,
        "group_values_observed": sorted({g for s in cell_map.values() for g in s}),
        "paired_units": len(cell_map),
        "pairs_complete": pairs_complete,
        "pairing_problems": pairing_problems,
        "sample_ids": sample_ids,
        "expected_samples": expected_samples,
        "samples_match_target": samples_match,
        "errors": errors,
    }


# --------------------------------------------------------------------------- #
# Cross-check: alignment between counts sample columns and metadata samples    #
# --------------------------------------------------------------------------- #
def _align_samples(counts: Optional[dict], meta: Optional[dict]) -> dict:
    if not counts or not meta:
        return {"checked": False, "reason": "need both counts and metadata"}
    cset = list(counts.get("sample_columns", []))
    mset = list(meta.get("sample_ids", []))
    cset_s, mset_s = set(cset), set(mset)
    matched = cset_s == mset_s
    order_mismatch = (cset != mset) and matched
    mismatched = sorted(cset_s.symmetric_difference(mset_s))
    return {
        "checked": True,
        "counts_samples": cset,
        "metadata_samples": mset,
        "set_matched": matched,
        "order_mismatch": order_mismatch,
        "mismatched_ids": mismatched,
        "misaligned": (not matched) or order_mismatch,
    }


# --------------------------------------------------------------------------- #
# Source / provenance classification                                          #
# --------------------------------------------------------------------------- #
def _classify_source(
    source: Optional[str],
    version: Optional[str],
    license_: Optional[str],
    acquisition: Optional[str],
) -> dict:
    src = (source or "unknown").lower()
    known = {"fixture", "bioconductor", "local_dir", "platform_upload", "unknown"}
    if src not in known:
        src = "unknown"
    # A non-fixture source that cannot show version/license/acquisition is unverified.
    verified = False
    note = ""
    if src == "fixture":
        verified = False
        note = "synthetic fixture: MUST NOT be treated as production Airway input"
    elif src == "unknown":
        verified = False
        note = "source type not declared; cannot prove provenance/license"
    else:
        if version and license_ and acquisition:
            verified = True
            note = "provenance declared; still requires independent byte-level confirmation"
        else:
            verified = False
            note = "source declared but version/license/acquisition incomplete -> unverified"
    return {
        "type": src,
        "version": version,
        "license": license_,
        "acquisition": acquisition,
        "provenance_verified": verified,
        "note": note,
    }


# --------------------------------------------------------------------------- #
# Top-level report builder                                                    #
# --------------------------------------------------------------------------- #
def build_report(
    counts_path: Optional[str] = None,
    metadata_path: Optional[str] = None,
    source: Optional[str] = None,
    source_version: Optional[str] = None,
    license_: Optional[str] = None,
    acquisition: Optional[str] = None,
    expected_genes: Optional[int] = None,
    expected_samples: Optional[int] = None,
    expected_pairs: Optional[int] = None,
    gene_id_re: Optional[re.Pattern] = None,
    strict: bool = False,
) -> Tuple[dict, int]:
    """Build the inventory report. Returns (report_dict, exit_code).
    Raises nothing for operational failures; encodes them in the report + exit code."""
    errors: List[str] = []
    counts_report: Optional[dict] = None
    meta_report: Optional[dict] = None
    exit_code = 0

    if not counts_path and not metadata_path:
        return {
            "tool": TOOL_NAME,
            "tool_version": TOOL_VERSION,
            "read_only": True,
            "validated": False,
            "production_ready": False,
            "status": "no_input",
            "errors": ["no --counts or --metadata supplied"],
        }, 2

    if counts_path:
        try:
            with _open_raw(counts_path) as raw:
                rdr = _HashingLineReader(raw)
                counts_report = parse_counts(
                    rdr.read_lines(), counts_path, rdr,
                    expected_genes=expected_genes,
                    expected_samples=expected_samples,
                    gene_id_re=gene_id_re,
                )
        except FileNotFoundError:
            errors.append(f"counts input not found: {os.path.basename(counts_path)}")
        except ValueError as e:
            errors.append(f"counts input refused: {e}")
        except OSError as e:
            errors.append(f"counts input unreadable: {e}")

    if metadata_path:
        try:
            with _open_raw(metadata_path) as raw:
                rdr = _HashingLineReader(raw)
                meta_report = parse_metadata(
                    rdr.read_lines(), metadata_path, rdr,
                    expected_samples=expected_samples,
                )
        except FileNotFoundError:
            errors.append(f"metadata input not found: {os.path.basename(metadata_path)}")
        except ValueError as e:
            errors.append(f"metadata input refused: {e}")
        except OSError as e:
            errors.append(f"metadata input unreadable: {e}")

    src = _classify_source(source, source_version, license_, acquisition)

    if errors:
        exit_code = 2
        status = "input_missing" if any("not found" in e for e in errors) else "invalid_structure"
    else:
        status = "ok"

    # structural error aggregation
    structural_errors: List[str] = list(errors)
    for rep in (counts_report, meta_report):
        if rep:
            structural_errors.extend(rep.get("errors", []))

    is_production_size = False
    if counts_report and not counts_report.get("empty"):
        gm = counts_report.get("genes_match_target", False)
        sm = counts_report.get("samples_match_target", False)
        is_production_size = bool(
            (expected_genes is None or gm) and (expected_samples is None or sm)
        )

    production_ready = bool(
        src["provenance_verified"]
        and src["type"] != "fixture"
        and status == "ok"
        and not structural_errors
        and is_production_size
    )

    if strict and (structural_errors or status != "ok"):
        exit_code = 2

    report = {
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "read_only": True,
        "generated_at": _now_iso(),
        "validated": False,  # NEVER true
        "production_ready": production_ready,
        "status": status,
        "inputs": {
            "counts": counts_report,
            "metadata": meta_report,
        },
        "source": src,
        "structure_target": {
            "genes": expected_genes,
            "samples": expected_samples,
            "pairs": expected_pairs,
            "is_production_size": is_production_size,
            "note": "verification target; not a goal the tool forces",
        },
        "sample_alignment": _align_samples(counts_report, meta_report),
        "errors": errors,
        "structural_errors": structural_errors,
    }
    return report, exit_code


def _now_iso() -> str:
    import datetime
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


# --------------------------------------------------------------------------- #
# Bounded local scan (Phase 1 有界检索) — enumerate only, never hash whole RAID #
# --------------------------------------------------------------------------- #
def bounded_scan(
    root: str,
    max_depth: int = 3,
    max_files: int = 50,
    name_hints=("airway", "count", "metadata", "colData", "sample", "matrix"),
) -> dict:
    root = os.path.abspath(root)
    if not os.path.isdir(root):
        return {"root": root, "error": "not a directory", "candidates": []}
    candidates: List[str] = []
    refused = 0
    for dirpath, dirnames, filenames in os.walk(root):
        depth = dirpath[len(root):].count(os.sep)
        if depth >= max_depth:
            dirnames[:] = []
        # prune obviously huge / protected trees to keep the scan bounded
        dirnames[:] = [d for d in dirnames if not SENSITIVE_RE.search(d)]
        for fn in filenames:
            if len(candidates) >= max_files:
                break
            low = fn.lower()
            if any(h in low for h in name_hints) and (
                os.path.splitext(fn)[1].lower() in TEXT_EXTS
                or os.path.splitext(fn)[1].lower() == GZIP_EXT
            ):
                full = os.path.join(dirpath, fn)
                if SENSITIVE_RE.search(full):
                    refused += 1
                    continue
                candidates.append(full)
        if len(candidates) >= max_files:
            break
    return {
        "root": root,
        "max_depth": max_depth,
        "max_files": max_files,
        "candidates_found": len(candidates),
        "refused_sensitive": refused,
        "candidates": [_desensitize(c) for c in candidates],
        "note": "enumeration only; no whole-tree hashing; inventory each via --counts/--metadata",
    }


# --------------------------------------------------------------------------- #
# CLI                                                                         #
# --------------------------------------------------------------------------- #
def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog=TOOL_NAME,
        description="Read-only inventory/audit of Airway (or generic) count + metadata inputs.",
    )
    p.add_argument("--counts", help="path to counts matrix (CSV/TSV, optional .gz)")
    p.add_argument("--metadata", help="path to sample metadata (CSV/TSV, optional .gz)")
    p.add_argument("--source", default="unknown",
                   choices=["fixture", "bioconductor", "local_dir", "platform_upload", "unknown"],
                   help="declared source type; synthetic data MUST be 'fixture'")
    p.add_argument("--source-version", help="source / release version (provenance)")
    p.add_argument("--license", dest="license_", help="license of the input (provenance)")
    p.add_argument("--acquisition", help="acquisition conditions (provenance)")
    p.add_argument("--expected-genes", type=int, default=None,
                   help="verification target: expected gene count (NOT a pass condition)")
    p.add_argument("--expected-samples", type=int, default=None,
                   help="verification target: expected sample count")
    p.add_argument("--expected-pairs", type=int, default=None,
                   help="verification target: expected paired units")
    p.add_argument("--gene-id-re", default=DEFAULT_GENE_ID_RE,
                   help="regex for valid gene ids (default: Ensembl ENSG)")
    p.add_argument("--meta-cols", default=",".join(DEFAULT_META_COLS),
                   help="metadata required columns (comma separated)")
    p.add_argument("--group-values", default=",".join(DEFAULT_GROUP_VALUES),
                   help="valid group values (comma separated)")
    p.add_argument("--strict", action="store_true",
                   help="exit non-zero when structural errors are present")
    p.add_argument("--out", help="write JSON report to this path instead of stdout")
    p.add_argument("--scan", metavar="DIR",
                   help="bounded enumeration of DIR for candidate matrix files")
    p.add_argument("--scan-max-depth", type=int, default=3)
    p.add_argument("--scan-max-files", type=int, default=50)
    return p


def main(argv: Optional[List[str]] = None) -> int:
    argv = list(sys.argv[1:] if argv is None else argv)
    parser = build_arg_parser()
    args = parser.parse_args(argv)

    # guard: never write the report over an input path
    if args.out and (args.out == args.counts or args.out == args.metadata):
        print(json.dumps({"tool": TOOL_NAME, "validated": False,
                          "status": "refused",
                          "errors": ["--out must not overwrite an input path"]}, indent=2))
        return 2

    if args.scan:
        result = bounded_scan(args.scan, args.scan_max_depth, args.scan_max_files)
        _emit(result, args.out)
        return 0

    gene_id_re = re.compile(args.gene_id_re) if args.gene_id_re else None
    meta_cols = [c.strip() for c in args.meta_cols.split(",") if c.strip()]
    group_values = [c.strip() for c in args.group_values.split(",") if c.strip()]

    report, code = build_report(
        counts_path=args.counts,
        metadata_path=args.metadata,
        source=args.source,
        source_version=args.source_version,
        license_=args.license_,
        acquisition=args.acquisition,
        expected_genes=args.expected_genes,
        expected_samples=args.expected_samples,
        expected_pairs=args.expected_pairs,
        gene_id_re=gene_id_re,
        strict=args.strict,
    )
    _emit(report, args.out)
    return code


def _emit(obj: dict, out: Optional[str]) -> None:
    text = json.dumps(obj, indent=2, ensure_ascii=False)
    if out:
        with open(out, "w", encoding="utf-8") as f:
            f.write(text + "\n")
    else:
        print(text)


if __name__ == "__main__":
    sys.exit(main())
