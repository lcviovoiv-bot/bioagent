import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const prismaCli = join(root, "node_modules", "prisma", "build", "index.js");
const attempts = Number(process.env.PRISMA_GENERATE_ATTEMPTS || "4");
const prismaClientDir = join(root, "node_modules", ".prisma", "client");

if (!existsSync(prismaCli)) {
  throw new Error(`Prisma CLI not found: ${prismaCli}`);
}

let lastError: unknown;
for (let attempt = 1; attempt <= Math.max(1, attempts); attempt += 1) {
  try {
    execFileSync(process.execPath, [prismaCli, "generate"], {
      cwd: root,
      stdio: "inherit",
      env: process.env,
    });
    process.exit(0);
  } catch (error) {
    lastError = error;
    if (attempt < attempts) {
      const delayMs = 250 * 2 ** (attempt - 1);
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, delayMs);
    }
  }
}

console.error(
  `Prisma generate failed after ${Math.max(1, attempts)} attempts. ` +
    `The generated client directory is ${prismaClientDir}. ` +
    "On Windows, stop the local Next/test process that may hold query_engine-windows.dll.node, then retry.",
);
throw lastError;
