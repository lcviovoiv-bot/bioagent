#!/usr/bin/env node
/**
 * Package the out-of-Next worker release tree.
 *
 * Why: `biogenius-agent-worker` ran `tsx scripts/agent-run-worker.ts` and
 * `biogenius-broker` ran `python3 services/biomni-worker/ledgered_broker_http.py`
 * straight out of the mutable git worktree, so their code version drifted from the
 * `.next` artifact that `biogenius` serves. This produces a self-contained tree
 * pinned to one commit; units point at `/opt/biogenius/worker` (a symlink to a
 * release directory), never at the working tree.
 *
 * Only files tracked by git at HEAD are copied, so an untracked file on the build
 * machine can never leak into a release.
 *
 * Usage: node scripts/build-worker.mjs [outDir]
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";

const outDir = process.argv[2] || join("dist", "worker");
const root = process.cwd();
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });

const sourceSha = git("rev-parse", "HEAD").trim();
if (git("status", "--porcelain=v1", "--untracked-files=all").length > 0) {
  console.error("[worker] refusing to package from a dirty tree");
  process.exit(1);
}

// Everything the worker and the broker import. `src` is copied whole: it is 8 MB and
// keeps `@/` resolution honest instead of chasing per-file dependencies.
const ROOTS = ["scripts", "services/biomni-worker", "src", "tsconfig.json", "package.json"];
const tracked = git("ls-tree", "-r", "--name-only", "HEAD", "--", ...ROOTS)
  .split("\n")
  .map((l) => l.trim())
  .filter(Boolean);

rmSync(outDir, { recursive: true, force: true });
const entries = [];
for (const rel of tracked) {
  const from = join(root, rel);
  const to = join(outDir, rel);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  const bytes = statSync(to).size;
  entries.push({ path: rel.split(sep).join("/"), bytes, sha256: createHash("sha256").update(readFileSync(to)).digest("hex") });
}

const manifest = {
  kind: "biogenius-worker-tree",
  sourceSha,
  packagedAt: new Date().toISOString(),
  entry: "scripts/agent-run-worker.ts",
  broker: "services/biomni-worker/ledgered_broker_http.py",
  files: entries.length,
  bytes: entries.reduce((n, e) => n + e.bytes, 0),
  entries,
};
writeFileSync(join(outDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");

console.log(`[worker] packaged ${manifest.files} tracked files / ${(manifest.bytes / 1024 / 1024).toFixed(1)} MB`);
console.log(`[worker] source=${sourceSha}`);
console.log(`[worker] out=${outDir}`);
