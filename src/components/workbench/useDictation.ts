"use client";

/**
 * A08 — 听写会话 hook（WSS 直连 + PCM 推流 + 5 分钟硬上限）
 *
 * 链路（与 INV-07 §1.1 完全一致）：
 *   POST /api/dictation/sessions {sample_rate, dictation_id}
 *     → {provider:"aws_transcribe", url:"wss://…", expires_at}
 *   → 浏览器直连 `url`，把 PCM 16-bit mono 的 4096 样本帧作为二进制帧上行
 *   → 下行 `{Transcript:{Results:[{IsPartial, Alternatives:[{Transcript}]}]}}`
 *
 * 音频**从不**经过我方 API；本 hook 只负责采集、封帧、解码与状态机。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  FRAME_SAMPLES,
  MAX_DURATION_MS,
  WORKLET_SOURCE,
  composeOverlay,
  float32ToPcm16,
  microphoneConstraints,
  pcm16ToBytes,
  reachedTimeLimit,
  reduceDictation,
  INITIAL_DICTATION_STATE,
  type DictationEvent,
  type DictationState,
  type OverlayModel,
  type StopReason,
} from "./dictation";

type SessionResponse = { provider: string; url: string; expires_at: string };

export type UseDictationOptions = {
  /** composer 现有草稿与光标位置（语音只在光标处插入）。 */
  draft: string;
  caret: number;
  deviceId?: string;
  /** 定稿文本变化时回调，用于外层把 `committed` 并入草稿。 */
  onCommit?: (text: string) => void;
};

export type UseDictationResult = {
  state: DictationState;
  model: OverlayModel;
  progress: number;
  start: () => Promise<void>;
  stop: () => void;
  cancel: () => void;
  reset: () => void;
};

/** 下行解析：兼容上游 `Transcript.Results[]` 与自建网关的同形 JSON。 */
export function parseTranscriptFrame(raw: string): { text: string; isPartial: boolean } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  const results = (parsed as { Transcript?: { Results?: unknown } } | null)?.Transcript?.Results;
  if (!Array.isArray(results)) return null;
  let partial = "";
  const finals: string[] = [];
  for (const result of results) {
    if (!result || typeof result !== "object") continue;
    const entry = result as { IsPartial?: unknown; Alternatives?: unknown };
    const alternatives = Array.isArray(entry.Alternatives) ? entry.Alternatives : [];
    const first = alternatives[0] as { Transcript?: unknown } | undefined;
    const text = typeof first?.Transcript === "string" ? first.Transcript : "";
    if (!text) continue;
    if (entry.IsPartial === true) partial = text;
    else finals.push(text);
  }
  if (finals.length > 0) return { text: finals.join(" "), isPartial: false };
  if (partial) return { text: partial, isPartial: true };
  return null;
}

export function useDictation(options: UseDictationOptions): UseDictationResult {
  const [state, setState] = useState<DictationState>(INITIAL_DICTATION_STATE);
  const dispatch = useCallback((event: DictationEvent) => setState((previous) => reduceDictation(previous, event)), []);

  const socketRef = useRef<WebSocket | null>(null);
  const contextRef = useRef<AudioContext | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const nodeRef = useRef<AudioWorkletNode | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const startedAtRef = useRef<number>(0);
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const limitRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const teardown = useCallback(() => {
    if (tickRef.current) { clearInterval(tickRef.current); tickRef.current = null; }
    if (limitRef.current) { clearTimeout(limitRef.current); limitRef.current = null; }
    nodeRef.current?.port.close();
    nodeRef.current?.disconnect();
    nodeRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    void contextRef.current?.close().catch(() => undefined);
    contextRef.current = null;
    if (workletUrlRef.current) { URL.revokeObjectURL(workletUrlRef.current); workletUrlRef.current = null; }
    if (socketRef.current) {
      socketRef.current.onclose = null;
      socketRef.current.onerror = null;
      socketRef.current.onmessage = null;
      try { socketRef.current.close(); } catch { /* 已关闭 */ }
      socketRef.current = null;
    }
  }, []);

  useEffect(() => teardown, [teardown]);

  const stopWith = useCallback((reason: StopReason) => {
    if (tickRef.current) { clearInterval(tickRef.current); tickRef.current = null; }
    if (limitRef.current) { clearTimeout(limitRef.current); limitRef.current = null; }
    dispatch({ type: "stop", reason });
    // 先让已在途的 final 落地，再收尾（300ms 足够网关把最后一个 result 推完）。
    setTimeout(() => {
      teardown();
      dispatch({ type: "finished" });
    }, 300);
  }, [dispatch, teardown]);

  const start = useCallback(async () => {
    dispatch({ type: "start" });
    try {
      const stream = await navigator.mediaDevices.getUserMedia(microphoneConstraints(options.deviceId));
      streamRef.current = stream;
      const context = new AudioContext();
      contextRef.current = context;

      // 用 Blob URL 加载内联 worklet（避免额外静态文件与打包配置）。
      const blob = new Blob([WORKLET_SOURCE], { type: "application/javascript" });
      const workletUrl = URL.createObjectURL(blob);
      workletUrlRef.current = workletUrl;
      await context.audioWorklet.addModule(workletUrl);

      const response = await fetch("/api/dictation/sessions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sample_rate: Math.round(context.sampleRate), dictation_id: crypto.randomUUID() }),
      });
      if (!response.ok) throw new Error(`session_${response.status}`);
      const session = (await response.json()) as SessionResponse;
      if (!session.url.startsWith("wss://")) throw new Error("session_not_wss");

      const socket = new WebSocket(session.url);
      socket.binaryType = "arraybuffer";
      socketRef.current = socket;
      socket.onmessage = (message: MessageEvent<string | ArrayBuffer>) => {
        const text = typeof message.data === "string" ? message.data : new TextDecoder().decode(message.data);
        const parsed = parseTranscriptFrame(text);
        if (parsed) dispatch({ type: "transcript", text: parsed.text, isPartial: parsed.isPartial });
      };
      socket.onerror = () => dispatch({ type: "fail", error: "connection_failed" });
      socket.onclose = () => {
        if (nodeRef.current) dispatch({ type: "stop", reason: "failed" });
      };
      await new Promise<void>((resolve, reject) => {
        socket.onopen = () => resolve();
        setTimeout(() => reject(new Error("connection_timeout")), 10_000);
      });

      const node = new AudioWorkletNode(context, "dictation-capture");
      nodeRef.current = node;
      node.port.onmessage = (message: MessageEvent<Float32Array>) => {
        if (socket.readyState !== WebSocket.OPEN) return;
        const frame = message.data;
        if (!frame || frame.length !== FRAME_SAMPLES) return;
        socket.send(pcm16ToBytes(float32ToPcm16(frame)));
      };
      const source = context.createMediaStreamSource(stream);
      source.connect(node);
      // 不连 destination：听写不需要回放自己的麦克风。

      dispatch({ type: "connected" });
      startedAtRef.current = performance.now();
      tickRef.current = setInterval(() => {
        const elapsed = performance.now() - startedAtRef.current;
        dispatch({ type: "tick", elapsedMs: elapsed });
        if (reachedTimeLimit(elapsed)) stopWith("time_limit");
      }, 250);
      // 双保险：即使 interval 被节流（后台标签页），setTimeout 仍会按 5 分钟兜底。
      limitRef.current = setTimeout(() => stopWith("time_limit"), MAX_DURATION_MS);
    } catch (error) {
      teardown();
      dispatch({ type: "fail", error: error instanceof Error ? error.message : "dictation_failed" });
    }
  }, [dispatch, options.deviceId, stopWith, teardown]);

  const stop = useCallback(() => stopWith("user"), [stopWith]);
  const cancel = useCallback(() => { stopWith("cancelled"); dispatch({ type: "reset" }); }, [dispatch, stopWith]);
  const reset = useCallback(() => { teardown(); dispatch({ type: "reset" }); }, [dispatch, teardown]);

  const model = useMemo(
    () => composeOverlay(options.draft, options.caret, state.slots),
    [options.caret, options.draft, state.slots],
  );
  const progress = Math.min(1, state.elapsedMs / MAX_DURATION_MS);

  return { state, model, progress, start, stop, cancel, reset };
}
