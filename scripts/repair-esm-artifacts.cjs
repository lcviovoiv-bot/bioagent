#!/usr/bin/env node
/**
 * Repair packages whose ESM (.mjs) artifacts are missing from node_modules.
 *
 * The sandbox safe-delete shim can abort mid-install, leaving packages with
 * their CJS files but zero .mjs outputs. Turbopack resolves the `import`
 * condition first, so the build then fails with "Module not found" on a
 * package that *looks* installed. This re-fetches each damaged package's
 * tarball straight from the registry and overlays the missing files.
 */
const { execSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");

const ROOT = process.argv[2] || process.cwd();
const NM = path.join(ROOT, "node_modules");

/** Packages we know the build needs; extend as new failures appear. */
const TARGETS = [
  "react-aria-components",
  "react-stately",
  "@react-stately/collections",
  "@react-aria/utils",
  "@base-ui/react",
  "@heroui/react",
  "@heroui/styles",
  "lucide-react",
];

function pkgDir(name) {
  return path.join(NM, name);
}

function countMjs(dir) {
  let n = 0;
  const walk = (d) => {
    let entries;
    try {
      entries = fs.readdirSync(d, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith(".mjs")) n++;
    }
  };
  walk(dir);
  return n;
}

/** Does the package's own manifest advertise an ESM entry? */
function declaresEsm(dir) {
  try {
    const p = JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8"));
    const blob = JSON.stringify({ ...p.exports, module: p.module, main: p.main });
    return /\.mjs/.test(blob);
  } catch {
    return false;
  }
}

function version(dir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "package.json"), "utf8")).version;
  } catch {
    return null;
  }
}

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mjs-repair-"));
const repaired = [];
const skipped = [];

for (const name of TARGETS) {
  const dir = pkgDir(name);
  if (!fs.existsSync(dir)) {
    skipped.push(`${name} (not installed)`);
    continue;
  }
  const before = countMjs(dir);
  if (before > 0 && !declaresEsm(dir)) {
    skipped.push(`${name} (no ESM declared)`);
    continue;
  }
  const v = version(dir);
  if (!v) {
    skipped.push(`${name} (no version)`);
    continue;
  }
  // A package that declares .mjs but has none, OR has suspiciously few, is
  // treated as damaged. Overlay is idempotent, so re-running is safe.
  const out = path.join(tmp, name.replace(/[/@]/g, "_"));
  fs.mkdirSync(out, { recursive: true });
  try {
    execSync(`npm pack ${name}@${v} --silent`, { cwd: out, stdio: "pipe" });
    const tgz = fs.readdirSync(out).find((f) => f.endsWith(".tgz"));
    if (!tgz) throw new Error("no tarball");
    execSync(`tar -xzf ${tgz}`, { cwd: out, stdio: "pipe" });
    const pkgRoot = path.join(out, "package");
    // Overlay the whole package body. Some packages keep their ESM outputs in
    // `dist/`, some under `exports/`, and some (e.g. @base-ui/react) inline in
    // per-component subdirectories — a blanket copy is the only reliable fix.
    // Skip node_modules inside the tarball to avoid clobbering nested deps.
    const skip = new Set(["node_modules", ".git"]);
    const overlay = (from, to) => {
      for (const e of fs.readdirSync(from, { withFileTypes: true })) {
        if (skip.has(e.name)) continue;
        const src = path.join(from, e.name);
        const dst = path.join(to, e.name);
        if (e.isDirectory()) {
          fs.mkdirSync(dst, { recursive: true });
          overlay(src, dst);
        } else {
          fs.copyFileSync(src, dst);
        }
      }
    };
    overlay(pkgRoot, dir);
    const after = countMjs(dir);
    repaired.push(`${name}@${v}: ${before} → ${after} .mjs`);
  } catch (e) {
    skipped.push(`${name}: repair failed (${e.message.split("\n")[0]})`);
  }
}

console.log("REPAIRED:");
for (const r of repaired) console.log("  " + r);
console.log("SKIPPED:");
for (const s of skipped) console.log("  " + s);
