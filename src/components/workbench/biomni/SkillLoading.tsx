import { Loader2 } from "lucide-react";

/**
 * Loading-state UI shown while a skill page is being loaded.
 *
 * Biomni / BioMaster render the pending skill tool as `Loading skill...`.
 * This is the Next.js App Router loading hook for `/skills/[id]`, and is
 * also reused when a forked copy is being read from client storage.
 * Keep BioAgent's existing panel background (`bg-background`).
 */
export function SkillLoading() {
  return (
    <main
      aria-busy="true"
      data-testid="skill-loading"
      className="flex h-full min-h-0 items-center justify-center bg-background text-foreground"
    >
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        Loading skill...
      </p>
    </main>
  );
}
