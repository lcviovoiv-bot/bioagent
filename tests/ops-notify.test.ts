/**
 * Feishu webhook outlet for the ops approval queue (L4/L5).
 *
 * The contract under test: proposeChange fires a fire-and-forget notification,
 * the queue row is the durable record, and no webhook problem — missing URL,
 * dead network, rejected message — may ever fail the proposal itself.
 */

// Must stay first: `src/lib/db` reads DATABASE_URL once at module evaluation, so
// a URL assigned below the imports leaves the client on `.env`'s dev.db while
// this file's `db push` seeds a different file. A per-process directory also
// makes residue between runs impossible — the old relative `file:./ops-notify.db`
// sat inside the checkout, and `before()` could not delete it while the previous
// run's engine still held it, so the second run collided on AdminUser.username.
import { ownedDbDir, ownedDbUrl } from "./support/owned-db-env";
import { after, afterEach, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { rm } from "fs/promises";
import {
  feishuSign,
  notificationsSuppressed,
  notifyFeishu,
  notifyFeishuCli,
  notifyFeishuWebhook,
  opsReviewEntry,
  setCliRunnerForTests,
} from "../src/lib/ops/notify-feishu";

// This file drives the transports against a stubbed fetch / stubbed child
// process, so it opts out of the test-mode send guard. Without it every send
// below would be suppressed and the assertions would pass vacuously.
process.env.BIOMNI_NOTIFY_ALLOW_IN_TESTS = "1";

const dbUrl = ownedDbUrl;
process.env.DATABASE_URL = dbUrl;

type Recorded = { url: string; body: Record<string, unknown> };
const recorded: Recorded[] = [];
const realFetch = globalThis.fetch;
const savedEnv: Record<string, string | undefined> = {};
const envKeys = [
  "BIOMNI_FEISHU_WEBHOOK_URL",
  "BIOMNI_FEISHU_WEBHOOK_SECRET",
  "BIOMNI_LARK_NOTIFY_USER",
  "BIOMNI_LARK_CLI_BIN",
  "BIOMNI_OPS_BASE_URL",
];

type CliCall = { bin: string; args: string[] };
const cliCalls: CliCall[] = [];

/** Stub the lark-cli child process; `result` decides what the CLI "returns". */
function stubCli(result: { stdout?: string; throw?: boolean } = {}) {
  cliCalls.length = 0;
  setCliRunnerForTests(async (bin, args) => {
    cliCalls.push({ bin, args });
    if (result.throw) throw new Error("lark-cli not found");
    return { stdout: result.stdout ?? JSON.stringify({ ok: true, identity: "bot" }) };
  });
}

/**
 * Child-process double for the whole file.
 *
 * `notifyFeishu` falls back to lark-cli whenever the webhook fails, so a test
 * that stubs only fetch would otherwise spawn the real CLI and deliver a live
 * message. Installing this by default — and reinstating it after every test,
 * rather than restoring the real runner — makes that impossible to forget.
 */
function installDefaultCliStub() {
  cliCalls.length = 0;
  setCliRunnerForTests(async (bin, args) => {
    cliCalls.push({ bin, args });
    return { stdout: JSON.stringify({ ok: false, error: { type: "test-double" } }) };
  });
}

function setEnv(key: string, value: string | undefined) {
  if (!(key in savedEnv)) savedEnv[key] = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
}

function stubFetch(opts: { status?: number; body?: Record<string, unknown>; throw?: boolean } = {}) {
  recorded.length = 0;
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    recorded.push({ url: String(url), body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown> });
    if (opts.throw) throw new Error("network down");
    return new Response(JSON.stringify(opts.body ?? { code: 0 }), { status: opts.status ?? 200 });
  }) as typeof fetch;
}

before(async () => {
  installDefaultCliStub();
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });
});

afterEach(() => {
  globalThis.fetch = realFetch;
  installDefaultCliStub();
  for (const key of envKeys) {
    if (key in savedEnv) {
      if (savedEnv[key] === undefined) delete process.env[key];
      else process.env[key] = savedEnv[key];
      delete savedEnv[key];
    }
  }
});

after(async () => {
  setCliRunnerForTests(null);
  await rm(ownedDbDir, { recursive: true, force: true }).catch(() => undefined);
});

async function waitForWebhook(timeoutMs = 2000): Promise<Recorded | null> {
  for (let elapsed = 0; elapsed < timeoutMs && recorded.length === 0; elapsed += 20) {
    await new Promise((r) => setTimeout(r, 20));
  }
  return recorded[0] ?? null;
}

async function waitForCliCall(timeoutMs = 2000): Promise<void> {
  for (let elapsed = 0; elapsed < timeoutMs && cliCalls.length === 0; elapsed += 20) {
    await new Promise((r) => setTimeout(r, 20));
  }
}

describe("notifyFeishu", () => {
  it("is a silent no-op without a configured URL", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", undefined);
    setEnv("BIOMNI_LARK_NOTIFY_USER", undefined);
    stubFetch();
    stubCli();
    assert.equal(await notifyFeishu("标题", ["- 行"]), false);
    assert.equal(recorded.length, 0, "no URL means fetch is never called");
    assert.equal(cliCalls.length, 0, "no recipient means lark-cli is never spawned");
  });

  it("posts a text message with title and lines", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    stubFetch();
    assert.equal(await notifyFeishu("【测试】标题", ["- 动作：lesson.review", "- 理由：首现"]), true);
    assert.equal(recorded.length, 1);
    assert.equal(recorded[0].url, "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    const body = recorded[0].body as { msg_type?: string; content?: { text?: string } };
    assert.equal(body.msg_type, "text");
    assert.match(body.content?.text || "", /【测试】标题/);
    assert.match(body.content?.text || "", /- 动作：lesson.review/);
    assert.match(body.content?.text || "", /- 理由：首现/);
  });

  it("signs the payload when a secret is configured", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_FEISHU_WEBHOOK_SECRET", "unit-secret");
    stubFetch();
    assert.equal(await notifyFeishu("标题", ["行"]), true);
    const body = recorded[0].body as { timestamp?: string; sign?: string };
    assert.ok(body.timestamp, "signed payloads must carry a timestamp");
    assert.equal(body.sign, feishuSign("unit-secret", Number(body.timestamp)));
  });

  it("swallows transport, HTTP, and Feishu rejections", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    stubFetch({ throw: true });
    assert.equal(await notifyFeishu("标题", ["行"]), false);
    stubFetch({ status: 500 });
    assert.equal(await notifyFeishu("标题", ["行"]), false);
    stubFetch({ body: { code: 19021, msg: "sign match fail" } });
    assert.equal(await notifyFeishu("标题", ["行"]), false);
  });

  it("builds the review entry from the optional site origin", () => {
    setEnv("BIOMNI_OPS_BASE_URL", "https://bioagent.cloud");
    assert.equal(opsReviewEntry(), "https://bioagent.cloud/admin/reviews");
    setEnv("BIOMNI_OPS_BASE_URL", undefined);
    assert.match(opsReviewEntry(), /\/admin\/reviews/);
  });
});

describe("test-run guard", () => {
  /** Run `fn` with the opt-in cleared, so the real test-mode guard applies. */
  async function withoutOptIn(fn: () => Promise<void>) {
    const saved = process.env.BIOMNI_NOTIFY_ALLOW_IN_TESTS;
    delete process.env.BIOMNI_NOTIFY_ALLOW_IN_TESTS;
    try {
      await fn();
    } finally {
      if (saved === undefined) delete process.env.BIOMNI_NOTIFY_ALLOW_IN_TESTS;
      else process.env.BIOMNI_NOTIFY_ALLOW_IN_TESTS = saved;
    }
  }

  it("suppresses sends in a test run even when both channels are configured", async () => {
    // The regression this guards: scripts/test-env.ts clears the Feishu vars,
    // but importing Prisma Client re-hydrates .env and restores them, so a live
    // channel reappeared mid-run and the suite pushed real approval notices.
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    await withoutOptIn(async () => {
      stubFetch();
      stubCli();
      assert.equal(notificationsSuppressed(), true);
      assert.equal(await notifyFeishu("标题", ["行"]), false);
      assert.equal(recorded.length, 0, "no HTTP request may leave a test run");
      assert.equal(cliCalls.length, 0, "no child process may be spawned in a test run");
    });
  });

  it("suppresses sends when the Node test runner is the only signal", async () => {
    // Regression: `npx tsx --test tests/ai-ops.test.ts` skips the npm script's
    // NODE_ENV / BIOMNI_TEST_MODE, so the guard stayed off, .env supplied a
    // live lark-cli recipient, and the suite delivered real approval notices
    // for proposals that only existed in a throwaway SQLite file. The runner's
    // own NODE_TEST_CONTEXT has to arm the guard by itself.
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    const saved = {
      NODE_ENV: process.env.NODE_ENV,
      BIOMNI_TEST_MODE: process.env.BIOMNI_TEST_MODE,
      NODE_TEST_CONTEXT: process.env.NODE_TEST_CONTEXT,
    };
    delete process.env.NODE_ENV;
    delete process.env.BIOMNI_TEST_MODE;
    process.env.NODE_TEST_CONTEXT = "child-v8";
    try {
      await withoutOptIn(async () => {
        stubFetch();
        stubCli();
        assert.equal(notificationsSuppressed(), true);
        assert.equal(await notifyFeishu("标题", ["行"]), false);
        assert.equal(recorded.length, 0, "no HTTP request may leave a test run");
        assert.equal(cliCalls.length, 0, "no child process may be spawned in a test run");
      });
    } finally {
      for (const [key, value] of Object.entries(saved)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  it("suppresses the transports directly, not just the composite entry point", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    await withoutOptIn(async () => {
      stubFetch();
      stubCli();
      assert.equal(await notifyFeishuWebhook("标题", ["行"]), false);
      assert.equal(await notifyFeishuCli("标题", ["行"]), false);
      assert.equal(recorded.length, 0);
      assert.equal(cliCalls.length, 0);
    });
  });

  it("does not suppress when the opt-in is present", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    stubFetch();
    assert.equal(notificationsSuppressed(), false);
    assert.equal(await notifyFeishu("标题", ["行"]), true);
  });
});

describe("lark-cli channel", () => {
  it("is a no-op without a recipient", async () => {
    setEnv("BIOMNI_LARK_NOTIFY_USER", undefined);
    stubCli();
    assert.equal(await notifyFeishuCli("标题", ["- 行"]), false);
    assert.equal(cliCalls.length, 0);
  });

  it("sends the message through lark-cli im +messages-send", async () => {
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    setEnv("BIOMNI_LARK_CLI_BIN", undefined);
    stubCli();
    assert.equal(await notifyFeishuCli("【智生云算】审批提醒", ["- 动作：lesson.review"]), true);
    assert.equal(cliCalls.length, 1);
    assert.equal(cliCalls[0].bin, "lark-cli");
    const args = cliCalls[0].args;
    assert.deepEqual(args.slice(0, 2), ["im", "+messages-send"]);
    assert.equal(
      args[args.indexOf("--as") + 1],
      "bot",
      "an unpinned identity would deliver the notice from the user to the user",
    );
    assert.equal(args[args.indexOf("--user-id") + 1], "ou_test_recipient");
    assert.match(args[args.indexOf("--text") + 1], /【智生云算】审批提醒/);
    assert.match(args[args.indexOf("--text") + 1], /- 动作：lesson.review/);
  });

  it("honours a configured binary path", async () => {
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    setEnv("BIOMNI_LARK_CLI_BIN", "C:\\tools\\lark-cli.exe");
    stubCli();
    assert.equal(await notifyFeishuCli("标题", ["行"]), true);
    assert.equal(cliCalls[0].bin, "C:\\tools\\lark-cli.exe");
  });

  it("swallows a missing binary and a CLI-level failure", async () => {
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    stubCli({ throw: true });
    assert.equal(await notifyFeishuCli("标题", ["行"]), false);
    stubCli({ stdout: JSON.stringify({ ok: false, error: { type: "authorization" } }) });
    assert.equal(await notifyFeishuCli("标题", ["行"]), false);
    stubCli({ stdout: "not json" });
    assert.equal(await notifyFeishuCli("标题", ["行"]), false);
  });

  it("falls back to lark-cli when the webhook is not configured", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", undefined);
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    stubFetch();
    stubCli();
    assert.equal(await notifyFeishu("标题", ["行"]), true);
    assert.equal(recorded.length, 0);
    assert.equal(cliCalls.length, 1);
  });

  it("falls back to lark-cli when the webhook rejects the message", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    stubFetch({ body: { code: 19021, msg: "sign match fail" } });
    stubCli();
    assert.equal(await notifyFeishu("标题", ["行"]), true);
    assert.equal(recorded.length, 1, "the webhook is tried first");
    assert.equal(cliCalls.length, 1, "then the CLI channel takes over");
  });

  it("prefers the webhook and does not double-send", async () => {
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    stubFetch();
    stubCli();
    assert.equal(await notifyFeishu("标题", ["行"]), true);
    assert.equal(recorded.length, 1);
    assert.equal(cliCalls.length, 0, "a delivered webhook must not also spawn lark-cli");
  });
});

describe("proposeChange → Feishu push", () => {
  it("notifies fire-and-forget with the queue entry's identity", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const admin = await prisma.adminUser.create({
      data: { username: "ops-notify-admin", passwordHash: "!", role: "super" },
    });
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    stubFetch();

    const { proposeChange } = await import("../src/lib/ops/ai-ops");
    const row = await proposeChange({
      proposedById: admin.id,
      action: "lesson.review",
      payload: { jobId: "job_notify_1", pipelineId: "plot-agent-v1", signature: "delivery missing" },
      reason: "新失败签名首现：plot-agent-v1 失败复盘",
    });
    assert.equal(row.status, "pending");

    const hit = await waitForWebhook();
    assert.ok(hit, "the proposal must reach the webhook");
    const text = String((hit.body as { content?: { text?: string } }).content?.text || "");
    assert.match(text, /lesson\.review/);
    assert.match(text, /新失败签名首现/);
    assert.match(text, new RegExp(row.id));
    assert.match(text, /ops-notify-admin/);
    assert.match(text, /\/admin\/reviews/);
    await prisma.$disconnect();
  });

  it("never fails the proposal when the webhook is broken", async () => {
    const { PrismaClient } = await import("@prisma/client");
    const prisma = new PrismaClient();
    const admin =
      (await prisma.adminUser.findUnique({ where: { username: "ops-notify-admin" } })) ??
      (await prisma.adminUser.create({ data: { username: "ops-notify-admin", passwordHash: "!", role: "super" } }));
    setEnv("BIOMNI_FEISHU_WEBHOOK_URL", "https://open.feishu.cn/open-apis/bot/v2/hook/unit");
    setEnv("BIOMNI_LARK_NOTIFY_USER", "ou_test_recipient");
    stubFetch({ throw: true });

    const { proposeChange } = await import("../src/lib/ops/ai-ops");
    const row = await proposeChange({
      proposedById: admin.id,
      action: "lesson.review",
      payload: { jobId: "job_notify_2" },
      reason: "broken webhook probe",
    });
    assert.equal(row.status, "pending", "the queue row must survive a dead webhook");
    // The webhook double throws, so the notifier falls through to the CLI
    // channel — which must be the double, never a real child process.
    await waitForCliCall();
    assert.ok(cliCalls.length >= 1, "the fallback must go through the stubbed runner");
    await prisma.$disconnect();
  });
});
