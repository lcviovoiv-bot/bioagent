"use client";

import type { ReactNode } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRightLeft,
  ArrowUpDown,
  Bookmark,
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
import { useI18n } from "@/lib/i18n";
import { uploadFiles } from "@/lib/uploads/client";

/* ------------------------------------------------------------------ *
 * 纵向图标栏 · w-[60px]
 * 复刻自存档 DOM：`.w-[60px] h-screen bg-sidebar border-r flex flex-col
 * items-center py-3`，激活项内圈 `.w-9 h-9 rounded-full bg-primary`。
 * ------------------------------------------------------------------ */

export type RailKey = "projects" | "skills" | "pipelines";

/** 锚点矩形 —— 弹层定位用，避免依赖 overlays 的类型造成循环导入。 */
export type AnchorBox = { top: number; left: number; width: number; height: number };

const RAIL_ITEMS: { key: RailKey; labelKey: "rail.projects" | "rail.skills" | "rail.pipelines"; icon: ReactNode }[] = [
  { key: "projects", labelKey: "rail.projects", icon: <FolderOpen className="h-4.5 w-4.5" /> },
  { key: "skills", labelKey: "rail.skills", icon: <Zap className="h-4.5 w-4.5" /> },
  { key: "pipelines", labelKey: "rail.pipelines", icon: <Route className="h-4.5 w-4.5" /> },
];

export function Rail({
  active,
  onSelect,
  initials,
  logoSrc,
  onHelp,
  onAccount,
}: {
  active: RailKey;
  onSelect: (key: RailKey) => void;
  initials: string;
  logoSrc?: string;
  onHelp?: (anchor: AnchorBox) => void;
  /** 点头像弹出账户菜单（设置 / 退出登录） */
  onAccount?: (anchor: AnchorBox) => void;
}) {
  const { t } = useI18n();
  return (
    <div className="relative z-10 flex h-screen w-[60px] flex-col items-center border-r border-sidebar-border bg-[var(--rail)] py-3">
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
              aria-label={t(item.labelKey)}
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
              <span className="text-[10px] font-medium">{t(item.labelKey)}</span>
            </button>
          );
        })}
      </div>

      <div className="mt-auto flex flex-col items-center gap-2 pb-3">
        <button
          type="button"
          aria-label={t("rail.help")}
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
          <span className="text-[10px] font-medium">{t("rail.help")}</span>
        </button>

        <button
          type="button"
          aria-label={t("account.settings")}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onAccount?.({ top: r.top, left: r.left, width: r.width, height: r.height });
          }}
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
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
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
 * 可拖拽分隔条（垂直）—— 侧栏「任务 / 云盘」与右侧面板共用
 * 拖拽条在下方内容之上：向下拖 = 下方内容变矮，向上拖 = 变高。
 * ------------------------------------------------------------------ */

export function useDragHeight(
  initial: number,
  min: number,
  max: number,
  storageKey?: string,
) {
  const [height, setHeight] = useState(initial);
  const dragging = useRef(false);
  const startY = useRef(0);
  const startH = useRef(initial);
  const [active, setActive] = useState(false);

  // 恢复上次的手工高度（同一浏览器里保持用户习惯）
  useEffect(() => {
    if (!storageKey) return;
    const raw = window.localStorage.getItem(storageKey);
    const n = raw ? Number.parseInt(raw, 10) : Number.NaN;
    if (Number.isFinite(n)) setHeight(Math.min(max, Math.max(min, n)));
  }, [storageKey, min, max]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      dragging.current = true;
      setActive(true);
      startY.current = e.clientY;
      startH.current = height;
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      e.preventDefault();
    },
    [height],
  );

  useEffect(() => {
    function move(e: PointerEvent) {
      if (!dragging.current) return;
      const next = startH.current - (e.clientY - startY.current);
      setHeight(Math.min(max, Math.max(min, next)));
    }
    function up() {
      if (!dragging.current) return;
      dragging.current = false;
      setActive(false);
      setHeight((h) => {
        if (storageKey) window.localStorage.setItem(storageKey, String(Math.round(h)));
        return h;
      });
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [max, min, storageKey]);

  /** 键盘可用：↑ 变高 / ↓ 变矮，Home 复位 */
  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 48 : 12;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const delta = e.key === "ArrowUp" ? step : -step;
        setHeight((h) => {
          const next = Math.min(max, Math.max(min, h + delta));
          if (storageKey) window.localStorage.setItem(storageKey, String(next));
          return next;
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        setHeight(initial);
        if (storageKey) window.localStorage.setItem(storageKey, String(initial));
      }
    },
    [initial, max, min, storageKey],
  );

  return { height, active, onPointerDown, onKeyDown };
}

/** 横向分隔条本体：1px 静止，hover/拖拽时加粗并高亮。 */
export function HResizer({
  label,
  dragging,
  onPointerDown,
  onKeyDown,
}: {
  label: string;
  dragging?: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      role="separator"
      aria-orientation="horizontal"
      aria-label={label}
      tabIndex={0}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      className={cn(
        "group relative h-px flex-shrink-0 cursor-row-resize bg-border outline-none transition-colors",
        "hover:bg-primary/60 focus-visible:bg-primary",
        dragging && "bg-primary",
      )}
    >
      {/* 命中区放大到 7px，视觉上仍是 1px */}
      <span className="absolute inset-x-0 -top-[3px] -bottom-[3px]" />
      <span
        className={cn(
          "pointer-events-none absolute left-1/2 top-1/2 h-1 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary opacity-0 transition-opacity",
          "group-hover:opacity-100 group-focus-visible:opacity-100",
          dragging && "opacity-100",
        )}
      />
    </div>
  );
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
  const { t } = useI18n();
  return (
    <div className="group ml-2 flex cursor-grab items-center gap-2 rounded-md px-3 py-1.5 hover:bg-accent/50">
      {fileIconFor(name)}
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      <button
        type="button"
        onClick={onPreview}
        className="invisible shrink-0 rounded p-0.5 hover:bg-accent group-hover:visible"
        aria-label={t("common.preview", { name })}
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
/** 旧调用点兼容用；界面文案请走 t("topbar.forkBlocked") */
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
  const { t } = useI18n();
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
            <span className="hidden text-xs sm:inline">{t("topbar.share")}</span>
          </button>
          <button
            type="button"
            aria-label={t("topbar.forkTitle")}
            aria-disabled={transferDisabled}
            title={transferDisabled ? t("topbar.forkBlocked") : t("topbar.forkTitle")}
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
            <span className="hidden text-xs sm:inline">{t("topbar.fork")}</span>
            {transferDisabled && (
              <span
                role="tooltip"
                className="pointer-events-none absolute left-1/2 top-full z-40 mt-2 hidden -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2.5 py-1.5 text-xs font-normal text-popover-foreground shadow-md group-hover/tt:block"
              >
                {t("topbar.forkBlocked")}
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
            <span className="hidden text-xs sm:inline">{t("topbar.layout")}</span>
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

/* ------------------------------------------------------------------ *
 * 推荐度评价条（NPS，0–10）
 * 平台在输入卡上方放了一条一次性评价条：选项点完即收起，结果只落本地。
 * 这里用 localStorage 记住"已评"，刷新后不再打扰。
 * ------------------------------------------------------------------ */

const NPS_KEY = "bioagent.nps.recommend";
const NPS_SCORES = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];

function NpsSurvey() {
  const { t } = useI18n();
  const [score, setScore] = useState<number | null>(null);
  const [done, setDone] = useState(false);
  const [hidden, setHidden] = useState(true);

  // 挂载后再读存储，避免服务端渲染与客户端首帧不一致
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(NPS_KEY);
      if (!raw) {
        setHidden(false);
        return;
      }
      const parsed = JSON.parse(raw) as { score?: number };
      if (typeof parsed?.score === "number") {
        setScore(parsed.score);
        setDone(true);
      } else {
        setHidden(false);
      }
    } catch {
      setHidden(false);
    }
  }, []);

  const vote = (n: number) => {
    setScore(n);
    setDone(true);
    try {
      window.localStorage.setItem(NPS_KEY, JSON.stringify({ score: n, at: Date.now() }));
    } catch {
      /* 写不进去也不影响这一轮交互 */
    }
  };

  const dismiss = () => {
    setHidden(true);
    try {
      window.localStorage.setItem(NPS_KEY, JSON.stringify({ dismissed: true, at: Date.now() }));
    } catch {
      /* 忽略 */
    }
  };

  if (hidden) return null;

  return (
    <div className="mx-1 mb-2 rounded-lg border border-border bg-background px-3 py-2">
      <div className="flex items-start gap-2">
        <p className="min-w-0 flex-1 text-sm text-foreground">{t("composer.npsQuestion")}</p>
        <button
          type="button"
          onClick={dismiss}
          aria-label={t("composer.npsClose")}
          className="-mr-1 -mt-0.5 inline-flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <X className="h-3 w-3" />
        </button>
      </div>

      {done ? (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("composer.npsThanks", { score: score ?? "—" })}
        </p>
      ) : (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1.5">
          <span className="whitespace-nowrap text-[11px] text-muted-foreground">
            {t("composer.npsLow")}
          </span>
          <div className="flex min-w-0 flex-1 items-center justify-between gap-0.5">
            {NPS_SCORES.map((n) => (
              <button
                key={n}
                type="button"
                onClick={() => vote(n)}
                aria-label={t("composer.npsScore", { n })}
                className="inline-flex h-6 w-6 flex-shrink-0 items-center justify-center rounded border border-border text-xs text-foreground transition-colors hover:border-primary hover:bg-primary/10"
              >
                {n}
              </button>
            ))}
          </div>
          <span className="whitespace-nowrap text-[11px] text-muted-foreground">
            {t("composer.npsHigh")}
          </span>
        </div>
      )}
    </div>
  );
}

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
  followups,
  onPersonalize,
  nps,
  onFilesChanged,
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
  /** 输入卡上方的「后续问题」建议列表 */
  followups?: string[];
  /** 输入卡内「个性化设置」入口 */
  onPersonalize?: () => void;
  /** 是否显示输入卡上方的推荐度评价条（任务页有，落地页没有） */
  nps?: boolean;
  /** 上传文件后回调（用于刷新云盘/侧栏文件列表） */
  onFilesChanged?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement | null>(null);
  const { t } = useI18n();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const [followOpen, setFollowOpen] = useState(true);

  const handleFiles = useCallback(
    async (list: FileList | File[]) => {
      const candidates = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
      if (!candidates.length) {
        setUploadError("未选中可上传文件");
        return;
      }
      setUploading(true);
      setUploadError("");
      try {
        const result = await uploadFiles(candidates);
        if (result.uploaded.length) {
          setUploadError("");
          await onFilesChanged?.();
        }
        if (result.failed.length) {
          setUploadError(result.failed.slice(0, 3).map((f) => `${f.name}：${f.error}`).join("；"));
        }
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [onFilesChanged],
  );

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(220, el.scrollHeight)}px`;
  }, [value]);

  return (
    <div className="px-8">
      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        disabled={uploading}
        onChange={(e) => {
          if (e.target.files?.length) void handleFiles(e.target.files);
        }}
      />
      <div className="flex items-start gap-2 px-4 pb-1.5 text-[13px] text-muted-foreground">
        <Sparkles className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
        <span className="transition-opacity duration-300">{tip}</span>
      </div>

      {/* 后续问题 */}
      {followups && followups.length > 0 && (
        <div className="mx-1 mb-2 overflow-hidden rounded-lg border border-border bg-muted/40">
          <button
            type="button"
            onClick={() => setFollowOpen((v) => !v)}
            aria-expanded={followOpen}
            className="flex w-full items-center gap-2 px-3 py-2 text-sm transition-colors hover:bg-accent/60"
          >
            <Bookmark className="h-3.5 w-3.5 flex-shrink-0 text-muted-foreground" />
            <span className="flex-1 text-left font-medium">{t("composer.followups")}</span>
            <ChevronDown
              className={cn(
                "h-3.5 w-3.5 flex-shrink-0 text-muted-foreground transition-transform",
                !followOpen && "-rotate-90",
              )}
            />
          </button>
          {followOpen && (
            <ul className="space-y-0.5 px-3 pb-2">
              {followups.map((q) => (
                <li key={q}>
                  <button
                    type="button"
                    onClick={() => onChange(q)}
                    className="w-full truncate rounded px-1 py-1 text-left text-sm text-muted-foreground transition-colors hover:bg-accent/60 hover:text-foreground"
                  >
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* 推荐度评价条 */}
      {nps && <NpsSurvey />}

      <div className="pb-4 space-y-2">
        <div className="relative">
          <div className="rounded-lg border border-border bg-card text-card-foreground shadow-lg">
            <div className="p-2">
              <div className="flex flex-col gap-0">
                <div className="relative w-full">
                  {!value && (
                    <div className="pointer-events-none absolute left-4 top-2 text-base text-muted-foreground">
                      {t("composer.placeholder")}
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

                {/* 个性化设置入口：定制输出格式、语言等 */}
                <div className="flex items-center gap-1.5 px-3 pb-1 text-xs text-muted-foreground">
                  <Settings2 className="h-3 w-3 flex-shrink-0" />
                  <span className="min-w-0 truncate">{t("composer.personalizeHint")}</span>
                  <button
                    type="button"
                    onClick={onPersonalize}
                    className="flex-shrink-0 underline decoration-dotted underline-offset-2 transition-colors hover:text-foreground"
                  >
                    {t("composer.personalize")}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      aria-label={t("composer.addToMessage")}
                      title="添加文件到消息"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-50"
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {uploading && (
                      <span className="text-xs text-muted-foreground">上传中…</span>
                    )}
                    {uploadError && (
                      <span className="truncate text-xs text-rose-600" title={uploadError}>
                        {uploadError}
                      </span>
                    )}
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
                        aria-label={t("composer.send")}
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
                  aria-label={t("composer.auto")}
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
                <span className="text-sm text-muted-foreground">{t("composer.auto")}</span>
                <span
                  title={t("composer.autoHint")}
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
  const { t } = useI18n();
  const filtered = files.filter((f) => f.name.toLowerCase().includes(filter.toLowerCase()));

  return (
    <div className="flex h-full flex-col border-l border-border bg-background">
      {/* 待办 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SectionBar
          title={t("panel.todo")}
          right={
            <IconButton title={t("common.close")} onClick={onClose}>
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
              <p className="text-sm">{t("panel.emptyTodo")}</p>
              <p className="mt-1 text-xs">{t("panel.emptyTodoHint")}</p>
            </div>
          )}
        </div>
      </div>

      <div className="h-1 flex-shrink-0 cursor-row-resize border-t border-border transition-colors hover:bg-primary/30" />

      {/* 结果 */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        <SectionBar
          title={t("panel.results")}
          right={
            <>
              <IconButton title={t("common.refresh")} onClick={onRefresh}>
                <RefreshCw className="h-3.5 w-3.5" />
              </IconButton>
              <div className="flex items-center gap-0.5 rounded-md bg-foreground/[0.08] p-0.5">
                <IconButton
                  title={t("common.list")}
                  active={view === "list"}
                  onClick={() => setView("list")}
                >
                  <List className="h-3.5 w-3.5" />
                </IconButton>
                <IconButton
                  title={t("common.columns")}
                  active={view === "columns"}
                  onClick={() => setView("columns")}
                >
                  <Columns2 className="h-3.5 w-3.5" />
                </IconButton>
              </div>
              <button
                type="button"
                className="inline-flex h-6 items-center gap-1 rounded px-1 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ArrowUpDown className="h-3 w-3" />
                {t("common.time")}
              </button>
              <IconButton title={t("common.downloadAll")}>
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
                placeholder={t("common.filterFiles")}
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
                  {files.length === 0 ? t("panel.noFilesYet") : t("panel.noMatchFiles")}
                </p>
              ) : (
                filtered.map((f) => (
                  <div
                    key={f.name}
                    className="flex min-w-0 items-center gap-1.5 rounded px-2 py-1.5 transition-colors hover:bg-muted/50"
                  >
                    <button
                      type="button"
                      aria-label={t("common.selectFile")}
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
                      <IconButton title={t("common.locate")}>
                        <svg viewBox="0 0 24 24" fill="none" className="h-3 w-3" stroke="currentColor" strokeWidth="2">
                          <line x1="2" y1="12" x2="5" y2="12" />
                          <line x1="19" y1="12" x2="22" y2="12" />
                          <line x1="12" y1="2" x2="12" y2="5" />
                          <line x1="12" y1="19" x2="12" y2="22" />
                          <circle cx="12" cy="12" r="3" />
                        </svg>
                      </IconButton>
                      <IconButton title={t("common.download")}>
                        <Download className="h-3.5 w-3.5" />
                      </IconButton>
                      <IconButton title={t("common.delete")}>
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
                  <p className="mb-2 text-sm font-medium text-destructive">
                    {t("panel.previewFailed")}
                  </p>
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
