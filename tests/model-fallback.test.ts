import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  classifySwitchReason,
  decideFallback,
  fallbackCandidates,
  MODEL_SWITCH_REASONS,
  pickFallbackModel,
  switchNotice,
} from "../src/lib/models/fallback";

/**
 * 四类降级归因。这是 biomni `modelSwitch` 的语义，本仓此前完全没有：
 * 模型失败就是这一轮失败，既不换模型，也不告诉用户为什么。
 *
 * 关键约束（写测试时最容易漏的）：
 *   1. 归不进四类的问题**不能**降级 —— 凭据错、模型不存在换谁都修不好；
 *   2. `pickFallbackModel` 永远排除当前模型 —— 否则"降级"退化成"原地重试"；
 *   3. 归因顺序从具体到笼统：上下文超限常被误报成 400，必须比容量先判；
 *   4. `disable_fallbacks` 打开时一律不降级，与 `FallbackDisabledError` 一致。
 */
describe("模型降级归因", () => {
  it("把上下文超限和容量不足分开，不混为一类", () => {
    // 400 + 超限关键词：这是上下文，不是"服务不可用"
    assert.equal(
      classifySwitchReason({ status: 400, body: "This model's maximum context length is 200000 tokens" }),
      "context",
    );
    // 413 单独也算上下文
    assert.equal(classifySwitchReason({ status: 413, body: "" }), "context");
    // 429 是容量
    assert.equal(classifySwitchReason({ status: 429, body: "rate limit reached" }), "capacity");
    assert.equal(classifySwitchReason({ status: 503, body: "" }), "capacity");
    assert.equal(classifySwitchReason({ status: 529, body: "overloaded" }), "capacity");
  });

  it("上游 200 但拒答算 safety，且优先于其它关键词", () => {
    assert.equal(classifySwitchReason({ status: 200, finishReason: "content_filter" }), "safety");
    assert.equal(classifySwitchReason({ status: 200, finishReason: "safety" }), "safety");
    assert.equal(classifySwitchReason({ body: "the model declined to answer" }), "safety");
    // 同时出现 capacity 关键词时，safety 仍然胜出（拒答是明确语义）
    assert.equal(
      classifySwitchReason({ status: 200, finishReason: "content_filter", body: "capacity" }),
      "safety",
    );
  });

  it("结构缺失算 unusable_response", () => {
    assert.equal(classifySwitchReason({ code: "agent_model_response_invalid" }), "unusable_response");
    assert.equal(
      classifySwitchReason({ expectsToolCall: true, producedToolCall: false }),
      "unusable_response",
    );
    assert.equal(classifySwitchReason({ content: "   " }), "unusable_response");
  });

  it("归不进四类就返回 null —— 不允许降级", () => {
    assert.equal(classifySwitchReason({ status: 401, body: "invalid api key" }), null);
    assert.equal(classifySwitchReason({ status: 404, body: "model not found" }), null);
    assert.equal(classifySwitchReason({ code: "agent_model_request_aborted" }), null);
    assert.equal(classifySwitchReason({ content: "正常回答" }), null);
    assert.equal(classifySwitchReason({}), null);
  });
});

describe("降级候选选择", () => {
  it("永远排除当前模型，避免原地重试", () => {
    assert.equal(pickFallbackModel("a", ["a", "b", "c"]), "b");
    assert.equal(pickFallbackModel("a", ["a"]), null);
    assert.equal(pickFallbackModel("a", []), null);
  });

  it("忽略空串与首尾空白", () => {
    assert.equal(pickFallbackModel("a", ["  ", " b "]), "b");
    assert.equal(pickFallbackModel(" a ", ["a"]), null);
  });

  it("显式候选优先，其次才是四档已配置的模型", () => {
    assert.deepEqual(
      fallbackCandidates({ BIOAGENT_MODEL_FALLBACKS: "x, y ,x", BIOAGENT_MODEL_STANDARD: "s" }),
      ["x", "y"],
    );
    assert.deepEqual(
      fallbackCandidates({ BIOAGENT_MODEL_STANDARD: "s", BIOAGENT_MODEL_FAST: "f", BIOAGENT_MODEL_MAX: "m" }),
      ["s", "f", "m"],
    );
    // 一个都没配就是空 —— 调用方据此判定"没有候选可换"
    assert.deepEqual(fallbackCandidates({}), []);
  });
});

describe("降级提示文案", () => {
  it("四类各有各的说法，不共用一句含糊的『已切换』", () => {
    const zh = MODEL_SWITCH_REASONS.map((reason) => switchNotice(reason, "A", "B").zh);
    assert.equal(new Set(zh).size, 4, "四类文案必须互不相同");
    for (const text of zh) assert.match(text, /A/);
    for (const text of zh) assert.match(text, /B/);
  });

  it("session 档说的是『本次任务余下部分』，不是『重试这一条』", () => {
    const session = switchNotice("capacity", "A", "B", "session");
    assert.match(session.zh, /余下部分/);
    assert.match(session.en, /rest of this task/);
    const turn = switchNotice("capacity", "A", "B", "turn");
    assert.match(turn.zh, /这一轮/);
    assert.match(turn.en, /this turn/);
  });

  it("code 稳定可枚举，前端可据此选样式", () => {
    for (const reason of MODEL_SWITCH_REASONS) {
      assert.match(switchNotice(reason, "A", "B").code, /^model_switch_/);
    }
  });
});

describe("降级决策", () => {
  it("归因 + 选模 + 提示一次给全", () => {
    const decision = decideFallback({
      signal: { status: 429 },
      current: "primary",
      candidates: ["primary", "backup"],
    });
    assert.equal(decision.ok, true);
    if (!decision.ok) return;
    assert.equal(decision.model, "backup");
    assert.equal(decision.notice.reason, "capacity");
    assert.equal(decision.notice.scope, "session");
  });

  it("disable_fallbacks 打开时一律不降级", () => {
    const decision = decideFallback({
      signal: { status: 429 },
      current: "primary",
      candidates: ["backup"],
      fallbacksDisabled: true,
    });
    assert.equal(decision.ok, false);
    if (decision.ok) return;
    assert.equal(decision.reason, "no_classification");
  });

  it("归因不出来时不动手，交给原有失败路径", () => {
    const decision = decideFallback({
      signal: { status: 401, body: "invalid api key" },
      current: "primary",
      candidates: ["backup"],
    });
    assert.equal(decision.ok, false);
    if (decision.ok) return;
    assert.equal(decision.reason, "no_classification");
  });

  it("没有候选时明确报 no_candidate，而不是假装换了模型", () => {
    const decision = decideFallback({
      signal: { status: 429 },
      current: "primary",
      candidates: ["primary"],
    });
    assert.equal(decision.ok, false);
    if (decision.ok) return;
    assert.equal(decision.reason, "no_candidate");
  });
});
