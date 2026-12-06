"use client";

import { useContext, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  EllipsisVertical,
  FileSpreadsheet,
  Folder,
  FileText,
  GripVertical,
  LayoutGrid,
  List,
  Maximize2,
  Plus,
  RefreshCw,
  Search,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { decodeTable } from "@/lib/data/table-decode";
import { useI18n } from "@/lib/i18n";
import { authHeaders } from "@/lib/client-auth";
import { currentLoginHref } from "@/lib/auth/next-path";
import { ProjectNameContext, useDragWidth } from "@/components/workbench/biomni/shell";
import { useWorkbenchProjectId } from "../project-context";
import { describeDuplicates, uploadFiles } from "@/lib/uploads/client";
import { apiFilesHref } from "@/lib/workbench/run-results";

/* 复刻 /files（云盘）：顶栏 + 过滤条 + 表格 + 可拖拽的预览面板 */

type DriveFile = {
  id: string;
  kind?: string;
  name: string;
  relPath?: string;
  mime?: string;
  size?: number;
  sizeBytes?: string;
  /** `exact` = stored bytes are the upload; `generated` = produced by a run; `""` = legacy upload. */
  byteFidelity?: string;
  createdAt?: string;
};

export function FilesView() {
  const { locale } = useI18n();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const projectId = useWorkbenchProjectId();
  const projectName = useContext(ProjectNameContext);
  const publishedView = searchParams.get("view") === "published";
  const requestedPreview = searchParams.get("previewFile");
  /** 跨项目搜索的命中带 `projectId` 跳进来：云盘切到该项目而不是默认项目。 */
  const driveProjectId = searchParams.get("projectId") ?? "";
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [userId, setUserId] = useState("");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState<string>("");
  const [preview, setPreview] = useState<DriveFile | null>(null);
  const [fullScreen, setFullScreen] = useState(false);
  const [view, setView] = useState<"list" | "grid">("list");
  const [sortDesc, setSortDesc] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  /** 内容与云盘已有文件相同：说明这次没有新增条目、只是把原文件顶到最前。 */
  const [uploadNotice, setUploadNotice] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "table" | "image" | "other">("all");
  const [typeOpen, setTypeOpen] = useState(false);
  const [menuFile, setMenuFile] = useState<string | null>(null);
  // 逐文件分享（对齐上游 artifact-shares）：菜单点一下就建分享并把 /f/<id> 复制到剪贴板。
  const [shareLink, setShareLink] = useState<string | null>(null);
  /** 工作区能否分享：个人工作区下上游整块不渲染，我方同样把菜单项藏起来。 */
  const [sharingEnabled, setSharingEnabled] = useState(false);
  /**
   * 结果行「在轨迹中查看来源」（对齐上游 `View source in trace`）：锚点是产出该文件的
   * 那条助手消息，展开的是该消息的 tool 级步骤。上游就地展开，我方用同一个面板
   * 展示步骤并给「打开任务」，因为消息区没有 message 级锚点。
   */
  const [provenance, setProvenance] = useState<{
    fileId: string;
    name: string;
    taskName: string | null;
    conversationId: string | null;
    messageId: string | null;
    steps: Array<{ round: number; name: string; title: string; durationMs: number | null; isError: boolean }>;
  } | null>(null);
  const [folderOpen, setFolderOpen] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [folderError, setFolderError] = useState("");
  /** 目录重命名（对齐上游 folders/rename）：复用新建目录的对话框样式。 */
  const [renameTarget, setRenameTarget] = useState<DriveFile | null>(null);
  const [renameName, setRenameName] = useState("");
  const [renameError, setRenameError] = useState("");
  /** 当前云盘实际对应的项目 id（来自 /api/projects 的 project 字段）；目录重命名要发相对项目根的路径。 */
  const [resolvedProjectId, setResolvedProjectId] = useState("");
  // 当前目录存在 URL（?folder=）里：刷新/返回都还停在同一个目录。
  const folderId = searchParams.get("folder");
  const currentFolder = files.find(file => file.kind === "folder" && file.id === folderId) ?? null;
  function setCurrentFolder(folder: DriveFile | null) {
    const params = new URLSearchParams(searchParams.toString());
    if (folder) params.set("folder", folder.id);
    else params.delete("folder");
    params.delete("previewFile");
    setPreview(null);
    router.push(pathname + "?" + params.toString(), { scroll: false });
  }
  const [previewMiss, setPreviewMiss] = useState("");
  /** 预览面板里 CSV/TSV 的“首行作表头”开关，与 Biomni 预览一致，默认开启 */
  const [headerRow, setHeaderRow] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const pane = useDragWidth(500, 300, 1100);

  /**
   * 预览状态与 URL 双向同步：Biomni 的云盘预览是 `?previewFile=<name>` 深链，
   * 点小眼睛/菜单预览/双击文件都要把地址栏改成可分享的文件详情 URL。
   */
  const syncPreviewParam = useCallback(
    (name: string | null) => {
      const params = new URLSearchParams(searchParams.toString());
      if (name) {
        if (!params.has("drive")) params.set("drive", "project-drive");
        params.set("previewFile", name);
      } else {
        params.delete("previewFile");
      }
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    },
    [pathname, router, searchParams],
  );

  const openPreview = useCallback(
    (file: DriveFile) => {
      setPreviewMiss("");
      setHeaderRow(true);
      setPreview(file);
      syncPreviewParam(file.name);
    },
    [syncPreviewParam],
  );

  const closePreview = useCallback(() => {
    setPreview(null);
    setFullScreen(false);
    setPreviewMiss("");
    syncPreviewParam(null);
  }, [syncPreviewParam]);

  const load = useCallback(async () => {
    try {
      // 深链的 ?projectId= 优先，其次才是工作台当前项目。
      const targetProjectId = driveProjectId || projectId;
      const projectsHref = targetProjectId
        ? `/api/projects?projectId=${encodeURIComponent(targetProjectId)}`
        : "/api/projects";
      const [meRes, projRes] = await Promise.all([
        fetch("/api/auth/me", { headers: authHeaders() }),
        fetch(projectsHref, { headers: authHeaders() }),
      ]);
      if (meRes.status === 401) {
        // 401 兜底必须带 next：云盘的 ?projectId= / ?previewFile= 是深链，
        // 登录后回到纯首页等于把用户正在看的那份文件弄丢。
        router.replace(currentLoginHref());
        return;
      }
      if (meRes.ok) {
        const me = await meRes.json();
        setUserId(me?.user?.id ?? "");
      }
      if (projRes.ok) {
        const data = await projRes.json();
        setFiles(data.files || []);
        setResolvedProjectId(data?.project?.id ?? "");
      }
    } catch {
      /* 保持空列表 */
    } finally {
      setLoading(false);
    }
  }, [driveProjectId, projectId, router]);

  useEffect(() => {
    void load();
  }, [load]);

  // 分享能力随工作区走：个人工作区下上游整块不渲染分享入口，我方同样把
  // 菜单项藏起来，而不是点下去才吃 403。
  useEffect(() => {
    let alive = true;
    fetch("/api/artifact-shares", { headers: authHeaders() })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { capability?: { enabled?: boolean } } | null) => {
        if (alive && body?.capability?.enabled) setSharingEnabled(true);
      })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);

  // URL → 预览状态：Biomni 的预览是深链驱动，`previewFile` 变化（含从云盘栏
  // 反复点不同的眼睛）都要重新打开对应文件；关闭预览会把参数清掉。
  useEffect(() => {
    if (!requestedPreview) {
      setPreview((current) => (current ? null : current));
      return;
    }
    if (!files.length) return;
    const match = files.find((file) => file.name === requestedPreview || file.relPath?.endsWith("/" + requestedPreview));
    if (match) {
      setPreviewMiss("");
      setPreview(match);
    } else {
      setPreviewMiss(`未找到文件「${requestedPreview}」，可能已被删除或不在当前云盘。`);
    }
  }, [files, requestedPreview]);

  const handleFiles = useCallback(
    async (list: FileList | File[]) => {
      const candidates = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
      if (!candidates.length) {
        setUploadError("未选中可上传文件");
        return;
      }
      setUploading(true);
      setUploadError("");
      setUploadNotice("");
      try {
        const result = await uploadFiles(candidates, { projectId, folderId: folderId ?? undefined });
        if (result.uploaded.length) {
          setUploadError("");
          setUploadNotice(describeDuplicates(result.uploaded));
          await load();
        }
        if (result.failed.length) {
          setUploadError(result.failed.slice(0, 3).map((f) => `${f.name}：${f.error}`).join("；"));
        }
      } finally {
        setUploading(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [load, folderId, projectId],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = files.filter((f) => {
      const path = f.relPath || "";
      const parent = path.slice(0, path.lastIndexOf("/"));
      if (currentFolder) {
        const legacyParent = currentFolder.relPath?.split("/folders/")[0] + "/folders/" + currentFolder.id;
        if (parent !== currentFolder.relPath && parent !== legacyParent) return false;
      } else if (parent.includes("/folders/") || (f.kind !== "folder" && parent.endsWith("/folders"))) {
        return false;
      }
      if (!(!q || f.name.toLowerCase().includes(q))) return false;
      const lower = f.name.toLowerCase();
      if (typeFilter === "table") return /\.(csv|tsv|txt|xlsx?)$/.test(lower);
      if (typeFilter === "image") return /\.(png|jpe?g|webp|gif|svg)$/.test(lower);
      if (typeFilter === "other") return !/\.(csv|tsv|txt|xlsx?|png|jpe?g|webp|gif|svg)$/.test(lower);
      return true;
    });
    return [...list].sort((a, b) => {
      const at = new Date(a.createdAt || 0).getTime();
      const bt = new Date(b.createdAt || 0).getTime();
      return sortDesc ? bt - at : at - bt;
    });
  }, [currentFolder, files, query, sortDesc, typeFilter]);

  // ProjectFile.relPath already starts with userId; the canonical URL is built
  // from it directly (never user + relPath, which 404s on the download route).
  const previewUrl = preview ? apiFilesHref(userId, preview.relPath || preview.name) || "" : "";

  if (publishedView) {
    return <PublishedResultsView loading={loading} />;
  }

  return (
    <div className="flex h-full flex-col overflow-hidden">
      <div className="flex h-full flex-1 flex-col">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          disabled={uploading}
          onChange={(e) => {
            if (e.target.files?.length) void handleFiles(e.target.files);
          }}
        />
        <div className="flex h-14 items-center justify-between border-b bg-background px-4">
          <div className="flex min-w-0 flex-1 items-center gap-1">
            <button
              type="button"
              onClick={() => router.push(projectId ? "/projects/" + encodeURIComponent(projectId) : "/new")}
              className="flex-shrink-0 text-sm font-medium transition-colors hover:text-[var(--primary-text)]"
            >
              {projectName ?? (locale === "en" ? "Quick Tasks" : "快捷任务")}
            </button>
            {currentFolder ? (
              <button type="button" onClick={() => setCurrentFolder(null)} className="ml-2 inline-flex min-w-0 items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
                <ArrowLeft className="h-3.5 w-3.5" />
                <span className="truncate">{currentFolder.name}</span>
              </button>
            ) : null}
          </div>
        </div>

        {shareLink ? (
          <div className="flex items-center gap-3 border-b bg-primary/5 px-4 py-2 text-xs">
            <span className="shrink-0 text-muted-foreground">{locale === "en" ? "Share link (workspace):" : "分享链接（同组织可见）："}</span>
            <a className="min-w-0 flex-1 truncate font-mono text-[11px] text-[var(--primary-text)] hover:underline" href={shareLink} target="_blank" rel="noreferrer">{shareLink}</a>
            <button type="button" onClick={() => setShareLink(null)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent" aria-label={locale === "en" ? "Dismiss" : "关闭"}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ) : null}

        {provenance ? (
          <div className="border-b bg-muted/30 px-4 py-2 text-xs">
            <div className="flex items-center gap-3">
              <span className="shrink-0 font-medium text-foreground">{locale === "en" ? "Source in trace:" : "轨迹来源："}</span>
              <span className="min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground">{provenance.name}</span>
              {provenance.conversationId ? (
                <a
                  className="shrink-0 text-[11px] text-[var(--primary-text)] hover:underline"
                  href={`/workbench/t/${encodeURIComponent(provenance.conversationId)}`}
                >
                  {provenance.taskName || (locale === "en" ? "Open task" : "打开任务")}
                </a>
              ) : null}
              <button type="button" onClick={() => setProvenance(null)} className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-accent" aria-label={locale === "en" ? "Dismiss" : "关闭"}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {provenance.steps.length ? (
              <ol className="mt-1.5 space-y-0.5 pl-1">
                {provenance.steps.map((step, index) => (
                  <li key={`${step.round}-${step.name}-${index}`} className="flex items-center gap-2 text-[11px]">
                    <span className="w-8 shrink-0 text-muted-foreground">#{step.round}</span>
                    <span className={cn("min-w-0 flex-1 truncate", step.isError ? "text-destructive" : "text-foreground")}>{step.title}</span>
                    {step.durationMs !== null ? <span className="shrink-0 text-muted-foreground">{step.durationMs}ms</span> : null}
                  </li>
                ))}
              </ol>
            ) : (
              <p className="mt-1 text-[11px] text-muted-foreground">
                {provenance.messageId
                  ? locale === "en" ? "This turn recorded no tool steps." : "该轮没有记录 tool 步骤。"
                  : locale === "en" ? "No producing message found (imported or pruned file)." : "未找到产出该文件的消息（导入或被清理的文件）。"}
              </p>
            )}
          </div>
        ) : null}

        <div className="flex h-14 items-center justify-between border-b bg-muted/20 px-4">
          <div className="flex items-center gap-3">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={locale === "en" ? "Search files..." : "搜索文件…"}
                className="flex h-10 w-full min-w-[240px] max-w-[500px] rounded-md border border-muted bg-background py-2 pl-9 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={typeOpen}
                onClick={() => setTypeOpen((open) => !open)}
                className="inline-flex h-10 items-center justify-center gap-2 rounded-md px-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                {locale === "en"
                  ? typeFilter === "all"
                    ? "Type"
                    : typeFilter === "table"
                      ? "Tables"
                      : typeFilter === "image"
                        ? "Images"
                        : "Other"
                  : typeFilter === "all"
                    ? "类型"
                    : typeFilter === "table"
                      ? "表格"
                      : typeFilter === "image"
                        ? "图片"
                        : "其他"}
                <ChevronDown className="ml-1 h-3 w-3" />
              </button>
              {typeOpen ? (
                <div role="menu" className="absolute left-0 top-full z-20 mt-1 w-44 rounded-lg border border-border bg-popover p-1 shadow-xl">
                  {([["all", "All types"], ["table", "Tables"], ["image", "Images"], ["other", "Other"]] as const).map(([value, label]) => (
                    <button key={value} type="button" role="menuitemradio" aria-checked={typeFilter === value} onClick={() => { setTypeFilter(value); setTypeOpen(false); }} className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">
                      {label}
                      {typeFilter === value ? <span aria-hidden="true">✓</span> : null}
                    </button>
                  ))}
                </div>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void load()}
              aria-label="刷新"
              className="inline-flex h-10 w-10 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <RefreshCw className="h-4 w-4" />
            </button>
            <div className="flex items-center">
              <button
                type="button"
                onClick={() => setView("grid")}
                aria-label="网格视图"
                className={cn(
                  "inline-flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:bg-accent",
                  view === "grid" ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setView("list")}
                aria-label="列表视图"
                className={cn(
                  "inline-flex h-10 w-10 items-center justify-center rounded-md transition-colors hover:bg-accent",
                  view === "list" ? "text-foreground" : "text-muted-foreground",
                )}
              >
                <List className="h-4 w-4" />
              </button>
            </div>
            <div className="mx-1 h-6 w-px bg-border" />
            <button
              type="button"
              onClick={() => { setFolderName(""); setFolderError(""); setFolderOpen(true); }}
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md px-3 py-2 text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
            >
              <Plus className="mr-1 h-4 w-4" />
              {locale === "en" ? "New folder" : "新建文件夹"}
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={uploading}
              className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[#3565D1] disabled:opacity-60"
            >
              <Upload className="mr-2 h-4 w-4" />
              {uploading ? (locale === "en" ? "Uploading..." : "上传中…") : locale === "en" ? "Upload" : "上传"}
              <ChevronDown className="ml-1 h-3 w-3 opacity-70" />
            </button>
          </div>
        </div>

        <div className="flex flex-1 overflow-hidden">
          <div className="relative flex-1 select-none overflow-auto">
            {uploadError && (
              <div className="mx-4 mt-3 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-600">
                {uploadError}
              </div>
            )}
            {uploadNotice && (
              <div role="status" className="mx-4 mt-3 rounded-md border border-border bg-accent px-3 py-2 text-sm text-accent-foreground">
                {uploadNotice}
              </div>
            )}
            {previewMiss && !preview ? (
              <div className="mx-4 mt-3 flex items-center justify-between gap-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                <span className="min-w-0">{previewMiss}</span>
                <button
                  type="button"
                  onClick={() => { setPreviewMiss(""); syncPreviewParam(null); }}
                  className="shrink-0 rounded px-2 py-1 text-xs font-medium hover:bg-amber-100"
                >
                  关闭
                </button>
              </div>
            ) : null}
            <div className="p-4">
              {view === "grid" ? (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                  {rows.map((file) => (
                    <button
                      key={file.id}
                      type="button"
                      onClick={() => { setSelected(file.id); if (file.kind === "folder") setCurrentFolder(file); else openPreview(file); }}
                      onDoubleClick={() => { if (file.kind !== "folder") openPreview(file); }}
                      className={cn("flex min-h-[138px] flex-col items-start gap-3 rounded-xl border border-border bg-background p-4 text-left transition-colors hover:bg-muted/30", selected === file.id && "border-primary/40 bg-primary/5")}
                    >
                      <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-muted text-muted-foreground">
                        {isSheet(file.name) ? <FileSpreadsheet className="h-5 w-5" /> : <FileText className="h-5 w-5" />}
                      </span>
                      <span className="line-clamp-2 w-full break-all text-sm font-medium">{file.name}</span>
                      <span className="mt-auto w-full text-xs text-muted-foreground">{formatSize(file.size)} · {relativeDay(file.createdAt)}</span>
                    </button>
                  ))}
                </div>
              ) : null}
              <div className={cn("relative w-full overflow-auto", view === "grid" && "hidden")}>
                <table className="w-full caption-bottom text-sm">
                  <thead>
                    <tr className="border-b border-border/30 transition-colors hover:bg-transparent">
                      <th className="h-12 px-4 text-left align-middle font-medium text-muted-foreground">
                        <button
                          type="button"
                          onClick={() => setSortDesc((v) => !v)}
                          className="flex items-center gap-1 hover:bg-muted"
                        >
                          Name
                          {sortDesc ? (
                            <ChevronDown className="h-3 w-3" />
                          ) : (
                            <ChevronUp className="h-3 w-3" />
                          )}
                        </button>
                      </th>
                      <th className="h-12 w-32 px-4 text-left align-middle font-medium text-muted-foreground">
                        <div className="flex items-center gap-1">{locale === "en" ? "Size" : "大小"}</div>
                      </th>
                      <th className="h-12 w-40 px-4 text-left align-middle font-medium text-muted-foreground">
                        <div className="flex items-center gap-1">{locale === "en" ? "Last modified" : "修改时间"}</div>
                      </th>
                      <th className="h-12 w-24 px-4 text-left align-middle font-medium text-muted-foreground">
                        {locale === "en" ? "Actions" : "操作"}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-sm text-muted-foreground">
                          Loading files...
                        </td>
                      </tr>
                    )}
                    {!loading && rows.length === 0 && (
                      <tr>
                        <td colSpan={4} className="px-4 py-8 text-center text-sm text-muted-foreground">
                          {locale === "en" ? "No files yet. Upload a dataset to see it here." : "暂无文件，上传数据集后会显示在这里。"}
                        </td>
                      </tr>
                    )}
                    {rows.map((f) => {
                      const isSel = selected === f.id || preview?.id === f.id;
                      return (
                        <tr
                          key={f.id}
                          onClick={() => { setSelected(f.id); if (f.kind === "folder") setCurrentFolder(f); else openPreview(f); }}
                          onDoubleClick={() => { if (f.kind !== "folder") openPreview(f); }}
                          className={cn(
                            "group h-14 cursor-pointer border-b border-border/30 transition-all",
                            isSel ? "bg-primary/10 hover:bg-primary/15" : "hover:bg-primary/10",
                          )}
                        >
                          <td className="w-10 px-4 py-1 align-middle">
                            <div className="flex items-center gap-2">
                              <span className="flex-shrink-0 text-foreground">
                                {f.kind === "folder" ? <Folder className="h-5 w-5" /> : isSheet(f.name) ? (
                                  <FileSpreadsheet className="h-5 w-5" />
                                ) : (
                                  <FileText className="h-5 w-5" />
                                )}
                              </span>
                              <span className="font-medium">{f.name}</span>
                              {isLegacyCleaned(f) ? (
                                <span
                                  title={
                                    locale === "en"
                                      ? "Uploaded before byte-fidelity was fixed: headers/line endings may have been rewritten. Re-upload to restore the original bytes."
                                      : "旧版上传：表头或换行可能已被改写，字节无法还原。重新上传即可恢复原件。"
                                  }
                                  className="flex-shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1 py-px text-[10px] font-medium leading-4 text-amber-600 dark:text-amber-400"
                                >
                                  {locale === "en" ? "legacy" : "旧版"}
                                </span>
                              ) : null}
                              <button
                                type="button"
                                title="预览文件"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  openPreview(f);
                                }}
                                className="invisible rounded p-0.5 hover:bg-accent group-hover:visible"
                              >
                                <EyeIcon />
                              </button>
                            </div>
                          </td>
                          <td className="px-4 py-1 align-middle text-muted-foreground">
                            {formatSize(f.size)}
                          </td>
                          <td className="whitespace-nowrap px-4 py-1 align-middle text-muted-foreground">
                            {relativeDay(f.createdAt)}
                          </td>
                          <td className="relative px-4 py-1 align-middle">
                            <button
                              type="button"
                              aria-label="文件操作"
                              aria-expanded={menuFile === f.id}
                              onClick={(e) => { e.stopPropagation(); setMenuFile((current) => current === f.id ? null : f.id); }}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            >
                              <EllipsisVertical className="h-4 w-4" />
                            </button>
                            {menuFile === f.id ? (
                              <div role="menu" className="absolute right-2 top-8 z-30 w-40 rounded-lg border border-border bg-popover p-1 shadow-xl" onClick={(event) => event.stopPropagation()}>
                                {f.kind !== "folder" ? <button type="button" role="menuitem" onClick={() => { openPreview(f); setMenuFile(null); }} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">{locale === "en" ? "Preview" : "预览"}</button> : null}
                                {f.kind !== "folder" ? (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={async () => {
                                      setMenuFile(null);
                                      try {
                                        const res = await fetch(`/api/files/${encodeURIComponent(f.id)}/provenance`, { headers: authHeaders() });
                                        const body = (await res.json().catch(() => null)) as
                                          | { provenance?: { fileId: string; taskName: string | null; conversationId: string | null; messageId: string | null; steps: Array<{ round: number; name: string; title: string; durationMs: number | null; isError: boolean }> } }
                                          | null;
                                        if (!res.ok || !body?.provenance) return;
                                        setProvenance({ ...body.provenance, name: f.name });
                                      } catch {
                                        // 查不到来源不打断文件操作。
                                      }
                                    }}
                                    className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                                  >
                                    {locale === "en" ? "View source in trace" : "在轨迹中查看来源"}
                                  </button>
                                ) : null}
                                {f.kind === "folder" ? (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setMenuFile(null);
                                      setRenameTarget(f);
                                      setRenameName(f.name);
                                      setRenameError("");
                                    }}
                                    className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                                  >
                                    {locale === "en" ? "Rename" : "重命名"}
                                  </button>
                                ) : null}
                                <a role="menuitem" href={apiFilesHref(userId, f.relPath || f.name)} download={f.name} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent">{locale === "en" ? "Download" : "下载"}</a>
                                {f.kind !== "folder" && sharingEnabled ? (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={async () => {
                                      setMenuFile(null);
                                      try {
                                        const res = await fetch("/api/artifact-shares", {
                                          method: "POST",
                                          headers: { "Content-Type": "application/json", ...authHeaders() },
                                          body: JSON.stringify({ kind: "project_file", artifactIds: [f.id], audience: "workspace" }),
                                        });
                                        const body = (await res.json().catch(() => null)) as { share?: { shareId?: string } } | null;
                                        const shareId = body?.share?.shareId;
                                        if (!res.ok || !shareId) return;
                                        const url = `${window.location.origin}/f/${shareId}`;
                                        setShareLink(url);
                                        void navigator.clipboard?.writeText(url).catch(() => undefined);
                                      } catch {
                                        // 分享失败不打断文件操作，菜单关掉即可。
                                      }
                                    }}
                                    className="flex w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
                                  >
                                    {locale === "en" ? "Share link" : "分享链接"}
                                  </button>
                                ) : null}
                                <button type="button" role="menuitem" onClick={async () => { await fetch("/api/files/" + encodeURIComponent(f.id), { method: "DELETE", headers: authHeaders() }); setMenuFile(null); await load(); }} className="flex w-full rounded-md px-2 py-1.5 text-left text-sm text-destructive hover:bg-accent">{locale === "en" ? "Delete" : "删除"}</button>
                              </div>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {preview && (
            <div className={cn("flex h-full shrink-0", fullScreen && "flex-1")}>
              <div
                onPointerDown={pane.onPointerDown}
                role="separator"
                aria-label="调整预览Size"
                aria-valuemin={300}
                aria-valuemax={1100}
                aria-valuenow={pane.width}
                title="调整预览Size"
                className="group relative w-2 shrink-0 cursor-col-resize overflow-visible border-l border-border hover:bg-primary/50"
              >
                <div className="absolute inset-y-0 left-0 flex w-4 items-center justify-center">
                  <GripVertical className="h-4 w-4 rounded-sm bg-background/80 text-muted-foreground transition-colors group-hover:text-primary" />
                </div>
              </div>
              <aside
                className="flex flex-1 flex-col bg-background"
                style={fullScreen ? undefined : { width: pane.width }}
              >
                <div className="flex h-14 flex-shrink-0 items-center justify-between px-4">
                  <div className="flex min-w-0 flex-1 items-baseline gap-2">
                    <span className="min-w-0 truncate text-sm font-medium text-foreground">
                      {preview.name}
                    </span>
                  </div>
                  <div className="ml-3 flex flex-shrink-0 items-center gap-2">
                    {isSheet(preview.name) ? (
                      <button
                        type="button"
                        onClick={() => setHeaderRow((v) => !v)}
                        aria-pressed={headerRow}
                        title="把第一行作为表头"
                        className={cn(
                          "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors",
                          headerRow
                            ? "border-primary/40 bg-primary/10 text-foreground"
                            : "border-input bg-background text-muted-foreground hover:bg-accent",
                        )}
                      >
                        <span
                          aria-hidden="true"
                          className={cn(
                            "inline-flex h-3 w-3 items-center justify-center rounded-sm border text-[9px] leading-none",
                            headerRow ? "border-primary bg-primary text-primary-foreground" : "border-input",
                          )}
                        >
                          {headerRow ? "✓" : ""}
                        </span>
                        First row as header
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setFullScreen((v) => !v)}
                      className="inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md border border-input bg-background px-3 py-1.5 text-sm font-medium transition-colors hover:bg-accent"
                    >
                      <Maximize2 className="mr-2 h-4 w-4" />
                      Full Screen
                    </button>
                    <button
                      type="button"
                      title="关闭预览"
                      onClick={closePreview}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
                <div className="mx-4 mb-4 min-h-0 flex-1 overflow-hidden rounded-lg border bg-muted/30">
                  {isImage(preview.name) ? (
                    <ImagePreview url={previewUrl} name={preview.name} />
                  ) : isSheet(preview.name) ? (
                    <TablePreview url={previewUrl} name={preview.name} headerRow={headerRow} />
                  ) : (
                    <PreviewFallback message="该文件类型暂不支持在线预览。" url={previewUrl} />
                  )}
                </div>
              </aside>
            </div>
          )}
        </div>
      </div>

      {folderOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" onClick={() => setFolderOpen(false)}>
          <form
            className="w-full max-w-sm rounded-xl border border-border bg-background p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
            onSubmit={async (event) => {
              event.preventDefault();
              if (!folderName.trim()) return;
              const response = await fetch("/api/files/folder", {
                method: "POST",
                headers: { "Content-Type": "application/json", ...authHeaders() },
                body: JSON.stringify({ name: folderName.trim(), projectId, parent: currentFolder?.relPath }),
              });
              if (!response.ok) {
                const data = (await response.json().catch(() => ({}))) as { error?: string };
                setFolderError(data.error || "Unable to create folder");
                return;
              }
              setFolderOpen(false);
              setFolderName("");
              setFolderError("");
              await load();
            }}
          >
            <h2 className="text-lg font-semibold">{locale === "en" ? "New folder" : "新建文件夹"}</h2>
            <label htmlFor="new-folder-name" className="mt-4 block text-sm font-medium">{locale === "en" ? "Folder name" : "文件夹名称"}</label>
            <input id="new-folder-name" autoFocus value={folderName} onChange={(event) => setFolderName(event.target.value)} placeholder={locale === "en" ? "Untitled folder" : "未命名文件夹"} className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            {folderError ? <p className="mt-2 text-sm text-destructive">{folderError}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setFolderOpen(false)} className="h-9 rounded-md border border-border px-3 text-sm">{locale === "en" ? "Cancel" : "取消"}</button>
              <button type="submit" disabled={!folderName.trim()} className="h-9 rounded-md bg-[#C7D7FF] px-3 text-sm font-medium text-[#2F4C8F] disabled:opacity-50">{locale === "en" ? "Create" : "创建"}</button>
            </div>
          </form>
        </div>
      ) : null}

      {renameTarget ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/20 p-4" onClick={() => setRenameTarget(null)}>
          <form
            className="w-full max-w-sm rounded-xl border border-border bg-background p-5 shadow-xl"
            onClick={(event) => event.stopPropagation()}
            onSubmit={async (event) => {
              event.preventDefault();
              const nextName = renameName.trim();
              if (!nextName) return;
              const relPath = (renameTarget.relPath || "").replace(/\\/g, "/");
              const projectPrefix = userId && resolvedProjectId ? `${userId}/${resolvedProjectId}/` : "";
              // 目录行 relPath = <owner>/<project>/folders/<id>；接口要项目根相对路径。
              const path = projectPrefix && relPath.startsWith(projectPrefix) ? relPath.slice(projectPrefix.length) : relPath;
              if (!path) {
                setRenameError("missing_folder_path");
                return;
              }
              const response = await fetch("/api/files/folder", {
                method: "PATCH",
                headers: { "Content-Type": "application/json", ...authHeaders() },
                body: JSON.stringify({ path, name: nextName, projectId: resolvedProjectId }),
              });
              if (!response.ok) {
                const data = (await response.json().catch(() => ({}))) as { error?: string };
                setRenameError(data.error || "Unable to rename folder");
                return;
              }
              setRenameTarget(null);
              setRenameName("");
              setRenameError("");
              await load();
            }}
          >
            <h2 className="text-lg font-semibold">{locale === "en" ? "Rename folder" : "重命名文件夹"}</h2>
            <label htmlFor="rename-folder-name" className="mt-4 block text-sm font-medium">{locale === "en" ? "Folder name" : "文件夹名称"}</label>
            <input id="rename-folder-name" autoFocus value={renameName} onChange={(event) => setRenameName(event.target.value)} className="mt-2 h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus:ring-2 focus:ring-ring" />
            {renameError ? <p className="mt-2 text-sm text-destructive">{renameError}</p> : null}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setRenameTarget(null)} className="h-9 rounded-md border border-border px-3 text-sm">{locale === "en" ? "Cancel" : "取消"}</button>
              <button type="submit" disabled={!renameName.trim() || renameName.trim() === renameTarget.name} className="h-9 rounded-md bg-[#C7D7FF] px-3 text-sm font-medium text-[#2F4C8F] disabled:opacity-50">{locale === "en" ? "Save" : "保存"}</button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}

/* 文件预览：表格前端解析、图片 blob 预览，其它类型给出下载入口 */

function PreviewFallback({ message, url }: { message: string; url: string }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
      <p className="text-sm text-muted-foreground">{message}</p>
      {url ? (
        <a
          href={url}
          className="inline-flex items-center gap-2 rounded-md border border-input px-3 py-1.5 text-sm hover:bg-accent"
        >
          Download file
        </a>
      ) : null}
    </div>
  );
}

/* 图片预览：/api/files 需要鉴权头，<img> 带不了，所以先 fetch 成 blob 再展示 */
function ImagePreview({ url, name }: { url: string; name: string }) {
  const [src, setSrc] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    if (!url) {
      setError("该文件缺少存储路径，无法预览。");
      return;
    }
    let alive = true;
    let objectUrl = "";
    setSrc("");
    setError("");
    void (async () => {
      try {
        const res = await fetch(url, { headers: authHeaders() });
        if (!res.ok) throw new Error(String(res.status));
        const blob = await res.blob();
        objectUrl = URL.createObjectURL(blob);
        if (alive) setSrc(objectUrl);
      } catch {
        if (alive) setError("图片预览加载失败（可能是不受支持的格式或文件过大）。");
      }
    })();
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url]);

  if (error) return <PreviewFallback message={error} url={url} />;
  if (!src) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4 animate-spin text-primary" />
          Loading preview...
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full items-center justify-center overflow-auto bg-muted/20 p-3">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={name} className="max-h-full max-w-full object-contain" />
    </div>
  );
}

function TablePreview({ url, name, headerRow }: { url: string; name: string; headerRow: boolean }) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [error, setError] = useState("");
  const boxRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!url) {
      setError("该文件缺少存储路径，无法预览。");
      return;
    }
    let alive = true;
    setRows(null);
    setError("");
    void (async () => {
      try {
        const res = await fetch(url, { headers: authHeaders() });
        if (!res.ok) throw new Error(String(res.status));
        const text = await res.text();
        if (!alive) return;
        // Decode instead of splitting: quote-aware (`, ` inside a quoted field
        // stays one cell), delimiter sniffed from content, and every row padded
        // to the header width so a short row cannot shift the columns.
        const table = decodeTable(text, { maxRows: 200 });
        const parsed = [table.headers, ...table.rows];
        setRows(parsed);
      } catch {
        if (alive) setError("预览加载失败（可能是不受支持的格式或文件过大）。");
      }
    })();
    return () => {
      alive = false;
    };
  }, [url, name]);

  if (error) {
    return <PreviewFallback message={error} url={url} />;
  }

  if (!rows) {
    return (
      <div className="flex h-full items-center justify-center p-8">
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <RefreshCw className="h-4 w-4 animate-spin text-primary" />
          Loading table preview...
        </div>
      </div>
    );
  }

  const body = headerRow ? rows.slice(1) : rows;

  return (
    <div ref={boxRef} className="h-full overflow-auto bg-background p-2">
      <table className="w-full border-collapse text-xs">
        {headerRow ? (
          <thead>
            <tr>
              {rows[0]?.map((h, i) => (
                <th
                  key={i}
                  className="sticky top-0 whitespace-nowrap border-b bg-muted/60 px-2 py-1 text-left font-medium"
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {body.map((r, ri) => (
            <tr key={ri} className="even:bg-muted/20">
              {r.map((c, ci) => (
                <td
                  key={ci}
                  aria-label={c === "" ? "空值" : undefined}
                  className="whitespace-nowrap border-b border-border/30 px-2 py-1"
                >
                  {c === "" ? <span className="text-muted-foreground/50">—</span> : c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function isSheet(name: string) {
  const l = name.toLowerCase();
  return l.endsWith(".csv") || l.endsWith(".tsv") || l.endsWith(".xlsx") || l.endsWith(".xls");
}

/**
 * Rows written before the byte-fidelity switch carry no `byteFidelity` value.
 * Their stored bytes may already be a canonicalised rewrite of the upload, and
 * that is irreversible — so the row is flagged instead of silently trusted.
 * Generated artifacts (`generated`) and new uploads (`exact`) are never flagged.
 */
function isLegacyCleaned(file: { byteFidelity?: string; kind?: string; name: string }) {
  if (file.kind === "folder") return false;
  if (file.byteFidelity !== "" && file.byteFidelity !== undefined) return false;
  return /\.(csv|tsv|txt)$/i.test(file.name);
}

function isImage(name: string) {
  return /\.(png|jpe?g|webp|gif|svg)$/i.test(name);
}

function formatSize(size?: number) {
  if (typeof size !== "number" || !Number.isFinite(size) || size <= 0) return "—";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / 1048576).toFixed(1)} MB`;
}

function relativeDay(iso?: string) {
  if (!iso) return "—";
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const days = Math.floor((Date.now() - t) / 86400000);
  if (days <= 0) return "今天";
  if (days === 1) return "1 天前";
  return `${days} 天前`;
}

function EyeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="h-3.5 w-3.5 text-muted-foreground"
      aria-hidden="true"
    >
      <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}


/* Published results: captured /files?view=published. Zero results by default;
   the list is populated only by explicit published-result entries. */
function PublishedResultsView({ loading }: { loading: boolean }) {
  const { locale } = useI18n();
  const [tab, setTab] = useState<"drive" | "timeline">("drive");
  const [query, setQuery] = useState("");
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden bg-background">
      <div className="border-b border-border px-5 py-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <span className="mt-1 inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#DBE7FE] text-[#2F4C8F]">
              <Sparkles className="h-4 w-4" />
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-semibold">{locale === "en" ? "Published results" : "已发布结果"}</h1>
                <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">0</span>
              </div>
              <p className="mt-0.5 text-sm text-muted-foreground">{locale === "en" ? "Versioned results shared across every task in this project." : "项目内所有任务共享的版本化结果。"}</p>
            </div>
          </div>
          <button type="button" aria-label={locale === "en" ? "Refresh published results" : "刷新已发布结果"} className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground">
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="border-b border-border px-5 py-3">
        <div className="inline-flex rounded-lg bg-muted p-1">
          {(["drive", "timeline"] as const).map((item) => (
            <button key={item} type="button" onClick={() => setTab(item)} className={cn("rounded-md px-4 py-1.5 text-sm capitalize transition-colors", tab === item ? "bg-background shadow-sm" : "text-muted-foreground hover:text-foreground")}>{locale === "en" ? item : item === "drive" ? "云盘" : "记录"}</button>
          ))}
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {tab === "timeline" ? (
          <div className="flex min-h-0 flex-1 flex-col">
            <div className="px-5 py-4">
              <h2 className="text-sm font-medium">{locale === "en" ? "Publication timeline" : "发布记录"}</h2>
              <p className="mt-1 text-sm text-muted-foreground">{locale === "en" ? "Recent changes to this project drive" : "项目近期的变动会驱动这里的记录。"}</p>
            </div>
            <div className="flex flex-1 items-center justify-center px-6 py-16">
              {loading ? <span className="text-sm text-muted-foreground">{locale === "en" ? "Loading publication history..." : "正在加载发布记录…"}</span> : (
                <div className="max-w-[430px] text-center">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <RefreshCw className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-medium">{locale === "en" ? "No publication history yet" : "还没有发布记录"}</p>
                </div>
              )}
            </div>
          </div>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <h2 className="text-sm font-medium">{locale === "en" ? "Published results" : "已发布结果"}</h2>
              <div className="relative w-full max-w-[360px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder={locale === "en" ? "Search published results" : "搜索已发布结果"} className="h-9 w-full rounded-md border border-border bg-background pl-9 pr-3 text-sm outline-none focus:ring-1 focus:ring-ring" />
              </div>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)_120px_180px_80px] gap-3 border-y border-border px-5 py-2 text-xs text-muted-foreground">
              <span>{locale === "en" ? "Name ↑" : "名称 ↑"}</span><span>{locale === "en" ? "Size" : "大小"}</span><span>{locale === "en" ? "Last modified" : "修改时间"}</span><span className="text-right">{locale === "en" ? "Actions" : "操作"}</span>
            </div>
            <div className="flex flex-1 items-center justify-center px-6 py-16">
              {loading ? <span className="text-sm text-muted-foreground">{locale === "en" ? "Loading published results..." : "正在加载已发布结果…"}</span> : (
                <div className="max-w-[430px] text-center">
                  <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-muted text-muted-foreground">
                    <Folder className="h-6 w-6" />
                  </div>
                  <p className="text-sm font-medium">{locale === "en" ? "No published results yet" : "还没有已发布结果"}</p>
                  <p className="mt-1 text-sm text-muted-foreground">{locale === "en" ? "Select Session Results from a task and publish them to this project." : "在任务里选择「结果」并发布到这个项目。"}</p>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
