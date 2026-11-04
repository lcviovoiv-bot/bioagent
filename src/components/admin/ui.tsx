import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * 后台共用视觉原语。原来 /admin 与 /ops 各写一套表格、按钮和标题，同一动作
 * 在两边的圆角、字号、状态色都不同；统一到这里，页面只组合结构。
 */

export const INPUT =
  "h-9 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/30";

export const SELECT =
  "h-9 rounded-lg border border-input bg-background px-2.5 text-sm outline-none focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/30";

export const BTN_PRIMARY =
  "inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:pointer-events-none disabled:opacity-50";

export const BTN_SECONDARY =
  "inline-flex h-9 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg border border-border bg-card px-3.5 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:pointer-events-none disabled:opacity-50";

export const BTN_GHOST =
  "inline-flex h-8 items-center justify-center gap-1.5 whitespace-nowrap rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:pointer-events-none disabled:opacity-50";

export const TABLE_WRAP = "overflow-x-auto rounded-xl border border-border bg-card";

export const TABLE = "w-full min-w-[640px] border-collapse text-left text-sm";

export const THEAD = "border-b border-border bg-muted/40 text-[10px] font-medium uppercase tracking-wide text-muted-foreground";

export const TH = "whitespace-nowrap px-4 py-2.5 font-medium";

export const TD = "border-b border-border/60 px-4 py-3 align-top last:border-0";

export const CARD = "rounded-xl border border-border bg-card";

export function AdminPageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-border pb-5">
      <div className="min-w-0">
        {eyebrow ? (
          <p className="text-[10px] font-medium uppercase tracking-[0.15em] text-muted-foreground">
            {eyebrow}
          </p>
        ) : null}
        <h1 className="mt-1 text-[22px] font-semibold tracking-tight">{title}</h1>
        {description ? (
          <p className="mt-1.5 max-w-3xl text-xs leading-6 text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </div>
  );
}

export function AdminCard({
  title,
  description,
  actions,
  children,
  className,
}: {
  title?: string;
  description?: string;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn(CARD, "overflow-hidden", className)}>
      {title ? (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold">{title}</h2>
            {description ? (
              <p className="mt-0.5 text-[11px] text-muted-foreground">{description}</p>
            ) : null}
          </div>
          {actions ? <div className="flex shrink-0 items-center gap-2">{actions}</div> : null}
        </div>
      ) : null}
      {children}
    </section>
  );
}

const TONES: Record<string, string> = {
  success: "bg-primary/10 text-primary",
  warning: "bg-amber-500/10 text-amber-700 dark:text-amber-300",
  danger: "bg-destructive/10 text-destructive",
  info: "bg-sky-500/10 text-sky-700 dark:text-sky-300",
  neutral: "bg-muted text-muted-foreground",
};

export function Pill({
  children,
  tone = "neutral",
  className,
}: {
  children: ReactNode;
  tone?: keyof typeof TONES;
  className?: string;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[10px] font-medium",
        TONES[tone] ?? TONES.neutral,
        className,
      )}
    >
      {children}
    </span>
  );
}

const STATUS_TONE: Record<string, keyof typeof TONES> = {
  completed: "success",
  success: "success",
  succeeded: "success",
  active: "success",
  settled: "success",
  available: "success",
  enabled: "success",
  issued: "success",
  resolved: "success",
  approved: "success",
  paid: "success",
  running: "info",
  processing: "info",
  planning: "info",
  queued: "warning",
  waiting_for_approval: "warning",
  pending: "warning",
  reviewing: "warning",
  cancelling: "warning",
  failed: "danger",
  blocked: "danger",
  rejected: "danger",
  outcome_unknown: "danger",
  funding_unknown: "danger",
  refunded: "neutral",
  cancelled: "neutral",
  closed: "neutral",
  disabled: "neutral",
  pending_payment: "warning",
};

export function StatusPill({ status, label }: { status: string; label?: string }) {
  return <Pill tone={STATUS_TONE[status] ?? "neutral"}>{label ?? status ?? "—"}</Pill>;
}

export function Notice({
  kind = "info",
  children,
  className,
}: {
  kind?: "error" | "success" | "info";
  children: ReactNode;
  className?: string;
}) {
  const tone =
    kind === "error"
      ? "border-destructive/20 bg-destructive/5 text-destructive"
      : kind === "success"
        ? "border-primary/20 bg-primary/5 text-foreground"
        : "border-border bg-muted/40 text-muted-foreground";
  return (
    <div role={kind === "error" ? "alert" : "status"} className={cn("rounded-lg border px-3.5 py-2.5 text-xs leading-5", tone, className)}>
      {children}
    </div>
  );
}

export function EmptyRow({ colSpan, children }: { colSpan: number; children: ReactNode }) {
  return (
    <tr>
      <td colSpan={colSpan} className="px-4 py-12 text-center text-xs text-muted-foreground">
        {children}
      </td>
    </tr>
  );
}

export function KvGrid({ children }: { children: ReactNode }) {
  return <dl className="grid gap-x-8 gap-y-4 sm:grid-cols-2 xl:grid-cols-4">{children}</dl>;
}

export function Kv({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-[10px] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="mt-1 break-all text-xs leading-5">{children}</dd>
    </div>
  );
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleString("zh-CN", { hour12: false });
}

export function formatDay(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? "—" : date.toLocaleDateString("zh-CN");
}
