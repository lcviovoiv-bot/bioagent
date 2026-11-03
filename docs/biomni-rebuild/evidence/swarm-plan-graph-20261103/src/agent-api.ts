/**
 * Agent API client — reconstructed from Biomni chunk 563 (module 63031) and the
 * shared fetch wrapper in module 8933.
 *
 * This layer exists in the report for one reason: it answers "where does
 * `swarm_plan` come from". Short answer — it is a **read-only field on the
 * child-tree response**. The client never sends a plan anywhere:
 *
 *   - 81 distinct `/v2/...` paths appear in the bundle, none mentions plan/swarm
 *   - the only write endpoint near this feature is `POST /v2/agent/sessions/create`,
 *     whose body is `{project_id, session_mode, llm?, model_profile?,
 *     session_name?, app_id?, app_context?, auto_mode?}` — no plan
 *
 * So the plan is produced server-side (by the agent loop) and merely rendered.
 * That is as far as static analysis can go, and it is worth stating plainly
 * instead of guessing.
 *
 * The transport wrapper is worth keeping because three of its behaviours are
 * easy to get wrong when rebuilding: cookie-only auth, a narrow retry policy,
 * and a once-only 401 redirect latch.
 */
import type { ChildSession } from "./child-task-graph";
import { parseSwarmPlan, type SwarmPlan } from "./swarm-plan-model";

/* ------------------------------------------------------------------ *
 * Constants
 * ------------------------------------------------------------------ */

/** Sent on every request; the backend uses it to vary response shape. */
export const DEFAULT_HEADERS = { "X-Platform": "web" } as const;

/** Backoff between retries. Length also caps the retry count at 3. */
export const RETRY_DELAYS = [250, 1000, 3000] as const;

/** Pages where a 401 redirect would loop, so it is skipped. */
export const AUTH_EXEMPT_PATHS = ["/auth/error", "/login", "/maintenance"] as const;

/** Public replay pages: exempt too, but only outside enterprise deployments. */
export const REPLAY_PATHS = ["/replay"] as const;

/** Only these statuses are considered worth retrying. */
export function isTransient(status: number): boolean {
  return status === 408 || status === 429 || status >= 500;
}

/* ------------------------------------------------------------------ *
 * Transport
 * ------------------------------------------------------------------ */

export interface ApiFetchOptions extends Omit<RequestInit, "credentials"> {
  /** Suppress the WorkOS redirect on 401 (used by background pollers). */
  skipSessionExpiryRedirect?: boolean;
  /** Opt in to the retry ladder; most calls do not set it. */
  retryTransientFailures?: boolean;
}

export interface ApiRuntime {
  /** `__app_config__.apiUrl` — injected at runtime, not baked into the bundle. */
  baseUrl: string;
  fetch: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  /** Called at most once per client when a 401 needs a re-login. */
  onUnauthorized?: (returnTo: string) => void;
  /** Enterprise deployments do not expose public replay pages. */
  enterpriseDeployment?: boolean;
  /** Pathname provider, injectable for tests. */
  currentPath?: () => string;
  onNetworkFailure?: (info: { endpoint: string; method: string; errorName?: string }) => void;
}

export interface ApiClient {
  fetch: (input: string | Request, init?: ApiFetchOptions) => Promise<Response>;
  childTree: (sessionId: string) => Promise<ChildTreeResponse>;
  children: (sessionId: string, page: { limit: number; skip: number }) => Promise<ChildrenResponse>;
  createSession: (projectId: string, options?: CreateSessionOptions) => Promise<unknown>;
}

function pathMatches(pathname: string, prefixes: readonly string[]): boolean {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

/**
 * A 401 must send the user through WorkOS, but only once, and never from a page
 * that would immediately 401 again.
 */
export function shouldRedirectOnUnauthorized(
  pathname: string,
  enterpriseDeployment: boolean,
): boolean {
  if (pathMatches(pathname, AUTH_EXEMPT_PATHS)) return false;
  if (!enterpriseDeployment && pathMatches(pathname, REPLAY_PATHS)) return false;
  return true;
}

export function createApiClient(runtime: ApiRuntime): ApiClient {
  const sleep = runtime.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const currentPath = runtime.currentPath ?? (() => (typeof window === "undefined" ? "/" : window.location.pathname));
  let redirected = false;

  const apiFetch = async (input: string | Request, init: ApiFetchOptions = {}): Promise<Response> => {
    const {
      skipSessionExpiryRedirect = false,
      retryTransientFailures = false,
      ...rest
    } = init;
    const delays = retryTransientFailures ? RETRY_DELAYS : [];

    for (let attempt = 0; attempt <= delays.length; attempt += 1) {
      let response: Response;
      try {
        response = await runtime.fetch(input instanceof Request ? input.clone() : input, {
          ...rest,
          // cookie session, no bearer token anywhere in the bundle
          credentials: "include",
          headers: { ...DEFAULT_HEADERS, ...(rest.headers as Record<string, string> | undefined) },
        });
      } catch (error) {
        if (attempt < delays.length) {
          await sleep(delays[attempt]);
          continue;
        }
        const url = input instanceof Request ? input.url : String(input);
        let endpoint = url.split("?")[0];
        try {
          endpoint = new URL(url, runtime.baseUrl).pathname;
        } catch {
          /* keep the raw string */
        }
        runtime.onNetworkFailure?.({
          endpoint,
          method: rest.method ?? (input instanceof Request ? input.method : "GET"),
          errorName: error instanceof Error ? error.name : undefined,
        });
        throw error;
      }

      if (attempt < delays.length && isTransient(response.status)) {
        await sleep(delays[attempt]);
        continue;
      }

      if (response.status === 401 && !skipSessionExpiryRedirect && !redirected) {
        const pathname = currentPath();
        if (shouldRedirectOnUnauthorized(pathname, runtime.enterpriseDeployment ?? false)) {
          redirected = true;
          runtime.onUnauthorized?.(pathname);
        }
      }
      return response;
    }
    throw new Error("apiFetch exhausted its retry attempts without a response");
  };

  return {
    fetch: apiFetch,

    childTree: async (sessionId) => {
      const response = await apiFetch(
        `${runtime.baseUrl}/v2/agent/${encodeURIComponent(sessionId)}/child-tree`,
        { headers: { "Content-Type": "application/json" } },
      );
      if (!response.ok) {
        throw new Error(`Failed to fetch the task tree of session ${sessionId} (${response.status})`);
      }
      return (await response.json()) as ChildTreeResponse;
    },

    children: async (sessionId, { limit, skip }) => {
      const url = new URL(`${runtime.baseUrl}/v2/agent/${encodeURIComponent(sessionId)}/children`);
      url.searchParams.set("limit", String(limit));
      url.searchParams.set("skip", String(skip));
      const response = await apiFetch(url.toString(), {
        headers: { "Content-Type": "application/json" },
      });
      if (!response.ok) {
        throw new Error(`Failed to fetch tasks started by session ${sessionId} (${response.status})`);
      }
      return (await response.json()) as ChildrenResponse;
    },

    createSession: async (projectId, options = {}) => {
      const body: Record<string, unknown> = {
        project_id: projectId,
        session_mode: options.sessionMode ?? "agent",
        ...(options.llm && { llm: options.llm }),
        ...(!options.llm && options.modelProfile && { model_profile: options.modelProfile }),
        ...(options.name && { session_name: options.name }),
        ...(options.appId && { app_id: options.appId }),
        ...(options.appContext ? { app_context: options.appContext } : {}),
        ...(options.autoMode ? { auto_mode: true } : {}),
      };
      const response = await apiFetch(`${runtime.baseUrl}/v2/agent/sessions/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        throw new Error(`Failed to create session in ${projectId} (${response.status})`);
      }
      return response.json();
    },
  };
}

/* ------------------------------------------------------------------ *
 * Response shapes
 * ------------------------------------------------------------------ */

/**
 * `GET /v2/agent/:sessionId/child-tree`.
 *
 * Untyped on the client — the bundle just calls `res.json()` and reads fields
 * defensively. `swarm_plan` is a JSON *string*, which is why the model parses
 * it separately and bails to `null` on any schema mismatch.
 */
export interface ChildTreeResponse {
  nodes: ChildSession[];
  swarm_plan?: string | null;
  session_status?: string | null;
  /** Set by the backend when the tree was cut off; drives the notice on the card. */
  truncated?: boolean;
}

/** `GET /v2/agent/:sessionId/children?limit&skip`. */
export interface ChildrenResponse {
  children: ChildSession[];
  total: number;
}

export interface CreateSessionOptions {
  sessionMode?: string;
  llm?: string;
  modelProfile?: string;
  name?: string;
  appId?: string;
  appContext?: unknown;
  autoMode?: boolean;
}

/**
 * Read `swarm_plan` off a child-tree response.
 *
 * Returns null for "no plan" and for "plan that fails validation" alike —
 * that is exactly what the shipped UI does, and why a bad plan renders as
 * nothing at all rather than as an error.
 */
export function readSwarmPlan(response: ChildTreeResponse | null | undefined): SwarmPlan | null {
  if (!response?.swarm_plan) return null;
  return parseSwarmPlan(response.swarm_plan);
}
