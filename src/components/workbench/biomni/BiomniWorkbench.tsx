"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import type { Components } from "react-markdown";
import { useRouter } from "next/navigation";
import {
  Copy,
  GitFork,
  RefreshCw,
  Search,
  ThumbsDown,
  ThumbsUp,
  X,
} from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { ChatTopbar, Composer, SectionBar } from "@/components/workbench/biomni/shell";
import {
  LAYOUT_PANELS,
  LayoutMenu,
  ModelPicker,
  ShareDialog,
  type LayoutPanelKey,
  type ModelTier,
} from "@/components/workbench/biomni/overlays";
import type { AnchorBox } from "@/components/workbench/biomni/shell";

/* ---------------------------------------------------------------- *
 * Markdown 映射 —— 逐个元素对齐存档里的 class
 * （存档用 tailwind typography 的 prose，本工程未装该插件，
 *   所以按同名字号/间距显式还原）
 * ---------------------------------------------------------------- */

export const mdComponents: Components = {
  h1: ({ children }) => (
    <h1 className="mb-4 mt-6 break-words text-2xl font-bold first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mb-3 mt-5 break-words text-xl font-normal [&_strong]:font-normal">{children}</h2>
  ),
  h3: ({ children }) => <h3 className="mb-2 mt-4 break-words text-base font-semibold">{children}</h3>,
  p: ({ children }) => (
    <p className="mb-3 break-words leading-relaxed last:mb-0 [overflow-wrap:anywhere]">{children}</p>
  ),
  ul: ({ children }) => (
    <ul className="mb-3 ml-5 list-outside list-disc space-y-1 last:mb-0">{children}</ul>
  ),
  ol: ({ children }) => (
    <ol className="mb-3 ml-5 list-outside list-decimal space-y-1 last:mb-0">{children}</ol>
  ),
  li: ({ children }) => (
    <li className="break-words leading-normal [overflow-wrap:anywhere]">{children}</li>
  ),
  strong: ({ children }) => <strong className="break-words font-semibold">{children}</strong>,
  code: ({ className, children }) => {
    const isBlock = typeof className === "string" && className.includes("language-");
    if (isBlock) {
      return (
        <code className="block break-words whitespace-pre-wrap px-4 py-3 pr-10 font-mono text-xs text-foreground">
          {children}
        </code>
      );
    }
    return (
      <code className="break-words rounded bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground">
        {children}
      </code>
    );
  },
  pre: ({ children }) => (
    <div className="my-4 w-full">
      <div className="relative overflow-hidden rounded-md bg-muted">
        <div className="absolute right-2 top-2 z-10">
          <button
            type="button"
            aria-label="复制"
            className="rounded p-1 transition-colors hover:bg-muted/50"
          >
            <Copy className="h-4 w-4 text-muted-foreground" />
          </button>
        </div>
        <pre className="m-0 overflow-hidden whitespace-pre-wrap break-words bg-transparent p-0 font-mono text-xs text-foreground">
          {children}
        </pre>
      </div>
    </div>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="text-[var(--link)] underline underline-offset-2 hover:text-[var(--link-hover)]"
    >
      {children}
    </a>
  ),
  hr: () => <hr className="my-4 border-border" />,
  table: ({ children }) => (
    <div className="my-4 w-full overflow-x-auto">
      <table className="w-full border-collapse text-sm">{children}</table>
    </div>
  ),
  th: ({ children }) => (
    <th className="border border-border px-2 py-1 text-left font-medium">{children}</th>
  ),
  td: ({ children }) => <td className="border border-border px-2 py-1">{children}</td>,
};

type ChatMessage = {
  id: string;
  role: string;
  content: string;
  cards?: unknown[];
};

const TIPS = [
  "BioAgent 在云端运行——可以随时切换任务或关闭页面，工作不会中断",
  "多步骤任务会自动拆成待办项，右侧面板可实时跟踪",
  "把数据集拖进云盘，对话里就能直接引用",
];


/** 各分区的空态文案，取自平台 i18n（taskView 段）原文。 */
const PANEL_EMPTY: Record<LayoutPanelKey, { title: string; hint: string }> = {
  todo: { title: "暂无待办列表", hint: "多步骤任务会显示待办项" },
  results: { title: "暂无结果", hint: "文件将显示在此处" },
  compute: { title: "暂无计算资源", hint: "启动代码执行后会显示机器与后台进程" },
  notes: { title: "暂无笔记", hint: "为此会话添加笔记（支持 Markdown）" },
  hpc: { title: "暂无HPC作业", hint: "提交后作业将显示在此处" },
};

export function ChatView({
  conversationId,
  taskTitle,
}: {
  conversationId: string;
  taskTitle: string;
}) {
  const router = useRouter();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [autoMode, setAutoMode] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const [shareOpen, setShareOpen] = useState(false);
  const [tipIndex, setTipIndex] = useState(0);
  const [title, setTitle] = useState(taskTitle);

  // 模型档位 + 布局面板显隐（对应顶栏「布局」与输入卡「标准」）
  const [modelTier, setModelTier] = useState<ModelTier>("standard");
  const [modelAnchor, setModelAnchor] = useState<AnchorBox | null>(null);
  const [layoutAnchor, setLayoutAnchor] = useState<AnchorBox | null>(null);
  const [panels, setPanels] = useState<Record<LayoutPanelKey, boolean>>({
    todo: true,
    results: true,
    compute: false,
    notes: false,
    hpc: false,
  });
  const openPanels = LAYOUT_PANELS.filter((p) => panels[p.key]);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  // 顶栏标题：优先用调用方给的，否则从任务列表里按 conversationId 找
  useEffect(() => {
    if (taskTitle) {
      setTitle(taskTitle);
      return;
    }
    let alive = true;
    void (async () => {
      try {
        const res = await fetch("/api/conversations", { headers: authHeaders() });
        if (!res.ok) return;
        const data = await res.json();
        const hit = (data.tasks || []).find(
          (t: { conversationId: string; title: string }) => t.conversationId === conversationId,
        );
        if (alive && hit?.title) setTitle(hit.title);
      } catch {
        /* 标题取不到就留空 */
      }
    })();
    return () => {
      alive = false;
    };
  }, [conversationId, taskTitle]);

  const loadMessages = useCallback(async (id: string) => {
    if (!id) return;
    try {
      const res = await fetch(`/api/chat?conversationId=${encodeURIComponent(id)}`, {
        headers: authHeaders(),
      });
      if (!res.ok) return;
      const data = await res.json();
      setMessages(data.messages || []);
    } catch {
      /* 读取失败就先显示空流 */
    }
  }, []);

  useEffect(() => {
    setMessages([]);
    void loadMessages(conversationId);
  }, [conversationId, loadMessages]);

  useEffect(() => {
    const timer = window.setInterval(() => setTipIndex((i) => (i + 1) % TIPS.length), 9000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (!sending) return;
    const timer = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [sending]);

  useEffect(() => {
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, sending]);

  const send = useCallback(async () => {
    const query = input.trim();
    if (!query || sending) return;
    setInput("");
    setSending(true);
    setElapsed(0);
    setMessages((prev) => [...prev, { id: `local-${Date.now()}`, role: "user", content: query }]);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ query, conversationId }),
      });
      const data = await res.json();
      if (typeof data?.answer === "string") {
        setMessages((prev) => [
          ...prev,
          { id: `local-a-${Date.now()}`, role: "assistant", content: data.answer },
        ]);
      } else {
        await loadMessages(conversationId);
      }
    } catch {
      setMessages((prev) => [
        ...prev,
        { id: `local-e-${Date.now()}`, role: "assistant", content: "请求失败，请稍后重试。" },
      ]);
    } finally {
      setSending(false);
    }
  }, [conversationId, input, loadMessages, sending]);

  const runtimeLabel = useMemo(() => {
    if (!sending) return "0s";
    const m = Math.floor(elapsed / 60);
    const s = elapsed % 60;
    return m > 0 ? `${m}m ${s}s` : `${s}s`;
  }, [elapsed, sending]);

  return (
    <>
      <ChatTopbar
        projectName="快速任务"
        taskTitle={title || "任务"}
        runtimeLabel={runtimeLabel}
        onShare={() => setShareOpen(true)}
        onLayout={setLayoutAnchor}
      />

      <div className="relative flex min-h-0 flex-1">
        <div className="relative flex min-w-0 flex-1 flex-col">
          <div
            ref={scrollRef}
            className="min-h-0 flex-1 overflow-y-auto [&::-webkit-scrollbar]:w-4 [&::-webkit-scrollbar-track]:bg-transparent"
          >
            <div className="space-y-4 px-8 p-4 pt-6">
              {messages.length === 0 && !sending ? (
                <div className="flex flex-col items-center justify-center py-24 text-center text-muted-foreground">
                  <div className="mb-4 flex h-16 w-16 items-center justify-center rounded-2xl bg-primary/20">
                    <Search className="h-7 w-7 text-foreground/60" />
                  </div>
                  <p className="text-lg font-medium text-foreground">
                    BioAgent 能帮你做什么？
                  </p>
                  <p className="mt-1 text-sm">描述你的分析目标，或把数据集上传到云盘后直接引用。</p>
                </div>
              ) : (
                messages.map((m) => <MessageRow key={m.id} message={m} />)
              )}

              {sending && (
                <div className="w-full">
                  <div className="flex items-start justify-start">
                    <div className="w-full rounded-lg p-3">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-primary" />
                        正在分析…
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>

          <Composer
            value={input}
            onChange={setInput}
            onSend={() => void send()}
            disabled={sending || !input.trim()}
            autoMode={autoMode}
            onAutoModeChange={setAutoMode}
            model={modelTier === "max" ? "Max" : "标准"}
            onModelChange={setModelAnchor}
            tip={TIPS[tipIndex]}
          />
        </div>

        {openPanels.length > 0 && (
          <div className="hidden w-[300px] shrink-0 flex-col overflow-hidden border-l border-border bg-background lg:flex">
            {openPanels.map((p) => (
              <div key={p.key} className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <SectionBar
                  title={p.label}
                  right={
                    <button
                      type="button"
                      aria-label={`隐藏${p.label}`}
                      onClick={() => setPanels((v) => ({ ...v, [p.key]: false }))}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  }
                />
                <div className="min-h-0 flex-1 overflow-y-auto p-4 text-center text-xs text-muted-foreground">
                  <p>{PANEL_EMPTY[p.key].title}</p>
                  <p className="mt-1 text-muted-foreground/70">{PANEL_EMPTY[p.key].hint}</p>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <ShareDialog open={shareOpen} onClose={() => setShareOpen(false)} title={title || "任务"} />

      {layoutAnchor && (
        <LayoutMenu
          anchor={layoutAnchor}
          visible={panels}
          onToggle={(k) => setPanels((v) => ({ ...v, [k]: !v[k] }))}
          onClose={() => setLayoutAnchor(null)}
        />
      )}

      {modelAnchor && (
        <ModelPicker
          anchor={modelAnchor}
          value={modelTier}
          onChange={setModelTier}
          onClose={() => setModelAnchor(null)}
          onOpenSettings={() => router.push("/workbench/settings")}
        />
      )}
    </>
  );
}


/* ---------------------------------------------------------------- *
 * 单条消息 —— 严格对齐存档两种气泡
 * ---------------------------------------------------------------- */

function MessageRow({ message }: { message: ChatMessage }) {
  const isUser = message.role === "user";

  if (isUser) {
    return (
      <div className="group w-full">
        <div className="flex items-start justify-end">
          <div className="max-w-[70%] rounded-lg bg-sidebar p-3 text-foreground">
            <div className="min-w-0 break-words text-foreground [word-break:break-word]">
              <div className="max-w-full break-words">
                <p className="mb-3 whitespace-pre-wrap leading-relaxed last:mb-0 [overflow-wrap:anywhere]">
                  {message.content}
                </p>
              </div>
            </div>
          </div>
        </div>
        <div className="mt-1 flex items-center justify-end gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          <button
            type="button"
            aria-label="重试"
            className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </button>
          <button type="button" aria-label="复制" className="rounded p-1 transition-colors hover:bg-muted/50">
            <Copy className="h-3 w-3 text-muted-foreground" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-start justify-start">
        <div className="w-full rounded-lg p-3">
          <div className="min-w-0 break-words text-foreground [word-break:break-word]">
            <div className="max-w-full break-words [overflow-wrap:anywhere]">
              <ReactMarkdown components={mdComponents}>{message.content}</ReactMarkdown>
            </div>
          </div>

          <div className="mt-2 flex items-center justify-end">
            <div className="flex items-center gap-1">
              <button
                type="button"
                aria-label="赞"
                className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-accent"
              >
                <ThumbsUp className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                aria-label="踩"
                className="cursor-pointer rounded p-1 text-muted-foreground transition-colors hover:bg-accent"
              >
                <ThumbsDown className="h-3.5 w-3.5" />
              </button>
              <button type="button" aria-label="复制" className="rounded p-1 transition-colors hover:bg-muted/50">
                <Copy className="h-3 w-3 text-muted-foreground" />
              </button>
              <div className="mx-1.5 h-4 w-px bg-border/50" />
              <button
                type="button"
                className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <GitFork className="h-3.5 w-3.5 shrink-0" />
                从此处新建任务
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
