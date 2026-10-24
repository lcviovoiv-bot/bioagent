import { lstatSync, mkdirSync, mkdtempSync, realpathSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";

function inside(root, candidate) {
  const rel = relative(root, candidate);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function canonicalDirectory(path, label) {
  const stat = lstatSync(path);
  if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error(`${label} must be a real directory`);
  const canonical = realpathSync(path);
  if (canonical !== path) throw new Error(`${label} must not resolve through a symlink or junction`);
  return canonical;
}

/** Create a new private root. An explicit root must be a new absolute path. */
export function createFixtureRoot(envRoot = process.env.BIOGENIUS_TEST_FIXTURE_ROOT) {
  let requested;
  if (envRoot) {
    if (!isAbsolute(envRoot)) throw new Error("BIOGENIUS_TEST_FIXTURE_ROOT must be an absolute path");
    requested = resolve(envRoot);
    mkdirSync(requested, { recursive: false, mode: 0o700 });
  } else {
    requested = mkdtempSync(join(tmpdir(), "biogenius-wb4b-"));
  }
  return canonicalDirectory(requested, "fixture root");
}

/** Validate all fixed output targets before loading Prisma or application code. */
export function validateFixtureTargets(root) {
  const canonicalRoot = canonicalDirectory(resolve(root), "fixture root");
  const dbPath = join(canonicalRoot, "wb4b.db");
  const artifactRoot = join(canonicalRoot, "artifacts");
  const outputPath = join(canonicalRoot, "seed-output.json");

  for (const [path, label] of [[dbPath, "database"], [artifactRoot, "artifact root"], [outputPath, "seed output"]]) {
    if (!inside(canonicalRoot, path)) throw new Error(`${label} escapes fixture root`);
    try {
      const stat = lstatSync(path);
      if (stat.isSymbolicLink()) throw new Error(`${label} must not be a symlink or junction`);
      if (label === "database") throw new Error("refusing to reuse an existing database file");
      if (label === "seed output") throw new Error("refusing to overwrite an existing seed output");
      if (!stat.isDirectory()) throw new Error("artifact root must be a directory");
      if (readdirSync(path).length !== 0) throw new Error("refusing to reuse a non-empty artifact root");
      throw new Error("refusing to reuse an existing artifact root");
    } catch (error) {
      if (error && typeof error === "object" && "code" in error && error.code === "ENOENT") continue;
      throw error;
    }
  }

  return { root: canonicalRoot, dbPath, artifactRoot, outputPath };
}
