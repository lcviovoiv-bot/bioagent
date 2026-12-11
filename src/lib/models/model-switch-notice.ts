/**
 * 模型切换提示的状态机 —— 逐条照抄 biomni 客户端 `modelSwitch` 的 reducer。
 *
 * 站点上的这段逻辑是一个 **会话级** 状态机，不是"每条消息挂一个提示"：
 *
 *   latest      最近一次收到的降级事实
 *   dismissed   用户点过关闭的那一条（存的是对象本身，不是 id）
 *   currentRun  本轮运行内的降级事实
 *
 * 提示是否显示只看一个不等式：`latest !== dismissed`。所以：
 *   - 关闭只是"这条不再显示"，不写 localStorage、不落库、刷新即忘；
 *   - 再来一次新的降级（新的对象）会重新显示，因为 `latest` 换人了；
 *   - `runStarted` 会把 **turn 档** 的 `latest` 清掉（这一轮结束了），
 *     session 档保留（"余下部分由它继续"本来就是跨轮有效）；
 *   - `cleared` 是用户自己换模型时调用 —— 换了模型就不该再提示"被换过"。
 *
 * 为什么把 `dismissed` 存成对象而不是 id：站点原实现就是这么写的，
 * 用对象比较能天然处理"同一条被重复收到"（引用相等）与"新的一条同文案"
 * （引用不等，应当重新提示）两种情形，不需要额外造一个 id 字段。
 */

import type { ModelSwitchInfo } from "@/lib/agent/chat-message-view";

export type ModelSwitchState = {
  latest: ModelSwitchInfo | null;
  dismissed: ModelSwitchInfo | null;
  currentRun: ModelSwitchInfo | null;
};

export const INITIAL_MODEL_SWITCH_STATE: ModelSwitchState = {
  latest: null,
  dismissed: null,
  currentRun: null,
};

export type ModelSwitchAction =
  /** 收到一条降级事实（SSE 的 `model_switched`，本仓由消息 payload 带回）。 */
  | { type: "received"; modelSwitch: ModelSwitchInfo }
  /** 新一轮开始：turn 档的提示到此为止，session 档继续有效。 */
  | { type: "runStarted" }
  /** 用户点了关闭。 */
  | { type: "noticeDismissed" }
  /** 用户自己换了模型。 */
  | { type: "cleared" }
  /** 换任务/卸载。 */
  | { type: "reset" }
  /**
   * 会话重读结束。站点用它在"重新拉一遍会话"之后决定旧的提示还算不算数：
   * 如果重读前后 `latest` 是同一个对象、它是 session 档、且会话本身没有存下
   * 降级模型名，就说明这条提示已经没有依据了，清掉。
   */
  | {
      type: "rereadFinished";
      startedWith: ModelSwitchState;
      savedFallbackName: string | null;
    };

export function modelSwitchReducer(
  state: ModelSwitchState,
  action: ModelSwitchAction,
): ModelSwitchState {
  switch (action.type) {
    case "received":
      return { ...state, latest: action.modelSwitch, currentRun: action.modelSwitch };
    case "runStarted":
      return { ...state, latest: state.latest?.scope === "session" ? state.latest : null };
    case "noticeDismissed":
      return { ...state, dismissed: state.latest };
    case "cleared":
      return { ...state, latest: null, currentRun: null };
    case "reset":
      return INITIAL_MODEL_SWITCH_STATE;
    case "rereadFinished": {
      const { startedWith, savedFallbackName } = action;
      const stale =
        state.latest === startedWith.latest
        && state.latest?.scope === "session"
        && !savedFallbackName;
      return {
        ...state,
        latest: stale ? null : state.latest,
        currentRun: state.currentRun === startedWith.currentRun ? null : state.currentRun,
      };
    }
    default:
      return state;
  }
}

/** 该不该显示提示条 —— 站点原式：`latest !== dismissed ? latest : null`。 */
export function modelSwitchNotice(state: ModelSwitchState): ModelSwitchInfo | null {
  return state.latest !== state.dismissed ? state.latest : null;
}
