"use client";

import { useCallback, useEffect, useRef, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { useWorkbenchProjectId } from "./project-context";
import { createPortal } from "react-dom";
import {
  Atom,
  Bell,
  Check,
  ChevronRight,
  Cloud,
  File,
  Files,
  Folder,
  Hexagon,
  LayoutGrid,
  Loader2,
  Paperclip,
  Plug,
  Plus,
  Search,
  Sparkles,
  Zap,
} from "lucide-react";
import { toast } from "sonner";
import { authHeaders } from "@/lib/client-auth";
import { cn } from "@/lib/utils";
import { uploadFiles, type ListedFile, type UploadedFile } from "@/lib/uploads/client";
import { BIOAGENT_SKILLS } from "@/lib/biomni/skills-index";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n";
import { categoryZh, skillDescZh, skillDisplayName } from "@/lib/biomni/skills-i18n";

const MoleculeDialog = dynamic(() => import("./MoleculeDialog"), { ssr: false });

type Props = {
  onAttachFiles?: (names: string[]) => void;
  /** Preferred attachment callback. The names callback is used when omitted. */
  onAttachFileRecords?: (files: UploadedFile[]) => void;
  disabled?: boolean;
  /** Attach a skill chip; when omitted, Skills navigates to the Skill Hub. */
  onAttachSkill?: (skill: { id: string; name: string }) => void;
  /** Open the molecule / SMILES composer; when omitted, Draw molecule toasts. */
  onDrawMolecule?: () => void;
  onUploadingChange?: (uploading: boolean) => void;
  onFilesChanged?: () => void | Promise<void>;
  onNavigate: (href: string) => void;
  /** Which way the menu opens. The existing-task composer sits at the bottom. */
  side?: "up" | "down";
  /** Trigger size; the landing page composer uses the smaller control. */
  size?: "xs" | "sm" | "md";
  className?: string;
  /** Insert `@` / `+` in the composer instead of navigating away (Biomni typeahead). */
  onComposerTrigger?: (trigger: "@" | "+") => void;
};

/**
 * Biomni-style composer "+" menu.
 *
 * Files are uploaded through the same upload pipeline as the file panel; the
 * selected records retain the project file IDs used by chat attachments. The
 * legacy names callback remains available for older composers.
 */
export function ComposerAddMenu({
  onAttachFiles,
  onAttachFileRecords,
  disabled = false,
  onAttachSkill,
  onDrawMolecule,
  onFilesChanged,
  onUploadingChange,
  onNavigate,
  side = "down",
  size = "md",
  className,
  onComposerTrigger,
}: Props) {
  const { locale } = useI18n();
  const projectId = useWorkbenchProjectId();
  const [drawing, setDrawing] = useState(false);
  const english = locale === "en";
  const [open, setOpen] = useState(false);
  /** Connectors / Alerts open submenus, mirroring the captured Biomni "+" menu. */
  const [connectorsOpen, setConnectorsOpen] = useState(false);
  const [alertsOpen, setAlertsOpen] = useState(false);
  const [connectors, setConnectors] = useState<Array<{ key: string; name: string; enabled: boolean; connected: boolean }>>([]);
  const [uploading, setUploading] = useState(false);
  const [files, setFiles] = useState<ListedFile[]>([]);
  const [loading, setLoading] = useState(false);
  const [picker, setPicker] = useState<"uploaded" | "cloud" | null>(null);
  const [filesError, setFilesError] = useState(false);
  const [skillOpen, setSkillOpen] = useState(false);
  const [skillQuery, setSkillQuery] = useState("");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const connectorRef = useRef<HTMLDivElement | null>(null);
  const alertsRef = useRef<HTMLDivElement | null>(null);
  const uploadInFlight = useRef(false);
  const [menuPosition, setMenuPosition] = useState<CSSProperties>({});
  const [connectorPosition, setConnectorPosition] = useState<CSSProperties>({});
  const [alertsPosition, setAlertsPosition] = useState<CSSProperties>({});
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);

  const loadFiles = useCallback(async () => {
    setLoading(true);
    setFilesError(false);
    setFiles([]);
    try {
      const res = await fetch("/api/projects" + (projectId ? "?projectId=" + encodeURIComponent(projectId) : ""), { headers: authHeaders(), cache: "no-store" });
      if (!res.ok) throw new Error("file_list_failed");
      const data = (await res.json()) as { files?: ListedFile[] };
      setFiles((data.files || []).filter((f) => f.kind !== "output" && f.kind !== "plot"));
    } catch {
      setFilesError(true);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    folderInputRef.current?.setAttribute("webkitdirectory", "");
    folderInputRef.current?.setAttribute("directory", "");
  }, []);

  const positionMenu = useCallback(() => {
    const anchor = rootRef.current?.getBoundingClientRect();
    if (!anchor) return;
    const padding = 8;
    const width = Math.min(240, window.innerWidth - padding * 2);
    const above = anchor.top - padding * 2;
    const below = window.innerHeight - anchor.bottom - padding * 2;
    const preferred = side === "up" ? above : below;
    const alternative = side === "up" ? below : above;
    const opensUp = preferred >= 315 || preferred >= alternative ? side === "up" : side !== "up";
    setMenuPosition({
      left: Math.max(padding, Math.min(anchor.left, window.innerWidth - width - padding)),
      width,
      maxHeight: Math.max(0, opensUp ? above : below),
      ...(opensUp ? { bottom: window.innerHeight - anchor.top + padding } : { top: anchor.bottom + padding }),
    });
  }, [side]);

  const positionFlyout = useCallback((anchorEl: HTMLElement | null, setPosition: (style: CSSProperties) => void) => {
    const anchor = anchorEl?.getBoundingClientRect();
    if (!anchor) return;
    const padding = 8;
    const width = Math.min(280, window.innerWidth - padding * 2);
    const maxHeight = Math.min(240, window.innerHeight - padding * 2);
    const right = anchor.right;
    const left = anchor.left - width;
    const sidePosition = right + width <= window.innerWidth - padding ? right : left;
    const overlaps = sidePosition < padding;
    setPosition({
      left: overlaps ? Math.max(padding, Math.min(anchor.left, window.innerWidth - width - padding)) : sidePosition,
      top: Math.max(padding, Math.min(overlaps ? anchor.bottom : anchor.top, window.innerHeight - maxHeight - padding)),
      width,
      maxHeight,
    });
  }, []);

  const positionConnectors = useCallback(() => {
    positionFlyout(connectorRef.current, setConnectorPosition);
  }, [positionFlyout]);

  const positionAlerts = useCallback(() => {
    positionFlyout(alertsRef.current, setAlertsPosition);
  }, [positionFlyout]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) {
        setOpen(false);
        setConnectorsOpen(false);
        setAlertsOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        setConnectorsOpen(false);
        setAlertsOpen(false);
      }
    };
    const reposition = () => {
      positionMenu();
      if (connectorsOpen) positionConnectors();
      if (alertsOpen) positionAlerts();
    };
    window.addEventListener("resize", reposition);
    window.addEventListener("scroll", reposition, true);
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("resize", reposition);
      window.removeEventListener("scroll", reposition, true);
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [alertsOpen, connectorsOpen, open, positionAlerts, positionConnectors, positionMenu]);

  const attachFiles = useCallback((records: UploadedFile[]) => {
    if (onAttachFileRecords) onAttachFileRecords(records);
    else onAttachFiles?.(records.map((file) => file.name));
  }, [onAttachFileRecords, onAttachFiles]);

  const showPicker = (source: "uploaded" | "cloud") => {
    setOpen(false);
    setConnectorsOpen(false);
    setAlertsOpen(false);
    setPicked(new Set());
    setPicker(source);
    void loadFiles();
  };

  const showConnectors = () => {
    setAlertsOpen(false);
    if (connectorsOpen) return;
    positionConnectors();
    setConnectorsOpen(true);
    void fetch("/api/settings/connectors", { headers: authHeaders(), cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const data = (await response.json()) as { mcpServers?: typeof connectors };
        setConnectors(data.mcpServers ?? []);
      })
      .catch(() => {});
  };

  const showAlerts = () => {
    setConnectorsOpen(false);
    if (alertsOpen) return;
    positionAlerts();
    setAlertsOpen(true);
  };

  const upload = useCallback(
    async (list: FileList | File[]) => {
      const candidates = Array.from(list).filter((f) => f.size > 0 && !f.name.startsWith("."));
      if (disabled || uploadInFlight.current || !candidates.length) return false;
      uploadInFlight.current = true;
      setUploading(true);
      onUploadingChange?.(true);
      const toastId = toast.loading(english ? `Uploading ${candidates.length} file(s)…` : `正在上传 ${candidates.length} 个文件…`);
      try {
        const result = await uploadFiles(candidates, { projectId });
        if (result.uploaded.length) {
          attachFiles(result.uploaded);
          toast.success(english ? `Uploaded ${result.uploaded.length} file(s)` : `已上传 ${result.uploaded.length} 个文件`, { id: toastId });
          const duplicates = result.uploaded.filter((file) => file.duplicate);
          if (duplicates.length) {
            const names = duplicates.slice(0, 3).map((file) => file.storedName || file.name);
            const more = duplicates.length - names.length;
            toast.info(english
              ? `Already in Cloud Drive and moved to the top: ${names.join(", ")}${more ? ` and ${more} more` : ""}`
              : `云盘里已有相同内容的文件：${names.join("、")}${more ? `等 ${duplicates.length} 个文件` : ""}，已置顶`);
          }
          await onFilesChanged?.();
        }
        if (result.failed.length) {
          toast.error(result.failed.slice(0, 3).map((f) => f.error).join(english ? "; " : "；"), { id: toastId });
        }
        if (!result.uploaded.length && !result.failed.length) toast.dismiss(toastId);
        return result.uploaded.length === candidates.length;
      } catch (e) {
        toast.error(e instanceof Error ? e.message : english ? "Upload failed" : "上传失败", { id: toastId });
      } finally {
        uploadInFlight.current = false;
        setUploading(false);
        onUploadingChange?.(false);
        if (fileInputRef.current) fileInputRef.current.value = "";
        if (folderInputRef.current) folderInputRef.current.value = "";
      }
    },
    [projectId, attachFiles, disabled, english, onFilesChanged, onUploadingChange],
  );

  const go = useCallback(
    (href: string) => {
      setOpen(false);
      setConnectorsOpen(false);
      setAlertsOpen(false);
      onNavigate(href);
    },
    [onNavigate],
  );

  const itemClass = "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-accent";
  const menuSurface = "fixed z-50 overflow-y-auto rounded-lg border border-border bg-popover p-1.5 text-popover-foreground shadow-md";

  return (
    <div ref={rootRef} className={cn("relative shrink-0", className)}>
      <button
        type="button"
        aria-label={english ? "Add to your message" : "添加到消息"}
        aria-expanded={open && !disabled}
        disabled={disabled}
        data-testid="composer-add-trigger"
        onClick={() => {
          if (open) {
            setConnectorsOpen(false);
            setAlertsOpen(false);
          } else positionMenu();
          setOpen(!open);
        }}
        className={cn(
          "relative inline-flex cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground data-[open=true]:bg-muted data-[open=true]:text-foreground",
          size === "xs" ? "h-7 w-7" : size === "sm" ? "h-8 w-8" : "h-9 w-9",
          "disabled:pointer-events-none disabled:opacity-50",
        )}
        data-open={open}
      >
        <Plus className="h-4 w-4" />
      </button>

      {open && !disabled ? createPortal(
        <div
          ref={menuRef}
          data-testid="composer-add-menu"
          style={menuPosition}
          className={menuSurface}
        >
          <button
            type="button"
            disabled={uploading}
            onClick={() => {
              setOpen(false);
              fileInputRef.current?.click();
            }}
            className={cn(itemClass, "disabled:opacity-50")}
          >
            {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <File className="h-4 w-4" />}
            {english ? "Upload files" : "上传文件"}
          </button>
          <button
            type="button"
            disabled={uploading}
            onClick={() => {
              setOpen(false);
              folderInputRef.current?.click();
            }}
            className={cn(itemClass, "disabled:opacity-50")}
          >
            <Folder className="h-4 w-4" />
            {english ? "Upload folder" : "上传文件夹"}
          </button>
          <button
            type="button"
            onClick={() => showPicker("uploaded")}
            className={itemClass}
          >
            <Files className="h-4 w-4" />
            {english ? "Select from uploaded files" : "从已上传文件选择"}
          </button>
          <button
            type="button"
            onClick={() => showPicker("cloud")}
            className={itemClass}
          >
            <Cloud className="h-4 w-4" />
            {english ? "Import from cloud storage" : "从云存储导入"}
          </button>
          <button
            type="button"
            onClick={() => {
              setOpen(false);
              setConnectorsOpen(false);
              setAlertsOpen(false);
              if (onDrawMolecule) onDrawMolecule();
              else setDrawing(true);
            }}
            className={itemClass}
          >
            <Hexagon className="h-4 w-4" />
            {english ? "Draw molecule" : "绘制分子"}
          </button>
          <div className="my-1 h-px bg-border" />
          <button
            type="button"
            onClick={() => {
              if (onComposerTrigger) {
                setOpen(false);
                onComposerTrigger("@");
              } else {
                go("/capabilities");
              }
            }}
            className={itemClass}
          >
            <Atom className="h-4 w-4" />
            <span className="flex-1">{english ? "Resources" : "资源"}</span>
            <span className="flex items-center gap-1 text-[11px] tracking-normal text-muted-foreground">
              {english ? "Type" : "输入"}
              <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px]">#</kbd>
            </span>
          </button>
          <button
            type="button"
            onClick={() => {
              if (onComposerTrigger && onAttachSkill) {
                setOpen(false);
                onComposerTrigger("+");
              } else if (onAttachSkill) {
                setOpen(false);
                setSkillQuery("");
                setSkillOpen(true);
              } else {
                go("/skills");
              }
            }}
            className={itemClass}
          >
            <Zap className="h-4 w-4" />
            <span className="flex-1">{english ? "Skills" : "技能"}</span>
            <span className="flex items-center gap-1 text-[11px] tracking-normal text-muted-foreground">
              {english ? "Type" : "输入"}
              <kbd className="rounded border bg-muted px-1.5 py-0.5 font-mono text-[10px]">+</kbd>
            </span>
          </button>
          <div className="my-1 h-px bg-border" />
          <div
            ref={connectorRef}
            className="relative"
            onMouseEnter={showConnectors}
            onMouseLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setConnectorsOpen(false);
            }}
          >
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={connectorsOpen}
              data-testid="composer-connectors-trigger"
              onClick={showConnectors}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") {
                  e.preventDefault();
                  showConnectors();
                }
                if (e.key === "ArrowLeft") setConnectorsOpen(false);
              }}
              className={cn(itemClass, "data-[open=true]:bg-accent")}
              data-open={connectorsOpen}
            >
              <Plug className="h-4 w-4" />
              <span className="flex-1">{english ? "Connectors" : "连接器"}</span>
              <ChevronRight className="h-3 w-3 text-muted-foreground" />
            </button>
            {connectorsOpen ? (
              <div
                role="menu"
                aria-label={english ? "Connectors" : "连接器"}
                data-testid="composer-connectors-menu"
                style={connectorPosition}
                className={menuSurface}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => go("/settings?section=connectors")}
                  className={itemClass}
                >
                  <Plug className="h-4 w-4" />
                  {english ? "Manage connectors" : "管理连接器"}
                </button>
                <div className="my-1 h-px bg-border" />
                {connectors.map((connector) => (
                  <button
                    key={connector.key}
                    type="button"
                    role="menuitem"
                    onClick={() => go("/settings?section=connectors")}
                    className={itemClass}
                  >
                    <span className="flex-1">{connector.name}</span>
                    <span className="text-[10px] text-muted-foreground">
                      {connector.connected
                        ? english ? "Connected" : "已连接"
                        : connector.enabled
                          ? english ? "Enabled" : "已启用"
                          : english ? "Not enabled" : "未启用"}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>
          <button
            type="button"
            onClick={() => go("/settings?section=integrations")}
            className={itemClass}
          >
            <LayoutGrid className="h-4 w-4" />
            {english ? "External integrations" : "外部集成"}
          </button>
          <div className="my-1 h-px bg-border" />
          <div
            ref={alertsRef}
            className="relative"
            onMouseEnter={showAlerts}
            onMouseLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setAlertsOpen(false);
            }}
          >
            <button
              type="button"
              aria-haspopup="menu"
              aria-expanded={alertsOpen}
              data-testid="composer-alerts-trigger"
              onClick={showAlerts}
              onKeyDown={(e) => {
                if (e.key === "ArrowRight") {
                  e.preventDefault();
                  showAlerts();
                }
                if (e.key === "ArrowLeft") setAlertsOpen(false);
              }}
              className={cn(itemClass, "data-[open=true]:bg-accent")}
              data-open={alertsOpen}
            >
              <Bell className="h-4 w-4" />
              <span className="flex-1">{english ? "Alerts" : "提醒"}</span>
              <ChevronRight className="h-3 w-3 text-muted-foreground" />
            </button>
            {alertsOpen ? (
              <div
                role="menu"
                aria-label={english ? "Alerts" : "提醒"}
                data-testid="composer-alerts-menu"
                style={alertsPosition}
                className={menuSurface}
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => go("/settings?section=scheduled")}
                  className={itemClass}
                >
                  <Bell className="h-4 w-4" />
                  {english ? "Manage alerts" : "管理提醒"}
                </button>
              </div>
            ) : null}
          </div>
        </div>,
        document.body,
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
      {drawing && <MoleculeDialog english={english} onCancel={() => setDrawing(false)} onAdd={async file => Boolean(await upload([file]))} />}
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

      <Dialog open={picker !== null && !disabled} onOpenChange={(value) => { if (!value) setPicker(null); }}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>
              {picker === "cloud"
                ? english ? "Import from cloud storage" : "从云存储导入"
                : english ? "Select from uploaded files" : "从已上传文件选择"}
            </DialogTitle>
            <DialogDescription>
              {picker === "cloud"
                ? english ? "Attach files from your BioAgent Cloud Drive to this message." : "从你的 BioAgent 云盘中选择要添加到本轮消息的文件。"
                : english ? "Attach files already uploaded to your workspace." : "添加已上传到工作区的文件。"}</DialogDescription>
          </DialogHeader>
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {loading ? (
              <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
                <Loader2 className="h-4 w-4 animate-spin" /> {english ? "Loading files…" : "正在读取文件…"}</div>
            ) : filesError ? (
              <div className="flex items-center justify-center gap-2 px-2 py-6 text-xs text-muted-foreground">
                {english ? "Could not load files." : "无法读取文件。"}
                <Button type="button" variant="outline" size="sm" onClick={() => void loadFiles()}>
                  {english ? "Retry" : "重试"}
                </Button>
              </div>
            ) : files.length === 0 ? (
              <p className="px-2 py-8 text-center text-xs text-muted-foreground">
                {english ? "No files yet. Upload a file first." : "暂无文件，请先上传。"}</p>
            ) : (
              files.map((f) => {
                const checked = picked.has(f.id);
                return (
                  <label
                    key={f.id}
                    data-testid="composer-picker-row"
                    className={cn(
                      "flex cursor-pointer items-center gap-2 rounded-md border px-2 py-2 text-xs transition-colors",
                      checked ? "border-primary/40 bg-accent" : "border-transparent hover:bg-muted/60",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      aria-label={f.name}
                      onChange={(event) => {
                        const nextChecked = event.target.checked;
                        setPicked((prev) => {
                          const next = new Set(prev);
                          if (nextChecked) next.add(f.id);
                          else next.delete(f.id);
                          return next;
                        });
                      }}
                      className="h-3.5 w-3.5 accent-primary"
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
                    {checked ? <Check className="h-3.5 w-3.5 shrink-0 text-primary" /> : null}
                  </label>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setPicker(null)}>
              {english ? "Cancel" : "取消"}</Button>
            <Button
              type="button"
              disabled={loading || filesError || picked.size === 0}
              onClick={() => {
                attachFiles(files.filter((file) => picked.has(file.id)).map((file) => ({
                  id: file.id,
                  name: file.name,
                  method: file.uploadMethod === "chunked" || file.uploadMethod === "object_store" ? file.uploadMethod : "direct",
                })));
                setPicker(null);
              }}
            >
              {english ? "Add" : "添加"}{picked.size > 0 ? ` (${picked.size})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={skillOpen && !disabled} onOpenChange={setSkillOpen}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          <DialogHeader>
            <DialogTitle>{english ? "Attach a skill" : "附加技能"}</DialogTitle>
            <DialogDescription>
              {english ? "Choose a skill to add to this message." : "选择要添加到本轮消息的技能。"}</DialogDescription>
          </DialogHeader>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
            <input
              value={skillQuery}
              onChange={(e) => setSkillQuery(e.target.value)}
              placeholder={english ? "Search skills…" : "搜索技能…"}
              aria-label={english ? "Search skills" : "搜索技能"}
              className="w-full rounded-md border border-border bg-background py-1.5 pl-8 pr-2 text-xs outline-none focus:border-foreground"
            />
          </div>
          <div className="max-h-[360px] space-y-1 overflow-y-auto rounded-lg border border-border p-2">
            {BIOAGENT_SKILLS.filter((skill) => {
              if (!skill.enabled) return false;
              const q = skillQuery.trim().toLowerCase();
              return !q || [skill.name, skill.description, skillDisplayName(skill.id, skill.name), skillDescZh(skill.id, skill.description)]
                .some((value) => value.toLowerCase().includes(q));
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
                  <span className="block truncate font-medium text-foreground">{english ? skill.name : skillDisplayName(skill.id, skill.name)}</span>
                  <span className="line-clamp-2 text-[10px] leading-snug text-muted-foreground">{english ? skill.description : skillDescZh(skill.id, skill.description)}</span>
                </span>
                <span className="shrink-0 rounded border border-border px-1 py-0.5 text-[9px] text-muted-foreground">
                  {english ? skill.category : categoryZh(skill.category)}
                </span>
              </button>
            ))}
          </div>
          <DialogFooter>
            <Button variant="outline" type="button" onClick={() => setSkillOpen(false)}>
              {english ? "Cancel" : "取消"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
