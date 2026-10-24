/**
 * WB2A browser-evidence seed: throwaway SQLite + one real user with a known
 * password. Run with tsx from the worktree root BEFORE the dev server starts:
 *
 *   set DATABASE_URL=file:<worktree>/docs/biomni-rebuild/evidence/v35-20261023/WB2A/browser.db
 *   node node_modules/tsx/dist/cli.mjs docs/biomni-rebuild/evidence/v35-20261023/WB2A/seed.mjs
 *
 * Writes seed-output.json (user phone + password, db path) for the evidence
 * script. The database file is deleted by the evidence run afterwards.
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const PHONE = "13900009501";
const PASSWORD = "wb2a-初始-密码-123";

const dbUrl = process.env.DATABASE_URL;
if (!dbUrl || !dbUrl.startsWith("file:")) {
  console.error("seed: DATABASE_URL must be a file: URL for the throwaway browser DB");
  process.exit(1);
}

execSync("npx prisma db push --skip-generate --accept-data-loss", {
  env: { ...process.env, DATABASE_URL: dbUrl },
  stdio: "inherit",
});

const prisma = new PrismaClient();
await prisma.user.create({
  data: {
    id: "u-wb2a-browser",
    nickname: "wb2a-browser",
    orgName: "wb2a",
    phone: PHONE,
    passwordHash: require("../../../../../src/lib/auth").hashPassword(PASSWORD),
    wallet: { create: { availableFen: 50000, frozenFen: 0 } },
  },
});
await prisma.$disconnect();

writeFileSync(new URL("./seed-output.json", import.meta.url), JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2));
console.log("seed: user ready", PHONE);
