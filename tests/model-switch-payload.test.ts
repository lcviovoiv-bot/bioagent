import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { messageModelSwitch } from "../src/lib/agent/chat-message-view";

/**
 * 降级提示的读取契约。
 *
 * 后端只往 payload 写事实（reason / from / to / scope / code），文案在前端取
 * `modelSwitch.*` 词条。所以这里守的是**读取端的宽容度**：旧行没有这个键、
 * 字段类型不对、模型名缺失，都不能让界面崩，也不能凭空编一条提示。
 */

const payload = (value: unknown) => JSON.stringify({ modelSwitch: value });

describe("messageModelSwitch", () => {
  it("正常轮次读得出来", () => {
    const info = messageModelSwitch(
      payload({ reason: "capacity", from: "m-a", to: "m-b", scope: "session", code: "model_switch_capacity" }),
    );
    assert.deepEqual(info, {
      reason: "capacity",
      from: "m-a",
      to: "m-b",
      scope: "session",
      code: "model_switch_capacity",
    });
  });

  it("旧行 / 无降级的轮次一律 null，不编提示", () => {
    assert.equal(messageModelSwitch(null), null);
    assert.equal(messageModelSwitch("{}"), null);
    assert.equal(messageModelSwitch(JSON.stringify({ cards: [] })), null);
    assert.equal(messageModelSwitch(payload(null)), null);
    assert.equal(messageModelSwitch(payload("model_switch")), null);
    assert.equal(messageModelSwitch(payload([1, 2])), null);
  });

  it("缺 from / to 就不渲染 —— 没有模型名的提示没有信息量", () => {
    assert.equal(messageModelSwitch(payload({ reason: "capacity", from: "", to: "m-b" })), null);
    assert.equal(messageModelSwitch(payload({ reason: "capacity", from: "m-a" })), null);
  });

  it("未知 reason 落到 other，不把原始值漏到界面", () => {
    const info = messageModelSwitch(payload({ reason: "quota_exhausted", from: "a", to: "b", scope: "session" }));
    assert.equal(info?.reason, "other");
  });

  it("四类驼峰 reason 原样透传（与 biomni 键名一致）", () => {
    for (const reason of ["capacity", "context", "safety", "unusableResponse"] as const) {
      assert.equal(messageModelSwitch(payload({ reason, from: "a", to: "b", scope: "session" }))?.reason, reason);
    }
  });

  it("scope 走严格白名单：只有 turn / session 才算数，缺省或其它值整条丢弃", () => {
    // 站点原判据：`"turn"===scope||"session"===scope` 之外一律返回 null。
    // 给缺省值会造出一句"余下部分由它继续"，而事实可能只是这一轮换过模型。
    assert.equal(messageModelSwitch(payload({ reason: "context", from: "a", to: "b", scope: "turn" }))?.scope, "turn");
    assert.equal(messageModelSwitch(payload({ reason: "context", from: "a", to: "b", scope: "session" }))?.scope, "session");
    assert.equal(messageModelSwitch(payload({ reason: "context", from: "a", to: "b", scope: "step" })), null);
    assert.equal(messageModelSwitch(payload({ reason: "context", from: "a", to: "b" })), null);
  });

  it("坏 payload 不抛", () => {
    assert.equal(messageModelSwitch("{not json"), null);
    assert.equal(messageModelSwitch("[]"), null);
  });
});
