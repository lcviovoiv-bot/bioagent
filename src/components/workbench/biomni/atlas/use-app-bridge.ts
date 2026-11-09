"use client";

import { useEffect } from "react";
import type { AppId } from "./app-meta";

/**
 * Parent-side data bridge for the captured Atlas / MJFF bundles.
 * The iframe posts `phylo-app-request` (`app.query`, `app.getFileUrl`) and
 * `phylo-app-command` (`app.setViewState`); this is the single listener both
 * the dedicated app page and the inline workbench frame use.
 */

type QueryRow = { sql: string; data: unknown };

type BridgeMessage = {
  type?: string;
  requestId?: string;
  operation?: string;
  payload?: { sql?: string; path?: string };
  protocolVersion?: number;
  frameSessionId?: string;
  pageTitle?: string;
};

export type AppBridgeOptions = {
  /**
   * Fired for `app-state.pageTitle`. The inline panel uses this to replace the
   * initial "index" breadcrumb once the iframe reports its document title
   * (site-click-tour 013).
   */
  onPageTitle?: (pageTitle: string) => void;
  reply?: (source: MessageEventSource | null, message: unknown) => void;
  loadQuery?: (appId: AppId) => Promise<QueryRow[]>;
};

const appQueryCache = new Map<AppId, Promise<QueryRow[]>>();

export function appBundleDir(appId: AppId): "atlas" | "mjff" {
  return appId === "mjff" ? "mjff" : "atlas";
}

export function appBundleHref(appId: AppId): string {
  return `/bioagent-apps/${appBundleDir(appId)}/index.html`;
}

function loadAppQueryData(appId: AppId): Promise<QueryRow[]> {
  let pending = appQueryCache.get(appId);
  if (!pending) {
    pending = fetch(`/bioagent-apps/${appBundleDir(appId)}/app-query-data.json`, {
      cache: "force-cache",
    })
      .then((response) => (response.ok ? response.json() : []))
      .catch(() => []);
    appQueryCache.set(appId, pending);
  }
  return pending;
}

function replyToApp(source: MessageEventSource | null, message: unknown) {
  if (!source || typeof (source as Window).postMessage !== "function") return;
  (source as Window).postMessage(message, "*");
}

function isBridgeMessage(value: unknown): value is BridgeMessage {
  return !!value && typeof value === "object";
}

export function handleAppBridgeMessage(
  appId: AppId,
  data: unknown,
  source: MessageEventSource | null,
  options?: AppBridgeOptions,
): void {
  if (!isBridgeMessage(data)) return;
  const message = data;
  const reply = options?.reply ?? replyToApp;
  const loadQuery = options?.loadQuery ?? loadAppQueryData;

  if (message.type === "app-state" && typeof message.pageTitle === "string") {
    options?.onPageTitle?.(message.pageTitle);
    return;
  }
  if (message.type === "phylo-app-command" && message.operation === "app.setViewState") {
    reply(source, {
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
    reply(source, {
      type: "phylo-app-response",
      requestId: message.requestId,
      ok: Boolean(name),
      data: name ? `/bioagent-apps/atlas/fonts/${encodeURIComponent(name)}` : undefined,
      error: name ? undefined : "missing path",
    });
    return;
  }
  if (message.operation === "app.query") {
    void loadQuery(appId).then((rows) => {
      const sql = String(message.payload?.sql || "");
      const hit =
        rows.find((row) => row.sql === sql) ||
        rows.find((row) => sql.includes("jsonb_build_object('targets'") && row.sql.includes("jsonb_build_object('targets'")) ||
        rows.find((row) => sql.includes("target_profiles") && row.sql.includes("target_profiles")) ||
        rows.find((row) => sql.includes("dashboard_profile_parameter") && row.sql.includes("dashboard_profile_parameter")) ||
        rows.find((row) => sql.includes("exact_match") && row.sql.includes("exact_match"));
      reply(source, {
        type: "phylo-app-response",
        requestId: message.requestId,
        ok: Boolean(hit),
        data: hit?.data,
        error: hit ? undefined : "query snapshot not captured",
      });
    });
  }
}

export function useAppBridge(appId: AppId, options?: Pick<AppBridgeOptions, "onPageTitle">) {
  const onPageTitle = options?.onPageTitle;

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      handleAppBridgeMessage(appId, event.data, event.source, { onPageTitle });
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [appId, onPageTitle]);
}
