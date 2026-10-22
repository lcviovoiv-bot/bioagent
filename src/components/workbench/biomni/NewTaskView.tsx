"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  ChevronDown,
  CircleHelp,
  FlaskConical,
  LayoutDashboard,
  Plus,
  Search,
  Send,
  Shuffle,
} from "lucide-react";
import { BrandMark } from "@/components/brand/brand-mark";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";

/* 复刻 /new：落地页 —— 问候 + 大输入卡 + BioAgent 应用 + Explore capabilities */

const APPS = [
  { id: "mjff", label: "MJFF T2T Parkinson's Atlas" },
  { id: "target-atlas", label: "Target Atlas (beta)" },
];

const CAPABILITIES = [
  {
    id: "survival-and-clinical-outcomes",
    tag: "Multi-omics",
    title: "Survival & clinical outcomes",
    desc: "Kaplan–Meier, Cox regression, and risk stratification.",
    kind: "Skill",
  },
  {
    id: "tissue-expression-specificity-safety",
    tag: "Drug Discovery",
    title: "Tissue expression specificity & safety",
    desc: "Target expression across tissues (GTEx / HPA) for specificity and on-target safety.",
    kind: "Skill",
  },
  {
    id: "target-prioritization",
    tag: "Drug Discovery",
    title: "Target prioritization (scRNA-seq)",
    desc: "End-to-end disease analysis with genetic evidence to prioritize targets.",
    kind: "Skill",
  },
];

export function NewTaskView({ nickname }: { nickname?: string }) {
  const router = useRouter();
  const [value, setValue] = useState("");
  const [autoMode, setAutoMode] = useState(true);
  const [sending, setSending] = useState(false);
  const [query, setQuery] = useState("");
  const [appRowOpen, setAppRowOpen] = useState(true);
  const [capOpen, setCapOpen] = useState(true);
  const [capSeed, setCapSeed] = useState(0);
  const [nick, setNick] = useState(nickname || "");
  const areaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (nickname) return;
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/auth/me", { headers: authHeaders() });
        if (!res.ok) return;
        const me = await res.json();
        if (alive) setNick(me?.user?.nickname ?? "");
      } catch {
        /* 昵称取不到就用默认称呼 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [nickname]);

  const name = (nick || "").trim() || "C";
  const greeting = `你好，${name.slice(0, 1)}`;

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(96, Math.min(260, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  const send = useCallback(async () => {
    const q = value.trim();
    if (!q || sending) return;
    setSending(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (data?.conversationId) {
        router.push(`/workbench/t/${encodeURIComponent(data.conversationId)}`);
        return;
      }
      router.push("/workbench");
    } catch {
      setSending(false);
    }
  }, [router, sending, value]);

  const filtered = CAPABILITIES.filter((c) => {
    if (!query.trim()) return true;
    const q = query.trim().toLowerCase();
    return (
      c.title.toLowerCase().includes(q) ||
      c.desc.toLowerCase().includes(q) ||
      c.tag.toLowerCase().includes(q)
    );
  });
  const rotated = capSeed === 0 ? filtered : [...filtered].sort(() => Math.random() - 0.5);

  return (
    <div className="flex h-full flex-col">
      {/* 面包屑占位（实测 opacity-0，视觉上不出现） */}
      <div className="pointer-events-none flex flex-shrink-0 items-center gap-2 px-4 pb-4 pt-5 opacity-0">
        <span className="text-xl font-normal">快速任务</span>
      </div>

      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        <div className="flex flex-1 flex-col overflow-y-auto px-6">
          <div className="mx-auto w-full max-w-3xl space-y-4 pt-[5vh]">
            {/* 问候 */}
            <div className="text-left">
              <div className="mb-2 flex items-center gap-3">
                <BrandMark size={30} />
                <h1 className="text-3xl font-bold">{greeting}</h1>
              </div>
              <p className="mb-3 text-base text-muted-foreground">
                我是智生，您的虚拟研究协作者——专为推理、计算和迭代而设计。
              </p>
            </div>

            {/* 输入卡 */}
            <div className="relative overflow-hidden rounded-2xl border border-border bg-background shadow-lg">
              <div className="relative w-full">
                {!value && (
                  <div className="pointer-events-none absolute left-4 top-4 text-base text-muted-foreground">
                    今天我能帮您处理什么生物医学任务？
                  </div>
                )}
                <textarea
                  ref={areaRef}
                  value={value}
                  onChange={(e) => setValue(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.shiftKey) {
                      e.preventDefault();
                      void send();
                    }
                  }}
                  className="w-full resize-none overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-4 pb-2 pt-4 text-base leading-normal outline-none"
                  style={{ minHeight: 96 }}
                />
              </div>

              <div className="flex items-center justify-between gap-3 px-3 pb-3">
                <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    aria-label="添加到消息"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <Plus className="h-4 w-4" />
                  </button>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoMode}
                      aria-label="自动"
                      onClick={() => setAutoMode((v) => !v)}
                      className={cn(
                        "relative inline-flex h-4 w-7 shrink-0 cursor-pointer items-center rounded-full border-2 border-transparent transition-colors",
                        autoMode ? "bg-primary" : "bg-input",
                      )}
                    >
                      <span
                        className={cn(
                          "pointer-events-none block h-3 w-3 rounded-full bg-background shadow-sm transition-transform",
                          autoMode ? "translate-x-3" : "translate-x-0",
                        )}
                      />
                    </button>
                    <span className="text-sm text-muted-foreground">自动</span>
                    <span
                      title="自动回答澄清问题并批准计划审核。"
                      className="inline-flex h-4 w-4 cursor-pointer items-center justify-center text-muted-foreground/70 hover:text-muted-foreground"
                    >
                      <CircleHelp className="h-3.5 w-3.5" />
                    </span>
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  <button
                    type="button"
                    className="flex h-7 items-center gap-1 rounded-md px-2.5 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    <span className="truncate">标准</span>
                    <ChevronDown className="h-3.5 w-3.5 shrink-0" />
                  </button>
                  <button
                    type="button"
                    aria-label="发送"
                    disabled={sending || !value.trim()}
                    onClick={() => void send()}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Send className="h-4 w-4 stroke-[3]" />
                  </button>
                </div>
              </div>
            </div>

            <div className="flex justify-end">
              <button type="button" className="text-xs text-muted-foreground">
                我在
                <span className="text-foreground underline decoration-dotted underline-offset-4">
                  自动扩展的机器
                </span>
                上运行您的分析。
              </button>
            </div>

            {/* BioAgent 应用 */}
            <section className="space-y-2.5">
              <div className="flex min-h-8 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setAppRowOpen((v) => !v)}
                  className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", !appRowOpen && "-rotate-90")}
                  />
                  <LayoutDashboard className="h-3.5 w-3.5" />
                  BioAgent 应用
                </button>
              </div>

              {appRowOpen && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {APPS.map((a) => (
                    <button
                      key={a.id}
                      type="button"
                      aria-label={a.label}
                      className="flex items-center gap-2.5 rounded-lg border border-border/50 bg-background px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
                    >
                      <span className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-md bg-muted">
                        <LayoutDashboard className="h-[15px] w-[15px] text-muted-foreground" />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12.5px] font-semibold text-foreground">
                          {a.label}
                        </span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </section>

            {/* Explore capabilities */}
            <div className="space-y-3 pt-2">
              <div className="flex min-h-8 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCapOpen((v) => !v)}
                  className="flex items-center gap-1.5 font-mono text-[11px] uppercase tracking-widest text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown
                    className={cn("h-3 w-3 transition-transform", !capOpen && "-rotate-90")}
                  />
                  探索 BioAgent 能力
                </button>
                <div className="relative ml-auto w-full max-w-[180px]">
                  <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
                  <input
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search…"
                    aria-label="搜索功能"
                    className="w-full rounded-full border border-border/60 bg-background py-1.5 pl-8 pr-7 text-xs outline-none transition-colors focus:border-border"
                  />
                </div>
                <button
                  type="button"
                  aria-label="随机"
                  onClick={() => setCapSeed((n) => n + 1)}
                  className="flex h-7 w-7 flex-none items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                >
                  <Shuffle className="h-3.5 w-3.5" />
                </button>
              </div>

              {capOpen && (
                <>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                    {rotated.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        className="group flex min-h-[112px] flex-col gap-1.5 rounded-lg border border-border/50 bg-background p-3.5 text-left transition-colors hover:bg-muted/50"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[9.5px] uppercase tracking-wider text-muted-foreground">
                            {c.tag}
                          </span>
                        </div>
                        <span className="line-clamp-2 text-sm font-semibold leading-tight">
                          {c.title}
                        </span>
                        <p className="line-clamp-2 text-xs leading-snug text-muted-foreground">
                          {c.desc}
                        </p>
                        <div className="mt-auto flex h-5 items-center justify-between gap-2">
                          <span className="flex items-center gap-1 text-xs font-medium text-foreground">
                            Start
                            <ArrowUpRight className="h-3.5 w-3.5 text-muted-foreground transition-colors group-hover:text-foreground" />
                          </span>
                          <span className="inline-flex max-w-[55%] flex-none items-center gap-1 rounded-full border border-border bg-muted/50 px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                            <FlaskConical className="h-2.5 w-2.5 flex-none" />
                            <span className="truncate">{c.kind}</span>
                          </span>
                        </div>
                      </button>
                    ))}
                  </div>

                  <div className="text-right">
                    <button
                      type="button"
                      onClick={() => router.push("/workbench/skills")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      Browse all capabilities
                      <span>→</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
