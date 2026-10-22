"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import {
  ChevronDown,
  Ellipsis,
  LayoutGrid,
  PanelLeft,
  Plus,
  Search,
  Settings,
  Upload,
} from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import {
  DriveFileRow,
  HResizer,
  IconButton,
  Rail,
  SectionBar,
  type RailKey,
  useDragHeight,
  useDragWidth,
} from "@/components/workbench/biomni/shell";
import {
  CommandPalette,
  HelpMenu,
  ProjectPicker,
  RenameDialog,
  TaskMenu,
  rectOf,
  type AnchorRect,
} from "@/components/workbench/biomni/overlays";

/* ---------------------------------------------------------------- *
 * 侧栏数据（任务 / 云盘）—— 所有页面共用，放这里只拉一次
 * ---------------------------------------------------------------- */

export type SidebarTask = {
  id: string;
  conversationId: string;
  planId: string;
  title: string;
  status: string;
  pipelineId: string;
  createdAt: string;
};

export type ListedFile = {
  id?: string;
  name: string;
  size?: number;
  createdAt?: string;
};

export function relativeTime(iso?: string): string {
  if (!iso) return "";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const diff = Date.now() - t;
  const min = Math.floor(diff / 60000);
  if (min < 1) return "刚刚";
  if (min < 60) return `${min} 分钟前`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} 小时前`;
  return `${Math.floor(hr / 24)} 天前`;
}

const RAIL_HREF: Record<RailKey, string> = {
  projects: "/workbench",
  skills: "/workbench/skills",
  pipelines: "/workbench/pipelines",
};

/* ---------------------------------------------------------------- *
 * 应用外壳：60px 图标栏 + 可拖拽侧栏 + 主内容槽
 * ---------------------------------------------------------------- */

export function BioAgentShell({
  activeRail,
  children,
  variant = "project",
  onOpenFile,
}: {
  activeRail: RailKey;
  children: ReactNode;
  /**
   * project —— 已进入某个项目：标题显示项目名，任务栏带「新建任务」，云盘带两个 tab
   * picker  —— 尚未选项目：标题显示「选择项目」，任务栏无新建按钮，云盘不带 tab
   */
  variant?: "project" | "picker";
  onOpenFile?: (name: string) => void;
}) {
  const router = useRouter();
  const pathname = usePathname();

  const [tasks, setTasks] = useState<SidebarTask[]>([]);
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [initials, setInitials] = useState("CL");
  const [tasksCollapsed, setTasksCollapsed] = useState(false);
  const [driveCollapsed, setDriveCollapsed] = useState(false);
  const [driveTab, setDriveTab] = useState<"uploads" | "results">("uploads");

  const [cmdkOpen, setCmdkOpen] = useState(false);
  const [pickerAnchor, setPickerAnchor] = useState<AnchorRect | null>(null);
  const [menu, setMenu] = useState<{ task: SidebarTask; anchor: AnchorRect } | null>(null);
  const [renaming, setRenaming] = useState<SidebarTask | null>(null);
  const [helpAnchor, setHelpAnchor] = useState<AnchorRect | null>(null);

  const sidebar = useDragWidth(300, 220, 460);
  /** 云盘区高度可手工拖拽，默认 260px，范围 120~640 */
  const drive = useDragHeight(260, 120, 640, "bioagent.sidebar.driveHeight");

  const load = useCallback(async () => {
    try {
      const [meRes, projectsRes, tasksRes] = await Promise.all([
        fetch("/api/auth/me", { headers: authHeaders() }),
        fetch("/api/projects", { headers: authHeaders() }),
        fetch("/api/conversations", { headers: authHeaders() }),
      ]);
      if (meRes.status === 401) {
        router.replace("/login");
        return;
      }
      if (meRes.ok) {
        const me = await meRes.json();
        const nick: string = me?.user?.nickname ?? "";
        setInitials(nick ? nick.trim().slice(0, 2).toUpperCase() : "CL");
      }
      if (projectsRes.ok) {
        const data = await projectsRes.json();
        setFiles(data.files || []);
      }
      if (tasksRes.ok) {
        const data = await tasksRes.json();
        setTasks(data.tasks || []);
      }
    } catch {
      /* 侧栏数据缺失不影响主内容 */
    }
  }, [router]);

  useEffect(() => {
    void load();
  }, [load]);

  // 换页后侧栏数据可能变了（新任务/新文件），轻量刷新一次
  useEffect(() => {
    void load();
  }, [pathname, load]);

  const activeConversationId = useMemo(() => {
    const m = /^\/workbench\/t\/([^/?#]+)/.exec(pathname || "");
    return m ? decodeURIComponent(m[1]) : "";
  }, [pathname]);

  // Ctrl+K / ⌘K 打开命令面板
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCmdkOpen((v) => !v);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const renameTask = useCallback(
    async (task: SidebarTask, title: string) => {
      await fetch(`/api/conversations/${encodeURIComponent(task.conversationId)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ title }),
      });
      await load();
    },
    [load],
  );

  const deleteTask = useCallback(
    async (task: SidebarTask) => {
      setMenu(null);
      await fetch(`/api/conversations/${encodeURIComponent(task.conversationId)}`, {
        method: "DELETE",
        headers: authHeaders(),
      });
      if (task.conversationId === activeConversationId) router.push("/workbench");
      await load();
    },
    [activeConversationId, load, router],
  );

  return (
    <div className="flex h-screen w-full overflow-hidden bg-background">
      <div className="shrink-0">
        <Rail
          active={activeRail}
          onSelect={(key) => router.push(RAIL_HREF[key])}
          initials={initials}
          onHelp={setHelpAnchor}
        />
      </div>

      <div
        className="relative flex h-screen shrink-0 flex-col border-r border-sidebar-border bg-sidebar shadow-2xl"
        style={{ width: sidebar.width }}
      >
        {/* 项目选择器 */}
        <div className="flex min-w-0 flex-shrink-0 items-center justify-between gap-2 px-4 pb-3 pt-5">
          <button
            type="button"
            aria-label="选择项目"
            onClick={(e) => setPickerAnchor(rectOf(e.currentTarget))}
            className="-ml-2 flex h-auto min-w-0 flex-1 items-center gap-1.5 rounded-md border border-transparent bg-transparent px-2 py-2 transition-colors hover:bg-accent"
          >
            <div className="flex min-w-0 flex-1 flex-col items-start">
              <span className="text-[10px] uppercase tracking-wider text-muted-foreground">
                项目
              </span>
              <div className="flex min-w-0 max-w-full items-center gap-1.5">
                <span className="block min-w-0 overflow-hidden text-xl font-normal leading-7">
                  <span className="block overflow-hidden text-ellipsis whitespace-nowrap">
                    {variant === "picker" ? "选择项目" : "快速任务"}
                  </span>
                </span>
              </div>
            </div>
            <ChevronDown className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
          </button>
          <div className="flex items-center gap-1">
            <IconButton title="设置" onClick={() => router.push("/workbench/settings")}>
              <Settings className="h-4 w-4" />
            </IconButton>
            <IconButton title="侧栏">
              <PanelLeft className="h-4 w-4" />
            </IconButton>
          </div>
        </div>

        {/* 搜索 */}
        <div className="flex shrink-0 gap-2 px-3 pb-3.5">
          <button
            type="button"
            onClick={() => setCmdkOpen(true)}
            className="group flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg bg-input pl-2.5 pr-1.5 text-sm text-muted-foreground transition-colors hover:bg-input/80"
          >
            <Search className="h-[15px] w-[15px] shrink-0" />
            <span className="min-w-0 flex-1 truncate text-left">搜索</span>
            <kbd className="pointer-events-none flex h-[22px] items-center gap-0.5 rounded-[5px] border border-border bg-muted px-1.5 font-mono text-[10px] text-muted-foreground">
              Ctrl+K
            </kbd>
          </button>
        </div>

        {/* 任务 */}
        <div className="flex min-h-[120px] flex-1 flex-col overflow-hidden">
          <SectionBar
            title="任务"
            collapsed={tasksCollapsed}
            onToggle={() => setTasksCollapsed((v) => !v)}
            right={
              <>
                {variant === "project" && (
                  <button
                    type="button"
                    onClick={() => router.push("/workbench/new")}
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors hover:bg-accent"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新建任务
                  </button>
                )}
                <IconButton title="视图">
                  <LayoutGrid className="h-3.5 w-3.5" />
                </IconButton>
              </>
            }
          />

          {!tasksCollapsed && (
            <div className="min-h-0 flex-1 overflow-y-auto py-1">
              <div className="mx-2 space-y-0.5">
                <div className="mb-1">
                  <div className="flex w-full items-center gap-1.5 px-3 py-1.5 text-sm text-muted-foreground">
                    <button type="button" className="flex items-center">
                      <ChevronDown className="h-3.5 w-3.5" />
                    </button>
                    <span className="flex-1 cursor-pointer font-semibold">等待输入</span>
                    <span className="text-xs font-normal text-muted-foreground/70">
                      {tasks.length}
                    </span>
                  </div>
                </div>

                <div className="space-y-0.5">
                  {tasks.length === 0 && (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      还没有任务，开始一次分析就会出现在这里。
                    </p>
                  )}
                  {tasks.map((t) => {
                    const active = t.conversationId === activeConversationId;
                    return (
                      <div
                        key={t.id}
                        role="button"
                        tabIndex={0}
                        onClick={() =>
                          router.push(`/workbench/t/${encodeURIComponent(t.conversationId)}`)
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            router.push(`/workbench/t/${encodeURIComponent(t.conversationId)}`);
                          }
                        }}
                        className={cn(
                          "group ml-2 flex cursor-pointer items-center gap-2 rounded-md border-l-2 px-3 py-1.5 transition-colors",
                          active
                            ? "border-l-primary bg-accent text-foreground"
                            : "border-l-transparent hover:bg-accent/60",
                        )}
                      >
                        <span className="inline-flex h-2.5 w-2.5 flex-shrink-0 items-center justify-center">
                          <span
                            className={cn(
                              "h-2.5 w-2.5 rounded-full",
                              t.status === "done"
                                ? "bg-muted-foreground/70"
                                : "bg-[var(--chart-5)]",
                            )}
                          />
                        </span>
                        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
                          <span className="min-w-0 flex-1 truncate">{t.title}</span>
                        </span>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setMenu({ task: t, anchor: rectOf(e.currentTarget) });
                          }}
                          className="rounded p-0.5 opacity-0 transition-opacity hover:bg-accent group-hover:opacity-100"
                          aria-label="任务菜单"
                        >
                          <Ellipsis className="h-3.5 w-3.5 text-muted-foreground" />
                        </button>
                        <span className="flex-shrink-0 text-xs text-muted-foreground">
                          {relativeTime(t.createdAt)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <HResizer
          label="调整云盘区高度"
          dragging={drive.active}
          onPointerDown={drive.onPointerDown}
          onKeyDown={drive.onKeyDown}
        />

        {/* 云盘 —— 高度可拖拽；折叠时回落到标题栏高度 */}
        <div
          className="flex min-h-0 flex-shrink-0 flex-col overflow-hidden"
          style={driveCollapsed ? undefined : { height: drive.height }}
        >
          <SectionBar
            title="云盘"
            collapsed={driveCollapsed}
            onToggle={() => setDriveCollapsed((v) => !v)}
            right={
              <>
                <IconButton title="搜索文件">
                  <Search className="h-3.5 w-3.5" />
                </IconButton>
                {variant === "project" && (
                  <button
                    type="button"
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-xs font-medium transition-colors hover:bg-accent"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    上传
                  </button>
                )}
                <IconButton title="视图">
                  <LayoutGrid className="h-3.5 w-3.5" />
                </IconButton>
              </>
            }
          />

          {!driveCollapsed && (
            <>
              {variant === "project" && (
                <div className="flex shrink-0 items-center gap-1 overflow-x-auto px-2 pt-1.5">
                  <button
                    type="button"
                    onClick={() => setDriveTab("uploads")}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors",
                      driveTab === "uploads"
                        ? "bg-input font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    用户上传
                  </button>
                  <button
                    type="button"
                    onClick={() => setDriveTab("results")}
                    className={cn(
                      "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md px-2 py-1 text-xs transition-colors",
                      driveTab === "results"
                        ? "bg-input font-medium text-foreground"
                        : "text-muted-foreground hover:bg-accent",
                    )}
                  >
                    已发布结果
                    <span className="rounded-full bg-primary px-1.5 py-0.5 text-[10px] font-bold leading-none text-primary-foreground">
                      新
                    </span>
                  </button>
                </div>
              )}

              <div className="min-h-0 flex-1 overflow-y-auto pb-1">
                <div className="pointer-events-none sticky top-0 z-20 h-3 shrink-0 bg-gradient-to-b from-sidebar to-transparent" />
                <div className="mx-2 space-y-0.5">
                  {files.length === 0 ? (
                    <p className="px-3 py-2 text-xs text-muted-foreground">
                      暂无文件，上传数据集后会出现在这里。
                    </p>
                  ) : (
                    files.map((f) => (
                      <DriveFileRow
                        key={f.id ?? f.name}
                        name={f.name}
                        time={relativeTime(f.createdAt)}
                        onPreview={() => onOpenFile?.(f.name)}
                      />
                    ))
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        <div
          onPointerDown={sidebar.onPointerDown}
          className="absolute bottom-0 right-0 top-0 z-10 hidden w-1 cursor-col-resize hover:bg-primary/20 md:block"
        />
      </div>

      <div className="flex h-screen min-w-0 flex-1 flex-col overflow-hidden bg-background">
        {children}
      </div>

      <CommandPalette
        open={cmdkOpen}
        onClose={() => setCmdkOpen(false)}
        tasks={tasks}
        files={files}
      />

      {pickerAnchor && (
        <ProjectPicker
          anchor={pickerAnchor}
          current={variant === "picker" ? "选择项目" : "快速任务"}
          onClose={() => setPickerAnchor(null)}
        />
      )}

      {helpAnchor && (
        <HelpMenu
          anchor={helpAnchor}
          onClose={() => setHelpAnchor(null)}
          onReport={() => {
            setHelpAnchor(null);
            setCmdkOpen(false);
            router.push("/workbench");
          }}
        />
      )}

      {menu && (
        <TaskMenu
          anchor={menu.anchor}
          task={menu.task}
          onClose={() => setMenu(null)}
          onRename={() => {
            setRenaming(menu.task);
            setMenu(null);
          }}
          onDelete={() => void deleteTask(menu.task)}
          onDuplicate={() => setMenu(null)}
        />
      )}

      {renaming && (
        <RenameDialog
          task={renaming}
          onClose={() => setRenaming(null)}
          onDone={(title) => renameTask(renaming, title)}
        />
      )}
    </div>
  );
}
