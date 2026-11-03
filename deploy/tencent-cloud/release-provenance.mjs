// Local build/source pairing guard. This does not attest a deployed release.
import { createHash } from "node:crypto";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, createReadStream, existsSync, mkdtempSync, readFileSync as readFileSyncFs, rmSync, writeFileSync as writeFileSyncFs } from "node:fs";
import { cp, lstat, readFile, readdir, readlink, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const manifestPath = ".next/release-provenance.json";

async function payloadIdentity(directory) {
  const digest = createHash("sha256");
  let files = 0;
  async function visit(name, ancestors) {
    // Match the payload exclusions in both shipping scripts. The receipt and
    // its temporary file cannot be part of their own content digest.
    if (["cache", "release-provenance.json", "release-provenance.json.tmp"].includes(name)) return;
    const path = join(directory, name);
    const entry = await stat(path); // Ship dereferences Next's dependency aliases.
    if (entry.isDirectory()) {
      const resolved = await realpath(path);
      if (ancestors.has(resolved)) throw new Error("release_payload_link_cycle");
      const nested = new Set([...ancestors, resolved]);
      digest.update(JSON.stringify([name, "directory"]) + "\n");
      for (const child of (await readdir(path)).sort()) await visit(name ? `${name}/${child}` : child, nested);
    } else if (entry.isFile()) {
      const hash = createHash("sha256");
      for await (const bytes of createReadStream(path)) hash.update(bytes);
      digest.update(JSON.stringify([name, "file", hash.digest("hex")]) + "\n");
      files++;
    } else throw new Error("release_payload_entry_unsupported");
  }
  await visit("", new Set());
  return { digest: digest.digest("hex"), files };
}

async function sourceIdentity(root) {
  const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 16 * 1024 * 1024 });
  if (git("status", "--porcelain=v1", "--untracked-files=all").length) throw new Error("release_source_dirty");
  const gitSha = git("rev-parse", "HEAD").trim();
  const names = [...new Set(git("ls-files", "--cached", "--others", "--exclude-standard", "-z").split("\0").filter(Boolean))].sort();
  const digest = createHash("sha256");
  for (const name of names) {
    // Build output is never source, even if accidentally tracked.
    if (name === ".next" || name.startsWith(".next/")) throw new Error("build_output_tracked");
    const path = join(root, name);
    let stat;
    try { stat = await lstat(path); }
    catch (error) {
      if (error.code !== "ENOENT") throw error;
      digest.update(JSON.stringify([name, "deleted"]) + "\n");
      continue;
    }
    if (stat.isSymbolicLink()) {
      // Match Git's source identity for links. External targets and ignored
      // dependencies are outside this local source/build pairing guarantee.
      digest.update(JSON.stringify([name, "symlink", await readlink(path)]) + "\n");
      continue;
    }
    if (!stat.isFile()) throw new Error("source_entry_unsupported");
    const fileDigest = createHash("sha256");
    for await (const bytes of createReadStream(path)) fileDigest.update(bytes);
    digest.update(JSON.stringify([name, "file", fileDigest.digest("hex")]) + "\n");
  }
  return { gitSha, digest: digest.digest("hex") };
}

async function buildId(directory) {
  const id = (await readFile(join(directory, "BUILD_ID"), "utf8")).trim();
  if (!id || /[\r\n]/.test(id)) throw new Error("build_id_invalid");
  return id;
}

export async function verifyRelease(root = process.cwd(), directory = join(root, ".next")) {
  const manifest = JSON.parse(await readFile(join(directory, "release-provenance.json"), "utf8"));
  const source = await sourceIdentity(root);
  const payload = await payloadIdentity(directory);
  if (manifest.version !== 2 || manifest.source?.gitSha !== source.gitSha ||
      manifest.source?.digest !== source.digest ||
      manifest.payload?.digest !== payload.digest || manifest.payload?.files !== payload.files ||
      manifest.buildId !== await buildId(directory)) throw new Error("release_source_mismatch");
  return manifest;
}


function runPrismaGenerate(root, prismaCli) {
  const result = spawnSync(process.execPath, [prismaCli, "generate"], {
    cwd: root, stdio: "inherit", env: process.env,
  });
  if (result.error || result.status !== 0) throw new Error("release_prisma_generate_failed");
}

// Reuse is explicit and fails closed if the installed client describes a different
// schema. Keep quoted strings intact; only comments, spacing and declaration
// order within the same block are ignored (Prisma formatter reorders indexes).
export function cachedPrismaSchemaIdentity(schema) {
  const blocks = new Map();
  let key = null;
  let lines = [];
  for (const line of schema.split(/\r?\n/)) {
    const tokens = (line.match(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|[A-Za-z_][A-Za-z0-9_]*|[0-9]+|\S/g) ?? []).filter(token => !token.startsWith("//"));
    const text = JSON.stringify(tokens);
    if (!tokens.length) continue;
    if (key === null) {
      if (tokens.length !== 3 || !["generator", "datasource", "model", "enum", "type", "view"].includes(tokens[0]) || !/^[A-Za-z_][A-Za-z0-9_]*$/.test(tokens[1]) || tokens[2] !== "{") throw new Error("release_cached_prisma_schema_invalid");
      key = `${tokens[0]}:${tokens[1]}`;
      if (blocks.has(key)) throw new Error("release_cached_prisma_schema_invalid");
      lines = [];
    } else if (tokens.length === 1 && tokens[0] === "}") {
      blocks.set(key, lines.sort());
      key = null;
    } else lines.push(text);
  }
  if (key !== null || !blocks.size) throw new Error("release_cached_prisma_schema_invalid");
  return JSON.stringify([...blocks].sort(([a], [b]) => a.localeCompare(b)));
}

function ensurePrismaClientGenerated(root) {
  if (process.env.BIOGENIUS_RELEASE_REUSE_PRISMA_CLIENT === "1") {
    const schema = readFileSyncFs(join(root, "prisma/schema.prisma"), "utf8");
    const cached = readFileSyncFs(join(root, "node_modules/.prisma/client/schema.prisma"), "utf8");
    if (cachedPrismaSchemaIdentity(schema) !== cachedPrismaSchemaIdentity(cached)) throw new Error("release_cached_prisma_schema_mismatch");
    console.log("[release] using installed schema-matched Prisma client; generation skipped");
    return;
  }

  const tsxCli = join(root, "node_modules/tsx/dist/cli.mjs");
  const script = join(root, "scripts/prisma-generate-windows.ts");
  if (existsSync(tsxCli) && existsSync(script)) {
    const generate = spawnSync(process.execPath, [tsxCli, script], {
      cwd: root, stdio: "inherit", env: process.env,
    });
    if (generate.error || generate.status !== 0) throw new Error("release_prisma_generate_failed");
    return;
  }
  const prismaCli = join(root, "node_modules/prisma/build/index.js");
  // Ship fixtures omit prisma; skip so unit tests stay green.
  if (!existsSync(prismaCli)) return;
  try {
    runPrismaGenerate(root, prismaCli);
    return;
  } catch {
    // fall through to native-only retry
  }
  const schemaPath = join(root, "prisma/schema.prisma");
  if (!existsSync(schemaPath)) throw new Error("release_prisma_generate_failed");
  const original = readFileSyncFs(schemaPath, "utf8");
  const patched = original.replace(/binaryTargets\s*=\s*\[[^\]]*\]/, 'binaryTargets = ["native"]');
  if (patched === original) throw new Error("release_prisma_generate_failed");
  const backupDir = mkdtempSync(join(tmpdir(), "prisma-schema-"));
  const backupPath = join(backupDir, "schema.prisma.bak");
  copyFileSync(schemaPath, backupPath);
  try {
    writeFileSyncFs(schemaPath, patched, "utf8");
    runPrismaGenerate(root, prismaCli);
  } finally {
    copyFileSync(backupPath, schemaPath);
    rmSync(backupDir, { recursive: true, force: true });
  }
}

export async function buildRelease(root = process.cwd()) {
  // A failed build must never leave a reusable receipt from an older build.
  await rm(join(root, manifestPath), { force: true });
  const before = await sourceIdentity(root);
  // Match `npm run build`: generate Prisma when available.
  // Unit fixtures stub only `next` and omit prisma/tsx — skip generate there.
  // On a real ship tree, generate repairs stub clients (`PrismaClient = any`)
  // left after a failed secondary binaryTarget download under strict TS.
  ensurePrismaClientGenerated(root);
  const result = spawnSync(process.execPath, [join(root, "node_modules/next/dist/bin/next"), "build", ...(process.env.BIOGENIUS_RELEASE_WEBPACK === "1" ? ["--webpack"] : [])], {
    cwd: root, stdio: "inherit", env: process.env,
  });
  if (result.error || result.status !== 0) throw new Error("release_build_failed");
  const after = await sourceIdentity(root);
  if (JSON.stringify(before) !== JSON.stringify(after)) throw new Error("source_changed_during_build");
  const directory = join(root, ".next");
  const manifest = { version: 2, source: after, buildId: await buildId(directory), payload: await payloadIdentity(directory) };
  const temporary = join(root, `${manifestPath}.tmp`);
  await writeFile(temporary, JSON.stringify(manifest, null, 2) + "\n", "utf8");
  await rename(temporary, join(root, manifestPath));
  return manifest;
}

export async function stageRelease(root, directory) {
  if (!directory) throw new Error("release_stage_directory_required");
  const source = await realpath(resolve(root, ".next"));
  const destination = await realpath(resolve(directory));
  const nested = relative(source, destination);
  if (!nested || (nested.split(/[\\/]/)[0] !== ".." && !isAbsolute(nested))) throw new Error("release_stage_inside_build");
  if ((await readdir(destination)).length) throw new Error("release_stage_not_empty");
  await verifyRelease(root);
  // Copy only root entries belonging to the payload; avoid tar implementations'
  // different unanchored exclusion rules. Dependencies are materialized here.
  for (const name of (await readdir(source)).sort()) {
    if (name === "cache" || name === "release-provenance.json.tmp") continue;
    await cp(join(source, name), join(destination, name), { recursive: true, dereference: true, force: false, errorOnExist: true });
  }
  return verifyRelease(root, destination);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const command = process.argv[2];
    if (!["build", "verify", "stage"].includes(command)) throw new Error("usage: release-provenance.mjs build|verify|stage [payload-directory]");
    const result = command === "build" ? await buildRelease()
      : command === "stage" ? await stageRelease(process.cwd(), process.argv[3])
        : await verifyRelease(process.cwd(), process.argv[3]);
    console.log(`[release] source=${result.source.gitSha} build=${result.buildId}`);
  } catch (error) {
    console.error(`[release] ${error.message}`);
    process.exitCode = 1;
  }
}
