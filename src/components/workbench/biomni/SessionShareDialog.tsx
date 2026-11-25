"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { Dialog } from "@base-ui/react/dialog";
import { Check, Copy, Eye, FileText, Link2, Share2, Unlink2, X } from "lucide-react";
import { authHeaders } from "@/lib/client-auth";
import { useI18n } from "@/lib/i18n";

type Access = "anyone" | "invited";
type ShareLink = { token: string; url: string; access: Access; invitedUserIds?: string[] };
type ShareDetails = {
  links: ShareLink[];
  eligibleFiles: { id: string; name: string }[];
  inviteCandidates: { userId: string; name: string }[];
};
type Props = { open: boolean; onClose: () => void; title: string; conversationId: string; onSharedChange?: (shared: boolean) => void };

const outlineButton = "inline-flex items-center justify-center gap-1.5 rounded-md border border-border px-3 text-xs font-medium hover:bg-muted disabled:opacity-50";
const primaryButton = "inline-flex items-center justify-center gap-1.5 bg-primary text-sm font-medium text-primary-foreground hover:bg-primary/90 disabled:opacity-50";

function toggle(ids: string[], id: string) {
  return ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id];
}

/** ChatSession is keyed by task. A slow initial read must not undo a later mutation. */
export function useSessionShareStatus(conversationId: string | null) {
  const [isShared, setShared] = useState(false);
  const revision = useRef(0);
  const onSharedChange = useCallback((shared: boolean) => {
    revision.current += 1;
    setShared(shared);
  }, []);
  useEffect(() => {
    if (!conversationId) return;
    const controller = new AbortController();
    const start = revision.current;
    const query = new URLSearchParams({ conversationId, statusOnly: "1" });
    void fetch("/api/share?" + query, { headers: authHeaders(), signal: controller.signal, cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) return;
        const body = await response.json();
        if (!controller.signal.aborted && start === revision.current && typeof body.isShared === "boolean") setShared(body.isShared);
      })
      .catch(() => { /* The dialog can still retry its independent settings read. */ });
    return () => controller.abort();
  }, [conversationId]);
  return { isShared, onSharedChange };
}

export function ShareDialog({ open, onClose, title, conversationId, onSharedChange }: Props) {
  const popupRef = useRef<HTMLDivElement>(null);
  const { locale } = useI18n();
  const label = (zh: string, en: string) => locale === "en" ? en : zh;
  if (!open) return null;
  return (
    <Dialog.Root open onOpenChange={(next) => { if (!next) onClose(); }}>
      <Dialog.Portal>
        <Dialog.Backdrop className="fixed inset-0 z-50 bg-black/80" />
        <Dialog.Popup ref={popupRef} initialFocus={popupRef} className="fixed top-1/2 left-1/2 z-50 max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-md -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-lg border border-border bg-background p-6 text-foreground shadow-lg outline-none">
          <header className="space-y-1.5 pr-4">
            <Dialog.Title className="flex items-center gap-2 text-lg leading-none font-semibold tracking-tight"><Share2 className="size-5" />{label("分享会话", "Share session")}</Dialog.Title>
            <Dialog.Description className="break-words text-sm text-muted-foreground">{title}</Dialog.Description>
          </header>
          <Dialog.Close aria-label={label("关闭", "Close")} className="absolute top-4 right-4 rounded-sm p-0.5 text-muted-foreground hover:text-foreground"><X className="size-4" /></Dialog.Close>
          <div className="mt-8 mb-4">
            <SessionShareContent conversationId={conversationId} onSharedChange={onSharedChange} />
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

type ContentProps = Pick<Props, "conversationId" | "onSharedChange"> & { title?: string };

export function SessionShareContent(props: ContentProps) {
  return <SessionShareForm key={props.conversationId} {...props} />;
}

function SessionShareForm({ conversationId, title, onSharedChange }: ContentProps) {
  const { locale } = useI18n();
  const label = (zh: string, en: string) => locale === "en" ? en : zh;
  const [details, setDetails] = useState<ShareDetails | null>(null);
  const [link, setLink] = useState<ShareLink | null>(null);
  const [access, setAccess] = useState<Access>("anyone");
  const [invited, setInvited] = useState<string[]>([]);
  const [includeFiles, setIncludeFiles] = useState(true);
  const [selected, setSelected] = useState<string[]>([]);
  const [activeFileId, setActiveFileId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"load" | "save" | "copy" | "revoke" | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/share?conversationId=" + encodeURIComponent(conversationId), {
          headers: authHeaders(), cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) throw new Error("load");
        const data: ShareDetails = await response.json();
        if (controller.signal.aborted) return;
        setDetails(data);
        const current = data.links[0];
        onSharedChange?.(Boolean(current));
        if (current) {
          setLink(current);
          setAccess(current.access);
          setInvited(current.invitedUserIds ?? []);
        }
      } catch {
        if (!controller.signal.aborted) setError("load");
      }
    }
    void load();
    return () => controller.abort();
  }, [conversationId, attempt, onSharedChange]);

  async function save(nextAccess: Access, nextInvited: string[]) {
    if (busy || !details) return;
    setError(null);
    setBusy(true);
    try {
      const recipients = nextAccess === "invited" ? nextInvited : [];
      const primary = selected.length === 1 ? selected[0] : activeFileId;
      const response = await fetch("/api/share", {
        method: link ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: JSON.stringify(link
          ? { token: link.token, access: nextAccess, invitedUserIds: recipients }
          : {
            conversationId, access: nextAccess, includeFiles, invitedUserIds: recipients,
            previewFileIds: includeFiles ? selected : [],
            activeFileId: includeFiles ? primary : null,
          }),
      });
      if (!response.ok) throw new Error("save");
      const body: { link: ShareLink } = await response.json();
      setDetails({ ...details, links: [body.link, ...details.links.filter((previous) => previous.token !== body.link.token)] });
      setLink(body.link);
      onSharedChange?.(true);
      setAccess(body.link.access);
      setInvited(body.link.invitedUserIds ?? recipients);
      setCopied(false);
    } catch {
      setError("save");
    } finally {
      setBusy(false);
    }
  }

  function changeAccess(next: Access) {
    if (link) void save(next, invited);
    else setAccess(next);
  }

  function changeInvited(id: string) {
    const ids = toggle(invited, id);
    if (link) void save(access, ids);
    else setInvited(ids);
  }

  function togglePreview(id: string) {
    const next = toggle(selected, id);
    setSelected(next);
    if (next.includes(id)) {
      if (next.length === 1) setActiveFileId(id);
    } else if (activeFileId === id) {
      setActiveFileId(next.length === 1 ? next[0] : null);
    }
  }

  async function revoke() {
    if (!link || !details || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch("/api/share?token=" + encodeURIComponent(link.token), { method: "DELETE", headers: authHeaders() });
      if (!response.ok) throw new Error("revoke");
      const remaining = details.links.filter((previous) => previous.token !== link.token);
      const current = remaining[0];
      setDetails({ ...details, links: remaining });
      setLink(current ?? null);
      setAccess(current?.access ?? "anyone");
      setInvited(current?.invitedUserIds ?? []);
      onSharedChange?.(Boolean(current));
      setSelected([]);
      setActiveFileId(null);
      setIncludeFiles(true);
      setCopied(false);
    } catch {
      setError("revoke");
    } finally {
      setBusy(false);
    }
  }

  async function copyLink() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link.url);
      setCopied(true);
      setError(null);
    } catch {
      setError("copy");
    }
  }

  const copyText = copied ? label("已复制", "Copied") : label("复制链接", "Copy link");
  const errors = {
    load: label("未能加载分享设置。", "Could not load sharing settings."),
    save: label("未能保存分享设置，请重试。", "Could not save sharing settings. Try again."),
    revoke: label("撤销失败，原链接仍然有效。", "Could not revoke the link. It remains active."),
    copy: label("未能复制，请手动选择并复制链接。", "Select and copy the link manually."),
  };

  const accessControls = (
    <fieldset disabled={busy} className="space-y-2">
      <legend className={link ? "sr-only" : "mb-2.5 text-sm font-medium"}>Access</legend>
      {(["anyone", "invited"] as const).map((mode) => (
        <label key={mode} className="flex cursor-pointer items-center gap-2 text-sm leading-5">
          <input type="radio" name="createShareMode" value={mode} checked={access === mode} onChange={() => changeAccess(mode)} className="size-3.5 accent-primary" />
          {mode === "anyone" ? "Anyone with the link" : "Only invited users"}
        </label>
      ))}
      {access === "invited" && (
        <div className="space-y-2 pt-1">
          <p className="text-xs leading-5 text-muted-foreground">
            {invited.length ? label("获邀成员登录后即可查看回放。", "Invited members can sign in to view the replay.") : label("尚未选择成员，目前只有你能查看回放。", "Only you can view this replay until you select a member.")}
          </p>
          {!!details?.inviteCandidates?.length && (
            <fieldset className="max-h-32 overflow-y-auto rounded-md border border-border px-2.5 py-1">
              <legend className="px-1 text-xs text-muted-foreground">{label("选择工作区成员", "Choose workspace members")}</legend>
              {details.inviteCandidates.map((member) => (
                <label key={member.userId} className="flex cursor-pointer items-center gap-2 py-1 text-sm">
                  <input type="checkbox" checked={invited.includes(member.userId)} onChange={() => changeInvited(member.userId)} className="accent-primary" />
                  {member.name}
                </label>
              ))}
            </fieldset>
          )}
        </div>
      )}
    </fieldset>
  );

  return (
    <div className="space-y-3" role={title ? "group" : undefined} aria-label={title}>
      {!details ? (
        !error && <p role="status" className="text-sm text-muted-foreground">{label("正在加载…", "Loading…")}</p>
      ) : !link ? (
        <>
          <p className="text-sm leading-5 text-muted-foreground">{label("创建公开链接，让任何人无需登录即可查看此会话的回放。您可以随时撤销访问权限。", "Create a public link so anyone can view this session replay without signing in. You can revoke access at any time.")}</p>
          {accessControls}
          <label className="flex cursor-pointer items-start gap-3 py-1">
            <input type="checkbox" disabled={busy} checked={includeFiles} onChange={(event) => {
              setIncludeFiles(event.target.checked);
              setSelected([]);
              setActiveFileId(null);
            }} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span className="space-y-1">
              <span className="block text-sm font-medium">{label("包含BioAgent生成的文件", "Include files generated by BioAgent")}</span>
              <span className="block text-xs leading-5 text-muted-foreground">{label("分享此会话中BioAgent生成的结果文件，以便查看者可以从回放中预览和下载。", "Share files generated by BioAgent in this session so viewers can preview and download them from the replay.")}</span>
              <span className="block text-xs leading-5 text-muted-foreground">{label("这仅适用于会话回放中BioAgent生成的文件。", "This applies only to files generated by BioAgent in the session replay.")}</span>
            </span>
          </label>
          {includeFiles && !!details.eligibleFiles?.length && (
            <fieldset disabled={busy} className="ml-7 space-y-1 pt-3">
              <legend className="mb-1 flex items-center gap-1.5 text-xs font-medium"><Eye className="size-3.5 text-muted-foreground" />Open files in preview</legend>
              <p className="text-xs leading-4 text-muted-foreground">Select files to automatically open as preview tabs when viewers access the shared link.</p>
              <div className="mt-1 max-h-40 divide-y divide-border overflow-y-auto rounded-md border border-border">
                {details.eligibleFiles.map((file) => {
                  const checked = selected.includes(file.id);
                  const isPrimary = activeFileId === file.id;
                  return (
                    <div key={file.id} className="flex items-center gap-2 px-3 py-1.5 text-xs leading-4 hover:bg-muted/50">
                      <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                        <input type="checkbox" checked={checked} onChange={() => togglePreview(file.id)} className="size-3.5 shrink-0 accent-primary" />
                        <FileText className="size-3.5 shrink-0 text-muted-foreground" /><span className="truncate" title={file.name}>{file.name}</span>
                      </label>
                      {checked && selected.length > 1 && (
                        <button type="button" onClick={() => setActiveFileId(file.id)} aria-pressed={isPrimary}
                          title={isPrimary ? "This file will open in the primary tab" : "Set as the primary tab"}
                          className={"shrink-0 rounded-md border px-2 py-0.5 text-[10px] transition-colors " +
                            (isPrimary ? "border-primary bg-primary font-medium text-primary-foreground shadow-sm" : "border-border bg-background text-foreground hover:bg-muted")}>
                          {isPrimary ? "Primary Tab" : "Set primary"}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              {selected.length > 1 && !activeFileId && (
                <p className="text-xs text-amber-600">Select which file should open in the primary tab when the link is opened.</p>
              )}
            </fieldset>
          )}
          <button type="button" disabled={busy} onClick={() => void save(access, invited)} className={primaryButton + " h-10 w-full rounded-full"}><Link2 className="size-4" />{label("创建分享链接", "Create share link")}</button>
        </>
      ) : (
        <>
          <div className="flex min-w-0 items-center gap-2 rounded-md bg-muted px-3 py-4">
            <Link2 className="size-4 shrink-0 text-muted-foreground" />
            <input aria-label={label("分享链接", "Share link")} readOnly value={link.url} onFocus={(e) => e.target.select()} className="min-w-0 flex-1 bg-transparent text-sm font-medium outline-none" />
            <button type="button" onClick={() => void copyLink()} aria-label={copyText} className="rounded-md p-1.5 hover:bg-background">{copied ? <Check className="size-4" /> : <Copy className="size-4" />}</button>
          </div>
          {accessControls}
          {access === "anyone" && <p className="text-xs leading-4 text-muted-foreground">{label("任何拥有此链接的人都可以无需登录即可查看实时回放。", "Anyone with this link can view the live replay without signing in.")}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <span className="mr-1 text-xs text-muted-foreground">{label("分享到：", "Share to:")}</span>
            <a href={"https://twitter.com/intent/tweet?url=" + encodeURIComponent(link.url)} target="_blank" rel="noopener noreferrer" className={outlineButton + " h-8"}><span aria-hidden="true" className="text-base leading-none">𝕏</span>X</a>
            <a href={"https://www.linkedin.com/sharing/share-offsite/?url=" + encodeURIComponent(link.url)} target="_blank" rel="noopener noreferrer" className={outlineButton + " h-8"}><span aria-hidden="true" className="rounded-[2px] bg-foreground px-0.5 font-bold leading-3.5 text-background">in</span>LinkedIn</a>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2">
            <button type="button" disabled={busy} onClick={() => void revoke()} className={outlineButton + " h-9 text-destructive"}><Unlink2 className="size-4" />{label("撤销", "Revoke")}</button>
            <button type="button" onClick={() => void copyLink()} className={primaryButton + " h-9 rounded-md px-3"}>{copied ? <Check className="size-4" /> : <Copy className="size-4" />}{copyText}</button>
          </div>
        </>
      )}
      {error && <p role="alert" className="space-x-2 text-xs text-destructive"><span>{errors[error]}</span>{error === "load" && <button type="button" onClick={() => { setError(null); setAttempt(attempt + 1); }} className="underline">{label("重试", "Retry")}</button>}</p>}
    </div>
  );
}
