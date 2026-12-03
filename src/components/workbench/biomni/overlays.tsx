"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  BookOpen,
  Bug,
  Check,
  CheckCircle2,
  ChevronRight,
  CornerDownLeft,
  FlaskConical,
  Play,
  History,
  Mail,
  Link2,
  Lock,
  LogOut,
  Plus,
  Search,
  Settings,
  Settings2,
  Sparkles,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/client-auth";
import { useProjects } from "@/lib/hooks/use-projects";
import { useI18n, T } from "@/lib/i18n";
import type { ModelTier } from "@/lib/agent/biomni/model-tier";
import type { ListedFile, SidebarTask } from "@/components/workbench/biomni/BiomniShell";
import { WhatsNewView } from "@/components/workbench/biomni/WhatsNewView";

export type AnchorRect = { top: number; left: number; width: number; height: number };

export function rectOf(el: HTMLElement | null): AnchorRect {
  const r = el?.getBoundingClientRect();
  return {
    top: r?.top ?? 0,
    left: r?.left ?? 0,
    width: r?.width ?? 0,
    height: r?.height ?? 0,
  };
}

/* ------------------------------------------------------------------ *
 * Ctrl+K 命令面板 —— 结构照存档：标签页 + 仅此项目 + 搜索行 + 最近列表
 * ------------------------------------------------------------------ */

type SearchKind = "all" | "tasks" | "files" | "projects";
export type SearchHit = { id: string; title: string; sub: string; time: string; href: string };

/**
 * 文件命中直达预览：`previewFile` 用显示名（FilesView 的深链约定见
 * `FilesView.tsx` 的 `?previewFile=<name>`），`relPath` 随链接带上，
 * 同名文件也能看出命中的是哪一个。
 */
export function fileHitHref(file: { name: string; relPath?: string }): string {
  const params = new URLSearchParams();
  params.set("drive", "project-drive");
  // FilesView 的深链按显示名匹配（`?previewFile=<name>`，见 FilesView 的
  // URL→预览同步）；relPath 一并带上，同名文件也能区分是哪一个。
  params.set("previewFile", file.name);
  if (file.relPath) params.set("relPath", file.relPath);
  return `/files?${params.toString()}`;
}

/** `GET /api/files/search` 的条目（字段见该路由的响应契约）。 */
type ServerFileHit = {
  fileId: string;
  name: string;
  path: string;
  projectId: string;
  projectName: string;
  updatedAt: string;
};

/**
 * 跨项目文件命中直达：带 `projectId` 让 FilesView 切到该项目的云盘，
 * 再按 `path` 定位预览（FilesView 用 relPath 后缀匹配，项目相对路径同样成立）。
 */
export function serverFileHref(hit: { name: string; path: string; projectId: string }): string {
  const params = new URLSearchParams();
  params.set("drive", "project-drive");
  params.set("projectId", hit.projectId);
  params.set("previewFile", hit.name);
  params.set("relPath", hit.path);
  return `/files?${params.toString()}`;
}

/**
 * 命令面板的命中列表。纯函数，便于直接验证「仅此项目」是否真的过滤、
 * 文件命中是否带预览深链。
 */
export function buildSearchHits(args: {
  kind: SearchKind;
  query: string;
  tasks: SidebarTask[];
  files: ListedFile[];
  onlyProject: boolean;
  currentProjectId?: string;
  labels: { task: string; file: string; project: string };
  relTime?: (iso?: string) => string;
}): SearchHit[] {
  const { kind, tasks, files, onlyProject, currentProjectId, labels } = args;
  const relTime = args.relTime ?? rel;
  const kw = args.query.trim().toLowerCase();
  const scoped = onlyProject && Boolean(currentProjectId);
  const out: SearchHit[] = [];
  if (kind === "all" || kind === "tasks") {
    for (const t of tasks) {
      if (scoped && t.projectId && t.projectId !== currentProjectId) continue;
      if (kw && !t.title.toLowerCase().includes(kw)) continue;
      out.push({
        id: `t-${t.id}`,
        title: t.title,
        sub: labels.task,
        time: relTime(t.createdAt),
        href: `/workbench/t/${encodeURIComponent(t.conversationId)}`,
      });
    }
  }
  if (kind === "all" || kind === "files") {
    for (const f of files) {
      // 侧栏文件缺少 projectId（抓取回放）时按当前项目处理，不误删。
      if (scoped && f.projectId && f.projectId !== currentProjectId) continue;
      if (kw && !f.name.toLowerCase().includes(kw)) continue;
      out.push({
        id: `f-${f.id ?? f.name}`,
        title: f.name,
        sub: labels.file,
        time: relTime(f.createdAt),
        href: fileHitHref(f),
      });
    }
  }
  if (kind === "all" || kind === "projects") {
    const projects = ["快速任务"];
    for (const p of projects) {
      if (kw && !p.toLowerCase().includes(kw)) continue;
      out.push({ id: `p-${p}`, title: p, sub: labels.project, time: "", href: "/new" });
    }
  }
  return out;
}

export function CommandPalette({
  open,
  onClose,
  tasks,
  files,
  currentProjectId,
}: {
  open: boolean;
  onClose: () => void;
  tasks: SidebarTask[];
  files: ListedFile[];
  /** 「仅此项目」据此过滤任务与文件。 */
  currentProjectId?: string;
}) {
  const router = useRouter();
  const { tx, t } = useI18n();
  const [kind, setKind] = useState<SearchKind>("all");
  const [onlyProject, setOnlyProject] = useState(false);
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  /** 跨项目文件搜索（`GET /api/files/search`）的命中；本地侧栏只覆盖当前项目。 */
  const [serverFiles, setServerFiles] = useState<SearchHit[]>([]);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setCursor(0);
      setKind("all");
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  /**
   * 侧栏的 files 只有当前项目的云盘条目；输入关键词时再向服务端要一份
   * 「自己可读的全部项目」里的文件命中，两条来源合并展示。空查询不请求，
   * 缓 220ms 防抖，避免每敲一个字母打一次库。
   */
  useEffect(() => {
    const term = q.trim();
    if (!open || !term || (kind !== "all" && kind !== "files")) {
      setServerFiles((prev) => (prev.length ? [] : prev));
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ q: term, limit: "10" });
      if (onlyProject && currentProjectId) params.set("projectId", currentProjectId);
      fetch(`/api/files/search?${params.toString()}`, {
        headers: authHeaders(),
        signal: controller.signal,
      })
        .then((res) => (res.ok ? res.json() : null))
        .then((body: { results?: ServerFileHit[] } | null) => {
          if (!body?.results) return;
          setServerFiles(
            body.results.map((item) => ({
              id: `f-${item.fileId}`,
              title: item.name,
              sub: `${tx("文件")} · ${item.projectName}`,
              time: rel(item.updatedAt),
              href: serverFileHref(item),
            })),
          );
        })
        .catch(() => undefined);
    }, 220);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [currentProjectId, kind, onlyProject, open, q, tx]);

  const localHits = useMemo<SearchHit[]>(
    () =>
      buildSearchHits({
        kind,
        query: q,
        tasks,
        files,
        onlyProject,
        currentProjectId,
        labels: { task: tx("快速任务"), file: tx("文件"), project: tx("项目") },
      }),
    [currentProjectId, files, kind, onlyProject, q, tasks, tx],
  );

  const hits = useMemo<SearchHit[]>(() => {
    if (!serverFiles.length) return localHits;
    // 同一文件可能既在本地侧栏、又在服务端结果里：按 fileId 去重，服务端优先。
    const served = new Set(serverFiles.map((hit) => hit.id));
    return [...serverFiles, ...localHits.filter((hit) => !served.has(hit.id))];
  }, [localHits, serverFiles]);

  useEffect(() => {
    setCursor((c) => Math.min(c, Math.max(hits.length - 1, 0)));
  }, [hits.length]);

  if (!open) return null;

  const go = (href: string) => {
    onClose();
    router.push(href);
  };

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        role="dialog"
        aria-label="搜索任务"
        data-state="open"
        className="fixed left-1/2 top-[12%] z-50 grid w-full max-w-lg -translate-x-1/2 gap-4 overflow-hidden rounded-lg border bg-background p-0 shadow-2xl sm:max-w-4xl"
        style={{ maxHeight: "80vh" }}
      >
        <div className="flex h-full w-full flex-col overflow-hidden rounded-md bg-popover text-popover-foreground">
          <div className="flex items-center gap-2 border-b px-3 py-2">
            <div role="tablist" className="flex gap-1">
              {(
                [
                  ["all", tx("全部")],
                  ["tasks", tx("任务")],
                  ["files", tx("文件")],
                  ["projects", tx("项目")],
                ] as [SearchKind, string][]
              ).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  role="tab"
                  aria-selected={kind === k}
                  onClick={() => setKind(k)}
                  className={cn(
                    "rounded-md px-2.5 py-1 text-xs transition-colors",
                    kind === k
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            <label className="ml-auto flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <input
                type="checkbox"
                checked={onlyProject}
                onChange={(e) => setOnlyProject(e.target.checked)}
                className="peer h-4 w-4 shrink-0 rounded-sm border border-primary accent-[var(--primary-text)]"
              />
              <T>{"仅此项目"}</T></label>
          </div>

          <div className="relative">
            <div className="flex items-center border-b px-3">
              <Search className="mr-2 h-4 w-4 shrink-0 opacity-50" />
              <input
                ref={inputRef}
                type="text"
                role="combobox"
                aria-expanded="true"
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    onClose();
                  } else if (e.key === "ArrowDown") {
                    e.preventDefault();
                    setCursor((c) => Math.min(c + 1, hits.length - 1));
                  } else if (e.key === "ArrowUp") {
                    e.preventDefault();
                    setCursor((c) => Math.max(c - 1, 0));
                  } else if (e.key === "Enter" && hits[cursor]) {
                    e.preventDefault();
                    go(hits[cursor].href);
                  }
                }}
                placeholder={tx("查找过去的任务、消息或文件")}
                className="flex h-11 w-full rounded-md bg-transparent py-3 text-sm outline-none placeholder:text-muted-foreground"
              />
              <kbd className="pointer-events-none absolute right-3 top-1/2 flex h-4 -translate-y-1/2 items-center rounded border px-1.5 font-sans text-[10px] text-muted-foreground">
                esc
              </kbd>
            </div>
          </div>

          <div className="flex h-[min(60vh,520px)] min-h-0 shrink-0 flex-col">
            <div
              role="listbox"
              aria-label="建议"
              className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden p-1 text-foreground"
            >
              <div className="px-2 py-1.5 text-[11px] font-medium text-muted-foreground"><T>{"最近"}</T></div>
              <div role="group">
                {hits.length === 0 && (
                  <p className="px-2 py-6 text-center text-sm text-muted-foreground">
                    {kind === "files" && q.trim() ? t("files.searchEmpty") : tx("没有匹配结果")}
                  </p>
                )}
                {hits.map((h, i) => (
                  <div
                    key={h.id}
                    role="option"
                    aria-selected={i === cursor}
                    onClick={() => go(h.href)}
                    onMouseEnter={() => setCursor(i)}
                    className={cn(
                      "group flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none",
                      i === cursor && "bg-accent text-accent-foreground",
                    )}
                  >
                    <span className="truncate text-sm">{h.title}</span>
                    <span className="truncate text-xs text-muted-foreground">{h.sub}</span>
                    <span className="ml-auto shrink-0 text-xs text-muted-foreground">{h.time}</span>
                    <CornerDownLeft
                      className={cn(
                        "ml-1 h-3 w-3 shrink-0 text-muted-foreground",
                        i === cursor ? "opacity-100" : "opacity-0",
                      )}
                    />
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center gap-3 border-t px-3 py-2 text-[11px] text-muted-foreground">
              <span className="flex items-center gap-1">
                <Kbd>↑↓</Kbd> <T>{"移动"}</T></span>
              <span className="flex items-center gap-1">
                <Kbd>↵</Kbd> <T>{"打开"}</T></span>
              <span className="ml-auto flex items-center gap-1">
                <Kbd>Ctrl+K</Kbd> <T>{"打开/关闭"}</T></span>
              <span>
                {kind === "files" && q.trim()
                  ? t("files.searchCount", { count: hits.length })
                  : <>{hits.length} <T>{"个结果"}</T></>}
              </span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 项目下拉 —— 快速任务（默认）/ 所有最近任务 / 创建新项目
 * ------------------------------------------------------------------ */

export function ProjectPicker({
  anchor,
  current,
  currentProjectId,
  onClose,
}: {
  anchor: AnchorRect;
  current: string;
  /** 当前项目：任务列表入口据此落到「项目任务表」。 */
  currentProjectId?: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const { projects, defaultProjectId } = useProjects();
  // 侧栏「查看全部 / 所有最近任务」都指向项目任务表；没有项目上下文时退回项目页。
  const tasksHref = currentProjectId ? `/projects/${currentProjectId}/tasks` : "/workbench/projects";
  const others = projects.filter((project) => project.id !== defaultProjectId);
  const defaultName = projects.find((project) => project.id === defaultProjectId)?.name;
  // 行样式逐条对上游 popover 的 cmdk-item：mx-1 px-3、rounded-sm、py-1.5 text-sm；
  // 当前项目常亮 primary/30（上游同款，换主题后是蓝色而不是米黄），悬停加深；
  // 其余项目只在选中态走 accent/50。footer 两条统一 px-2。
  const rowBase =
    "relative mx-1 flex cursor-default select-none items-center gap-2 rounded-sm px-3 py-1.5 text-sm outline-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0";
  const rowCurrent = "bg-primary/40 hover:bg-primary/50";
  const rowIdle = "hover:bg-accent/50";
  const footerRow =
    "relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0 hover:bg-accent/50";
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="dialog"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 w-[280px] overflow-hidden rounded-xl border border-border bg-popover p-0 text-popover-foreground shadow-lg outline-none"
        style={{ top: anchor.top + anchor.height + 4, left: anchor.left }}
      >
        <div className="flex h-full w-full flex-col overflow-hidden rounded-none bg-popover text-popover-foreground">
          <div id="project-switcher-options" role="listbox" className="max-h-80 overflow-y-auto overflow-x-hidden pt-1">
            <div
              role="option"
              aria-selected={currentProjectId === defaultProjectId}
              title={defaultName || current}
              onClick={() => {
                onClose();
                router.push("/new");
              }}
              className={cn(rowBase, currentProjectId === defaultProjectId ? rowCurrent : rowIdle)}
            >
              <span className="block max-w-[240px] truncate">
                {defaultName === "默认项目" ? <T>{"快速任务"}</T> : defaultName || current}
                <span className="ml-1 text-muted-foreground"><T>{"(默认)"}</T></span>
              </span>
            </div>
            {others.map((project) => (
              <div
                key={project.id}
                role="option"
                aria-selected={currentProjectId === project.id}
                title={project.name}
                onClick={() => {
                  onClose();
                  router.push(`/projects/${encodeURIComponent(project.id)}/tasks`);
                }}
                className={cn(rowBase, currentProjectId === project.id ? rowCurrent : rowIdle)}
              >
                <span className="block max-w-[240px] truncate">{project.name}</span>
              </div>
            ))}
            <div className="sticky bottom-0 mt-1 border-t border-border bg-popover p-1">
              <div
                role="option"
                aria-selected={false}
                onClick={() => {
                  onClose();
                  router.push(tasksHref);
                }}
                className={footerRow}
              >
                <History className="h-4 w-4 text-muted-foreground" />
                <span className="truncate"><T>{"所有最近任务"}</T></span>
              </div>
              <div
                role="option"
                aria-selected={false}
                onClick={() => {
                  onClose();
                  router.push("/workbench/projects");
                }}
                className={footerRow}
              >
                <Plus className="h-4 w-4 text-muted-foreground" />
                <span className="truncate"><T>{"创建新项目"}</T></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 任务 ⋯ 菜单
 * ------------------------------------------------------------------ */

export function TaskMenu({
  anchor,
  task,
  onClose,
  onRename,
  onDelete,
  onDuplicate,
  onMoveToProject,
  groups,
  onMoveToGroup,
  onCreateGroup,
}: {
  anchor: AnchorRect;
  task: SidebarTask;
  onClose: () => void;
  onRename: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMoveToProject?: (projectId: string) => void;
  /** 当前项目的任务分组（`/api/projects/{p}/groups`）；缺省＝还没有分组入口。 */
  groups?: { id: string; name: string }[];
  /** `groupId = ""` 表示移出分组。 */
  onMoveToGroup?: (groupId: string) => void;
  /** 新建分组并返回是否成功；成功后菜单自行刷新分组列表。 */
  onCreateGroup?: (name: string) => Promise<boolean> | boolean;
}) {
  const { t } = useI18n();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [projectOpen, setProjectOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  const [groupDraft, setGroupDraft] = useState("");
  const [groupBusy, setGroupBusy] = useState(false);
  const [groupError, setGroupError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/projects?scope=owned", { headers: authHeaders(), cache: "no-store", signal: controller.signal });
        if (!response.ok) return;
        const body = (await response.json()) as { projects?: unknown };
        if (!Array.isArray(body.projects)) return;
        const rows = body.projects.filter((row): row is { id: string; name: string } => !!row && typeof row === "object" && typeof (row as { id?: unknown }).id === "string" && typeof (row as { name?: unknown }).name === "string");
        if (!controller.signal.aborted) setProjects(rows);
      } catch {
        /* The menu still works for rename/delete without the project list. */
      }
    })();
    return () => controller.abort();
  }, []);
  const items: { label: string; icon?: React.ReactNode; onClick: () => void; danger?: boolean }[] = [
    { label: t("common.rename"), onClick: onRename },
    {
      label: t("common.moveToProject"),
      icon: <ChevronRight className={"ml-auto h-4 w-4 transition-transform " + (projectOpen ? "rotate-90" : "")} />,
      onClick: () => setProjectOpen((value) => !value),
    },
    {
      label: t("common.moveToGroup"),
      icon: <ChevronRight className={"ml-auto h-4 w-4 transition-transform " + (groupOpen ? "rotate-90" : "")} />,
      onClick: () => setGroupOpen((value) => !value),
    },
    { label: t("common.duplicate"), onClick: onDuplicate },
  ];

  const menuWidth = 224;
  const estimatedHeight = 220;
  const viewportW = typeof window !== "undefined" && window.innerWidth > 0 ? window.innerWidth : 1280;
  const viewportH = typeof window !== "undefined" && window.innerHeight > 0 ? window.innerHeight : 800;
  const rawTop = anchor.top + anchor.height + 2;
  const top =
    rawTop + estimatedHeight > viewportH - 8
      ? Math.max(8, anchor.top - estimatedHeight - 2)
      : Math.max(8, rawTop);
  const left = Math.max(8, Math.min(anchor.left, viewportW - menuWidth - 8));

  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-56 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        style={{ position: "fixed", top, left }}
      >
        {items.map((it) => (
          <div
            key={it.label}
            role="menuitem"
            onClick={() => {
              it.onClick();
            }}
            className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
          >
            {it.label}
            {it.icon}
          </div>
        ))}
        {groupOpen ? (
          <div role="menu" aria-label={t("common.moveToGroup")} className="mb-1 ml-3 border-l border-border pl-2">
            {groups && groups.length > 0 ? (
              groups.map((group) => (
                <button
                  key={group.id}
                  type="button"
                  role="menuitem"
                  disabled={task.groupId === group.id}
                  onClick={() => {
                    onMoveToGroup?.(group.id);
                    onClose();
                  }}
                  className="flex w-full items-center rounded-sm px-2 py-1 text-left text-sm hover:bg-accent disabled:opacity-50"
                >
                  {group.name}
                </button>
              ))
            ) : (
              <div className="px-2 py-1 text-xs text-muted-foreground">{t("common.noGroups")}</div>
            )}
            {onMoveToGroup && task.groupId ? (
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  onMoveToGroup("");
                  onClose();
                }}
                className="flex w-full items-center rounded-sm px-2 py-1 text-left text-sm hover:bg-accent"
              >
                {t("common.removeFromGroup")}
              </button>
            ) : null}
            {onCreateGroup ? (
              <form
                onSubmit={async (event) => {
                  event.preventDefault();
                  const name = groupDraft.trim();
                  if (!name || groupBusy) return;
                  setGroupBusy(true);
                  setGroupError("");
                  try {
                    const ok = await onCreateGroup(name);
                    if (!ok) {
                      setGroupError(t("common.noGroups"));
                      return;
                    }
                    setGroupDraft("");
                  } finally {
                    setGroupBusy(false);
                  }
                }}
                className="mt-1 flex items-center gap-1 px-2 py-1"
              >
                <input
                  value={groupDraft}
                  onChange={(event) => setGroupDraft(event.target.value)}
                  placeholder={t("common.newGroup")}
                  className="min-w-0 flex-1 rounded border border-input bg-background px-1.5 py-0.5 text-xs focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                />
                <button
                  type="submit"
                  disabled={!groupDraft.trim() || groupBusy}
                  aria-label={t("common.newGroup")}
                  className="rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                </button>
              </form>
            ) : null}
            {groupError ? <div className="px-2 py-0.5 text-[10px] text-destructive">{groupError}</div> : null}
          </div>
        ) : null}
        {projectOpen ? (
          <div role="menu" aria-label={t("common.moveToProject")} className="mb-1 ml-3 border-l border-border pl-2">
            {projects.length === 0 ? (
              <div className="px-2 py-1 text-xs text-muted-foreground">{t("common.noProjects")}</div>
            ) : (
              projects.map((project) => (
                <button
                  key={project.id}
                  type="button"
                  role="menuitem"
                  disabled={project.id === task.projectId}
                  onClick={() => {
                    onMoveToProject?.(project.id);
                    onClose();
                  }}
                  className="flex w-full items-center rounded-sm px-2 py-1 text-left text-sm hover:bg-accent disabled:opacity-50"
                >
                  {project.name}
                </button>
              ))
            )}
          </div>
        ) : null}
        <div role="separator" className="-mx-1 my-1 h-px bg-muted" />
        <div
          role="menuitem"
          onClick={onDelete}
          className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent data-[danger=true]:text-destructive"
          data-danger="true"
        >
          {t("common.delete")}
        </div>
        <div className="px-2 pb-1 pt-1 text-[10px] text-muted-foreground">{task.title}</div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 分享会话
 * ------------------------------------------------------------------ */

export { ShareDialog } from "./SessionShareDialog";

/* ------------------------------------------------------------------ *
 * 重命名会话
 * ------------------------------------------------------------------ */

export function RenameDialog({
  task,
  onClose,
  onDone,
}: {
  task: SidebarTask;
  onClose: () => void;
  onDone: (title: string) => void;
}) {
  const [value, setValue] = useState(task.title);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const title = value.trim();
    if (!title || busy) return;
    setBusy(true);
    try {
      await onDone(title);
      onClose();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <form
        onSubmit={submit}
        className="fixed left-1/2 top-1/2 z-50 w-full max-w-sm -translate-x-1/2 -translate-y-1/2 space-y-4 rounded-lg border bg-background p-6 shadow-lg"
      >
        <h2 className="text-lg font-semibold tracking-tight"><T>{"重命名任务"}</T></h2>
        <input
          autoFocus
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <div className="flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-2 rounded-md border border-input px-3 py-2 text-sm hover:bg-accent"
          >
            <T>{"取消"}</T></button>
          <button
            type="submit"
            disabled={busy || !value.trim()}
            className="inline-flex items-center gap-2 rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            <T>{"保存"}</T></button>
        </div>
      </form>
    </div>
  );
}

/* ------------------------------------------------------------------ */

function Kbd({ children }: { children: React.ReactNode }) {
  return (
    <kbd className="inline-flex h-4 items-center rounded border px-1 font-sans text-[10px] leading-none text-muted-foreground">
      {children}
    </kbd>
  );
}

function rel(iso?: string) {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const d = Date.now() - t;
  const min = Math.floor(d / 60000);
  if (min < 60) return `${Math.max(min, 1)}分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}小时前`;
  return `${Math.floor(hr / 24)}天前`;
}


/* ------------------------------------------------------------------ *
 * 帮助菜单 —— rail 底部「帮助」按钮
 * 菜单项取自平台 i18n 的 sidebar 段（documentation / watchTutorial /
 * liveChat / joinSlack / reportBug）。上游是外链，这里保留同样入口，
 * 但目标集中到本站文档与反馈，避免跳到别家站点。
 * ------------------------------------------------------------------ */

const PYLON_WIDGET = "https://widget.usepylon.com/widget/0db52876-30ef-413e-8854-5a36923a71cc";

function openPylonChat(): void {
  const w = window as unknown as { Pylon?: ((...args: unknown[]) => void) & { q?: unknown[][] } };
  if (typeof w.Pylon !== "function") {
    const queued = ((...args: unknown[]) => queued.q?.push(args)) as ((...args: unknown[]) => void) & { q?: unknown[][] };
    queued.q = [];
    w.Pylon = queued;
    const script = document.createElement("script");
    script.src = PYLON_WIDGET;
    script.async = true;
    document.body.appendChild(script);
  }
  w.Pylon("show");
}

function SlackGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden="true">
      <rect x="10.2" y="2.5" width="3.2" height="8.2" rx="1.6" fill="#36C5F0" />
      <rect x="13.3" y="10.3" width="8.2" height="3.2" rx="1.6" fill="#2EB67D" />
      <rect x="10.6" y="13.3" width="3.2" height="8.2" rx="1.6" fill="#ECB22E" />
      <rect x="2.5" y="10.5" width="8.2" height="3.2" rx="1.6" fill="#E01E5A" />
    </svg>
  );
}

export function ReportBugPanel({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { locale } = useI18n();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [description, setDescription] = useState("");
  const [screenshot, setScreenshot] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [sent, setSent] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  async function submit() {
    if (!description.trim() || busy) {
      setError("请描述你遇到的问题。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/feedback", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          category: "bug",
          title: "报告错误",
          contact: email.trim() || name.trim(),
          content: [
            "Name: " + (name.trim() || "(not provided)"),
            "Email: " + (email.trim() || "(not provided)"),
            "",
            description.trim(),
            ...(screenshot ? ["", "Screenshot: " + screenshot.name] : []),
          ].join("\n"),
        }),
      });
      if (!response.ok) {
        const data = (await response.json().catch(() => ({}))) as { error?: string };
        setError(data.error || "提交失败，请稍后重试");
        return;
      }
      setSent(true);
      window.setTimeout(onClose, 700);
    } catch {
      setError("网络异常，请稍后重试");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[70] bg-black/10" onClick={onClose}>
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="报告错误"
        onClick={(event) => event.stopPropagation()}
        className="fixed bottom-3 right-3 top-3 flex w-[520px] max-w-[calc(100vw-24px)] flex-col overflow-y-auto rounded-2xl border border-border bg-background p-8 shadow-2xl"
      >
        <h2 className="mb-7 text-[30px] font-bold tracking-tight text-foreground"><T>{"报告错误"}</T></h2>

        <label className="mb-5 block text-[16px] text-foreground">
          <span className="mb-2 block">{locale === "en" ? "Name" : "姓名"}</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder={locale === "en" ? "Your Name" : "你的姓名"}
            className="h-12 w-full rounded-lg border border-border bg-background px-4 text-[15px] outline-none focus:border-foreground/40"
          />
        </label>

        <label className="mb-5 block text-[16px] text-foreground">
          <span className="mb-2 block">{locale === "en" ? "Email" : "邮箱"}</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="your.email@example.org"
            className="h-12 w-full rounded-lg border border-border bg-background px-4 text-[15px] outline-none focus:border-foreground/40"
          />
        </label>

        <label className="mb-5 block text-[16px] text-foreground">
          <span className="mb-2 block">{locale === "en" ? "Description (required)" : "描述（必填）"}</span>
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="请描述你遇到的问题..."
            className="h-40 w-full resize-none rounded-lg border border-border bg-background px-4 py-3 text-[15px] outline-none focus:border-foreground/40"
          />
        </label>

        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(event) => setScreenshot(event.target.files?.[0] ?? null)}
        />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="mb-5 h-12 w-full rounded-lg border border-border bg-background px-4 text-[15px] text-foreground transition-colors hover:bg-muted"
        >
          {screenshot ? screenshot.name : "Add a screenshot"}
        </button>

        {error ? <p className="mb-3 text-sm text-destructive">{error}</p> : null}
        {sent ? <p className="mb-3 text-sm text-emerald-700"><T>{"已提交，感谢反馈。"}</T></p> : null}

        <button
          type="button"
          disabled={busy || sent}
          onClick={() => void submit()}
          className="h-12 w-full rounded-lg bg-[#5b4bc4] px-4 text-[15px] font-medium text-white transition-colors hover:bg-[#4d3fb0] disabled:opacity-60"
        >
          {busy ? "正在提交…" : "提交错误报告"}
        </button>
        <button
          type="button"
          onClick={onClose}
          className="mt-4 h-12 w-full rounded-lg border border-border bg-background px-4 text-[15px] text-foreground transition-colors hover:bg-muted"
        >
          Cancel
        </button>
      </aside>
    </div>
  );
}

export const WHATS_NEW_RETURN_KEY = "bioagent:whats-new:returnTo";

/** 打开「最新动态」前记下原地址，关闭时据此回原页。 */
export function recordWhatsNewReturn(
  here: string,
  storage?: Pick<Storage, "setItem">,
): string {
  try {
    (storage ?? window.sessionStorage).setItem(WHATS_NEW_RETURN_KEY, here);
  } catch {
    /* 隐私模式下 sessionStorage 可能不可写：弹窗仍可关闭，只是不回跳。 */
  }
  return here;
}

/** 关闭后的跳转目标：只有记录值存在且不等于当前地址时才回跳，避免原地 push。 */
export function whatsNewCloseHref(here: string, returnTo: string | null | undefined): string {
  return returnTo && returnTo !== here ? returnTo : "";
}

/**
 * 「最新动态」弹窗：就地覆盖当前页，不再走 `/workbench/whats-new`（该路由不存在）。
 * 关闭时若地址已经变了，回到打开前记录的那一页。
 */
export function WhatsNewDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const router = useRouter();
  useEffect(() => {
    if (!open) return;
    recordWhatsNewReturn(window.location.pathname + window.location.search);
  }, [open]);

  if (!open) return null;
  const close = () => {
    let returnTo: string | null = null;
    try {
      returnTo = window.sessionStorage.getItem(WHATS_NEW_RETURN_KEY);
    } catch {
      returnTo = null;
    }
    onClose();
    const href = whatsNewCloseHref(window.location.pathname + window.location.search, returnTo);
    if (href) router.push(href);
  };

  return (
    <div className="fixed inset-0 z-[60] overflow-y-auto" data-testid="whats-new-dialog">
      <WhatsNewView onClose={close} />
    </div>
  );
}

export function HelpMenu({
  anchor,
  onClose,
  onReport,
  onWhatsNew,
}: {
  anchor: AnchorRect;
  onClose: () => void;
  onReport?: () => void;
  /** 「最新动态」就地开弹窗，不再跳一个不存在的路由。 */
  onWhatsNew?: () => void;
}) {
  const [openUp, setOpenUp] = useState(false);
  const [left, setLeft] = useState(anchor.left + anchor.width + 8);
  const [bottom, setBottom] = useState(8);
  const items: {
    label: string;
    icon: React.ReactNode;
    href?: string;
    external?: boolean;
    onClick?: () => void;
    disabled?: boolean;
    /** 不可用原因：读屏与 hover 都要能说出「为什么点不了」。 */
    disabledReason?: string;
  }[] = [
    { label: "支持", icon: <Mail className="h-4 w-4" />, onClick: openPylonChat },
    {
      label: "加入Slack",
      icon: <SlackGlyph className="h-4 w-4" />,
      disabled: true,
      disabledReason: "暂未开放：Slack 工作区还在内测，开放后这里会变成邀请入口",
    },
    { label: "报告错误", icon: <Bug className="h-4 w-4" />, onClick: () => onReport?.() },
    { label: "文档", icon: <BookOpen className="h-4 w-4" />, href: "/docs" },
    { label: "观看教程", icon: <Play className="h-4 w-4" />, href: "/docs/quickstart" },
    { label: "最新动态", icon: <Sparkles className="h-4 w-4" />, onClick: () => onWhatsNew?.() },
  ];

  useEffect(() => {
    const place = () => {
      const viewportHeight = window.innerHeight || 800;
      const viewportWidth = window.innerWidth || 1200;
      const menuHeight = 190;
      setOpenUp(anchor.top + menuHeight > viewportHeight - 8);
      setBottom(Math.max(8, viewportHeight - anchor.top + 8));
      setLeft(Math.min(Math.max(8, anchor.left + anchor.width + 8), Math.max(8, viewportWidth - 218)));
    };
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, [anchor]);

  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        aria-label="支持"
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 w-[210px] overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        style={{
          left,
          ...(openUp
            ? { bottom }
            : { top: anchor.top + anchor.height + 8 }),
          maxHeight: "calc(100vh - 16px)",
        }}
      >
        {items.map((it) =>
          it.disabled ? (
            <div
              key={it.label}
              role="menuitem"
              aria-disabled="true"
              aria-label={it.disabledReason ? `${it.label}（${it.disabledReason}）` : it.label}
              title={it.disabledReason || "暂未开放"}
              className="flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm text-muted-foreground opacity-60"
            >
              <span className="flex h-4 w-4 items-center justify-center">{it.icon}</span>
              {it.label}
            </div>
          ) : it.onClick ? (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              onClick={() => {
                it.onClick?.();
                onClose();
              }}
              className="flex w-full cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm outline-none transition-colors hover:bg-accent"
            >
              <span className="flex h-4 w-4 items-center justify-center text-muted-foreground">{it.icon}</span>
              {it.label}
            </button>
          ) : (
            <a
              key={it.label}
              href={it.href}
              role="menuitem"
              target={it.external ? "_blank" : undefined}
              rel={it.external ? "noreferrer" : undefined}
              onClick={onClose}
              className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
            >
              <span className="flex h-4 w-4 items-center justify-center text-muted-foreground">{it.icon}</span>
              {it.label}
            </a>
          ),
        )}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 项目设置 —— 侧栏标题右侧的齿轮
 * 面版只有两项：重命名 / 删除，删除走危险色。
 * ------------------------------------------------------------------ */

export function ProjectMenu({
  anchor,
  onClose,
  onRename,
  onShare,
  onDelete,
}: {
  anchor: AnchorRect;
  onClose: () => void;
  onRename: () => void;
  /** 分享项目（对齐上游项目菜单里的 Share project）。没有真实项目 id 时不渲染。 */
  onShare?: () => void;
  onDelete: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-44 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        style={{ position: "fixed", top: anchor.top + anchor.height + 6, left: anchor.left - 96 }}
      >
        <div className="flex items-center gap-2 rounded-sm bg-accent/70 px-2 py-1.5 text-sm font-medium">
          <Settings className="h-4 w-4" />
          {t("sidebar.projectSettings")}
        </div>
        {onShare ? (
          <div
            role="menuitem"
            onClick={onShare}
            className="mt-0.5 cursor-pointer select-none rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
          >
            {t("sidebar.shareProject")}
          </div>
        ) : null}
        <div
          role="menuitem"
          onClick={onRename}
          className={cn("cursor-pointer select-none rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent", !onShare && "mt-0.5")}
        >
          {t("sidebar.renameProject")}
        </div>
        <div
          role="menuitem"
          onClick={onDelete}
          className="cursor-pointer select-none rounded-sm px-2 py-1.5 text-sm text-destructive outline-none transition-colors hover:bg-destructive/10"
        >
          {t("sidebar.deleteProject")}
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 账户菜单 —— 左下角头像
 * 顶部是身份，下面两项：设置 / 退出登录。
 * ------------------------------------------------------------------ */

export function AccountMenu({
  anchor,
  initials,
  name,
  email,
  onClose,
  onSettings,
  onSignOut,
  onWhatsNew,
  onUpgrade,
}: {
  anchor: AnchorRect;
  initials: string;
  name: string;
  email: string;
  onClose: () => void;
  onSettings: () => void;
  onSignOut: () => void;
  /** 「功能介绍」就地开弹窗（原来跳 /workbench/whats-new 是死链）。 */
  onWhatsNew?: () => void;
  /** 升级到 Pro 入口（路由经由 upgrade-entry.ts）。 */
  onUpgrade?: () => void;
}) {
  const { t, locale } = useI18n();
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-64 overflow-hidden rounded-lg border bg-popover p-1 text-popover-foreground shadow-md"
        style={{
          position: "fixed",
          left: anchor.left + anchor.width + 10,
          top: Math.max(8, anchor.top + anchor.height - 192),
        }}
      >
        <div className="flex items-center gap-3 px-2 py-2.5">
          <span className="flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg bg-gradient-to-br from-[#8fa9f7] to-[#d9a4ef] text-xs font-semibold text-white">
            {initials}
          </span>
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{name}</p>
            <p className="truncate text-xs text-muted-foreground">{email}</p>
          </div>
        </div>
        <div role="separator" className="-mx-1 my-1 h-px bg-muted" />
        <button
          type="button"
          role="menuitem"
          onClick={onSettings}
          className="flex w-full cursor-pointer select-none items-center gap-2.5 rounded-sm px-2 py-2 text-sm outline-none transition-colors hover:bg-accent"
        >
          <Settings className="h-4 w-4 text-muted-foreground" />
          {t("account.settings")}
        </button>
        <button
          type="button"
          role="menuitem"
          onClick={() => {
            onClose();
            onWhatsNew?.();
          }}
          className="flex w-full cursor-pointer select-none items-center gap-2.5 rounded-sm px-2 py-2 text-sm outline-none transition-colors hover:bg-accent"
        >
          <BookOpen className="h-4 w-4 text-muted-foreground" />
          {locale === "en" ? "What's New" : "功能介绍"}
        </button>
        {onUpgrade ? (
          <button
            type="button"
            role="menuitem"
            data-testid="account-menu-upgrade"
            onClick={() => {
              onClose();
              onUpgrade();
            }}
            className="flex w-full cursor-pointer select-none items-center gap-2.5 rounded-sm px-2 py-2 text-sm font-medium text-primary outline-none transition-colors hover:bg-accent"
          >
            <Sparkles className="h-4 w-4 text-primary" />
            {locale === "en" ? "Upgrade to Pro" : "升级到 Pro"}
          </button>
        ) : null}
        <div role="separator" className="-mx-1 my-1 h-px bg-muted" />
        <button
          type="button"
          role="menuitem"
          onClick={onSignOut}
          className="flex w-full cursor-pointer select-none items-center gap-2.5 rounded-sm px-2 py-2 text-sm text-destructive outline-none transition-colors hover:bg-destructive/10"
        >
          <LogOut className="h-4 w-4" />
          {t("account.signOut")}
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 布局配置 —— 顶栏「布局」
 * 可切换的右侧分区（待办 / 结果 / 计算 / 笔记 / 集群），每项带勾选。
 * 这里接真实的显隐状态。
 *
 * 「集群」（swarm）是唯一默认关闭的一项：它只在这个线程真的开过 swarm、或者用户
 * 主动点了「按此计划开跑」之后才有内容，老任务与回放的像素因此完全不被动。
 * 面板位置与其他四项一致（同一个堆叠、同一个开关），这样"过程 vs 结果"只有一套
 * 布局语言，跟 Biomni Lab 的右侧分区栈对齐。
 * ------------------------------------------------------------------ */

export type LayoutPanelKey = "todo" | "results" | "compute" | "notes" | "swarm";

export const LAYOUT_PANELS: {
  key: LayoutPanelKey;
  labelKey:
    | "layout.todo"
    | "layout.results"
    | "layout.compute"
    | "layout.notes"
    | "layout.swarm";
}[] = [
  { key: "todo", labelKey: "layout.todo" },
  { key: "results", labelKey: "layout.results" },
  { key: "compute", labelKey: "layout.compute" },
  { key: "notes", labelKey: "layout.notes" },
  { key: "swarm", labelKey: "layout.swarm" },
];

export function LayoutMenu({
  anchor,
  visible,
  onToggle,
  onReset,
  onClose,
}: {
  anchor: AnchorRect;
  visible: Record<LayoutPanelKey, boolean>;
  onToggle: (key: LayoutPanelKey) => void;
  /** 四个分区被关光时用户只剩顶栏，必须有一个「一键恢复」的明确出口。 */
  onReset?: () => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const allOn = LAYOUT_PANELS.every((p) => visible[p.key] !== false);
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-48 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        style={{ position: "fixed", top: anchor.top + anchor.height + 4, left: anchor.left }}
      >
        <div className="px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
          {t("layout.config")}
        </div>
        {LAYOUT_PANELS.map((p) => {
          const on = visible[p.key];
          return (
            <button
              key={p.key}
              type="button"
              role="menuitemcheckbox"
              aria-checked={on}
              onClick={() => onToggle(p.key)}
              className="flex w-full cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
            >
              <span className="flex h-4 w-4 items-center justify-center rounded-[4px] border border-border">
                {on && <Check className="h-3 w-3 text-primary" strokeWidth={3} />}
              </span>
              <span className="flex-1 text-left">{t(p.labelKey)}</span>
            </button>
          );
        })}
        {onReset ? (
          <>
            <div className="my-1 h-px bg-border" />
            <button
              type="button"
              role="menuitem"
              disabled={allOn}
              onClick={onReset}
              data-layout-reset="1"
              className="flex w-full cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent"
            >
              {t("layout.reset")}
            </button>
          </>
        ) : null}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 模型选择 —— 输入卡右下「标准」
 * 抓到的菜单：标准（每日任务/最低额度）、Max（最强模型/最高额度）、
 * 分隔线、自定义（锁定，六模型，可直接进设置）、用量。
 * WP7-a：菜单对齐上游三档 standard/fast/max（CreateTaskRequest.model 的
 * 同一枚举）；档位只是请求体里的 `modelTier`，实际模型由服务端按部署 env
 * 解析，前端不再自带两档假设。
 * 20261128：上游枚举加了第 4 档 `adaptive`（按任务复杂度挑模型）。我们只在
 * API 侧接收它 —— `resolveTierModel()` 会把它解析成部署 env 里的一个固定模型，
 * 不做逐消息重选，所以菜单仍只给三档，理由见 MODEL_TIER_HINTS 的 `adaptive`。
 * ------------------------------------------------------------------ */

export type { ModelTier };

/**
 * 输入卡右下菜单的档位文案。label 走 i18n 词条（standard/max 已有词条），
 * Fast 沿用上游英文短名；hint 与既有菜单一致保留中文（本轮写作用域不含
 * `src/lib/i18n/messages.ts`，新 hint 尚未进词条表）。
 */
const MODEL_TIER_HINTS: Readonly<Record<ModelTier, string>> = {
  standard: "日常任务，消耗额度最低",
  fast: "低延迟轻量模型，响应更快",
  max: "最强模型，额度最高",
  // `adaptive` 只进 API 白名单。我们不做逐消息挑模型，`resolveTierModel()` 只把它
  // 解析成部署 env 指定的一个固定模型 —— 摆进菜单就是「选了但行为不变」的假选项。
  // 这里保留占位文案是为了让 Record 保持全覆盖：以后再加档位，编译期就必须显式决定。
  adaptive: "按部署配置选择模型，本机不做逐消息挑选",
};

/** Composer 提供三档：Standard / Max / Adaptive（剔除历史 fast 档，对齐上游选择器）。 */
const COMPOSER_TIER_KEYS: readonly ModelTier[] = ["standard", "max", "adaptive"];

export function ModelPicker({
  anchor,
  value,
  onChange,
  onClose,
  onOpenSettings,
}: {
  anchor: AnchorRect;
  value: ModelTier;
  onChange: (v: ModelTier) => void;
  onClose: () => void;
  onOpenSettings?: () => void;
}) {
  const label = (tier: ModelTier): string =>
    tier === "standard"
      ? "Standard"
      : tier === "max"
        ? "Max"
        : tier === "adaptive"
          ? "Adaptive"
          : "Fast";
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-64 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        style={{
          position: "fixed",
          top: Math.max(8, anchor.top - 12 - 180),
          left: anchor.left - 100,
        }}
      >
        <div role="group">
          {COMPOSER_TIER_KEYS.map((key) => {
            const checked = key === value;
            return (
              <div
                key={key}
                role="menuitemradio"
                aria-checked={checked}
                data-state={checked ? "checked" : "unchecked"}
                data-model-tier={key}
                onClick={() => {
                  onChange(key);
                  onClose();
                }}
                className="relative flex cursor-pointer select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none transition-colors hover:bg-accent"
              >
                <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                  {checked && <Check className="h-4 w-4" />}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm font-medium leading-5">{label(key)}</span>
                  <span className="text-xs leading-4 text-muted-foreground">
                    <T>{MODEL_TIER_HINTS[key]}</T>
                  </span>
                </span>
              </div>
            );
          })}
        </div>

        <div role="separator" className="-mx-1 my-1 h-px bg-muted" />

        <div
          role="menuitem"
          data-state="closed"
          onClick={() => {
            onClose();
            onOpenSettings?.();
          }}
          className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
        >
          <Settings2 className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="flex items-center gap-1.5 text-sm font-medium leading-5">
            <T>{"自定义"}</T><Lock className="h-4 w-4 shrink-0 text-primary" />
          </span>
          <span className="ml-auto shrink-0 text-xs leading-4 text-muted-foreground"><T>{"6 个模型"}</T></span>
          <ChevronRight className="ml-auto h-4 w-4 shrink-0" />
        </div>

        <div role="separator" className="-mx-1 my-1 h-px bg-muted" />

        <div
          role="menuitem"
          className="flex cursor-pointer select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
        >
          <FlaskConical className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="text-sm"><T>{"用量"}</T></span>
        </div>
      </div>
    </div>
  );
}


/* ------------------------------------------------------------------ *
 * Captured-session presentational pieces
 *
 * Data-driven cards for the 1:1 Biomni task page (analysis-complete capture).
 * Copy/status/title all come from the fixture; only layout and tokens live
 * here so both a live plan card and a captured plan card share one surface.
 * ------------------------------------------------------------------ */

export function PlanApprovalCard({
  title,
  status = "approved",
  statusLabel,
  approvedReply,
  children,
}: {
  title: string;
  status?: "approved" | "pending" | "rejected";
  statusLabel?: string;
  approvedReply?: string;
  children?: ReactNode;
}) {
  const label = statusLabel ?? (status === "approved" ? "Approved" : status === "pending" ? "Pending" : "Rejected");
  return (
    <div className="mt-3 overflow-hidden rounded-lg border border-border bg-card" data-plan-approval={status}>
      <div className="flex items-start justify-between gap-3 border-b border-border/60 px-3 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded border border-border bg-muted/50 text-muted-foreground">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <span className="min-w-0 truncate text-sm font-medium text-foreground" title={title}>
            {title}
          </span>
        </div>
        <span
          className={cn(
            "inline-flex shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-medium",
            status === "approved"
              ? "border-primary/50 bg-primary/20 text-foreground"
              : status === "rejected"
                ? "border-destructive/40 bg-destructive/10 text-destructive"
                : "border-border bg-muted/50 text-muted-foreground",
          )}
          data-plan-status={status}
        >
          {status === "approved" ? <Check className="h-3 w-3" strokeWidth={3} aria-hidden="true" /> : null}
          {label}
        </span>
      </div>
      {children ? <div className="px-3 py-2.5 text-sm [&_h2]:mt-4 [&_h2:first-child]:mt-0">{children}</div> : null}
      {approvedReply ? (
        <div className="border-t border-border/60 px-3 py-2 text-xs leading-relaxed text-muted-foreground" data-plan-approved-reply="true">
          {approvedReply}
        </div>
      ) : null}
    </div>
  );
}

export function SourceBadge({ count, label }: { count: number; label?: string }) {
  if (!count) return null;
  return (
    <span
      className="inline-flex items-center gap-1 whitespace-nowrap rounded px-1.5 py-0.5 text-xs text-muted-foreground"
      data-sources={count}
      title={label}
    >
      <Link2 className="h-3 w-3 shrink-0" aria-hidden="true" />
      {label ?? count + " sources"}
    </span>
  );
}

export function CapabilityNote({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p className="mt-4 flex items-start gap-2 border-t border-border/50 pt-3 text-xs leading-relaxed text-muted-foreground">
      <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">{text}</span>
    </p>
  );
}



export {
  ChatTraceSteps,
  TraceDisplayProvider,
  TraceTimeline,
  compactChatTraceSteps,
  formatDurationMs,
  toolStepTitle,
} from "./trace-timeline";
export type { TraceEvent } from "./trace-timeline";

