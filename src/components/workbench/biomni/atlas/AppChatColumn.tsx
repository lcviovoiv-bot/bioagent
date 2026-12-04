"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Copy, Paperclip, Send, Sparkles, ThumbsDown, ThumbsUp, X } from "lucide-react";
import { ComposerAddMenu } from "@/components/workbench/ComposerAddMenu";
import { useWorkbenchProjectId } from "@/components/workbench/project-context";
import type { ListedFile } from "@/lib/uploads/client";
import { authHeaders } from "@/lib/client-auth";
import { T, useI18n } from "@/lib/i18n";

/**
 * Left-hand chat column of the app page, copied 1:1 from the capture: the app
 * welcome message with its four bullets, the feedback row and the composer
 * ("问我任何问题..."). The "Quick Tasks / Untitled Session" top bar itself is
 * rendered by the route through the shared ChatTopbar.
 *
 * Shell strings stay mixed Chinese/English exactly as captured; the app panel is
 * the only fully-English surface.
 */
export function AppChatColumn({
  welcome,
  bullets,
  hint,
}: {
  welcome: string;
  bullets: string[];
  hint: string;
}) {
  const router = useRouter();
  const { locale } = useI18n();
  /**
   * 侧栏里用户当前选中的项目。不带上它，服务端会把这个新会话落到「最早的
   * 项目」上（`ensureProject(userId)`），用户若正停在别的项目里，会话就会被
   * 侧栏的 projectId 过滤掉、看起来像丢了。上下文由 `BiomniShell` 提供，
   * 为空（例如「全部项目」视图）时保持旧行为。
   */
  const projectId = useWorkbenchProjectId();
  const submitting = useRef(false);
  const textarea = useRef<HTMLTextAreaElement>(null);
  const [value, setValue] = useState("");
  const [files, setFiles] = useState<Pick<ListedFile, "id" | "name">[]>([]);
  const [skill, setSkill] = useState<{ id: string; name: string } | null>(null);
  const [sending, setSending] = useState(false);
  const [uploading, setUploading] = useState(false);
  const uploadInFlight = useRef(false);

  function onUploadingChange(active: boolean) {
    uploadInFlight.current = active;
    setUploading(active);
  }
  const [failed, setFailed] = useState(false);

  async function submit() {
    const query = (textarea.current?.value ?? value).trim();
    if (!query || submitting.current || uploadInFlight.current) return;
    submitting.current = true;
    setSending(true);
    setFailed(false);
    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify({
          query,
          attachmentIds: files.map((file) => file.id),
          ...(skill ? { skills: [skill.id] } : {}),
          // 新会话显式落在当前项目；服务端会校验归属（不属于用户 → 404）。
          ...(projectId ? { projectId } : {}),
        }),
      });
      if (!response.ok) throw new Error("chat_request_failed");
      const data = await response.json() as { conversationId?: unknown };
      if (typeof data.conversationId !== "string" || !data.conversationId) {
        throw new Error("chat_conversation_missing");
      }
      const search = skill ? `?skill=${encodeURIComponent(skill.id)}` : "";
      router.push(`/workbench/t/${encodeURIComponent(data.conversationId)}${search}`);
    } catch {
      setFailed(true);
      setSending(false);
      submitting.current = false;
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">

      <div className="min-h-0 flex-1 overflow-y-auto px-7 pb-6">
        <div className="w-full max-w-[400px] pt-[38px]">
          <p className="text-sm leading-6 text-foreground">{welcome}</p>
          <ul className="mt-5 list-disc space-y-2.5 pl-5 text-sm leading-6 text-foreground">
            {bullets.map((bullet) => (
              <li key={bullet}>{bullet}</li>
            ))}
          </ul>
          <div className="mt-5 flex items-center justify-end gap-4 text-muted-foreground">
            <button type="button" aria-label="有帮助" className="transition-colors hover:text-foreground">
              <ThumbsUp className="h-4 w-4" />
            </button>
            <button type="button" aria-label="没帮助" className="transition-colors hover:text-foreground">
              <ThumbsDown className="h-4 w-4" />
            </button>
            <button type="button" aria-label="复制" className="transition-colors hover:text-foreground">
              <Copy className="h-4 w-4" />
            </button>
          </div>
        </div>
      </div>

      <div className="shrink-0 px-7 pb-4">
        <div className="w-full max-w-[400px]">
          <div className="flex items-start gap-2 px-1 pb-1.5 text-[13px] text-muted-foreground">
            <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{hint}</span>
          </div>
          <div className="rounded-2xl border border-border bg-card text-card-foreground shadow-lg">
            {files.length || skill ? (
              <div className="flex flex-wrap gap-1.5 px-4 pt-3">
                {files.map((file) => (
                  <span key={file.id} className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                    <Paperclip className="h-3 w-3 shrink-0" />
                    <span className="truncate" title={file.name}>{file.name}</span>
                    <button
                      type="button"
                      aria-label={locale === "en" ? `Remove ${file.name}` : `移除 ${file.name}`}
                      disabled={sending}
                      onClick={() => setFiles((current) => current.filter((entry) => entry.id !== file.id))}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ))}
                {skill ? (
                  <span className="inline-flex max-w-full items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs">
                    <Sparkles className="h-3 w-3 shrink-0" />
                    <span className="truncate" title={skill.name}>{skill.name}</span>
                    <button
                      type="button"
                      aria-label={locale === "en" ? `Remove skill ${skill.name}` : `移除技能 ${skill.name}`}
                      disabled={sending}
                      onClick={() => setSkill(null)}
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </span>
                ) : null}
              </div>
            ) : null}
            <div className="relative">
              {!value ? (
                <div className="pointer-events-none absolute left-4 top-3 text-sm text-muted-foreground">
                  <T>{"问我任何问题..."}</T></div>
              ) : null}
              <textarea
                ref={textarea}
                value={value}
                onChange={(event) => setValue(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    void submit();
                  }
                }}
                disabled={sending}
                rows={1}
                aria-label="问我任何问题..."
                className="w-full resize-none bg-transparent px-4 pb-1 pt-3 text-sm leading-6 outline-none"
              />
            </div>
            {failed ? (
              <p role="alert" className="px-4 pb-1 text-xs text-destructive">
                {locale === "en" ? "Could not send the message. Please try again." : "消息发送失败，请重试。"}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2 px-2 pb-2">
              <div className="flex min-w-0 items-center gap-1.5">
                <ComposerAddMenu
                  onAttachFileRecords={(files) => {
                    const records = files.flatMap(({ id, name }) => id ? [{ id, name }] : []);
                    setFiles((current) => Array.from(new Map(
                      [...current, ...records].map((file) => [file.id, file]),
                    ).values()));
                  }}
                  onAttachSkill={setSkill}
                  onUploadingChange={onUploadingChange}
                  onNavigate={(href) => router.push(href)}
                  side="up"
                  size="xs"
                  disabled={sending}
                />
                {uploading && <span role="status" className="text-xs text-muted-foreground">{locale === "en" ? "Uploading…" : "上传中…"}</span>}
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  className="flex h-7 items-center gap-1 rounded-md px-2 text-sm text-muted-foreground transition-colors hover:bg-muted"
                >
                  <span>Max</span>
                  <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2">
                    <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
                <button
                  type="button"
                  aria-label="发送"
                  disabled={!value.trim() || sending || uploading}
                  onClick={() => void submit()}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-primary text-primary-foreground transition-colors hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <Send className="h-4 w-4 stroke-[3]" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
