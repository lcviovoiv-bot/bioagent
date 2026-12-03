"use client";

/**
 * MCP connectors list for Settings → Connectors.
 *
 * Rendered states follow upstream's priority exactly (INV-04 E1-4): "Not enabled"
 * swallows everything, then the amber Reconnect badge, then Connected, then the
 * PAT-only "In Settings". A connector whose `auth_mode` is `pat` never shows a
 * Connect button — that path would open an OAuth popup that cannot work.
 *
 * Additive: the existing `ConnectorsPanel` (cloud stores, custom connectors) is
 * untouched so the two can ship independently.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, Check, Loader2, Plug, RefreshCw, X } from "lucide-react";
import { SettingsCard, SettingsSwitch } from "@/components/workbench/biomni/SettingsLayout";
import { cn } from "@/lib/utils";
import type { McpServerView, McpToolFlag } from "@/lib/mcp/types";
import {
  MCP_PREFLIGHT_QUERY,
  applyReauthorizationUnion,
  connectAffordance,
  failedServerIds,
  mcpClient,
  openAuthPopup,
  pollForReauthorization,
} from "./ConnectorsMcpClient";

const outlineBtnCls =
  "inline-flex items-center gap-1.5 rounded-md border border-border bg-background px-2.5 py-1 text-xs font-medium hover:bg-accent disabled:cursor-not-allowed disabled:opacity-60";

export function ConnectorsMcpPanel({ enabled = true }: { enabled?: boolean }) {
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [tools, setTools] = useState<Record<string, McpToolFlag[]>>({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // Refs, not state: `load` must not depend on its own output or the effect loops.
  const loadedAt = useRef(0);
  const failedIds = useRef<Set<string>>(new Set());

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const fresh = Date.now() - loadedAt.current > MCP_PREFLIGHT_QUERY.staleTime;
      const [list, connectors] = await Promise.all([
        mcpClient.listServers(),
        fresh ? mcpClient.preflight() : Promise.resolve(null),
      ]);
      if (connectors) {
        loadedAt.current = Date.now();
        failedIds.current = failedServerIds(connectors);
      }
      setServers(applyReauthorizationUnion(list, failedIds.current));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "连接器加载失败。");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void load();
    // `refetchOnWindowFocus: true`
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [enabled, load]);

  async function toggleEnabled(server: McpServerView, next: boolean) {
    if (!server.server_id) return;
    setBusy(server.server_id);
    setError("");
    try {
      await mcpClient.setEnabled(server.server_id, next);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "启用状态更新失败。");
    } finally {
      setBusy("");
    }
  }

  async function connect(server: McpServerView) {
    if (!server.server_id) return;
    const serverId = server.server_id;
    setBusy(serverId);
    setError("");
    try {
      // Capture the timestamp *before* the popup: "connected" alone would report
      // success the instant the dialog opens on an already-live connection.
      const before = await mcpClient.status(serverId);
      const url = await mcpClient.authUrl(serverId);
      const popup = openAuthPopup(url);
      const outcome = await pollForReauthorization({
        serverId,
        previousConnectionUpdatedAt: before.connection_updated_at,
        isPopupClosed: () => Boolean(popup && popup.closed),
      });
      if (!outcome.ok) {
        setError(
          outcome.reason === "timeout"
            ? "授权超时，请重试。"
            : outcome.reason === "popup_closed"
              ? "授权窗口已关闭，连接未完成。"
              : "连接未建立，请重试。",
        );
      }
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "授权失败。");
    } finally {
      setBusy("");
    }
  }

  async function disconnect(server: McpServerView) {
    if (!server.server_id) return;
    setBusy(server.server_id);
    setError("");
    try {
      await mcpClient.disconnect(server.server_id);
      await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "断开连接失败。");
    } finally {
      setBusy("");
    }
  }

  async function loadTools(server: McpServerView) {
    if (!server.server_id) return;
    setBusy(`${server.server_id}:tools`);
    try {
      const response = await mcpClient.tools(server.server_id);
      setTools((current) => ({ ...current, [server.registry_key]: response.tools }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "工具加载失败。");
    } finally {
      setBusy("");
    }
  }

  async function refreshTools(server: McpServerView) {
    if (!server.server_id) return;
    setBusy(`${server.server_id}:tools`);
    try {
      const response = await mcpClient.refreshTools(server.server_id);
      setTools((current) => ({ ...current, [server.registry_key]: response.tools }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "工具刷新失败。");
    } finally {
      setBusy("");
    }
  }

  async function toggleTool(server: McpServerView, tool: McpToolFlag) {
    if (!server.server_id) return;
    const current = tools[server.registry_key] ?? [];
    const next = current.map((entry) => (entry.name === tool.name ? { ...entry, enabled: !entry.enabled } : entry));
    setTools((state) => ({ ...state, [server.registry_key]: next }));
    try {
      const response = await mcpClient.patchTools(server.server_id, next);
      setTools((state) => ({ ...state, [server.registry_key]: response.tools }));
    } catch (caught) {
      setTools((state) => ({ ...state, [server.registry_key]: current }));
      setError(caught instanceof Error ? caught.message : "工具开关保存失败。");
    }
  }

  if (!enabled) return null;

  return (
    <SettingsCard
      title="MCP Connectors"
      description="Enable the MCP servers your workspace can use, then connect your account so the agent can call their tools on your behalf."
      icon={<Plug className="h-5 w-5" />}
    >
      {error && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {error}
        </p>
      )}
      {loading ? (
        <p role="status" className="text-sm text-muted-foreground">
          加载连接器…
        </p>
      ) : (
        <div className="space-y-3">
          {servers.map((server) => {
            const state = connectAffordance(server);
            const rowBusy = busy === server.server_id || busy === `${server.server_id}:tools`;
            const toolList = tools[server.registry_key];
            return (
              <div
                key={server.registry_key}
                className={cn("rounded-md border p-3", !server.enabled && "opacity-60")}
                data-testid={`mcp-server-${server.registry_key}`}
                data-state={state}
              >
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-0.5">
                    <div className="flex items-center gap-2">
                      <p className="text-sm font-medium">{server.display_name}</p>
                      {server.requires_reauthorization && server.server_id && (
                        <span
                          className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-700"
                          data-testid="mcp-reauth-badge"
                        >
                          <AlertTriangle className="h-3 w-3" />
                          Reconnect
                        </span>
                      )}
                      {!server.requires_reauthorization && server.connected && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-600">
                          <Check className="h-3 w-3" />
                          Connected
                        </span>
                      )}
                    </div>
                    <p className="truncate text-xs text-muted-foreground">{server.description}</p>
                    <p className="text-xs text-muted-foreground">
                      {state === "not_enabled" && "Not enabled"}
                      {state === "in_settings" && "In Settings"}
                      {state === "connected" && (server.account_label || "Connected")}
                      {state === "connect" && "Not connected"}
                      {state === "reconnect" && "Reconnect required"}
                    </p>
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <SettingsSwitch
                      label={`启用 ${server.display_name}`}
                      checked={server.enabled}
                      onChange={(value) => void toggleEnabled(server, value)}
                    />
                    {state === "connect" && (
                      <button type="button" disabled={rowBusy} onClick={() => void connect(server)} className={outlineBtnCls}>
                        {rowBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                        Connect
                      </button>
                    )}
                    {state === "reconnect" && (
                      <button type="button" disabled={rowBusy} onClick={() => void connect(server)} className={cn(outlineBtnCls, "border-amber-500 text-amber-700")}>
                        {rowBusy ? <Loader2 className="h-3 w-3 animate-spin" /> : null}
                        Reconnect
                      </button>
                    )}
                    {state === "connected" && (
                      <button type="button" disabled={rowBusy} onClick={() => void disconnect(server)} className={outlineBtnCls}>
                        Disconnect
                      </button>
                    )}
                    {state === "in_settings" && (
                      <a href="/settings?section=connectors" className={outlineBtnCls}>
                        In Settings
                      </a>
                    )}
                  </div>
                </div>

                {server.connected && server.server_id && (
                  <div className="mt-3 border-t border-border/40 pt-2">
                    <div className="flex items-center gap-2">
                      <button type="button" onClick={() => void loadTools(server)} className={outlineBtnCls}>
                        Tools
                      </button>
                      <button type="button" onClick={() => void refreshTools(server)} className={outlineBtnCls} disabled={rowBusy}>
                        <RefreshCw className={cn("h-3 w-3", rowBusy && "animate-spin")} />
                        Refresh
                      </button>
                    </div>
                    {toolList && (
                      <ul className="mt-2 space-y-1">
                        {toolList.length === 0 && <li className="text-xs text-muted-foreground">No tools discovered yet.</li>}
                        {toolList.map((tool) => (
                          <li key={tool.name} className="flex items-center justify-between gap-3 text-xs">
                            <span className="truncate font-mono">{tool.name}</span>
                            <button
                              type="button"
                              onClick={() => void toggleTool(server, tool)}
                              className={cn(
                                "inline-flex items-center gap-1 rounded border px-1.5 py-0.5",
                                tool.enabled ? "border-emerald-600 text-emerald-700" : "border-border text-muted-foreground",
                              )}
                              aria-pressed={tool.enabled}
                            >
                              {tool.enabled ? <Check className="h-3 w-3" /> : <X className="h-3 w-3" />}
                              {tool.enabled ? "on" : "off"}
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </SettingsCard>
  );
}
