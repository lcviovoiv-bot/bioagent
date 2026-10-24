/**
 * WB2B browser seed: sandbox login user (control off → local Prisma auth).
 */
import { execSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { PrismaClient } = require("@prisma/client");

const PHONE = "13900009701";
const PASSWORD = "wb2b-密码-1";

if (!process.env.DATABASE_URL?.startsWith("file:")) {
  console.error("seed: DATABASE_URL (file:) required");
  process.exit(1);
}
execSync("npx prisma db push --skip-generate --accept-data-loss", {
  env: { ...process.env, DATABASE_URL: process.env.DATABASE_URL },
  stdio: "inherit",
});
const prisma = new PrismaClient();
await prisma.user.create({
  data: {
    id: "u-wb2b-browser",
    nickname: "wb2b-browser",
    orgName: "wb2b",
    phone: PHONE,
    passwordHash: require("../../../src/lib/auth").hashPassword(PASSWORD),
    wallet: { create: { availableFen: 50000, frozenFen: 0 } },
  },
});
await prisma.$disconnect();
writeFileSync(new URL("./seed-output.json", import.meta.url), JSON.stringify({ phone: PHONE, password: PASSWORD }, null, 2));
console.log("seed: user ready", PHONE);
