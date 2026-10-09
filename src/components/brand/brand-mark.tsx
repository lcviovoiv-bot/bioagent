import { PRODUCT_NAME_EN } from "@/lib/brand";

const WORDMARK =
  "font-heading leading-none font-semibold tracking-tight text-[#059669] dark:text-[#34D399]";

/**
 * Living-eye cell mark shared by public pages and the app shell.
 * Gaze and blink live in globals.css (`.brand-eye`, `.brand-eye-lid`)
 * and stop when the visitor prefers reduced motion.
 */
export function BrandMark({
  size = 32,
  className,
  title,
}: {
  size?: number;
  className?: string;
  /** When set, the mark is announced. Otherwise it is decorative. */
  title?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      fill="none"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      aria-label={title}
      className={className}
    >
      <circle cx="50" cy="50" r="44" className="fill-[#059669] dark:fill-[#34D399]" />
      <g className="brand-eye">
        <rect
          className="brand-eye-lid fill-[#FFFFFF] dark:fill-[#020617]"
          x="53"
          y="28"
          width="14"
          height="44"
          rx="7"
        />
      </g>
    </svg>
  );
}

/** Eye mark plus the BioGenius wordmark. Pass `wordmark={null}` for the mark alone. */
export function BrandLogo({
  size = 32,
  wordmark = PRODUCT_NAME_EN,
  className,
  wordmarkClassName,
}: {
  size?: number;
  wordmark?: string | null;
  className?: string;
  wordmarkClassName?: string;
}) {
  return (
    <span className={["inline-flex items-center gap-2", className].filter(Boolean).join(" ")}>
      <BrandMark size={size} />
      {wordmark ? (
        <span className={[WORDMARK, wordmarkClassName ?? "text-[22px]"].join(" ")}>{wordmark}</span>
      ) : null}
    </span>
  );
}
