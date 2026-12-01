"use client";

import { useState } from "react";
import Link from "next/link";
import { ArrowUpRight, CheckCircle2, ChevronLeft, ChevronRight, Layers } from "lucide-react";
import { cn } from "@/lib/utils";

export type EnterpriseStage = {
  index: string;
  label: string;
  group: string;
  bullets: string[];
};

export function EnterpriseValueChain({
  stages,
  en,
}: {
  stages: EnterpriseStage[];
  en: boolean;
}) {
  const [active, setActive] = useState(0);

  return (
    <div className="mt-8">
      {/* Interactive value-chain stage filter bar (matching Biomni /enterprise) */}
      <div className="flex flex-wrap items-center justify-center gap-x-3 gap-y-2 text-[11px] font-semibold uppercase tracking-widest text-muted-foreground">
        {stages.map((stage, i) => (
          <div key={stage.index} className="inline-flex items-center gap-3">
            <button
              type="button"
              onClick={() => setActive(i)}
              className={cn(
                "rounded-full px-3 py-1 transition-colors",
                active === i
                  ? "bg-[#EDF3FE] text-[#2F4C8F]"
                  : "hover:bg-muted hover:text-foreground",
              )}
            >
              {stage.label}
            </button>
            {i < stages.length - 1 ? <span aria-hidden="true">·</span> : null}
          </div>
        ))}
      </div>

      {/* Horizontal card deck */}
      <ol className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {stages.map((stage, i) => {
          const isSelected = i === active;
          return (
            <li
              key={stage.index}
              onClick={() => setActive(i)}
              className={cn(
                "cursor-pointer rounded-xl border p-6 transition-all",
                isSelected
                  ? "border-[#4176E6] bg-[#EDF3FE]/45 shadow-sm ring-1 ring-[#4176E6]/20"
                  : "border-border bg-card hover:border-[#4176E6]/40",
              )}
            >
              <div className="flex items-center justify-between">
                <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-primary">
                  {stage.index} · {stage.label}
                </span>
              </div>
              <h3 className="mt-2 font-sans text-base font-semibold text-foreground">{stage.group}</h3>
              <ul className="mt-4 space-y-2.5 text-sm leading-relaxed text-muted-foreground">
                {stage.bullets.map((bullet) => (
                  <li key={bullet} className="flex items-start gap-2">
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-primary" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>

      <div className="mt-6 flex items-center justify-center gap-3">
        <button
          type="button"
          aria-label={en ? "Previous stage" : "上一阶段"}
          onClick={() => setActive((v) => (v - 1 + stages.length) % stages.length)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
        <Link
          href="/use-cases"
          className="inline-flex items-center gap-1 rounded-full border border-border bg-background px-4 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          {en ? "View more use cases →" : "浏览更多用例 →"}
        </Link>
        <button
          type="button"
          aria-label={en ? "Next stage" : "下一阶段"}
          onClick={() => setActive((v) => (v + 1) % stages.length)}
          className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-border bg-background text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}

const TARGET_MATRIX = [
  { gene: "LRRK2", genetic: 0.94, expr: 0.82, tract: 0.88, safety: 0.79, score: "0.87" },
  { gene: "GBA1", genetic: 0.91, expr: 0.76, tract: 0.81, safety: 0.84, score: "0.84" },
  { gene: "SNCA", genetic: 0.89, expr: 0.86, tract: 0.64, safety: 0.72, score: "0.79" },
  { gene: "TMEM175", genetic: 0.83, expr: 0.79, tract: 0.71, safety: 0.86, score: "0.78" },
  { gene: "GPNMB", genetic: 0.78, expr: 0.85, tract: 0.69, safety: 0.81, score: "0.76" },
];

export function EnterpriseDecisionApps({ en }: { en: boolean }) {
  const [tab, setTab] = useState<"target-atlas" | "mjff">("target-atlas");

  return (
    <div className="mt-8">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button
          type="button"
          onClick={() => setTab("target-atlas")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-medium transition-colors",
            tab === "target-atlas"
              ? "border-[#4176E6] bg-[#EDF3FE] text-[#2F4C8F]"
              : "border-border bg-background text-muted-foreground hover:text-foreground",
          )}
        >
          <span>Target Atlas</span>
          <span className="rounded bg-[#4176E6]/15 px-1.5 py-0.5 font-mono text-[10px] text-[#2F4C8F]">
            BETA
          </span>
        </button>
        <button
          type="button"
          onClick={() => setTab("mjff")}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-4 py-1.5 text-xs font-medium transition-colors",
            tab === "mjff"
              ? "border-[#4176E6] bg-[#EDF3FE] text-[#2F4C8F]"
              : "border-border bg-background text-muted-foreground hover:text-foreground",
          )}
        >
          <span>{en ? "MJFF Parkinson's Atlas" : "MJFF 帕金森靶点图谱"}</span>
        </button>
      </div>

      <div className="mt-6 grid gap-6 rounded-2xl border border-border bg-card p-6 lg:grid-cols-[0.9fr_1.1fr] lg:p-8">
        <div className="flex flex-col justify-between">
          <div>
            <span className="inline-flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-wider text-primary">
              <Layers className="h-3.5 w-3.5" />
              {tab === "target-atlas" ? "Decision App · Target Prioritization" : "Disease Atlas · Parkinson's"}
            </span>
            <h3 className="mt-3 font-display text-2xl font-semibold">
              {tab === "target-atlas"
                ? "Target Atlas"
                : en
                  ? "MJFF T2T Parkinson's Atlas"
                  : "MJFF T2T 帕金森病靶点图谱"}
            </h3>
            <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
              {tab === "target-atlas"
                ? en
                  ? "Prioritize therapeutic targets for any disease area with BioAgent agents that weigh genetic, expression, and druggability evidence and keep every score traceable back to the underlying data."
                  : "面向任意疾病领域整合遗传学、组织表达特异性与成药性证据，通过可调节权重的 0–1 评分体系为研发决策排优，且每一项分数都可回溯至原始数据与文献。"
                : en
                  ? "Explore curated neurodegenerative target evidence tables, cross-cohort expression signatures, and interactive BioAgent follow-up analyses in one shared workspace."
                  : "面向神经退行性疾病研究内置帕金森病候选靶点证据矩阵、跨队列组学特征，并支持一键在工作台内与 BioAgent 继续追问与深度分析。"}
            </p>
            <Link
              href={tab === "target-atlas" ? "/workbench/apps/target-atlas" : "/workbench/apps/mjff"}
              className="mt-5 inline-flex items-center gap-1 text-sm font-medium text-primary underline underline-offset-4 hover:text-[#2F4C8F]"
            >
              {tab === "target-atlas"
                ? en
                  ? "Explore Target Atlas"
                  : "打开 Target Atlas"
                : en
                  ? "Open Parkinson's Atlas"
                  : "打开帕金森病靶点图谱"}
              <ArrowUpRight className="h-4 w-4" />
            </Link>
          </div>

          <div className="mt-6 rounded-xl border border-border bg-background p-4 text-xs text-muted-foreground">
            {en
              ? "Built directly inside the BioAgent workspace — chat with any target row, attach private cohort tables, and run custom follow-up pipelines."
              : "直接运行在 BioAgent 工作台内：选中任意靶点行即可发起深度追问、叠加团队私有队列数据并调度后续计算。"}
          </div>
        </div>

        {/* Crisp structured target evidence heatmap preview */}
        <div className="overflow-hidden rounded-xl border border-border bg-background shadow-sm">
          <div className="flex items-center justify-between border-b border-border bg-[#F9FAFB] px-4 py-2.5 text-xs">
            <span className="font-semibold text-foreground">
              {tab === "target-atlas" ? "Target Evidence Matrix" : "Parkinson's Cohort Prioritization"}
            </span>
            <span className="font-mono text-[11px] text-muted-foreground">0.00 – 1.00</span>
          </div>
          <div className="overflow-x-auto p-3">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border text-[11px] text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">{en ? "Target" : "靶点"}</th>
                  <th className="px-2 py-2 font-medium">{en ? "Genetics" : "遗传"}</th>
                  <th className="px-2 py-2 font-medium">{en ? "Expression" : "表达"}</th>
                  <th className="px-2 py-2 font-medium">{en ? "Tractability" : "成药性"}</th>
                  <th className="px-2 py-2 font-medium">{en ? "Safety" : "安全性"}</th>
                  <th className="py-2 pl-2 text-right font-medium">{en ? "Score" : "综合分"}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 font-mono">
                {TARGET_MATRIX.map((row) => (
                  <tr key={row.gene} className="hover:bg-muted/40">
                    <td className="py-2.5 pr-3 font-semibold text-foreground">{row.gene}</td>
                    {[row.genetic, row.expr, row.tract, row.safety].map((v, idx) => (
                      <td key={idx} className="px-1.5 py-2">
                        <span
                          className="inline-block w-full rounded px-2 py-1 text-center text-[11px] font-medium"
                          style={{
                            backgroundColor:
                              v >= 0.85
                                ? "rgba(65, 118, 230, 0.24)"
                                : v >= 0.75
                                  ? "rgba(65, 118, 230, 0.14)"
                                  : "rgba(65, 118, 230, 0.07)",
                            color: "#1F2737",
                          }}
                        >
                          {v.toFixed(2)}
                        </span>
                      </td>
                    ))}
                    <td className="py-2.5 pl-2 text-right font-semibold text-[#2F4C8F]">{row.score}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
