import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { SAMPLE_A, SAMPLE_B, SAMPLE_C } from "./fixtures/upload-fidelity";

const root = mkdtempSync(join(tmpdir(), "upload-fidelity-"));
const dbFile = join(root, "test.db");
const dbUrl = `file:${dbFile.replaceAll("\\", "/")}`;
const previous = {
  databaseUrl: process.env.DATABASE_URL,
  controlProxy: process.env.BIOMNI_CONTROL_PROXY,
  sessionSecret: process.env.SESSION_SECRET,
  cwd: process.cwd(),
};
process.env.DATABASE_URL = dbUrl;
process.env.BIOMNI_CONTROL_PROXY = "0";
process.env.SESSION_SECRET = "synthetic-upload-fidelity-test-session";

let prisma: typeof import("../src/lib/db").prisma;
let disconnect: (() => Promise<void>) | undefined;
let postFiles: typeof import("../src/app/api/files/route").POST;
let getFile: typeof import("../src/app/api/files/[...path]/route").GET;
let createUserSession: typeof import("../src/lib/auth").createUserSession;
let readBlob: typeof import("../src/lib/files").readBlob;
const userId = `upload-fidelity-${process.pid}`;
let token = "";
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
  ({ GET: getFile } = await import("../src/app/api/files/[...path]/route"));
  ({ createUserSession } = await import("../src/lib/auth"));
  ({ readBlob } = await import("../src/lib/files"));
  disconnect = () => prisma.$disconnect();
  await prisma.user.create({
    data: {
      id: userId,
      nickname: "upload fidelity test",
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
  restoreEnv("BIOMNI_CONTROL_PROXY", previous.controlProxy);
  restoreEnv("SESSION_SECRET", previous.sessionSecret);
});

function restoreEnv(key: string, value: string | undefined) {
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

async function upload(bytes: Buffer, name: string, type = "text/csv", preserveBytes?: string | string[]) {
  const form = new FormData();
  form.append("file", new File([new Uint8Array(bytes)], name, { type }));
  for (const flag of preserveBytes === undefined ? [] : Array.isArray(preserveBytes) ? preserveBytes : [preserveBytes]) {
    form.append("preserveBytes", flag);
  }
  return postFiles(new Request("http://localhost/api/files", {
    method: "POST",
    headers: { "x-auth-token": token },
    body: form,
  }));
}

type UploadBody = {
  file: { id: string; name: string; relPath: string; sha256: string; size: number };
  profile: { cleaned: boolean; rows: number; cols: number; headers: string[] } | null;
  duplicate: boolean;
};

test("a direct upload stores the bytes the user sent (no opt-in needed)", async () => {
  const response = await upload(SAMPLE_A.bytes, SAMPLE_A.name);
  assert.equal(response.status, 200);
  const body = (await response.json()) as UploadBody;

  // P0-1: the archive anchor must survive the upload. Before this fix the row
  // carried the hash of a cleaned copy, so the download could never match.
  assert.equal(body.file.sha256, SAMPLE_A.sha256);
  assert.equal(body.file.size, SAMPLE_A.bytes.length);
  assert.equal(body.profile?.cleaned, false);
  assert.equal(body.profile?.rows, 6);
  assert.equal(body.profile?.cols, 3);
  assert.deepEqual(body.profile?.headers, ["sample", "group", "value"]);

  const stored = await readBlob(body.file.relPath.split("/"));
  assert.equal(sha256(stored), SAMPLE_A.sha256);
  assert.equal(stored.length, SAMPLE_A.bytes.length);
});

test("no header rewrite: id stays id and CRLF stays CRLF", async () => {
  const response = await upload(SAMPLE_B.bytes, SAMPLE_B.name);
  assert.equal(response.status, 200);
  const body = (await response.json()) as UploadBody;
  assert.equal(body.file.sha256, SAMPLE_B.sha256);
  assert.deepEqual(body.profile?.headers, ["id", "label", "value"]);
  assert.equal(body.profile?.rows, 2);
  const stored = await readBlob(body.file.relPath.split("/"));
  assert.ok(stored.includes(Buffer.from("\r\n")), "CRLF must not be normalised to LF");
  assert.equal(stored.toString("utf8").split("\r\n")[0], "id,label,value");
});

test("semicolon + BOM + quoted newline survives and is readable", async () => {
  const response = await upload(SAMPLE_C.bytes, SAMPLE_C.name);
  assert.equal(response.status, 200);
  const body = (await response.json()) as UploadBody;
  assert.equal(body.file.sha256, SAMPLE_C.sha256);
  const stored = await readBlob(body.file.relPath.split("/"));
  assert.deepEqual(stored, SAMPLE_C.bytes, "byte-for-byte identical to the upload");
  assert.ok(stored.subarray(0, 3).equals(Buffer.from([0xef, 0xbb, 0xbf])), "BOM preserved");
});

test("preserveBytes is a validated no-op: 0 and 1 both keep the original bytes", async () => {
  for (const flag of ["0", "1"]) {
    const response = await upload(SAMPLE_A.bytes, `flag-${flag}-${SAMPLE_A.name}`, "text/csv", flag);
    assert.equal(response.status, 200);
    const body = (await response.json()) as UploadBody;
    assert.equal(body.file.sha256, SAMPLE_A.sha256, `flag=${flag}`);
    assert.equal(body.profile?.cleaned, false);
  }
});

test("download returns the same bytes under the original name", async () => {
  const uploaded = (await (await upload(SAMPLE_B.bytes, SAMPLE_B.name)).json()) as UploadBody;
  const response = await getFile(
    new Request(`http://localhost/api/files/${uploaded.file.relPath}`, { headers: { "x-auth-token": token } }),
    { params: Promise.resolve({ path: uploaded.file.relPath.split("/") }) },
  );
  assert.equal(response.status, 200);
  const served = Buffer.from(await response.arrayBuffer());
  assert.equal(sha256(served), SAMPLE_B.sha256);
  assert.deepEqual(served, SAMPLE_B.bytes);
  const disposition = response.headers.get("content-disposition") ?? "";
  // The stored basename is a hash; the header must carry the uploaded name.
  assert.match(disposition, /filename="audit_quoted_1120\.csv"/);
  assert.match(disposition, /filename\*=UTF-8''audit_quoted_1120\.csv/);
  assert.doesNotMatch(disposition, /[0-9a-f]{12}\.csv/);
});

test("invalid or repeated preserveBytes flags return 400 without creating files", async () => {
  const beforeCount = await prisma.projectFile.count();
  for (const flags of ["true", "yes", "", ["1", "0"]]) {
    const response = await upload(SAMPLE_A.bytes, `invalid-${Math.random()}.csv`, "text/csv", flags);
    assert.equal(response.status, 400);
  }
  assert.equal(await prisma.projectFile.count(), beforeCount);
});

test("same name replaces the row, a renamed copy stays findable", async () => {
  const original = (await (await upload(SAMPLE_A.bytes, "qa_duplicate_b81217.txt", "text/plain")).json()) as UploadBody;
  const second = Buffer.from("second version\r\n");
  const replaced = (await (await upload(second, "qa_duplicate_b81217.txt", "text/plain")).json()) as UploadBody;
  assert.equal(replaced.file.id, original.file.id, "one row per visible name");
  assert.equal(replaced.file.sha256, sha256(second));
  const projectId = original.file.relPath.split("/")[1];
  const rows = await prisma.projectFile.findMany({ where: { projectId, name: "qa_duplicate_b81217.txt" } });
  assert.equal(rows.length, 1);

  const renamed = (await (await upload(SAMPLE_A.bytes, "qa_same_bytes_new_name.csv")).json()) as UploadBody;
  assert.notEqual(renamed.file.id, original.file.id, "a different name is a different row");
  assert.equal(renamed.file.sha256, SAMPLE_A.sha256);
});
