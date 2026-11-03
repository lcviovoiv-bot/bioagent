/**
 * Minimal UI stand-ins for the reverse-engineered components.
 *
 * The real bundle imports these from the app's own design system (status badge,
 * todo list, dialog primitives, icon set, toast). Those modules are out of scope
 * for this capture, so they are reproduced here at the smallest fidelity that
 * keeps the graph rendering correct and self-contained.
 *
 * Replace with your own design system when porting; the call signatures match
 * the call sites found in the bundle.
 */
import type { ReactNode } from "react";

type IconProps = { className?: string; "aria-hidden"?: "true" | boolean };

function svg(path: ReactNode, viewBox = "0 0 24 24") {
  return function Icon({ className, ...rest }: IconProps) {
    return (
      <svg
        viewBox={viewBox}
        fill="none"
        stroke="currentColor"
        strokeWidth={2}
        strokeLinecap="round"
        strokeLinejoin="round"
        className={className}
        aria-hidden={rest["aria-hidden"] === "true" || rest["aria-hidden"] === true}
      >
        {path}
      </svg>
    );
  };
}

export const ChevronDownIcon = svg(<path d="M6 9l6 6 6-6" />);
export const ChevronUpIcon = svg(<path d="M18 15l-6-6-6 6" />);
export const ChevronRightIcon = svg(<path d="M9 18l6-6-6-6" />);
export const CloseIcon = svg(
  <>
    <path d="M18 6L6 18" />
    <path d="M6 6l12 12" />
  </>,
);
export const ArrowIcon = svg(
  <>
    <path d="M5 12h14" />
    <path d="M12 5l7 7-7 7" />
  </>,
);
export const SearchIcon = svg(
  <>
    <circle cx="11" cy="11" r="7" />
    <path d="M20 20l-3.5-3.5" />
  </>,
);
export const DownloadIcon = svg(
  <>
    <path d="M12 3v12" />
    <path d="M7 11l5 5 5-5" />
    <path d="M4 21h16" />
  </>,
);
export const ExpandIcon = svg(
  <>
    <path d="M15 3h6v6" />
    <path d="M9 21H3v-6" />
    <path d="M21 3l-7 7" />
    <path d="M3 21l7-7" />
  </>,
);
export const LayoutLRIcon = svg(
  <>
    <rect x="3" y="4" width="6" height="6" rx="1" />
    <rect x="15" y="14" width="6" height="6" rx="1" />
    <path d="M9 7h6v10" />
  </>,
);
export const LayoutTBIcon = svg(
  <>
    <rect x="9" y="3" width="6" height="6" rx="1" />
    <rect x="9" y="15" width="6" height="6" rx="1" />
    <path d="M12 9v6" />
  </>,
);
export const StepIcon = svg(<rect x="4" y="4" width="16" height="16" rx="8" />);
export const DecisionIcon = svg(<path d="M12 3l9 9-9 9-9-9 9-9z" />);

const STATUS_TONE: Record<string, string> = {
  running: "bg-blue-500",
  pending: "bg-muted-foreground",
  queued: "bg-muted-foreground",
  pausing: "bg-amber-500",
  completed: "bg-emerald-500",
  error: "bg-red-500",
};

/** Small coloured dot used in node headers and the detail aside. */
export function StatusBadge({
  status,
  tracksReadState: _tracksReadState,
}: {
  status: string;
  tracksReadState?: boolean;
}) {
  return (
    <span
      className={`inline-block h-2 w-2 shrink-0 rounded-full ${STATUS_TONE[status] ?? "bg-muted-foreground"}`}
      title={status}
      data-status={status}
    />
  );
}

/** Todo checklist rendered inside a node (singleLine) or the detail aside. */
export function TodoList({
  todos,
  singleLine = false,
  className = "",
}: {
  todos: unknown[];
  singleLine?: boolean;
  className?: string;
}) {
  return (
    <ul className={`flex flex-col gap-1 text-[11px] ${className}`}>
      {todos.map((todo, index) => {
        const item = todo as { text?: string; done?: boolean };
        return (
          <li
            key={index}
            className={`flex items-start gap-1.5 ${singleLine ? "truncate" : ""} ${
              item.done ? "text-muted-foreground line-through" : ""
            }`}
          >
            <span className="mt-0.5 inline-block h-2.5 w-2.5 shrink-0 rounded-sm border border-border" />
            <span className="truncate">{item.text ?? String(todo)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** Headless-ish dialog stand-in (no focus trap — demo only). */
export function Dialog({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (value: boolean) => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-6"
      onClick={() => onOpenChange(false)}
    >
      <div
        className="flex max-h-full w-full items-center justify-center"
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  );
}

export function DialogContent({
  className = "",
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={`w-full rounded-lg border border-border bg-background p-4 shadow-lg ${className}`}
    >
      {children}
    </div>
  );
}

export function DialogTitle({ children }: { children: ReactNode }) {
  return <h3 className="text-sm font-medium">{children}</h3>;
}

/** Toast stand-in — surfaces the export failure the bundle reports. */
export const toast = {
  error(message: string) {
    const el = document.createElement("div");
    el.textContent = message;
    el.style.cssText =
      "position:fixed;left:50%;bottom:32px;transform:translateX(-50%);background:#dc2626;color:#fff;padding:8px 14px;border-radius:6px;font-size:13px;z-index:9999";
    document.body.appendChild(el);
    setTimeout(() => el.remove(), 3200);
  },
};
