import { prepareFreshDatabaseFixture } from "../fresh-database-fixture.mjs";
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

const { database: dbFile, account: accountOut, databaseUrl: DATABASE_URL } =
  prepareFreshDatabaseFixture(process.argv[2], process.argv[3]);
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
writeFileSync(accountOut, JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2), { flag: "wx", mode: 0o600 });
console.log("seed: user ready", PHONE, "db:", dbFile);
