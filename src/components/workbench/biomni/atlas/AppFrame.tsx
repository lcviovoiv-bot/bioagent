"use client";

import { useEffect, useRef, useState } from "react";
import type { AppId } from "./app-meta";
import { AppPanelChrome } from "./AppPanelChrome";

/**
 * Captured app surface for the task page (site-click-tour 011–013): the app tab,
 * breadcrumb and the upstream bundle in a same-origin iframe. The parent-side
 * bridge answers the bundle's phylo-app handshake (app.query / app.getFileUrl /
 * app.setViewState) from the archived query snapshots in public/bioagent-apps.
 */

type QuerySnapshot = { sql: string; data: unknown };

const snapshotCache = new Map<AppId, Promise<QuerySnapshot[]>>();

function loadSnapshot(appId: AppId) {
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

function reply(source: MessageEventSource | null, message: unknown) {
  if (!source || typeof (source as Window).postMessage !== "function") return;
  (source as Window).postMessage(message, "*");
}

export function AppFrame({
  appId,
  tabTitle,
  initialBreadcrumb = "index",
  onClose,
}: {
  appId: AppId;
  tabTitle: string;
  initialBreadcrumb?: string;
  onClose?: () => void;
}) {
  const [breadcrumb, setBreadcrumb] = useState(initialBreadcrumb);
  const [loading, setLoading] = useState(true);
  const fallbackTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    setBreadcrumb(initialBreadcrumb);
    setLoading(true);
    if (fallbackTimer.current) clearTimeout(fallbackTimer.current);
    // The captured app can stay blank when its query snapshot has no matching row;
    // stop the spinner once the bundle has had time to paint rather than spinning forever.
    fallbackTimer.current = setTimeout(() => setLoading(false), 15000);
    return () => {
      if (fallbackTimer.current) clearTimeout(fallbackTimer.current);
    };
  }, [appId, initialBreadcrumb]);

  useEffect(() => {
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
      if (message.type === "app-ready") {
        setLoading(false);
        return;
      }
      if (message.type === "app-state") {
        if (typeof message.pageTitle === "string" && message.pageTitle.trim()) {
          setBreadcrumb(message.pageTitle.trim());
        }
        setLoading(false);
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
        void loadSnapshot(appId).then((rows) => {
          const sql = String(message.payload?.sql || "");
          const hit =
            rows.find((row) => row.sql === sql) ||
            rows.find(
              (row) =>
                sql.includes("jsonb_build_object('targets'") &&
                row.sql.includes("jsonb_build_object('targets'"),
            ) ||
            rows.find((row) => sql.includes("target_profiles") && row.sql.includes("target_profiles")) ||
            rows.find(
              (row) =>
                sql.includes("dashboard_profile_parameter") &&
                row.sql.includes("dashboard_profile_parameter"),
            ) ||
            rows.find((row) => sql.includes("exact_match") && row.sql.includes("exact_match"));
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
    return () => window.removeEventListener("message", onMessage);
  }, [appId]);

  return (
    <AppPanelChrome tabTitle={tabTitle} breadcrumb={breadcrumb} onClose={onClose}>
      <div className="relative h-full w-full bg-white">
        <iframe
          title={tabTitle}
          src={`/bioagent-apps/${appId === "mjff" ? "mjff" : "atlas"}/index.html`}
          className="h-full w-full border-0 bg-white"
          onLoad={() => {
            if (fallbackTimer.current) clearTimeout(fallbackTimer.current);
            fallbackTimer.current = setTimeout(() => setLoading(false), 800);
          }}
        />
        {loading ? (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center gap-3 bg-[#F7F6F2] text-[15px] text-[#59544A]">
            <span
              aria-hidden="true"
              className="h-5 w-5 animate-spin rounded-full border-2 border-[#DCDAD1] border-t-[#C7D437]"
            />
            <span>Loading app...</span>
          </div>
        ) : null}
      </div>
    </AppPanelChrome>
  );
}
