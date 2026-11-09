import type { AppId } from "./app-meta";

/**
 * Parent side of the captured app bridge (phylo-app-request/response protocol).
 *
 * Target Atlas and MJFF are shipped as the upstream bundles under
 * public/bioagent-apps/<app>/; the bundle asks the parent for its SQL results.
 * The archived query snapshots are matched by SQL / target symbol so a profile
 * can only be served the snapshot recorded for that target (never another
 * target's data). Uncaptured states fall back to the bundle's own error state.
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

const TARGET_SYMBOL = /(?:upper\(\s*'([^']+)'\s*\)|=\s*'([A-Z][A-Z0-9-]{1,20})')/g;

/** Symbols referenced by a profile query (e.g. upper('PSEN1') or = 'TMEM175'). */
export function profileSymbols(sql: string): string[] {
  const symbols = new Set<string>();
  for (const match of sql.matchAll(TARGET_SYMBOL)) {
    const symbol = (match[1] || match[2] || "").trim();
    if (/^[A-Z][A-Z0-9-]{1,20}$/.test(symbol)) symbols.add(symbol);
  }
  return [...symbols];
}

/**
 * Match a bundle query to its captured snapshot. Dashboard queries match by shape;
 * profile queries additionally require the same target symbol in the snapshot SQL.
 */
export function matchAppSnapshot(rows: AppQuerySnapshot[], sql: string): AppQuerySnapshot | undefined {
  const exact = rows.find((row) => row.sql === sql);
  if (exact) return exact;

  const isDashboard = sql.includes("jsonb_build_object('targets'");
  const isProfile = /target_profiles/.test(sql);
  if (isDashboard) {
    return rows.find((row) => row.sql.includes("jsonb_build_object('targets'"));
  }
  if (isProfile) {
    const symbols = profileSymbols(sql);
    return rows.find((row) => {
      if (!/target_profiles/.test(row.sql)) return false;
      if (symbols.length === 0) return false;
      return symbols.some((symbol) => row.sql.toUpperCase().includes(symbol.toUpperCase()));
    });
  }
  return undefined;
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
        const hit = matchAppSnapshot(rows, String(message.payload?.sql || ""));
        reply(event.source, {
          type: "phylo-app-response",
          requestId: message.requestId,
          ok: Boolean(hit),
          data: hit?.data,
          error: hit ? undefined : "query snapshot not captured",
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
