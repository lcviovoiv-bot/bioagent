"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  Check,
  ChevronRight,
  AppWindow,
  Cloud,
  Database,
  ExternalLink,
  FilePlus2,
  FileUp,
  FolderUp,
  GitBranch,
  Globe2,
  Loader2,
  Lock,
  Boxes,
  Paperclip,
  Plug,
  Plus,
  Search,
  Sparkles,
  Upload,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { describeDuplicates, uploadFiles } from "@/lib/uploads/client";
import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";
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
import { T, useI18n } from "@/lib/i18n";
import { categoryZh, skillDescZh, skillDisplayName } from "@/lib/biomni/skills-i18n";

type Props = {
  onAttachFiles: (names: string[]) => void;
  /** Attach a skill chip; when omitted, Skills navigates to the Skill Hub. */
  onAttachSkill?: (skill: { id: string; name: string }) => void;
  onFilesChanged?: () => void | Promise<void>;
  onNavigate: (href: string) => void;
  /** Which way the menu opens. The existing-task composer sits at the bottom. */
  side?: "up" | "down";
  /** Trigger size; the landing page composer uses the smaller control. */
  size?: "sm" | "md";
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
  onAttachSkill,
  onFilesChanged,
  onNavigate,
  side = "down",
  size = "md",
  className,
}: Props) {
  const { locale } = useI18n();
  const [open, setOpen] = useState(false);
  /** Connectors opens a submenu, mirroring the captured Biomni "+" menu. */
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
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
      if (!rootRef.current?.contains(e.target as Node)) {
        setOpen(false);
        setConnectorsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setConnectorsOpen(false);
      }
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
          // 同一份内容再传一次不会新增云盘条目，只会把原记录顶到最前。
          const notice = describeDuplicates(result.uploaded);
          if (notice) toast.info(notice);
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
      setConnectorsOpen(false);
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
        className={cn(
          "inline-flex items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground data-[open=true]:bg-accent data-[open=true]:text-foreground",
          size === "sm" ? "h-8 w-8" : "h-9 w-9",
        )}
        data-open={open}
      >
        <Plus className="h-4 w-4" />
      </button>

      {open ? (
        <div
          data-testid="composer-add-menu"
          className={cn(
            "absolute left-0 z-50 min-w-[240px] overflow-visible rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl",
            side === "up" ? "bottom-full mb-2" : "top-full mt-2",
          )}
        >
          <button
            type="button"
            disabled={uploading}
            onClick={() => {
              setOpen(false);
              fileInputRef.current?.click();
            }}
            className="flex w-full items-center gap-2 rounded-md bg-[#EDF3FE] px-2 py-1.5 text-left text-sm hover:bg-accent disabled:opacity-50"
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileUp className="h-4 w-4" />}
            {locale === "en" ? "Upload files" : "上传文件"}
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
            {locale === "en" ? "Upload folder" : "上传文件夹"}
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
            {locale === "en" ? "Select from uploaded files" : "从已上传文件选择"}
          </button>
          <button
            type="button"
            onClick={() => go("/files")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Cloud className="h-4 w-4" />
            {locale === "en" ? "Import from cloud storage" : "从云存储导入"}
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            onClick={() => go("/capabilities")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Globe2 className="h-4 w-4" />
            <span className="flex-1">{locale === "en" ? "Resources" : "资源"}</span>
            <span className="flex items-center gap-1 text-[11px] tracking-normal text-muted-foreground">{locale === "en" ? "Type" : "输入"}<kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px]">@</kbd></span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onAttachSkill) {
                setOpen(false);
                setSkillQuery("");
                setSkillOpen(true);
              } else {
                go("/skills");
              }
            }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <Wand2 className="h-4 w-4" />
            <span className="flex-1">{locale === "en" ? "Skills" : "技能"}</span>
            <span className="flex items-center gap-1 text-[11px] tracking-normal text-muted-foreground">{locale === "en" ? "Type" : "输入"}<kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px]">+</kbd></span>
          </button>
          <div className="my-1 h-px bg-border" />
          <div
            className="relative"
            onMouseEnter={() => setConnectorsOpen(true)}
            onMouseLeave={() => setConnectorsOpen(false)}
          >
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={connectorsOpen}
              data-testid="composer-connectors-trigger"
              onClick={() => setConnectorsOpen((v) => !v)}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") {
                  e.preventDefault();
                  setConnectorsOpen(true);
                }
                if (e.key === "ArrowLeft") setConnectorsOpen(false);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent data-[open=true]:bg-[#EDF3FE]"
              data-open={connectorsOpen}
            >
              <Plug className="h-4 w-4" />
              <span className="flex-1">{locale === "en" ? "Connectors" : "连接器"}</span>
              <ChevronRight className="h-3 w-3 text-muted-foreground" />
            </button>
            {connectorsOpen ? (
              <div
                role="menu"
                aria-label={locale === "en" ? "Connectors" : "连接器"}
                data-testid="composer-connectors-menu"
                className="absolute left-full top-0 z-50 ml-1 min-w-[280px] overflow-hidden rounded-xl border border-border bg-popover p-1.5 text-popover-foreground shadow-xl"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => go("/workbench/settings/connectors")}
                  className="flex w-full items-center gap-2 rounded-md bg-[#EDF3FE] px-2 py-1.5 text-left text-sm hover:bg-accent"
                >
                  <Plug className="h-4 w-4" />
                  {locale === "en" ? "Manage connectors" : "管理连接器"}
                </button>
                <div className="my-1 h-px bg-border" />
                {[
                  { name: "GitHub", icon: GitBranch },
                  { name: "Linear", icon: Boxes },
                ].map((server) => {
                  const Icon = server.icon;
                  return (
                    <div
                      key={server.name}
                      role="menuitem"
                      aria-disabled="true"
                      title={locale === "en" ? "Not enabled — enable it in Settings → Connectors" : "未启用，请到「设置 → 连接器」中开启"}
                      className="flex items-center gap-2 rounded-md px-2 py-1.5 text-sm text-muted-foreground"
                    >
                      <Icon className="h-4 w-4" />
                      <span className="flex-1">{server.name}</span>
                      <span className="flex items-center gap-1 text-[10px]">
                        <Lock className="h-3 w-3" />
                        {locale === "en" ? "Not enabled" : "未启用"}
                      </span>
                    </div>
                  );
                })}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => go("/workbench/settings/integrations")}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent"
          >
            <AppWindow className="h-4 w-4" />
            {locale === "en" ? "External integrations" : "外部集成"}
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
            <DialogTitle><T>{"从已上传文件选择"}</T></DialogTitle>
            <DialogDescription>
              <T>{"选中后会把这些文件作为本轮分析的参考文件；文件仍保留在云盘。"}</T></DialogDescription>
          </DialogHeader>
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> <T>{"正在读取文件…"}</T></div>
            ) : files.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                <T>{"暂无已上传文件，请先使用「上传文件」。"}</T></p>
            ) : (
              files.map((f) => {
                const checked = picked.has(f.id);
                return (
                  <div
                    key={f.id}
                    role="checkbox"
                    aria-checked={checked}
                    tabIndex={0}
                    data-testid="composer-picker-row"
                    onClick={() =>
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (next.has(f.id)) next.delete(f.id);
                        else next.add(f.id);
                        return next;
                      })
                    }
                    onKeyDown={(event) => {
                      if (event.key !== "Enter" && event.key !== " ") return;
                      event.preventDefault();
                      setPicked((prev) => {
                        const next = new Set(prev);
                        if (next.has(f.id)) next.delete(f.id);
                        else next.add(f.id);
                        return next;
                      });
                    }}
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
                      aria-label={f.name}
                      // 行本身负责切换；复选框只反映状态，避免 label/input 两次触发
                      // 相互抵消后"看上去勾了相邻文件"。
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => {
                        const nextChecked = event.target.checked;
                        setPicked((prev) => {
                          const next = new Set(prev);
                          if (nextChecked) next.add(f.id);
                          else next.delete(f.id);
                          return next;
                        });
                      }}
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
                  </div>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setPickerOpen(false)}>
              <T>{"取消"}</T></Button>
            <Button
              type="button"
              disabled={picked.size === 0}
              onClick={() => {
                onAttachFiles(files.filter((f) => picked.has(f.id)).map((f) => f.name));
                setPickerOpen(false);
              }}
            >
              <T>{"添加"}</T>{picked.size > 0 ? `(${picked.size})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={skillOpen} onOpenChange={setSkillOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle><T>{"附加技能"}</T></DialogTitle>
            <DialogDescription>
              <T>{"选中后技能会作为 chip 加入本轮对话，服务端会读取该技能的 SKILL.md。"}</T></DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={skillQuery}
              onChange={(e) => setSkillQuery(e.target.value)}
              placeholder="搜索技能…"
              aria-label="搜索技能"
              className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-2 text-xs outline-none focus:border-foreground"
            />
          </div>
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {BIOAGENT_SKILLS.filter((skill) => {
              if (!skill.enabled) return false;
              const q = skillQuery.trim().toLowerCase();
              return !q || skill.name.toLowerCase().includes(q) || skill.description.toLowerCase().includes(q);
            }).slice(0, 60).map((skill) => (
              <button
                key={skill.id}
                type="button"
                onClick={() => {
                  onAttachSkill?.({ id: skill.id, name: skill.name });
                  setSkillOpen(false);
                }}
                className="flex w-full items-start gap-2 rounded-md px-2 py-2 text-left text-xs hover:bg-muted/60"
              >
                <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium text-foreground">{skill.name}</span>
                  <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">{locale === "en" ? skill.description : skillDescZh(skill.id, skill.description)}</span>
                </span>
                <span className="shrink-0 rounded border border-border px-1 py-0.5 text-[9px] text-muted-foreground">
                  {locale === "en" ? skill.category : categoryZh(skill.category)}
                </span>
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setSkillOpen(false)}>
              <T>{"取消"}</T></Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
