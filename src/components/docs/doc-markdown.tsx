import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Link from "next/link";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  AlertTriangle,
  Atom,
  BookOpen,
  Boxes,
  CheckCircle2,
  Code2,
  Cpu,
  CreditCard,
  Database,
  FileText,
  FlaskConical,
  FolderKanban,
  GitBranch,
  HelpCircle,
  Info,
  Lightbulb,
  MessageSquare,
  Play,
  Plug,
  Rocket,
  Search,
  Shield,
  ShieldAlert,
  Sparkles,
  Upload,
  User,
} from "lucide-react";
import {
  DocsAccordionGroup,
  DocsCodeBlock,
  DocsTabs,
} from "@/components/docs/docs-interactive-blocks";
import { slugifyHeading } from "@/lib/docs/content";
import { cn } from "@/lib/utils";

export type CalloutVariant = "note" | "tip" | "warning" | "danger" | "check";

export type DocsCard = {
  title: string;
  description: string;
  href?: string;
};

export type DocBlock =
  | { type: "markdown"; content: string }
  | { type: "cards"; cards: DocsCard[] }
  | { type: "callout"; variant: CalloutVariant; title?: string; body: string }
  | { type: "accordions"; items: { title: string; body: string }[] }
  | { type: "tabs"; items: { title: string; body: string }[] }
  | { type: "steps"; items: { stepNumber: number; title: string; body: string }[] };

function normalizeCalloutVariant(raw: string): CalloutVariant {
  const key = raw.toLowerCase();
  if (key === "tip") return "tip";
  if (key === "warning" || key === "warn") return "warning";
  if (key === "danger" || key === "caution" || key === "error") return "danger";
  if (key === "check" || key === "success") return "check";
  return "note";
}

function stripQuotePrefix(lines: string[]): string {
  return lines
    .map((line) => line.replace(/^>\s?/, ""))
    .join("\n")
    .trim();
}

function parseSingleCard(lines: string[]): DocsCard | null {
  const first = (lines[0] ?? "").replace(/^>\s*\[card\]\s*/i, "").trim();
  const linked = first.match(/^\[([^\]]+)\]\(([^)]+)\)(?:\s*[—–-]\s*(.*))?$/);
  const title = (linked?.[1] ?? first).trim();
  const href = linked?.[2]?.trim();
  const inlineDesc = linked?.[3]?.trim() ?? "";
  const restDesc = lines
    .slice(1)
    .map((line) => line.replace(/^>\s?/, "").trim())
    .filter((line) => line && line.toLowerCase() !== "[card]")
    .join(" ")
    .trim();
  const description = [inlineDesc, restDesc].filter(Boolean).join(" ");
  if (!title) return null;
  return { title, description, href };
}

/**
 * Splits a markdown document into structured Mintlify/BioAgent UI blocks:
 * Cards (`> [card]` / `<CardGroup>`), Callouts (`> [!NOTE]` / `<Note>` etc.),
 * Accordions (`> [accordion]` / `<Accordion>`), Tabs (`> [tab]` / `<Tabs>`),
 * Steps (`> [step]` / `<Steps>` / numbered bold step sequences), and prose.
 */
export function parseDocBlocks(markdown: string): DocBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const rawBlocks: DocBlock[] = [];
  let mdBuffer: string[] = [];
  let inFence = false;
  let fenceChar = "";

  const flushMd = () => {
    const content = mdBuffer.join("\n").trim();
    if (content) rawBlocks.push({ type: "markdown", content });
    mdBuffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];

    // Track fenced code blocks so directives inside code are never parsed as UI blocks
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const ch = fenceMatch[1][0];
      if (!inFence) {
        inFence = true;
        fenceChar = ch;
      } else if (ch === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      mdBuffer.push(line);
      i += 1;
      continue;
    }
    if (inFence) {
      mdBuffer.push(line);
      i += 1;
      continue;
    }

    // 1. Blockquote directives: > [!NOTE|TIP|WARNING|CAUTION|DANGER|CHECK|INFO]
    const calloutMatch = line.match(/^>\s*\[!(NOTE|TIP|WARNING|CAUTION|DANGER|CHECK|INFO)\]\s*(.*)$/i);
    if (calloutMatch) {
      flushMd();
      const variant = normalizeCalloutVariant(calloutMatch[1]);
      const title = calloutMatch[2]?.trim() || undefined;
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].startsWith(">")) {
        bodyLines.push(lines[i]);
        i += 1;
      }
      rawBlocks.push({
        type: "callout",
        variant,
        title,
        body: stripQuotePrefix(bodyLines),
      });
      continue;
    }

    // 2. Blockquote card: > [card] [Title](href)
    if (/^>\s*\[card\]/i.test(line)) {
      flushMd();
      const cardLines: string[] = [line];
      i += 1;
      while (i < lines.length && lines[i].startsWith(">")) {
        // Stop if another card starts on an adjacent `>` line
        if (/^>\s*\[card\]/i.test(lines[i])) break;
        cardLines.push(lines[i]);
        i += 1;
      }
      const parsed = parseSingleCard(cardLines);
      if (parsed) {
        const prev = rawBlocks[rawBlocks.length - 1];
        if (prev && prev.type === "cards") {
          prev.cards.push(parsed);
        } else {
          rawBlocks.push({ type: "cards", cards: [parsed] });
        }
      }
      continue;
    }

    // 3. Blockquote accordion: > [accordion] Question?
    const accMatch = line.match(/^>\s*\[accordion\]\s*(.+)$/i);
    if (accMatch) {
      flushMd();
      const title = accMatch[1].trim();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].startsWith(">")) {
        if (/^>\s*\[accordion\]/i.test(lines[i])) break;
        bodyLines.push(lines[i]);
        i += 1;
      }
      const item = { title, body: stripQuotePrefix(bodyLines) };
      const prev = rawBlocks[rawBlocks.length - 1];
      if (prev && prev.type === "accordions") {
        prev.items.push(item);
      } else {
        rawBlocks.push({ type: "accordions", items: [item] });
      }
      continue;
    }

    // 4. Blockquote tab: > [tab] Label
    const tabMatch = line.match(/^>\s*\[tab\]\s*(.+)$/i);
    if (tabMatch) {
      flushMd();
      const title = tabMatch[1].trim();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].startsWith(">")) {
        if (/^>\s*\[tab\]/i.test(lines[i])) break;
        bodyLines.push(lines[i]);
        i += 1;
      }
      const item = { title, body: stripQuotePrefix(bodyLines) };
      const prev = rawBlocks[rawBlocks.length - 1];
      if (prev && prev.type === "tabs") {
        prev.items.push(item);
      } else {
        rawBlocks.push({ type: "tabs", items: [item] });
      }
      continue;
    }

    // 5. Blockquote step: > [step] Title
    const stepQuoteMatch = line.match(/^>\s*\[step\]\s*(.+)$/i);
    if (stepQuoteMatch) {
      flushMd();
      const title = stepQuoteMatch[1].trim();
      const bodyLines: string[] = [];
      i += 1;
      while (i < lines.length && lines[i].startsWith(">")) {
        if (/^>\s*\[step\]/i.test(lines[i])) break;
        bodyLines.push(lines[i]);
        i += 1;
      }
      const prev = rawBlocks[rawBlocks.length - 1];
      if (prev && prev.type === "steps") {
        prev.items.push({
          stepNumber: prev.items.length + 1,
          title,
          body: stripQuotePrefix(bodyLines),
        });
      } else {
        rawBlocks.push({
          type: "steps",
          items: [{ stepNumber: 1, title, body: stripQuotePrefix(bodyLines) }],
        });
      }
      continue;
    }

    // 6. Mintlify JSX Callout tags: <Note>...</Note>, <Tip>, <Warning>, <Info>, <Check>, <Danger>
    const jsxCalloutOpen = line.match(/^<(Note|Tip|Warning|Info|Check|Danger)>\s*(.*)$/i);
    if (jsxCalloutOpen) {
      flushMd();
      const tag = jsxCalloutOpen[1];
      const variant = normalizeCalloutVariant(tag);
      const closeRe = new RegExp(`</${tag}>`, "i");
      const inner: string[] = [];
      let rest = jsxCalloutOpen[2] ?? "";
      if (closeRe.test(rest)) {
        inner.push(rest.replace(closeRe, "").trim());
        i += 1;
      } else {
        if (rest.trim()) inner.push(rest);
        i += 1;
        while (i < lines.length && !closeRe.test(lines[i])) {
          inner.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          inner.push(lines[i].replace(closeRe, ""));
          i += 1;
        }
      }
      rawBlocks.push({ type: "callout", variant, body: inner.join("\n").trim() });
      continue;
    }

    // 7. Mintlify JSX <Accordion title="...">...</Accordion> (or inside <AccordionGroup>)
    if (/^<\/?AccordionGroup[^>]*>\s*$/i.test(line)) {
      flushMd();
      i += 1;
      continue;
    }
    const jsxAccOpen = line.match(/^<Accordion\s+[^>]*title="([^"]+)"[^>]*>(.*)$/i);
    if (jsxAccOpen) {
      flushMd();
      const title = jsxAccOpen[1];
      const inner: string[] = [];
      const rest = jsxAccOpen[2] ?? "";
      if (/<\/Accordion>/i.test(rest)) {
        inner.push(rest.replace(/<\/Accordion>/i, ""));
        i += 1;
      } else {
        if (rest.trim()) inner.push(rest);
        i += 1;
        while (i < lines.length && !/<\/Accordion>/i.test(lines[i])) {
          inner.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          inner.push(lines[i].replace(/<\/Accordion>/i, ""));
          i += 1;
        }
      }
      const item = { title, body: inner.join("\n").trim() };
      const prev = rawBlocks[rawBlocks.length - 1];
      if (prev && prev.type === "accordions") prev.items.push(item);
      else rawBlocks.push({ type: "accordions", items: [item] });
      continue;
    }

    // 8. Mintlify JSX <Tabs> / <Tab title="...">
    if (/^<\/?Tabs[^>]*>\s*$/i.test(line)) {
      flushMd();
      i += 1;
      continue;
    }
    const jsxTabOpen = line.match(/^<Tab\s+[^>]*title="([^"]+)"[^>]*>(.*)$/i);
    if (jsxTabOpen) {
      flushMd();
      const title = jsxTabOpen[1];
      const inner: string[] = [];
      const rest = jsxTabOpen[2] ?? "";
      if (/<\/Tab>/i.test(rest)) {
        inner.push(rest.replace(/<\/Tab>/i, ""));
        i += 1;
      } else {
        if (rest.trim()) inner.push(rest);
        i += 1;
        while (i < lines.length && !/<\/Tab>/i.test(lines[i])) {
          inner.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          inner.push(lines[i].replace(/<\/Tab>/i, ""));
          i += 1;
        }
      }
      const item = { title, body: inner.join("\n").trim() };
      const prev = rawBlocks[rawBlocks.length - 1];
      if (prev && prev.type === "tabs") prev.items.push(item);
      else rawBlocks.push({ type: "tabs", items: [item] });
      continue;
    }

    // 9. Mintlify JSX <Steps> / <Step title="...">
    if (/^<\/?Steps[^>]*>\s*$/i.test(line)) {
      flushMd();
      i += 1;
      continue;
    }
    const jsxStepOpen = line.match(/^<Step\s+[^>]*title="([^"]+)"[^>]*>(.*)$/i);
    if (jsxStepOpen) {
      flushMd();
      const title = jsxStepOpen[1];
      const inner: string[] = [];
      const rest = jsxStepOpen[2] ?? "";
      if (/<\/Step>/i.test(rest)) {
        inner.push(rest.replace(/<\/Step>/i, ""));
        i += 1;
      } else {
        if (rest.trim()) inner.push(rest);
        i += 1;
        while (i < lines.length && !/<\/Step>/i.test(lines[i])) {
          inner.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          inner.push(lines[i].replace(/<\/Step>/i, ""));
          i += 1;
        }
      }
      const prev = rawBlocks[rawBlocks.length - 1];
      if (prev && prev.type === "steps") {
        prev.items.push({ stepNumber: prev.items.length + 1, title, body: inner.join("\n").trim() });
      } else {
        rawBlocks.push({
          type: "steps",
          items: [{ stepNumber: 1, title, body: inner.join("\n").trim() }],
        });
      }
      continue;
    }

    // 10. Mintlify JSX <CardGroup> / <Card title="..." href="...">
    if (/^<\/?CardGroup[^>]*>\s*$/i.test(line)) {
      flushMd();
      i += 1;
      continue;
    }
    const jsxCardOpen = line.match(/^<Card\s+([^>]+)>(.*)$/i);
    if (jsxCardOpen) {
      flushMd();
      const attrs = jsxCardOpen[1];
      const title = attrs.match(/title="([^"]+)"/i)?.[1] ?? "";
      const href = attrs.match(/href="([^"]+)"/i)?.[1];
      const inner: string[] = [];
      const rest = jsxCardOpen[2] ?? "";
      if (/<\/Card>/i.test(rest)) {
        inner.push(rest.replace(/<\/Card>/i, ""));
        i += 1;
      } else {
        if (rest.trim()) inner.push(rest);
        i += 1;
        while (i < lines.length && !/<\/Card>/i.test(lines[i])) {
          inner.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) {
          inner.push(lines[i].replace(/<\/Card>/i, ""));
          i += 1;
        }
      }
      if (title) {
        const card: DocsCard = { title, href, description: inner.join(" ").trim() };
        const prev = rawBlocks[rawBlocks.length - 1];
        if (prev && prev.type === "cards") prev.cards.push(card);
        else rawBlocks.push({ type: "cards", cards: [card] });
      }
      continue;
    }

    // 11. Numbered bold step timelines emitted by Mintlify (e.g. `**1. Create a project**`)
    const boldStepMatch = line.match(/^\*\*(\d+)\.\s+([^*]+)\*\*\s*$/);
    if (boldStepMatch) {
      const stepNum = Number(boldStepMatch[1]);
      const title = boldStepMatch[2].trim();
      const prev = rawBlocks[rawBlocks.length - 1];
      const canStart = stepNum === 1;
      const canContinue =
        prev && prev.type === "steps" && stepNum === prev.items.length + 1;

      if (canStart || canContinue) {
        flushMd();
        const bodyLines: string[] = [];
        i += 1;
        let stepFence = false;
        let stepFenceChar = "";
        while (i < lines.length) {
          const cur = lines[i];
          const fm = cur.match(/^\s*(`{3,}|~{3,})/);
          if (fm) {
            if (!stepFence) {
              stepFence = true;
              stepFenceChar = fm[1][0];
            } else if (fm[1][0] === stepFenceChar) {
              stepFence = false;
              stepFenceChar = "";
            }
            bodyLines.push(cur);
            i += 1;
            continue;
          }
          if (!stepFence) {
            if (/^#{1,3}\s+/.test(cur)) break;
            if (/^\*\*\d+\.\s+[^*]+\*\*\s*$/.test(cur)) break;
            if (/^>\s*\[(card|accordion|tab|step)/i.test(cur)) break;
          }
          bodyLines.push(cur);
          i += 1;
        }
        const entry = {
          stepNumber: stepNum,
          title,
          body: bodyLines.join("\n").trim(),
        };
        if (canContinue && prev.type === "steps") {
          prev.items.push(entry);
        } else {
          rawBlocks.push({ type: "steps", items: [entry] });
        }
        continue;
      }
    }

    mdBuffer.push(line);
    i += 1;
  }

  flushMd();
  return rawBlocks;
}

function flatten(node: ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(flatten).join("");
  if (typeof node === "object" && "props" in (node as { props?: { children?: ReactNode } })) {
    return flatten((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

function CardIcon({ title, href }: { title: string; href?: string }) {
  const cls = "mb-4 h-5 w-5 text-[var(--docs-accent)]";
  const key = `${title} ${href ?? ""}`.toLowerCase();
  if (/get started|quickstart|快速开始/.test(key)) return <Rocket className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/bring in|upload|导入|cloud-storage|云存储/.test(key)) return <Upload className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/review|check results|核验|复核/.test(key)) return <Search className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/run a task|task|运行任务|任务/.test(key)) return <MessageSquare className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/molecule|chemical|分子|化学/.test(key)) return <Atom className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/skill|技能/.test(key)) return <FlaskConical className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/pipeline|流水线/.test(key)) return <GitBranch className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/project|drive|项目|云盘/.test(key)) return <FolderKanban className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/account|usage|账户|用量/.test(key)) return <User className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/pricing|billing|计费|定价|refund|退款/.test(key)) return <CreditCard className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/faq|常见问题|troubleshoot|排障|support|支持/.test(key)) return <HelpCircle className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/connector|mcp|连接器/.test(key)) return <Plug className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/resource|database|资源|数据库/.test(key)) return <Database className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/model|compute|模型|算力|deployment|部署/.test(key)) return <Cpu className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/admin|policy|security|安全|管理/.test(key)) return <Shield className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/api|python|recipe|代码/.test(key)) return <Code2 className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/prompt|guide|指南|how to/.test(key)) return <BookOpen className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/start|begin/.test(key)) return <Play className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/memory|personal|记忆|个性化/.test(key)) return <Sparkles className={cls} strokeWidth={1.7} aria-hidden="true" />;
  if (/file|result|结果|文件/.test(key)) return <FileText className={cls} strokeWidth={1.7} aria-hidden="true" />;
  return <Boxes className={cls} strokeWidth={1.7} aria-hidden="true" />;
}

function DocsCardGrid({ cards }: { cards: DocsCard[] }) {
  const cols = cards.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2";
  return (
    <div data-docs-card-group className={cn("my-6 grid gap-3.5", cols)}>
      {cards.map((card, idx) => {
        const inner = (
          <>
            <CardIcon title={card.title} href={card.href} />
            <span className="docs-serif block text-[16px] leading-[1.35] text-[var(--docs-ink)] transition-colors group-hover:text-[var(--docs-accent)]">
              {card.title}
            </span>
            {card.description ? (
              <span className="mt-1.5 block text-[13.5px] leading-[1.55] text-[var(--docs-ink-muted)]">
                {card.description}
              </span>
            ) : null}
          </>
        );
        const className =
          "group block rounded-lg border border-[var(--docs-border)] bg-[var(--docs-surface)] p-5 transition-all duration-150 hover:-translate-y-0.5 hover:border-[var(--docs-accent-border)] hover:shadow-md";
        if (!card.href) {
          return (
            <div key={`${card.title}-${idx}`} className={className}>
              {inner}
            </div>
          );
        }
        const isExternal = /^https?:\/\//.test(card.href);
        if (isExternal) {
          return (
            <a
              key={`${card.title}-${idx}`}
              href={card.href}
              className={className}
              target="_blank"
              rel="noreferrer"
            >
              {inner}
            </a>
          );
        }
        return (
          <Link key={`${card.title}-${idx}`} href={card.href} className={className}>
            {inner}
          </Link>
        );
      })}
    </div>
  );
}

const CALLOUT_STYLES: Record<
  CalloutVariant,
  { bg: string; border: string; iconColor: string; Icon: typeof Info }
> = {
  note: {
    bg: "var(--docs-note-bg)",
    border: "var(--docs-note-border)",
    iconColor: "var(--docs-note-icon)",
    Icon: Info,
  },
  tip: {
    bg: "var(--docs-tip-bg)",
    border: "var(--docs-tip-border)",
    iconColor: "var(--docs-tip-icon)",
    Icon: Lightbulb,
  },
  warning: {
    bg: "var(--docs-warning-bg)",
    border: "var(--docs-warning-border)",
    iconColor: "var(--docs-warning-icon)",
    Icon: AlertTriangle,
  },
  danger: {
    bg: "var(--docs-danger-bg)",
    border: "var(--docs-danger-border)",
    iconColor: "var(--docs-danger-icon)",
    Icon: ShieldAlert,
  },
  check: {
    bg: "var(--docs-check-bg)",
    border: "var(--docs-check-border)",
    iconColor: "var(--docs-check-icon)",
    Icon: CheckCircle2,
  },
};

function DocsCallout({
  variant,
  title,
  body,
  seenHeadings,
}: {
  variant: CalloutVariant;
  title?: string;
  body: string;
  seenHeadings: Map<string, number>;
}) {
  const cfg = CALLOUT_STYLES[variant];
  const Icon = cfg.Icon;
  return (
    <div
      data-docs-callout={variant}
      style={{
        backgroundColor: cfg.bg,
        borderColor: cfg.border,
      }}
      className="my-5 flex items-start gap-3 rounded-xl border px-4 py-3.5 text-[14.5px] leading-6 text-[var(--docs-ink)]"
    >
      <Icon
        className="mt-0.5 h-4 w-4 shrink-0"
        style={{ color: cfg.iconColor }}
        strokeWidth={1.9}
        aria-hidden="true"
      />
      <div className="min-w-0 flex-1 [&>div>p:first-child]:mt-0 [&>div>p:last-child]:mb-0">
        {title ? (
          <p className="mb-1 font-semibold text-[var(--docs-ink)]">{title}</p>
        ) : null}
        <DocMarkdownSegment markdown={body} seenHeadings={seenHeadings} compact />
      </div>
    </div>
  );
}

function DocsStepTimeline({
  items,
  seenHeadings,
}: {
  items: { stepNumber: number; title: string; body: string }[];
  seenHeadings: Map<string, number>;
}) {
  return (
    <ol data-docs-steps className="my-6 space-y-6">
      {items.map((step, idx) => {
        const isLast = idx === items.length - 1;
        return (
          <li key={`${step.stepNumber}-${step.title}`} className="relative pl-10">
            {!isLast ? (
              <span
                aria-hidden="true"
                className="absolute bottom-[-24px] left-[13px] top-8 w-px bg-[var(--docs-border)]"
              />
            ) : null}
            <span className="absolute left-0 top-0.5 flex h-7 w-7 items-center justify-center rounded-full border border-[var(--docs-accent-border)] bg-[var(--docs-accent-soft)] font-mono text-xs font-semibold text-[var(--docs-accent-ink)]">
              {step.stepNumber}
            </span>
            <p className="text-[15.5px] font-semibold leading-7 text-[var(--docs-ink)]">
              {step.title}
            </p>
            {step.body ? (
              <div className="mt-2">
                <DocMarkdownSegment markdown={step.body} seenHeadings={seenHeadings} />
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function DocMarkdownSegment({
  markdown,
  seenHeadings,
  compact = false,
}: {
  markdown: string;
  seenHeadings: Map<string, number>;
  compact?: boolean;
}) {
  const nextId = (children: ReactNode): string => {
    const base = slugifyHeading(flatten(children));
    const count = seenHeadings.get(base) ?? 0;
    seenHeadings.set(base, count + 1);
    return count === 0 ? base : `${base}-${count + 1}`;
  };

  return (
    <div className="docs-prose">
      <Markdown
        remarkPlugins={[remarkGfm]}
        components={{
          h1: ({ children }) => (
            <h1
              id={nextId(children)}
              className="docs-serif mb-4 mt-2 scroll-mt-32 text-[2.6rem] leading-[1.1] tracking-[-0.01em] text-[var(--docs-ink)]"
            >
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2
              id={nextId(children)}
              className="docs-serif mb-4 mt-10 scroll-mt-32 text-[24px] leading-[1.25] tracking-[-0.01em] text-[var(--docs-ink)]"
            >
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3
              id={nextId(children)}
              className="mb-2.5 mt-7 scroll-mt-32 font-sans text-[18px] font-medium leading-[1.35] text-[var(--docs-ink)]"
            >
              {children}
            </h3>
          ),
          h4: ({ children }) => (
            <h4
              id={nextId(children)}
              className="mb-2 mt-5 scroll-mt-32 font-sans text-[15px] font-semibold text-[var(--docs-ink)]"
            >
              {children}
            </h4>
          ),
          h5: ({ children }) => (
            <h5 className="mb-1.5 mt-4 font-sans text-sm font-semibold text-[var(--docs-ink)]">
              {children}
            </h5>
          ),
          h6: ({ children }) => (
            <h6 className="mb-1.5 mt-4 font-sans text-sm font-semibold text-[var(--docs-ink-muted)]">
              {children}
            </h6>
          ),
          p: ({ children }) => (
            <p className={cn(compact ? "my-1.5" : "my-3.5", "leading-[1.7] text-[var(--docs-ink)]")}>
              {children}
            </p>
          ),
          a: ({ href, children }) => {
            const safeHref = href ?? "#";
            const external = /^https?:\/\//.test(safeHref);
            if (external) {
              return (
                <a
                  href={safeHref}
                  className="docs-inline-link"
                  target="_blank"
                  rel="noreferrer"
                >
                  {children}
                </a>
              );
            }
            return (
              <Link href={safeHref} className="docs-inline-link">
                {children}
              </Link>
            );
          },
          ul: ({ children }) => (
            <ul className="my-3.5 list-disc space-y-2 pl-5 leading-[1.7] text-[var(--docs-ink)] marker:text-[var(--docs-ink-subtle)]">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-3.5 list-decimal space-y-2 pl-5 leading-[1.7] text-[var(--docs-ink)] marker:text-[var(--docs-ink-subtle)]">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-4 border-l-2 border-[var(--docs-accent-border)] pl-4 text-[15px] leading-7 text-[var(--docs-ink-muted)]">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-8 border-[var(--docs-border)]" />,
          strong: ({ children }) => (
            <strong className="font-semibold text-[var(--docs-ink)]">{children}</strong>
          ),
          code: ({ className, children, ...rest }: ComponentPropsWithoutRef<"code">) => {
            const langMatch = className?.match(/language-([a-zA-Z0-9_+-]+)/);
            if (langMatch) {
              const codeText = String(children).replace(/\n$/, "");
              return <DocsCodeBlock code={codeText} language={langMatch[1]} />;
            }
            return (
              <code
                className="rounded-md border border-[var(--docs-border)] bg-[var(--docs-muted)] px-1.5 py-0.5 font-mono text-[12.5px] text-[var(--docs-ink)]"
                {...rest}
              >
                {children}
              </code>
            );
          },
          pre: ({ children }) => {
            // If inner code element already rendered DocsCodeBlock, pass straight through
            if (
              children &&
              typeof children === "object" &&
              "props" in (children as { props?: { className?: string; children?: ReactNode } })
            ) {
              const childProps = (
                children as { props?: { className?: string; children?: ReactNode } }
              ).props;
              if (childProps?.className?.includes("language-")) {
                return <>{children}</>;
              }
              const rawText = flatten(childProps?.children).replace(/\n$/, "");
              return <DocsCodeBlock code={rawText} />;
            }
            return (
              <pre className="my-4 overflow-x-auto rounded-2xl border border-[var(--docs-border)] bg-[var(--docs-card)] p-4 font-mono text-[12.5px] leading-6">
                {children}
              </pre>
            );
          },
          table: ({ children }) => (
            <div className="my-5 overflow-x-auto rounded-xl border border-[var(--docs-border)] bg-[var(--docs-surface)]">
              <table className="w-full border-collapse text-[14px] leading-6">{children}</table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="border-b border-[var(--docs-border)] bg-[var(--docs-card)] text-left">
              {children}
            </thead>
          ),
          th: ({ children }) => (
            <th className="px-4 py-2.5 text-[13px] font-semibold text-[var(--docs-ink)]">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-t border-[var(--docs-border)]/70 px-4 py-2.5 align-top text-[var(--docs-ink-muted)]">
              {children}
            </td>
          ),
          img: ({ src, alt }) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={typeof src === "string" ? src : undefined}
              alt={alt ?? ""}
              className="my-5 rounded-xl border border-[var(--docs-border)]"
            />
          ),
        }}
      >
        {markdown}
      </Markdown>
    </div>
  );
}

export function DocMarkdown({ markdown }: { markdown: string }) {
  const blocks = parseDocBlocks(markdown);
  const seenHeadings = new Map<string, number>();

  return (
    <div className="text-[15.5px] leading-[1.7] text-[var(--docs-ink)]">
      {blocks.map((block, idx) => {
        switch (block.type) {
          case "cards":
            return <DocsCardGrid key={`cards-${idx}`} cards={block.cards} />;
          case "callout":
            return (
              <DocsCallout
                key={`callout-${idx}`}
                variant={block.variant}
                title={block.title}
                body={block.body}
                seenHeadings={seenHeadings}
              />
            );
          case "accordions":
            return (
              <DocsAccordionGroup
                key={`acc-${idx}`}
                items={block.items.map((item) => ({
                  title: item.title,
                  content: (
                    <DocMarkdownSegment
                      markdown={item.body}
                      seenHeadings={seenHeadings}
                      compact
                    />
                  ),
                }))}
              />
            );
          case "tabs":
            return (
              <DocsTabs
                key={`tabs-${idx}`}
                tabs={block.items.map((item) => ({
                  title: item.title,
                  content: (
                    <DocMarkdownSegment
                      markdown={item.body}
                      seenHeadings={seenHeadings}
                    />
                  ),
                }))}
              />
            );
          case "steps":
            return (
              <DocsStepTimeline
                key={`steps-${idx}`}
                items={block.items}
                seenHeadings={seenHeadings}
              />
            );
          case "markdown":
          default:
            return (
              <DocMarkdownSegment
                key={`md-${idx}`}
                markdown={block.content}
                seenHeadings={seenHeadings}
              />
            );
        }
      })}
    </div>
  );
}
