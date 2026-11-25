"use client";

import { useCallback, useEffect, useState } from "react";
import { Popover } from "@base-ui/react/popover";
import { Share2 } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { ProjectSharingView } from "./ProjectSharingView";
import { SessionShareContent } from "./SessionShareDialog";
import { TaskProjectSharing } from "./TaskProjectSharing";

export function ProjectSharePopover({ projectId, task }: {
  projectId: string;
  task?: { id: string; title: string };
}) {
  const { locale } = useI18n();
  const en = locale === "en";
  const [enabled, setEnabled] = useState(false);
  const onSharedChange = useCallback((shared: boolean) => {
    window.dispatchEvent(new CustomEvent("bioagent:session-share-change", { detail: { conversationId: task?.id, shared } }));
  }, [task?.id]);
  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/projects/" + encodeURIComponent(projectId) + "/workspace-access", {
      headers: authHeaders(), signal: controller.signal, cache: "no-store",
    }).then(response => {
      if (!controller.signal.aborted) setEnabled(response.ok);
    }).catch(() => {});
    return () => controller.abort();
  }, [projectId]);
  if (!enabled) return null;
  const label = en ? "Share project" : "分享项目";
  return (
    <Popover.Root>
      <Popover.Trigger aria-label={label} title={label} data-testid="project-share-trigger"
        className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
        <Share2 className="size-4" />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4} collisionPadding={16} className="z-50">
          <Popover.Popup aria-label={label} data-testid="share-popover"
            className="max-h-[min(80vh,var(--available-height))] w-[420px] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-md border bg-popover p-4 text-popover-foreground shadow-md outline-none">
            <Tabs defaultValue="project">
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="task" disabled={!task}
                  title={!task ? (en ? "Open a task to share its link" : "打开任务后即可分享其链接") : undefined}>{en ? "This task" : "此任务"}</TabsTrigger>
                <TabsTrigger value="project">{en ? "This project" : "此项目"}</TabsTrigger>
              </TabsList>
              <TabsContent value="project" className="mt-3">
                <ProjectSharingView key={projectId} projectId={projectId} compact />
              </TabsContent>
              {task && <TabsContent value="task" className="mt-3 space-y-3">
                <p className="truncate text-sm font-medium" title={task.title}>{task.title}</p>
                <TaskProjectSharing key={"project-access-" + task.id} conversationId={task.id} projectId={projectId} />
                <h3 className="text-sm font-medium">{en ? "Replay link" : "会话回放链接"}</h3>
                <SessionShareContent key={task.id} conversationId={task.id} title={task.title} onSharedChange={onSharedChange} />
              </TabsContent>}
            </Tabs>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}
