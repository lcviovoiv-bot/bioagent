"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  Cloud,
  Database,
  ExternalLink,
  FilePlus2,
  FolderUp,
  Loader2,
  Paperclip,
  Plug,
  Plus,
  Sparkles,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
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

type Props = {
  onAttachFiles: (names: string[]) => void;
  onFilesChanged?: () => void | Promise<void>;
  onNavigate: (href: string) => void;
  /** Which way the menu opens. The existing-task composer sits at the bottom. */
  side?: "up" | "down";
  className?: string;
};

/**
 * Biomni-style composer "+" menu.
 *
 * Files are uploaded through the same upload pipeline as the file panel; the
 * selected names are handed back to the composer, which keeps them as chips and
 * sends them as a "[已上传文件]" context prefix. The other entries are links to
 * the existing BioAgent surfaces rather than duplicate implementations.
 */
export function ComposerAddMenu({
  onAttachFiles,
  onFilesChanged,
  onNavigate,
  side = "down",
  className,
}: Props) {
  const [open, setOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/projects", { headers: authHeaders() });
      if (!res.ok) return;
      const data = (await res.json()) as { files?: ListedFile[] };
      setFiles((data.files || []).filter((f) => f.kind !== "output" && f.kind !== "plot"));
    } catch {
      /* non-blocking; the picker can retry */
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    folderInputRef.current?.setAttribute("directory", "");
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const upload = useCallback(
    async (list: FileList | File[]) => {
      const candidates = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
      if (!candidates.length) return;
      setUploading(true);
      const toastId = toast.loading(`正在上传 ${candidates.length} 个文件…`);
      try {
        const result = await uploadFiles(candidates);
        await onFilesChanged?.();
        await loadFiles();
        if (result.uploaded.length) {
          onAttachFiles(result.uploaded.map((f) => f.name));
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
    [loadFiles, onAttachFiles, onFilesChanged],
  );

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      onNavigate(href);
    },
    [onNavigate],
  );

  return (
    <div ref={rootRef} className={cn("relative shrink-0", className)}>
      <button
        type="button"
        aria-label="添加到消息"
        aria-expanded={open}
        data-testid="composer-add-trigger"
        onClick={() => setOpen((v) => !v)}
        className="inline-flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[open=true]:bg-accent data-[open=true]:text-foreground"
        data-open={open}
      >
        <Plus className="h-4 w-4" />
      </button>

      {open ? (
        <div
          data-testid="composer-add-menu"
          className={cn(
            "absolute left-0 z-50 w-64 overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl",
            side === "up" ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          <p className="px-2 py-1 text-[10px] font-medium uppercase tracking-wider text-muted-foreground">
            添加到消息
          </p>
          <button
            type="button"
            disabled={uploading}
            onClick={() => {
              setOpen(false);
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
              setOpen(false);
              folderInputRef.current?.click();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50"
          >
            <FolderUp className="h-4 w-4" />
            上传文件夹
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setPicked(new Set());
              setPickerOpen(true);
              void loadFiles();
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <FilePlus2 className="h-4 w-4" />
            从已上传文件选择
          </button>
          <button
            type="button"
            onClick={() => go("/workbench/files")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Cloud className="h-4 w-4" />
            从云盘导入
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            onClick={() => go("/capabilities")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Database className="h-4 w-4" />
            <span className="flex-1">资源</span>
            <span className="rounded border border-border px-1 py-0.5 font-mono text-[9px] text-muted-foreground">@</span>
          </button>
          <button
            type="button"
            onClick={() => go("/workbench/skills")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Sparkles className="h-4 w-4" />
            <span className="flex-1">技能</span>
            <span className="rounded border border-border px-1 py-0.5 font-mono text-[9px] text-muted-foreground">+</span>
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            onClick={() => go("/workbench/settings/connectors")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Plug className="h-4 w-4" />
            <span className="flex-1">连接器</span>
            <ExternalLink className="h-3 w-3 text-muted-foreground" />
          </button>
          <button
            type="button"
            onClick={() => go("/workbench/settings/integrations")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <ExternalLink className="h-4 w-4" />
            外部集成
          </button>
        </div>
      ) : null}

      <input
        ref={fileInputRef}
        type="file"
        multiple
        className="hidden"
        data-testid="composer-file-input"
        onChange={(e) => {
          if (e.target.files?.length) void upload(e.target.files);
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        className="hidden"
        data-testid="composer-folder-input"
        onChange={(e) => {
          if (e.target.files?.length) void upload(e.target.files);
        }}
      />

      <Dialog open={pickerOpen} onOpenChange={setPickerOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>从已上传文件选择</DialogTitle>
            <DialogDescription>
              选中后会把这些文件作为本轮分析的参考文件；文件仍保留在云盘。
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> 正在读取文件…
              </div>
            ) : files.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                暂无已上传文件，请先使用「上传文件」。
              </p>
            ) : (
              files.map((f) => {
                const checked = picked.has(f.id);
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
                      onChange={() =>
                        setPicked((prev) => {
                          const next = new Set(prev);
                          if (next.has(f.id)) next.delete(f.id);
                          else next.add(f.id);
                          return next;
                        })
                      }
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
            <Button variant="outline" type="button" onClick={() => setPickerOpen(false)}>
              取消
            </Button>
            <Button
              type="button"
              disabled={picked.size === 0}
              onClick={() => {
                onAttachFiles(files.filter((f) => picked.has(f.id)).map((f) => f.name));
                setPickerOpen(false);
              }}
            >
              添加 {picked.size > 0 ? `(${picked.size})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
