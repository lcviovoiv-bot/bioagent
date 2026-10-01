"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Typography } from "@heroui/react";
import { toast } from "sonner";
import { authHeaders, clearSession } from "@/lib/client-auth";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH, SLOGAN_ZH } from "@/lib/brand";
import { ChatPane } from "@/components/workbench/ChatPane";
import { PlanPane } from "@/components/workbench/PlanPane";
import { JobsPane } from "@/components/workbench/JobsPane";
import { FileUploader, type ListedFile } from "@/components/workbench/FileUploader";
import { SettingsButton } from "@/components/settings/settings-sheet";
import { FeedbackDialog } from "@/components/workbench/FeedbackDialog";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { getPipeline } from "@/lib/pipelines/catalog";
import { DEFAULT_WORKBENCH_MODE } from "@/lib/workbench/mode";

export type Me = {
  user: { id: string; nickname: string; orgName: string };
  wallet: { availableFen: number; frozenFen: number };
};

/**
 * One row in 「分析项目」. Mirrors `WorkbenchTask` from
 * `src/lib/workbench/tasks.ts` (declared locally so this client component never
 * pulls the server-only module into the bundle).
 */
type SidebarTask = {
  id: string;
  conversationId: string;
  planId: string;
  title: string;
  status: string;
  pipelineId: string;
  createdAt: string;
};

type RightTab = "plan" | "jobs" | "files";

const RIGHT_TABS: { id: RightTab; label: string }[] = [
  { id: "plan", label: "计划" },
  { id: "jobs", label: "作业" },
  { id: "files", label: "文件" },
];

/** MM-DD HH:mm — enough to tell two same-named tasks apart, no locale surprises. */
function taskTimeLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function planStatusLabel(s: string): string {
  switch (s) {
    case "chat":
      return "对话中";
    case "draft":
      return "草稿";
    case "locked":
      return "已锁定";
    case "confirming":
      return "确认中";
    case "confirmed":
      return "已批准";
    case "planning":
      return "规划中";
    case "orchestrating":
      return "编排中";
    case "done":
      return "已完成";
    default:
      return s || "草稿";
  }
}

/** Catalog lookup is best-effort; unknown pipeline ids must not crash the nav. */
function safePipelineName(pipelineId: string): string {
  try {
    return getPipeline(pipelineId)?.name || "分析计划";
  } catch {
    return "分析计划";
  }
}

/**
 * Centre-pane placeholder for an orphan plan row — a plan drafted by
 * 「新建分析」 that never got a conversation, so there is no transcript to
 * replay. States the situation plainly and offers to continue the plan in a
 * fresh thread (draft only; finished plans just point at the right dock).
 */
function OrphanPlanPane({
  task,
  attaching,
  onContinue,
}: {
  task: SidebarTask;
  attaching: boolean;
  onContinue: () => void;
}) {
  const resumable = task.status === "draft";
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="w-full max-w-md rounded-2xl border border-border bg-background p-6 text-center ring-1 ring-foreground/5">
        <div className="mx-auto mb-3 flex h-10 w-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z" />
          </svg>
        </div>
        <h2 className="text-base font-medium text-foreground">{task.title}</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          {safePipelineName(task.pipelineId)} · {planStatusLabel(task.status)} · {taskTimeLabel(task.createdAt)}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          该分析计划由「新建分析」直接创建，没有关联的聊天记录。
        </p>
        {resumable ? (
          <>
            <button
              type="button"
              onClick={onContinue}
              disabled={attaching}
              className="pressable mt-4 inline-flex items-center justify-center gap-1.5 rounded-lg bg-primary px-4 py-2 text-xs font-medium text-primary-foreground hover:bg-[var(--accent-hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              {attaching ? "正在创建会话…" : "继续这个分析"}
            </button>
            <p className="mt-2 text-xs text-muted-foreground">
              将创建一个新的分析会话并挂载该计划，可直接批准或继续追问。
            </p>
          </>
        ) : (
          <p className="mt-3 text-xs text-muted-foreground">可在右侧「计划 / 作业」面板查看该任务详情。</p>
        )}
      </div>
    </div>
  );
}

/* Inline stroke icons — 1.5px stroke + currentColor, matching the app's line-icon set. */
const Icon = {
  panelLeft: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="2.5" width="12" height="11" rx="2" />
      <path d="M6.5 2.5v11" />
    </svg>
  ),
  chevL: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 4 6 8l4 4" />
    </svg>
  ),
  chevR: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6 4l4 4-4 4" />
    </svg>
  ),
  chevD: () => (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="m4 6 4 4 4-4" />
    </svg>
  ),
  plus: () => (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <path d="M8 3v10M3 8h10" />
    </svg>
  ),
  search: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <circle cx="7" cy="7" r="4.5" />
      <path d="m11 11 3 3" />
    </svg>
  ),
  file: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round">
      <path d="M4 2h5l3 3v9H4z" />
      <path d="M9 2v3h3" />
    </svg>
  ),
  wallet: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3.5" width="12" height="9" rx="2" />
      <path d="M2 6.5h12M10.5 9.5h1.5" />
    </svg>
  ),
  card: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="12" height="10" rx="2" />
      <path d="M2 6.5h12" />
    </svg>
  ),
  chevUpDown: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 6.5 8 3.5l3 3M5 9.5l3 3 3-3" />
    </svg>
  ),
  user: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="5.5" r="2.5" />
      <path d="M3 13.5c0-2.2 2.2-3.5 5-3.5s5 1.3 5 3.5" />
    </svg>
  ),
  gear: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.5v2M8 12.5v2M14.5 8h-2M3.5 8h-2M12.6 3.4l-1.4 1.4M4.8 11.2l-1.4 1.4M12.6 12.6l-1.4-1.4M4.8 4.8 3.4 3.4" />
    </svg>
  ),
  eye: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 8s2.5-4 6-4 6 4 6 4-2.5 4-6 4-6-4-6-4z" />
      <circle cx="8" cy="8" r="1.5" />
    </svg>
  ),
  feedback: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M13.5 8.2c0 2.4-2.5 4.3-5.5 4.3-.7 0-1.4-.1-2-.3L2.8 13.6l.9-2.5A4.2 4.2 0 0 1 2.5 8.2C2.5 5.8 5 3.9 8 3.9s5.5 1.9 5.5 4.3z" />
      <path d="M8 5.9v2.6M8 10.3h.01" />
    </svg>
  ),
  logout: () => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M6.5 14H3.5a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1h3" />
      <path d="M10.5 11 14 8l-3.5-3M14 8H6.5" />
    </svg>
  ),
  more: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" stroke="none">
      <circle cx="3.5" cy="8" r="1.2" />
      <circle cx="8" cy="8" r="1.2" />
      <circle cx="12.5" cy="8" r="1.2" />
    </svg>
  ),
  pencil: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M11.3 2.7a1.6 1.6 0 0 1 2.3 2.3L5 13.6l-3 .7.7-3z" />
    </svg>
  ),
  trash: () => (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2.5 4.5h11M6.5 2.5h3M5.5 4.5V3a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.5M4 4.5l.7 8a1 1 0 0 0 1 .9h4.6a1 1 0 0 0 1-.9l.7-8" />
    </svg>
  ),
  check: () => (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="m3.5 8.5 3 3 6-7" />
    </svg>
  ),
};

/** Group label used across the sidebar (mirrors ops-shell's uppercase micro-label). */
function SidebarGroupLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="mb-1 px-2 text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
      {children}
    </p>
  );
}

/**
 * Sidebar section whose header doubles as a disclosure toggle. Collapsed by
 * default so the rail opens as a short, scannable list; the item count stays
 * visible while collapsed so the section is never a mystery box.
 */
function CollapsibleSidebarGroup({
  label,
  count,
  defaultOpen = false,
  children,
}: {
  label: string;
  count: number;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="mb-1 flex w-full items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium uppercase tracking-wide text-muted-foreground transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground"
      >
        <span
          className={`shrink-0 transition-transform duration-150 ${open ? "rotate-0" : "-rotate-90"}`}
        >
          <Icon.chevD />
        </span>
        <span className="truncate">{label}</span>
        <span className="ml-auto shrink-0 text-[10px] tabular-nums opacity-70">{count}</span>
      </button>
      {open ? <div>{children}</div> : null}
    </div>
  );
}

/** Sidebar row: token-based active state so light/dark stay consistent. */
function sidebarRowClass(active: boolean): string {
  return active
    ? "flex w-full items-center gap-2 rounded-lg bg-sidebar-accent px-2 py-1.5 text-left text-sidebar-accent-foreground ring-1 ring-sidebar-border"
    : "flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sidebar-foreground/80 transition-colors hover:bg-sidebar-accent/60 hover:text-sidebar-foreground";
}

/** One row in the profile menu. Renders a button (or a Link when `href` is set). */
function MenuRow({
  icon,
  label,
  hint,
  actions,
  danger,
  href,
  onClick,
}: {
  icon: React.ReactNode;
  label: string;
  hint?: React.ReactNode;
  /** Right-side action links (e.g. 充值 / 开票). When set, the row itself is not a link. */
  actions?: { label: string; href: string }[];
  danger?: boolean;
  href?: string;
  onClick?: () => void;
}) {
  const cls = [
    "flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left text-xs transition-colors",
    danger
      ? "text-destructive hover:bg-destructive/10"
      : "text-sidebar-foreground/90 hover:bg-sidebar-accent hover:text-sidebar-foreground",
  ].join(" ");
  const actionNode =
    actions && actions.length > 0 ? (
      <span className="flex shrink-0 items-center gap-2">
        {actions.map((a) => (
          <Link
            key={a.href + a.label}
            href={a.href}
            className="text-[11px] text-primary hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            {a.label}
          </Link>
        ))}
      </span>
    ) : hint ? (
      <span className="shrink-0 text-[11px] text-muted-foreground">{hint}</span>
    ) : null;
  const inner = (
    <>
      <span className={danger ? "shrink-0" : "shrink-0 text-muted-foreground"}>{icon}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {actionNode}
    </>
  );
  if (actions && actions.length > 0) {
    return <div className={cls}>{inner}</div>;
  }
  if (href) {
    return (
      <Link href={href} className={cls}>
        {inner}
      </Link>
    );
  }
  return (
    <button type="button" className={cls} onClick={onClick}>
      {inner}
    </button>
  );
}

/**
 * Bottom-left profile card — mirrors the WorkBuddy account panel: an avatar
 * header, two grouped menu blocks and a destructive logout row.
 * Collapsed by default; expands upward as a popover list inside the sidebar.
 */
function ProfileCard({
  nickname,
  orgName,
  availableFen,
  onLogout,
  onOpenSettings,
  onOpenFeedback,
}: {
  nickname: string;
  orgName: string;
  availableFen: number;
  onLogout: () => void;
  onOpenSettings: () => void;
  onOpenFeedback: () => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  // Close on outside click / Esc, matching the app's other popovers.
  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const initial = (nickname || "?").trim().slice(0, 1);

  return (
    <div ref={wrapRef} className="relative border-t border-sidebar-border p-2.5">
      {open ? (
        <div className="mb-1.5 overflow-hidden rounded-xl border border-border bg-card shadow-sm">
          <div className="flex items-center gap-2.5 border-b border-border px-3 py-2.5">
            <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-xs font-medium text-primary">
              {initial}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block truncate text-xs font-medium text-card-foreground">{nickname}</span>
              <span className="block truncate text-[11px] text-muted-foreground">{orgName}</span>
            </span>
          </div>

          <div className="space-y-0.5 p-1.5">
            <MenuRow
              icon={<Icon.wallet />}
              label="积分余额"
              hint={`${(availableFen / 100).toFixed(2)} 积分`}
              href="/wallet"
            />
            <MenuRow
              icon={<Icon.card />}
              label="充值与开票"
              actions={[
                { label: "充值", href: "/wallet" },
                { label: "开票", href: "/invoices" },
              ]}
            />
            <MenuRow icon={<Icon.user />} label="账号与单位" href="/account" />

            <div className="my-1 h-px bg-border" />

            <MenuRow
              icon={<Icon.gear />}
              label="设置"
              onClick={() => {
                setOpen(false);
                onOpenSettings();
              }}
            />
            <MenuRow icon={<Icon.eye />} label="外观" hint="浅色 / 深色" onClick={onOpenSettings} />
            <MenuRow
              icon={<Icon.feedback />}
              label="问题反馈"
              onClick={() => {
                setOpen(false);
                onOpenFeedback();
              }}
            />
            <MenuRow icon={<Icon.gear />} label="运维" href="/ops" />

            <div className="my-1 h-px bg-border" />

            <MenuRow icon={<Icon.logout />} label="退出登录" danger onClick={onLogout} />
          </div>
        </div>
      ) : null}

      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-sidebar-accent"
        title={open ? "收起账号菜单" : "展开账号菜单"}
      >
        <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary/15 text-[11px] font-medium text-primary">
          {initial}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-xs font-medium">{nickname}</span>
          <span className="block truncate text-[11px] text-muted-foreground">{orgName}</span>
        </span>
        <span className="shrink-0 text-muted-foreground">
          <Icon.chevUpDown />
        </span>
      </button>
    </div>
  );
}

export function Workbench() {
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [latestPlanId, setLatestPlanId] = useState<string>("");
  const [planRefresh, setPlanRefresh] = useState(0);
  const [refreshJobs, setRefreshJobs] = useState(0);
  const [reviseNonce, setReviseNonce] = useState(0);
  /** Bumped by 「新建分析」 so ChatPane opens a brand-new conversation. */
  const [newThreadNonce, setNewThreadNonce] = useState(0);
  /** Thread the centre pane is showing — the row highlighted in the left rail. */
  const [activeConversationId, setActiveConversationId] = useState("");
  /** Rail click target: the thread to replay, plus a nonce so re-clicks replay. */
  const [loadConversationId, setLoadConversationId] = useState("");
  const [loadConversationNonce, setLoadConversationNonce] = useState(0);
  /** Analysis-only surface (former 编排); mode picker removed. */
  const mode = DEFAULT_WORKBENCH_MODE;

  // Layout state (Droid-style three-pane shell).
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [rightTab, setRightTab] = useState<RightTab>("plan");
  /** Settings sheet is hoisted here so the profile menu can open it too. */
  const [settingsOpen, setSettingsOpen] = useState(false);
  /** Problem-report dialog, likewise opened from the profile menu. */
  const [feedbackOpen, setFeedbackOpen] = useState(false);

  // Left sidebar data: files come from /api/projects, the task list from
  // /api/conversations (threads + the plans they produced).
  const [tasks, setTasks] = useState<SidebarTask[]>([]);
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [search, setSearch] = useState("");
  /** Pending delete confirmation — rendered as a centred in-app modal instead of window.confirm. */
  const [deleteConfirm, setDeleteConfirm] = useState<{ ids: string[]; message: string } | null>(null);
  /** Orphan plan row focused in the centre pane (no transcript attached to it). */
  const [orphanTask, setOrphanTask] = useState<SidebarTask | null>(null);
  /** True while 「继续这个分析」 is creating + attaching the conversation. */
  const [attachingPlan, setAttachingPlan] = useState(false);

  // Rail task management (WorkBuddy-style row "…" menu): rename / delete /
  // multi-select batch delete.
  const [menuTaskId, setMenuTaskId] = useState("");
  const [renamingId, setRenamingId] = useState("");
  const [renameDraft, setRenameDraft] = useState("");
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  /** Close the row menu on outside click or Escape, like the profile menu. */
  useEffect(() => {
    if (!menuTaskId) return;
    const onDown = (e: MouseEvent) => {
      const t = e.target as HTMLElement | null;
      if (!t?.closest("[data-task-menu]")) setMenuTaskId("");
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenuTaskId("");
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuTaskId]);

  const startRename = useCallback((t: SidebarTask) => {
    setMenuTaskId("");
    setRenamingId(t.id);
    setRenameDraft(t.title);
  }, []);

  const exitBatchMode = useCallback(() => {
    setBatchMode(false);
    setSelectedIds(new Set());
  }, []);

  const loadMe = useCallback(async () => {
    const res = await fetch("/api/auth/me", { headers: authHeaders() });
    if (!res.ok) {
      router.replace("/login");
      return;
    }
    setMe(await res.json());
  }, [router]);

  const loadSidebar = useCallback(async () => {
    try {
      const [projectsRes, tasksRes] = await Promise.all([
        fetch("/api/projects", { headers: authHeaders() }),
        fetch("/api/conversations", { headers: authHeaders() }),
      ]);
      if (projectsRes.ok) {
        const data = await projectsRes.json();
        setFiles(data.files || []);
      }
      if (tasksRes.ok) {
        const data = await tasksRes.json();
        setTasks(data.tasks || []);
      }
    } catch {
      /* non-fatal: nav list just stays empty */
    }
  }, []);

  /** Persist the new title; optimistic local update keeps the rail snappy. */
  const submitRename = useCallback(
    async (taskId: string) => {
      const title = renameDraft.trim();
      setRenamingId("");
      if (!title) return;
      const res = await fetch(`/api/conversations/${encodeURIComponent(taskId)}`, {
        method: "PATCH",
        headers: { ...authHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ title }),
      });
      if (res.ok) {
        setTasks((prev) => prev.map((t) => (t.id === taskId ? { ...t, title } : t)));
        void loadSidebar();
      }
    },
    [renameDraft, loadSidebar],
  );

  /** Delete tasks (thread + its plans + their jobs) one by one via the API. */
  const deleteTasks = useCallback(
    async (ids: string[]) => {
      let failed = "";
      for (const id of ids) {
        const res = await fetch(`/api/conversations/${encodeURIComponent(id)}`, {
          method: "DELETE",
          headers: authHeaders(),
        });
        if (!res.ok) {
          const data = (await res.json().catch(() => ({}))) as { error?: string };
          failed = data.error || "删除失败";
          break;
        }
      }
      if (failed) window.alert(failed);
      // If what we were looking at just got deleted, clear the centre focus.
      if (ids.includes(activeConversationId)) {
        setActiveConversationId("");
        setLoadConversationId("");
        setLatestPlanId("");
      }
      setSelectedIds(new Set());
      setBatchMode(false);
      void loadSidebar();
    },
    [activeConversationId, loadSidebar],
  );

  const confirmDeleteTasks = useCallback((ids: string[]) => {
    setMenuTaskId("");
    if (ids.length === 0) return;
    const message =
      ids.length === 1
        ? "确定删除该任务？聊天记录与分析计划将一并删除。"
        : `确定删除选中的 ${ids.length} 个任务？聊天记录与分析计划将一并删除。`;
    setDeleteConfirm({ ids, message });
  }, []);

  useEffect(() => {
    loadMe();
  }, [loadMe]);
  useEffect(() => {
    loadSidebar();
  }, [loadSidebar]);
  // Refresh the project/dataset nav whenever a job ticks (new plan/job appeared).
  useEffect(() => {
    if (refreshJobs) loadSidebar();
  }, [refreshJobs, loadSidebar]);

  // Panel shortcuts — Ctrl/Cmd+B toggles the left rail, Ctrl/Cmd+J the right dock.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "b") {
        e.preventDefault();
        setLeftOpen((v) => !v);
      } else if (k === "j") {
        e.preventDefault();
        setRightOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const handleLogout = useCallback(() => {
    clearSession();
    void fetch("/api/auth/logout", { method: "POST" }).finally(() => router.replace("/login"));
  }, [router]);

  const q = search.trim().toLowerCase();
  const filteredTasks = useMemo(
    () =>
      tasks.filter(
        (t) =>
          t.title.toLowerCase().includes(q) || safePipelineName(t.pipelineId).toLowerCase().includes(q),
      ),
    [tasks, q],
  );
  /** Status of the plan the right dock is showing, passed down to the chat pane. */
  const focusedPlanStatus = tasks.find((t) => t.planId && t.planId === latestPlanId)?.status || "";
  const uploaded = useMemo(() => files.filter((f) => f.kind !== "output" && f.kind !== "plot"), [files]);
  const filteredFiles = useMemo(() => uploaded.filter((f) => f.name.toLowerCase().includes(q)), [uploaded, q]);

  /**
   * A plan was drafted/selected in the current thread. Refresh the rail so the
   * task row picks up its new status right away.
   */
  const openPlan = useCallback(
    (id: string) => {
      setLatestPlanId(id);
      setRightOpen(true);
      setRightTab("plan");
      void loadSidebar();
    },
    [loadSidebar],
  );

  /**
   * Rail click on a remembered task: replay its thread in the centre pane and
   * point the dock at whatever plan it carried. Tasks with no thread (plans
   * drafted before pairing existed) fall back to the plan-only view.
   */
  const openTask = useCallback((task: SidebarTask) => {
    setLatestPlanId(task.planId || "");
    setPlanRefresh((n) => n + 1);
    if (task.conversationId) {
      setOrphanTask(null);
      setActiveConversationId(task.conversationId);
      setLoadConversationId(task.conversationId);
      setLoadConversationNonce((n) => n + 1);
    } else {
      // Orphan plan row (drafted by 「新建分析」 before thread pairing): no
      // transcript exists, so swap the centre pane to an explicit placeholder
      // instead of silently keeping the previous thread on screen.
      setOrphanTask(task);
    }
    setRightOpen(true);
    setRightTab(task.planId ? "plan" : "jobs");
  }, []);

  /**
   * 「继续这个分析」 on the orphan-plan placeholder: create a fresh thread,
   * attach the plan to it (idempotent server-side), and replay it in the chat
   * pane — the plan card shows up via focusPlanId, ready to approve.
   */
  const continueOrphanPlan = useCallback(async () => {
    const task = orphanTask;
    if (!task?.planId || attachingPlan) return;
    setAttachingPlan(true);
    try {
      const res = await fetch(`/api/plans/${encodeURIComponent(task.planId)}/attach-conversation`, {
        method: "POST",
        headers: authHeaders(),
      });
      const data = (await res.json().catch(() => ({}))) as { conversationId?: string; error?: string };
      if (!res.ok) {
        // Never fail silently: the button used to do nothing at all here.
        toast.error(data.error || "无法为该计划创建会话");
        return;
      }
      if (!data.conversationId) {
        toast.error("创建会话失败，请重试");
        return;
      }
      setOrphanTask(null);
      setActiveConversationId(data.conversationId);
      setLoadConversationId(data.conversationId);
      setLoadConversationNonce((n) => n + 1);
      void loadSidebar();
    } finally {
      setAttachingPlan(false);
    }
  }, [orphanTask, attachingPlan, loadSidebar]);

  /** Chat lock pins the plan; the jobs tab is the reconfirm task card. */
  const openLockedPlan = useCallback((id: string) => {
    setLatestPlanId(id);
    setPlanRefresh((n) => n + 1);
    setRefreshJobs((n) => n + 1);
    setRightOpen(true);
    setRightTab("jobs");
  }, []);

  /** A fresh thread got its first id — surface it in the rail immediately. */
  const onThreadCreated = useCallback(
    (conversationId: string) => {
      setActiveConversationId(conversationId);
      void loadSidebar();
    },
    [loadSidebar],
  );

  /**
   * A remembered thread finished replaying. Trust the plan it actually carried
   * over whatever the rail guessed, so the dock follows the transcript.
   */
  const onThreadRestored = useCallback((info: { conversationId: string; planId: string }) => {
    setActiveConversationId(info.conversationId);
    if (info.planId) setLatestPlanId(info.planId);
  }, []);

  const onPlanApproved = useCallback(
    (id: string) => {
      setLatestPlanId(id);
      setPlanRefresh((n) => n + 1);
      setRefreshJobs((n) => n + 1);
      setRightOpen(true);
      setRightTab("jobs");
      loadMe();
    },
    [loadMe],
  );

  if (!me) {
    return (
      <div className="flex h-screen items-center justify-center">
        <Typography type="body-sm" color="muted">
          加载{PRODUCT_NAME_ZH}…
        </Typography>
      </div>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-background text-foreground">
      {/* ── Top bar — frosted sticky header, token-driven ─────────────────── */}
      <header className="glass sticky top-0 z-20 flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2.5">
        <div className="flex min-w-0 items-center gap-3">
          {!leftOpen && (
            <button
              type="button"
              onClick={() => setLeftOpen(true)}
              className="pressable rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
              title="展开侧栏"
              aria-label="展开侧栏"
            >
              <Icon.panelLeft />
            </button>
          )}
          {/* Brand mark, split-rendered: the cell icon keeps its original size
              while the wordmark is plain HTML text — so 「文字大一点」 never
              scales the icon along with it (the old one-piece SVG did).
              Transparent background; the wordmark shares the cell's mint and
              shifts to the lighter tint in dark mode so it stays readable. */}
          <div className="flex h-10 shrink-0 items-center gap-2 rounded-md px-2" title={PRODUCT_NAME_EN}>
            {/* Living-eye brand mark: the cursor drifts (saccade) inside the
                cell and double-blinks, Grok-bot style. CSS in globals.css.
                Mint palette: light #059669 (3.8:1 on white), dark #34D399.
                The wordmark matches the cell colour, per brand request. */}
            <svg width="35" height="35" viewBox="0 0 100 100" fill="none" aria-hidden="true">
              <circle cx="50" cy="50" r="44" className="fill-[#059669] dark:fill-[#34D399]" />
              <g className="brand-eye">
                <rect className="brand-eye-lid fill-[#FFFFFF] dark:fill-[#020617]" x="53" y="28" width="14" height="44" rx="7" />
              </g>
            </svg>
            <span className="font-heading text-[22px] leading-none font-semibold tracking-tight text-[#059669] dark:text-[#34D399]">
              {PRODUCT_NAME_EN}
            </span>
          </div>
          <div className="min-w-0">
            <Typography.Heading level={5} weight="semibold" className="truncate tracking-wide text-primary">
              {SLOGAN_ZH}
            </Typography.Heading>
          </div>
        </div>

        {/* Account / wallet / ops entries now live in the bottom-left profile
            card, so the header only hosts the headless sheets. */}
        <div className="flex items-center gap-2">
          <SettingsButton open={settingsOpen} onOpenChange={setSettingsOpen} hideTrigger />
          <FeedbackDialog open={feedbackOpen} onOpenChange={setFeedbackOpen} />
        </div>
      </header>

      {/* ── Body: three-pane shell ────────────────────────────────────────── */}
      <div className="flex min-h-0 flex-1">
        {/* Left sidebar — project / dataset navigation */}
        {leftOpen ? (
          <aside className="flex w-64 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground">
            {/* Height kept equal to the centre tab row / dock headers (37px) so the
                vertical divider meets their bottom borders in a clean corner. */}
            <div className="flex items-center justify-between gap-2 border-b border-sidebar-border px-2 py-1">
              <span
                className="flex size-7 items-center justify-center text-sidebar-foreground/70"
                title={SLOGAN_ZH}
              >
                <Icon.panelLeft />
              </span>
              <button
                type="button"
                onClick={() => setLeftOpen(false)}
                className="pressable rounded-md p-1 text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground"
                title="收起侧栏"
                aria-label="收起侧栏"
              >
                <Icon.chevL />
              </button>
            </div>

            <div className="px-3 pt-3">
              <button
                type="button"
                onClick={() => {
                  // Same intent as the pane's own 「新对话」, raised from the
                  // sidebar: a fresh analysis means a fresh thread, otherwise
                  // the new request would keep riding the old context. The
                  // thread we are leaving stays in the rail — it is stored
                  // server-side, so this only clears the local focus.
                  setNewThreadNonce((n) => n + 1);
                  setActiveConversationId("");
                  setLoadConversationId("");
                  setLatestPlanId("");
                  setOrphanTask(null);
                  setRightOpen(true);
                  setRightTab("plan");
                  void loadSidebar();
                }}
                className="pressable flex w-full items-center justify-center gap-1.5 rounded-lg bg-primary py-2 text-xs font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
              >
                <Icon.plus />
                新建分析
              </button>
            </div>

            <div className="px-3 py-3">
              <div className="flex items-center gap-1.5 rounded-lg border border-sidebar-border bg-background px-2 py-1.5 focus-within:ring-1 focus-within:ring-ring">
                <span className="text-muted-foreground">
                  <Icon.search />
                </span>
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="搜索项目 / 数据集"
                  className="w-full bg-transparent text-xs outline-none placeholder:text-muted-foreground"
                />
              </div>
            </div>

            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pb-3">
              <CollapsibleSidebarGroup label="分析项目" count={filteredTasks.length} defaultOpen>
                {filteredTasks.length === 0 ? (
                  <p className="px-2 text-xs text-muted-foreground">
                    暂无项目。与智生对话或点「新建分析」。
                  </p>
                ) : (
                  <>
                    {/* Batch toolbar (WorkBuddy-style 批量操作). */}
                    <div className="mb-1 flex items-center gap-2 px-1">
                      {batchMode ? (
                        <>
                          <button
                            type="button"
                            onClick={() => setSelectedIds(new Set(filteredTasks.map((t) => t.id)))}
                            className="text-[11px] text-muted-foreground transition-colors hover:text-sidebar-foreground"
                          >
                            全选
                          </button>
                          <span className="text-[11px] tabular-nums text-muted-foreground">
                            已选 {selectedIds.size}
                          </span>
                          <span className="flex-1" />
                          <button
                            type="button"
                            disabled={selectedIds.size === 0}
                            onClick={() => confirmDeleteTasks([...selectedIds])}
                            className="text-[11px] text-destructive transition-colors hover:text-destructive/80 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            删除
                          </button>
                          <button
                            type="button"
                            onClick={exitBatchMode}
                            className="text-[11px] text-muted-foreground transition-colors hover:text-sidebar-foreground"
                          >
                            取消
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setBatchMode(true)}
                          className="text-[11px] text-muted-foreground transition-colors hover:text-sidebar-foreground"
                        >
                          批量操作
                        </button>
                      )}
                    </div>
                    <ul className="space-y-0.5">
                      {filteredTasks.map((t) => {
                        const active = t.conversationId
                          ? t.conversationId === activeConversationId
                          : t.planId === latestPlanId;
                        const renaming = renamingId === t.id;
                        const selected = selectedIds.has(t.id);
                        if (batchMode) {
                          return (
                            <li key={t.id}>
                              <button
                                type="button"
                                onClick={() =>
                                  setSelectedIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(t.id)) next.delete(t.id);
                                    else next.add(t.id);
                                    return next;
                                  })
                                }
                                className={sidebarRowClass(active || selected)}
                                title={t.title}
                              >
                                <span
                                  className={`flex size-4 shrink-0 items-center justify-center rounded border ${
                                    selected
                                      ? "border-primary bg-primary text-primary-foreground"
                                      : "border-sidebar-border"
                                  }`}
                                >
                                  {selected ? <Icon.check /> : null}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-xs">{t.title}</span>
                              </button>
                            </li>
                          );
                        }
                        return (
                          <li key={t.id} className="group/row relative" data-task-menu>
                            {renaming ? (
                              <input
                                autoFocus
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onBlur={() => void submitRename(t.id)}
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") void submitRename(t.id);
                                  if (e.key === "Escape") setRenamingId("");
                                }}
                                placeholder="任务名称"
                                className="w-full rounded-lg border border-sidebar-border bg-background px-2 py-1.5 text-xs outline-none focus:ring-1 focus:ring-ring"
                              />
                            ) : (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openTask(t)}
                                  className={sidebarRowClass(active)}
                                  title={t.title}
                                >
                                  <span className="min-w-0 flex-1">
                                    <span className="block truncate text-xs">{t.title}</span>
                                    <span className="flex items-center gap-1 text-[10px] text-muted-foreground">
                                      <span className="truncate">{planStatusLabel(t.status)}</span>
                                      {t.createdAt ? (
                                        <span className="ml-auto shrink-0 tabular-nums">
                                          {taskTimeLabel(t.createdAt)}
                                        </span>
                                      ) : null}
                                    </span>
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  aria-label="任务操作"
                                  title="任务操作"
                                  onClick={() => setMenuTaskId(menuTaskId === t.id ? "" : t.id)}
                                  className={`absolute right-1 top-1.5 rounded-md bg-background/80 p-1 text-muted-foreground opacity-0 transition-opacity hover:bg-sidebar-accent hover:text-sidebar-foreground focus:opacity-100 group-hover/row:opacity-100 ${
                                    menuTaskId === t.id ? "opacity-100" : ""
                                  }`}
                                >
                                  <Icon.more />
                                </button>
                                {menuTaskId === t.id ? (
                                  <div className="absolute right-0 top-full z-20 mt-0.5 w-36 overflow-hidden rounded-xl border border-border bg-card py-1 shadow-lg">
                                    <button
                                      type="button"
                                      disabled={!t.conversationId}
                                      title={t.conversationId ? undefined : "历史计划行不支持重命名"}
                                      onClick={() => startRename(t)}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-sidebar-foreground transition-colors hover:bg-sidebar-accent disabled:cursor-not-allowed disabled:opacity-40"
                                    >
                                      <Icon.pencil />
                                      重命名
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => confirmDeleteTasks([t.id])}
                                      className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/10"
                                    >
                                      <Icon.trash />
                                      删除任务
                                    </button>
                                  </div>
                                ) : null}
                              </>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </>
                )}
              </CollapsibleSidebarGroup>

              <div>
                <SidebarGroupLabel>数据集</SidebarGroupLabel>
                {filteredFiles.length === 0 ? (
                  <p className="px-2 text-xs text-muted-foreground">尚未上传文件。</p>
                ) : (
                  <ul className="space-y-0.5">
                    {filteredFiles.slice(0, 12).map((f) => (
                      <li
                        key={f.id}
                        className="flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs text-sidebar-foreground/80"
                        title={f.name}
                      >
                        <span className="shrink-0 text-muted-foreground">
                          <Icon.file />
                        </span>
                        <span className="truncate">{f.name}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            <ProfileCard
              nickname={me.user.nickname}
              orgName={me.user.orgName}
              availableFen={me.wallet.availableFen}
              onLogout={handleLogout}
              onOpenSettings={() => setSettingsOpen(true)}
              onOpenFeedback={() => setFeedbackOpen(true)}
            />
          </aside>
        ) : (
          <button
            type="button"
            onClick={() => setLeftOpen(true)}
            className="w-9 shrink-0 border-r border-sidebar-border bg-sidebar text-sidebar-foreground/60 hover:bg-sidebar-accent hover:text-sidebar-foreground"
            title="展开侧栏"
            aria-label="展开侧栏"
          >
            <Icon.chevR />
          </button>
        )}

        {/* Center — the primary surface (智生对话) */}
        <main className="grid min-w-0 flex-1 grid-cols-1 bg-background">
          {orphanTask ? (
            <OrphanPlanPane task={orphanTask} attaching={attachingPlan} onContinue={() => void continueOrphanPlan()} />
          ) : (
            <ChatPane
              mode={mode}
              reviseNonce={reviseNonce}
              newThreadNonce={newThreadNonce}
              loadConversationId={loadConversationId}
              loadConversationNonce={loadConversationNonce}
              focusPlanId={latestPlanId}
              focusPlanStatus={focusedPlanStatus}
              onPlan={openPlan}
              onPlanLocked={openLockedPlan}
              onPlanApproved={onPlanApproved}
              onNeedLogin={() => router.replace("/login")}
              onThreadCreated={onThreadCreated}
              onThreadRestored={onThreadRestored}
              onFilesChanged={loadSidebar}
            />
          )}
        </main>

        {/* Right dock — collapsible tabbed panels (计划 / 作业 / 文件) */}
        {rightOpen ? (
          <div className="flex w-96 shrink-0 border-l border-border bg-background">
            {/* Dock rail: icon-tab column, mirrors the Droid right rail */}
            <div className="flex w-11 shrink-0 flex-col items-center gap-1 border-r border-border bg-muted/40 py-2">
              <button
                type="button"
                onClick={() => setRightOpen(false)}
                className="pressable rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                title="收起面板"
                aria-label="收起面板"
              >
                <Icon.chevR />
              </button>
              {RIGHT_TABS.map((t) => {
                const active = rightTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setRightTab(t.id)}
                    title={t.label}
                    aria-label={t.label}
                    aria-pressed={active}
                    className={
                      active
                        ? "mt-1 w-8 rounded-lg bg-primary py-2 text-[10px] font-medium leading-tight text-primary-foreground"
                        : "mt-1 w-8 rounded-lg py-2 text-[10px] leading-tight text-muted-foreground hover:bg-accent hover:text-foreground"
                    }
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>

            <div className="grid min-w-0 flex-1 grid-rows-1">
              {rightTab === "plan" && (
                <PlanPane
                  planId={latestPlanId}
                  planRefresh={planRefresh}
                  onDrafted={openPlan}
                  onRequestRevise={() => setReviseNonce((n) => n + 1)}
                  onSubmitted={() => {
                    setRefreshJobs((n) => n + 1);
                    setPlanRefresh((n) => n + 1);
                    loadMe();
                  }}
                />
              )}
              {rightTab === "jobs" && (
                <JobsPane
                  tick={refreshJobs}
                  focusPlanId={latestPlanId}
                  onWallet={loadMe}
                  onApproved={() => {
                    setRefreshJobs((n) => n + 1);
                    setPlanRefresh((n) => n + 1);
                    loadMe();
                  }}
                  onRequestRevise={() => setReviseNonce((n) => n + 1)}
                  plots={files.filter((f) => f.kind === "plot")}
                />
              )}
              {rightTab === "files" && (
                <section className="flex min-h-0 flex-col bg-background text-foreground">
                  <div className="border-b border-border px-3 py-2 text-xs uppercase tracking-wider text-muted-foreground">
                    文件
                  </div>
                  <div className="min-h-0 flex-1 overflow-y-auto p-3">
                    <FileUploader files={files} onChanged={loadSidebar} />
                  </div>
                </section>
              )}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setRightOpen(true)}
            className="w-9 shrink-0 border-l border-border bg-muted/40 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="展开面板"
            aria-label="展开面板"
          >
            <Icon.chevL />
          </button>
        )}
      </div>
      <Dialog
        open={deleteConfirm !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteConfirm(null);
        }}
      >
        <DialogContent showCloseButton={false} className="max-w-xs gap-3">
          <DialogHeader>
            <DialogTitle>删除分析任务</DialogTitle>
            <DialogDescription>{deleteConfirm?.message}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <DialogClose render={<Button variant="outline" size="sm" />}>取消</DialogClose>
            <Button
              variant="destructive"
              size="sm"
              onClick={() => {
                const ids = deleteConfirm?.ids ?? [];
                setDeleteConfirm(null);
                void deleteTasks(ids);
              }}
            >
              删除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
