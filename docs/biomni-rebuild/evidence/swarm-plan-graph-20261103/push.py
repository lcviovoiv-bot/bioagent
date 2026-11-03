"""Push the reconstructed swarm-plan-graph bundle to GitHub in one commit.

Uses the Git Data API (blob -> tree -> commit -> ref) so we never have to clone
the repository. Every file under the local bundle directory is uploaded except
build artifacts.
"""
import base64
import json
import os
import subprocess
import sys
import urllib.request

REPO = "lcviovoiv-bot/BioGenius"
BRANCH = "main"
PREFIX = "docs/biomni-rebuild/evidence/swarm-plan-graph-20261103"

LOCAL = os.path.dirname(os.path.abspath(__file__))
SKIP_DIRS = {"node_modules", "dist", "tmp", ".verify", ".git"}
SKIP_EXT = {".log"}

TOKEN = subprocess.check_output(["gh", "auth", "token"], text=True).strip()


def api(method, path, payload=None):
    url = f"https://api.github.com{path}"
    data = json.dumps(payload).encode() if payload is not None else None
    req = urllib.request.Request(url, data=data, method=method)
    req.add_header("Authorization", f"Bearer {TOKEN}")
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("User-Agent", "push-script")
    if data:
        req.add_header("Content-Type", "application/json")
    try:
        with urllib.request.urlopen(req) as resp:
            return json.loads(resp.read().decode())
    except urllib.error.HTTPError as exc:
        sys.exit(f"{method} {path} -> {exc.code}\n{exc.read().decode()[:800]}")


def collect():
    out = []
    for root, dirs, files in os.walk(LOCAL):
        dirs[:] = [d for d in dirs if d not in SKIP_DIRS]
        for name in files:
            if os.path.splitext(name)[1] in SKIP_EXT:
                continue
            full = os.path.join(root, name)
            rel = os.path.relpath(full, LOCAL).replace(os.sep, "/")
            out.append((rel, full))
    return sorted(out)


files = collect()
print(f"{len(files)} files to upload")

entries = []
for rel, full in files:
    raw = open(full, "rb").read()
    blob = api("POST", f"/repos/{REPO}/git/blobs", {
        "content": base64.b64encode(raw).decode(),
        "encoding": "base64",
    })
    entries.append({"path": f"{PREFIX}/{rel}", "mode": "100644",
                    "type": "blob", "sha": blob["sha"]})
    print(f"  blob {rel:48s} {len(raw):>8d} B")

ref = api("GET", f"/repos/{REPO}/git/ref/heads/{BRANCH}")
parent = ref["object"]["sha"]
base_tree = api("GET", f"/repos/{REPO}/git/commits/{parent}")["tree"]["sha"]
print(f"parent commit {parent[:10]}  base tree {base_tree[:10]}")

tree = api("POST", f"/repos/{REPO}/git/trees", {"base_tree": base_tree, "tree": entries})
print(f"new tree {tree['sha'][:10]}")

message = (
    "biomni(2026-11-03): finish the swarm-plan reconstruction + runnable demo\n\n"
    "Layout, node, and legend modules are now reconstructed line by line instead\n"
    "of stubbed:\n"
    "  - task-graph-layout.ts  (module 45422) dagre geometry, hidden containment\n"
    "    edges, cycle-closing branches demoted to animated edges, label de-dup\n"
    "  - task-graph-node.tsx   (module 66661) nodeHeight() + flow/stage cards\n"
    "  - task-graph-legend.tsx (module 19625) conditional legend\n"
    "  - task-graph-types.ts, ui-kit.tsx (types + stand-in for in-repo shadcn)\n\n"
    "demo/ is a minimal Vite app that imports ../src directly:\n"
    "  - npm run verify    17 headless assertions over model + layout\n"
    "  - npm run typecheck strict, zero errors against ../src\n"
    "  - npm run build     verified\n\n"
    "README sections 8-11 rewritten: the 'not reconstructed' caveat is gone,\n"
    "replaced by the layout rules, the demo, and an honest list of what is still\n"
    "unknown."
)
commit = api("POST", f"/repos/{REPO}/git/commits", {
    "message": message, "tree": tree["sha"], "parents": [parent],
})
api("PATCH", f"/repos/{REPO}/git/refs/heads/{BRANCH}", {"sha": commit["sha"]})
print(f"\ncommit {commit['sha']}")
print(f"https://github.com/{REPO}/commit/{commit['sha']}")
