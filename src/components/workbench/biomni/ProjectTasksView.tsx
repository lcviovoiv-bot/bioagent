"use client";

import { useI18n } from "@/lib/i18n";
import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus, Search, Share2 } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";

type Task = {
  id: string;
  conversationId: string;
  title: string;
  status: string;
  done?: boolean;
  createdAt: string;
  updatedAt?: string;
  projectId?: string;
};

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(date);
}

function relativeTime(value: string) {
  const time = new Date(value).getTime();
  if (Number.isNaN(time)) return "";
  const seconds = Math.max(0, Math.floor((Date.now() - time) / 1000));
  if (seconds < 60) return "just now";
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return minutes + "m ago";
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return hours + "h ago";
  const days = Math.floor(hours / 24);
  if (days < 7) return days + "d ago";
  const weeks = Math.floor(days / 7);
  return weeks + "w ago";
}

export function ProjectTasksView({ projectId }: { projectId: string }) {
  const { locale, t } = useI18n();
  const router = useRouter();
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [project, setProject] = useState<{ name: string; role: string } | null>(null);
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("all");

  useEffect(() => {
    let alive = true;
    let revision = 0;
    async function load() {
      const current = ++revision;
      try {
        const options = { headers: authHeaders(), cache: "no-store" as const };
        const resource = await fetch(`/api/projects/${encodeURIComponent(projectId)}`, options);
        if (!resource.ok) throw new Error(resource.status === 404 ? (locale === "en" ? "Project not found or access revoked." : "项目不存在或访问权限已撤销。") : String(resource.status));
        const access = await resource.json() as { project: { name: string }; role: string };
        const response = await fetch(`/api/conversations?projectId=${encodeURIComponent(projectId)}`, options);
        if (!response.ok) throw new Error(String(response.status));
        const data = (await response.json()) as { tasks?: Task[] };
        if (!alive || current !== revision) return;
        setProject({ name: access.project.name, role: access.role });
        setError("");
        // 过滤口径交给 `filtered`（与 `/api/conversations?projectId=` 的契约同一份），
        // 这里不能再按 `task.projectId === projectId` 硬裁一遍：接口刻意把「本人且
        // 未归属项目」的快速任务并入项目视图（见 `lib/workbench/tasks.ts` 的注释），
        // 硬过滤会把它们永久隐藏 —— 页面于是显示「还没有任务。」，而任务明明在库里。
        setTasks(data.tasks || []);
      } catch (cause) {
        if (alive && current === revision) {
          setTasks([]);
          setProject(null);
          setError(cause instanceof Error ? cause.message : "Unable to load tasks");
        }
      } finally {
        if (alive && current === revision) setLoading(false);
      }
    }
    void load();
    window.addEventListener("focus", load);
    return () => { alive = false; window.removeEventListener("focus", load); };
  }, [projectId, locale]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return tasks.filter((task) => {
      if (q && !task.title.toLowerCase().includes(q)) return false;
      if (status === "idle" && !task.done) return false;
      if (status === "attention" && task.done) return false;
      /*
       * 项目归属过滤：**只排除「明确属于别的项目」的行**。
       *
       * `projectId` 为空的行是快速任务（`POST /api/conversations` /
       * `POST /api/agent/sessions/create` 都允许不带项目），
       * `/api/conversations?projectId=` 明确把它们并入项目视图，因为硬过滤会让
       * 这些会话在任何项目视图下永久消失，用户看到的就是「最近会话没保存」。
       * 侧栏（`BiomniShell` 的 `!row.projectId || row.projectId === projectId`）
       * 已经是这个口径，两边必须一致，否则「查看全部」进去看到的是空表。
       */
      if (task.projectId && task.projectId !== projectId) return false;
      return true;
    }).sort((a, b) => new Date(b.updatedAt || b.createdAt).getTime() - new Date(a.updatedAt || a.createdAt).getTime());
  }, [projectId, query, status, tasks]);

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex h-20 shrink-0 items-center border-b border-border px-5 text-sm font-medium">{project?.name || (locale === "en" ? "Tasks" : "任务")}</div>
      <div className="flex-1 overflow-y-auto">
        <div className="mx-auto w-full max-w-[1500px] px-5 py-6">
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative min-w-[260px] max-w-[466px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={locale === "en" ? "Search tasks..." : "搜索任务…"}
                className="h-10 w-full rounded-md border border-transparent bg-muted/40 pl-9 pr-3 text-sm outline-none focus:border-border focus:bg-background"
              />
            </div>
            <select
              value={status}
              onChange={(event) => setStatus(event.target.value)}
              className="h-10 min-w-[170px] rounded-md border border-transparent bg-muted/40 px-3 text-sm outline-none focus:border-border focus:bg-background"
            >
              <option value="all">{locale === "en" ? "All statuses" : "全部状态"}</option>
              <option value="idle">{locale === "en" ? "Idle" : "空闲"}</option>
              <option value="attention">{locale === "en" ? "Attention" : "需关注"}</option>
            </select>
            {project && projectId !== "captured" ? (
              <Link
                href={`/projects/${encodeURIComponent(projectId)}/settings`}
                className="ml-auto inline-flex h-10 items-center gap-2 rounded-md border border-input px-4 text-sm font-medium hover:bg-accent"
              >
                <Share2 className="h-4 w-4" /> {locale === "en" ? "Share" : "分享"}
              </Link>
            ) : null}
            {project?.role === "owner" && <Link href={"/projects/" + encodeURIComponent(projectId)} className={cn("inline-flex h-10 items-center gap-2 rounded-md bg-[#C7D7FF] px-5 text-sm font-medium text-[#2F4C8F] hover:bg-[#B5C7FE]", (!projectId || projectId === "captured") && "ml-auto")}>
              <Plus className="h-4 w-4" /> {locale === "en" ? "Task" : "任务"}
            </Link>}
          </div>

          {error ? <p className="mt-6 text-sm text-destructive">{error}</p> : null}
          <div className="mt-12 overflow-hidden border-t border-border">
            <div className="grid grid-cols-[minmax(0,1fr)_140px_140px_210px] items-center gap-3 border-b border-border px-4 py-3 text-xs text-muted-foreground">
              <span>{locale === "en" ? "Name" : "名称"}</span><span>{locale === "en" ? "Status" : "状态"}</span><span>{locale === "en" ? "Last active" : "最近活动"}</span><span>{locale === "en" ? "Created" : "创建时间"}</span>
            </div>
            {loading ? <div className="px-4 py-10 text-sm text-muted-foreground">{locale === "en" ? "Loading tasks..." : "正在加载任务…"}</div> : null}
            {!loading && !error && filtered.length === 0 ? <div className="px-4 py-10 text-sm text-muted-foreground">{locale === "en" ? "No tasks yet." : "还没有任务。"}</div> : null}
            {filtered.map((task) => (
              <button
                key={task.id}
                type="button"
                onClick={() => router.push("/workbench/t/" + encodeURIComponent(task.conversationId))}
                className="grid w-full grid-cols-[minmax(0,1fr)_140px_140px_210px] items-center gap-3 border-b border-border px-4 py-4 text-left text-sm transition-colors hover:bg-muted/30"
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span className="truncate">{task.title || (locale === "en" ? "Untitled Session" : "未命名会话")}</span>
                  {/*
                   * 未归属项目的快速任务也在这张表里（接口契约要求），但要标出来：
                   * 否则用户会以为它属于当前项目。标签复用侧栏的「快速任务」文案，
                   * 不新造一套词。
                   */}
                  {!task.projectId ? (
                    <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
                      {t("sidebar.quickTask")}
                    </span>
                  ) : null}
                </span>
                <span>
                  <span className={cn("inline-flex rounded-full px-2.5 py-1 text-xs", task.done ? "bg-muted text-muted-foreground" : "bg-[#fbedd8] text-[#a55a1b]")}>
                    {task.done ? "Idle" : "Attention"}
                  </span>
                </span>
                <span className="text-muted-foreground">{relativeTime(task.updatedAt || task.createdAt)}</span>
                <span className="text-muted-foreground">{formatDate(task.createdAt)}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
