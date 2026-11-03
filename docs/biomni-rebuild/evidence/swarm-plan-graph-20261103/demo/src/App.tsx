import { useMemo, useState } from "react";

import { SwarmPlanGraph } from "../../src/swarm-plan-graph";
import {
  buildSwarmEdges,
  countPlanTasks,
  effectiveCounts,
  parseSwarmPlan,
} from "../../src/swarm-plan-model";
import { SAMPLE_PLAN } from "./sample-plan";

export default function App() {
  const [source, setSource] = useState(() => JSON.stringify(SAMPLE_PLAN, null, 2));
  const [committed, setCommitted] = useState(source);

  const stats = useMemo(() => {
    const plan = parseSwarmPlan(committed);
    if (!plan) return { ok: false as const };
    const edges = buildSwarmEdges(plan);
    const counts = effectiveCounts(plan);
    return {
      ok: true as const,
      tasks: plan.tasks.length,
      effectiveTasks: countPlanTasks(plan),
      edges: edges.length,
      byKind: edges.reduce<Record<string, number>>((acc, edge) => {
        acc[edge.kind] = (acc[edge.kind] ?? 0) + 1;
        return acc;
      }, {}),
      counts: [...counts.entries()],
    };
  }, [committed]);

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <header className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-base font-medium">Swarm plan graph — reconstructed</h1>
        <p className="text-xs text-muted-foreground">
          Biomni 2026-11-03 增量 · 模型 / 布局 / 画布均为线上代码的还原实现
        </p>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-h-0 overflow-hidden rounded-lg border border-border bg-background">
          <SwarmPlanGraph source={committed} />
        </div>

        <aside className="flex min-h-0 flex-col gap-2 overflow-auto rounded-lg border border-border bg-background p-3 text-xs">
          <section>
            <h2 className="mb-1 text-sm font-medium">解析结果</h2>
            {stats.ok ? (
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
                <dt className="text-muted-foreground">tasks</dt>
                <dd>{stats.tasks}</dd>
                <dt className="text-muted-foreground">effective tasks</dt>
                <dd>{stats.effectiveTasks}</dd>
                <dt className="text-muted-foreground">edges</dt>
                <dd>
                  {stats.edges}（starts {stats.byKind.starts ?? 0} / uses{" "}
                  {stats.byKind.uses ?? 0} / branch {stats.byKind.branch ?? 0}）
                </dd>
                <dt className="text-muted-foreground">counts</dt>
                <dd className="break-words">
                  {stats.counts.map(([name, n]) => `${name}×${n}`).join("，")}
                </dd>
              </dl>
            ) : (
              <p className="text-red-600">
                解析失败：schema 是 .strict()，多一个字段或类型不符都会整份作废，此时组件静默返回 null。
              </p>
            )}
          </section>

          <section className="flex min-h-0 flex-1 flex-col">
            <h2 className="mb-1 text-sm font-medium">swarm_plan</h2>
            <textarea
              value={source}
              onChange={(e) => setSource(e.target.value)}
              spellCheck={false}
              className="min-h-[220px] flex-1 resize-none rounded-md border border-border bg-muted/40 p-2 font-mono text-[11px] leading-relaxed outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={() => setCommitted(source)}
              className="mt-2 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground hover:opacity-90"
            >
              重新渲染
            </button>
          </section>
        </aside>
      </div>
    </div>
  );
}
