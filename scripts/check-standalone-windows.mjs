#!/usr/bin/env node
// Read-only by default. Materialization requires --copy-to AND --build-root.
// Never removes a partial destination: an operator can inspect it after failure.
// Use only with a trusted source and new destination that other processes do not
// change during the operation. Node lacks stable directory-handle operations
// here, so these checks cannot defeat an actively racing filesystem attacker.
import { createHash } from "node:crypto";
import { createReadStream, constants } from "node:fs";
import { copyFile, lstat, mkdir, readlink, readdir, realpath, stat } from "node:fs/promises";
import path from "node:path";

const keyFiles = {
  server: "server.js",
  worker: "src/lib/agent/runtime/artifact-archive-worker.cjs",
  jszip: "node_modules/jszip/dist/jszip.min.js",
};

function usage() {
  return "node scripts/check-standalone-windows.mjs <standalone-dir> [--build-root <dir>] [--copy-to <new-dir>]";
}

function parse(args) {
  if (args.length === 1 && args[0] === "--help") return { help: true };
  const source = args.shift();
  if (!source || source.startsWith("--")) throw new Error(usage());
  const result = { source };
  while (args.length) {
    const flag = args.shift();
    if (!["--build-root", "--copy-to"].includes(flag)) throw new Error(`Unknown option: ${flag}`);
    const value = args.shift();
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}`);
    const key = flag === "--build-root" ? "buildRoot" : "copyTo";
    if (result[key]) throw new Error(`Duplicate option: ${flag}`);
    result[key] = value;
  }
  if (result.copyTo && !result.buildRoot) throw new Error("--copy-to requires an explicit --build-root");
  return result;
}

function contains(root, candidate) {
  const rel = path.relative(root, candidate);
  return rel === "" || (!path.isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${path.sep}`));
}

function identity(value) {
  const normalized = path.normalize(value);
  return process.platform === "win32" ? normalized.toLowerCase() : normalized;
}

function hashFile(filename) {
  return new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filename);
    stream.on("error", reject);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

// Follow links only within the explicitly selected boundary. A recursion stack,
// rather than a global visited set, permits two aliases of the same directory.
async function inspect(root, boundary) {
  const links = [];
  const issues = [];
  let files = 0;
  let directories = 0;
  async function visit(item, stack) {
    let info;
    try { info = await lstat(item); }
    catch (error) { issues.push({ path: item, error: `lstat: ${error.message}` }); return; }
    if (info.isSymbolicLink()) {
      const link = { path: item, linkTarget: null, resolvedTarget: null, withinBuildRoot: false, followed: false };
      links.push(link);
      try {
        link.linkTarget = await readlink(item);
        link.resolvedTarget = await realpath(item);
        link.withinBuildRoot = contains(boundary, link.resolvedTarget);
        if (!link.withinBuildRoot) return;
        link.followed = true;
        info = await stat(item);
      } catch (error) { issues.push({ path: item, error: `link: ${error.message}` }); return; }
    }
    if (info.isFile()) { files++; return; }
    if (!info.isDirectory()) { issues.push({ path: item, error: "Unsupported non-file entry" }); return; }
    let resolved;
    try { resolved = await realpath(item); }
    catch (error) { issues.push({ path: item, error: `realpath: ${error.message}` }); return; }
    if (!contains(boundary, resolved)) { issues.push({ path: item, error: `Directory escapes build root: ${resolved}` }); return; }
    const key = identity(resolved);
    if (stack.has(key)) { issues.push({ path: item, error: `Directory link cycle: ${resolved}` }); return; }
    const next = new Set(stack);
    next.add(key);
    directories++;
    let entries;
    try { entries = await readdir(item); }
    catch (error) { issues.push({ path: item, error: `readdir: ${error.message}` }); return; }
    entries.sort();
    for (const name of entries) await visit(path.join(item, name), next);
  }
  await visit(root, new Set());
  const keys = {};
  for (const [name, relative] of Object.entries(keyFiles)) {
    const filename = path.join(root, relative);
    try {
      const resolvedPath = await realpath(filename);
      if (!contains(boundary, resolvedPath)) {
        keys[name] = { path: filename, resolvedPath, withinBuildRoot: false, error: "Key file resolves outside build root" };
        continue;
      }
      if (!(await stat(resolvedPath)).isFile()) throw new Error("not a regular file");
      keys[name] = { path: filename, resolvedPath, withinBuildRoot: true, sha256: await hashFile(resolvedPath) };
    } catch (error) { keys[name] = { path: filename, error: error.message }; }
  }
  return { root, boundary, links, issues, keys, files, directories };
}

function validKeys(report) {
  return Object.values(report.keys).every((item) => item.sha256 && item.withinBuildRoot);
}

async function materialize(source, destination, boundary) {
  async function checkedDirectory(dir) {
    const info = await lstat(dir);
    if (info.isSymbolicLink() || !info.isDirectory()) throw new Error(`Destination directory was replaced: ${dir}`);
    const actual = await realpath(dir);
    if (!contains(destination, actual) || identity(actual) !== identity(dir)) {
      throw new Error(`Destination directory escapes or changed: ${dir} -> ${actual}`);
    }
    return actual;
  }
  const rootParent = await realpath(path.dirname(destination));
  if (identity(rootParent) !== identity(path.dirname(destination))) throw new Error("Destination parent changed before creation");
  await mkdir(path.join(rootParent, path.basename(destination)));
  await checkedDirectory(destination);
  async function copyItem(src, dst, stack) {
    if (!contains(destination, dst)) throw new Error(`Destination escapes new directory: ${dst}`);
    const resolved = await realpath(src);
    if (!contains(boundary, resolved)) throw new Error(`Source escapes build root: ${src} -> ${resolved}`);
    const info = await stat(resolved);
    const parent = await checkedDirectory(path.dirname(dst));
    const target = path.join(parent, path.basename(dst));
    if (!contains(destination, target)) throw new Error(`Destination target escapes new directory: ${target}`);
    if (info.isFile()) {
      await copyFile(resolved, target, constants.COPYFILE_EXCL);
      await checkedDirectory(parent);
      const output = await lstat(target);
      if (output.isSymbolicLink() || !output.isFile() || identity(await realpath(target)) !== identity(target)) {
        throw new Error(`Destination file changed during copy: ${target}`);
      }
      return;
    }
    if (!info.isDirectory()) throw new Error(`Unsupported non-file entry: ${src}`);
    const key = identity(resolved);
    if (stack.has(key)) throw new Error(`Directory link cycle: ${src} -> ${resolved}`);
    const next = new Set(stack);
    next.add(key);
    await mkdir(target);
    await checkedDirectory(target);
    const entries = await readdir(resolved);
    entries.sort();
    for (const name of entries) await copyItem(path.join(resolved, name), path.join(target, name), next);
  }
  const rootSource = await realpath(source);
  if (!contains(boundary, rootSource) || !(await stat(rootSource)).isDirectory()) throw new Error("Invalid source root");
  const stack = new Set([identity(rootSource)]);
  const entries = await readdir(rootSource);
  entries.sort();
  for (const name of entries) await copyItem(path.join(rootSource, name), path.join(destination, name), stack);
}

async function main() {
  const options = parse(process.argv.slice(2));
  if (options.help) return { ok: true, usage: usage() };
  const sourceInput = path.resolve(options.source);
  const source = await realpath(sourceInput);
  if (!(await stat(source)).isDirectory()) throw new Error("Standalone source must be a directory");
  const boundary = options.buildRoot ? await realpath(path.resolve(options.buildRoot)) : source;
  if (!(await stat(boundary)).isDirectory()) throw new Error("Build root must be a directory");
  if (!contains(boundary, source)) throw new Error("Standalone source is outside the build root");
  // Preserve the supplied spelling so a standalone directory that is itself a
  // junction is reported rather than silently hidden by realpath().
  const sourceReport = await inspect(sourceInput, boundary);
  const outside = sourceReport.links.filter((link) => !link.withinBuildRoot);
  const sourceUsable = validKeys(sourceReport) && !sourceReport.issues.length && !outside.length;
  const result = {
    ok: false,
    mode: options.copyTo ? "materialize" : "inspect",
    sourceInput,
    source: sourceReport,
    portable: sourceReport.links.length === 0 && sourceUsable,
    note: "External links are not traversed; only --build-root permits traversal outside standalone. Use trusted source and new destination that remain unchanged during operation: concurrent filesystem replacement cannot be fully prevented.",
  };
  if (!options.copyTo) {
    result.ok = result.portable;
    return result;
  }
  if (!sourceUsable) throw Object.assign(new Error("Source has missing files, inaccessible entries, cycles, or links outside the build root"), { report: result });
  const requested = path.resolve(options.copyTo);
  const parent = await realpath(path.dirname(requested));
  const destination = path.join(parent, path.basename(requested));
  if (contains(boundary, destination) || contains(destination, boundary) || contains(source, destination) || contains(destination, source)) {
    throw Object.assign(new Error("Destination and source/build root must not contain one another"), { report: result });
  }
  try {
    await lstat(destination);
    throw new Error(`Destination already exists: ${destination}`);
  } catch (error) {
    if (error.code !== "ENOENT") throw Object.assign(error, { report: result });
  }
  result.destination = destination;
  try {
    await materialize(source, destination, boundary);
    const copyReport = await inspect(destination, destination);
    result.copy = copyReport;
    const sameKeys = Object.keys(keyFiles).every((name) => copyReport.keys[name]?.sha256 === sourceReport.keys[name]?.sha256);
    result.ok = validKeys(copyReport) && copyReport.issues.length === 0 && copyReport.links.length === 0 && sameKeys;
    if (!result.ok) result.error = "Materialized copy failed link or key-file verification; destination was retained";
  } catch (error) {
    result.error = `${error.message}; any partial destination was retained`;
  }
  return result;
}

try {
  const result = await main();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  if (!result.ok) process.exitCode = 1;
} catch (error) {
  process.stdout.write(`${JSON.stringify({ ok: false, error: error.message, ...(error.report ? { report: error.report } : {}) }, null, 2)}\n`);
  process.exitCode = 1;
}
