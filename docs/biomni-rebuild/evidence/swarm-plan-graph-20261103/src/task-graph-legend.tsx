/**
 * Graph legend — reconstructed from Biomni chunk 7676 (module 19625, export `g`).
 *
 * Rendered as a child of the canvas (bottom-left, `pointer-events-none`).
 * Items are conditional: the legend only explains what is actually on screen,
 * so a plain task graph shows nothing at all.
 */
import { useTranslations } from "next-intl";

import { DecisionIcon, StepIcon } from "./ui-kit";
import type { TaskGraph } from "./task-graph-types";

export function TaskGraphLegend({ graph }: { graph: TaskGraph }) {
  const t = useTranslations("taskView");
  const nodes = graph.nodes;
  const kinds = new Set(graph.edges.map((e) => String((e.data as { kind?: string })?.kind)));

  const items = [
    kinds.has("uses") && (
      <span key="uses" className="flex items-center gap-1.5">
        <span className="inline-block w-5 border-t-[1.5px] border-dashed border-foreground/70" />
        {t("swarmLegendUses")}
      </span>
    ),
    kinds.has("branch") && (
      <span key="branch" className="flex items-center gap-1.5">
        <span className="inline-block w-5 border-t-2 border-amber-600" />
        {t("swarmLegendBranch")}
      </span>
    ),
    nodes.some((n) => (n.data as { kind?: string }).kind === "step") && (
      <span key="step" className="flex items-center gap-1.5">
        <StepIcon className="h-3 w-3" />
        {t("swarmKind_step")}
      </span>
    ),
    nodes.some((n) => (n.data as { kind?: string }).kind === "decision") && (
      <span key="decision" className="flex items-center gap-1.5">
        <DecisionIcon className="h-3 w-3" />
        {t("swarmKind_decision")}
      </span>
    ),
    nodes.some((n) => Boolean((n.data as { planned?: boolean }).planned)) && (
      <span key="planned" className="flex items-center gap-1.5">
        <span className="inline-block h-3 w-5 rounded-sm border border-dashed border-muted-foreground/60" />
        {t("taskGraphPlanned")}
      </span>
    ),
  ].filter(Boolean);

  if (items.length === 0) return null;

  return (
    <div
      className="pointer-events-none absolute bottom-3 left-14 flex flex-wrap gap-3 rounded-md border border-border bg-background px-2 py-1 text-[11px] text-muted-foreground shadow-sm"
      data-testid="swarm-flow-legend"
    >
      {items}
    </div>
  );
}
