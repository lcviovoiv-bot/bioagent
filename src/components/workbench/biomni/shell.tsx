"use client";

import { useWorkbenchProjectId } from "@/components/workbench/project-context";

import type { ReactNode } from "react";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import {
  ArrowRightLeft,
  ArrowUpDown,
  ChevronDown,
  Pause,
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
  RefreshCw,
  Route,
  Search,
  Send,
  Settings,
  Settings2,
  Share2,
  Sparkles,
  AtSign,
  Trash2,
  X,
  Zap,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { readLocal, writeLocal } from "@/lib/safe-storage";
import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { useI18n } from "@/lib/i18n";
import type { UploadedFile } from "@/lib/uploads/client";
import { describeDuplicates, uploadFiles } from "@/lib/uploads/client";
import { extractClipboardImageFiles, isImageAttachmentName } from "@/lib/uploads/paste-image";
import { ComposerAddMenu } from "@/components/workbench/ComposerAddMenu";
import { ComposerRunOptionsMenu } from "@/components/workbench/ComposerRunOptionsMenu";
import { OrgChangelogBell } from "@/components/settings/OrgChangelogBell";
import {
  shouldPromptSwarmUpgrade,
  upgradeIntent,
  type UpgradeEntryPoint,
} from "@/components/billing/upgrade-entry";
import {
  ComposerTypeahead,
  getComposerFieldCaret,
  setComposerFieldCaret,
  useComposerTypeahead,
} from "@/components/workbench/ComposerTypeahead";
import { BIOMNI_LAYOUT } from "./layout-spec";
import { toast } from "sonner";
import { Image as ImageIcon } from "lucide-react";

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
    <div
      className="relative z-10 flex h-screen flex-col items-center border-r bg-sidebar py-3"
      style={{ width: BIOMNI_LAYOUT.railWidthPx }}
    >
      <div className="mb-6 mt-2 flex flex-col items-center">
        <Link href="/new" className="cursor-pointer transition-opacity hover:opacity-80" aria-label="BioAgent">
          {logoSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logoSrc} alt="BioAgent" className="h-9 w-9 rounded-lg object-contain" />
          ) : (
            <BrandMark size={36} />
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
                  isActive ? "bg-primary text-foreground" : "group-hover:bg-muted",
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
          aria-haspopup="menu"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            onHelp?.({ top: r.top, left: r.left, width: r.width, height: r.height });
          }}
          className="group flex w-full flex-col items-center gap-1 py-1 text-muted-foreground transition-colors hover:text-foreground focus:outline-none"
        >
          <div className="flex h-9 w-9 items-center justify-center rounded-full transition-colors group-hover:bg-muted">
<svg viewBox="0 0 24 24" fill="none" className="h-[18px] w-[18px]" stroke="currentColor" strokeWidth="2">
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
          className="inline-flex h-11 w-11 items-center justify-center gap-2 overflow-hidden rounded-xl p-0 hover:bg-transparent hover:opacity-80"
        >
          <span className="relative flex h-9 w-9 shrink-0 items-center justify-center overflow-hidden rounded-xl">
            <span className="flex h-full w-full items-center justify-center rounded-xl bg-muted bg-gradient-to-br from-pink-300 via-purple-300 to-orange-300 text-xs font-medium text-foreground">
              {initials}
            </span>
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
  titleExtra,
  right,
  collapsed,
  onToggle,
  className,
  topBorder,
}: {
  title: string;
  /** Archive compute: CircleHelp sits beside the title, not in the right action cluster. */
  titleExtra?: ReactNode;
  right?: ReactNode;
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
  /** 抓取页里「任务」区块多一道上边框（border-t border-t-black），云盘/右栏没有 */
  topBorder?: boolean;
}) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "flex min-h-[40px] shrink-0 select-none items-center justify-between border-b-2 border-b-primary bg-muted/50 px-3",
        topBorder && "border-t border-t-black",
        className,
      )}
    >
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <button
          type="button"
          onClick={onToggle}
          title={t("sidebar.collapseSection")}
          aria-expanded={collapsed === undefined ? undefined : !collapsed}
          className="-ml-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ChevronDown
            className={cn("h-3.5 w-3.5 transition-transform", collapsed && "-rotate-90")}
          />
        </button>
        <span className="truncate text-sm font-medium">{title}</span>
        {titleExtra}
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
  ariaExpanded,
  ariaControls,
  ariaHasPopup,
  ariaKeyshortcuts,
}: {
  children: ReactNode;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
  title?: string;
  active?: boolean;
  className?: string;
  /** 展开 / 收起类按钮用：告诉读屏器它控制的那块区域现在是开还是关 */
  ariaExpanded?: boolean;
  ariaControls?: string;
  ariaHasPopup?: "menu" | "dialog" | "listbox" | "true" | "false";
  ariaKeyshortcuts?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      aria-expanded={ariaExpanded}
      aria-controls={ariaControls}
      aria-haspopup={ariaHasPopup}
      aria-keyshortcuts={ariaKeyshortcuts}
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
    const raw = readLocal(storageKey);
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
        if (storageKey) writeLocal(storageKey, String(Math.round(h)));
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
          if (storageKey) writeLocal(storageKey, String(next));
          return next;
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        setHeight(initial);
        if (storageKey) writeLocal(storageKey, String(initial));
      }
    },
    [initial, max, min, storageKey],
  );

  return { height, active, onPointerDown, onKeyDown };
}

/**
 * Sidebar tasks/drive vertical split as percentages — Biomni Lab archive uses
 * two `height: 50%` panels with a 1px row-resize between them (not flex-1 + fixed px).
 */
export function useDragSplitPercent(
  initialPercent: number,
  minPercent: number,
  maxPercent: number,
  storageKey?: string,
) {
  const [percent, setPercent] = useState(initialPercent);
  const dragging = useRef(false);
  const startY = useRef(0);
  const startPct = useRef(initialPercent);
  const parentH = useRef(1);
  const [active, setActive] = useState(false);

  useEffect(() => {
    if (!storageKey) return;
    const raw = readLocal(storageKey);
    const n = raw ? Number.parseFloat(raw) : Number.NaN;
    if (Number.isFinite(n)) setPercent(Math.min(maxPercent, Math.max(minPercent, n)));
  }, [storageKey, minPercent, maxPercent]);

  const onPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      dragging.current = true;
      setActive(true);
      startY.current = e.clientY;
      startPct.current = percent;
      const parent = e.currentTarget.parentElement;
      parentH.current = Math.max(1, parent?.clientHeight ?? 1);
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
      e.preventDefault();
    },
    [percent],
  );

  useEffect(() => {
    function move(e: PointerEvent) {
      if (!dragging.current) return;
      const deltaPct = ((startY.current - e.clientY) / parentH.current) * 100;
      setPercent(Math.min(maxPercent, Math.max(minPercent, startPct.current + deltaPct)));
    }
    function up() {
      if (!dragging.current) return;
      dragging.current = false;
      setActive(false);
      setPercent((p) => {
        const next = Math.round(p * 10) / 10;
        if (storageKey) writeLocal(storageKey, String(next));
        return next;
      });
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [maxPercent, minPercent, storageKey]);

  const onKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      const step = e.shiftKey ? 8 : 2;
      if (e.key === "ArrowUp" || e.key === "ArrowDown") {
        e.preventDefault();
        const delta = e.key === "ArrowUp" ? step : -step;
        setPercent((p) => {
          const next = Math.min(maxPercent, Math.max(minPercent, p + delta));
          if (storageKey) writeLocal(storageKey, String(next));
          return next;
        });
      } else if (e.key === "Home") {
        e.preventDefault();
        setPercent(initialPercent);
        if (storageKey) writeLocal(storageKey, String(initialPercent));
      }
    },
    [initialPercent, maxPercent, minPercent, storageKey],
  );

  return { percent, active, onPointerDown, onKeyDown };
}

/** 横向分隔条本体：1px 静止，hover/拖拽时加粗并高亮。 */
export function HResizer({
  label,
  dragging,
  onPointerDown,
  onKeyDown,
  tone = "rule",
}: {
  label: string;
  dragging?: boolean;
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLDivElement>) => void;
  /**
   * `rule` — sidebar tasks/drive (archive `h-px bg-black`).
   * `gap` — dock todo/results (archive `h-1` with no fill until hover).
   */
  tone?: "rule" | "gap";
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
        "relative flex-shrink-0 cursor-row-resize outline-none transition-all",
        tone === "gap"
          ? cn(
              "h-1 hover:bg-primary/30 focus-visible:bg-primary",
              dragging && "bg-primary/30",
            )
          : cn(
              "h-px bg-black",
              "hover:h-1 hover:bg-primary/30 focus-visible:h-1 focus-visible:bg-primary",
              dragging && "h-1 bg-primary/30",
            ),
      )}
    >
      {/* 命中区放大到 7px，视觉上仍是 1px / 4px */}
      <span className="absolute inset-x-0 -top-[3px] -bottom-[3px]" />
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

/**
 * 云盘文件行的拖拽载荷。云盘里的行可以拖到「Project results」页签/结果区去发布
 * （上游空态写的就是 "Drag results here to publish them"）。用私有 MIME 而不是
 * `text/plain`：拖进编辑器/终端时不会掉出一串我们的内部 id。
 */
export const DRIVE_FILE_MIME = "application/x-bioagent-file";

export function DriveFileRow({
  name,
  time,
  onPreview,
  active = false,
  fileId,
  highlighted = false,
  dragPayload,
}: {
  name: string;
  time: string;
  onPreview?: () => void;
  /** 当前正在 /files 预览的文件：高亮该行，让云盘栏和右侧文件详情保持同步 */
  active?: boolean;
  /** 记录 id：内容去重命中后按它定位并滚动到这一行。 */
  fileId?: string;
  /** 刚被顶到云盘最前的那一行：短暂描边，说明「东西在这儿，不是没上传」。 */
  highlighted?: boolean;
  /**
   * 拖拽发布时放进 `DRIVE_FILE_MIME` 的值（发布接口的文件 id）。
   * 只有任务产物（`out/`）才有：用户上传和被拖进来当"结果"发布是两件事。
   */
  dragPayload?: string;
}) {
  const { t } = useI18n();
  return (
    <div
      className={cn(
        "group ml-2 flex cursor-grab items-center gap-2 rounded-md px-3 py-1.5 transition-colors hover:bg-accent/50",
        active && "bg-accent/60",
        highlighted && "bg-accent/70 ring-1 ring-primary",
      )}
      data-active={active ? "true" : undefined}
      data-file-id={fileId}
      // 只有拿得到发布 id 的行才能拖：发布接口按 id 定位文件，靠文件名猜路径
      // 在重名产物上会发错东西。
      draggable={Boolean(dragPayload)}
      onDragStart={(event) => {
        if (!dragPayload) return;
        event.dataTransfer.setData(DRIVE_FILE_MIME, dragPayload);
        event.dataTransfer.setData("text/plain", name);
        event.dataTransfer.effectAllowed = "copy";
      }}
    >
      {fileIconFor(name)}
      <span className="min-w-0 flex-1 truncate text-sm">{name}</span>
      <button
        type="button"
        onClick={onPreview}
        title={t("common.preview", { name })}
        className={cn(
          "shrink-0 rounded p-0.5 hover:bg-accent group-hover:visible",
          active ? "visible" : "invisible",
        )}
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

export const ProjectNameContext = createContext<string | undefined>(undefined);

export function ChatTopbar({
  projectName,
  taskTitle,
  skill,
  runtimeLabel,
  onShare,
  isShared = false,
  onLayout,
  transferDisabled = true,
}: {
  projectName: string;
  taskTitle: string;
  skill?: string;
  runtimeLabel?: string;
  onShare?: () => void;
  isShared?: boolean;
  onLayout?: (anchor: AnchorBox) => void;
  /**
   * 上游规则：只有共享项目里的会话才能移交。本站会话都挂在私人项目下，
   * 所以默认置灰；真要开放时把这里翻成 false 即可。
   */
  transferDisabled?: boolean;
}) {
  const { t } = useI18n();
  const activeProjectName = useContext(ProjectNameContext);
  return (
    <div className="flex h-14 flex-shrink-0 items-center border-b border-border bg-background px-4">
      <div className="flex min-w-0 max-w-full items-center gap-1.5 text-sm">
        <button
          type="button"
          className="font-medium hover:text-foreground text-muted-foreground transition-colors truncate min-w-0 max-w-[clamp(5rem,28vw,24rem)] shrink"
        >
          {activeProjectName ?? projectName}
        </button>
        <span className="flex-shrink-0 text-muted-foreground">/</span>
        <span className="min-w-0 max-w-[clamp(8rem,40vw,36rem)] shrink truncate font-medium">
          {taskTitle}
        </span>
        {skill ? (
          <span className="ml-1 inline-flex max-w-[16rem] shrink-0 items-center gap-1 rounded-full border border-[#d9dc9a] bg-[#DBE7FE] px-2 py-0.5 text-[11px] font-medium text-[#2F4C8F]">
            <Sparkles className="h-3 w-3 shrink-0" />
            <span className="truncate">{skill}</span>
          </span>
        ) : null}

        <div className="ml-1 flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label={t(isShared ? "topbar.shared" : "topbar.share")}
            disabled={!onShare}
            onClick={onShare}
            className="inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1 text-sm font-medium transition-colors hover:bg-accent"
          >
            <span className="relative inline-flex">
              <Share2 className="h-4 w-4" />
              {isShared && <span aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-emerald-500 ring-1 ring-background" />}
            </span>
            <span className="hidden text-xs sm:inline">{t(isShared ? "topbar.shared" : "topbar.share")}</span>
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

      <div className="ml-auto flex flex-shrink-0 items-center gap-2 pl-3">
        <OrgChangelogBell />
        <span
          data-testid="task-runtime-readout"
          data-state="idle"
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
  onStop,
  sending = false,
  disabled,
  model,
  onModelChange,
  tip,
  onFilesChanged,
  onFilesUploaded,
  uploading = false,
  onUploadingChange,
  onNavigate,
  onAttachSkill,
  attachments = [],
  onRemoveAttachment,
  selectedSkill,
  onRemoveSkill,
  drawMolecule = false,
  dictationSlot,
  modelSelectorSlot,
  hideLegacyModelButton = false,
  onCaretChange,
  pendingCaret,
  onPendingCaretApplied,
  pricingTier = null,
  swarmTask = false,
  agentSwarmEnabled = false,
  swarmEnabled,
  onSwarmChange,
  autoMode,
  onAutoModeChange,
  autoModeAvailable = true,
  onRequestUpgrade,
}: {
  value: string;
  onChange: (v: string) => void;
  onSend: (text: string) => void;
  onStop?: () => void;
  sending?: boolean;
  disabled?: boolean;
  model: string;
  onModelChange: (anchor: AnchorBox) => void;
  tip: string;
  /** 上传文件后回调（用于刷新云盘/侧栏文件列表） */
  onFilesChanged?: () => void;
  /**
   * Q1: 本轮输入框上传成功的文件（带项目文件 id）。调用方按消息携带这些 id，
   * 内核只加载用户真正附加给这条消息的文件。
   */
  onFilesUploaded?: (files: UploadedFile[]) => void;
  uploading?: boolean;
  onUploadingChange?: (pending: boolean) => void;
  onNavigate?: (href: string) => void;
  onAttachSkill?: (skill: { id: string; name: string }) => void;
  attachments?: Array<{ id?: string; name: string; previewUrl?: string }>;
  onRemoveAttachment?: (index: number) => void;
  selectedSkill?: { id: string; name: string } | null;
  onRemoveSkill?: () => void;
  /** WP7-g: 分子绘制入口（SMILES），由服务端 capabilities 传入。 */
  drawMolecule?: boolean;
  /** Mounted inside the relative composer container so DictationOverlay covers the card. */
  dictationSlot?: ReactNode;
  /** Mounted in the right toolbar when ModelSelector is enabled by feature flag. */
  modelSelectorSlot?: ReactNode;
  /** Hides legacy static model button when the flag-gated ModelSelector is active. */
  hideLegacyModelButton?: boolean;
  onCaretChange?: (caret: number) => void;
  pendingCaret?: number | null;
  onPendingCaretApplied?: () => void;
  pricingTier?: string | null;
  swarmTask?: boolean;
  agentSwarmEnabled?: boolean;
  swarmEnabled?: boolean;
  onSwarmChange?: (next: boolean) => void;
  autoMode?: boolean;
  onAutoModeChange?: (next: boolean) => void;
  autoModeAvailable?: boolean;
  onRequestUpgrade?: (entryPoint: UpgradeEntryPoint) => void;
}) {
  const projectId = useWorkbenchProjectId();
  const ref = useRef<HTMLDivElement | null>(null);
  const pasteBusy = useRef(false);
  const { t, locale } = useI18n();
  // `disabled` from TaskShell means "send is unavailable" (empty draft), not
  // "input is locked". Archive keeps contenteditable="true" on an empty composer.
  const { typeaheadProps, onTextareaKeyDown, syncCaret, focusComposerTrigger } = useComposerTypeahead({
    value,
    onChange,
    inputRef: ref,
    onAttachSkill,
    onNavigate: onNavigate ?? ((href) => window.location.assign(href)),
    disabled: sending,
    side: "up",
  });

  // Keep contenteditable text in sync when the parent rewrites `value`
  // (send clear, typeahead insert, molecule block) without fighting keystrokes.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const current = (el.innerText ?? "").replace(/\n$/, "");
    if (current !== value) {
      // Empty→value (mount / clear→restore) puts the caret at the end so
      // typeahead can see the active token; otherwise preserve the live caret.
      const fallback = current.length === 0 && value.length > 0 ? value.length : getComposerFieldCaret(el);
      const caret = typeof pendingCaret === "number" ? pendingCaret : fallback;
      el.textContent = value;
      const clamped = Math.min(Math.max(0, caret), value.length);
      setComposerFieldCaret(el, clamped);
      onCaretChange?.(clamped);
      if (typeof pendingCaret === "number") onPendingCaretApplied?.();
    } else if (typeof pendingCaret === "number") {
      const clamped = Math.min(Math.max(0, pendingCaret), value.length);
      setComposerFieldCaret(el, clamped);
      onCaretChange?.(clamped);
      onPendingCaretApplied?.();
    }
    el.style.height = "auto";
    el.style.height = `${Math.min(240, Math.max(44, el.scrollHeight))}px`;
  }, [value, pendingCaret, onCaretChange, onPendingCaretApplied]);

  const reportCaret = useCallback(() => {
    syncCaret();
    if (ref.current) onCaretChange?.(getComposerFieldCaret(ref.current));
  }, [onCaretChange, syncCaret]);

  const pasteImages = useCallback(
    async (clipboardData: DataTransfer | null) => {
      const images = extractClipboardImageFiles(clipboardData);
      if (!images.length || sending || pasteBusy.current) return false;
      pasteBusy.current = true;
      onUploadingChange?.(true);
      const toastId = toast.loading(locale === "en" ? `Uploading ${images.length} image(s)…` : `正在上传 ${images.length} 张图片…`);
      // Local thumbnails for chips while the upload finishes (Biomni shows the image).
      const previews = new Map(images.map((image) => [image.name, URL.createObjectURL(image)]));
      try {
        const result = await uploadFiles(images, { projectId });
        if (result.uploaded.length) {
          onFilesUploaded?.(
            result.uploaded.map((file) => ({
              ...file,
              previewUrl: file.previewUrl || previews.get(file.name) || previews.get(file.storedName || "") || undefined,
            })),
          );
          toast.success(
            locale === "en" ? `Uploaded ${result.uploaded.length} image(s)` : `已上传 ${result.uploaded.length} 张图片`,
            { id: toastId },
          );
          const dup = describeDuplicates(result.uploaded);
          if (dup) toast.info(dup);
          await onFilesChanged?.();
        }
        if (result.failed.length) {
          toast.error(result.failed.slice(0, 3).map((f) => f.error).join(locale === "en" ? "; " : "；"), { id: toastId });
        }
        if (!result.uploaded.length && !result.failed.length) toast.dismiss(toastId);
        // Revoke unused object URLs (kept ones stay for chip thumbnails until send).
        for (const [name, url] of previews) {
          if (!result.uploaded.some((file) => file.name === name || file.storedName === name)) {
            URL.revokeObjectURL(url);
          }
        }
      } catch (error) {
        for (const url of previews.values()) URL.revokeObjectURL(url);
        toast.error(error instanceof Error ? error.message : locale === "en" ? "Upload failed" : "上传失败", { id: toastId });
      } finally {
        pasteBusy.current = false;
        onUploadingChange?.(false);
      }
      return true;
    },
    [projectId, locale, onFilesChanged, onFilesUploaded, onUploadingChange, sending],
  );
  return (
    <div className="px-8" data-testid="composer-stack-region">
      <div
        className="flex items-start gap-2 text-[13px] text-muted-foreground pb-1.5 px-4"
        data-testid="rotating-tip"
      >
        {/* Archive tip: lucide Sparkles + inline AtSign glyph (not emoji / literal @). */}
        <Sparkles className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
        <span className="transition-opacity duration-300">
          {/Type @ in the chat/.test(tip) ? (
            <span>
              {"Type "}
              <AtSign className="inline h-3.5 w-3.5 -mt-0.5" aria-hidden="true" />
              {" in the chat to mention databases, files, tools, or skill"}
            </span>
          ) : (
            <span>{tip}</span>
          )}
        </span>
      </div>

      <div className="pb-4 space-y-2">
        <div className="relative">
          <div className="rounded-lg bg-card text-card-foreground shadow-lg border">
            <div className="p-2">
              <div className="flex flex-col gap-0">
                {(attachments.length > 0 || selectedSkill) && <div className="flex flex-wrap gap-1.5 px-4 pt-2" aria-label={locale === "en" ? "Attached to this message" : "本轮附件与技能"} data-testid="composer-attachments">
                  {attachments.map((file, index) => {
                    const isImage = isImageAttachmentName(file.name);
                    return (
                      <span
                        key={`${file.id ?? file.name}-${index}`}
                        className="inline-flex max-w-full items-center gap-1.5 rounded border border-border bg-muted px-2 py-1 text-xs"
                        data-attachment-chip={file.name}
                        data-attachment-kind={isImage ? "image" : "file"}
                      >
                        {file.previewUrl && isImage ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img src={file.previewUrl} alt="" className="h-6 w-6 shrink-0 rounded object-cover" />
                        ) : isImage ? (
                          <ImageIcon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                        ) : (
                          <FileText className="h-3 w-3 shrink-0" aria-hidden="true" />
                        )}
                        <span className="truncate">{file.name}</span>
                        <button type="button" disabled={sending} aria-label={locale === "en" ? `Remove ${file.name}` : `移除 ${file.name}`} onClick={() => onRemoveAttachment?.(index)}><X className="h-3 w-3" /></button>
                      </span>
                    );
                  })}
                  {selectedSkill && <span className="inline-flex max-w-full items-center gap-1 rounded border border-border bg-muted px-2 py-1 text-xs">
                    <Sparkles className="h-3 w-3 shrink-0" /><span className="truncate">{selectedSkill.name}</span>
                    <button type="button" disabled={sending} aria-label={locale === "en" ? "Remove skill" : "移除技能"} onClick={onRemoveSkill}><X className="h-3 w-3" /></button>
                  </span>}
                </div>}
                <div className="relative w-full">
                  <ComposerTypeahead {...typeaheadProps} />
                  {!value && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute left-4 top-2 text-base text-muted-foreground"
                    >
                      {t("composer.placeholder")}
                    </div>
                  )}
                  {/* Biomni archive composer: contenteditable textbox (not <textarea>). */}
                  <div
                    ref={ref}
                    contentEditable={!sending}
                    suppressContentEditableWarning
                    role="textbox"
                    aria-multiline="true"
                    aria-placeholder={t("composer.placeholder")}
                    aria-disabled={sending || undefined}
                    data-empty={value ? "false" : "true"}
                    data-testid="task-composer-input"
                    tabIndex={0}
                    onInput={(e) => {
                      const text = (e.currentTarget.innerText ?? "").replace(/\n$/, "");
                      onChange(text);
                      reportCaret();
                    }}
                    onPaste={(e) => {
                      const images = extractClipboardImageFiles(e.clipboardData);
                      if (images.length) {
                        e.preventDefault();
                        void pasteImages(e.clipboardData);
                        return;
                      }
                      // Plain text only — match archive (no rich HTML into the prompt).
                      e.preventDefault();
                      const plain = e.clipboardData?.getData("text/plain") ?? "";
                      if (!plain) return;
                      document.execCommand("insertText", false, plain);
                    }}
                    onClick={() => reportCaret()}
                    onKeyUp={() => reportCaret()}
                    onKeyDown={(e) => {
                      if (onTextareaKeyDown(e)) return;
                      if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229) {
                        e.preventDefault();
                        if (!uploading) {
                          const text = (e.currentTarget.innerText ?? "").replace(/\n$/, "");
                          onSend(text || value);
                        }
                      }
                    }}
                    className="w-full !pb-0 !pt-2 overflow-y-auto break-words whitespace-pre-wrap px-4 pb-2 pt-4 text-base leading-normal outline-none"
                    style={{ minHeight: 44, maxHeight: 240 }}
                  />
                </div>

                {/* 单行工具栏：左「+ / 🎚️ 运行选项」，右「模型 / 🎤 / 发送」 */}
                <div className="flex items-center justify-between gap-2 px-1 pt-1">
                  <div className="flex min-w-0 items-center gap-1.5" data-testid="composer-left-cluster">
                    <ComposerAddMenu
                      side="up"
                      size="sm"
                      disabled={sending}
                      onAttachFileRecords={onFilesUploaded}
                      onFilesChanged={onFilesChanged}
                      onUploadingChange={onUploadingChange}
                      onAttachSkill={onAttachSkill}
                      onComposerTrigger={focusComposerTrigger}
                      onNavigate={onNavigate ?? ((href) => window.location.assign(href))}
                    />
                    <ComposerRunOptionsMenu
                      side="up"
                      enableAutoMode={autoModeAvailable}
                      autoMode={autoMode}
                      onAutoModeChange={onAutoModeChange}
                      agentSwarmEnabled={agentSwarmEnabled}
                      swarmEnabled={swarmEnabled}
                      onSwarmChange={onSwarmChange}
                      swarmTask={swarmTask}
                      pricingTier={pricingTier}
                      disabled={sending}
                      onNavigate={onNavigate ?? ((href) => window.location.assign(href))}
                      onRequestUpgrade={(entryPoint) => {
                        const plan: "free" | "pro" | "team" =
                          pricingTier === "pro" || pricingTier === "team" ? pricingTier : "free";
                        const intent = upgradeIntent(entryPoint);
                        if (shouldPromptSwarmUpgrade({ plan, enterpriseDeployment: false, swarmTask }) || !agentSwarmEnabled) {
                          if (onRequestUpgrade) {
                            onRequestUpgrade(intent.entryPoint);
                          } else if (onNavigate) {
                            onNavigate("/pricing");
                          } else if (typeof window !== "undefined") {
                            window.dispatchEvent(
                              new CustomEvent("bioagent:open-upgrade", {
                                detail: { entryPoint: intent.entryPoint },
                              }),
                            );
                          }
                        }
                      }}
                    />
                    {uploading && <span role="status" className="text-xs text-muted-foreground">{locale === "en" ? "Uploading…" : "上传中…"}</span>}
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5 sm:gap-2" data-testid="composer-right-cluster">
                    {modelSelectorSlot}
                    {!hideLegacyModelButton && (
                      <button
                        type="button"
                        data-testid="model-profile-selector"
                        onClick={(e) => {
                          const r = e.currentTarget.getBoundingClientRect();
                          onModelChange({ top: r.top, left: r.left, width: r.width, height: r.height });
                        }}
                        className="flex h-8 min-w-0 items-center gap-1 rounded-lg px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                      >
                        <span className="truncate whitespace-nowrap">{model}</span>
                        <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                      </button>
                    )}
                    {dictationSlot}
                    <button
                      type="button"
                      aria-label={sending ? "Stop" : t("composer.send")}
                      data-testid="task-composer-send"
                      disabled={sending ? false : disabled || uploading}
                      onClick={
                        sending
                          ? onStop
                          : () => {
                              const text = (ref.current?.innerText ?? "").replace(/\n$/, "");
                              onSend(text || value);
                            }
                      }
                      className={cn(
                        "inline-flex h-9 w-9 items-center justify-center rounded-full p-0 shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40",
                        sending ? "bg-muted text-foreground hover:bg-muted/80" : "bg-primary text-primary-foreground hover:bg-primary/90",
                      )}
                    >
                      {sending ? <Pause className="h-4 w-4 fill-current" /> : <Send className="h-4 w-4 stroke-[2]" />}
                    </button>
                  </div>
                </div>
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
