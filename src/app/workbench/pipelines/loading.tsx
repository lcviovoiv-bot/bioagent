import { Loader2 } from "lucide-react";
import { T } from "@/lib/i18n";

export default function PipelinesLoading() {
  return (
    <div className="flex h-full min-h-[60vh] items-center justify-center gap-2 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" />
      <T>{"加载中…"}</T></div>
  );
}
