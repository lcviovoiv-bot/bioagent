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

/** Public path prefix for a captured app's static assets (index, snapshots, fonts). */
export function appPublicBase(appId: AppId): string {
  return `/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}`;
}

export function loadAppSnapshot(appId: AppId): Promise<AppQuerySnapshot[]> {
  let pending = snapshotCache.get(appId);
  if (!pending) {
    pending = fetch(`${appPublicBase(appId)}/app-query-data.json`, {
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

/**
 * Prefer a concrete targetOrigin. Captured apps load from same-origin
 * `/bioagent-apps/<app>/`, so the iframe document origin (or the parent page
 * origin when the frame has not navigated yet) is the correct reply target.
 * `*` remains only when no usable origin can be resolved — e.g. an opaque /
 * cross-origin frame whose location throws, or a host without `location`.
 */
function resolveReplyOrigin(iframe: HTMLIFrameElement | null | undefined): string {
  try {
    const frameHref = iframe?.contentWindow?.location?.href;
    if (frameHref && frameHref !== "about:blank") {
      return new URL(frameHref).origin;
    }
  } catch {
    // Opaque or cross-origin frame: location may throw; fall through.
  }
  try {
    const parentOrigin = typeof window !== "undefined" ? window.location?.origin : "";
    if (parentOrigin && parentOrigin !== "null") return parentOrigin;
  } catch {
    // ignore missing location
  }
  return "*";
}

function reply(
  source: MessageEventSource | null,
  message: unknown,
  iframe: HTMLIFrameElement | null | undefined,
) {
  if (!source || typeof (source as Window).postMessage !== "function") return;
  (source as Window).postMessage(message, resolveReplyOrigin(iframe));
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
 *
 * Each listener also keeps the expected iframe for that AppId and ignores
 * messages whose `event.source` is not that iframe's `contentWindow`, so Atlas
 * and MJFF never answer each other's phylo-app-request traffic.
 */
type BridgeBinding = {
  hooks: Set<AppBridgeHooks>;
  onMessage: (event: MessageEvent) => void;
  boundWindow: Window & typeof globalThis;
};

const bridgeBindings = new Map<AppId, BridgeBinding>();
const bridgeFrames = new Map<AppId, HTMLIFrameElement>();

function expectedSource(appId: AppId): MessageEventSource | null {
  return bridgeFrames.get(appId)?.contentWindow ?? null;
}

function ensureBridgeListener(appId: AppId): Set<AppBridgeHooks> {
  const existing = bridgeBindings.get(appId);
  if (existing) {
    // jsdom tests (and rare HMR reloads) replace the global window; rebind so the
    // long-lived AppId listener keeps receiving messages on the current window.
    if (existing.boundWindow !== window) {
      existing.boundWindow.removeEventListener("message", existing.onMessage);
      window.addEventListener("message", existing.onMessage);
      existing.boundWindow = window;
    }
    return existing.hooks;
  }
  const hooks = new Set<AppBridgeHooks>();
  function onMessage(event: MessageEvent) {
    const expected = expectedSource(appId);
    // Drop traffic that did not come from this app's iframe (other apps, extensions).
    if (!expected || event.source !== expected) return;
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
    const iframe = bridgeFrames.get(appId);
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
      reply(
        event.source,
        {
          type: "phylo-app-command-result",
          protocolVersion: message.protocolVersion ?? 1,
          frameSessionId: message.frameSessionId,
          requestId: message.requestId,
          ok: true,
        },
        iframe,
      );
      return;
    }
    if (message.type !== "phylo-app-request") return;
    if (message.operation === "app.getFileUrl") {
      const name = String(message.payload?.path || "").split("/").pop() || "";
      reply(
        event.source,
        {
          type: "phylo-app-response",
          requestId: message.requestId,
          ok: Boolean(name),
          data: name ? `${appPublicBase(appId)}/fonts/${encodeURIComponent(name)}` : undefined,
          error: name ? undefined : "missing path",
        },
        iframe,
      );
      return;
    }
    if (message.operation === "app.query") {
      void loadAppSnapshot(appId).then((rows) => {
        const answer = answerAppQuery(rows, String(message.payload?.sql || ""));
        reply(
          event.source,
          {
            type: "phylo-app-response",
            requestId: message.requestId,
            ...answer,
          },
          iframe,
        );
      });
    }
  }
  window.addEventListener("message", onMessage);
  bridgeBindings.set(appId, { hooks, onMessage, boundWindow: window });
  return hooks;
}

/**
 * Attach the parent message bridge for an app. Pass the hosting iframe so
 * inbound messages are filtered by `event.source === iframe.contentWindow`.
 * Returns a hook-unregister fn (the window listener stays for the page lifetime).
 */
export function attachAppBridge(
  appId: AppId,
  hooks: AppBridgeHooks = {},
  iframe?: HTMLIFrameElement | null,
) {
  if (iframe) bridgeFrames.set(appId, iframe);
  const registry = ensureBridgeListener(appId);
  registry.add(hooks);
  return () => {
    registry.delete(hooks);
  };
}
