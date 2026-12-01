/**
 * A08 — 隐私合规闭环：自助注销（异步软删）+ PIPL 导出 + 采集同意
 *
 * 这一组打的是 `privacy-jobs.ts` / `consent.ts` 的**状态机与授权面**。
 * DB 相关的最小接口由假实现注入（`deletion_deps`/`ConsentDb`），因此不需要数据库：
 * 真库只在 CI 的 prisma 集成测试里跑"匿名化到底改了几行"。
 */
import "./_env";

import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DELETION_COOLING_OFF_DAYS,
  EXPORT_TTL_HOURS,
  PrivacyError,
  cancelDeletion,
  previewDeletions,
  readExportBundle,
  readJobs,
  requestDeletion,
  requestExport,
  runDeletionJob,
  runDueDeletions,
  runExportJob,
  type PrivacyDb,
} from "../../src/app/api/account/_lib/privacy-jobs";
import { bufferTelemetry, readConsent, redactForTelemetry, shouldCollectTelemetry, writeConsent } from "../../src/app/api/account/_lib/consent";
import type { ConsentDb } from "../../src/app/api/account/_lib/consent";

function isPrivacy(code: string, status: number) {
  return (error: unknown) => error instanceof PrivacyError && error.code === code && error.status === status;
}

/** 假组织计数：`owned > 0` 表示此人仍是组织 owner，注销必须被拒。 */
function fakeDb(owned: number): PrivacyDb {
  return { organization: { count: async () => owned } } as unknown as PrivacyDb;
}

const T0 = new Date("2026-11-30T00:00:00.000Z");
const AFTER_COOLING_OFF = new Date(T0.getTime() + (DELETION_COOLING_OFF_DAYS + 1) * 86_400_000);

test("注销申请：确认语必须逐字一致，理由长度受限", async () => {
  const db = fakeDb(0);
  await assert.rejects(
    () => requestDeletion("u-confirm", { confirmation: "delete", reason: "" }, T0, db),
    isPrivacy("confirmation_required", 400),
  );
  await assert.rejects(
    () => requestDeletion("u-confirm", { confirmation: "注销", reason: "x".repeat(1001) }, T0, db),
    isPrivacy("reason_too_long", 400),
  );
  const { job } = await requestDeletion("u-confirm", { confirmation: "注销", reason: "  不再使用  " }, T0, db);
  assert.equal(job.status, "queued");
  assert.equal(job.reason, "不再使用", "理由要去空白后再落库");
  assert.equal(job.scheduled_for, new Date(T0.getTime() + DELETION_COOLING_OFF_DAYS * 86_400_000).toISOString());
});

test("仍是组织 owner 时拒绝注销（409），否则会把团队写死", async () => {
  await assert.rejects(
    () => requestDeletion("u-owner", { confirmation: "注销", reason: "" }, T0, fakeDb(1)),
    isPrivacy("org_ownership_transfer_required", 409),
  );
  // 冷静期内被提为 owner：执行时**再查一次**，同样拒绝
  await requestDeletion("u-owner", { confirmation: "注销", reason: "" }, T0, fakeDb(0));
  await assert.rejects(
    () => runDeletionJob("u-owner", AFTER_COOLING_OFF, { db: fakeDb(1), anonymize: async () => ({ sessions: 0, memberships: 0, preferences: 0 }) }),
    isPrivacy("org_ownership_transfer_required", 409),
  );
  const jobs = await readJobs("u-owner");
  assert.equal(jobs.deletion?.status, "failed", "失败要留证据（failed + 错误码），不能静默消失");
  assert.equal(jobs.deletion?.error, "org_ownership_transfer_required");
});

test("注销是异步的：申请重复幂等、冷静期内可取消、未到期不执行", async () => {
  const db = fakeDb(0);
  const first = await requestDeletion("u-async", { confirmation: "注销", reason: "" }, T0, db);
  const again = await requestDeletion("u-async", { confirmation: "注销", reason: "" }, T0, db);
  assert.equal(again.duplicate, true);
  assert.equal(again.job.id, first.job.id, "重复申请不得产生第二个作业");

  // 未到期：原样返回 queued，不执行匿名化
  let anonymized = 0;
  const pending = await runDeletionJob("u-async", new Date(T0.getTime() + 86_400_000), {
    db, anonymize: async () => { anonymized += 1; return { sessions: 0, memberships: 0, preferences: 0 }; },
  });
  assert.equal(pending?.status, "queued");
  assert.equal(anonymized, 0);

  const canceled = await cancelDeletion("u-async", T0);
  assert.equal(canceled?.status, "canceled");
  assert.equal(await cancelDeletion("u-async", T0), null, "已取消不能再取消");
  const afterCancel = await runDeletionJob("u-async", AFTER_COOLING_OFF, { db, anonymize: async () => { anonymized += 1; return { sessions: 0, memberships: 0, preferences: 0 }; } });
  assert.equal(afterCancel, null);
  assert.equal(anonymized, 0, "已取消的作业不得再执行");
});

test("到期执行：软删 + 匿名化计数留痕 + 导出包一并作废", async () => {
  const db = fakeDb(0);
  await requestDeletion("u-run", { confirmation: "注销", reason: "" }, T0, db);
  await requestExport("u-run", T0);
  const exported = await runExportJob("u-run", T0, async () => ({ schema: "x" }));
  assert.ok(exported.job.artifact);

  const completed = await runDeletionJob("u-run", AFTER_COOLING_OFF, {
    db,
    anonymize: async () => ({ sessions: 3, memberships: 2, preferences: 1 }),
  });
  assert.equal(completed?.status, "completed");
  assert.deepEqual(completed?.anonymized, { sessions: 3, memberships: 2, preferences: 1 });
  assert.equal(completed?.attempts, 1);
  assert.equal(typeof completed?.completed_at, "string");

  // 注销后导出包必须失效（它本身就是 PII）
  await assert.rejects(
    () => readExportBundle("u-run", exported.job.id, String(exported.token), AFTER_COOLING_OFF),
    isPrivacy("export_not_found", 404),
  );
});

test("导出：一次性 token + 24h 过期 + 凭据三重校验", async () => {
  await requestExport("u-export", T0);
  const first = await runExportJob("u-export", T0, async () => ({ hello: "世界" }));
  assert.equal(first.job.status, "completed");
  assert.ok(first.token && first.token.length >= 32);

  // 幂等：已完成的作业不再重发 token
  const second = await runExportJob("u-export", T0, async () => ({ hello: "世界" }));
  assert.equal(second.token, null, "token 只回给申请人一次");

  const ok = await readExportBundle("u-export", first.job.id, String(first.token), T0);
  assert.deepEqual(JSON.parse(Buffer.from(ok.bytes).toString("utf8")), { hello: "世界" });
  assert.equal(first.job.artifact?.sha256.length, 64);

  await assert.rejects(
    () => readExportBundle("u-export", first.job.id, "wrong-token", T0),
    isPrivacy("export_token_invalid", 403),
    "错 token 必须拒绝",
  );
  await assert.rejects(
    () => readExportBundle("u-export", first.job.id, String(first.token), new Date(T0.getTime() + (EXPORT_TTL_HOURS + 1) * 3_600_000)),
    isPrivacy("export_expired", 410),
    "过期必须是 410 而不是 404（前端要区分）",
  );
  await assert.rejects(
    () => readExportBundle("someone-else", first.job.id, String(first.token), T0),
    isPrivacy("export_not_found", 404),
    "别人的 exportId 不能读",
  );
  await assert.rejects(
    () => readExportBundle("u-export", "exp_nonexistent", String(first.token), T0),
    isPrivacy("export_not_found", 404),
  );
});

test("导出失败要落 failed + 错误码，并允许重试", async () => {
  await requestExport("u-export-fail", T0);
  await assert.rejects(
    () => runExportJob("u-export-fail", T0, async () => { throw new PrivacyError("not_found", 404); }),
    isPrivacy("not_found", 404),
  );
  const jobs = await readJobs("u-export-fail");
  assert.equal(jobs.export?.status, "failed");
  assert.equal(jobs.export?.error, "not_found");
  assert.equal(jobs.export?.attempts, 1);

  const retried = await runExportJob("u-export-fail", T0, async () => ({ retried: true }));
  assert.equal(retried.job.status, "completed");
  assert.equal(retried.job.attempts, 2);
  assert.ok(retried.token);
});

test("运维面：preview 只读、runDueDeletions 只跑到期作业", async () => {
  await requestDeletion("u-batch-due", { confirmation: "注销", reason: "" }, T0, fakeDb(0));
  await requestDeletion("u-batch-later", { confirmation: "注销", reason: "" }, AFTER_COOLING_OFF, fakeDb(0));

  const preview = await previewDeletions(AFTER_COOLING_OFF);
  const dueIds = preview.due.map((entry) => entry.job_id);
  assert.equal(dueIds.includes((await readJobs("u-batch-due")).deletion!.id), true);
  assert.equal(
    preview.scheduled.map((entry) => entry.job_id).includes((await readJobs("u-batch-later")).deletion!.id),
    true,
    "未到期进入 scheduled，不得被执行",
  );

  const result = await runDueDeletions(AFTER_COOLING_OFF, {
    db: fakeDb(0),
    anonymize: async () => ({ sessions: 1, memberships: 0, preferences: 0 }),
  });
  assert.equal(result.failed.length, 0);
  assert.equal(result.executed.includes((await readJobs("u-batch-due")).deletion!.id), true);
  assert.equal((await readJobs("u-batch-later")).deletion?.status, "queued");
});

test("采集同意：improveExperience=false 全关；开启后按 scope 放行", async () => {
  let stored: { improveExperience: boolean } | null = null;
  const db = {
    userPreference: {
      findUnique: async () => stored,
      upsert: async ({ create, update }: { create: { improveExperience: boolean }; update: { improveExperience: boolean } }) => {
        stored = { improveExperience: (create ?? update).improveExperience };
        return stored;
      },
    },
  } as unknown as ConsentDb;

  // 默认（没有偏好行）= 不采
  const initial = await readConsent("u-consent", db);
  assert.equal(initial.improveExperience, false);
  assert.deepEqual(initial.scopes, { conversation: false, feedback: false });
  assert.equal(await shouldCollectTelemetry("u-consent", "feedback", db), false);

  const on = await writeConsent("u-consent", { improveExperience: true }, "test", db);
  assert.equal(on.improveExperience, true);
  assert.equal(on.scopes.feedback, true, "总开关开启时默认只放行 feedback（更保守）");
  assert.equal(on.scopes.conversation, false);
  assert.equal(await shouldCollectTelemetry("u-consent", "feedback", db), true);
  assert.equal(await shouldCollectTelemetry("u-consent", "conversation", db), false);
  assert.equal(await bufferTelemetry("u-consent", "conversation", { a: 1 }, db), false, "未授权 scope 不得入缓冲");
  assert.equal(await bufferTelemetry("u-consent", "feedback", { a: 1 }, db), true);

  const both = await writeConsent("u-consent", { improveExperience: true, scopes: { conversation: true, feedback: true } }, "test", db);
  assert.deepEqual(both.scopes, { conversation: true, feedback: true });

  const off = await writeConsent("u-consent", { improveExperience: false, scopes: { conversation: true } }, "test", db);
  assert.deepEqual(off.scopes, { conversation: false, feedback: false }, "总开关一关，scope 必须被强制清零");
  assert.equal(await shouldCollectTelemetry("u-consent", "feedback", db), false);
});

test("脱敏：白名单保留、敏感键整键丢弃、邮箱与手机号替换", () => {
  const redacted = redactForTelemetry(
    {
      title: "反馈：联系 me@example.com 或 13800138000",
      category: "bug",
      api_key: "sk-live-xxx",
      authorization: "Bearer yyy",
      nested: { secret: "x" },
      tags: ["a@b.com", "ok", 42],
      count: 3,
    },
    ["title", "category", "api_key", "authorization", "nested", "tags", "count", "missing"],
  );
  assert.equal(redacted.title, "反馈：联系 [email] 或 [phone]");
  assert.equal(redacted.category, "bug");
  assert.equal("api_key" in redacted, false, "敏感键整键丢弃（不打码）");
  assert.equal("authorization" in redacted, false);
  assert.equal("nested" in redacted, false, "嵌套对象一律不采");
  assert.deepEqual(redacted.tags, ["[email]", "ok", 42]);
  assert.equal(redacted.count, 3);
  assert.equal("missing" in redacted, false);
});
