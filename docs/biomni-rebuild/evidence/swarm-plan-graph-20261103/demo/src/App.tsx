import { useMemo, useState } from "react";

import { SwarmPlanGraph } from "../../src/swarm-plan-graph";
import {
  buildSwarmEdges,
  countPlanTasks,
  effectiveCounts,
  parseSwarmPlan,
} from "../../src/swarm-plan-model";
import { CHILD_ROOT_ID, PLANNED_ID_PREFIX } from "../../src/child-task-graph";
import { SAMPLE_PLAN } from "./sample-plan";
import { TREE_PLAN, TREE_SESSIONS, ROOT_ID } from "./sample-tree";
import { ChildTaskPanel } from "./ChildTaskPanel";

type View = "plan" | "tree";

const tabClass = (active: boolean) =>
  `rounded px-2 py-1 text-xs ${active ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted"}`;

export default function App() {
  const [view, setView] = useState<View>("plan");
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

  const treePlan = useMemo(() => parseSwarmPlan(JSON.stringify(TREE_PLAN)), []);

  return (
    <div className="flex h-full flex-col gap-3 p-4">
      <header className="flex flex-wrap items-baseline gap-3">
        <h1 className="text-base font-medium">Task graph kit — reconstructed</h1>
        <p className="text-xs text-muted-foreground">
          Biomni 2026-11-03 增量 · 模型 / 布局 / 画布 / 子任务图均为线上代码的还原实现
        </p>
        <nav className="ml-auto flex items-center gap-1">
          <button type="button" onClick={() => setView("plan")} className={tabClass(view === "plan")}>
            Swarm plan
          </button>
          <button type="button" onClick={() => setView("tree")} className={tabClass(view === "tree")}>
            Child tasks
          </button>
        </nav>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="relative min-h-0 overflow-hidden rounded-lg border border-border bg-background">
          {view === "plan" ? (
            <SwarmPlanGraph source={committed} />
          ) : (
            <ChildTaskPanel
              sessions={TREE_SESSIONS}
              rootId={ROOT_ID}
              rootLabel="This task"
              plan={treePlan}
              rootStatus="running"
            />
          )}
        </div>

        <aside className="flex min-h-0 flex-col gap-2 overflow-auto rounded-lg border border-border bg-background p-3 text-xs">
          {view === "plan" ? (
            <>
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
            </>
          ) : (
            <>
              <section>
                <h2 className="mb-1 text-sm font-medium">这棵树怎么来的</h2>
                <p className="mb-2 text-muted-foreground">
                  三路来源合并成一张图，右栏是合并规则，不是渲染参数。
                </p>
                <ul className="list-disc space-y-1 pl-4">
                  <li>
                    <b>真实 session</b>：8 个，含 1 个嵌套子任务，边由父子和{" "}
                    <code>builds_on</code> 生成
                  </li>
                  <li>
                    <b>计划占位</b>：id 前缀 <code>{PLANNED_ID_PREFIX}</code>，只补「还没跑到的槽位」，数字是缺口不是总数
                  </li>
                  <li>
                    <b>步骤/决策</b>：永远没有 session，状态靠上下游推断（完成 / 进行中 / 待定）
                  </li>
                </ul>
              </section>

              <section>
                <h2 className="mb-1 text-sm font-medium">扇出配对</h2>
                <p className="text-muted-foreground">
                  两个任务都按样本扇出时，按后缀一一配对（sample_a→sample_a），配不上的走轮转补位，而不是全连。
                </p>
              </section>

              <section>
                <h2 className="mb-1 text-sm font-medium">状态提升</h2>
                <p className="text-muted-foreground">
                  已 <code>completed</code> 但有在跑子任务的节点，徽标会改显示{" "}
                  <code>running</code>。图上 s1 就是这种情况。
                </p>
              </section>

              <section>
                <h2 className="mb-1 text-sm font-medium">折叠</h2>
                <p className="text-muted-foreground">
                  默认只展开一层（<code>collapsedByDefault: true</code>）。点右上角 Expand all 看全图，
                  Collapse all 会把根节点本身收掉，此时只剩根节点。
                </p>
              </section>
            </>
          )}
        </aside>
      </div>
    </div>
  );
}
