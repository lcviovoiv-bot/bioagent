import { cn } from "@/lib/utils";

export function SettingsGroup({
  title,
  children,
  className,
}: {
  title?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("space-y-2", className)}>
      {title ? (
        <h3 className="px-1 text-[13px] font-medium text-neutral-500">{title}</h3>
      ) : null}
      <div className="overflow-hidden rounded-[8px] bg-[#f5f5f5]">{children}</div>
    </div>
  );
}

export function SettingsRow({
  title,
  description,
  control,
  children,
  className,
  onClick,
}: {
  title: string;
  description?: string;
  control?: React.ReactNode;
  children?: React.ReactNode;
  className?: string;
  onClick?: () => void;
}) {
  const interactive = Boolean(onClick);
  return (
    <div className={cn("border-b border-black/[0.06] last:border-b-0", className)}>
      <div
        className={cn(
          "flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between sm:gap-6",
          interactive &&
            "cursor-pointer transition-colors hover:bg-black/[0.03] focus-visible:bg-black/[0.03] focus-visible:outline-none",
        )}
        role={interactive ? "button" : undefined}
        tabIndex={interactive ? 0 : undefined}
        onClick={onClick}
        onKeyDown={
          interactive
            ? (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onClick?.();
                }
              }
            : undefined
        }
      >
        <div className="min-w-0 flex-1">
          <p className="text-[14px] font-medium leading-snug text-[#1c1c1e]">{title}</p>
          {description ? (
            <p className="mt-0.5 text-[13px] leading-snug text-neutral-500">{description}</p>
          ) : null}
        </div>
        {control ? (
          <div
            className="shrink-0 sm:self-center"
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
          >
            {control}
          </div>
        ) : null}
      </div>
      {children ? <div className="border-t border-black/[0.06] px-4 py-3">{children}</div> : null}
    </div>
  );
}

export function SectionHeader({
  title,
  description,
}: {
  title: string;
  description?: string;
}) {
  return (
    <div className="mb-6">
      <h1 className="text-[28px] font-bold tracking-[-0.03em] text-[#1c1c1e]">{title}</h1>
      {description ? <p className="mt-1.5 max-w-2xl text-[14px] text-neutral-500">{description}</p> : null}
    </div>
  );
}
