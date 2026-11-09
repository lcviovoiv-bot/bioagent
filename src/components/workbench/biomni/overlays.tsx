"use client";

import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Brain,
  BookOpen,
  Bug,
  Check,
  CheckCircle2,
  ChevronRight,
  Code2,
  Eye,
  Wrench,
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
  Share2,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { authHeaders } from "@/lib/client-auth";
import { useI18n, T } from "@/lib/i18n";
import type { ListedFile, SidebarTask } from "@/components/workbench/biomni/BiomniShell";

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
type Hit = { id: string; title: string; sub: string; time: string; href: string };

export function CommandPalette({
  open,
  onClose,
  tasks,
  files,
}: {
  open: boolean;
  onClose: () => void;
  tasks: SidebarTask[];
  files: ListedFile[];
}) {
  const router = useRouter();
  const { tx } = useI18n();
  const [kind, setKind] = useState<SearchKind>("all");
  const [onlyProject, setOnlyProject] = useState(false);
  const [q, setQ] = useState("");
  const [cursor, setCursor] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (open) {
      setQ("");
      setCursor(0);
      setKind("all");
      setTimeout(() => inputRef.current?.focus(), 30);
    }
  }, [open]);

  const hits = useMemo<Hit[]>(() => {
    const kw = q.trim().toLowerCase();
    const out: Hit[] = [];
    if (kind === "all" || kind === "tasks") {
      for (const t of tasks) {
        if (kw && !t.title.toLowerCase().includes(kw)) continue;
        out.push({
          id: `t-${t.id}`,
          title: t.title,
          sub: tx("快速任务"),
          time: rel(t.createdAt),
          href: `/workbench/t/${encodeURIComponent(t.conversationId)}`,
        });
      }
    }
    if (kind === "all" || kind === "files") {
      for (const f of files) {
        if (kw && !f.name.toLowerCase().includes(kw)) continue;
        out.push({
          id: `f-${f.id ?? f.name}`,
          title: f.name,
          sub: tx("文件"),
          time: rel(f.createdAt),
          href: "/workbench/files",
        });
      }
    }
    if (kind === "all" || kind === "projects") {
      const projects = ["快速任务"];
      for (const p of projects) {
        if (kw && !p.toLowerCase().includes(kw)) continue;
        out.push({ id: `p-${p}`, title: p, sub: tx("项目"), time: "", href: "/workbench" });
      }
    }
    return out;
  }, [kind, q, tasks, files, tx]);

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
                  <p className="px-2 py-6 text-center text-sm text-muted-foreground"><T>{"没有匹配结果"}</T></p>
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
              <span>{hits.length} <T>{"个结果"}</T></span>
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
  onClose,
}: {
  anchor: AnchorRect;
  current: string;
  onClose: () => void;
}) {
  const router = useRouter();
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="dialog"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="fixed z-50 overflow-hidden rounded-md border bg-popover text-popover-foreground shadow-md"
        style={{ top: anchor.top + anchor.height + 4, left: anchor.left, width: 280 }}
      >
        <div className="flex h-full w-full flex-col overflow-hidden rounded-none bg-popover text-popover-foreground">
          <div role="listbox" className="max-h-80 overflow-y-auto overflow-x-hidden pt-1">
            <div
              role="option"
              onClick={() => {
                onClose();
                router.push("/workbench");
              }}
              className="relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent"
            >
              <span className="block max-w-[240px] truncate">
                {current}
                <span className="ml-1 text-muted-foreground"><T>{"(默认)"}</T></span>
              </span>
            </div>
          </div>
          <div className="sticky bottom-0 mt-1 border-t border-border bg-popover p-1">
            <div
              role="option"
              onClick={() => {
                onClose();
                router.push("/workbench");
              }}
              className="relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent"
            >
              <History className="h-4 w-4 text-muted-foreground" />
              <span className="truncate"><T>{"所有最近任务"}</T></span>
            </div>
          </div>
          <div className="border-t border-border p-1">
            <div
              role="option"
              onClick={() => {
                onClose();
                router.push("/workbench/projects");
              }}
              className="relative flex cursor-default select-none items-center gap-2 rounded-sm px-2 py-1.5 text-sm outline-none hover:bg-accent"
            >
              <Plus className="h-4 w-4 text-muted-foreground" />
              <span className="truncate"><T>{"创建新项目"}</T></span>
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
}: {
  anchor: AnchorRect;
  task: SidebarTask;
  onClose: () => void;
  onRename: () => void;
  onDelete: () => void;
  onDuplicate: () => void;
  onMoveToProject?: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const [projects, setProjects] = useState<{ id: string; name: string }[]>([]);
  const [projectOpen, setProjectOpen] = useState(false);
  const [groupOpen, setGroupOpen] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/projects", { headers: authHeaders(), cache: "no-store", signal: controller.signal });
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

  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-56 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        style={{ position: "fixed", top: anchor.top + anchor.height + 2, left: anchor.left }}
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
            <div className="px-2 py-1 text-xs text-muted-foreground">{t("common.noGroups")}</div>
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

export function ShareDialog({
  open,
  onClose,
  title,
  conversationId,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  conversationId: string;
}) {
  const [access, setAccess] = useState<"anyone" | "invited">("anyone");
  const [withFiles, setWithFiles] = useState(false);
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open) {
      setLink("");
      setAccess("anyone");
      setWithFiles(false);
      setCopied(false);
      setError("");
      return;
    }
    if (!conversationId) return;
    let alive = true;
    fetch("/api/share?conversationId=" + encodeURIComponent(conversationId), { headers: authHeaders(), cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { links?: { url: string; access: string; includeFiles: boolean }[] } | null) => {
        const current = body?.links?.[0];
        if (!alive || !current) return;
        setLink(current.url);
        setAccess(current.access === "invited" ? "invited" : "anyone");
        setWithFiles(current.includeFiles);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [open, conversationId]);

  async function createLink() {
    if (!conversationId || busy) return;
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/share", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ conversationId, access, includeFiles: withFiles }),
      });
      const body = (await res.json().catch(() => ({}))) as { link?: { url: string }; error?: string };
      if (!res.ok || !body.link) throw new Error(body.error || "share_failed");
      setLink(body.link.url);
      setCopied(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "share_failed");
    } finally {
      setBusy(false);
    }
  }

  async function revoke() {
    if (!link || busy) return;
    const token = link.split("/").pop() || "";
    setBusy(true);
    try {
      await fetch("/api/share?token=" + encodeURIComponent(token), { method: "DELETE", headers: authHeaders() });
      setLink("");
      setCopied(false);
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div className="fixed inset-0 z-50">
      <div className="absolute inset-0 bg-black/40" onClick={onClose} />
      <div
        role="dialog"
        data-state="open"
        className="fixed left-1/2 top-1/2 z-50 grid w-full max-w-lg -translate-x-1/2 -translate-y-1/2 gap-4 rounded-lg border bg-background p-6 shadow-lg"
      >
        <div className="flex min-w-0 flex-col space-y-1.5 text-left">
          <h2 className="flex items-center gap-2 text-lg font-semibold leading-none tracking-tight">
            <Share2 className="h-5 w-5" />
            <T>{"分享会话"}</T></h2>
          <p className="break-words text-sm text-muted-foreground">{title}</p>
        </div>

        <div className="min-w-0 space-y-4 py-4">
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              <T>{"创建公开链接，让任何人无需登录即可查看此会话的回放。您可以随时撤销访问权限。"}</T></p>
            <div className="space-y-2">
              <span className="text-sm font-medium"><T>{"访问权限"}</T></span>
              <div className="space-y-1.5">
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="share-access"
                    checked={access === "anyone"}
                    onChange={() => setAccess("anyone")}
                    className="h-3.5 w-3.5"
                  />
                  Anyone with the link
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-sm">
                  <input
                    type="radio"
                    name="share-access"
                    checked={access === "invited"}
                    onChange={() => setAccess("invited")}
                    className="h-3.5 w-3.5"
                  />
                  Only invited users
                </label>
              </div>
            </div>

            <label className="block cursor-pointer py-1">
              <div className="flex items-start gap-3">
                <input
                  type="checkbox"
                  checked={withFiles}
                  onChange={(e) => setWithFiles(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded border-border"
                />
                <div className="space-y-1">
                  <div className="text-sm font-medium"><T>{"包含BioAgent生成的文件"}</T></div>
                  <p className="text-xs leading-5 text-muted-foreground">
                    <T>{"分享此会话中BioAgent生成的结果文件，以便查看者可以从回放中预览和下载。"}</T></p>
                  <p className="text-xs leading-5 text-muted-foreground">
                    <T>{"这仅适用于会话回放中BioAgent生成的文件。"}</T></p>
                </div>
              </div>
            </label>

            <button
              type="button"
              disabled={busy}
              onClick={() => void createLink()}
              className="inline-flex items-center justify-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              <Link2 className="h-4 w-4" />
              {busy ? "正在创建…" : link ? "重新创建分享链接" : "创建分享链接"}
            </button>
            {error ? <p className="text-xs text-destructive">{error === "conversation_not_found" ? "会话不存在或无权分享。" : "分享链接创建失败。"}</p> : null}
            {link && (
              <div className="space-y-2 rounded-md bg-muted/50 px-3 py-2">
                <p className="break-all text-xs text-muted-foreground">{link}</p>
                <div className="flex items-center gap-3 text-xs font-medium">
                  <button
                    type="button"
                    className="inline-flex items-center gap-1 text-foreground"
                    onClick={() => {
                      const copiedText = navigator.clipboard?.writeText(link);
                      if (!copiedText) {
                        setCopied(false);
                        return;
                      }
                      void copiedText.then(() => setCopied(true)).catch(() => setCopied(false));
                    }}
                  >
                    {copied ? <Check className="h-3.5 w-3.5" /> : <Link2 className="h-3.5 w-3.5" />}
                    {copied ? "已复制" : "复制链接"}
                  </button>
                  <button type="button" className="text-muted-foreground hover:text-foreground" onClick={() => void revoke()}>
                    <T>{"撤销"}</T></button>
                </div>
              </div>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="absolute right-4 top-4 rounded-sm opacity-70 transition-opacity hover:opacity-100"
          aria-label="关闭"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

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
          <span className="mb-2 block">Name</span>
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Your Name"
            className="h-12 w-full rounded-lg border border-border bg-background px-4 text-[15px] outline-none focus:border-foreground/40"
          />
        </label>

        <label className="mb-5 block text-[16px] text-foreground">
          <span className="mb-2 block">Email</span>
          <input
            type="email"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="your.email@example.org"
            className="h-12 w-full rounded-lg border border-border bg-background px-4 text-[15px] outline-none focus:border-foreground/40"
          />
        </label>

        <label className="mb-5 block text-[16px] text-foreground">
          <span className="mb-2 block">Description (required)</span>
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

export function HelpMenu({
  anchor,
  onClose,
  onReport,
}: {
  anchor: AnchorRect;
  onClose: () => void;
  onReport?: () => void;
}) {
  const [openUp, setOpenUp] = useState(false);
  const [left, setLeft] = useState(anchor.left + anchor.width + 8);
  const [bottom, setBottom] = useState(8);
  const items: { label: string; icon: React.ReactNode; href?: string; external?: boolean; onClick?: () => void; disabled?: boolean }[] = [
    { label: "支持", icon: <Mail className="h-4 w-4" />, onClick: openPylonChat },
    { label: "加入Slack", icon: <SlackGlyph className="h-4 w-4" />, disabled: true },
    { label: "报告错误", icon: <Bug className="h-4 w-4" />, onClick: () => onReport?.() },
    { label: "文档", icon: <BookOpen className="h-4 w-4" />, href: "/docs" },
    { label: "观看教程", icon: <Play className="h-4 w-4" />, href: "/docs/quickstart" },
    { label: "最新动态", icon: <Sparkles className="h-4 w-4" />, href: "/workbench/whats-new" },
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
              title="暂未开放"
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
  onDelete,
}: {
  anchor: AnchorRect;
  onClose: () => void;
  onRename: () => void;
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
        <div
          role="menuitem"
          onClick={onRename}
          className="mt-0.5 cursor-pointer select-none rounded-sm px-2 py-1.5 text-sm outline-none transition-colors hover:bg-accent"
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
}: {
  anchor: AnchorRect;
  initials: string;
  name: string;
  email: string;
  onClose: () => void;
  onSettings: () => void;
  onSignOut: () => void;
}) {
  const { t, locale } = useI18n();
  const router = useRouter();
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
            router.push("/workbench/whats-new");
          }}
          className="flex w-full cursor-pointer select-none items-center gap-2.5 rounded-sm px-2 py-2 text-sm outline-none transition-colors hover:bg-accent"
        >
          <BookOpen className="h-4 w-4 text-muted-foreground" />
          {locale === "en" ? "What's New" : "功能介绍"}
        </button>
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
 * 可切换的右侧分区（待办 / 结果 / 计算 / 笔记），每项带勾选。
 * 这里接真实的显隐状态。
 * ------------------------------------------------------------------ */

export type LayoutPanelKey = "todo" | "results" | "compute" | "notes";

export const LAYOUT_PANELS: {
  key: LayoutPanelKey;
  labelKey: "layout.todo" | "layout.results" | "layout.compute" | "layout.notes";
}[] = [
  { key: "todo", labelKey: "layout.todo" },
  { key: "results", labelKey: "layout.results" },
  { key: "compute", labelKey: "layout.compute" },
  { key: "notes", labelKey: "layout.notes" },
];

export function LayoutMenu({
  anchor,
  visible,
  onToggle,
  onClose,
}: {
  anchor: AnchorRect;
  visible: Record<LayoutPanelKey, boolean>;
  onToggle: (key: LayoutPanelKey) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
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
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 模型选择 —— 输入卡右下「标准」
 * 抓到的菜单：标准（每日任务/最低额度）、Max（最强模型/最高额度）、
 * 分隔线、自定义（锁定，六模型，可直接进设置）、用量。
 * ------------------------------------------------------------------ */

export type ModelTier = "standard" | "max";

export const MODEL_TIERS: { key: ModelTier; label: string; hint: string }[] = [
  { key: "standard", label: "标准", hint: "日常任务，消耗额度最低" },
  { key: "max", label: "Max", hint: "最强模型，额度最高" },
];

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
  return (
    <div className="fixed inset-0 z-40" onClick={onClose}>
      <div
        role="menu"
        data-state="open"
        onClick={(e) => e.stopPropagation()}
        className="z-50 w-64 overflow-hidden rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        style={{
          position: "fixed",
          top: Math.max(8, anchor.top - 12 - 132),
          left: anchor.left - 100,
        }}
      >
        <div role="group">
          {MODEL_TIERS.map((t) => {
            const checked = t.key === value;
            return (
              <div
                key={t.key}
                role="menuitemradio"
                aria-checked={checked}
                data-state={checked ? "checked" : "unchecked"}
                onClick={() => {
                  onChange(t.key);
                  onClose();
                }}
                className="relative flex cursor-pointer select-none items-center rounded-sm py-1.5 pl-8 pr-2 text-sm outline-none transition-colors hover:bg-accent"
              >
                <span className="absolute left-2 flex h-3.5 w-3.5 items-center justify-center">
                  {checked && <Check className="h-4 w-4" />}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm font-medium leading-5">{t.label}</span>
                  <span className="text-xs leading-4 text-muted-foreground">{t.hint}</span>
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



/* ------------------------------------------------------------------ *
 * Generic Biomni trace renderer (task-9)
 *
 * One timeline for every assistant turn: thinking, tool call/results,
 * execute/observation blocks, plan + approval, citations, final answer and
 * errors. Fed by persisted/streamed a1Events (normalized in BiomniWorkbench),
 * so a real turn and the captured replay use the exact same renderer.
 * Only events that actually exist are rendered; unknown payloads fall back to
 * a neutral step row instead of being invented.
 * ------------------------------------------------------------------ */

export type TraceEvent =
  | { kind: "thinking"; round: number; text: string }
  | {
      kind: "tool";
      round: number;
      name: string;
      args?: string;
      status?: "running" | "done" | "error";
      text?: string;
    }
  | { kind: "tool_result"; round: number; name?: string; text: string; isError?: boolean }
  | { kind: "execute"; round: number; text: string }
  | { kind: "observation"; round: number; text: string }
  | { kind: "answer"; round: number; text: string }
  | {
      kind: "plan";
      round: number;
      title: string;
      status: "approved" | "pending" | "rejected" | "draft";
      statusLabel?: string;
      /** Real plan body when the backend persists it with the plan event. */
      bodyMarkdown?: string;
      steps?: { label: string; state?: string }[];
    }
  | { kind: "approved"; round: number; title?: string }
  | { kind: "sources"; round: number; count: number }
  | { kind: "error"; round: number; text: string }
  | { kind: "step"; round: number; label: string; text?: string };

function traceRoundLabel(round: number): string {
  return "Round " + (round + 1);
}

function TraceRoundChip({ round }: { round: number }) {
  return (
    <span className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 text-[10px] tabular-nums text-muted-foreground">
      {traceRoundLabel(round)}
    </span>
  );
}

function TraceRow({ event }: { event: TraceEvent }) {
  if (event.kind === "thinking") {
    return (
      <div className="rounded-md border border-border/70 bg-background/60 px-2.5 py-2" data-trace-step="thinking">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-border text-muted-foreground">
            <Brain className="h-2.5 w-2.5" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-medium text-foreground/80">Thinking</span>
          <TraceRoundChip round={event.round} />
        </div>
        <div className="mt-1 whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/90">
          {event.text}
        </div>
      </div>
    );
  }
  if (event.kind === "tool") {
    return (
      <div className="rounded-md border border-border/70 bg-card px-2.5 py-2" data-trace-step="tool" data-tool-name={event.name}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="flex h-3.5 w-3.5 items-center justify-center rounded-full border border-border text-muted-foreground">
            <Wrench className="h-2.5 w-2.5" aria-hidden="true" />
          </span>
          <span className="text-[11px] font-medium text-foreground/80">Tool</span>
          <span className="rounded border border-border/70 bg-muted/50 px-1 py-0.5 font-mono text-[10px] text-foreground">
            {event.name}
          </span>
          {event.status ? (
            <span
              className={cn(
                "h-1.5 w-1.5 rounded-full",
                event.status === "running" ? "animate-pulse bg-primary" : event.status === "error" ? "bg-destructive" : "bg-muted-foreground/50",
              )}
              aria-label={event.status}
            />
          ) : null}
          <TraceRoundChip round={event.round} />
        </div>
        {event.args ? (
          <pre className="m-0 mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/40 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
            {event.args}
          </pre>
        ) : null}
        {event.text ? (
          <pre className="m-0 mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/20 p-2 font-mono text-[11px] leading-relaxed text-foreground/80">
            {event.text}
          </pre>
        ) : null}
      </div>
    );
  }
  if (event.kind === "tool_result") {
    return (
      <details open className="rounded-md border border-border/70 bg-muted/30" data-trace-step="tool_result">
        <summary className="flex cursor-pointer select-none items-center gap-1.5 px-2.5 py-1.5 text-[11px] text-muted-foreground">
          <ChevronRight className="h-3 w-3" aria-hidden="true" />
          <span className="font-medium text-foreground/80">Result</span>
          {event.name ? <span className="font-mono text-[10px]">{event.name}</span> : null}
          {event.isError ? <span className="text-destructive">error</span> : null}
          <TraceRoundChip round={event.round} />
        </summary>
        <pre className="m-0 max-h-56 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
          {event.text}
        </pre>
      </details>
    );
  }
  if (event.kind === "execute") {
    return (
      <div className="overflow-hidden rounded-md border border-border/70 bg-muted/50" data-trace-step="execute">
        <div className="flex items-center justify-between border-b border-border/60 px-2 py-1">
          <span className="font-mono text-[10px] uppercase tracking-wider text-muted-foreground">python</span>
          <TraceRoundChip round={event.round} />
        </div>
        <pre className="m-0 max-h-64 overflow-auto whitespace-pre bg-transparent p-2 font-mono text-[11px] leading-relaxed text-foreground">
          {event.text}
        </pre>
      </div>
    );
  }
  if (event.kind === "observation") {
    return (
      <details open className="rounded-md border border-border/70 bg-muted/40" data-trace-step="observation">
        <summary className="flex cursor-pointer select-none items-center gap-1.5 px-2 py-1 text-[11px] text-muted-foreground">
          <Eye className="h-3 w-3" aria-hidden="true" />
          Observation
          <TraceRoundChip round={event.round} />
        </summary>
        <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap break-words border-t border-border/60 p-2 font-mono text-[11px] leading-relaxed text-foreground/90">
          {event.text}
        </pre>
      </details>
    );
  }
  if (event.kind === "answer") {
    return (
      <div className="rounded-md border border-primary/30 bg-primary/5 p-2 text-xs leading-relaxed text-foreground" data-trace-step="answer">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium text-foreground/80">
          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
          Answer
          <TraceRoundChip round={event.round} />
        </div>
        <div className="whitespace-pre-wrap break-words">{event.text}</div>
      </div>
    );
  }
  if (event.kind === "plan") {
    return (
      <div className="rounded-md border border-primary/40 bg-primary/10 px-2.5 py-2" data-trace-step="plan" data-plan-status={event.status}>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] font-medium text-foreground/80">Plan</span>
          <span className="min-w-0 flex-1 truncate text-xs text-foreground">{event.title}</span>
          <span className="rounded-full border border-primary/40 bg-primary/20 px-1.5 py-0.5 text-[10px] text-foreground">
            {event.statusLabel ?? event.status}
          </span>
        </div>
        {event.steps?.length ? (
          <ol className="mt-1 space-y-0.5 pl-4 text-[11px] text-muted-foreground">
            {event.steps.map((step, i) => (
              <li key={step.label + i} className="list-decimal">
                {step.label}
              </li>
            ))}
          </ol>
        ) : null}
      </div>
    );
  }
  if (event.kind === "approved") {
    return (
      <div className="flex items-center gap-1.5 rounded-md border border-primary/40 bg-primary/10 px-2.5 py-1.5 text-[11px] text-foreground" data-trace-step="approved">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        <span className="font-medium">Approved</span>
        {event.title ? <span className="min-w-0 truncate text-muted-foreground">{event.title}</span> : null}
        <TraceRoundChip round={event.round} />
      </div>
    );
  }
  if (event.kind === "sources") {
    return (
      <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground" data-trace-step="sources">
        <Link2 className="h-3 w-3" aria-hidden="true" />
        {event.count + " sources"}
        <TraceRoundChip round={event.round} />
      </div>
    );
  }
  if (event.kind === "error") {
    return (
      <div className="rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2 text-xs text-destructive" data-trace-step="error">
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium">
          <AlertTriangle className="h-3 w-3" aria-hidden="true" />
          Error
          <TraceRoundChip round={event.round} />
        </div>
        <div className="whitespace-pre-wrap break-words">{event.text}</div>
      </div>
    );
  }
  return (
    <div className="rounded-md border border-border/70 bg-card px-2.5 py-2" data-trace-step={event.kind}>
      <div className="flex flex-wrap items-center gap-1.5">
        <Code2 className="h-3 w-3 text-muted-foreground" aria-hidden="true" />
        <span className="text-[11px] font-medium text-foreground/80">{event.label}</span>
        <TraceRoundChip round={event.round} />
      </div>
      {event.text ? (
        <pre className="m-0 mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] leading-relaxed text-muted-foreground">
          {event.text}
        </pre>
      ) : null}
    </div>
  );
}

export function TraceTimeline({
  events,
  className,
}: {
  events: TraceEvent[];
  className?: string;
}) {
  if (!events.length) return null;
  return (
    <div className={cn("mt-2 space-y-2", className)} data-trace-timeline="true" data-trace-count={events.length}>
      {events.map((event, index) => (
        <TraceRow key={event.kind + "-" + event.round + "-" + index} event={event} />
      ))}
    </div>
  );
}

