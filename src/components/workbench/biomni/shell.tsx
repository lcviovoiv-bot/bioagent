"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRightLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  Clock,
  Columns2,
  Download,
  Ellipsis,
  Eye,
  FileJson,
  FileSpreadsheet,
  FileText,
  FolderOpen,
  House,
  LayoutGrid,
  List,
  PanelLeft,
  Plus,
  RefreshCw,
  Route,
  Search,
  Send,
  Settings,
  Settings2,
  Share2,
  Sparkles,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";

/* ------------------------------------------------------------------ *
 * 纵向图标栏 · w-[60px]
 * 复刻自存档 DOM：`.w-[60px] h-screen bg-sidebar border-r flex flex-col
 * items-center py-3`，激活项内圈 `.w-9 h-9 rounded-full bg-primary`。
 * ------------------------------------------------------------------ */

export type RailKey = "projects" | "skills" | "pipelines";

/** 锚点矩形 —— 弹层定位用，避免依赖 overlays 的类型造成循环导入。 */
export type AnchorBox = { top: number; left: number; width: number; height: number };

const RAIL_ITEMS: { key: RailKey; label: string; icon: ReactNode }[] = [
  { key: "projects", label: "项目", icon: <FolderOpen className="h-4.5 w-4.5" /> },
  { key: "skills", label: "技能", icon: <Zap className="h-4.5 w-4.5" /> },
  { key: "pipelines", label: "流水线", icon: <Route className="h-4.5 w-4.5" /> },
];

export function Rail({
  active,
  onSelect,
  initials,
  logoSrc,
  onHelp,
}: {
  active: RailKey;
  onSelect: (key: RailKey) => void;
  initials: string;
  logoSrc?: string;
  onHelp?: (anchor: AnchorBox) => void;
}) {
  return (
    <div className="relative z-10 flex h-screen w-[60px] flex-col items-center border-r border-sidebar-border bg-sidebar py-3">
      <div className="mb-6 mt-2 flex flex-col items-center">
        <Link href="/workbench" className="cursor-pointer transition-opacity hover:opacity-80" aria-label="BioAgent">
          {logoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoSrc} alt="BioAgent" className="h-8 w-8 rounded-lg object-contain" />
          ) : (
            <BrandMark size={30} />
          )}
        </Link>
      </div>

      <div className="flex w-full flex-1 flex-col items-center gap-1.5 pt-2">
        {RAIL_ITEMS.map((item) => {
          const isActive = item.key === active;
          return (
            <button
              key={item.key}
              type="button"
              aria-label={item.label}
              onClick={() => onSelect(item.key)}
              className={cn(
                "group flex w-full flex-col items-center gap-1 py-2 transition-colors",
                isActive
                  ? "text-foreground"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              <div
                className={cn(
                  "flex h-9 w-9 items-center justify-center rounded-full transition-colors",
                  isActive ? "bg-primary text-primary-foreground" : "group-hover:bg-muted",
                )}
              >
                {item.icon}
              </div>
              <span className="text-[10px] font-medium">{item.label}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-auto flex flex-col items-center gap-2 pb-3">
        <button
          type="button"
          aria-label="帮助"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onHelp?.({ top: r.top, left: r.left, width: r.width, height: r.height });
          }}
          className="group flex w-full flex-col items-center gap-1 py-1 text-muted-foreground transition-colors hover:text-foreground"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full transition-colors group-hover:bg-muted">
            <svg viewBox="0 0 24 24" fill="none" className="h-4.5 w-4.5" stroke="currentColor" strokeWidth="2">
              <circle cx="12" cy="12" r="10" />
              <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" strokeLinecap="round" />
              <path d="M12 17h.01" strokeLinecap="round" />
            </svg>
          </div>
          <span className="text-[10px] font-medium">帮助</span>
        </button>

        <button
          type="button"
          className="inline-flex h-9 w-9 items-center justify-center overflow-hidden rounded-xl"
        >
          <span className="flex h-full w-full items-center justify-center rounded-xl bg-gradient-to-br from-primary/70 to-primary text-xs font-medium text-foreground">
            {initials}
          </span>
        </button>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 侧栏折叠区分隔条
 * 复刻 `.flex items-center justify-between px-3 bg-muted/50 min-h-[40px]
 * select-none shrink-0 border-t border-b`
 * ------------------------------------------------------------------ */

export function SectionBar({
  title,
  right,
  collapsed,
  onToggle,
  className,
}: {
  title: string;
  right?: ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex min-h-[40px] shrink-0 select-none items-center justify-between border-b border-t bg-muted/50 px-3",
        className,
      )}
    >
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex items-center justify-center gap-1 rounded-md px-1 py-0.5 text-sm font-medium transition-colors hover:bg-accent"
        >
          <ChevronDown
            className={cn("h-3.5 w-3.5 transition-transform", collapsed && "-rotate-90")}
          />
          <span className="text-sm font-medium">{title}</span>
        </button>
      </div>
      <div className="flex items-center gap-1">{right}</div>
    </div>
  );
}

/** 小图标按钮 —— 侧栏 / 顶栏里反复出现的那种 24px 幽灵按钮。 */
export function IconButton({
  children,
  onClick,
  title,
  active,
  className,
}: {
  children: ReactNode;
  onClick?: () => void;
  title?: string;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(
        "inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground",
        active && "bg-accent text-foreground",
        className,
      )}
    >
      {children}
    </button>
  );
}

/* ------------------------------------------------------------------ *
 * 可拖拽分栏 —— 复刻存档里的 `cursor-col-resize` 竖条
 * ------------------------------------------------------------------ */

export function useDragWidth(initial: number, min: number, max: number) {
  const [width, setWidth] = useState(initial);
  const dragging = useRef(false);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      dragging.current = true;
      (e.target as HTMLElement).setPointerCapture?.(e.pointerId);
      e.preventDefault();
    },
    [],
  );

  useEffect(() => {
    function move(e: PointerEvent) {
      if (!dragging.current) return;
      setWidth((w) => Math.min(max, Math.max(min, w + e.movementX)));
    }
    function up() {
      dragging.current = false;
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [max, min]);

  return { width, onPointerDown };
}

/* ------------------------------------------------------------------ *
 * 文件行 —— 云盘列表 / 结果列表共用的排版
 * ------------------------------------------------------------------ */

export function fileIconFor(name: string) {
  const lower = name.toLowerCase();
  if (lower.endsWith(".csv") || lower.endsWith(".xlsx") || lower.endsWith(".tsv")) {
    return <FileSpreadsheet className="h-4 w-4 shrink-0 text-muted-foreground" />;
  }
  if (lower.endsWith(".json")) return <FileJson className="h-3.5 w-3.5" />;
  return <FileText className="h-3.5 w-3.5" />;
}

export function DriveFileRow({
  name,
  time,
  onPreview,
}: {
  name: string;
  time: string;
  onPreview?: () => void;
}) {
  return (
    <div className="group ml-2 flex cursor-grab items-center gap-2 rounded-md px-3 py-1.5 hover:bg-accent/50">
      {fileIconFor(name)}
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      <button
        type="button"
        onClick={onPreview}
        className="invisible shrink-0 rounded p-0.5 hover:bg-accent group-hover:visible"
        aria-label={`预览 ${name}`}
      >
        <Eye className="h-3.5 w-3.5 text-muted-foreground" />
      </button>
      <span className="min-w-[52px] shrink-0 whitespace-nowrap text-right text-xs text-muted-foreground">
        {time}
      </span>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 顶栏 —— h-14 面包屑 + 操作区
 * ------------------------------------------------------------------ */

/** 上游原话（抓包与截图一致），不要翻译：这是产品的真实限制说明。 */
export const TRANSFER_DISABLED_HINT = "只有共享项目中的会话可以移交。";

export function ChatTopbar({
  projectName,
  taskTitle,
  runtimeLabel,
  onShare,
  onLayout,
  transferDisabled = true,
}: {
  projectName: string;
  taskTitle: string;
  runtimeLabel?: string;
  onShare?: () => void;
  onLayout?: (anchor: AnchorBox) => void;
  /**
   * 上游规则：只有共享项目里的会话才能移交。本站会话都挂在私人项目下，
   * 所以默认置灰；真要开放时把这里翻成 false 即可。
   */
  transferDisabled?: boolean;
}) {
  return (
    <div className="flex h-14 flex-shrink-0 items-center border-b border-border bg-background px-4">
      <div className="flex min-w-0 max-w-full items-center gap-1.5 text-sm">
        <button
          type="button"
          className="min-w-0 max-w-[clamp(5rem,20vw,12rem)] truncate font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          {projectName}
        </button>
        <span className="flex-shrink-0 text-muted-foreground">/</span>
        <span className="min-w-0 max-w-[clamp(8rem,40vw,36rem)] shrink truncate font-medium">
          {taskTitle}
        </span>

        <div className="ml-1 flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onShare}
            className="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium transition-colors hover:bg-accent"
          >
            <Share2 className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">分享</span>
          </button>
          <button
            type="button"
            aria-label="移交会话访问权"
            aria-disabled={transferDisabled}
            title={transferDisabled ? TRANSFER_DISABLED_HINT : "移交会话访问权"}
            onClick={(e) => {
              if (transferDisabled) e.preventDefault();
            }}
            data-transfer-disabled={transferDisabled ? "true" : undefined}
            className={cn(
              "group/tt relative inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium transition-colors",
              transferDisabled
                ? "cursor-not-allowed text-muted-foreground/70"
                : "hover:bg-accent",
            )}
          >
            <span className="relative inline-flex">
              <ArrowRightLeft className="h-4 w-4" />
              {transferDisabled && (
                <span className="pointer-events-none absolute inset-[-1px] flex items-center justify-center">
                  <span className="h-[1.5px] w-[21px] rotate-[35deg] rounded-full bg-current" />
                </span>
              )}
            </span>
            <span className="hidden text-xs sm:inline">移交</span>
            {transferDisabled && (
              <span
                role="tooltip"
                className="pointer-events-none absolute left-1/2 top-full z-40 mt-2 hidden -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2.5 py-1.5 text-xs font-normal text-popover-foreground shadow-md group-hover/tt:block"
              >
                {TRANSFER_DISABLED_HINT}
              </span>
            )}
          </button>
          <button
            type="button"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              onLayout?.({ top: r.top, left: r.left, width: r.width, height: r.height });
            }}
            className="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium transition-colors hover:bg-accent"
          >
            <Settings2 className="h-4 w-4" />
            <span className="hidden text-xs sm:inline">布局</span>
          </button>
        </div>
      </div>

      <div className="ml-auto flex flex-shrink-0 items-center pl-3">
        <span
          aria-label={`Agent runtime ${runtimeLabel ?? "0s"}`}
          className="flex flex-shrink-0 items-center gap-1.5 text-xs text-muted-foreground"
        >
          <span className="relative flex h-1.5 w-1.5 flex-shrink-0">
            <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-muted-foreground/30" />
          </span>
          <span className="font-mono tabular-nums">{runtimeLabel ?? "0s"}</span>
        </span>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 输入区 —— 复刻 `#composer-stack-region .px-8` + `.rounded-lg bg-card shadow-lg`
 * ------------------------------------------------------------------ */

export function Composer({
  value,
  onChange,
  onSend,
  disabled,
  autoMode,
  onAutoModeChange,
  model,
  onModelChange,
  tip,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: () => void;
  disabled?: boolean;
  autoMode: boolean;
  onAutoModeChange: (v: boolean) => void;
  model: string;
  onModelChange: (anchor: AnchorBox) => void;
  tip: string;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(220, el.scrollHeight)}px`;
  }, [value]);

  return (
    <div className="px-8">
      <div className="flex items-start gap-2 px-4 pb-1.5 text-[13px] text-muted-foreground">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <span className="transition-opacity duration-300">{tip}</span>
      </div>

      <div className="pb-4 space-y-2">
        <div className="relative">
          <div className="rounded-lg border border-border bg-card text-card-foreground shadow-lg">
            <div className="p-2">
              <div className="flex flex-col gap-0">
                <div className="relative w-full">
                  {!value && (
                    <div className="pointer-events-none absolute left-4 top-2 text-base text-muted-foreground">
                      问我任何问题...
                    </div>
                  )}
                  <textarea
                    ref={ref}
                    value={value}
                    rows={1}
                    onChange={(e) => onChange(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        onSend();
                      }
                    }}
                    className="w-full resize-none overflow-y-auto break-words whitespace-pre-wrap bg-transparent px-4 pb-0 pt-2 text-base leading-normal outline-none"
                  />
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-label="添加到消息"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                  </div>
                  <div className="shrink-0 flex items-center gap-2">
                    <div className="flex flex-wrap items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          onModelChange({ top: r.top, left: r.left, width: r.width, height: r.height });
                        }}
                        className="flex h-7 items-center gap-1 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted"
                      >
                        <span className="truncate">{model}</span>
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      </button>
                      <button
                        type="button"
                        aria-label="发送"
                        disabled={disabled}
                        onClick={onSend}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-md bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Send className="h-4 w-4 stroke-[3]" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 px-3 py-1.5">
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoMode}
                  aria-label="自动"
                  onClick={() => onAutoModeChange(!autoMode)}
                  className={cn(
                    "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors",
                    autoMode ? "bg-primary" : "bg-input",
                  )}
                >
                  <span
                    className={cn(
                      "pointer-events-none block h-3 w-3 rounded-full bg-background shadow-sm transition-transform",
                      autoMode ? "translate-x-3" : "translate-x-0",
                    )}
                  />
                </button>
                <span className="text-sm text-muted-foreground">自动</span>
                <span
                  title="自动回答澄清问题并批准计划审核。"
                  className="inline-flex h-4 w-4 cursor-pointer items-center justify-center text-muted-foreground/70 hover:text-muted-foreground"
                >
                  <svg viewBox="0 0 24 24" fill="none" className="h-3.5 w-3.5" stroke="currentColor" strokeWidth="2">
                    <circle cx="12" cy="12" r="10" />
                    <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" strokeLinecap="round" />
                    <path d="M12 17h.01" strokeLinecap="round" />
                  </svg>
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ *
 * 右侧产出面板 —— 待办 / 结果
 * ------------------------------------------------------------------ */

export function RightDock({
  tab,
  onTabChange,
  planContent,
  files,
  onRefresh,
  onClose,
  preview,
  onPreview,
}: {
  tab: "plan" | "files";
  onTabChange: (t: "plan" | "files") => void;
  planContent: ReactNode;
  files: { name: string; time: string }[];
  onRefresh?: () => void;
  onClose?: () => void;
  preview?: string;
  onPreview: (name: string) => void;
}) {
  const [filter, setFilter] = useState("");
  const [view, setView] = useState<"list" | "columns">("list");
  const filtered = files.filter((f) => f.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="flex h-full flex-col border-l border-border bg-background">
      {/* 待办 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SectionBar
          title="待办"
          right={
            <IconButton title="关闭" onClick={onClose}>
              <X className="h-3.5 w-3.5" />
            </IconButton>
          }
        />
        <div className="relative min-h-0 flex-1 overflow-y-auto">
          {planContent ?? (
            <div className="flex h-full flex-col items-center justify-center gap-1 p-4 text-center text-muted-foreground">
              <div className="mb-3 flex h-24 w-24 items-center justify-center rounded-full bg-muted/60">
                <Sparkles className="h-9 w-9 opacity-40" />
              </div>
              <p className="text-sm">暂无待办列表</p>
              <p className="mt-1 text-xs">多步骤任务会显示待办项</p>
            </div>
          )}
        </div>
      </div>

      <div className="h-1 flex-shrink-0 cursor-row-resize border-t border-border transition-colors hover:bg-primary/30" />

      {/* 结果 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SectionBar
          title="结果"
          right={
            <>
              <IconButton title="刷新" onClick={onRefresh}>
                <RefreshCw className="h-3.5 w-3.5" />
              </IconButton>
              <div className="flex items-center gap-0.5 rounded-md bg-foreground/[0.08] p-0.5">
                <IconButton title="列表" active={view === "list"} onClick={() => setView("list")}>
                  <List className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton title="分栏" active={view === "columns"} onClick={() => setView("columns")}>
                  <Columns2 className="h-3.5 w-3.5" />
                </IconButton>
              </div>
              <button
                type="button"
                className="inline-flex h-6 items-center gap-1 rounded px-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ArrowUpDown className="h-3 w-3" />
                Time
              </button>
              <IconButton title="下载全部">
                <Download className="h-3.5 w-3.5" />
              </IconButton>
            </>
          }
        />

        <div className="flex min-h-0 flex-1 flex-col">
          <div className="flex-shrink-0 px-3 pb-1 pt-2">
            <div className="relative">
              <Search className="absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-muted-foreground" />
              <input
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                placeholder="筛选文件..."
                className="h-7 w-full rounded border border-border bg-muted/50 pl-7 pr-7 text-xs outline-none focus:ring-1 focus:ring-ring"
              />
              {filter && (
                <button
                  type="button"
                  onClick={() => setFilter("")}
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex-shrink-0 px-3 pb-1 pt-2">
            <div className="flex items-center gap-1 border-b border-border pb-1.5 text-xs text-muted-foreground">
              <span className="flex items-center gap-1 font-medium text-foreground">
                <House className="h-3.5 w-3.5" />
              </span>
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            <div className="p-3">
              {filtered.length === 0 ? (
                <p className="px-2 py-6 text-center text-xs text-muted-foreground">
                  {files.length === 0 ? "本次任务还没有产出文件" : "没有匹配的文件"}
                </p>
              ) : (
                filtered.map((f) => (
                  <div
                    key={f.name}
                    className="flex min-w-0 items-center gap-1.5 rounded px-2 py-1.5 transition-colors hover:bg-muted/50"
                  >
                    <button
                      type="button"
                      aria-label="选择文件"
                      className="flex h-3.5 w-3.5 flex-shrink-0 items-center justify-center rounded border border-muted-foreground/40"
                    />
                    <span className="flex-shrink-0">{fileIconFor(f.name)}</span>
                    <span
                      onClick={() => onPreview(f.name)}
                      className="min-w-0 flex-1 cursor-pointer truncate text-sm text-foreground hover:underline"
                    >
                      {f.name}
                    </span>
                    <div className="flex flex-shrink-0 items-center gap-0.5">
                      <IconButton title="定位">
                        <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" stroke="currentColor" strokeWidth="2">
                          <line x1="2" y1="12" x2="5" y2="12" />
                          <line x1="19" y1="12" x2="22" y2="12" />
                          <line x1="12" y1="2" x2="12" y2="5" />
                          <line x1="12" y1="19" x2="12" y2="22" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      </IconButton>
                      <IconButton title="下载">
                        <Download className="h-3.5 w-3.5" />
                      </IconButton>
                      <IconButton title="删除">
                        <Trash2 className="h-3 w-3" />
                      </IconButton>
                    </div>
                  </div>
                ))
              )}
            </div>

            {preview && (
              <div className="mt-2 rounded border-0 p-4">
                <div className="text-center">
                  <p className="mb-2 text-sm font-medium text-destructive">预览加载失败</p>
                  <p className="text-xs text-muted-foreground">{preview} · Preview not available</p>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export const dockIcons = { ChevronRight, Clock, Ellipsis, LayoutGrid, PanelLeft, Settings };
