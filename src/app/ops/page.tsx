"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "sonner";

type Order = {
  id: string;
  status: string;
  statusLabel: string;
  kind: string;
  total: string;
  items: { name: string }[];
};

type Doc = { id: string; file: string; title: string; preview: string };

export default function OpsPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pasting, setPasting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  function load() {
    fetch("/api/ops")
      .then((r) => r.json())
      .then(setOrders)
      .catch(() => {});
    setDocsLoading(true);
    fetch("/api/knowledge")
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: Doc[]) => {
        setDocs(data);
        setDocsError(null);
      })
      .catch(() => setDocsError("知识库列表加载失败，请刷新重试"))
      .finally(() => setDocsLoading(false));
  }
  useEffect(() => {
    load();
  }, []);

  async function act(orderId: string, action: string) {
    const res = await fetch("/api/ops", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ orderId, action }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error);
      return;
    }
    toast.success("已推进");
    load();
  }

  async function addDoc() {
    setPasting(true);
    try {
      const res = await fetch("/api/knowledge", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title, body }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "保存失败");
        return;
      }
      toast.success("已写入知识库，客服下一句就会检索到");
      setTitle("");
      setBody("");
      load();
    } catch {
      toast.error("网络异常，保存失败");
    } finally {
      setPasting(false);
    }
  }

  async function uploadDocs() {
    if (!selectedFiles.length) {
      setUploadError("请先选择文件");
      toast.error("请先选择文件");
      return;
    }
    setUploading(true);
    setUploadError(null);
    const form = new FormData();
    for (const f of selectedFiles) form.append("file", f);
    try {
      const res = await fetch("/api/knowledge", { method: "POST", body: form });
      const data = await res.json();
      const saved = (data.saved as { file: string; title: string }[] | undefined) ?? [];
      const errors = (data.errors as { name: string; error: string }[] | undefined) ?? [];
      if (!res.ok && !saved.length) {
        const msg = data.error || "上传失败";
        setUploadError(msg);
        toast.error(msg);
        return;
      }
      if (saved.length) {
        toast.success(`已写入 ${saved.length} 篇，客服下一句就会检索到`);
      }
      if (errors.length) {
        const msg = errors.map((e) => `${e.name}：${e.error}`).join("；");
        setUploadError(msg);
        toast.error(msg);
      } else {
        setSelectedFiles([]);
        if (fileRef.current) fileRef.current.value = "";
      }
      load();
    } catch {
      setUploadError("网络异常，上传失败");
      toast.error("网络异常，上传失败");
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8 p-6">
      <section>
        <h1 className="text-[28px] font-bold tracking-[-0.03em]">履约工作台</h1>
        <p className="mt-1 text-sm text-neutral-500">把待发货标为已发货，或推进检测收样/出报告。</p>
        <div className="mt-4 space-y-3">
          {orders.map((o) => (
            <div key={o.id} className="rounded-xl border bg-white p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-medium">
                    {o.id} · {o.statusLabel}
                  </p>
                  <p className="text-sm text-neutral-500">
                    {o.items.map((i) => i.name).join("、")} · {o.total}
                  </p>
                </div>
                <div className="flex gap-2">
                  {o.status === "pending_ship" && (
                    <Button className="pressable rounded-full bg-[#007aff]" onClick={() => act(o.id, "ship")}>
                      发货
                    </Button>
                  )}
                  {o.status === "awaiting_sample" && (
                    <Button onClick={() => act(o.id, "receive_sample")}>收样并开始检测</Button>
                  )}
                  {o.status === "in_testing" && (
                    <Button onClick={() => act(o.id, "finish_test")}>出报告</Button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">知识库</h2>
        <p className="mt-1 text-sm text-neutral-500">
          可粘贴 Markdown 或上传文件（.md / .txt / .pdf，单文件不超过 5MB）。PDF 会尽力抽取文本再写入；扫描件可能失败，请改用文本。客服会按内容回答政策、取样等问题。
        </p>

        <div className="mt-3 space-y-2 rounded-xl border bg-white p-4">
          <p className="text-sm font-medium">粘贴写入</p>
          <Input placeholder="标题，例如：色谱柱保养须知" value={title} onChange={(e) => setTitle(e.target.value)} />
          <Textarea
            rows={8}
            placeholder="正文。可含取样要求、报价口径、品牌手册摘要等。"
            value={body}
            onChange={(e) => setBody(e.target.value)}
          />
          <Button
            className="pressable rounded-full bg-[#007aff]"
            onClick={addDoc}
            disabled={!title.trim() || !body.trim() || pasting}
          >
            {pasting ? "写入中…" : "写入知识库"}
          </Button>
        </div>

        <div className="mt-3 space-y-2 rounded-xl border bg-white p-4">
          <p className="text-sm font-medium">上传文件</p>
          <Input
            ref={fileRef}
            type="file"
            accept=".md,.txt,.pdf,text/markdown,text/plain,application/pdf"
            multiple
            onChange={(e) => {
              setSelectedFiles(Array.from(e.target.files ?? []));
              setUploadError(null);
            }}
          />
          {selectedFiles.length > 0 && (
            <ul className="text-xs text-neutral-500">
              {selectedFiles.map((f) => (
                <li key={`${f.name}-${f.size}`}>
                  {f.name} · {(f.size / 1024).toFixed(1)} KB
                </li>
              ))}
            </ul>
          )}
          {uploadError && <p className="text-sm text-red-600">{uploadError}</p>}
          <Button
            className="pressable rounded-full bg-[#007aff]"
            onClick={uploadDocs}
            disabled={uploading || !selectedFiles.length}
          >
            {uploading ? "上传中…" : "上传到知识库"}
          </Button>
        </div>

        {docsLoading && <p className="mt-3 text-sm text-neutral-400">正在加载知识库…</p>}
        {docsError && <p className="mt-3 text-sm text-red-600">{docsError}</p>}
        {!docsLoading && !docsError && docs.length === 0 && (
          <p className="mt-3 text-sm text-neutral-400">暂无文档。粘贴或上传后会出现在这里。</p>
        )}
        <ul className="mt-3 space-y-2">
          {docs.map((d) => (
            <li key={d.id} className="rounded-lg border bg-white p-3 text-sm">
              <p className="font-medium">{d.title}</p>
              <p className="text-xs text-neutral-400">{d.file}</p>
              <p className="mt-1 text-neutral-600">{d.preview}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
