import type { ComponentPropsWithoutRef, ReactNode } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { cn } from "@/lib/utils";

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
    1: "mt-2 mb-4 text-2xl",
    2: "mt-9 mb-3 border-b border-border pb-2 text-lg",
    3: "mt-7 mb-2 text-base",
    4: "mt-5 mb-2 text-sm",
  } as const;
  const Tag = `h${level}` as const;
  return (
    <Tag id={id} className={cn(base, styles[level])}>
      {children}
    </Tag>
  );
}

export function DocMarkdown({ markdown }: { markdown: string }) {
  return (
    <div className="text-[15px] leading-7 text-foreground/90">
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
                className="font-medium text-emerald-700 underline decoration-emerald-300 underline-offset-2 hover:text-emerald-800 dark:text-emerald-400 dark:decoration-emerald-700 dark:hover:text-emerald-300"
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
            <blockquote className="my-4 rounded-r-lg border-l-2 border-emerald-400 bg-emerald-50/60 py-1 pl-4 pr-3 text-muted-foreground dark:border-emerald-500/60 dark:bg-emerald-500/5">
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
    </div>
  );
}
