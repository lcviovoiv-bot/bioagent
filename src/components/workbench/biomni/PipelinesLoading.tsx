import { Loader2 } from "lucide-react";
import { T } from "@/lib/i18n";

/**
 * First-screen loading state for `/pipelines` (B1-3).
 *
 * The captured reference keeps the page chrome and shows `加载中…` while the
 * pipeline grid loads; the old spinner replaced the whole page. This component
 * is rendered from the route `loading.tsx` inside the workbench shell, so the
 * frame stays put and only the content area is a skeleton.
 */
export function PipelinesLoading() {
  return (
    <main aria-busy="true" data-testid="pipelines-loading" className="h-full min-h-0 overflow-y-auto bg-background text-foreground">
      <div className="mx-auto w-full max-w-7xl px-4 py-7 sm:px-8 lg:pt-[60px] lg:pb-10">
        <header className="mb-10">
          <p className="text-xs font-medium tracking-widest text-muted-foreground">
            <T>{"流水线中心"}</T>
          </p>
          <h1 className="mt-1 font-serif text-4xl font-normal tracking-tight">
            <T>{"流水线"}</T>
          </h1>
        </header>

        <div aria-hidden="true" className="mb-12 flex w-fit gap-1 rounded-lg bg-muted p-1">
          <span className="h-9 w-20 rounded-md bg-background shadow-sm" />
          <span className="h-9 w-20 rounded-md" />
        </div>

        <p role="status" className="mb-6 flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          <T>{"加载中…"}</T>
        </p>

        <div aria-hidden="true" className="mb-6 rounded-2xl border border-dashed border-border bg-background p-7">
          <div className="h-4 w-32 animate-pulse rounded bg-muted" />
          <div className="mt-3 h-3 w-72 max-w-full animate-pulse rounded bg-muted" />
        </div>

        <div aria-hidden="true" className="grid gap-5 lg:grid-cols-[380px_minmax(0,1fr)]">
          <div className="grid grid-cols-2 gap-1 sm:grid-cols-3 lg:grid-cols-1">
            {Array.from({ length: 6 }, (_, index) => (
              <div key={index} className="h-14 animate-pulse rounded-xl border border-border bg-card" />
            ))}
          </div>
          <div className="min-h-[320px] animate-pulse rounded-2xl border border-border bg-card" />
        </div>
      </div>
    </main>
  );
}
