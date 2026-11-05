"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleHelp,
  Cloud,
  Database,
  ExternalLink,
  FilePlus2,
  FlaskConical,
  FolderUp,
  LayoutDashboard,
  Loader2,
  Paperclip,
  Plug,
  Plus,
  Search,
  Send,
  Shuffle,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { BrandMark } from "@/components/brand/brand-mark";
import { AGENT_SELF_INTRO } from "@/lib/brand";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { uploadFiles } from "@/lib/uploads/client";
import type { ListedFile } from "@/components/workbench/FileUploader";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

/* 复刻 /new：落地页 —— 问候 + 大输入卡 + BioAgent 应用 + Explore capabilities */

const APPS = [
  { id: "mjff", label: "MJFF T2T Parkinson's Atlas" },
  { id: "target-atlas", label: "Target Atlas (beta)" },
];

const CAPABILITIES = [
  {
    id: "survival-and-clinical-outcomes",
    tag: "多组学",
    title: "生存分析与临床结局",
    desc: "Kaplan–Meier 生存曲线、Cox 回归与风险分层。",
    kind: "技能",
  },
  {
    id: "tissue-expression-specificity-safety",
    tag: "药物发现",
    title: "组织表达特异性与安全性",
    desc: "基于 GTEx / HPA 的跨组织表达，评估靶点特异性与在靶安全性。",
    kind: "技能",
  },
  {
    id: "target-prioritization",
    tag: "药物发现",
    title: "靶点优先级排序（scRNA-seq）",
    desc: "结合遗传证据的端到端疾病分析，用于筛选优先靶点。",
    kind: "技能",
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
  /** 「+」菜单 / 文件选择器 / 上传状态 */
  const [plusOpen, setPlusOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadedFiles, setUploadedFiles] = useState<ListedFile[]>([]);
  const [filesLoading, setFilesLoading] = useState(false);
  const [filePickerOpen, setFilePickerOpen] = useState(false);
  const [pickedFiles, setPickedFiles] = useState<Set<string>>(new Set());
  const [attachedFiles, setAttachedFiles] = useState<string[]>([]);
  const plusRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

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
  const greeting = `你好，${name}`;

  useEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(96, Math.min(260, el.scrollHeight))}px`;
  }, [value]);

  useEffect(() => {
    areaRef.current?.focus();
  }, []);

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    folderInputRef.current?.setAttribute("directory", "");
  }, []);

  /** Pull the same project files the right-hand file panel shows. */
  const loadFiles = useCallback(async () => {
    setFilesLoading(true);
    try {
      const res = await fetch("/api/projects", { headers: authHeaders() });
      if (!res.ok) return;
      const data = (await res.json()) as { files?: ListedFile[] };
      setUploadedFiles((data.files || []).filter((f) => f.kind !== "output" && f.kind !== "plot"));
    } catch {
      /* 文件列表加载失败不阻断输入；下次打开再试 */
    } finally {
      setFilesLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    if (!plusOpen) return;
    const onDown = (e: MouseEvent) => {
      if (!plusRef.current?.contains(e.target as Node)) setPlusOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPlusOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [plusOpen]);

  const addAttachedFiles = useCallback((names: string[]) => {
    const clean = names.map((n) => n.trim()).filter(Boolean);
    if (!clean.length) return;
    setAttachedFiles((prev) => [...new Set([...prev, ...clean])]);
    requestAnimationFrame(() => areaRef.current?.focus());
  }, []);

  const handleUpload = useCallback(
    async (list: FileList | File[]) => {
      const files = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
      if (!files.length) return;
      setUploading(true);
      const toastId = toast.loading(`正在上传 ${files.length} 个文件…`);
      try {
        const result = await uploadFiles(files);
        await loadFiles();
        if (result.uploaded.length) {
          addAttachedFiles(result.uploaded.map((f) => f.name));
          toast.success(`已上传 ${result.uploaded.length} 个文件`, { id: toastId });
        }
        if (result.failed.length) {
          toast.error(result.failed.slice(0, 3).map((f) => f.error).join("；"), { id: toastId });
        }
        if (!result.uploaded.length && !result.failed.length) toast.dismiss(toastId);
      } catch (e) {
        toast.error(e instanceof Error ? e.message : "上传失败", { id: toastId });
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (folderInputRef.current) folderInputRef.current.value = "";
      }
    },
    [addAttachedFiles, loadFiles],
  );

  const openFilePicker = useCallback(() => {
    setPlusOpen(false);
    setPickedFiles(new Set());
    setFilePickerOpen(true);
    void loadFiles();
  }, [loadFiles]);

  const togglePicked = useCallback((id: string) => {
    setPickedFiles((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const goTo = useCallback(
    (href: string) => {
      setPlusOpen(false);
      router.push(href);
    },
    [router],
  );

  const send = useCallback(async () => {
    const typed = value.trim();
    if (!typed || sending) return;
    const q = [
      attachedFiles.length ? `[已上传文件] ${attachedFiles.join("、")}` : "",
      typed,
    ].filter(Boolean).join("\n");
    setSending(true);
    try {
      const res = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({ query: q }),
      });
      const data = await res.json();
      if (data?.conversationId) {
        setAttachedFiles([]);
        router.push(`/workbench/t/${encodeURIComponent(data.conversationId)}`);
        return;
      }
      setAttachedFiles([]);
      router.push("/workbench");
    } catch {
      setSending(false);
    }
  }, [attachedFiles, router, sending, value]);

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
                {AGENT_SELF_INTRO}
              </p>
            </div>

            {/* 输入卡 */}
            <div className="relative overflow-visible rounded-2xl border border-border bg-background shadow-lg">
              {attachedFiles.length ? (
                <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                  {attachedFiles.map((name) => (
                    <span
                      key={name}
                      className="inline-flex max-w-full items-center gap-1 rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] text-sky-800 dark:border-sky-800/60 dark:bg-sky-950/40 dark:text-sky-200"
                    >
                      <Paperclip className="h-3 w-3 shrink-0" />
                      <span className="truncate" title={name}>{name}</span>
                      <button
                        type="button"
                        aria-label={`移除 ${name}`}
                        onClick={() => setAttachedFiles((prev) => prev.filter((n) => n !== name))}
                        className="ml-0.5 rounded-full p-0.5 hover:bg-sky-100 dark:hover:bg-sky-900/60"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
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
                  <div ref={plusRef} className="relative">
                    <button
                      type="button"
                      aria-label="添加到消息"
                      aria-expanded={plusOpen}
                      data-testid="new-task-add-trigger"
                      onClick={() => setPlusOpen((v) => !v)}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[open=true]:bg-accent data-[open=true]:text-foreground"
                      data-open={plusOpen}
                    >
                      <Plus className="h-4 w-4" />
                    </button>
                    {plusOpen ? (
                      <div
                        data-testid="new-task-add-menu"
                        className="absolute left-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
                      >
                        <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
                          添加到消息
                        </p>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => {
                            setPlusOpen(false);
                            fileInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50"
                        >
                          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                          上传文件
                        </button>
                        <button
                          type="button"
                          disabled={uploading}
                          onClick={() => {
                            setPlusOpen(false);
                            folderInputRef.current?.click();
                          }}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50"
                        >
                          <FolderUp className="h-4 w-4" />
                          上传文件夹
                        </button>
                        <button
                          type="button"
                          onClick={openFilePicker}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <FilePlus2 className="h-4 w-4" />
                          从已上传文件选择
                        </button>
                        <button
                          type="button"
                          onClick={() => goTo("/workbench/files")}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <Cloud className="h-4 w-4" />
                          从云盘导入
                        </button>
                        <div className="my-1 h-px bg-border" />
                        <button
                          type="button"
                          onClick={() => goTo("/capabilities")}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <Database className="h-4 w-4" />
                          <span className="flex-1">资源</span>
                          <span className="rounded border border-border px-1 py-0.5 font-mono text-[9px] text-muted-foreground">@</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => goTo("/workbench/skills")}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <Sparkles className="h-4 w-4" />
                          <span className="flex-1">技能</span>
                          <span className="rounded border border-border px-1 py-0.5 font-mono text-[9px] text-muted-foreground">+</span>
                        </button>
                        <div className="my-1 h-px bg-border" />
                        <button
                          type="button"
                          onClick={() => goTo("/workbench/settings/connectors")}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <Plug className="h-4 w-4" />
                          <span className="flex-1">连接器</span>
                          <ExternalLink className="h-3 w-3 text-muted-foreground" />
                        </button>
                        <button
                          type="button"
                          onClick={() => goTo("/workbench/settings/integrations")}
                          className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                        >
                          <ExternalLink className="h-4 w-4" />
                          外部集成
                        </button>
                      </div>
                    ) : null}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    data-testid="new-task-file-input"
                    onChange={(e) => {
                      if (e.target.files?.length) void handleUpload(e.target.files);
                    }}
                  />
                  <input
                    ref={folderInputRef}
                    type="file"
                    multiple
                    className="hidden"
                    data-testid="new-task-folder-input"
                    onChange={(e) => {
                      if (e.target.files?.length) void handleUpload(e.target.files);
                    }}
                  />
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
                      onClick={() => router.push(`/workbench/apps/${a.id}`)}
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
                    placeholder="搜索…"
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
                            开始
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
                      onClick={() => router.push("/capabilities")}
                      className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      浏览全部能力
                      <span>→</span>
                    </button>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
      <Dialog open={filePickerOpen} onOpenChange={setFilePickerOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>从已上传文件选择</DialogTitle>
            <DialogDescription>
              选中后会把这些文件作为本轮分析的参考文件；文件仍保留在云盘。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {filesLoading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> 正在读取文件…
              </div>
            ) : uploadedFiles.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                暂无已上传文件，请先使用「上传文件」。
              </p>
            ) : (
              uploadedFiles.map((f) => {
                const checked = pickedFiles.has(f.id);
                return (
                  <label
                    key={f.id}
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md border px-2 py-2 text-xs transition-colors",
                      checked
                        ? "border-sky-300 bg-sky-50 dark:border-sky-800 dark:bg-sky-950/40"
                        : "border-transparent hover:bg-muted/60",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => togglePicked(f.id)}
                      className="h-3.5 w-3.5 accent-sky-600"
                    />
                    <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium text-foreground" title={f.name}>
                        {f.name}
                      </span>
                      <span className="text-[10px] text-muted-foreground">
                        {f.kind}
                        {typeof f.size === "number" ? ` · ${Math.max(1, Math.round(f.size / 1024))} KB` : ""}
                      </span>
                    </span>
                    {checked ? <Check className="h-3.5 w-3.5 shrink-0 text-sky-600" /> : null}
                  </label>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setFilePickerOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              disabled={pickedFiles.size === 0}
              onClick={() => {
                addAttachedFiles(uploadedFiles.filter((f) => pickedFiles.has(f.id)).map((f) => f.name));
                setFilePickerOpen(false);
              }}
            >
              添加 {pickedFiles.size > 0 ? `(${pickedFiles.size})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
