"use client";

import { useSyncExternalStore } from "react";
import { T } from "@/lib/i18n";
import { useTheme } from "next-themes";
import { Moon, Sun } from "lucide-react";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

const subscribe = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

const APPEARANCE_OPTIONS = [
  {
    value: "light" as const,
    title: "浅色",
    hint: "白色界面",
    icon: Sun,
  },
  {
    value: "dark" as const,
    title: "深色",
    hint: "黑色界面",
    icon: Moon,
  },
];

function AppearancePicker() {
  const { theme, setTheme } = useTheme();
  const mounted = useSyncExternalStore(subscribe, getClientSnapshot, getServerSnapshot);
  const current = mounted && theme === "dark" ? "dark" : "light";

  return (
    <div className="space-y-3">
      <div>
        <Label className="text-sm">外观</Label>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          选择浅色（白）或深色（黑）。偏好保存在本机，刷新后仍然有效。
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {APPEARANCE_OPTIONS.map((option) => {
          const selected = current === option.value;
          const Icon = option.icon;
          return (
            <button
              key={option.value}
              type="button"
              aria-pressed={selected}
              onClick={() => setTheme(option.value)}
              className={cn(
                "flex flex-col items-start gap-2 rounded-xl border px-3 py-3 text-left transition-colors",
                selected
                  ? "border-sky-500 bg-sky-50 ring-2 ring-sky-500/30 dark:border-sky-400 dark:bg-sky-500/10 dark:ring-sky-400/30"
                  : "border-border bg-card hover:bg-muted/70",
              )}
            >
              <Icon className="size-4 text-sky-700 dark:text-sky-300" aria-hidden />
              <span className="text-sm font-medium text-foreground">{option.title}</span>
              <span className="text-xs text-muted-foreground">{option.hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SettingsButton({
  className,
  open,
  onOpenChange,
  hideTrigger,
}: {
  className?: string;
  /** Controlled open state. Omit for the default self-managed trigger behaviour. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** Render without the inline "设置" trigger (when opened from elsewhere). */
  hideTrigger?: boolean;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {hideTrigger ? null : (
        <SheetTrigger
          className={cn(
            "cursor-pointer hover:text-sky-700 dark:hover:text-sky-300",
            className,
          )}
        >
          <T>{"设置"}</T>
        </SheetTrigger>
      )}
      <SheetContent side="right" className="w-full sm:max-w-sm">
        <SheetHeader>
          <SheetTitle><T>{"设置"}</T></SheetTitle>
          <SheetDescription><T>{"本机界面偏好，不影响登录、积分或任务。"}</T></SheetDescription>
        </SheetHeader>
        <div className="px-4 pb-4">
          <Separator className="mb-4" />
          <AppearancePicker />
        </div>
      </SheetContent>
    </Sheet>
  );
}
