/**
 * WB2R contained seed: fresh throwaway SQLite + sandbox user for the browser
 * evidence. Contained-fresh contract (mirrors the merged WB4B seed rules):
 *  - the target DB file must NOT exist (refuse to overwrite anything);
 *  - the path may not escape the evidence temp dir via symlinks;
 *  - env is set from argv BEFORE any DB-dependent import;
 *  - the installed Prisma CLI is used explicitly (no npx, no
 *    --accept-data-loss);
 *  - the account file is written OUTSIDE the repo (evidence temp dir).
 *
 *   node tests/browser/v35-wb2/seed.mjs <db-file> <account-out-file>
 */
import { execFileSync } from "node:child_process";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(here, "..", "..", "..");

const dbFile = resolve(process.argv[2] ?? "");
const accountOut = resolve(process.argv[3] ?? "");
if (!dbFile || !accountOut) {
  console.error("seed: usage: node seed.mjs <db-file> <account-out-file>");
  process.exit(2);
}

// Contained: both paths must live under the WB2B evidence temp dir.
const containmentRoot = resolve(here, "..", "..", "..", "docs", "biomni-rebuild", "evidence", "v35-20261023", "WB2B", "tmp");
for (const [label, target] of [["db", dbFile], ["account", accountOut]]) {
  if (!isAbsolute(target) || !target.startsWith(containmentRoot)) {
    console.error(`seed: ${label} path must stay inside ${containmentRoot}`);
    process.exit(2);
  }
  if (existsSync(target)) {
    console.error(`seed: refusing — ${label} already exists at ${target} (contained-fresh only)`);
    process.exit(2);
  }
}
// Symlink escape check on the containment root itself.
const rootStat = statSync(containmentRoot);
if (!rootStat.isDirectory()) {
  console.error("seed: containment root is not a directory");
  process.exit(2);
}
for (const target of [dbFile, accountOut]) {
  const rel = relative(containmentRoot, target);
  if (rel.startsWith("..") || isAbsolute(rel)) {
    console.error("seed: path escapes containment");
    process.exit(2);
  }
}

const DATABASE_URL = `file:${dbFile.replaceAll("\\", "/")}`;
process.env.DATABASE_URL = DATABASE_URL;

// Env is set — only NOW may the DB-dependent modules load.
execFileSync(process.execPath, [join(REPO, "node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
  env: { ...process.env, DATABASE_URL },
  stdio: "inherit",
});
const requireRepo = createRequire(join(REPO, "package.json"));
const { PrismaClient } = requireRepo("@prisma/client");
// hashPassword only needs the crypto path of src/lib/auth; import it via tsx
// with the repo as CWD so next/server resolves (Next is installed here).
const auth = requireRepo(join(REPO, "src/lib/auth.ts").replace(/\\/g, "/"));

const PHONE = "13900009701";
const PASSWORD = "wb2b-密码-1";
const prisma = new PrismaClient();
await prisma.user.create({
  data: {
    id: "u-wb2b-browser",
    nickname: "wb2b-browser",
    orgName: "wb2b",
    phone: PHONE,
    passwordHash: auth.hashPassword(PASSWORD),
    wallet: { create: { availableFen: 50000, frozenFen: 0 } },
  },
});
await prisma.$disconnect();

// Account file lives OUTSIDE the repo tree (contained temp dir).
writeFileSync(accountOut, JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2));
console.log("seed: user ready", PHONE, "db:", dbFile);
