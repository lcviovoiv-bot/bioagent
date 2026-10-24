/**
 * WB2B native stand-ins for the seven HeroUI surface primitives the workbench
 * still renders. Same prop names the components already pass (type/color/
 * weight/size/variant), plain DOM output — zero component-library runtime.
 * This is NOT a second old-look system: every class maps to the existing
 * workbench token classes; JSX keeps its structure (no mechanical rewrite).
 */
import type { CSSProperties, ElementType, ReactNode } from "react";

const TYPE_CLASS: Record<string, string> = {
  "display-xs": "text-2xl font-bold",
  "display-sm": "text-3xl font-bold",
  "title-sm": "text-base font-semibold",
  "title-xs": "text-sm font-semibold",
  "body-sm": "text-sm",
  "body-xs": "text-xs",
  "body-lg": "text-base",
  caption: "text-xs text-muted-foreground",
};
const COLOR_CLASS: Record<string, string> = {
  muted: "text-muted-foreground",
  default: "text-foreground",
};
const WEIGHT_CLASS: Record<string, string> = {
  medium: "font-medium",
  semibold: "font-semibold",
  bold: "font-bold",
  normal: "font-normal",
};

type TypoProps = {
  type?: string;
  color?: string;
  weight?: string;
  className?: string;
  as?: ElementType;
  children?: ReactNode;
};

function TypographyBase({ type, color, weight, className, as, children }: TypoProps) {
  const Tag = (as ?? "p") as ElementType;
  const cls = [type ? TYPE_CLASS[type] ?? "" : "", color ? COLOR_CLASS[color] ?? "" : "", weight ? WEIGHT_CLASS[weight] ?? "" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return <Tag className={cls || undefined}>{children}</Tag>;
}

/** HeroUI Typography.Heading → real heading with mapped, level-appropriate sizes. */
export function TypographyHeading({
  level = 4,
  weight,
  className,
  children,
}: {
  level?: number;
  weight?: string;
  className?: string;
  children?: ReactNode;
}) {
  // WB2R: heading levels carry their own size scale — a level never renders
  // with the browser default just because the mapping table missed it.
  const HEADING_SIZE: Record<number, string> = {
    1: "text-3xl",
    2: "text-2xl",
    3: "text-xl",
    4: "text-lg",
    5: "text-base",
    6: "text-sm",
  };
  const Tag = (`h${Math.min(6, Math.max(1, level))}`) as ElementType;
  const cls = [HEADING_SIZE[Math.min(6, Math.max(1, level))], WEIGHT_CLASS[weight ?? "semibold"] ?? "font-semibold", className ?? ""].filter(Boolean).join(" ");
  return <Tag className={cls}>{children}</Tag>;
}

export function TypographyParagraph({
  size,
  color,
  weight,
  className,
  children,
}: {
  size?: string;
  color?: string;
  weight?: string;
  className?: string;
  children?: ReactNode;
}) {
  return <Typography type={size} color={color} weight={weight} className={className}>{children}</Typography>;
}

// Attach the sub-components so `<Typography.Heading>` JSX keeps compiling, and
// export the composite as the named `Typography` the workbench imports.
type TypographyComponent = typeof TypographyBase & {
  Heading: typeof TypographyHeading;
  Paragraph: typeof TypographyParagraph;
};
const TypographyComposite = TypographyBase as TypographyComponent;
TypographyComposite.Heading = TypographyHeading;
TypographyComposite.Paragraph = TypographyParagraph;
export const Typography = TypographyComposite;

const CHIP_TONE: Record<string, string> = {
  default: "bg-muted text-muted-foreground",
  soft: "bg-muted text-muted-foreground",
  secondary: "bg-muted text-muted-foreground",
  success: "bg-emerald-50 text-emerald-700",
  warning: "bg-amber-50 text-amber-700",
  danger: "bg-rose-50 text-rose-700",
  accent: "bg-sky-50 text-sky-700",
};

export function Chip({
  size,
  variant,
  color,
  className,
  title,
  children,
}: {
  size?: string;
  variant?: string;
  color?: string;
  className?: string;
  title?: string;
  children?: ReactNode;
}) {
  // WB2R: the structural variant (soft/secondary) is only the FALLBACK tone —
  // a status color (success/warning/danger/accent) always wins so job-state
  // semantics survive; every tone keeps the pill shape.
  const tone = CHIP_TONE[color ?? ""] ?? CHIP_TONE[variant ?? ""] ?? CHIP_TONE.default;
  const cls = ["inline-flex items-center gap-1 whitespace-nowrap rounded-full", size === "sm" ? "px-2 py-0.5 text-xs" : "px-2.5 py-1 text-xs", tone, className ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <span className={cls} title={title}>
      {children}
    </span>
  );
}

export function ScrollShadow({
  className,
  hideScrollBar,
  children,
  ...rest
}: {
  className?: string;
  hideScrollBar?: boolean;
  children?: ReactNode;
  ref?: React.Ref<HTMLDivElement>;
} & Record<string, unknown>) {
  return (
    <div
      className={[className ?? "", hideScrollBar ? "no-scrollbar" : "overflow-y-auto"].filter(Boolean).join(" ")}
      {...rest}
    >
      {children}
    </div>
  );
}

export function Card({ className, children, ...rest }: { className?: string; children?: ReactNode } & Record<string, unknown>) {
  return (
    <section
      className={["rounded-xl border border-border bg-card", className ?? ""].filter(Boolean).join(" ")}
      {...rest}
    >
      {children}
    </section>
  );
}

export function EmptyState({ className, children }: { className?: string; children?: ReactNode }) {
  return <div className={className}>{children}</div>;
}

const BUTTON_VARIANT: Record<string, string> = {
  primary: "bg-primary text-primary-foreground hover:opacity-90",
  secondary: "border border-input bg-background hover:bg-muted/60",
  outline: "border border-input bg-background hover:bg-muted/60",
  destructive: "bg-destructive text-destructive-foreground hover:opacity-90",
  ghost: "hover:bg-muted/60",
};

export function Button({
  variant,
  size,
  className,
  isDisabled,
  onPress,
  type,
  children,
  ...rest
}: {
  variant?: string;
  size?: string;
  className?: string;
  isDisabled?: boolean;
  onPress?: () => void;
  type?: "button" | "submit";
  children?: ReactNode;
} & Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "onPress">) {
  const cls = [
    "inline-flex items-center justify-center gap-1.5 rounded-lg text-sm font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-60",
    size === "sm" ? "px-2.5 py-1.5" : "px-3 py-2",
    BUTTON_VARIANT[variant ?? "secondary"],
    className ?? "",
  ]
    .filter(Boolean)
    .join(" ");
  return (
    <button
      type={type ?? "button"}
      className={cls}
      disabled={isDisabled}
      onClick={onPress}
      {...rest}
    >
      {children}
    </button>
  );
}

const INPUT_BASE =
  "w-full rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground outline-none transition-colors focus-visible:ring-2 focus-visible:ring-sky-500 dark:bg-card";

export function Input({
  className,
  fullWidth,
  variant,
  ...rest
}: { className?: string; fullWidth?: boolean; variant?: string } & Omit<React.InputHTMLAttributes<HTMLInputElement>, "size">) {
  return <input className={[INPUT_BASE, className ?? ""].filter(Boolean).join(" ")} {...rest} />;
}
