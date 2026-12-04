#!/usr/bin/env python3
"""DEEPDIVE 2026-12-04 probes — read-only, reproducible, no LLM calls.

Regenerates every number quoted in DEEPDIVE-2026-12-04-a1-demo-gap.md.

Sub-probes
  drift    vendored tree vs upstream 400c1f36 (declared in UPSTREAM-SOURCE.txt)
           and vs main (77488682). Uses git blob sha1 (CRLF-normalised), the same
           identity git itself uses. Network: only the two trees + compare call.
  skills   the 101 packages in public/skill-files: executable / text-only / R.
  prs      78 open PRs: added-line containment against the vendored tree, plus
           the six that touch biomni/agent/a1.py.
  refusals pipelines/tianhe/analysis.py BLOCKED_METHODS census.

Every probe prints its own coordinates (path:line or sha256) so a claim can be
re-checked without this script. Writes only under --out (default:
docs/biomni-deepdive-2026-12-04/evidence/), so a rerun reproduces the committed
artefacts byte-for-byte and `git diff` is itself the reproducibility check.

Repo root: $BIOAGENT_REPO, else derived from this file. PR archive: $BIOMNI_PRS_DIR
(default E:/biomni-prs; the `prs` probe needs it, the others do not).
The drift probe needs network; evidence/_cache/ holds the 11:31-11:33 GitHub API
snapshots it consumed, so the numbers stay auditable after the API quota resets.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import sys
import urllib.request
from pathlib import Path

def _default_repo() -> Path:
    """Repo root: env override, else derived from this file's location.

    Archived at docs/biomni-deepdive-2026-12-04/scripts/, so the root is
    parents[3]. Falls back to the original取证 path when moved elsewhere.
    """
    env = os.environ.get("BIOAGENT_REPO")
    if env:
        return Path(env).resolve()
    here = Path(__file__).resolve()
    cand = here.parents[3] if len(here.parents) > 3 else here.parent
    if (cand / "upstream/biomni").is_dir():
        return cand
    return Path("E:/_repos/bioagent")


REPO = _default_repo()
VENDOR = REPO / "upstream/biomni"
SKILLS = REPO / "public/skill-files"
PRS = Path(os.environ.get("BIOMNI_PRS_DIR", "E:/biomni-prs"))
BASELINE = "400c1f366b96a35ca253e13c9b06c5076af41d65"
MAIN = "77488682d7f687486742a19f5177a1ea37cfb698"
API = "https://api.github.com/repos/snap-stanford/Biomni"
RAW = "https://raw.githubusercontent.com/snap-stanford/Biomni"


def blobs(root: Path, normalise_crlf: bool = True) -> dict[str, str]:
    """git blob ids for a working tree; CRLF is normalised only for text files.

    Normalising a PNG would manufacture a difference against upstream, which is
    exactly the false positive this probe must not produce.
    """
    binary = {".png", ".jpg", ".jpeg", ".gif", ".pdf", ".zip", ".gz", ".bz2", ".xlsx", ".parquet", ".ico", ".webp"}
    out: dict[str, str] = {}
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d != ".git"]
        for name in filenames:
            path = Path(dirpath) / name
            rel = path.relative_to(root).as_posix()
            raw = path.read_bytes()
            if normalise_crlf and path.suffix.lower() not in binary:
                raw = raw.replace(b"\r\n", b"\n")
            head = b"blob %d\0" % len(raw)
            out[rel] = hashlib.sha1(head + raw).hexdigest()
    return out


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def fetch_json(url: str, cache: Path | None = None) -> dict:
    """Read a cached snapshot when present, otherwise hit the API once."""
    if cache is not None and cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "dd-probe"}), timeout=60) as r:
        return json.load(r)


# Snapshots taken by hand with curl when the anonymous API quota allowed it.
CACHE = Path("E:/biomni-patrol/deepdives/2026-12-04/_cache")
CACHE_FILES = {
    "compare": CACHE / "compare-400c1f36-main.json",
    "tree_baseline": CACHE / "tree-400c1f36.json",
    "tree_main": CACHE / "tree-main-77488682.json",
}


def probe_drift(out: Path) -> dict:
    cmp_ = fetch_json(f"{API}/compare/{BASELINE}...{MAIN}", CACHE_FILES["compare"])
    tree_base = fetch_json(f"{API}/git/trees/{BASELINE}?recursive=1", CACHE_FILES["tree_baseline"])
    tree_main = fetch_json(f"{API}/git/trees/{MAIN}?recursive=1", CACHE_FILES["tree_main"])
    base = {x["path"]: x["sha"] for x in tree_base["tree"] if x["type"] == "blob"}
    main = {x["path"]: x["sha"] for x in tree_main["tree"] if x["type"] == "blob"}
    local = blobs(VENDOR)

    missing = sorted(set(base) - set(local))
    extra = sorted(set(local) - set(base))
    deviated = sorted(p for p in set(base) & set(local) if base[p] != local[p])

    rows = []
    for path in deviated:
        rows.append(
            {
                "path": path,
                "local": local[path],
                "upstream_baseline": base[path],
                "upstream_main": main.get(path),
                "equals_main": local[path] == main.get(path),
                "sha256_local": sha256_file(VENDOR / path),
            }
        )

    ledger = json.loads((REPO / "data/biomni-runtime/official-source.json").read_text(encoding="utf-8"))
    locked = set(ledger["sourceFiles"])
    drift_files = {f["filename"] for f in cmp_["files"]}
    result = {
        "baseline": BASELINE,
        "main": MAIN,
        "status": cmp_["status"],
        "ahead_by": cmp_["ahead_by"],
        "behind_by": cmp_["behind_by"],
        "commits": [
            {"sha": c["sha"][:8], "date": c["commit"]["author"]["date"], "title": c["commit"]["message"].splitlines()[0]}
            for c in cmp_["commits"]
        ],
        "compare_files": [
            {"filename": f["filename"], "status": f["status"], "additions": f["additions"], "deletions": f["deletions"]}
            for f in cmp_["files"]
        ],
        "local_files": len(local),
        "upstream_baseline_blobs": len(base),
        "missing_locally": missing,
        "extra_locally": extra,
        "deviated": rows,
        "ledger_locked_files": len(locked),
        "ledger_covers_drift_files": sorted(locked & drift_files),
        "drift_files_not_in_ledger": sorted(drift_files - locked),
        "ledger_check_note": "official-source.json --check compares raw bytes; a CRLF checkout makes it fail while every per-file sha256 still matches",
    }
    (out / "upstream-drift.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return result


def probe_skills(out: Path) -> dict:
    rows = []
    for path in sorted(SKILLS.glob("*.json")):
        pkg = json.loads(path.read_text(encoding="utf-8"))
        files = pkg.get("files") or {}
        names = [n.lower() for n in files]
        has_run = any(os.path.basename(n) == "run_skill.py" for n in names)
        has_contract = any(os.path.basename(n) == "contract.json" for n in names)
        has_skill_md = any(os.path.basename(n) == "skill.md" for n in names)
        py = sum(1 for n in names if n.endswith(".py"))
        r = sum(1 for n in names if n.endswith(".r"))
        rows.append(
            {
                "id": pkg["id"],
                "entrypoint": pkg.get("entrypoint"),
                "files": len(files),
                "chars": sum(v.get("chars", 0) for v in files.values()),
                "run_skill_py": int(has_run),
                "contract_json": int(has_contract),
                "skill_md": int(has_skill_md),
                "py_scripts": py,
                "r_scripts": r,
                "executable_by_criterion": int(has_run and has_contract),
            }
        )
    hdr = list(rows[0])
    with (out / "skills-executability.tsv").open("w", encoding="utf-8", newline="") as fh:
        fh.write("\t".join(hdr) + "\n")
        for row in rows:
            fh.write("\t".join(str(row[h]) for h in hdr) + "\n")
    summary = {
        "packages": len(rows),
        "run_skill_py": sum(r["run_skill_py"] for r in rows),
        "contract_json": sum(r["contract_json"] for r in rows),
        "both": sum(r["executable_by_criterion"] for r in rows),
        "skill_md": sum(r["skill_md"] for r in rows),
        "any_py": sum(1 for r in rows if r["py_scripts"]),
        "any_r": sum(1 for r in rows if r["r_scripts"]),
        "both_and_r": [r["id"] for r in rows if r["executable_by_criterion"] and r["r_scripts"]],
        "r_only": [r["id"] for r in rows if r["r_scripts"] and not r["py_scripts"]],
        "staged_by_default": read_default_skills(),
    }
    (out / "skills-summary.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return summary


def read_default_skills() -> list[str]:
    text = (REPO / "services/biomni-worker/kernel_skills.py").read_text(encoding="utf-8")
    match = re.search(r"DEFAULT_SKILLS = \(([^)]*)\)", text)
    return re.findall(r'"([^"]+)"', match.group(1)) if match else []


def probe_prs(out: Path) -> dict:
    index = json.loads((PRS / "pr-index.json").read_text(encoding="utf-8"))
    local = blobs(VENDOR)
    rows = []
    for pr in index["pull_requests"]:
        if pr["state"] != "open":
            continue
        diff = (PRS / "diffs" / f"pr-{pr['number']:04d}.diff").read_text(encoding="utf-8", errors="replace")
        added = hit = 0
        files: list[str] = []
        for block in re.split(r"(?m)^diff --git ", diff)[1:]:
            head = re.match(r"a/(\S+) b/", block)
            if not head:
                continue
            name = head.group(1)
            files.append(name)
            src_path = VENDOR / name
            if not src_path.exists():
                continue
            src = src_path.read_text(encoding="utf-8", errors="replace").replace("\r\n", "\n")
            for line in block.split("\n"):
                if line.startswith("+") and not line.startswith("+++"):
                    text = line[1:].strip()
                    if len(text) < 25:
                        continue
                    added += 1
                    if text in src:
                        hit += 1
        rows.append(
            {
                "pr": pr["number"],
                "title": pr["title"][:70],
                "additions": pr["additions"],
                "deletions": pr["deletions"],
                "files": len(files),
                "added_lines": added,
                "already_in_vendored": hit,
                "touches_a1": int("biomni/agent/a1.py" in files),
            }
        )
    rows.sort(key=lambda r: (r["already_in_vendored"] / r["added_lines"]) if r["added_lines"] else 9)
    hdr = list(rows[0])
    with (out / "open-pr-hits.tsv").open("w", encoding="utf-8", newline="") as fh:
        fh.write("\t".join(hdr) + "\n")
        for row in rows:
            fh.write("\t".join(str(row[h]) for h in hdr) + "\n")
    a1 = [r for r in rows if r["touches_a1"]]
    (out / "open-pr-a1.tsv").write_text(
        "\t".join(["pr", "title", "added_lines", "already_in_vendored", "additions", "deletions"]) + "\n"
        + "\n".join(
            "\t".join(str(x) for x in (r["pr"], r["title"], r["added_lines"], r["already_in_vendored"], r["additions"], r["deletions"]))
            for r in a1
        )
        + "\n",
        encoding="utf-8",
        newline="\n",
    )
    return {"open": len(rows), "touching_a1": len(a1), "a1_prs": a1}


def probe_refusals(out: Path) -> dict:
    """Census of analysis.py's declared capability refusals (AST, not regex)."""
    import ast

    source = (REPO / "pipelines/tianhe/analysis.py").read_text(encoding="utf-8")
    tree = ast.parse(source)
    blocked_skus = blocked_keys = runners = 0
    for node in tree.body:
        if not (isinstance(node, ast.Assign) and isinstance(node.targets[0], ast.Name)):
            continue
        name = node.targets[0].id
        if name == "BLOCKED_METHODS" and isinstance(node.value, ast.Dict):
            blocked_skus = len(node.value.keys)
            blocked_keys = sum(len(v.keys) for v in node.value.values if isinstance(v, ast.Dict))
        elif name == "RUNNERS" and isinstance(node.value, ast.Dict):
            runners = len(node.value.keys)
    result = {"blocked_skus": blocked_skus, "blocked_method_keys": blocked_keys, "runner_entries": runners}
    (out / "tianhe-refusals.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8", newline="\n")
    return result


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument(
        "--out",
        default=str(REPO / "docs/biomni-deepdive-2026-12-04/evidence"),
        help="artefact directory; defaults to the committed evidence dir so a rerun diffs clean",
    )
    ap.add_argument("probes", nargs="*", default=["drift", "skills", "prs", "refusals"])
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)
    for name in args.probes:
        fn = {"drift": probe_drift, "skills": probe_skills, "prs": probe_prs, "refusals": probe_refusals}[name]
        print(f"[{name}]", json.dumps(fn(out), ensure_ascii=False)[:1200])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
