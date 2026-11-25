"use client";

import { useEffect, useState } from "react";
import { authHeaders } from "@/lib/client-auth";

export type ReplayFile = { id: string; name: string; url: string; size: number };

async function fetchFile(file: ReplayFile, signal?: AbortSignal) {
  const response = await fetch(file.url, { cache: "no-store", headers: authHeaders(), signal });
  if (!response.ok) throw new Error("文件已无法访问，请重新打开分享链接。");
  return response;
}

function Preview({ file }: { file: ReplayFile }) {
  const [content, setContent] = useState("正在加载预览…");
  const canPreview = file.size <= 1024 * 1024 && /\.(?:csv|tsv|txt|json|ipynb|md|py|r|log)$/i.test(file.name);
  useEffect(() => {
    if (!canPreview) return;
    const controller = new AbortController();
    fetchFile(file, controller.signal).then(response => response.text()).then(text => {
      if (!controller.signal.aborted) setContent(text || "文件为空。");
    }).catch(() => {
      if (!controller.signal.aborted) setContent("无法读取预览，请重新打开分享链接。");
    });
    return () => controller.abort();
  }, [file, canPreview]);
  return <pre className="mt-2 max-h-72 overflow-auto rounded border bg-muted/30 p-3 text-xs">{canPreview ? content : "此文件可下载后查看。"}</pre>;
}

export function ReplayFiles({ files, previewFileIds, activeFileId }: { files: ReplayFile[]; previewFileIds: string[]; activeFileId?: string | null }) {
  const [open, setOpen] = useState(previewFileIds);
  const [active, setActive] = useState(activeFileId ?? previewFileIds[0]);
  const [error, setError] = useState("");
  const selected = files.find(file => file.id === active);
  if (!files.length) return null;

  async function download(file: ReplayFile) {
    setError("");
    try {
      const response = await fetchFile(file);
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = file.name;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      setError("下载失败，请重新打开分享链接。");
    }
  }

  return <section className="mb-6 rounded-lg border p-4" aria-label="分享文件">
    <h2 className="mb-2 font-medium">分享文件</h2>
    <ul className="space-y-1 text-sm">{files.map(file => <li key={file.id} className="flex items-center justify-between gap-4">
      <button className="truncate text-left underline" onClick={() => {
        setOpen(ids => ids.includes(file.id) ? ids : [...ids, file.id]);
        setActive(file.id);
      }}>{file.name}</button>
      <button aria-label={"下载 " + file.name} onClick={() => void download(file)}>下载</button>
    </li>)}</ul>
    {error && <p role="alert">{error}</p>}
    {open.length > 0 && <div className="mt-4 flex flex-wrap gap-2" aria-label="文件预览">
      {open.map(id => files.find(file => file.id === id)).map(file => file && <button key={file.id}
        aria-pressed={active === file.id} className="rounded border px-2 py-1 text-sm aria-pressed:bg-muted"
        onClick={() => setActive(file.id)}>{file.name}</button>)}
    </div>}
    {selected && <Preview file={selected} key={selected.id} />}
  </section>;
}
