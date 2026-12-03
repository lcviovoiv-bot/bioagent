/**
 * Public API v1 admission-control tests (WP7-b).
 *
 * Covers the three limits the capture documents but the first implementation did
 * not verify:
 *  - rate limits per endpoint class: write 60 / cancel 120 / upload 300 /
 *    download 300 / read 600 per minute, per key, independent buckets;
 *  - global concurrency cap of 10 running tasks -> `too_many_running_tasks`;
 *  - insufficient prepaid credits -> `400 payment_required`.
 *
 * Plus the upload-intent boundary used by the four file operations: request
 * validation, 1-based part numbers, presigned-style capability tokens, ETag
 * verification helpers and stable error-code mapping.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  PUBLIC_RATE_CLASSES,
  PUBLIC_RATE_LIMITS,
  PUBLIC_RATE_WINDOW_MS,
  createPublicApiLimiter,
  publicApiLimiter,
  retryAfterSeconds,
} from "../src/lib/api-keys/limit";
import {
  PUBLIC_MAX_RUNNING_TASKS,
  RUNNING_TASK_STATUSES,
  TOO_MANY_RUNNING_TASKS_CODE,
  runningTaskCapacity,
  runningTaskCapacityExceeded,
} from "../src/lib/api-keys/concurrency";
import { apiRateLimited } from "../src/lib/api-keys/auth";
import { PAYMENT_REQUIRED_CODE, publicApiCreditsState } from "../src/lib/api-keys/credits";
import {
  createPublicUploadIntent,
  parseCreateFileInput,
  parseFinalizeInput,
  parsePartNumberParam,
  parsePartUrlsInput,
  partIndexFromContract,
  partUploadUrl,
  publicPartSize,
  publicUploadFailure,
  publicUploadOrigin,
  signUploadPartToken,
  uploadIntentView,
  validMimeType,
  validPublicFilename,
  verifyCompletedParts,
  verifyUploadPartToken,
} from "../src/lib/api-keys/uploads";
import { projectFileView } from "../src/lib/api-keys/files";
import { UploadError } from "../src/lib/uploads/session";

test("the documented rate classes and quotas are wired", () => {
  assert.deepEqual([...PUBLIC_RATE_CLASSES].sort(), ["cancel", "download", "read", "upload", "write"]);
  assert.deepEqual(PUBLIC_RATE_LIMITS, { read: 600, write: 60, cancel: 120, upload: 300, download: 300 });
  assert.equal(PUBLIC_RATE_WINDOW_MS, 60_000);
});

test("each class allows exactly its published per-minute quota and resets", () => {
  let clock = 1_000_000;
  const limiter = createPublicApiLimiter({ now: () => clock });
  for (const [rateClass, quota] of Object.entries(PUBLIC_RATE_LIMITS) as Array<[keyof typeof PUBLIC_RATE_LIMITS, number]>) {
    for (let i = 0; i < quota; i++) {
      assert.equal(limiter("key-a", rateClass).allowed, true, `${rateClass} request ${i + 1} must be allowed`);
    }
    const denied = limiter("key-a", rateClass);
    assert.equal(denied.allowed, false, `${rateClass} request ${quota + 1} must be refused`);
    assert.equal(denied.remaining, 0);
    clock += 1;
    // Independent buckets: another key still has the full quota.
    assert.equal(limiter("key-b", rateClass).allowed, true);
  }
  clock += PUBLIC_RATE_WINDOW_MS;
  assert.equal(limiter("key-a", "write").allowed, true, "the fixed window must reset after a minute");
});

test("rate-limit classes are independent for one key", () => {
  let clock = 500_000;
  const limiter = createPublicApiLimiter({ now: () => clock });
  // Exhaust the smallest class (write = 60), then read/upload still work.
  for (let i = 0; i < PUBLIC_RATE_LIMITS.write; i++) limiter("key-c", "write");
  assert.equal(limiter("key-c", "write").allowed, false);
  assert.equal(limiter("key-c", "read").allowed, true);
  assert.equal(limiter("key-c", "upload").allowed, true);
  assert.equal(limiter("key-c", "download").allowed, true);
  assert.equal(limiter("key-c", "cancel").allowed, true);
});

test("429 retry-after is derived from the window and never below one second", () => {
  let clock = 10_000;
  const limiter = createPublicApiLimiter({ now: () => clock });
  for (let i = 0; i < PUBLIC_RATE_LIMITS.write; i++) limiter("key-r", "write");
  const denied = limiter("key-r", "write");
  assert.equal(denied.allowed, false);
  assert.equal(retryAfterSeconds(denied, clock), 60);
  assert.equal(retryAfterSeconds(denied, denied.resetAt - 10), 1);
  clock += 30_000;
  assert.equal(retryAfterSeconds(denied, clock), 30);
  // The shared limiter is callable with the default read class.
  assert.equal(publicApiLimiter("smoke", "read").allowed, true);
});

/**
 * 公开 API 曾因 apiRateLimited 把「allowed」也做成 429 而全站恒 429：24 个调用点
 * 都靠 `if (limited) return limited` 兜底，只要有人删掉 `if (decision.allowed)`
 * 这一行，线上立刻复发而测试不会红。这里把两个分支都钉住。
 */
test("an allowed decision never becomes a 429 response", () => {
  const allowed = { allowed: true, remaining: 12, resetAt: 70_000 };
  assert.equal(apiRateLimited(allowed), null);
  // 额度边界：remaining=0 但 allowed 为真时也必须放行。
  assert.equal(apiRateLimited({ allowed: true, remaining: 0, resetAt: 70_000 }), null);
});

test("an over-limit decision becomes a 429 with retry-after", async () => {
  const denied = { allowed: false, remaining: 0, resetAt: 70_000 };
  const limited = apiRateLimited(denied, 10_000);
  assert.ok(limited, "denied decisions must produce a response");
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  const body = (await limited.json()) as { type?: string; error?: { type?: string; code?: string } };
  assert.equal(body.type, "error");
  assert.equal(body.error?.type, "rate_limit_error");
  assert.equal(body.error?.code, "rate_limited");
});

test("a request inside the quota passes the admission gate, the next one is limited", () => {
  let clock = 1_000;
  const limiter = createPublicApiLimiter({ now: () => clock });
  // 和路由里一样的准入写法：只有 limited 非空才拦。
  const admit = (decision: { allowed: boolean; remaining: number; resetAt: number }) => {
    const limited = apiRateLimited(decision, clock);
    return limited ?? "passed";
  };
  for (let i = 0; i < PUBLIC_RATE_LIMITS.write; i++) {
    assert.equal(admit(limiter("key-admit", "write")), "passed", `request ${i + 1} is inside the quota`);
  }
  const blocked = admit(limiter("key-admit", "write"));
  assert.notEqual(blocked, "passed", "the request after the quota must be limited");
  assert.equal((blocked as Response).status, 429);
});

test("the global concurrency cap is 10 running tasks and fails closed", async () => {
  assert.equal(PUBLIC_MAX_RUNNING_TASKS, 10);
  assert.deepEqual([...RUNNING_TASK_STATUSES], ["queued", "running"]);
  assert.equal(TOO_MANY_RUNNING_TASKS_CODE, "too_many_running_tasks");
  assert.equal(runningTaskCapacityExceeded(0), false);
  assert.equal(runningTaskCapacityExceeded(9), false);
  assert.equal(runningTaskCapacityExceeded(10), true);
  assert.equal(runningTaskCapacityExceeded(11), true);
  assert.equal(runningTaskCapacityExceeded(-1), true, "unreadable state must fail closed");

  const at = (active: number) => async () => active;
  assert.deepEqual(await runningTaskCapacity(at(9)), { allowed: true, active: 9 });
  assert.deepEqual(await runningTaskCapacity(at(10)), { allowed: false, code: "too_many_running_tasks", active: 10 });
  const failing = async () => { throw new Error("db down"); };
  assert.deepEqual(await runningTaskCapacity(failing), { allowed: false, code: "too_many_running_tasks", active: 10 });
});

test("a wallet below the prepaid floor refuses with payment_required", async () => {
  const wallet = (availableFen: number | null) => ({
    userWallet: { findUnique: async () => (availableFen === null ? null : { availableFen }) },
  });
  // Default floor is 100 fen (¥1), the Biomni gate's floor.
  assert.deepEqual(await publicApiCreditsState("u0", wallet(null)), {
    ok: false, code: PAYMENT_REQUIRED_CODE, availableFen: 0, floorFen: 100,
  });
  assert.equal(PAYMENT_REQUIRED_CODE, "payment_required");
  assert.deepEqual(await publicApiCreditsState("u1", wallet(99)), {
    ok: false, code: "payment_required", availableFen: 99, floorFen: 100,
  });
  assert.deepEqual(await publicApiCreditsState("u2", wallet(100)), { ok: true, availableFen: 100, floorFen: 100 });
  assert.deepEqual(await publicApiCreditsState("u3", wallet(5_000)), { ok: true, availableFen: 5_000, floorFen: 100 });

  const env = { BIOMNI_A1_MIN_WALLET_BALANCE_FEN: "5000" } as NodeJS.ProcessEnv;
  assert.equal((await publicApiCreditsState("u3", wallet(5_000), env)).ok, true);
  assert.deepEqual(await publicApiCreditsState("u3", wallet(4_999), env), {
    ok: false, code: "payment_required", availableFen: 4_999, floorFen: 5_000,
  });

  const malformed = { userWallet: { findUnique: async () => ({ availableFen: Number.NaN }) } };
  assert.equal((await publicApiCreditsState("u4", malformed)).ok, false);
  const broken = { userWallet: { findUnique: async () => { throw new Error("db down"); } } };
  assert.equal((await publicApiCreditsState("u5", broken)).ok, false, "an unreadable wallet must fail closed");
});

test("CreateFileRequest validation follows additionalProperties:false and the size rules", () => {
  assert.deepEqual(parseCreateFileInput({ project_id: "prj_1", filename: "sample.vcf", size_bytes: 4321 }), {
    ok: true,
    value: { projectId: "prj_1", filename: "sample.vcf", sizeBytes: 4321, mimeType: null },
  });
  assert.deepEqual(
    parseCreateFileInput({ project_id: "prj_1", filename: " report.json ", size_bytes: 13, mime_type: "application/json" }),
    { ok: true, value: { projectId: "prj_1", filename: "report.json", sizeBytes: 13, mimeType: "application/json" } },
  );
  for (const [body, error] of [
    [null, "invalid_request_body"],
    [[], "invalid_request_body"],
    [{ project_id: "bad id!", filename: "a.txt", size_bytes: 1 }, "invalid_project_id"],
    [{ project_id: "prj_1", filename: "../etc/passwd", size_bytes: 1 }, "invalid_filename"],
    [{ project_id: "prj_1", filename: "", size_bytes: 1 }, "invalid_filename"],
    [{ project_id: "prj_1", filename: "a".repeat(256), size_bytes: 1 }, "invalid_filename"],
    [{ project_id: "prj_1", filename: "a.txt", size_bytes: 0 }, "invalid_size_bytes"],
    [{ project_id: "prj_1", filename: "a.txt", size_bytes: -1 }, "invalid_size_bytes"],
    [{ project_id: "prj_1", filename: "a.txt", size_bytes: 1.5 }, "invalid_size_bytes"],
    [{ project_id: "prj_1", filename: "a.txt", size_bytes: "1" }, "invalid_size_bytes"],
    [{ project_id: "prj_1", filename: "a.txt", size_bytes: 1, mime_type: 7 }, "invalid_mime_type"],
    [{ project_id: "prj_1", filename: "a.txt", size_bytes: 1, extra: true }, "unknown_field"],
  ] as Array<[unknown, string]>) {
    assert.deepEqual(parseCreateFileInput(body), { ok: false, error }, JSON.stringify(body));
  }
  assert.equal(validPublicFilename("ok name.tsv"), true);
  assert.equal(validPublicFilename("a/b.tsv"), false);
  assert.equal(validPublicFilename("a\\b.tsv"), false);
  assert.equal(validPublicFilename("."), false);
  assert.equal(validMimeType(null), true);
  assert.equal(validMimeType("text/plain"), true);
  assert.equal(validMimeType("\u0000"), false);
});

test("PartUrlsRequest validates 1-based part numbers and de-duplicates", () => {
  assert.deepEqual(parsePartUrlsInput({ upload_id: "upl_1", part_numbers: [3, 1, 2, 1] }), {
    ok: true,
    value: { uploadId: "upl_1", partNumbers: [1, 2, 3] },
  });
  for (const [body, error] of [
    [null, "invalid_request_body"],
    [{ upload_id: "bad id", part_numbers: [1] }, "invalid_upload_id"],
    [{ upload_id: "upl_1", part_numbers: [] }, "invalid_part_numbers"],
    [{ upload_id: "upl_1", part_numbers: [0] }, "invalid_part_numbers"],
    [{ upload_id: "upl_1", part_numbers: [1.5] }, "invalid_part_numbers"],
    [{ upload_id: "upl_1", part_numbers: ["1"] }, "invalid_part_numbers"],
    [{ upload_id: "upl_1", part_numbers: Array.from({ length: 1001 }, (_, i) => i + 1) }, "invalid_part_numbers"],
    [{ upload_id: "upl_1", part_numbers: [1], upload_type: "single" }, "unknown_field"],
  ] as Array<[unknown, string]>) {
    assert.deepEqual(parsePartUrlsInput(body), { ok: false, error }, JSON.stringify(body));
  }
  assert.equal(partIndexFromContract(1), 0);
  assert.equal(partIndexFromContract(3), 2);
  assert.equal(partIndexFromContract(0), null);
  assert.equal(parsePartNumberParam("1"), 1);
  assert.equal(parsePartNumberParam("0"), null);
  assert.equal(parsePartNumberParam("x"), null);
  assert.equal(parsePartNumberParam("-1"), null);
});

test("FinalizeUploadRequest accepts the omitted body and validates completed parts", () => {
  assert.deepEqual(parseFinalizeInput(undefined), { ok: true, value: { uploadId: null, parts: null } });
  assert.deepEqual(parseFinalizeInput(null), { ok: true, value: { uploadId: null, parts: null } });
  assert.deepEqual(parseFinalizeInput({}), { ok: true, value: { uploadId: null, parts: null } });
  assert.deepEqual(parseFinalizeInput({ upload_id: "upl_1" }), { ok: true, value: { uploadId: "upl_1", parts: null } });
  assert.deepEqual(parseFinalizeInput({ parts: [{ part_number: 1, etag: '"abc"' }] }), {
    ok: true,
    value: { uploadId: null, parts: [{ partNumber: 1, etag: '"abc"' }] },
  });
  for (const [body, error] of [
    [{ upload_id: 7 }, "invalid_upload_id"],
    [{ parts: [] }, "invalid_parts"],
    [{ parts: [{ part_number: 0, etag: "x" }] }, "invalid_parts"],
    [{ parts: [{ part_number: 1, etag: "" }] }, "invalid_parts"],
    [{ parts: [{ part_number: 1, etag: "x", extra: 1 }] }, "unknown_field"],
    [{ unexpected: true }, "unknown_field"],
  ] as Array<[unknown, string]>) {
    assert.deepEqual(parseFinalizeInput(body), { ok: false, error }, JSON.stringify(body));
  }
});

test("upload intents expose the contract UploadIntent with local chunked parts", () => {
  const sizeBytes = 12 * 1024 * 1024;
  const view = uploadIntentView({
    id: "upl_abc",
    projectId: "prj_1",
    relPath: "u/p/staging/upl_abc",
    name: "wgs.cram",
    sizeBytes: BigInt(sizeBytes),
    mime: "application/octet-stream",
    partSize: publicPartSize(sizeBytes),
    partCount: 2,
  });
  assert.deepEqual(view, {
    type: "upload_intent",
    file_id: "upl_abc",
    project_id: "prj_1",
    path: "u/p/staging/upl_abc",
    upload_type: "multipart",
    upload_url: null,
    fields: {},
    upload_id: "upl_abc",
    part_size_bytes: 8 * 1024 * 1024,
    part_count: 2,
    expires_at: null,
    filename: "wgs.cram",
    size_bytes: sizeBytes,
    mime_type: "application/octet-stream",
  });
  // Contract-required fields are all present and the type discriminator is fixed.
  for (const key of ["type", "file_id", "project_id", "upload_type", "filename", "size_bytes"]) {
    assert.ok(key in view, `UploadIntent must carry ${key}`);
  }
  // A file up to 8 MiB is a one-part multipart upload.
  assert.equal(publicPartSize(8 * 1024 * 1024), 8 * 1024 * 1024);
  assert.equal(publicPartSize(8 * 1024 * 1024 + 1), 8 * 1024 * 1024);
  assert.throws(() => publicPartSize(0), /invalid_size_bytes/);
});

test("upload intent creation refuses invalid sizes and unsupported extensions before storage", async () => {
  await assert.rejects(
    createPublicUploadIntent({ userId: "u", projectId: "p", filename: "a.txt", sizeBytes: 0, mimeType: null }),
    /invalid_size_bytes/,
  );
  // The deployment cap is checked before any IO; a 0-byte/oversize request never
  // reaches the database, so no fixture project is required here.
  await assert.rejects(
    createPublicUploadIntent({ userId: "u", projectId: "p", filename: "a.exe", sizeBytes: 1, mimeType: null }),
    /unsupported_file_type/,
  );
});

test("part URLs are capability-signed and tampering is rejected", () => {
  const env = { BIOMNI_PUBLIC_API_UPLOAD_SECRET: "0123456789abcdef-test-secret" } as NodeJS.ProcessEnv;
  const token = signUploadPartToken("upl_1", 2, env);
  assert.equal(verifyUploadPartToken("upl_1", 2, token, env), true);
  assert.equal(verifyUploadPartToken("upl_1", 1, token, env), false, "part number is bound");
  assert.equal(verifyUploadPartToken("upl_2", 2, token, env), false, "session is bound");
  assert.equal(verifyUploadPartToken("upl_1", 2, `${token}x`, env), false);
  assert.equal(verifyUploadPartToken("upl_1", 2, null, env), false);
  assert.notEqual(token, signUploadPartToken("upl_1", 2, { BIOMNI_PUBLIC_API_UPLOAD_SECRET: "a-different-secret-value" } as NodeJS.ProcessEnv));
  assert.match(partUploadUrl("https://api.example.test", "upl_1", 2, token), /^https:\/\/api\.example\.test\/api\/v1\/experimental\/files\/upl_1\/parts\/2\?token=/);
  assert.equal(publicUploadOrigin(new Request("http://127.0.0.1:43127/x")), "http://127.0.0.1:43127");
  assert.equal(
    publicUploadOrigin(new Request("http://127.0.0.1:43127/x"), { BIOMNI_PUBLIC_URL: "https://bioagent.example/" } as NodeJS.ProcessEnv),
    "https://bioagent.example",
  );
  assert.equal(
    publicUploadOrigin(new Request("http://127.0.0.1:43127/x"), { BIOMNI_PUBLIC_URL: "not a url" } as NodeJS.ProcessEnv),
    "http://127.0.0.1:43127",
  );
});

test("finalize verifies the listed part count and each part ETag", async () => {
  const root = mkdtempSync(join(tmpdir(), "public-upload-parts-"));
  try {
    // partBlobPath resolves under <cwd>/blobs; run this fixture from a temp cwd.
    const previous = process.cwd();
    process.chdir(root);
    try {
      const session = { userId: "u-1", projectId: "p-1", id: "upl_1", partCount: 2 } as const;
      const dir = join(root, "blobs", "u-1", "p-1", "staging", "upl_1", "parts");
      mkdirSync(dir, { recursive: true });
      const first = Buffer.from("first-part-bytes");
      const second = Buffer.from("second-part-bytes");
      writeFileSync(join(dir, "0"), first);
      writeFileSync(join(dir, "1"), second);
      const etag = (buf: Buffer) => createHash("sha256").update(buf).digest("hex");
      await assert.rejects(
        verifyCompletedParts(session, [{ partNumber: 1, etag: etag(first) }]),
        /upload_incomplete/,
      );
      await assert.rejects(
        verifyCompletedParts(session, [
          { partNumber: 1, etag: etag(first) },
          { partNumber: 2, etag: etag(first) },
        ]),
        /invalid_part_etag/,
      );
      await assert.rejects(
        verifyCompletedParts(session, [
          { partNumber: 1, etag: etag(first) },
          { partNumber: 3, etag: etag(second) },
        ]),
        /invalid_parts/,
      );
      await verifyCompletedParts(session, [
        { partNumber: 1, etag: etag(first) },
        { partNumber: 2, etag: `"${etag(second)}"` }, // S3-style quoted ETag
      ]);
    } finally {
      process.chdir(previous);
    }
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("upload failures map to stable documented status codes", () => {
  assert.deepEqual(publicUploadFailure(new UploadError("上传会话不存在", 404)), { code: "file_not_found", status: 404 });
  assert.deepEqual(publicUploadFailure(new UploadError("上传已完成", 409)), { code: "upload_conflict", status: 409 });
  assert.deepEqual(publicUploadFailure(new UploadError("文件超过上传限额", 413)), { code: "file_too_large", status: 400 });
  assert.deepEqual(publicUploadFailure(new UploadError("file_too_large", 400)), { code: "file_too_large", status: 400 });
  assert.deepEqual(publicUploadFailure(new UploadError("upload_incomplete", 400)), { code: "upload_incomplete", status: 400 });
  assert.deepEqual(publicUploadFailure(new UploadError("invalid_part_etag", 400)), { code: "invalid_part_etag", status: 400 });
  assert.deepEqual(publicUploadFailure(new UploadError("something else", 400)), { code: "invalid_upload_request", status: 400 });
  assert.deepEqual(publicUploadFailure(new UploadError("配置错误", 500)), { code: "upload_unavailable", status: 503 });
  assert.equal(publicUploadFailure(new Error("not an upload error")), null);
});

test("a ProjectFile projects onto the contract File shape", () => {
  const view = projectFileView({
    id: "file_1",
    name: "sample.bam",
    mime: "application/octet-stream",
    size: 2048n,
    createdAt: new Date("2026-11-09T12:00:00.000Z"),
    project: { id: "prj_1" },
  });
  assert.deepEqual(view, {
    id: "file_1",
    type: "file",
    created_at: "2026-11-09T12:00:00.000Z",
    filename: "sample.bam",
    size_bytes: 2048,
    purpose: "input",
    mime_type: "application/octet-stream",
    task_id: null,
    project_id: "prj_1",
    platform: "api",
  });
  const plain = projectFileView({ id: "f", name: "x.txt", mime: "", size: 1, createdAt: new Date(0), project: { id: "p" } });
  assert.equal(plain.mime_type, null);
});

test("the shared secure blob reader is exported for both download surfaces", async () => {
  // Sanity: the module that both /api/files and /api/v1/.../content import.
  const module = await import("../src/lib/file-download");
  assert.equal(typeof module.readOwnedBlob, "function");
  assert.equal(typeof module.figureMediaType, "function");
  assert.equal(typeof module.contentDisposition, "function");
  assert.equal(module.figureMediaType("a.PNG"), "image/png");
  assert.deepEqual(module.safeBlobSegments("u/p/in/a.txt"), ["u", "p", "in", "a.txt"]);
  assert.equal(module.safeBlobSegments("../etc/passwd"), null);
  assert.equal(module.contentDisposition('a"b.txt'), 'attachment; filename="a_b.txt"; filename*=UTF-8\'\'a_b.txt');
  assert.equal(module.contentDisposition("a.png", true), 'inline; filename="a.png"; filename*=UTF-8\'\'a.png');
  // The v1 content route and the product route share the helper (no duplicate boundary).
  const v1 = readFileSync(join(process.cwd(), "src", "app", "api", "v1", "experimental", "files", "[fileId]", "content", "route.ts"), "utf8");
  const product = readFileSync(join(process.cwd(), "src", "app", "api", "files", "[...path]", "route.ts"), "utf8");
  assert.match(v1, /readOwnedBlob/);
  assert.match(product, /readOwnedBlob/);
  assert.match(product, /contentDisposition/);
});
