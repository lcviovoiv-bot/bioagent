import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const matrixPath = join(root, "docs", "sku-capability-matrix.md");
const subjectPath = process.argv[2] ? resolve(process.argv[2]) : matrixPath;

const snapshot = readFileSync(matrixPath);
const subject = readFileSync(subjectPath);

const render = spawnSync("npx", ["tsx", "scripts/render-sku-matrix.ts"], {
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

if (rendered.equals(subject)) {
  console.log("docs/sku-capability-matrix.md matches scripts/render-sku-matrix.ts");
  process.exit(0);
}

const dir = mkdtempSync(join(tmpdir(), "sku-matrix-"));
const expectedFile = join(dir, "committed.md");
const renderedFile = join(dir, "rendered.md");
writeFileSync(expectedFile, subject);
writeFileSync(renderedFile, rendered);
console.error("docs/sku-capability-matrix.md differs from scripts/render-sku-matrix.ts");
const diff = spawnSync("git", ["diff", "--no-index", "--", expectedFile, renderedFile], {
  encoding: "utf8",
});
if (diff.stdout) process.stderr.write(diff.stdout);
process.exit(1);
