"use client";

import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { SettingsSwitch } from "./SettingsLayout";

export const inputCls =
  "flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none ring-offset-background placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";
export const labelCls = "text-sm font-medium leading-none";
export const labelSmCls = "text-sm font-medium";
export const primaryBtnCls =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]";
export const outlineBtnCls =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-input bg-background px-3 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground";
export const iconBtnCls =
  "inline-flex items-center justify-center rounded-md border border-input bg-background p-2 text-muted-foreground transition-colors hover:bg-accent";

export function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor?: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <label className={labelCls} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
    </div>
  );
}

export function SwitchRow({
  title,
  desc,
  checked,
  onChange,
  badge,
  bordered = true,
}: {
  title: string;
  desc: string;
  checked: boolean;
  onChange: (v: boolean) => void;
  badge?: string;
  bordered?: boolean;
}) {
  return (
    <div
      className={cn(
        "flex items-center justify-between space-x-4",
        bordered && "border-t border-border/30 pt-2",
      )}
    >
      <div className="space-y-0.5">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-sm font-medium">{title}</p>
          {badge && (
            <div className="inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold text-muted-foreground">
              {badge}
            </div>
          )}
        </div>
        <p className="text-sm text-muted-foreground">{desc}</p>
      </div>
      <SettingsSwitch checked={checked} onChange={onChange} label={title} />
    </div>
  );
}
