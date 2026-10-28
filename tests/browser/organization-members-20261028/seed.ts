import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { randomBytes, createHash } from "node:crypto";
import { DatabaseSync } from "node:sqlite";

// Only this script's newly-created private fixture is ever written.
async function main() {
const root = mkdtempSync(join(tmpdir(), "org-member-browser-"));
const path = join(root, "fixture.db");
process.env.DATABASE_URL = `file:${path.replaceAll("\\", "/")}`;
const raw = new DatabaseSync(path); raw.close();
execFileSync(process.execPath, ["node_modules/prisma/build/index.js", "db", "push", "--skip-generate"], { env: process.env, stdio: "pipe" });
const schema = new DatabaseSync(path); schema.exec(readFileSync("prisma/sql/20261022_organization_audit.sql", "utf8")); schema.close();
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
const tokens: Record<string, string> = {};
try {
  for (const [index, id] of ["primary-a", "admin-a", "member-a", "primary-b", "member-c"].entries()) {
    await db.user.create({ data: { id, nickname: id, phone: `1390000000${index}`, orgName: "Browser fixture" } });
    tokens[id] = randomBytes(24).toString("hex");
    await db.session.create({ data: { userId: id, tokenHash: createHash("sha256").update(tokens[id]).digest("hex"), expiresAt: new Date(Date.now() + 3600000) } });
  }
  for (const id of ["a", "b"]) await db.organization.create({ data: { id: "org-" + id, name: "Browser Org " + id.toUpperCase(), slug: "org-" + id, ownerUserId: "primary-" + id } });
  await db.organization.create({ data: { id: "org-c", name: "Browser Org C", slug: "org-c", ownerUserId: "primary-a" } });
  for (const [organizationId, userId, role] of [["org-a", "primary-a", "owner"], ["org-a", "admin-a", "owner"], ["org-a", "member-a", "member"], ["org-b", "primary-b", "owner"], ["org-c", "primary-a", "owner"], ["org-c", "admin-a", "owner"], ["org-c", "member-c", "member"]]) await db.organizationMember.create({ data: { organizationId, userId, role } });
  writeFileSync(join(root, "accounts.json"), JSON.stringify({ databaseUrl: process.env.DATABASE_URL, tokens }), { mode: 0o600 });
  console.log(join(root, "accounts.json"));
} finally { await db.$disconnect(); }
}
void main().catch((error) => { console.error(error); process.exitCode = 1; });
