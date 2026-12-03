/**
 * A08 — WSS 听写契约 / 5 分钟上限 / 双槽位覆盖层（纯单测，无需 DB）
 *
 * 断言的是 INV-07 §1.1 的**可执行**部分：
 *  - 会话请求体只允许 `{sample_rate, dictation_id}`，多一个字段即失败；
 *  - 响应体必须是 `{provider:"aws_transcribe", url:"wss://…", expires_at}`；
 *  - 采集是 PCM 16-bit mono、4096 样本/帧；
 *  - 单次录音 5 分钟硬上限，停止原因 `time_limit`；
 *  - 覆盖层是 `before + committed + partial + caret + after`（不碰 textarea.value）。
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import {
  DICTATION_FRAME_SAMPLES,
  DICTATION_MAX_SESSION_SECONDS,
  dictationLanguagesResponse,
  dictationSessionRequest,
  dictationSessionResponse,
  normalizeLanguages,
  DICTATION_LANGUAGE_CATALOG,
} from "../../src/app/api/dictation/_lib/contract";
import {
  DictationError,
  amzDate,
  dictationTtlSeconds,
  mintDictationSession,
  presignTranscribeStreaming,
  signRelayUrl,
} from "../../src/app/api/dictation/_lib/session";
import { allowDictationMint, resetDictationMintLimiter } from "../../src/app/api/dictation/_lib/limits";
import {
  FRAME_SAMPLES,
  MAX_DURATION_MS,
  STOP_GUARD_MS,
  WORKLET_SOURCE,
  commitPartial,
  composeOverlay,
  float32ToPcm16,
  frameDurationMs,
  framesForLimit,
  materializeOverlay,
  microphoneConstraints,
  outcomeFor,
  pcm16ToBytes,
  reachedTimeLimit,
  reduceDictation,
  INITIAL_DICTATION_STATE,
} from "../../src/components/workbench/dictation";

const FIXED_NOW = new Date("2026-11-30T12:00:00.000Z");

function withEnv(overrides: Record<string, string | undefined>, run: () => void | Promise<void>) {
  const saved = new Map<string, string | undefined>();
  for (const key of Object.keys(overrides)) {
    saved.set(key, process.env[key]);
    if (overrides[key] === undefined) delete process.env[key];
    else process.env[key] = overrides[key];
  }
  const restore = () => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  return Promise.resolve()
    .then(run)
    .finally(restore);
}

test("session request accepts exactly {sample_rate, dictation_id} and rejects everything else", () => {
  const dictationId = "3f2504e0-4f89-11d3-9a0c-0305e82c3301";
  assert.equal(dictationSessionRequest.safeParse({ sample_rate: 48000, dictation_id: dictationId }).success, true);
  // 多一个字段（哪怕看起来无害）
  assert.equal(dictationSessionRequest.safeParse({ sample_rate: 48000, dictation_id: dictationId, audio: "x" }).success, false);
  assert.equal(dictationSessionRequest.safeParse({ sample_rate: 48000, dictation_id: dictationId, format: "opus" }).success, false);
  // 少的字段
  assert.equal(dictationSessionRequest.safeParse({ dictation_id: dictationId }).success, false);
  // 非法采样率/非 uuid
  assert.equal(dictationSessionRequest.safeParse({ sample_rate: 1, dictation_id: dictationId }).success, false);
  assert.equal(dictationSessionRequest.safeParse({ sample_rate: 48.5, dictation_id: dictationId }).success, false);
  assert.equal(dictationSessionRequest.safeParse({ sample_rate: 48000, dictation_id: "not-a-uuid" }).success, false);
});

test("session response requires provider=aws_transcribe and a wss:// url", () => {
  const valid = { provider: "aws_transcribe", url: "wss://example.com/stream?x=1", expires_at: FIXED_NOW.toISOString() };
  assert.equal(dictationSessionResponse.safeParse(valid).success, true);
  assert.equal(dictationSessionResponse.safeParse({ ...valid, url: "https://example.com" }).success, false);
  assert.equal(dictationSessionResponse.safeParse({ ...valid, url: "ws://example.com" }).success, false);
  assert.equal(dictationSessionResponse.safeParse({ ...valid, provider: "whisper" }).success, false);
  assert.equal(dictationSessionResponse.safeParse({ ...valid, expires_at: "not-a-date" }).success, false);
  assert.equal(dictationSessionResponse.safeParse({ ...valid, extra: 1 }).success, false);
});

test("SigV4 presign is deterministic and targets the transcribe streaming endpoint", () => {
  const input = {
    region: "us-east-1",
    accessKeyId: "AKIAIOSFODNN7EXAMPLE",
    secretAccessKey: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    sampleRate: 48000,
    languageCode: "zh-CN",
    expiresIn: 300,
    now: FIXED_NOW,
  };
  const url = presignTranscribeStreaming(input);
  const repeat = presignTranscribeStreaming(input);
  assert.equal(url, repeat, "presign must be pure (same inputs → same signature)");
  assert.match(url, /^wss:\/\/transcribestreaming\.us-east-1\.amazonaws\.com:8443\/stream\?/);
  assert.match(url, /language-code=zh-CN/);
  assert.match(url, /media-encoding=pcm/);
  assert.match(url, /sample-rate=48000/);
  assert.match(url, /X-Amz-Algorithm=AWS4-HMAC-SHA256/);
  assert.match(url, /X-Amz-Expires=300/);
  assert.match(url, /X-Amz-SignedHeaders=host/);
  assert.match(url, /X-Amz-Signature=[0-9a-f]{64}$/);
  assert.equal(amzDate(FIXED_NOW), "20261130T120000Z");
});

test("mint uses AWS credentials when present and caps TTL at 5 minutes", async () => {
  await withEnv({
    AWS_ACCESS_KEY_ID: "AKIAIOSFODNN7EXAMPLE",
    AWS_SECRET_ACCESS_KEY: "wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY",
    AWS_SESSION_TOKEN: undefined,
    AWS_REGION: undefined,
    BIOMNI_DICTATION_AWS_REGION: "us-east-1",
    BIOMNI_DICTATION_WSS_BASE: undefined,
    BIOMNI_DICTATION_TTL_SECONDS: "900", // 想放宽 → 必须被夹到 300
  }, () => {
    assert.equal(dictationTtlSeconds(), DICTATION_MAX_SESSION_SECONDS);
    const session = mintDictationSession(
      { sampleRate: 48000, dictationId: "3f2504e0-4f89-11d3-9a0c-0305e82c3301", languages: ["zh-CN"] },
      { now: FIXED_NOW },
    );
    assert.equal(session.provider, "aws_transcribe");
    assert.equal(session.expires_at, "2026-11-30T12:05:00.000Z");
    assert.match(session.url, /^wss:\/\//);
    assert.equal(dictationSessionResponse.safeParse(session).success, true);
  });
});

test("mint falls back to the signed relay and fails closed when unconfigured", async () => {
  await withEnv({
    AWS_ACCESS_KEY_ID: undefined,
    AWS_SECRET_ACCESS_KEY: undefined,
    BIOMNI_DICTATION_WSS_BASE: "wss://dictation.bioagent.cloud/v1/stream",
    BIOMNI_DICTATION_RELAY_SECRET: "relay-secret",
    BIOMNI_DICTATION_TTL_SECONDS: undefined,
  }, () => {
    const session = mintDictationSession(
      { sampleRate: 44100, dictationId: "3f2504e0-4f89-11d3-9a0c-0305e82c3301", languages: ["en-US"] },
      { now: FIXED_NOW },
    );
    assert.match(session.url, /^wss:\/\/dictation\.bioagent\.cloud\/v1\/stream\?/);
    assert.match(session.url, /dictation_id=3f2504e0-4f89-11d3-9a0c-0305e82c3301/);
    assert.match(session.url, /sample_rate=44100/);
    assert.match(session.url, /token=[A-Za-z0-9_-]+/);
    assert.equal(session.expires_at, "2026-11-30T12:05:00.000Z");
  });

  await withEnv({
    AWS_ACCESS_KEY_ID: undefined,
    AWS_SECRET_ACCESS_KEY: undefined,
    BIOMNI_DICTATION_WSS_BASE: undefined,
    BIOMNI_DICTATION_RELAY_SECRET: undefined,
    SESSION_SECRET: undefined,
  }, () => {
    assert.throws(
      () => mintDictationSession({ sampleRate: 48000, dictationId: "3f2504e0-4f89-11d3-9a0c-0305e82c3301", languages: ["en-US"] }),
      (error: unknown) => error instanceof DictationError && error.code === "dictation_unconfigured" && error.status === 503,
    );
  });
});

test("relay url refuses non-wss bases", () => {
  assert.throws(
    () => signRelayUrl({
      base: "https://dictation.bioagent.cloud/v1/stream",
      secret: "s",
      sampleRate: 48000,
      dictationId: "id",
      languages: ["en-US"],
      expiresAt: FIXED_NOW,
    }),
    (error: unknown) => error instanceof DictationError && error.code === "dictation_relay_invalid",
  );
});

test("mint rate limiter blocks the 13th session inside one minute", () => {
  resetDictationMintLimiter();
  for (let index = 0; index < 12; index += 1) assert.equal(allowDictationMint("u1", 1_000), true);
  assert.equal(allowDictationMint("u1", 1_001), false, "13th mint must be refused");
  assert.equal(allowDictationMint("u1", 62_000), true, "window must roll over");
  assert.equal(allowDictationMint("u2", 1_001), true, "limit is per user");
  resetDictationMintLimiter();
});

test("capture format constants stay PCM 16-bit / 4096 samples / 5 minutes", () => {
  assert.equal(FRAME_SAMPLES, 4096);
  assert.equal(FRAME_SAMPLES, DICTATION_FRAME_SAMPLES, "client and server frame size must not drift");
  assert.equal(MAX_DURATION_MS, 300_000);
  assert.equal(MAX_DURATION_MS, DICTATION_MAX_SESSION_SECONDS * 1000);
  assert.match(WORKLET_SOURCE, /registerProcessor\("dictation-capture"/);
  assert.match(WORKLET_SOURCE, /new Float32Array\(4096\)/);
  // 反证：绝不是 Opus/WebM 分片
  assert.equal(/MediaRecorder|audio\/webm|codecs=opus/.test(WORKLET_SOURCE), false);
  assert.equal(frameDurationMs(48000), (4096 / 48000) * 1000);
  assert.ok(Math.abs(frameDurationMs(48000) - 85.33) < 0.01, "≈85.3ms per frame at 48kHz");
  assert.equal(framesForLimit(48000), Math.ceil(300 * 48000 / 4096));
});

test("Float32 → Int16 follows the upstream scaling and clamps overshoot", () => {
  const pcm = float32ToPcm16(new Float32Array([0, 1, -1, 0.5, -0.5, 1.0000001, -1.0000001]));
  assert.equal(pcm[0], 0);
  assert.equal(pcm[1], 32767);
  assert.equal(pcm[2], -32768);
  assert.equal(pcm[3], 16384); // 32767 * 0.5 = 16383.5 → 16384
  assert.equal(pcm[4], -16384);
  assert.equal(pcm[5], 32767, "overshoot must clamp, not wrap to negative");
  assert.equal(pcm[6], -32768);

  const bytes = pcm16ToBytes(new Int16Array([0x0102, -2]));
  assert.deepEqual([...bytes], [0x02, 0x01, 0xfe, 0xff], "little-endian PCM bytes");
});

test("time limit fires at 5 minutes (with 1s guard) and stop reason is time_limit", () => {
  assert.equal(reachedTimeLimit(1_000), false);
  assert.equal(reachedTimeLimit(MAX_DURATION_MS - STOP_GUARD_MS - 1), false);
  assert.equal(reachedTimeLimit(MAX_DURATION_MS - STOP_GUARD_MS), true);
  assert.equal(reachedTimeLimit(MAX_DURATION_MS), true);

  let state = reduceDictation(INITIAL_DICTATION_STATE, { type: "start" });
  state = reduceDictation(state, { type: "connected" });
  state = reduceDictation(state, { type: "transcript", text: "你好", isPartial: true });
  state = reduceDictation(state, { type: "stop", reason: "time_limit" });
  assert.equal(state.status, "transcribing");
  assert.equal(state.stopReason, "time_limit");
  assert.equal(state.slots.partial, "你好", "time_limit keeps the last partial for the user to see");
  // 停止后不应再接受任何转写帧
  const after = reduceDictation(state, { type: "transcript", text: "late", isPartial: false });
  assert.deepEqual(after.slots, state.slots);
  assert.equal(outcomeFor("time_limit"), "completed");
  assert.equal(outcomeFor("cancelled"), "cancelled");
  assert.equal(outcomeFor("failed"), "failed");
});

test("cancel clears partial so no ghost text survives", () => {
  let state = reduceDictation(INITIAL_DICTATION_STATE, { type: "start" });
  state = reduceDictation(state, { type: "connected" });
  state = reduceDictation(state, { type: "transcript", text: "半句", isPartial: true });
  state = reduceDictation(state, { type: "stop", reason: "cancelled" });
  assert.equal(state.slots.partial, "");
  const reset = reduceDictation(state, { type: "reset" });
  assert.deepEqual(reset, INITIAL_DICTATION_STATE);
});

test("dual-slot overlay inserts at the caret without touching the rest of the draft", () => {
  const model = composeOverlay("你好世界", 2, { committed: "转录", partial: "待定" });
  assert.equal(model.before, "你好");
  assert.equal(model.committed, "转录");
  assert.equal(model.partial, "待定");
  assert.equal(model.after, "世界");
  assert.equal(model.caret, 4);

  const materialized = materializeOverlay(model);
  assert.equal(materialized.text, "你好转录世界");
  assert.equal(materialized.caret, 4);

  // 光标越界必须收敛，不能产生 undefined 片段
  const clamped = composeOverlay("abc", 99, { committed: "", partial: "" });
  assert.equal(clamped.before, "abc");
  assert.equal(clamped.after, "");
});

test("commitPartial appends with a separator and clears the pending slot", () => {
  assert.deepEqual(commitPartial({ committed: "", partial: "x" }, "你好"), { committed: "你好", partial: "" });
  assert.deepEqual(commitPartial({ committed: "你好", partial: "" }, "世界"), { committed: "你好 世界", partial: "" });
  assert.deepEqual(commitPartial({ committed: "你好", partial: "" }, ""), { committed: "你好", partial: "" });
});

test("microphone constraints are mono with echo cancellation and noise suppression", () => {
  const constraints = microphoneConstraints();
  assert.deepEqual(constraints.audio, { channelCount: 1, echoCancellation: true, noiseSuppression: true });
  const withDevice = microphoneConstraints("mic-1") as { audio: Record<string, unknown> };
  assert.deepEqual(withDevice.audio.deviceId, { ideal: "mic-1" });
});

test("languages contract keeps single_only languages exclusive", () => {
  assert.deepEqual(normalizeLanguages(["zh-CN", "en-US"]), ["zh-CN", "en-US"]);
  assert.deepEqual(normalizeLanguages(["zh-CN", "th-TH", "en-US"]), ["th-TH"], "single_only 必须独占");
  assert.deepEqual(normalizeLanguages(["xx-XX"]), ["zh-CN", "en-US"], "未知语言回落默认");
  assert.deepEqual(normalizeLanguages(["zh-CN", "zh-CN"]), ["zh-CN"], "去重");
  const shape = dictationLanguagesResponse.safeParse({
    available: [...DICTATION_LANGUAGE_CATALOG.available],
    single_only: [...DICTATION_LANGUAGE_CATALOG.singleOnly],
    max_languages: DICTATION_LANGUAGE_CATALOG.maxLanguages,
    languages: ["zh-CN"],
    chosen: true,
  });
  assert.equal(shape.success, true);
});
