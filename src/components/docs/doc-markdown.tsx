import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";
import { FlaskConical, FolderKanban, MessageSquare, FileText, Boxes } from "lucide-react";

/**
 * Renders one docs page. Deliberately server-side: the Markdown never ships to
 * the browser, and the typography mirrors the workbench (sky accents, token
 * borders, compact density) instead of a separate docs theme.
 */

function headingId(children: ReactNode): string {
  const text = flatten(children)
    .toLowerCase()
    .replace(/[`*_~]/g, "")
    .replace(/[^\p{Letter}\p{Number}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
  return text || "section";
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

function Heading({
  level,
  children,
}: {
  level: 1 | 2 | 3 | 4;
  children: ReactNode;
}) {
  const id = headingId(children);
  const base = "scroll-mt-24 font-semibold tracking-tight text-foreground";
  const styles = {
    1: "mt-2 mb-4 text-[40px] leading-[1.12]",
    2: "mt-10 mb-4 text-[26px] leading-tight",
    3: "mt-7 mb-2 text-[20px]",
    4: "mt-5 mb-2 text-sm",
  } as const;
  const Tag = `h${level}` as const;
  return (
    <Tag id={id} className={cn(base, styles[level])} style={{ fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif" }}>
      {children}
    </Tag>
  );
}

type DocsCard = { title: string; description: string; href?: string };

function parseCardBlock(block: string): DocsCard[] {
  return block
    .split(/(?=^> \[card\])/gm)
    .filter((chunk) => chunk.trim().startsWith("> [card]"))
    .map((chunk) => {
      const lines = chunk.split("\n");
      const first = (lines.shift() ?? "").replace(/^> \[card\]\s*/, "").trim();
      const linked = first.match(/^\[([^\]]+)\]\(([^)]+)\)/);
      const title = (linked?.[1] ?? first).trim();
      const href = linked?.[2];
      const description = lines
        .map((line) => line.replace(/^>\s?/, "").trim())
        .filter((line) => line && line !== "[card]")
        .join(" ")
        .trim();
      return { title, description, href };
    })
    .filter((card) => card.title);
}

function CardIcon({ title }: { title: string }) {
  const className = "mb-5 h-6 w-6 text-[#7b8a45]";
  if (/project/i.test(title)) return <FolderKanban className={className} strokeWidth={1.6} aria-hidden="true" />;
  if (/task/i.test(title)) return <MessageSquare className={className} strokeWidth={1.6} aria-hidden="true" />;
  if (/skill/i.test(title)) return <FlaskConical className={className} strokeWidth={1.6} aria-hidden="true" />;
  if (/result/i.test(title)) return <FileText className={className} strokeWidth={1.6} aria-hidden="true" />;
  return <Boxes className={className} strokeWidth={1.6} aria-hidden="true" />;
}

function DocsCardGrid({ cards }: { cards: DocsCard[] }) {
  return (
    <div className="my-6 grid gap-4 sm:grid-cols-2">
      {cards.map((card) => {
        const body = (
          <>
            <CardIcon title={card.title} />
            <span className="block text-[16px] font-semibold text-[#1b2115]">{card.title}</span>
            {card.description ? <span className="mt-2 block text-[14px] leading-6 text-[#55584a]">{card.description}</span> : null}
          </>
        );
        const className = "block rounded-xl border border-[#e4e0d3] bg-white p-5 transition-colors hover:border-[#c9d3ae]";
        return card.href ? (
          <a key={card.title} href={card.href} className={className} target={/^https?:/.test(card.href) ? "_blank" : undefined} rel={/^https?:/.test(card.href) ? "noreferrer" : undefined}>
            {body}
          </a>
        ) : (
          <div key={card.title} className={className}>{body}</div>
        );
      })}
    </div>
  );
}

export function DocMarkdown({ markdown }: { markdown: string }) {
  const cardPattern = /^> \[card\][^\n]*(?:\n(?:>.*)?)*/gm;
  const parts: ReactNode[] = [];
  let cursor = 0;
  for (const match of markdown.matchAll(cardPattern)) {
    const index = match.index ?? 0;
    if (index > cursor) {
      parts.push(<DocMarkdownSegment key={`md-${cursor}`} markdown={markdown.slice(cursor, index)} />);
    }
    parts.push(<DocsCardGrid key={`cards-${index}`} cards={parseCardBlock(match[0])} />);
    cursor = index + match[0].length;
  }
  if (cursor < markdown.length) {
    parts.push(<DocMarkdownSegment key={`md-${cursor}`} markdown={markdown.slice(cursor)} />);
  }

  return (
    <div className="text-[16px] leading-7 text-[#3c4035]">
      {parts.length ? parts : <DocMarkdownSegment markdown={markdown} />}
    </div>
  );
}

function DocMarkdownSegment({ markdown }: { markdown: string }) {
  return (
    <Markdown
      remarkPlugins={[remarkGfm]}
      components={{
          h1: ({ children }) => <Heading level={1}>{children}</Heading>,
          h2: ({ children }) => <Heading level={2}>{children}</Heading>,
          h3: ({ children }) => <Heading level={3}>{children}</Heading>,
          h4: ({ children }) => <Heading level={4}>{children}</Heading>,
          h5: ({ children }) => <Heading level={4}>{children}</Heading>,
          h6: ({ children }) => <Heading level={4}>{children}</Heading>,
          p: ({ children }) => <p className="my-3">{children}</p>,
          a: ({ href, children }) => {
            const external = Boolean(href && /^https?:\/\//.test(href));
            return (
              <a
                href={href}
                className="font-medium text-[#6f7a35] underline decoration-[#c8cf9f] underline-offset-2 hover:text-[#4e5b1f]"
                {...(external ? { target: "_blank", rel: "noreferrer" } : {})}
              >
                {children}
              </a>
            );
          },
          ul: ({ children }) => <ul className="my-3 list-disc space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ul>,
          ol: ({ children }) => <ol className="my-3 list-decimal space-y-1.5 pl-5 marker:text-muted-foreground">{children}</ol>,
          li: ({ children }) => <li className="pl-0.5">{children}</li>,
          blockquote: ({ children }) => (
            <blockquote className="my-4 border-l-0 bg-transparent p-0 text-[18px] leading-7 text-[#55584a] [&>p]:my-0">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-8 border-border" />,
          strong: ({ children }) => <strong className="font-semibold text-foreground">{children}</strong>,
          code: ({ className, children, ...rest }: ComponentPropsWithoutRef<"code">) => {
            const isBlock = Boolean(className?.includes("language-"));
            if (isBlock) {
              return (
                <code className={cn("font-mono text-[12.5px] leading-6", className)} {...rest}>
                  {children}
                </code>
              );
            }
            return (
              <code
                className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-[12.5px] text-foreground"
                {...rest}
              >
                {children}
              </code>
            );
          },
          pre: ({ children }) => (
            <pre className="my-4 overflow-x-auto rounded-lg border border-border bg-muted/60 p-3.5">{children}</pre>
          ),
          table: ({ children }) => (
            <div className="my-4 overflow-x-auto rounded-lg border border-border">
              <table className="w-full border-collapse text-sm">{children}</table>
            </div>
          ),
          thead: ({ children }) => <thead className="bg-muted/70 text-left">{children}</thead>,
          th: ({ children }) => (
            <th className="border-b border-border px-3 py-2 font-medium text-foreground">{children}</th>
          ),
          td: ({ children }) => <td className="border-b border-border/70 px-3 py-2 align-top">{children}</td>,
          img: ({ src, alt }) => (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={typeof src === "string" ? src : undefined} alt={alt ?? ""} className="my-4 rounded-lg border border-border" />
          ),
        }}
    >
      {markdown}
    </Markdown>
  );
}
