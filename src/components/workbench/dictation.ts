/**
 * A08 — 听写前端纯逻辑（不依赖 DOM，可被 node 单测直接 import）
 *
 * 对齐 INV-07 §1.1 的三处硬事实：
 *  1. 采集 = **PCM 16-bit mono**，`AudioWorklet` 固定 `Float32Array(4096)` 满即发；
 *     转换公式逐字沿用上游：`a < 0 ? 32768 * a : 32767 * a`。
 *  2. 单次录音**硬上限 5 分钟**，到点以 `time_limit` 停止（不是"建议"）。
 *  3. 回填 = **覆盖层 + 双槽位**：`draft.before + committed + partial + draft.after`，
 *     光标独立渲染。绝不写 textarea.value——那会毁掉中文 IME 组合串与撤销栈。
 */

/** 与服务端 `DICTATION_FRAME_SAMPLES` 必须一致（有单测守着）。 */
export const FRAME_SAMPLES = 4096;
/** 5 分钟硬上限。 */
export const MAX_DURATION_MS = 300_000;
/** 提前 1s 触发，避免最后一帧与 stop 事件竞态。 */
export const STOP_GUARD_MS = 1_000;

export const STOP_REASONS = ["user", "time_limit", "cancelled", "failed"] as const;
export type StopReason = (typeof STOP_REASONS)[number];

export type DictationOutcome = "completed" | "cancelled" | "failed";
export type DictationStatus = "idle" | "starting" | "listening" | "transcribing";

export const WORKLET_SOURCE = `
class DictationCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.buffer = new Float32Array(4096);
    this.length = 0;
  }
  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel) return true;
    for (let i = 0; i < channel.length; i += 1) {
      this.buffer[this.length] = channel[i];
      this.length += 1;
      if (this.length === this.buffer.length) {
        const frame = this.buffer;
        this.port.postMessage(frame, [frame.buffer]);
        this.buffer = new Float32Array(4096);
        this.length = 0;
      }
    }
    return true;
  }
}
registerProcessor("dictation-capture", DictationCaptureProcessor);
`;

/**
 * Float32 [-1,1] → Int16 PCM。上游公式逐字照抄，并做最后的硬钳位：
 * 浮点误差可能给出 1.0000001，`32767 * 1.0000001` 会溢出成负值。
 */
export function float32ToPcm16(frame: Float32Array): Int16Array {
  const out = new Int16Array(frame.length);
  for (let index = 0; index < frame.length; index += 1) {
    const sample = frame[index];
    const scaled = sample < 0 ? 32768 * sample : 32767 * sample;
    out[index] = scaled > 32767 ? 32767 : scaled < -32768 ? -32768 : Math.round(scaled);
  }
  return out;
}

/**
 * Int16 → 小端字节流（AWS Transcribe `AudioEvent` 的 body 就是裸 PCM 字节）。
 * 手写而不是用 Buffer：浏览器主线程没有 Buffer。
 */
export function pcm16ToBytes(pcm: Int16Array): Uint8Array {
  const bytes = new Uint8Array(pcm.length * 2);
  for (let index = 0; index < pcm.length; index += 1) {
    const value = pcm[index];
    bytes[index * 2] = value & 0xff;
    bytes[index * 2 + 1] = (value >> 8) & 0xff;
  }
  return bytes;
}

/** 一帧的时长（ms），用于 5 分钟预算与进度条。 */
export function frameDurationMs(sampleRate: number): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return 0;
  return (FRAME_SAMPLES / sampleRate) * 1000;
}

/** 5 分钟上限对应的帧数（向上取整，保证不会提前截断最后一帧）。 */
export function framesForLimit(sampleRate: number): number {
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return Infinity;
  return Math.ceil((MAX_DURATION_MS / 1000) * (sampleRate / FRAME_SAMPLES));
}

/** 到达上限？`elapsedMs` 由采集侧用 `performance.now()` 差值传入（可注入便于测试）。 */
export function reachedTimeLimit(elapsedMs: number): boolean {
  return elapsedMs >= MAX_DURATION_MS - STOP_GUARD_MS;
}

// ---------------------------------------------------------------------------
// 双槽位覆盖层
// ---------------------------------------------------------------------------

export type DictationSlots = { committed: string; partial: string };

export type OverlayModel = {
  before: string;
  committed: string;
  partial: string;
  after: string;
  /** 光标在 before+committed 之后的绝对位置（相对整段拼接文本）。 */
  caret: number;
};

/**
 * 把"草稿 + 双槽位"切成四段供覆盖层渲染。
 *
 * `draft` 是 composer 现有文本，`caret` 是用户光标（字符偏移）。
 * 语音只在**光标处**插入：光标前的文本保持不变、后面的文本顺延，
 * 因此 `after` 永远不会被 committed 覆盖（这是上游刻意保留 draft.before/after 的原因）。
 */
export function composeOverlay(draft: string, caret: number, slots: DictationSlots): OverlayModel {
  const text = typeof draft === "string" ? draft : "";
  const position = Math.max(0, Math.min(Number.isFinite(caret) ? Math.trunc(caret) : text.length, text.length));
  return {
    before: text.slice(0, position),
    committed: slots.committed,
    partial: slots.partial,
    after: text.slice(position),
    caret: position + slots.committed.length,
  };
}

/** 一句话定稿：`committed` 追加，`partial` 清空。 */
export function commitPartial(slots: DictationSlots, finalText: string): DictationSlots {
  const final = typeof finalText === "string" ? finalText : "";
  if (final.length === 0) return { committed: slots.committed, partial: "" };
  const separator = slots.committed.length > 0 && !/\s$/.test(slots.committed) ? " " : "";
  return { committed: `${slots.committed}${separator}${final}`, partial: "" };
}

/** 覆盖层最终回填成文本（提交给 composer 的唯一入口）。 */
export function materializeOverlay(model: OverlayModel): { text: string; caret: number } {
  return {
    text: `${model.before}${model.committed}${model.after}`,
    caret: model.caret,
  };
}

// ---------------------------------------------------------------------------
// 状态机
// ---------------------------------------------------------------------------

export type DictationState = {
  status: DictationStatus;
  slots: DictationSlots;
  stopReason: StopReason | null;
  elapsedMs: number;
  error: string | null;
};

export const INITIAL_DICTATION_STATE: DictationState = {
  status: "idle",
  slots: { committed: "", partial: "" },
  stopReason: null,
  elapsedMs: 0,
  error: null,
};

export type DictationEvent =
  | { type: "start" }
  | { type: "connected" }
  | { type: "transcript"; text: string; isPartial: boolean }
  | { type: "tick"; elapsedMs: number }
  | { type: "stop"; reason: StopReason }
  | { type: "finished" }
  | { type: "fail"; error: string }
  | { type: "reset" };

/**
 * 单一 reducer：所有状态跃迁都走这里，保证
 *  - `time_limit` 之后不可能再接收 partial（防止 5 分钟上限被后续帧绕过）；
 *  - 失败/取消把 partial 丢弃而不是留在覆盖层里（否则用户会看到"幽灵文本"）。
 */
export function reduceDictation(state: DictationState, event: DictationEvent): DictationState {
  switch (event.type) {
    case "start":
      return state.status === "idle" ? { ...INITIAL_DICTATION_STATE, status: "starting" } : state;
    case "connected":
      return state.status === "starting" ? { ...state, status: "listening" } : state;
    case "transcript": {
      if (state.status !== "listening") return state;
      if (event.isPartial) return { ...state, slots: { ...state.slots, partial: event.text } };
      return { ...state, slots: commitPartial(state.slots, event.text) };
    }
    case "tick":
      if (state.status !== "listening") return state;
      return { ...state, elapsedMs: Math.max(state.elapsedMs, event.elapsedMs) };
    case "stop": {
      if (state.status !== "listening" && state.status !== "starting") return state;
      return {
        ...state,
        status: "transcribing",
        stopReason: event.reason,
        slots: event.reason === "user" || event.reason === "time_limit"
          ? state.slots
          : { committed: state.slots.committed, partial: "" },
      };
    }
    case "finished":
      return state.status === "transcribing"
        ? { ...state, status: "idle", slots: { committed: state.slots.committed, partial: "" } }
        : state;
    case "fail":
      return { ...state, status: "idle", slots: { committed: "", partial: "" }, error: event.error };
    case "reset":
      return { ...INITIAL_DICTATION_STATE };
    default:
      return state;
  }
}

/** 遥测 outcome：停止原因 → 上游 `dictation_ended` 的三态。 */
export function outcomeFor(stopReason: StopReason | null): DictationOutcome {
  if (stopReason === "time_limit" || stopReason === "user") return "completed";
  if (stopReason === "cancelled") return "cancelled";
  return "failed";
}

/** 麦克风约束（单声道 + 回声消除 + 降噪，与上游同参数）。 */
export function microphoneConstraints(deviceId?: string): MediaStreamConstraints {
  return {
    audio: {
      channelCount: 1,
      echoCancellation: true,
      noiseSuppression: true,
      ...(deviceId ? { deviceId: { ideal: deviceId } } : {}),
    },
  };
}

/** 上行帧封装（AWS Transcribe `AudioEvent`；仅用于自建网关实现参考/测试断言）。 */
export function audioEventHeaders(): Record<string, { type: string; value: string }> {
  return {
    ":message-type": { type: "string", value: "event" },
    ":event-type": { type: "string", value: "AudioEvent" },
    ":content-type": { type: "string", value: "application/octet-stream" },
  };
}
