import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const root = mkdtempSync(join(tmpdir(), "upload-preserve-bytes-"));
const dbFile = join(root, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previous = {
  databaseUrl: process.env.DATABASE_URL,
  controlProxy: process.env.BIOGENIUS_CONTROL_PROXY,
  sessionSecret: process.env.SESSION_SECRET,
  cwd: process.cwd(),
};
process.env.DATABASE_URL = dbUrl;
process.env.BIOGENIUS_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "synthetic-upload-preserve-bytes-test-session";

let prisma: typeof import("../src/lib/db").prisma;
let disconnect: (() => Promise<void>) | undefined;
let postFiles: typeof import("../src/app/api/files/route").POST;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let readBlob: typeof import("../src/lib/files").readBlob;
let userId = `upload-preserve-${process.pid}`;
let token = "";
const rawBytes = Buffer.from("\uFEFFgene_id\tSRR1\tSRR2\r\nENSG000001\t1\t2\r\n\r\n", "utf8");
const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

before(async () => {
  const { DatabaseSync } = await import("node:sqlite");
  new DatabaseSync(dbFile).close();
  execFileSync(process.execPath, [resolve("node_modules/prisma/build/index.js"), "db", "push", "--skip-generate"], {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "pipe",
  });
  ({ prisma } = await import("../src/lib/db"));
  ({ POST: postFiles } = await import("../src/app/api/files/route"));
  ({ createUserSession } = await import("../src/lib/auth"));
  ({ readBlob } = await import("../src/lib/files"));
  disconnect = () => prisma.$disconnect();
  await prisma.user.create({
    data: {
      id: userId,
      nickname: "upload preservation test",
      orgName: "test",
      phone: `139${String(process.pid).padStart(8, "0").slice(-8)}31`,
      wallet: { create: { availableFen: 100_000, frozenFen: 0 } },
    },
  });
  token = await createUserSession(userId);
  process.chdir(root);
});

after(async () => {
  await disconnect?.().catch(() => undefined);
  process.chdir(previous.cwd);
  await rm(root, { recursive: true, force: true });
  restoreEnv("DATABASE_URL", previous.databaseUrl);
  restoreEnv("BIOGENIUS_CONTROL_PROXY", previous.controlProxy);
  restoreEnv("SESSION_SECRET", previous.sessionSecret);
});

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

async function upload(preserveBytes?: string | string[]) {
  const form = new FormData();
  form.append("file", new File([rawBytes], "canonical-counts.tsv", { type: "text/tab-separated-values" }));
  for (const flag of preserveBytes === undefined ? [] : Array.isArray(preserveBytes) ? preserveBytes : [preserveBytes]) {
    form.append("preserveBytes", flag);
  }
  return postFiles(new Request("http://localhost/api/files", {
    method: "POST",
    headers: { "x-auth-token": token },
    body: form,
  }));
}

test("direct upload preserves original TSV bytes only with explicit opt-in", async () => {
  const defaultResponse = await upload();
  assert.equal(defaultResponse.status, 200);
  const defaultBody = await defaultResponse.json() as {
    file: { id: string; relPath: string; sha256: string; size: number };
    profile: { cleaned: boolean };
  };
  assert.equal(defaultBody.profile.cleaned, true);
  assert.notEqual(defaultBody.file.sha256, sha256(rawBytes));
  const defaultStored = await readBlob([defaultBody.file.relPath]);
  assert.equal(defaultBody.file.sha256, sha256(defaultStored));
  assert.notEqual(sha256(defaultStored), sha256(rawBytes));
  assert.equal(defaultBody.file.size, defaultStored.length);

  const explicitDefaultResponse = await upload("0");
  assert.equal(explicitDefaultResponse.status, 200);
  const explicitDefaultBody = await explicitDefaultResponse.json() as {
    file: { sha256: string };
    profile: { cleaned: boolean };
  };
  assert.equal(explicitDefaultBody.profile.cleaned, true);
  assert.equal(explicitDefaultBody.file.sha256, defaultBody.file.sha256);

  const preservedResponse = await upload("1");
  assert.equal(preservedResponse.status, 200);
  const preservedBody = await preservedResponse.json() as {
    file: { id: string; relPath: string; sha256: string; size: number };
    profile: { cleaned: boolean; detectedKind: string };
  };
  assert.equal(preservedBody.profile.cleaned, false);
  assert.equal(preservedBody.profile.detectedKind, "counts");
  assert.equal(preservedBody.file.sha256, sha256(rawBytes));
  assert.equal(preservedBody.file.size, rawBytes.length);
  const preservedStored = await readBlob([preservedBody.file.relPath]);
  assert.equal(sha256(preservedStored), sha256(rawBytes));
  assert.equal(preservedStored.length, rawBytes.length);
});

test("invalid or repeated preserveBytes flags return 400 without creating files", async () => {
  const beforeCount = await prisma.projectFile.count();
  for (const flags of ["true", "yes", "", ["1", "0"]]) {
    const response = await upload(flags);
    assert.equal(response.status, 400);
  }
  assert.equal(await prisma.projectFile.count(), beforeCount);
});
