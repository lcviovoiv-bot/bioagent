"use client";

import { isValidElement, useMemo, type ReactNode } from "react";
import type { Components } from "react-markdown";
import { Layers, Play } from "lucide-react";
import { cn } from "@/lib/utils";
import { useI18n } from "@/lib/i18n";
import { parseSwarmFence } from "@/lib/agent/swarm/ui";
import { SwarmPlanGraph } from "./swarm-plan-graph";

/**
 * 消息内联的 ```swarm 围栏卡片。
 *
 * 合同 §七 最后一条：解析失败**退回代码块原文**。不做“尽力渲染”：半张卡片比一段
 * 能复制的 JSON 更糟，用户既看不懂也修不了。`parseSwarmFence` 负责判定，这里只决定
 * 画卡片还是画 `<pre>`。
 */
export function SwarmFenceCard({
  source,
  className,
  onStart,
}: {
  source: string;
  className?: string;
  /** 提供时才画「按此计划开跑」：回放/分享与只读态不传，卡片就恒为只读。 */
  onStart?: (source: string) => void;
}) {
  const { t } = useI18n();
  const parsed = useMemo(() => parseSwarmFence(source), [source]);

  if (!parsed.ok || !parsed.plan) {
    return (
      <div className="my-4 w-full" data-testid="swarm-fence-fallback">
        <pre className="m-0 overflow-x-auto whitespace-pre rounded-md bg-muted px-4 py-3 font-mono text-xs text-foreground">
          {parsed.raw}
        </pre>
      </div>
    );
  }

  return (
    <div
      data-testid="swarm-flow"
      className={cn("my-4 w-full rounded-lg border border-border bg-card p-3 text-foreground", className)}
    >
      <div className="flex items-center gap-1.5">
        <Layers className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="min-w-0 truncate text-sm font-medium">{t("swarm.plan.title")}</span>
      </div>
      <div className="mt-2" data-testid="swarm-flow-details">
        <SwarmPlanGraph plan={parsed.plan} />
      </div>
      {parsed.plan.repeat_if ? (
        <p className="mt-2 border-t border-border/60 pt-1.5 font-mono text-[10px] text-muted-foreground">
          {parsed.plan.repeat_if}
        </p>
      ) : null}
      {onStart ? (
        // 点击只把计划交给侧栏（由它建计划并画批准卡）：卡片自己不建 run，
        // 因为这里没有 run id，也没有部署上限 —— 两样都得由服务端给。
        <button
          type="button"
          data-testid="swarm-fence-start"
          onClick={() => onStart(parsed.raw)}
          className="mt-2 inline-flex w-full items-center justify-center gap-1.5 rounded-md border border-border px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
        >
          <Play className="h-3.5 w-3.5" aria-hidden="true" />
          {t("swarm.plan.start")}
        </button>
      ) : null}
    </div>
  );
}

/** 从 `<pre>` 的子节点里认出 `<code className="language-swarm">`，返回围栏正文。 */
export function swarmFenceSource(children: ReactNode): string | null {
  if (!isValidElement(children)) return null;
  const props = children.props as { className?: string; children?: ReactNode };
  const className = typeof props.className === "string" ? props.className : "";
  if (!/(?:^|\s)language-swarm(?:\s|$)/.test(className)) return null;
  return flattenText(props.children);
}

function flattenText(node: ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flattenText).join("");
  if (isValidElement(node)) return flattenText((node.props as { children?: ReactNode }).children);
  return "";
}

/**
 * 只包一层 `pre`：其它语言的代码块仍走原来的渲染（含复制按钮），
 * 只有 `language-swarm` 换成卡片。挂在这里而不是全局 `mdComponents`，
 * 是为了不改变笔记/技能正文里的代码块行为。
 */
export function withSwarmFence(components: Components, options?: { onStart?: (source: string) => void }): Components {
  const basePre = components.pre;
  return {
    ...components,
    pre: (props) => {
      const source = swarmFenceSource(props.children);
      if (source !== null) return <SwarmFenceCard source={source} onStart={options?.onStart} />;
      if (basePre) {
        const Base = basePre as (input: typeof props) => ReactNode;
        return <>{Base(props)}</>;
      }
      return <pre>{props.children}</pre>;
    },
  };
}
