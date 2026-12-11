import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  INITIAL_MODEL_SWITCH_STATE,
  modelSwitchNotice,
  modelSwitchReducer,
  type ModelSwitchState,
} from "../src/lib/models/model-switch-notice";
import type { ModelSwitchInfo } from "../src/lib/agent/chat-message-view";

/**
 * 模型切换提示的状态机 —— 对齐 biomni 客户端 `modelSwitch` reducer 的六条迁移。
 *
 * 这里守的是**提示什么时候出现、什么时候该消失**，因为这一层最容易出问题：
 * 关掉之后又被自动重拉弹回来、或者上一轮 turn 档的提示赖着不走。
 */

const info = (over: Partial<ModelSwitchInfo> = {}): ModelSwitchInfo => ({
  reason: "capacity",
  from: "m-a",
  to: "m-b",
  scope: "session",
  code: null,
  ...over,
});

const run = (actions: Parameters<typeof modelSwitchReducer>[1][], from = INITIAL_MODEL_SWITCH_STATE) =>
  actions.reduce(modelSwitchReducer, from);

describe("modelSwitchReducer", () => {
  it("received：latest 与 currentRun 同时指向新事实", () => {
    const one = info();
    const state = run([{ type: "received", modelSwitch: one }]);
    assert.equal(state.latest, one);
    assert.equal(state.currentRun, one);
  });

  it("noticeDismissed：把 dismissed 记成当前 latest，提示随即消失", () => {
    const one = info();
    const state = run([{ type: "received", modelSwitch: one }, { type: "noticeDismissed" }]);
    assert.equal(state.dismissed, one);
    assert.equal(modelSwitchNotice(state), null);
  });

  it("再来一条新的降级：即便文案一样也重新提示（比的是对象，不是内容）", () => {
    const first = info();
    const second = info();
    const state = run([
      { type: "received", modelSwitch: first },
      { type: "noticeDismissed" },
      { type: "received", modelSwitch: second },
    ]);
    assert.equal(modelSwitchNotice(state), second);
  });

  it("runStarted：turn 档清掉，session 档留着", () => {
    const turn = run([{ type: "received", modelSwitch: info({ scope: "turn" }) }, { type: "runStarted" }]);
    assert.equal(turn.latest, null);
    assert.equal(modelSwitchNotice(turn), null);

    const session = run([{ type: "received", modelSwitch: info({ scope: "session" }) }, { type: "runStarted" }]);
    assert.equal(session.latest?.scope, "session");
    assert.equal(modelSwitchNotice(session)?.scope, "session");
  });

  it("cleared：用户自己换了模型，提示与 currentRun 一起清空", () => {
    const state = run([{ type: "received", modelSwitch: info() }, { type: "cleared" }]);
    assert.equal(state.latest, null);
    assert.equal(state.currentRun, null);
    assert.equal(modelSwitchNotice(state), null);
  });

  it("reset：回到初始态（换任务）", () => {
    const state = run([{ type: "received", modelSwitch: info() }, { type: "reset" }]);
    assert.deepEqual(state, INITIAL_MODEL_SWITCH_STATE);
  });

  it("rereadFinished：重读后没依据的 session 提示被清掉", () => {
    const one = info({ scope: "session" });
    const before: ModelSwitchState = { latest: one, dismissed: null, currentRun: one };
    const state = modelSwitchReducer(before, {
      type: "rereadFinished",
      startedWith: before,
      savedFallbackName: null,
    });
    assert.equal(state.latest, null);
    assert.equal(state.currentRun, null);
  });

  it("rereadFinished：会话里存下了降级模型名，就说明提示仍有依据", () => {
    const one = info({ scope: "session" });
    const before: ModelSwitchState = { latest: one, dismissed: null, currentRun: one };
    const state = modelSwitchReducer(before, {
      type: "rereadFinished",
      startedWith: before,
      savedFallbackName: "m-b",
    });
    assert.equal(state.latest, one);
  });

  it("初始态不显示任何提示", () => {
    assert.equal(modelSwitchNotice(INITIAL_MODEL_SWITCH_STATE), null);
  });
});
