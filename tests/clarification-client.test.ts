import { test } from "node:test";
import assert from "node:assert/strict";

import {
  canonicalizeClarificationAnswers,
  clarificationFingerprint,
  isAbortedStreamError,
  parseStreamError,
  streamZhisheng,
  submitClarificationTurn,
  type ChatTurnBody,
  type StreamError,
} from "@/lib/agent/stream-client";
import {
  parseClarificationCard,
  validateClarificationSubmission,
  type ClarificationCard,
  type ClarificationAnswer,
} from "@/lib/agent/clarification-contract";
import {
  buildClarificationSubmission,
  describeValidationError,
} from "@/components/workbench/ClarificationQuestionnaire";

/* ------------------------------------------------------------------ *
 * 共享契约解析（结构校验，不鉴权）
 * ------------------------------------------------------------------ */

const CARD: ClarificationCard = {
  kind: "clarification",
  version: 1,
  id: "card-1",
  title: "RNA-seq 缺什么？",
  questions: [
    {
      id: "source",
      title: "数据来源",
      type: "single",
      required: true,
      allowCustomAnswer: false,
      options: [
        { id: "counts", label: "counts 矩阵" },
        { id: "fastq", label: "FASTQ" },
      ],
    },
    {
      id: "batch",
      title: "批次设计",
      type: "multiple",
      required: false,
      allowCustomAnswer: true,
      options: [
        { id: "paired", label: "配对", recommended: true },
        { id: "replicates", label: "有重复" },
      ],
    },
    {
      id: "note",
      title: "补充说明",
      type: "text",
      required: false,
      allowCustomAnswer: true,
      options: [],
    },
  ],
};

test("共享契约：合法卡片被解析", () => {
  assert.ok(parseClarificationCard(CARD));
});

test("共享契约：结构校验不冒充鉴权（card 生命周期/所有权不在前端判定）", () => {
  const parsed = parseClarificationCard(CARD)!;
  // 结构上合法即可解析；是否 pending/过期/属于当前会话由服务端判定。
  assert.equal(parsed.id, "card-1");
});

/* ------------------------------------------------------------------ *
 * 答案规范化与指纹（同内容重试保持 submissionId）
 * ------------------------------------------------------------------ */

test("canonicalize：问题/选项排序稳定，空白 text 被剥离", () => {
  const a: ClarificationAnswer[] = [
    { questionId: "b", optionIds: ["x2", "x1"], text: "  hi  " },
    { questionId: "a", optionIds: ["y"] },
  ];
  const canon = canonicalizeClarificationAnswers(a);
  assert.deepEqual(canon, [
    { questionId: "a", optionIds: ["y"] },
    { questionId: "b", optionIds: ["x1", "x2"], text: "hi" },
  ]);
});

test("fingerprint：同内容不同顺序产生同一指纹", () => {
  const f1 = clarificationFingerprint("card-1", [
    { questionId: "b", optionIds: ["x2", "x1"] },
    { questionId: "a", optionIds: ["y"] },
  ]);
  const f2 = clarificationFingerprint("card-1", [
    { questionId: "a", optionIds: ["y"] },
    { questionId: "b", optionIds: ["x1", "x2"] },
  ]);
  assert.equal(f1, f2);
});

test("fingerprint：内容变化产生不同指纹", () => {
  const f1 = clarificationFingerprint("card-1", [{ questionId: "a", optionIds: ["y"] }]);
  const f2 = clarificationFingerprint("card-1", [{ questionId: "a", optionIds: ["z"] }]);
  assert.notEqual(f1, f2);
});

/* ------------------------------------------------------------------ *
 * 组件构建提交（服务端卡片为权威）
 * ------------------------------------------------------------------ */

test("buildClarificationSubmission：合法单选 + 自定义补充 → 规范化 submission", () => {
  const r = buildClarificationSubmission(
    CARD,
    { source: { optionIds: ["counts"], text: "" }, batch: { optionIds: ["paired"], text: "两个重复组" } },
    "attempt-1",
  );
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.submission.cardId, "card-1");
    assert.equal(r.submission.submissionId, "attempt-1");
    assert.deepEqual(r.submission.answers, [
      { questionId: "source", optionIds: ["counts"] },
      { questionId: "batch", optionIds: ["paired"], text: "两个重复组" },
    ]);
  }
});

test("buildClarificationSubmission：必填未答 → 拒绝", () => {
  const r = buildClarificationSubmission(CARD, {}, "attempt-1");
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, "required_clarification_answer_missing");
});

test("buildClarificationSubmission：单选多选 → 拒绝", () => {
  const r = buildClarificationSubmission(
    CARD,
    { source: { optionIds: ["counts", "fastq"], text: "" } },
    "attempt-1",
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, "unknown_clarification_choice");
});

test("buildClarificationSubmission：text 问题带 optionIds → 拒绝", () => {
  const r = buildClarificationSubmission(
    CARD,
    { note: { optionIds: ["counts"], text: "" } },
    "attempt-1",
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, "unknown_clarification_choice");
});

test("buildClarificationSubmission：不允许自定义的问题带 text → 拒绝", () => {
  const r = buildClarificationSubmission(
    CARD,
    { source: { optionIds: ["counts"], text: "我的补充" } },
    "attempt-1",
  );
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.error, "custom_clarification_answer_not_allowed");
});

test("describeValidationError：映射为中文可读文案", () => {
  assert.match(describeValidationError("required_clarification_answer_missing"), /必填/);
  assert.match(describeValidationError("unknown_clarification_choice"), /无效选项/);
  assert.match(describeValidationError("custom_clarification_answer_not_allowed"), /不支持自定义/);
});

/* ------------------------------------------------------------------ *
 * 提交请求体：走 clarification 专用路径，省略 planId
 * ------------------------------------------------------------------ */

test("ChatTurnBody：clarification 提交不携带 planId（类型层面校验）", () => {
  const body: ChatTurnBody = {
    query: "提交澄清回答",
    conversationId: "c1",
    mode: "analysis",
    clarification: {
      cardId: "card-1",
      submissionId: "attempt-1",
      answers: [{ questionId: "source", optionIds: ["counts"] }],
    },
  };
  // 澄清提交路径省略 planId：类型不包含它，这里断言运行时也没有。
  assert.equal("planId" in body, false);
  assert.equal(body.clarification?.submissionId, "attempt-1");
});

test("validateClarificationSubmission：服务端卡片权威，忽略客户端 cardId 以外的字段", () => {
  const r = validateClarificationSubmission(CARD, {
    cardId: "card-1",
    submissionId: "attempt-1",
    answers: [{ questionId: "source", optionIds: ["counts"] }],
    extra: "ignored",
  });
  // 契约 onlyKeys 校验：多余字段使整体结构不合法。
  assert.equal(r.ok, false);
});

/* ------------------------------------------------------------------ *
 * 终止语义：abort / 断流 / 错误信封（QC-1 收口回归）
 *
 * 这些用例在 Node 里跑真实 `streamZhisheng`，只把 `fetch` 换成可控的
 * 假实现：不触碰网络、不连生产，验证「每轮恰好一次终态回调」与错误信封
 * 归一化。P1 的原始缺陷是 abort 后 promise 永不 settle，导致组件内的
 * 提交守卫永久为 true，下一条会话的任何提交都被静默 return。
 * ------------------------------------------------------------------ */

const encoder = new TextEncoder();

/** A fetch stub whose response body streams the given chunks then closes. */
function stubFetchWithBody(chunks: string[]) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      body: new ReadableStream<Uint8Array>({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      }),
    }) as unknown as Response) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

/** A fetch stub whose body never ends, so the turn stays in flight. */
function stubFetchHanging() {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    ({
      ok: true,
      status: 200,
      body: new ReadableStream<Uint8Array>({
        start() {
          /* never enqueues, never closes */
        },
      }),
    }) as unknown as Response) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

/** A fetch stub returning a JSON error body with the given status. */
function stubFetchError(status: number, body: unknown) {
  const original = globalThis.fetch;
  globalThis.fetch = (async () =>
    ({
      ok: false,
      status,
      body: null,
      json: async () => body,
    }) as unknown as Response) as typeof fetch;
  return () => {
    globalThis.fetch = original;
  };
}

const CLARIFICATION_BODY: ChatTurnBody = {
  query: "提交澄清回答",
  mode: "analysis",
  clarification: {
    cardId: "card-1",
    submissionId: "attempt-1",
    answers: [{ questionId: "source", optionIds: ["counts"] }],
  },
};

test("abort：挂起中的提建立刻以 aborted 结束，不会永久 pending", async () => {
  const restore = stubFetchHanging();
  try {
    const turn = submitClarificationTurn(CLARIFICATION_BODY);
    // Let the async body reach `reader.read()` before cancelling.
    await new Promise((r) => setTimeout(r, 10));
    turn.abort();
    const error = await turn.promise.then(
      () => null,
      (e: StreamError) => e,
    );
    assert.ok(error, "abort 必须让 promise settle");
    assert.equal(error?.aborted, true);
    assert.equal(isAbortedStreamError(error), true);
  } finally {
    restore();
  }
});

test("abort：终态回调恰好一次（onAbort，不是 onError）", async () => {
  const restore = stubFetchHanging();
  try {
    let aborts = 0;
    let errors = 0;
    const { abort } = streamZhisheng(CLARIFICATION_BODY, {
      onAbort: () => {
        aborts += 1;
      },
      onError: () => {
        errors += 1;
      },
    });
    await new Promise((r) => setTimeout(r, 10));
    abort();
    abort(); // second abort is a no-op
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(aborts, 1);
    assert.equal(errors, 0);
  } finally {
    restore();
  }
});

test("断流：200 但没有 done 帧 → 可重试错误，而不是永不结束", async () => {
  const restore = stubFetchWithBody(['event: reply\ndata: {"reply":"hi"}\n\n']);
  try {
    const error = await new Promise<StreamError | null>((resolve) => {
      streamZhisheng(CLARIFICATION_BODY, {
        onError: (e) => resolve(e),
        onDone: () => resolve(null),
      });
    });
    assert.ok(error);
    assert.equal(error?.retryable, true);
    assert.match(error?.message ?? "", /中断/);
  } finally {
    restore();
  }
});

test("done：正常结束触发 onDone 且不再报错", async () => {
  const restore = stubFetchWithBody([
    'event: stage\ndata: {"phase":"prepare","label":"准备"}\n\n',
    'event: done\ndata: {"conversationId":"c-9"}\n\n',
  ]);
  try {
    const payload = await new Promise<{ conversationId?: string } | null>((resolve) => {
      streamZhisheng(CLARIFICATION_BODY, {
        onDone: (p) => resolve(p),
        onError: () => resolve(null),
      });
    });
    assert.equal(payload?.conversationId, "c-9");
  } finally {
    restore();
  }
});

test("错误信封：SSE error 携带 code/retryable 时被原样归一化", async () => {
  const restore = stubFetchWithBody([
    'event: error\ndata: {"code":"clarification_processing","message":"处理中","retryable":true}\n\n',
  ]);
  try {
    const error = await new Promise<StreamError | null>((resolve) => {
      streamZhisheng(CLARIFICATION_BODY, { onError: (e) => resolve(e) });
    });
    assert.equal(error?.code, "clarification_processing");
    assert.equal(error?.retryable, true);
    assert.equal(error?.message, "处理中");
  } finally {
    restore();
  }
});

test("错误信封：HTTP 409 + 无 code 的旧 message-only 体仍可读，默认不可重试", async () => {
  const restore = stubFetchError(409, { error: "该卡片已被新主题取代" });
  try {
    const error = await new Promise<StreamError | null>((resolve) => {
      streamZhisheng(CLARIFICATION_BODY, { onError: (e) => resolve(e) });
    });
    assert.equal(error?.message, "该卡片已被新主题取代");
    assert.equal(error?.code, "clarification_conflict"); // 由状态码兜底
    assert.equal(error?.retryable, false);
  } finally {
    restore();
  }
});

test("错误信封：HTTP 500 空体 → 中文兜底文案，不当成可重试的成功", async () => {
  const restore = stubFetchError(500, null);
  try {
    const error = await new Promise<StreamError | null>((resolve) => {
      streamZhisheng(CLARIFICATION_BODY, { onError: (e) => resolve(e) });
    });
    assert.match(error?.message ?? "", /HTTP 500/);
    assert.equal(error?.retryable, false);
  } finally {
    restore();
  }
});

test("parseStreamError：重试性来自 code 的映射，不来自错误文案", () => {
  assert.equal(parseStreamError({ code: "clarification_processing" }, "x").retryable, true);
  assert.equal(parseStreamError({ code: "clarification_superseded" }, "x").retryable, false);
  assert.equal(parseStreamError({ message: "可重试" }, "x").retryable, false);
  // 显式字段优先于 code 映射
  assert.equal(
    parseStreamError({ code: "clarification_failed", retryable: false }, "x").retryable,
    false,
  );
});
