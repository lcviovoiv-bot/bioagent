"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { atlasApp } from "@/lib/atlas/catalog";

export function AtlasView({ appId }: { appId: string }) {
  return <AtlasRequest key={appId} appId={appId} />;
}

function AtlasRequest({ appId }: { appId: string }) {
  const [state, setState] = useState<{ appId: string; message: string } | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void loadAtlasStatus(appId, controller.signal, (message) => setState({ appId, message }));
    return () => controller.abort();
  }, [appId]);
  const message = state?.appId === appId ? state.message : "正在检查数据状态…";
  return <div className="mx-auto max-w-3xl space-y-4 p-8"><h1 className="text-2xl font-bold">{atlasApp(appId)?.name ?? "靶点图谱"}</h1><p role="status" className="text-muted-foreground">{message}</p></div>;
}

export function loadAtlasStatus(appId: string, signal: AbortSignal, update: (message: string) => void) {
  const show = (message: string) => { if (!signal.aborted) update(message); };
  return fetch(`/api/atlas/${encodeURIComponent(appId)}`, { headers: authHeaders(), cache: "no-store", signal })
      .then(async (res) => {
        if (res.status === 401) { show("请先登录以查看此应用。"); return; }
        if (res.status === 403) { show("您没有权限查看此应用。"); return; }
        if (res.status === 404) { show("未找到此应用。"); return; }
        if (!res.ok) { show("服务暂不可用，请稍后重试。"); return; }
        const result: unknown = await res.json();
        if (result && typeof result === "object" && "status" in result && result.status === "unavailable" &&
          "reason" in result && typeof result.reason === "string" && result.reason.trim()) {
          show(result.reason);
        } else show("数据状态未知。");
      }).catch(() => show("服务暂不可用，请稍后重试。"));
}
