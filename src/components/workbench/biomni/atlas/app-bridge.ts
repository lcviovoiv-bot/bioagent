import type { AppId } from "./app-meta";

/**
 * Parent side of the captured app bridge (phylo-app-request/response protocol).
 *
 * Target Atlas and MJFF are shipped as the upstream bundles under
 * public/bioagent-apps/<app>/; the bundle asks the parent for its SQL results.
 * The archived query snapshots are matched by exact SQL (after whitespace/case
 * normalization): a dashboard query for one disease, or a profile query for one
 * target, can only be served the snapshot recorded for that exact query — never
 * another state's payload. Uncaptured queries keep the bundle's own error state.
 */

export type AppQuerySnapshot = { sql: string; data: unknown };

const snapshotCache = new Map<AppId, Promise<AppQuerySnapshot[]>>();

export function loadAppSnapshot(appId: AppId): Promise<AppQuerySnapshot[]> {
  let pending = snapshotCache.get(appId);
  if (!pending) {
    pending = fetch(`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/app-query-data.json`, {
      cache: "force-cache",
    })
      .then((response) => (response.ok ? response.json() : []))
      .catch(() => []);
    snapshotCache.set(appId, pending);
  }
  return pending;
}

/**
 * Whitespace and case are the only differences the bundle introduces between
 * builds (it re-indents its SQL constants), so the comparison normalizes those
 * two dimensions and nothing else. String literals — disease slugs, gene
 * symbols — stay significant: that is what keeps two different queries apart.
 */
export function normalizeAppSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

/**
 * Match a bundle query to the snapshot captured for that exact query. There is
 * deliberately no shape/symbol fallback: the previous `sql.includes(...)`
 * heuristics served the single captured dashboard (or any snapshot containing
 * the profile symbol) to every dashboard/profile state, i.e. fabricated data.
 * A miss returns undefined so the bridge can report "query snapshot not captured".
 */
export function matchAppSnapshot(rows: AppQuerySnapshot[], sql: string): AppQuerySnapshot | undefined {
  const wanted = normalizeAppSql(sql);
  if (!wanted) return undefined;
  return rows.find((row) => normalizeAppSql(row.sql) === wanted);
}

/** Error text the bundle already knows how to render (unchanged from upstream). */
export const UNCAPTURED_QUERY_ERROR = "query snapshot not captured";

export type AppQueryAnswer = { ok: true; data: unknown } | { ok: false; error: string };

/** Answer one app.query: a captured query gets its snapshot, anything else an explicit error. */
export function answerAppQuery(rows: AppQuerySnapshot[], sql: string): AppQueryAnswer {
  const hit = matchAppSnapshot(rows, sql);
  return hit ? { ok: true, data: hit.data } : { ok: false, error: UNCAPTURED_QUERY_ERROR };
}

function reply(source: MessageEventSource | null, message: unknown) {
  if (!source || typeof (source as Window).postMessage !== "function") return;
  (source as Window).postMessage(message, "*");
}

export type AppBridgeHooks = {
  onPageTitle?: (title: string) => void;
  onReady?: () => void;
};

/**
 * One message listener per app for the lifetime of the page. The task page can
 * mount/unmount the app panel while a query is in flight (StrictMode, message
 * reloads, layout recomputation); a per-component listener would be detached
 * mid-request and the bundle would time out. The listener therefore outlives the
 * component and only the hooks are registered/unregistered.
 */
const bridgeListeners = new Map<AppId, Set<AppBridgeHooks>>();

function ensureBridgeListener(appId: AppId): Set<AppBridgeHooks> {
  const existing = bridgeListeners.get(appId);
  if (existing) return existing;
  const hooks = new Set<AppBridgeHooks>();
  bridgeListeners.set(appId, hooks);
  function onMessage(event: MessageEvent) {
    const message = event.data as {
      type?: string;
      requestId?: string;
      operation?: string;
      payload?: { sql?: string; path?: string };
      protocolVersion?: number;
      frameSessionId?: string;
      pageTitle?: string;
    } | null;
    if (!message || typeof message !== "object") return;
    const notify = (kind: "onReady" | "onPageTitle", title?: string) => {
      for (const hook of hooks) {
        if (kind === "onReady") hook.onReady?.();
        else if (title) hook.onPageTitle?.(title);
      }
    };
    if (message.type === "app-ready") {
      notify("onReady");
      return;
    }
    if (message.type === "app-state") {
      if (typeof message.pageTitle === "string" && message.pageTitle.trim()) {
        notify("onPageTitle", message.pageTitle.trim());
      }
      notify("onReady");
      return;
    }
    if (message.type === "phylo-app-command" && message.operation === "app.setViewState") {
      reply(event.source, {
        type: "phylo-app-command-result",
        protocolVersion: message.protocolVersion ?? 1,
        frameSessionId: message.frameSessionId,
        requestId: message.requestId,
        ok: true,
      });
      return;
    }
    if (message.type !== "phylo-app-request") return;
    if (message.operation === "app.getFileUrl") {
      const name = String(message.payload?.path || "").split("/").pop() || "";
      reply(event.source, {
        type: "phylo-app-response",
        requestId: message.requestId,
        ok: Boolean(name),
        data: name ? `/bioagent-apps/atlas/fonts/${encodeURIComponent(name)}` : undefined,
        error: name ? undefined : "missing path",
      });
      return;
    }
    if (message.operation === "app.query") {
      void loadAppSnapshot(appId).then((rows) => {
        const answer = answerAppQuery(rows, String(message.payload?.sql || ""));
        reply(event.source, {
          type: "phylo-app-response",
          requestId: message.requestId,
          ...answer,
        });
      });
    }
  }
  window.addEventListener("message", onMessage);
  return hooks;
}

/** Attach the parent message bridge for an app. Returns a hook-unregister fn. */
export function attachAppBridge(appId: AppId, hooks: AppBridgeHooks = {}) {
  const registry = ensureBridgeListener(appId);
  registry.add(hooks);
  return () => {
    registry.delete(hooks);
  };
}
