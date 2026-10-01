import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execSync } from "child_process";
import { PrismaClient } from "@prisma/client";

const dbUrl = "file:./feedback-test.db";
process.env.DATABASE_URL = dbUrl;

const UA = "u-fb-a";
const UB = "u-fb-b";
let sessionA = "";
let sessionB = "";
let adminCookie = "";

type Json = Record<string, unknown>;

function call(
  handler: (req: Request) => Promise<Response>,
  url: string,
  init: { method?: string; body?: unknown; session?: string; userId?: string } = {},
): Promise<Response> {
  return handler(
    new Request(url, {
      method: init.method || "GET",
      headers: {
        "Content-Type": "application/json",
        "x-user-id": init.userId ?? UA,
        "x-auth-token": init.session ?? sessionA,
      },
      ...(init.body ? { body: JSON.stringify(init.body) } : {}),
    }),
  );
}

async function postFeedback(body: unknown, session = sessionA, userId = UA) {
  const { POST } = await import("../src/app/api/feedback/route");
  return call(POST, "http://localhost/api/feedback", { method: "POST", body, session, userId });
}

async function listOwn(session = sessionA, userId = UA) {
  const { GET } = await import("../src/app/api/feedback/route");
  const res = await call(GET, "http://localhost/api/feedback", { session, userId });
  assert.equal(res.status, 200);
  return (await res.json()) as { feedback: Json[]; total: number };
}

async function listOps(query = "") {
  const { GET } = await import("../src/app/api/ops/feedback/route");
  return GET(
    new Request(`http://localhost/api/ops/feedback${query}`, {
      headers: { cookie: adminCookie },
    }),
  );
}

async function triage(id: string, body: unknown) {
  const { POST } = await import("../src/app/api/ops/feedback/[id]/route");
  return POST(
    new Request(`http://localhost/api/ops/feedback/${id}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: adminCookie },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

before(async () => {
  const { rm } = await import("fs/promises");
  await rm("prisma/feedback-test.db", { force: true }).catch(() => undefined);
  await rm("prisma/feedback-test.db-journal", { force: true }).catch(() => undefined);
  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: dbUrl },
    stdio: "inherit",
  });

  const prisma = new PrismaClient();
  for (const [id, phone] of [
    [UA, "13900000901"],
    [UB, "13900000902"],
  ] as const) {
    await prisma.user.create({
      data: {
        id,
        nickname: id,
        orgName: "lab",
        phone,
        wallet: { create: { availableFen: 0, frozenFen: 0 } },
      },
    });
  }
  await prisma.$disconnect();

  const auth = await import("../src/lib/auth");
  sessionA = await auth.createUserSession(UA);
  sessionB = await auth.createUserSession(UB);

  const prisma2 = new PrismaClient();
  const admin = await prisma2.adminUser.create({
    data: { username: `fb-${Date.now()}`, passwordHash: auth.hashPassword("admin123"), role: "super" },
  });
  await prisma2.$disconnect();
  adminCookie = `${auth.OPS_COOKIE}=${await auth.createAdminSession(admin.id)}`;
});

after(async () => {
  const { unlink } = await import("fs/promises");
  await unlink("prisma/feedback-test.db").catch(() => undefined);
});

describe("feedback submission", () => {
  it("rejects an empty title and an empty body", async () => {
    const noTitle = await postFeedback({ category: "bug", title: " ", content: "内容够长了" });
    assert.equal(noTitle.status, 400);
    assert.equal(((await noTitle.json()) as Json).error, "title_required");

    const noBody = await postFeedback({});
    assert.equal(noBody.status, 400);
    assert.equal(((await noBody.json()) as Json).error, "title_required");
  });

  it("rejects a too-short description and an unknown category", async () => {
    const short = await postFeedback({ title: "标题够长", content: "abc" });
    assert.equal(short.status, 400);
    assert.equal(((await short.json()) as Json).error, "content_required");

    const badCat = await postFeedback({ category: "nope", title: "标题够长", content: "内容够长了" });
    assert.equal(badCat.status, 400);
    assert.equal(((await badCat.json()) as Json).error, "category_invalid");
  });

  it("accepts a report, trims it, and defaults the category", async () => {
    const res = await postFeedback({
      title: "  拖拽上传 PPT 没有反应  ",
      content: "  拖到中间对话栏松手后没有任何提示。  ",
      contact: "  a@b.c  ",
    });
    assert.equal(res.status, 200);
    const { feedback } = (await res.json()) as { feedback: Json };
    assert.equal(feedback.title, "拖拽上传 PPT 没有反应");
    assert.equal(feedback.content, "拖到中间对话栏松手后没有任何提示。");
    assert.equal(feedback.contact, "a@b.c");
    assert.equal(feedback.category, "bug");
    assert.equal(feedback.status, "pending");
    assert.equal(feedback.adminNote, "");
  });

  it("keeps a reporter's history private to that reporter", async () => {
    await postFeedback({ title: "B 的问题", content: "只有 B 能看到这条内容" }, sessionB, UB);

    const own = await listOwn(sessionA, UA);
    const titles = own.feedback.map((f) => f.title);
    assert.ok(titles.includes("拖拽上传 PPT 没有反应"));
    assert.ok(!titles.includes("B 的问题"), "A must not see B's reports");

    const bOnly = await listOwn(sessionB, UB);
    assert.deepEqual(
      bOnly.feedback.map((f) => f.title),
      ["B 的问题"],
    );
  });

  it("refuses an unauthenticated submission", async () => {
    const { POST } = await import("../src/app/api/feedback/route");
    const res = await POST(
      new Request("http://localhost/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "匿名", content: "没有会话时不应写入" }),
      }),
    );
    assert.equal(res.status, 401);
  });
});

describe("ops feedback triage", () => {
  it("refuses a plain user session", async () => {
    const { GET } = await import("../src/app/api/ops/feedback/route");
    const res = await GET(
      new Request("http://localhost/api/ops/feedback", {
        headers: { "x-user-id": UA, "x-auth-token": sessionA },
      }),
    );
    assert.ok(res.status === 401 || res.status === 403, `got ${res.status}`);
  });

  it("lists every reporter with the reporter attached", async () => {
    const res = await listOps();
    assert.equal(res.status, 200);
    const json = (await res.json()) as { feedback: Json[]; total: number };
    assert.ok(json.total >= 2);
    const titles = json.feedback.map((f) => f.title);
    assert.ok(titles.includes("拖拽上传 PPT 没有反应"));
    assert.ok(titles.includes("B 的问题"));
    const row = json.feedback.find((f) => f.title === "B 的问题") as {
      user?: { phone: string };
    };
    assert.equal(row.user?.phone, "13900000902");
  });

  it("filters by status, category and keyword", async () => {
    const pending = (await (await listOps("?status=pending")).json()) as { feedback: Json[] };
    assert.ok(pending.feedback.length >= 2);

    const resolved = (await (await listOps("?status=resolved")).json()) as { feedback: Json[] };
    assert.equal(resolved.feedback.length, 0);

    const suggestions = (await (await listOps("?category=suggestion")).json()) as {
      feedback: Json[];
    };
    assert.equal(suggestions.feedback.length, 0);

    const kw = (await (await listOps("?q=PPT")).json()) as { feedback: Json[] };
    assert.equal(kw.feedback.length, 1);

    const byPhone = (await (await listOps("?q=13900000902")).json()) as { feedback: Json[] };
    assert.equal(byPhone.feedback.length, 1);
  });

  it("moves a report through triage and stamps who handled it", async () => {
    const list = (await (await listOps("?q=PPT")).json()) as { feedback: { id: string }[] };
    const id = list.feedback[0].id;

    const res = await triage(id, { status: "processing", adminNote: "已在复现，请稍等" });
    assert.equal(res.status, 200);
    const { feedback } = (await res.json()) as { feedback: Json };
    assert.equal(feedback.status, "processing");
    assert.equal(feedback.adminNote, "已在复现，请稍等");
    assert.ok(feedback.handledAt, "handledAt must be stamped");
  });

  it("shows the admin reply back to the reporter", async () => {
    const own = await listOwn(sessionA, UA);
    const row = own.feedback.find((f) => f.title === "拖拽上传 PPT 没有反应") as {
      status: string;
      adminNote: string;
    };
    assert.ok(row);
    assert.equal(row.status, "processing");
    assert.equal(row.adminNote, "已在复现，请稍等");
  });

  it("rejects an unknown status and a missing report", async () => {
    const list = (await (await listOps("?q=PPT")).json()) as { feedback: { id: string }[] };
    const bad = await triage(list.feedback[0].id, { status: "done" });
    assert.equal(bad.status, 400);
    assert.equal(((await bad.json()) as Json).error, "status_invalid");

    const missing = await triage("no-such-id", { status: "resolved" });
    assert.equal(missing.status, 404);
  });

  it("closes a report without dropping the note", async () => {
    const list = (await (await listOps("?q=B 的问题")).json()) as { feedback: { id: string }[] };
    const res = await triage(list.feedback[0].id, { status: "resolved", adminNote: "已修复" });
    assert.equal(res.status, 200);
    const { feedback } = (await res.json()) as { feedback: Json };
    assert.equal(feedback.status, "resolved");
    assert.equal(feedback.adminNote, "已修复");

    const resolved = (await (await listOps("?status=resolved")).json()) as { feedback: Json[] };
    assert.equal(resolved.feedback.length, 1);
  });
});

describe("feedback validation helpers", () => {
  it("collapses noisy whitespace but keeps intentional line breaks", async () => {
    const { cleanText } = await import("../src/lib/feedback/rules");
    assert.equal(cleanText("  a\r\n\r\n\r\n\r\nb  "), "a\n\nb");
    assert.equal(cleanText("x\u0000\u0007y"), "xy");
  });

  it("labels every category and status", async () => {
    const rules = await import("../src/lib/feedback/rules");
    for (const c of rules.FEEDBACK_CATEGORIES) assert.ok(rules.FEEDBACK_CATEGORY_LABEL[c]);
    for (const s of rules.FEEDBACK_STATUSES) assert.ok(rules.FEEDBACK_STATUS_LABEL[s]);
    assert.equal(rules.isFeedbackStatus("resolved"), true);
    assert.equal(rules.isFeedbackStatus("done"), false);
    assert.equal(rules.isClosedFeedbackStatus("rejected"), true);
    assert.equal(rules.isClosedFeedbackStatus("processing"), false);
  });

  it("explains why a draft is not submittable instead of silently refusing", async () => {
    // Regression: the submit button was disabled below the minimums with no
    // explanation anywhere in the dialog, so a one-character title looked like
    // a broken button. The reason must name the field and the requirement.
    const { describeFeedbackDraftProblem, FEEDBACK_TITLE_MIN, FEEDBACK_CONTENT_MIN } = await import(
      "../src/lib/feedback/rules"
    );

    assert.equal(describeFeedbackDraftProblem("标题够长", "描述也够长了"), null);

    const shortTitle = describeFeedbackDraftProblem("1", "描述也够长了");
    assert.match(String(shortTitle), /标题/);
    assert.match(String(shortTitle), new RegExp(String(FEEDBACK_TITLE_MIN)));

    const shortContent = describeFeedbackDraftProblem("标题够长", "1");
    assert.match(String(shortContent), /描述/);
    assert.match(String(shortContent), new RegExp(String(FEEDBACK_CONTENT_MIN)));

    // Blank/whitespace-only input reports the title first, like the API does.
    assert.match(String(describeFeedbackDraftProblem("   ", "   ")), /标题/);
  });

  it("agrees with what the API actually accepts", async () => {
    // The dialog hint and the route must not disagree: anything the helper
    // clears has to pass normalizeFeedbackInput, and vice versa.
    const { describeFeedbackDraftProblem, normalizeFeedbackInput } = await import("../src/lib/feedback/rules");

    const accepted = [
      { title: "标题够长", content: "描述也够长了" },
      { title: "ab", content: "abcde" },
    ];
    for (const draft of accepted) {
      assert.equal(describeFeedbackDraftProblem(draft.title, draft.content), null);
      assert.doesNotThrow(() => normalizeFeedbackInput({ ...draft, category: "bug" }));
    }

    const rejected = [
      { title: "1", content: "描述也够长了" },
      { title: "标题够长", content: "1" },
    ];
    for (const draft of rejected) {
      assert.ok(describeFeedbackDraftProblem(draft.title, draft.content));
      assert.throws(() => normalizeFeedbackInput({ ...draft, category: "bug" }));
    }
  });
});
