"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";
import { SettingsSwitch } from "./SettingsLayout";

async function readSharing(response: Response): Promise<{ shared: boolean; projectId?: string | null }> {
  if (!response.ok) throw new Error("project_sharing_request_failed");
  const body = await response.json();
  if (typeof body?.shared !== "boolean") throw new Error("invalid_project_sharing_response");
  return body;
}

export function TaskProjectSharing({ conversationId, projectId }: { conversationId: string; projectId: string }) {
  const { locale } = useI18n();
  const en = locale === "en";
  const url = "/api/conversations/" + encodeURIComponent(conversationId) + "/project-sharing";
  const [shared, setShared] = useState<boolean | null>(null);
  const [phase, setPhase] = useState<"loading" | "ready" | "saving" | "error" | "hidden" | "moved">("loading");
  const [attempt, setAttempt] = useState(0);
  const [saveError, setSaveError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(url, { headers: authHeaders(), cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 403 || response.status === 404) {
          setPhase("hidden");
          return;
        }
        const state = await readSharing(response);
        if (!controller.signal.aborted) {
          setShared(state.shared);
          setPhase(state.projectId !== undefined && state.projectId !== projectId ? "moved" : "ready");
        }
      } catch {
        if (!controller.signal.aborted) setPhase("error");
      }
    }
    void load();
    return () => controller.abort();
  }, [url, projectId, attempt]);

  function reload() {
    setPhase("loading");
    setAttempt(value => value + 1);
  }

  async function change(value: boolean) {
    if (phase !== "ready") return;
    setPhase("saving");
    setSaveError(false);
    try {
      const response = await fetch(url, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ shared: value, projectId }),
      });
      if (response.status === 409) {
        setPhase("moved");
        return;
      }
      setShared((await readSharing(response)).shared);
      setPhase("ready");
    } catch {
      // A lost PATCH response may have committed. Re-read the owner's actual grant.
      setSaveError(true);
      reload();
    }
  }

  if (phase === "hidden") return null;
  const label = en ? "Share with project" : "向项目成员共享此任务";
  return (
    <div className="space-y-1 border-b pb-3">
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium">{label}</span>
        {(phase === "ready" || phase === "saving") && shared !== null &&
          <fieldset disabled={phase === "saving"} className="flex disabled:opacity-60">
            <SettingsSwitch label={label} checked={shared} onChange={change} />
          </fieldset>}
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {phase === "loading" ? (en ? "Loading sharing status…" : "正在读取共享状态…")
          : phase === "saving" ? (en ? "Saving…" : "正在保存…")
          : phase === "error" ? (en ? "Couldn’t load the sharing status." : "无法读取当前共享状态。")
          : phase === "moved" ? (en ? "This task’s project changed. Reopen the task to manage sharing." : "任务所属的项目已更改。请重新打开任务以管理共享。")
          : shared ? (en ? "Project members can view this task." : "项目成员可以查看此任务。")
          : (en ? "This task is private in the project." : "此任务在项目内仅自己可见。")}
      </p>
      {phase === "error" && <button type="button" onClick={reload} className="text-xs underline">{en ? "Retry" : "重试"}</button>}
      {saveError && phase === "ready" && <p role="alert" className="text-xs text-destructive">
        {en ? "Couldn’t confirm the change. The current setting is shown above." : "未能确认此次更改，已重新读取当前共享状态。"}
      </p>}
    </div>
  );
}
