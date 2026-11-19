import {
  classifyExecRuntime,
  normalizeCliCommand,
  stripExecMarker,
  type ExecRuntime,
} from "@/lib/agent/exec-dispatch";
import type { A1ExecOutcome, A1Executor } from "./a1-loop";
import { upstreamExecTimeoutMs } from "./upstream-config";

export type A1WorkerExecutorConfig = {
  /** Internal worker base URL, e.g. http://127.0.0.1:18792 */
  baseUrl: string;
  /** Service token; never sent to the browser. */
  token: string;
  /** Stable per-conversation session id; the worker keeps the REPL namespace. */
  sessionId: string;
  timeoutMs?: number;
};

function endpoint(baseUrl: string, path: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(base)) throw new Error("a1_worker_url_invalid");
  return `${base}${path}`;
}

function runtimeOf(code: string): { runtime: ExecRuntime; body: string } {
  const runtime = classifyExecRuntime(code);
  const body = runtime === "cli" ? normalizeCliCommand(code) : stripExecMarker(code);
  if (!body) throw new Error("a1_execute_body_empty");
  return { runtime, body };
}

/** The worker serves python, r and bash. Upstream runs #!CLI through the same
 *  bash handler as #!BASH, so it is already a single bash command by now. */
function workerLanguage(runtime: ExecRuntime): "python" | "r" | "bash" {
  return runtime === "cli" ? "bash" : runtime;
}

/**
 * Strict A1 executor backed by the worker's persistent sandbox session.
 *
 * The web process never runs generated code. It sends the marker-stripped body
 * with the language the worker must use; the worker owns the bwrap/cgroup
 * boundary and the Python namespace.
 */
export function createA1WorkerExecutor(config: A1WorkerExecutorConfig): A1Executor {
  if (!config.token || config.token.length < 16) throw new Error("a1_worker_token_invalid");
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,119}$/.test(config.sessionId)) throw new Error("a1_session_id_invalid");
  // 未显式传超时时走上游口径（BIOMNI_TIMEOUT_SECONDS，默认 600s），而不是本地另立一个默认。
  const timeoutMs = config.timeoutMs ?? upstreamExecTimeoutMs();

  return {
    async execute(code: string, signal?: AbortSignal): Promise<A1ExecOutcome> {
      let runtime: ExecRuntime = "python";
      let body = "";
      try {
        const parsed = runtimeOf(code);
        runtime = parsed.runtime;
        body = parsed.body;
      } catch (error) {
        return {
          ok: false, runtime, stdout: "", stderr: "",
          exitCode: null, timedOut: false,
          errorCode: error instanceof Error ? error.message : "a1_execute_body_empty",
        };
      }

      const controller = new AbortController();
      const abort = () => controller.abort();
      signal?.addEventListener("abort", abort, { once: true });
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(endpoint(config.baseUrl, "/v1/chat/a1/exec"), {
          method: "POST",
          redirect: "error",
          signal: controller.signal,
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${config.token}`,
          },
          body: JSON.stringify({
            sessionId: config.sessionId,
            language: workerLanguage(runtime),
            code: body,
            timeoutSeconds: Math.max(1, Math.min(3600, Math.floor(timeoutMs / 1000))),
          }),
        });
        let payload: unknown = null;
        try { payload = await response.json(); } catch { payload = null; }
        const record = payload && typeof payload === "object" && !Array.isArray(payload)
          ? payload as Record<string, unknown>
          : {};
        if (!response.ok) {
          const codeValue = typeof record.code === "string" && /^[a-z0-9_]{1,80}$/.test(record.code)
            ? record.code
            : "chat_execution_failed";
          return {
            ok: false, runtime, stdout: "", stderr: codeValue,
            exitCode: null, timedOut: response.status === 408,
            errorCode: codeValue,
          };
        }
        if (record.status !== "completed" || typeof record.text !== "string") {
          return {
            ok: false, runtime, stdout: "", stderr: "chat_execution_result_invalid",
            exitCode: null, timedOut: false, errorCode: "chat_execution_result_invalid",
          };
        }
        return {
          ok: true, runtime, stdout: record.text, stderr: "",
          exitCode: 0, timedOut: false,
        };
      } catch (error) {
        const aborted = controller.signal.aborted;
        return {
          ok: false, runtime, stdout: "", stderr: "",
          exitCode: null, timedOut: aborted && !signal?.aborted,
          errorCode: aborted ? (signal?.aborted ? "request_aborted" : "request_timeout") : "worker_unreachable",
        };
      } finally {
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
      }
    },

    async close(): Promise<void> {
      try {
        await fetch(endpoint(config.baseUrl, `/v1/chat/a1/session/${encodeURIComponent(config.sessionId)}`), {
          method: "DELETE",
          redirect: "error",
          headers: { Authorization: `Bearer ${config.token}` },
        });
      } catch {
        /* Idle reaping in the worker is the backstop. */
      }
    },
  };
}
