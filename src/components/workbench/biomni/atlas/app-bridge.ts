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
 *
 * Atlas snapshots are stored per purpose (`d/<disease>-<fp8>.json` for the
 * dashboard, `p/<GENE>-<fp8>.json` for a target profile) and located through
 * `app-query-index.json`, so the first screen downloads the dashboard block only
 * and a target profile is fetched the first time that target is opened. Before
 * the split, the same data sat in one 12 MB file that the first `app.query`
 * always downloaded whole.
 *
 * `fp8` is the FNV-1a fingerprint of the file's own bytes, recorded in the index.
 * A shard whose bytes do not match that fingerprint is not the recording it
 * claims to be (stale CDN copy, partial deploy, hand edit) and is treated as
 * unrecorded: the bridge falls back to the archived file instead of answering
 * from whatever happens to be on disk.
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
// 指纹与归一化与补齐脚本共用一份实现（scripts/atlas-add-target.ts），
// 两处各写一遍必然漂移，届时索引命中判定会与写入时不一致。
export { fnv1a32, normalizeAppSql };
import { fnv1a32, normalizeAppSql } from "@/lib/atlas/fingerprint";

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
 * Apps whose snapshots are split into per-purpose files. MJFF keeps the single
 * archived file: it is 719 KB and both of its snapshots are needed on the first
 * screen, so splitting would only add a request.
 */
const SPLIT_SNAPSHOT_APPS: ReadonlySet<AppId> = new Set<AppId>(["target-atlas"]);

/**
 * 32-bit FNV-1a over UTF-16 code units, rendered as 8 hex digits. Used twice, for
 * two different strings: the normalized query (so the index can locate a shard
 * without storing 13–15 KB of SQL) and the exact content of a shard file (so the
 * file name and the index can pin what the bytes should be). A query-hash
 * collision can only cost one wasted fetch — the fetched file is still matched
 * exactly against the incoming SQL before anything is returned.
 */
export type AppQueryIndexEntry = {
  /** Path relative to the app's static root, e.g. `d/ad-1f2e3d4c.json`. */
  path: string;
  kind: "dashboard" | "target";
  /** `fnv1a32(exact file text)`; the downloaded bytes must match it. */
  fp: string;
  /** `normalizeAppSql(sql).length` of the recorded query. */
  len: number;
  /** `fnv1a32(normalizeAppSql(sql))` of the recorded query. */
  hash: string;
  /** Payload string length; diagnostics only, never used for matching. */
  bytes?: number;
};

export type AppQueryIndex = { version: 1; files: AppQueryIndexEntry[] };

/**
 * Written by scripts/atlas-split-snapshots.mjs; validated before it is trusted.
 * An index without `fp` predates content fingerprints, so it cannot be checked —
 * treat it as absent and let the archived file answer.
 */
function isAppQueryIndex(value: unknown): value is AppQueryIndex {
  if (!value || typeof value !== "object") return false;
  const files = (value as { files?: unknown }).files;
  if (!Array.isArray(files)) return false;
  return files.every((file) => {
    const entry = file as Partial<AppQueryIndexEntry> | null;
    return (
      !!entry &&
      typeof entry.path === "string" &&
      typeof entry.fp === "string" &&
      typeof entry.hash === "string" &&
      typeof entry.len === "number" &&
      (entry.kind === "dashboard" || entry.kind === "target")
    );
  });
}

const indexCache = new Map<AppId, Promise<AppQueryIndex | undefined>>();
const snapshotFileCache = new Map<string, Promise<AppQuerySnapshot[] | undefined>>();

/**
 * The index is a few hundred bytes and is warmed while the bundle boots, so the
 * first app.query resolves without an extra round trip. Failures are not cached:
 * a missing index (old deployment, rollback in progress) drops this page load to
 * the single archived file, and the next query retries.
 */
export function loadAppQueryIndex(appId: AppId): Promise<AppQueryIndex | undefined> {
  const cached = indexCache.get(appId);
  if (cached) return cached;
  const pending = fetch(`${appPublicBase(appId)}/app-query-index.json`, {
    cache: "force-cache",
  })
    .then((response) => (response.ok ? (response.json() as Promise<unknown>) : undefined))
    .then((value) => (isAppQueryIndex(value) ? value : undefined))
    .catch(() => undefined);
  const tracked = pending.then((index) => {
    if (!index) indexCache.delete(appId);
    return index;
  });
  indexCache.set(appId, tracked);
  return tracked;
}

/**
 * Whether the archive actually holds a snapshot for this exact query.
 *
 * The dock shows a target list, and clicking a target that was never captured
 * used to fail *after* the click (`query snapshot not captured`). Asking the
 * index first turns that into a label on the row. Matching is the same hash the
 * bridge uses at query time, so a `true` here cannot disagree with what the
 * click would do.
 */
export function isTargetCaptured(index: AppQueryIndex | undefined, sql: string): boolean {
  if (!index) return false;
  const hash = fnv1a32(normalizeAppSql(sql));
  return index.files.some((entry) => entry.kind === "target" && entry.hash === hash);
}

/**
 * Drop everything cached for one app. Retry must actually re-fetch: the caches
 * keep resolved (including empty) results for the page's lifetime, so a bundle
 * redeployed mid-session stayed invisible until a hard reload.
 */
export function bustAppBridgeCache(appId: AppId): void {
  indexCache.delete(appId);
  snapshotCache.delete(appId);
  for (const key of [...snapshotFileCache.keys()]) {
    if (key.startsWith(`${appId}:`)) snapshotFileCache.delete(key);
  }
}

/**
 * One snapshot file per query. The bytes are checked against the fingerprint in
 * the index before they are parsed: a mismatch is not a network error but a
 * different recording, so it is remembered (the URL names its content — retrying
 * cannot fix it) and treated exactly like a 404. A network/parse failure is not
 * remembered; the next query retries.
 */
function loadSnapshotFile(
  appId: AppId,
  path: string,
  fingerprint: string,
): Promise<AppQuerySnapshot[] | undefined> {
  const key = `${appId}:${path}`;
  const cached = snapshotFileCache.get(key);
  if (cached) return cached;
  const pending = fetch(`${appPublicBase(appId)}/${path}`, { cache: "force-cache" })
    .then(async (response) => {
      if (!response.ok) return undefined;
      const text = await response.text();
      if (fnv1a32(text) !== fingerprint) return undefined;
      return JSON.parse(text) as AppQuerySnapshot[];
    })
    .catch(() => {
      snapshotFileCache.delete(key);
      return undefined;
    });
  snapshotFileCache.set(key, pending);
  return pending;
}

/** Answer from the whole archived file — the pre-split behaviour, kept as the fallback. */
async function answerFromArchivedFile(appId: AppId, sql: string): Promise<AppQueryAnswer> {
  return answerAppQuery(await loadAppSnapshot(appId), sql);
}

/**
 * Answer one app.query from the split snapshot files.
 *
 * First screen: index (0.2 KB) + the dashboard block. A target profile block is
 * fetched the first time the user opens that target. Every failure ends in the
 * same `query snapshot not captured` answer the bundle already renders, so a
 * missing/removed snapshot can never leave the frame blank:
 *
 *   no index      → fall back to the archived 12 MB file (old deployment)
 *   no entry      → honest miss, no download
 *   file 404      → fall back to the archived file
 *   bad fp        → fall back to the archived file (not the bytes on disk)
 *   exact mismatch→ honest miss (hash collision or drifted SQL)
 */
export async function answerAppQueryForApp(appId: AppId, sql: string): Promise<AppQueryAnswer> {
  if (!SPLIT_SNAPSHOT_APPS.has(appId)) return answerFromArchivedFile(appId, sql);

  const wanted = normalizeAppSql(sql);
  if (!wanted) return { ok: false, error: UNCAPTURED_QUERY_ERROR };

  const index = await loadAppQueryIndex(appId);
  if (!index) return answerFromArchivedFile(appId, sql);

  const hash = fnv1a32(wanted);
  const entry = index.files.find((file) => file.len === wanted.length && file.hash === hash);
  if (!entry) return { ok: false, error: UNCAPTURED_QUERY_ERROR };

  const rows = await loadSnapshotFile(appId, entry.path, entry.fp);
  if (!rows) return answerFromArchivedFile(appId, sql);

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
      const sql = String(message.payload?.sql || "");
      void answerAppQueryForApp(appId, sql)
        .then((answer) => {
          reply(
            event.source,
            {
              type: "phylo-app-response",
              requestId: message.requestId,
              ...answer,
            },
            iframe,
          );
        })
        .catch(() => {
          // Never leave the bundle waiting: a rejection is reported as the error
          // state it already knows how to render.
          reply(
            event.source,
            {
              type: "phylo-app-response",
              requestId: message.requestId,
              ok: false,
              error: UNCAPTURED_QUERY_ERROR,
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
  // Warm the snapshot index while the bundle boots (it is ~0.5 KB), so the first
  // app.query can go straight to its dashboard file.
  if (SPLIT_SNAPSHOT_APPS.has(appId)) void loadAppQueryIndex(appId);
  const registry = ensureBridgeListener(appId);
  registry.add(hooks);
  return () => {
    registry.delete(hooks);
  };
}
