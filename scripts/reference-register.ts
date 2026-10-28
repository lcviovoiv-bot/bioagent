import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rename, rm, lstat, realpath } from "node:fs/promises";
import path from "node:path";
import { parseReferenceManifest, REFERENCE_IDS, type ReferenceId, type ReferenceManifest } from "../src/lib/references/registry";

function within(root: string, candidate: string) {
  const rel = path.relative(root, candidate);
  return rel === "" || (!rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel));
}

async function sha256File(filePath: string) {
  const hash = createHash("sha256");
  await new Promise<void>((resolve, reject) => {
    const stream = createReadStream(filePath);
    stream.on("data", (chunk: string | Buffer) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", resolve);
  });
  return hash.digest("hex");
}

async function main() {
  const [resourceArg, versionArg, draftPathArg] = process.argv.slice(2);
  const rootEnv = process.env.BIOMNI_REFERENCE_REGISTRY_ROOT?.trim();
  if (!rootEnv) throw new Error("Set BIOMNI_REFERENCE_REGISTRY_ROOT to the managed registry directory");
  if (!REFERENCE_IDS.includes(resourceArg as ReferenceId) || !versionArg || !draftPathArg) throw new Error("Usage: tsx scripts/reference-register.ts <resourceId> <version> <draft.json>");
  const resourceId = resourceArg as ReferenceId;
  if (!/^[A-Za-z0-9][A-Za-z0-9._+-]{0,127}$/.test(versionArg)) throw new Error("Version must be a safe registry key");
  const root = path.resolve(rootEnv);
  const rootStat = await lstat(root);
  if (!rootStat.isDirectory() || rootStat.isSymbolicLink()) throw new Error("Registry root must be a real directory");
  const resourceDir = path.join(root, resourceId);
  const versionDir = path.join(resourceDir, versionArg);
  if (!within(root, versionDir)) throw new Error("Version path escapes registry root");
  const lockPath = path.join(resourceDir, ".reference-register.lock");
  await mkdir(resourceDir, { recursive: true });
  if ((await lstat(resourceDir)).isSymbolicLink()) throw new Error("Resource directory cannot be a symlink");
  let lock;
  try { lock = await open(lockPath, "wx", 0o600); }
  catch { throw new Error("Another registration is running or a stale lock needs manual review"); }
  const tmpManifest = path.join(versionDir, `.manifest.${randomUUID()}.tmp`);
  try {
    await mkdir(versionDir, { recursive: false }).catch((error: NodeJS.ErrnoException) => {
      if (error.code !== "EEXIST") throw error;
    });
    const rootReal = await realpath(root);
    const dirReal = await realpath(versionDir);
    if (!within(rootReal, dirReal) || (await lstat(versionDir)).isSymbolicLink()) throw new Error("Version directory escapes registry root");
    const manifestTarget = path.join(versionDir, "manifest.json");
    try { await lstat(manifestTarget); throw new Error("A manifest already exists; registered versions are immutable"); }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    const draft = JSON.parse(await readFile(path.resolve(draftPathArg), "utf8")) as unknown;
    if (draft && typeof draft === "object" && !Array.isArray(draft) && Array.isArray((draft as { files?: unknown }).files)) {
      (draft as { files: unknown[] }).files = (draft as { files: unknown[] }).files.map((entry) => {
        if (!entry || typeof entry !== "object" || Array.isArray(entry)) return entry;
        const file = entry as Record<string, unknown>;
        return { ...file, bytes: Number.isSafeInteger(file.bytes) ? file.bytes : 0, sha256: typeof file.sha256 === "string" && /^[a-f0-9]{64}$/.test(file.sha256) ? file.sha256 : "0".repeat(64) };
      });
    }
    const manifest = parseReferenceManifest(draft, resourceId, versionArg);
    // Match runtime preflight's unique-path contract before reading any payload.
    // Otherwise registration could publish an immutable manifest it cannot use.
    const declaredPaths = new Set<string>();
    for (const file of manifest.files) {
      if (declaredPaths.has(file.path)) throw new Error(`Duplicate reference file path: ${file.path}`);
      declaredPaths.add(file.path);
    }
    const files: ReferenceManifest["files"] = [];
    for (const file of manifest.files) {
      if (path.isAbsolute(file.path) || file.path.includes("\\") || file.path.split("/").some((part) => !part || part === "." || part === "..")) throw new Error(`Unsafe relative path: ${file.path}`);
      const target = path.join(versionDir, ...file.path.split("/"));
      if (!within(dirReal, target)) throw new Error(`File escapes version root: ${file.path}`);
      let cursor = versionDir;
      for (const segment of file.path.split("/")) {
        cursor = path.join(cursor, segment);
        const segmentStat = await lstat(cursor);
        if (segmentStat.isSymbolicLink()) throw new Error(`Symlink is forbidden in registered resource: ${file.path}`);
      }
      const targetStat = await lstat(target);
      if (!targetStat.isFile() || targetStat.isSymbolicLink()) throw new Error(`Expected a regular non-symlink file: ${file.path}`);
      const targetReal = await realpath(target);
      if (!within(dirReal, targetReal)) throw new Error(`File resolves outside version root: ${file.path}`);
      files.push({ path: file.path, bytes: targetStat.size, sha256: await sha256File(target) });
    }
    const registered = {
      ...manifest,
      files,
      validation: {
        state: "checksum_verified" as const,
        checksumsVerifiedAt: new Date().toISOString(),
        toolValidatedAt: null,
        gpuValidatedAt: null,
        evidence: "content hashes computed by reference-register.ts",
      },
    } satisfies ReferenceManifest;
    const serialized = `${JSON.stringify(registered, null, 2)}\n`;
    const tmpHandle = await open(tmpManifest, "wx", 0o600);
    try { await tmpHandle.writeFile(serialized, "utf8"); }
    finally { await tmpHandle.close(); }
    await rename(tmpManifest, manifestTarget);
    const digest = createHash("sha256").update(serialized).digest("hex");
    process.stdout.write(`${JSON.stringify({ resourceId, version: versionArg, manifestSha256: digest, state: registered.validation.state })}\n`);
  } finally {
    await rm(tmpManifest, { force: true });
    await lock?.close();
    await rm(lockPath, { force: true });
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
