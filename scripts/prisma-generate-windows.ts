import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = process.cwd();
const prismaCli = join(root, "node_modules", "prisma", "build", "index.js");
const attempts = Number(process.env.PRISMA_GENERATE_ATTEMPTS || "4");
const prismaClientDir = join(root, "node_modules", ".prisma", "client");
const schemaPath = join(root, "prisma", "schema.prisma");

if (!existsSync(prismaCli)) {
  throw new Error(`Prisma CLI not found: ${prismaCli}`);
}

function runGenerate(env: NodeJS.ProcessEnv = process.env): void {
  execFileSync(process.execPath, [prismaCli, "generate"], {
    cwd: root,
    stdio: "inherit",
    env,
  });
}

function generateWithRetry(): void {
  let lastError: unknown;
  for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
    try {
      runGenerate();
      return;
    } catch (error) {
      lastError = error;
      if (attempt < attempts) {
        const delayMs = 250 * 2 ** (attempt - 1);
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
      }
    }
  }
  throw lastError;
}

/**
 * When schema lists extra binaryTargets (e.g. rhel for Linux prod) and the
 * download fails on Windows (DNS/CDN), Prisma leaves a stub client with
 * `PrismaClient = any`, which makes `next build` explode under strict TS.
 * Fall back to native-only generation so types are real; Linux engines can
 * still be fetched later or exist on the deploy host.
 */
function generateNativeOnlyFallback(): void {
  if (!existsSync(schemaPath)) {
    throw new Error(`Prisma schema not found: ${schemaPath}`);
  }
  const original = readFileSync(schemaPath, "utf8");
  const patched = original.replace(
    /binaryTargets\s*=\s*\[[^\]]*\]/,
    'binaryTargets = ["native"]',
  );
  if (patched === original) {
    throw new Error(
      "Prisma generate failed and schema has no binaryTargets array to narrow for a native-only fallback.",
    );
  }
  const backupDir = mkdtempSync(join(tmpdir(), "prisma-schema-"));
  const backupPath = join(backupDir, "schema.prisma.bak");
  copyFileSync(schemaPath, backupPath);
  try {
    writeFileSync(schemaPath, patched, "utf8");
    console.warn(
      '[prisma-generate-windows] Full generate failed; retrying with binaryTargets=["native"] so the TypeScript client is not left as a stub.',
    );
    runGenerate();
  } finally {
    copyFileSync(backupPath, schemaPath);
    rmSync(backupDir, { recursive: true, force: true });
  }
}

try {
  generateWithRetry();
  process.exit(0);
} catch (primaryError) {
  try {
    generateNativeOnlyFallback();
    console.warn(
      "[prisma-generate-windows] Native-only client generated. " +
        "Linux binaryTargets were skipped; ensure the deploy host has the rhel query engine before runtime.",
    );
    process.exit(0);
  } catch (fallbackError) {
    console.error(
      `Prisma generate failed after ${Math.max(1, attempts)} attempts and native-only fallback. ` +
        `The generated client directory is ${prismaClientDir}. ` +
        "On Windows, stop the local Next/test process that may hold query_engine-windows.dll.node, then retry.",
    );
    console.error(fallbackError);
    throw primaryError;
  }
}
