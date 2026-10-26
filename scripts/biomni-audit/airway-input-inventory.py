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
     sensitive path, --out that exists / aliases an input through any path
     spelling, symlink or hardlink, or --counts/--metadata being the same file.
* 1  argument / internal error.

OUTPUT CHANNEL
--------------
stdout is the default and preferred channel. ``--out`` is tolerated for
automation but only ever creates a brand-new safe file (exclusive atomic
create, no symlink components, never an alias of any input).

For the HE-01 contract: when no legal raw input can be located the honest outcome is
``status: "input_missing"`` / ``source_unverified`` / ``environment_unverified``. The
tool is the instrument; it does not manufacture data to satisfy a size target.
"""

from __future__ import annotations

import argparse
import csv
import gzip
import hashlib
import json
import os
import re
import stat
import sys
from typing import Dict, List, Optional, Tuple

TOOL_NAME = "airway-input-inventory"
TOOL_VERSION = "2.0.0"
RELEASE_MANIFEST_PATH = os.path.join(os.path.dirname(__file__), "airway-release-manifest.json")
with open(RELEASE_MANIFEST_PATH, "r", encoding="utf-8") as _manifest_file:
    RELEASE_MANIFEST = json.load(_manifest_file)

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
TARGET_GENES = RELEASE_MANIFEST["dimensions"]["genes"]
TARGET_SAMPLES = RELEASE_MANIFEST["dimensions"]["samples"]
TARGET_PAIRS = RELEASE_MANIFEST["dimensions"]["pairs"]

# Streaming parse bounds (explicit upper ceiling so the audit never buffers or
# scans an unbounded matrix). Generous for the production Airway dataset
# (63,677 x 8), yet still a hard limit. Exceeding either bound truncates the
# structure scan and is reported as an error — never silently ignored.
MAX_MATRIX_BYTES = 1 << 30   # 1 GiB of decoded plain text
MAX_MATRIX_ROWS = 2_000_000  # data rows (genes or metadata samples)


# --------------------------------------------------------------------------- #
# Streaming reader: compute SHA-256 + byte size while yielding decoded lines,   #
# so very large count matrices are never fully buffered in memory.              #
# --------------------------------------------------------------------------- #
class _HashingLineReader:
    def __init__(self, raw, encoding: str = "utf-8",
                 max_bytes: Optional[int] = None,
                 max_lines: Optional[int] = None) -> None:
        self._raw = raw
        self._h = hashlib.sha256()
        self._buf = b""
        self._enc = encoding
        self.max_bytes = max_bytes
        self.max_lines = max_lines
        self.bytes_read = 0
        self.lines = 0
        self.truncated = False

    def read_lines(self):
        # Lines are yielded WITH their terminator so the stdlib csv engine can
        # detect quoted fields spanning line boundaries (bad quotes); the
        # terminator itself never reaches value parsing because csv consumes it.
        for chunk in iter(lambda: self._raw.read(1 << 20), b""):
            if not chunk:
                break
            self._h.update(chunk)
            self.bytes_read += len(chunk)
            if self.max_bytes is not None and self.bytes_read > self.max_bytes:
                self.truncated = True
                return
            self._buf += chunk
            while True:
                idx = self._buf.find(b"\n")
                if idx < 0:
                    break
                line = self._buf[:idx]
                self._buf = self._buf[idx + 1:]
                had_cr = line.endswith(b"\r")
                if had_cr:
                    line = line[:-1]
                self.lines += 1
                if self.max_lines is not None and self.lines > self.max_lines:
                    self.truncated = True
                    return
                yield line.decode(self._enc, "replace") + ("\r\n" if had_cr else "\n")
        if self._buf and not self.truncated:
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
    """Refuse secrets/identity paths by their *resolved* layout, not just the
    literal string: every component of the real path (including symlinked
    directories that resolve elsewhere) is matched against SENSITIVE_RE."""
    candidates = {os.path.normpath(path).replace("\\", "/")}
    real = os.path.realpath(os.path.abspath(path))
    candidates.add(real.replace("\\", "/"))
    # every component of the resolved path must be screened too
    cur = real
    while True:
        parent, name = os.path.split(cur)
        if not name or name in (".", ".."):
            break
        candidates.add(name)
        if parent == cur:
            break
        cur = parent
    for cand in candidates:
        if SENSITIVE_RE.search(cand):
            raise ValueError(
                f"refusing to read likely secret/identity path: {os.path.basename(real)}"
            )


def _is_symlink_anywhere(path: str) -> Optional[str]:
    """Return the first component of *path* that is a symbolic link, else None."""
    cur = os.path.abspath(path)
    chain: List[str] = []
    while True:
        parent, name = os.path.split(cur)
        if not name or name in (".", ".."):
            break
        chain.append(cur)
        if parent == cur:
            break
        cur = parent
    for p in reversed(chain):
        if os.path.islink(p):
            return p
    return None


def _refuse_untrusted_path(path: str) -> Optional[str]:
    """Refuse symlink / hardlink / non-regular inputs BEFORE opening (trusted-input
    boundary). Returns a reason string or None when the path is an ordinary
    regular file with no symlink component and a single link.

    This closes the read-path gap that ``os.path.isfile``/``open`` (which follow
    symlinks) leave open: a symlinked ``counts.csv`` or a hardlink aliasing a
    secret file must be refused by *identity*, not by what happens to parse after
    the bytes were already read.
    """
    abspath = os.path.abspath(path)
    # Component-wise symlink walk (root -> leaf), including parent directories.
    parts: List[str] = []
    cur = abspath
    while True:
        parent, name = os.path.split(cur)
        if not name:
            if cur:
                parts.append(cur)
            break
        parts.append(cur)
        if parent == cur:
            break
        cur = parent
    for p in reversed(parts):
        try:
            if os.path.islink(p):
                return (
                    f"input path resolves through a symbolic link: "
                    f"{os.path.basename(abspath)}"
                )
        except OSError:
            pass

    try:
        st = os.lstat(abspath)
    except OSError:
        return None  # existence is reported separately by the caller

    if not stat.S_ISREG(st.st_mode):
        return f"input is not a regular file: {os.path.basename(abspath)}"
    if st.st_nlink > 1:
        return (
            f"input has multiple hard links (nlink={st.st_nlink}); "
            f"refusing untrusted boundary: {os.path.basename(abspath)}"
        )
    # realpath identity: any symlink component (incl. the leaf) would change it.
    real = os.path.realpath(abspath)
    if os.path.normcase(real) != os.path.normcase(abspath):
        return (
            f"input realpath differs from its path (symlink component): "
            f"{os.path.basename(abspath)}"
        )
    return None


def _same_file(a: str, b: str) -> bool:
    """True when the two paths refer to the same inode (directly, via symlink
    or via hardlink). Non-existent paths never match."""
    try:
        ra, rb = os.path.realpath(os.path.abspath(a)), os.path.realpath(os.path.abspath(b))
        if os.path.normcase(ra) == os.path.normcase(rb):
            return os.path.exists(ra)
        return os.path.samefile(ra, rb)
    except OSError:
        return False


# Whether this platform can open without following a final symlink. Where it
# cannot, the descriptor identity check below (fstat dev/ino/nlink vs lstat)
# still detects a swap between the pre-check and the open; O_NOFOLLOW only makes
# the final-component symlink race atomic where the OS supports it. When it is
# unavailable the tool reports ``open_method: "fstat_identity"`` honestly rather
# than claiming an O_NOFOLLOW guarantee it cannot provide.
_HAS_O_NOFOLLOW = hasattr(os, "O_NOFOLLOW")


def _parent_identity(path: str):
    """Return (dev, ino) of the immediate parent directory, or None when the
    parent cannot be stat'ed. Used to detect a parent-directory swap (rename/
    symlink) between the pre-check and the open."""
    parent = os.path.dirname(os.path.abspath(path))
    try:
        st = os.lstat(parent)
        return (st.st_dev, st.st_ino)
    except OSError:
        return None


class _HashingRawReader:
    """Hashing proxy over the single trusted descriptor's raw byte stream.

    WB6A same-snapshot rule: every byte the parser (or its gzip wrapper) pulls
    goes through ``read`` here, so the raw SHA-256 and the *actual* number of
    raw bytes consumed are captured during the one and only pass. The
    descriptor is never re-traversed afterwards, so an in-place writer racing
    the audit can no longer make the parsed content and the raw hash describe
    two different file states.
    """

    def __init__(self, raw) -> None:
        self._raw = raw
        self._h = hashlib.sha256()
        self.bytes_read = 0
        self.saw_eof = False

    def read(self, n: int = -1):
        chunk = self._raw.read(n)
        if chunk == b"":
            self.saw_eof = True
        if chunk:
            self._h.update(chunk)
            self.bytes_read += len(chunk)
        return chunk

    @property
    def sha256(self) -> str:
        return self._h.hexdigest()


class _OpenedInput:
    """A single trusted open descriptor plus everything derived from it.

    The file is opened exactly once and its identity is pinned by ``fstat``
    *before any byte is read*. The content stream, the raw (on-disk) hash and
    the raw size all trace back to this one descriptor, so a swap of the path
    between check and read — or a later ``_metrics`` reopen by name — can no
    longer read a different file.

    WB6A: the descriptor is single-consumption. ``content_stream`` wraps the
    one pass in a ``_HashingRawReader`` proxy, so the parser, the raw layer
    (bytes/SHA-256 as received on disk) and the content layer all consume the
    same byte stream; there is no second traversal for hashing, and
    ``raw_bytes`` is the number of bytes actually fed to the raw hash — never
    a stale stat size. ``read_stability`` refuses the input when a post-read
    fstat shows the inode was modified in place mid-audit (same-length
    overwrite, truncation or append).

    ``open_method`` records the *actual* protection the open used so the report
    is honest about what this platform can guarantee: ``"o_nofollow"`` when the
    OS opened with O_NOFOLLOW (atomic final-component symlink rejection),
    ``"fstat_identity"`` when it relied on the fstat dev/ino/nlink identity
    check instead.
    """

    def __init__(self, path: str, fd: int, st: os.stat_result, is_gzip: bool, open_method: str):
        self.path = path
        self._fd = fd
        self._st = st
        self._is_gzip = is_gzip
        self.open_method = open_method
        self._stream: Optional[_HashingRawReader] = None

    @property
    def raw_bytes(self) -> int:
        # After the single pass this is the number of raw bytes actually fed to
        # the raw hash. Before the stream exists the open-time size is the best
        # known value (metrics only read this after consumption).
        if self._stream is not None:
            return self._stream.bytes_read
        return self._st.st_size

    @property
    def raw_sha256(self) -> str:
        if self._stream is None:
            raise RuntimeError(
                "raw hash requires the single-pass stream to be consumed first; "
                "the descriptor is never re-traversed for hashing"
            )
        return self._stream.sha256

    def content_stream(self):
        """Return the byte stream the parser reads — the descriptor's one and
        only traversal, wrapped in a hashing proxy so the raw layer is captured
        during the same pass (for gzip the proxy sits under the decompressor:
        raw = compressed bytes, content = decompressed bytes). A second stream
        on one descriptor is refused: parse and hash must share one byte pass.
        """
        if self._stream is not None:
            raise ValueError(
                "input stream already consumed; parse and hash must share one "
                f"byte pass: {os.path.basename(self.path)}"
            )
        raw = _HashingRawReader(os.fdopen(os.dup(self._fd), "rb"))
        self._stream = raw
        if self._is_gzip:
            return gzip.GzipFile(fileobj=raw)
        return raw

    def read_stability(self) -> Optional[str]:
        """Auxiliary post-read check (WB6A): the descriptor must still be the
        same inode with unchanged nlink/size/mtime as at open time. In-place
        writes (including same-length overwrites), truncation and appends that
        raced the single pass show up as drift and must be refused — the bytes
        read would not describe one consistent snapshot of the file. This check
        alone is not proof of snapshot consistency (it cannot see a same-stat
        race); the single-pass consumption above is the primary guarantee."""
        try:
            end = os.fstat(self._fd)
        except OSError as exc:
            return f"cannot re-stat input after read: {exc}"
        if end.st_dev != self._st.st_dev or end.st_ino != self._st.st_ino:
            return "input inode changed while being read"
        if end.st_nlink != self._st.st_nlink:
            return (
                f"input link count changed while being read "
                f"({self._st.st_nlink} -> {end.st_nlink})"
            )
        if end.st_size != self._st.st_size:
            return (
                f"input size changed while being read "
                f"({self._st.st_size} -> {end.st_size} bytes; truncated or appended)"
            )
        if end.st_mtime_ns != self._st.st_mtime_ns:
            return "input mtime changed while being read (in-place overwrite)"
        return None

    def close(self) -> None:
        try:
            os.close(self._fd)
        except OSError:
            pass

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        self.close()
        return False


def _open_raw(path: str):
    """Open a plain-text matrix file for reading (binary stream) via a single
    trusted descriptor. Raises on missing, untrusted-boundary (symlink/hardlink/
    non-regular), forbidden-binary, or sensitive paths — all decided on the open
    descriptor before any byte is read."""
    if not os.path.lexists(path):
        raise FileNotFoundError(path)
    boundary = _refuse_untrusted_path(path)
    if boundary:
        raise ValueError(boundary)
    _refuse_if_sensitive(path)
    ext = os.path.splitext(path)[1].lower()
    if ext in FORBIDDEN_EXT:
        raise ValueError(f"refusing unsafe/non-text format '{ext}': {os.path.basename(path)}")
    if ext not in (GZIP_EXT,) and ext not in TEXT_EXTS:
        raise ValueError(
            f"unsupported format '{ext}' (only CSV/TSV/text/gzip matrices are allowed): "
            f"{os.path.basename(path)}"
        )

    # Pre-open identity, taken without following a final symlink. The parent
    # directory identity is captured too so a parent swap (rename → symlink)
    # between check and open is detectable.
    try:
        pre_stat = os.lstat(path)
    except OSError as exc:
        raise FileNotFoundError(path) from exc
    pre_parent = _parent_identity(path)

    # Open exactly once. O_NOFOLLOW makes the final-component symlink race atomic
    # where the OS supports it; O_BINARY (Windows) keeps the descriptor in binary
    # mode so os.read returns raw bytes without CRLF translation. The actual
    # protection used is recorded honestly rather than assumed.
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    try:
        fd = os.open(path, flags)
    except OSError as exc:
        # ELOOP on Linux means a symlink final component raced in; surface it as
        # an untrusted boundary rather than a generic read error.
        raise ValueError(f"input resolved through a symbolic link: {os.path.basename(path)}") from exc
    open_method = "o_nofollow" if _HAS_O_NOFOLLOW else "fstat_identity"

    try:
        st = os.fstat(fd)
    except OSError as exc:
        os.close(fd)
        raise OSError(f"cannot stat opened input: {os.path.basename(path)}") from exc

    if not stat.S_ISREG(st.st_mode):
        os.close(fd)
        raise ValueError(f"input is not a regular file: {os.path.basename(path)}")
    if st.st_nlink > 1:
        os.close(fd)
        raise ValueError(
            f"input has multiple hard links (nlink={st.st_nlink}); "
            f"refusing untrusted boundary: {os.path.basename(path)}"
        )
    # The descriptor must be the same inode we lstat'ed; a swap between check and
    # open (or a symlink the OS followed) yields a different dev/ino.
    if st.st_dev != pre_stat.st_dev or st.st_ino != pre_stat.st_ino:
        os.close(fd)
        raise ValueError(
            f"input was replaced between check and open: {os.path.basename(path)}"
        )

    # Parent-directory swap guard: if the parent directory's identity changed
    # between the pre-check and now, the file may have been reached through a
    # different (possibly symlinked) parent. Re-verify it matches the pre-open
    # snapshot. This is especially important when O_NOFOLLOW is unavailable,
    # since the final-component race is only bounded by the fstat identity check.
    if pre_parent is not None:
        post_parent = _parent_identity(path)
        if post_parent != pre_parent:
            os.close(fd)
            raise ValueError(
                f"input parent directory was replaced between check and open: "
                f"{os.path.basename(path)}"
            )

    return _OpenedInput(path, fd, st, is_gzip=(ext == GZIP_EXT), open_method=open_method)


def _metrics(opened: "_OpenedInput", reader: "_HashingLineReader") -> dict:
    """Dual-layer size/hash metrics with explicit meaning.

    ``raw_*``       — the file *as received on disk* (the compressed bytes for
                      ``.gz`` inputs). Re-compressing the same logical data with
                      a different gzip encoder changes ``raw_sha256``.
    ``content_*``   — the logical plain-text stream that was actually parsed
                      (decompressed for ``.gz``). Identical logical data keeps
                      the same ``content_sha256`` across re-compressions.
    ``sha256``/``bytes`` are kept as backward-compatible aliases of the
    logical content layer.

    WB6A: both layers come from ONE single-pass read of the trusted descriptor
    — the parser consumes the only traversal, the ``_HashingRawReader`` proxy
    captures the raw layer during it, and ``raw_bytes`` is the number of bytes
    actually fed to the raw hash. The descriptor is never re-read for hashing,
    so an in-place writer between "parse" and "hash" cannot make the two
    layers disagree; the auxiliary pre/post fstat comparison refuses the input
    outright when it detects the inode was modified mid-read.
    """
    problem = opened.read_stability()
    if problem:
        raise ValueError(
            f"{problem}: parse and hash must describe one consistent snapshot; "
            f"refusing: {os.path.basename(opened.path)}"
        )
    return {
        "raw_bytes": opened.raw_bytes,
        "raw_sha256": opened.raw_sha256,
        "content_bytes": reader.bytes_read,
        "content_sha256": reader.sha256,
        "sha256": reader.sha256,
        "bytes": reader.bytes_read,
        "open_method": opened.open_method,
        "metrics_note": (
            "raw_* = bytes/SHA256 of the file as received on disk (compressed for .gz), "
            "captured during the single pass the parser consumed; "
            "content_* = bytes/SHA256 of the logical plain-text stream parsed; "
            "open_method = the actual descriptor-open protection used by this platform; "
            "the descriptor is never re-traversed for hashing"
        ),
    }


def _csv_rows(line_iter, delim: str):
    """Parse rows with the stdlib ``csv`` engine so quoted fields containing the
    delimiter, escaped/quoted numbers and similar real-world CSV quirks are
    handled by a real parser instead of a naive ``split``.

    Yields ``(row, spans_lines)``. ``spans_lines`` is True when a quoted field
    swallowed a line boundary (an unclosed/bad quote): the csv engine joins the
    following line into one field, so the caller must record this as a parse
    error instead of silently accepting collapsed data."""
    for row in csv.reader(line_iter, delimiter=delim):
        if not row or (len(row) == 1 and row[0].strip() == ""):
            continue
        spans = any("\n" in c or "\r" in c for c in row)
        yield [c.strip() for c in row], spans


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
    opened: "_OpenedInput",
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
    if header_line.strip() == "":
        return {
            "path": _desensitize(path),
            "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
            **_metrics(opened, reader),
            "empty": True,
            "errors": ["counts file is empty"],
        }

    delim = _delimiter(path, header_line)
    header = next(csv.reader([header_line], delimiter=delim))
    header = [c.strip() for c in header]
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

    for row, spans in _csv_rows(line_iter, delim):
        n_rows += 1
        if spans:
            parse_errors.append(
                f"row {n_rows}: quoted field spans multiple lines (bad quote); row collapsed and recorded, never repaired"
            )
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
    if reader.truncated:
        errors.append(
            "counts matrix exceeded the streaming bound (bytes/rows); "
            "structure scan truncated — hashes are partial and the audit is incomplete"
        )

    return {
        "path": _desensitize(path),
        "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
        **_metrics(opened, reader),
        "lines": reader.lines,
        "empty": False,
        "truncated": reader.truncated,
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
    opened: "_OpenedInput",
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
    if header_line.strip() == "":
        return {
            "path": _desensitize(path),
            "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
            **_metrics(opened, reader),
            "lines": reader.lines,
            "empty": True,
            "errors": ["metadata file is empty"],
        }

    delim = _delimiter(path, header_line)
    header = next(csv.reader([header_line], delimiter=delim))
    header = [c.strip() for c in header]
    idx = {c: (header.index(c) if c in header else -1) for c in meta_cols}
    missing_cols = [c for c in meta_cols if idx[c] < 0]

    rows: List[List[str]] = []
    spanned_rows: List[int] = []
    for row, spans in _csv_rows(line_iter, delim):
        rows.append(row)
        if spans:
            spanned_rows.append(len(rows))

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
    if spanned_rows:
        errors.append(
            f"metadata rows {', '.join(map(str, spanned_rows[:5]))}: quoted field spans multiple lines (bad quote); recorded, never repaired"
        )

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
    if reader.truncated:
        errors.append(
            "metadata exceeded the streaming bound (bytes/rows); "
            "structure scan truncated — hashes are partial and the audit is incomplete"
        )

    return {
        "path": _desensitize(path),
        "format": os.path.splitext(path)[1].lower().lstrip(".") or "unknown",
        **_metrics(opened, reader),
        "lines": reader.lines,
        "empty": False,
        "truncated": reader.truncated,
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
    # version/license/acquisition are DECLARATIONS ONLY. A declaration can never
    # verify provenance: without an independent trusted source manifest and a
    # verified acquisition environment the provenance stays unverified no matter
    # what the CLI was told. There is deliberately no code path that sets
    # provenance_verified (and therefore production_ready) to True.
    declaration_complete = bool(version and license_ and acquisition)
    if src == "fixture":
        note = "synthetic fixture: MUST NOT be treated as production Airway input"
    elif src == "unknown":
        note = "source type not declared; cannot prove provenance/license"
    elif declaration_complete:
        note = (
            "version/license/acquisition are caller DECLARATIONS, not verification; "
            "no independent trusted source manifest and no verified environment "
            "exist, so provenance remains unverified"
        )
    else:
        note = "source declared but version/license/acquisition incomplete -> unverified"
    return {
        "type": src,
        "declared_version": version,
        "declared_license": license_,
        "declared_acquisition": acquisition,
        "provenance_declaration_complete": declaration_complete,
        "independent_source_manifest": None,
        "verified_environment": None,
        "environment_verified": False,
        "provenance_verified": False,
        "verification": "unverified",
        "note": note,
    }


def _verify_locked_airway_rdata(path: Optional[str]) -> dict:
    """Verify optional raw RData bytes against the bundled release lock only."""
    if not path:
        return {"status": "not_checked", "source_verified": False}
    # O_BINARY is required on Windows: RData is arbitrary binary and may
    # contain the legacy text-mode EOF byte (0x1a).
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_BINARY", 0)
    fd = None
    try:
        before = os.lstat(path)
        if stat.S_ISLNK(before.st_mode) or not stat.S_ISREG(before.st_mode):
            return {"status": "refused", "reason": "source RData must be a regular non-symlink file"}
        if before.st_nlink != 1:
            return {"status": "refused", "reason": "source RData hard-link aliases are refused"}
        if before.st_size != RELEASE_MANIFEST["rdata_bytes"]:
            return {"status": "mismatch", "bytes": before.st_size,
                    "reason": "RData byte size differs from release manifest"}
        fd = os.open(path, flags)
        after = os.fstat(fd)
        if (not stat.S_ISREG(after.st_mode) or after.st_nlink != 1
                or (before.st_dev, before.st_ino) != (after.st_dev, after.st_ino)):
            return {"status": "refused", "reason": "source RData changed during trusted open"}
        digest = hashlib.sha256()
        total = 0
        while True:
            chunk = os.read(fd, 1 << 20)
            if not chunk:
                break
            total += len(chunk)
            if total > RELEASE_MANIFEST["rdata_bytes"]:
                return {"status": "mismatch", "reason": "source RData exceeds locked byte size"}
            digest.update(chunk)
        actual = digest.hexdigest()
        matches = total == RELEASE_MANIFEST["rdata_bytes"] and actual == RELEASE_MANIFEST["rdata_sha256"]
        return {
            "status": "matched" if matches else "mismatch",
            "bytes": total,
            "sha256": actual,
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
    airway_rdata_path: Optional[str] = None,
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
            "release_contract": {
                "contract_id": RELEASE_MANIFEST["contract_id"],
                "release_id": RELEASE_MANIFEST["release_id"],
                "target_genes": TARGET_GENES,
                "target_samples": TARGET_SAMPLES,
                "license": RELEASE_MANIFEST["license"],
                "archive_sha256": RELEASE_MANIFEST["archive_sha256"],
                "rdata_member": RELEASE_MANIFEST["rdata_member"],
                "rdata_sha256": RELEASE_MANIFEST["rdata_sha256"],
                "legacy_freeze": RELEASE_MANIFEST["legacy_freeze"],
            },
            "source_member_check": _verify_locked_airway_rdata(airway_rdata_path),
            "errors": ["no --counts or --metadata supplied"],
        }, 2

    if counts_path:
        try:
            with _open_raw(counts_path) as opened:
                rdr = _HashingLineReader(opened.content_stream(), max_bytes=MAX_MATRIX_BYTES, max_lines=MAX_MATRIX_ROWS)
                counts_report = parse_counts(
                    rdr.read_lines(), counts_path, rdr, opened,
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
            with _open_raw(metadata_path) as opened:
                rdr = _HashingLineReader(opened.content_stream(), max_bytes=MAX_MATRIX_BYTES, max_lines=MAX_MATRIX_ROWS)
                meta_report = parse_metadata(
                    rdr.read_lines(), metadata_path, rdr, opened,
                    expected_samples=expected_samples,
                )
        except FileNotFoundError:
            errors.append(f"metadata input not found: {os.path.basename(metadata_path)}")
        except ValueError as e:
            errors.append(f"metadata input refused: {e}")
        except OSError as e:
            errors.append(f"metadata input unreadable: {e}")

    src = _classify_source(source, source_version, license_, acquisition)

    # Operational failures (missing / unreadable / refused inputs) are distinct
    # from structural findings inside a *readable* input. Only operational
    # failures force a non-zero exit by themselves.
    operational_errors: List[str] = list(errors)
    if operational_errors:
        exit_code = 2
        if any("not found" in e for e in operational_errors):
            status = "input_missing"
        else:
            status = "refused"
    else:
        status = ""  # decided below from structural + honesty gates

    # structural error aggregation: per-input findings + cross-input gates only.
    # Operational errors are reported separately and never pollute "structure".
    structural_errors: List[str] = []
    for rep in (counts_report, meta_report):
        if rep:
            structural_errors.extend(rep.get("errors", []))

    # cross-input rejection gates: sample alignment and pair-count target.
    # Misaligned samples, missing/duplicate samples and wrong pair counts or
    # group membership are REJECTIONS, not informational notes.
    align = _align_samples(counts_report, meta_report)
    gate_errors: List[str] = []
    if align.get("checked") and align.get("misaligned"):
        detail = ", ".join(align.get("mismatched_ids", [])[:5])
        gate_errors.append(
            "counts/metadata sample alignment failed: " + detail
            + ("; order mismatch" if align.get("order_mismatch") else "")
        )
    if meta_report and not meta_report.get("empty") and expected_pairs is not None:
        if meta_report.get("paired_units") != expected_pairs:
            gate_errors.append(
                f"paired units {meta_report.get('paired_units')} != expected {expected_pairs}"
            )
    structural_errors.extend(gate_errors)

    if not operational_errors:
        if gate_errors:
            status = "rejected_by_gate"
        elif structural_errors:
            status = "invalid_structure"
        elif not src["provenance_verified"]:
            # Structure parsed cleanly, but provenance/environment are still
            # unverified. A self-declared source string or a fixture label is NOT
            # legal raw-input proof, so the honest top-level status is
            # source_unverified / environment_unverified — never "ok".
            if src["type"] == "fixture":
                status = "source_unverified"
            elif src["type"] == "unknown" or not src["provenance_declaration_complete"]:
                status = "source_unverified"
            else:
                status = "environment_unverified"
        else:
            # Unreachable today: no code path sets provenance_verified True
            # (no trusted source manifest / no verified acquisition environment).
            status = "ok"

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
        and not operational_errors
        and not structural_errors
        and is_production_size
    )
    # provenance_verified is structurally always False today (no independent
    # trusted source manifest, no verified environment), so production_ready is
    # always False. `validated: false` must never mask a true `ready` flag, and
    # it does not: this field cannot become true by declaration either.
    production_ready_note = (
        "requires provenance_verified, which requires an independent trusted "
        "source manifest and a verified acquisition environment; neither exists"
        if not production_ready
        else ""
    )

    # --strict turns structural failures into a non-zero exit. Provenance /
    # environment being unverified is NOT a structural failure, so a cleanly
    # parsed input with unverifiable provenance still exits 0 unless --strict is
    # combined with actual structural errors.
    if strict and (operational_errors or structural_errors):
        exit_code = 2

    report = {
        "tool": TOOL_NAME,
        "tool_version": TOOL_VERSION,
        "read_only": True,
        "generated_at": _now_iso(),
        "validated": False,  # NEVER true
        "production_ready": production_ready,
        "production_ready_note": production_ready_note,
        "status": status,
        "inputs": {
            "counts": counts_report,
            "metadata": meta_report,
        },
        "source": src,
        "release_contract": {
            "contract_id": RELEASE_MANIFEST["contract_id"],
            "release_id": RELEASE_MANIFEST["release_id"],
            "package_version": RELEASE_MANIFEST["package_version"],
            "bioconductor_version": RELEASE_MANIFEST["bioconductor_version"],
            "target_genes": TARGET_GENES,
            "target_samples": TARGET_SAMPLES,
            "license": RELEASE_MANIFEST["license"],
            "archive_sha256": RELEASE_MANIFEST["archive_sha256"],
            "rdata_member": RELEASE_MANIFEST["rdata_member"],
            "rdata_sha256": RELEASE_MANIFEST["rdata_sha256"],
            "legacy_freeze": RELEASE_MANIFEST["legacy_freeze"],
            "design": RELEASE_MANIFEST["design"],
            "reference_level": RELEASE_MANIFEST["reference_level"],
            "contrast": RELEASE_MANIFEST["contrast"],
            "shrinkage": RELEASE_MANIFEST["shrinkage"],
            "thresholds": RELEASE_MANIFEST["thresholds"],
            "tolerances": RELEASE_MANIFEST["tolerances"],
            "derived_input_gate": RELEASE_MANIFEST["derived_matrix_gate"],
        },
        "source_member_check": _verify_locked_airway_rdata(airway_rdata_path),
        "structure_target": {
            "genes": expected_genes,
            "samples": expected_samples,
            "pairs": expected_pairs,
            "is_production_size": is_production_size,
            "note": "verification target; not a goal the tool forces",
        },
        "sample_alignment": align,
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
    p.add_argument("--airway-rdata", help="optional raw airway.RData path; checks locked member hash only")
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

    # Output safety (stdout is the default and preferred channel). A file
    # output is only allowed as a brand-new safe file:
    #   * it must not exist at all (lexists: broken symlinks included),
    #   * no component of its path may be a symbolic link (link-replacement
    #     timing cannot alias the file behind the tool's back on POSIX; the
    #     O_EXCL|O_NOFOLLOW create in _emit is the second layer),
    #   * it must not alias an input path directly, relatively, via symlink or
    #     via hardlink (realpath + inode comparison, not string equality),
    #   * the two inputs must not be the same file either.
    refusal: Optional[str] = None
    if args.out:
        out_abs = os.path.abspath(args.out)
        if os.path.lexists(out_abs):
            refusal = "--out must be a new file: the path already exists"
        else:
            link = _is_symlink_anywhere(out_abs)
            if link:
                refusal = f"--out path resolves through a symbolic link: {link}"
    if refusal is None and args.out:
        for label, inp in (("--counts", args.counts), ("--metadata", args.metadata),
                           ("--airway-rdata", args.airway_rdata)):
            if inp and _same_file(args.out, inp):
                refusal = f"--out must not overwrite/alias the {label} input"
                break
    if refusal is None and args.counts and args.metadata and _same_file(args.counts, args.metadata):
        refusal = "--counts and --metadata must not be the same file (symlink/hardlink aliasing refused)"
    if refusal:
        print(json.dumps({"tool": TOOL_NAME, "validated": False,
                          "status": "refused",
                          "errors": [refusal]}, indent=2))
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
        airway_rdata_path=args.airway_rdata,
    )
    _emit(report, args.out)
    return code


def _emit(obj: dict, out: Optional[str]) -> None:
    text = json.dumps(obj, indent=2, ensure_ascii=False)
    if not out:
        print(text)
        return
    # Atomic exclusive creation: the caller has already vetted the path; this
    # open is the second layer — it fails if the file (or, with O_NOFOLLOW on
    # POSIX, a symlink swapped in after the check) appeared in the meantime.
    out_abs = os.path.abspath(out)
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    fd = os.open(out_abs, flags, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            f.write(text + "\n")
            f.flush()
            os.fsync(f.fileno())
    except BaseException:
        try:
            os.unlink(out_abs)
        except OSError:
            pass
        raise


if __name__ == "__main__":
    sys.exit(main())
