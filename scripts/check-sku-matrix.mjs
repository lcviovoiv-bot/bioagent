import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const matrixPath = join(root, "docs", "sku-capability-matrix.md");
const subjectPath = process.argv[2] ? resolve(process.argv[2]) : matrixPath;

const snapshot = readFileSync(matrixPath);
const subject = readFileSync(subjectPath);

// Prefer the locally-installed tsx loader over `npx`: on Windows `npx` is a
// `.cmd` shim that CreateProcess cannot resolve by bare name (`spawnSync npx
// ENOENT`), and relying on it makes the check fragile across PATH setups.
const tsxCli = join(root, "node_modules", "tsx", "dist", "cli.mjs");
if (!existsSync(tsxCli)) {
  console.error("tsx is not installed; run `npm ci` first");
  process.exit(1);
}
const render = spawnSync(process.execPath, [tsxCli, "scripts/render-sku-matrix.ts"], {
  cwd: root,
  stdio: "inherit",
});

let rendered;
try {
  if (render.error) {
    console.error(render.error.message);
    process.exit(1);
  }
  if (render.status !== 0) process.exit(render.status ?? 1);
  rendered = readFileSync(matrixPath);
} finally {
  writeFileSync(matrixPath, snapshot);
}

// Normalize line endings before comparing: the renderer always emits LF, but a
// Windows checkout (core.autocrlf) may materialize the committed file as CRLF.
// The guard's job is to catch real content drift, not EOL noise.
const normalizeEol = (buf) => buf.toString("utf8").replace(/\r\n/g, "\n");

if (normalizeEol(rendered) === normalizeEol(subject)) {
  console.log("docs/sku-capability-matrix.md matches scripts/render-sku-matrix.ts");
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), "sku-matrix-"));
const expectedFile = join(dir, "committed.md");
const renderedFile = join(dir, "rendered.md");
writeFileSync(expectedFile, normalizeEol(subject));
writeFileSync(renderedFile, normalizeEol(rendered));
console.error("docs/sku-capability-matrix.md differs from scripts/render-sku-matrix.ts");
const diff = spawnSync("git", ["diff", "--no-index", "--", expectedFile, renderedFile], {
  encoding: "utf8",
});
if (diff.stdout) process.stderr.write(diff.stdout);
process.exit(1);
