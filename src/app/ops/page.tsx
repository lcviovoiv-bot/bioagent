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

type DiscountProduct = {
  id: string;
  sku: string;
  name: string;
  brand: string;
  spec: string;
  discountPercent: number;
  originalPrice: string;
  salePrice: string;
};

export default function OpsPage() {
  const [orders, setOrders] = useState<Order[]>([]);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [discountProducts, setDiscountProducts] = useState<DiscountProduct[]>([]);
  const [discountBrands, setDiscountBrands] = useState<string[]>([]);
  const [discountFilter, setDiscountFilter] = useState("全部品牌");
  const [discountDraft, setDiscountDraft] = useState<Record<string, string>>({});
  const [discountLoading, setDiscountLoading] = useState(true);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [discountSaveError, setDiscountSaveError] = useState<string | null>(null);
  const [discountSaving, setDiscountSaving] = useState(false);
  const [brandPercent, setBrandPercent] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [pasting, setPasting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [catalogQ, setCatalogQ] = useState("");
  const [catalogHits, setCatalogHits] = useState<
    { sku: string; name: string; brand: string; cas: string; salePrice: string; stock: number }[]
  >([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogImporting, setCatalogImporting] = useState(false);
  const catalogFileRef = useRef<HTMLInputElement | null>(null);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement | null>(null);

  function load() {
    fetch("/api/ops")
      .then((r) => r.json())
      .then(setOrders)
      .catch(() => {});
    setDiscountLoading(true);
    fetch("/api/ops/discounts")
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: { brands: string[]; products: DiscountProduct[] }) => {
        setDiscountBrands(data.brands);
        setDiscountProducts(data.products);
        setDiscountDraft(Object.fromEntries(data.products.map((p) => [p.id, String(p.discountPercent)])));
        setDiscountError(null);
      })
      .catch(() => setDiscountError("折扣目录加载失败，请刷新重试"))
      .finally(() => setDiscountLoading(false));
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
  function loadCatalog(q = catalogQ) {
    const qs = new URLSearchParams();
    if (q.trim()) qs.set("q", q.trim());
    qs.set("limit", "20");
    fetch(`/api/ops/catalog?${qs}`)
      .then((r) => r.json())
      .then((data: { total?: number; products?: typeof catalogHits }) => {
        setCatalogTotal(data.total ?? 0);
        setCatalogHits(data.products ?? []);
      })
      .catch(() => {});
  }

  useEffect(() => {
    load();
    loadCatalog("");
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
      const warnings = (data.warnings as string[] | undefined) ?? [];
      if (!res.ok && !saved.length) {
        const msg = data.error || "上传失败";
        setUploadError(msg);
        toast.error(msg);
        return;
      }
      if (saved.length) {
        toast.success(`已写入 ${saved.length} 篇，客服下一句就会检索到`);
      }
      if (warnings.length) {
        const msg = [...new Set(warnings)].join("；");
        setUploadError(msg);
        toast.message(msg);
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
        <h2 className="text-lg font-semibold">商品目录索引</h2>
        <p className="mt-1 text-sm text-neutral-500">
          品牌表按 CAS 导入与对齐；货号仅品牌内标识（可跨品牌重复）。检索最多 20 条；比价：名称命中 → 取 CAS → 拉齐各品牌，再按包装分组。无 CAS 耗材走 compareGroup。xlsx 请走本区或履约上传。
        </p>
        <div className="mt-3 space-y-3 rounded-xl border bg-white p-4">
          <p className="text-sm text-neutral-600">当前目录 {catalogTotal} 条（brand+sku）</p>
          <div className="flex flex-wrap gap-2">
            <Input
              className="max-w-xs"
              placeholder="名称 / CAS / 货号，例如 乙腈 或 75-05-8"
              value={catalogQ}
              onChange={(e) => setCatalogQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") loadCatalog(catalogQ);
              }}
            />
            <Button variant="secondary" onClick={() => loadCatalog(catalogQ)}>
              检索
            </Button>
            <Button
              variant="secondary"
              disabled={catalogImporting}
              onClick={async () => {
                setCatalogImporting(true);
                try {
                  const res = await fetch("/api/ops/catalog-import", {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ fromKnowledge: true }),
                  });
                  const data = await res.json();
                  if (!res.ok) {
                    toast.error(data.error || "导入失败");
                    return;
                  }
                  toast.success(`已从阿拉丁 Markdown 导入 ${data.upserted} 条`);
                  load();
                  loadCatalog(catalogQ);
                } catch {
                  toast.error("导入失败");
                } finally {
                  setCatalogImporting(false);
                }
              }}
            >
              {catalogImporting ? "导入中…" : "导入知识库中的阿拉丁表"}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input ref={catalogFileRef} type="file" accept=".xlsx,.xls,.csv,.md" />
            <Button
              className="pressable rounded-full bg-[#007aff]"
              disabled={catalogImporting}
              onClick={async () => {
                const f = catalogFileRef.current?.files?.[0];
                if (!f) {
                  toast.error("请选择 xlsx/csv/md");
                  return;
                }
                setCatalogImporting(true);
                const form = new FormData();
                form.append("file", f);
                try {
                  const res = await fetch("/api/ops/catalog-import", { method: "POST", body: form });
                  const data = await res.json();
                  if (!res.ok) {
                    toast.error(data.error || "导入失败");
                    return;
                  }
                  toast.success(`已写入目录 ${data.upserted} 条`);
                  if (catalogFileRef.current) catalogFileRef.current.value = "";
                  load();
                  loadCatalog(catalogQ);
                } catch {
                  toast.error("导入失败");
                } finally {
                  setCatalogImporting(false);
                }
              }}
            >
              上传到目录索引
            </Button>
          </div>
          <ul className="space-y-1 text-sm">
            {catalogHits.map((p) => (
              <li key={`${p.brand}-${p.sku}`} className="rounded-lg border px-3 py-2">
                <span className="font-medium">{p.name}</span>
                <span className="text-neutral-500">
                  {" "}
                  · {p.brand} · {p.sku} · {p.cas || "无CAS"} · {p.salePrice} · 库存 {p.stock}
                </span>
              </li>
            ))}
          </ul>
          {!catalogHits.length && <p className="text-sm text-neutral-400">无命中。先导入目录或换关键词。</p>}
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">品牌/商品折扣</h2>
        <p className="mt-1 text-sm text-neutral-500">
          仅试剂耗材可设折扣。0 为无折扣，最高 90%。报价卡会展示原价、折扣与优惠价；检测服务仍按原价。
        </p>
        <div className="mt-3 rounded-xl border bg-white p-4">
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-sm">
              筛选品牌
              <select
                className="mt-1 block h-9 rounded-md border bg-transparent px-2 text-sm"
                value={discountFilter}
                onChange={(e) => setDiscountFilter(e.target.value)}
              >
                <option>全部品牌</option>
                {discountBrands.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            </label>
            {discountFilter !== "全部品牌" && (
              <>
                <label className="text-sm">
                  整品牌折扣 %
                  <Input
                    className="mt-1 w-28"
                    inputMode="numeric"
                    placeholder="例如 8"
                    value={brandPercent}
                    onChange={(e) => setBrandPercent(e.target.value)}
                  />
                </label>
                <Button
                  variant="secondary"
                  disabled={discountSaving}
                  onClick={async () => {
                    setDiscountSaveError(null);
                    if (!brandPercent.trim()) {
                      setDiscountSaveError("请填写整品牌折扣百分比");
                      toast.error("请填写整品牌折扣百分比");
                      return;
                    }
                    setDiscountSaving(true);
                    try {
                      const res = await fetch("/api/ops/discounts", {
                        method: "PATCH",
                        headers: { "Content-Type": "application/json" },
                        body: JSON.stringify({
                          brand: discountFilter,
                          discountPercent: Number(brandPercent),
                        }),
                      });
                      const data = await res.json();
                      if (!res.ok) {
                        const msg = data.error || "保存失败";
                        setDiscountSaveError(msg);
                        toast.error(msg);
                        return;
                      }
                      setDiscountBrands(data.brands);
                      setDiscountProducts(data.products);
                      setDiscountDraft(
                        Object.fromEntries(data.products.map((p: DiscountProduct) => [p.id, String(p.discountPercent)])),
                      );
                      toast.success(`已为「${discountFilter}」设置折扣`);
                    } catch {
                      setDiscountSaveError("网络异常，保存失败");
                      toast.error("网络异常，保存失败");
                    } finally {
                      setDiscountSaving(false);
                    }
                  }}
                >
                  应用到该品牌
                </Button>
              </>
            )}
          </div>
          {discountLoading && <p className="mt-3 text-sm text-neutral-400">正在加载商品折扣…</p>}
          {discountError && <p className="mt-3 text-sm text-red-600">{discountError}</p>}
          {!discountLoading && !discountError && discountProducts.length === 0 && (
            <p className="mt-3 text-sm text-neutral-400">暂无试剂商品，无法设置折扣。</p>
          )}
          <div className="mt-3 space-y-4">
            {(discountFilter === "全部品牌" ? discountBrands : [discountFilter]).map((brand) => {
              const rows = discountProducts.filter((p) => p.brand === brand);
              if (!rows.length) return null;
              return (
                <div key={brand}>
                  <p className="mb-2 text-sm font-medium">{brand}</p>
                  <ul className="space-y-2">
                    {rows.map((p) => (
                      <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm">
                        <div>
                          <p className="font-medium">
                            {p.name} · {p.sku}
                          </p>
                          <p className="text-xs text-neutral-500">
                            原价 {p.originalPrice} · 优惠价 {p.salePrice}
                          </p>
                        </div>
                        <label className="flex items-center gap-1 text-xs text-neutral-500">
                          折扣 %
                          <Input
                            className="h-8 w-16"
                            inputMode="numeric"
                            value={discountDraft[p.id] ?? String(p.discountPercent)}
                            onChange={(e) => setDiscountDraft((d) => ({ ...d, [p.id]: e.target.value }))}
                          />
                        </label>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>
          {discountSaveError && <p className="mt-3 text-sm text-red-600">{discountSaveError}</p>}
          <Button
            className="pressable mt-4 rounded-full bg-[#007aff]"
            disabled={discountSaving || discountLoading || !discountProducts.length}
            onClick={async () => {
              setDiscountSaveError(null);
              const visible =
                discountFilter === "全部品牌"
                  ? discountProducts
                  : discountProducts.filter((p) => p.brand === discountFilter);
              if (!visible.length) {
                setDiscountSaveError("当前没有可保存的商品");
                toast.error("当前没有可保存的商品");
                return;
              }
              const items = visible.map((p) => ({
                id: p.id,
                discountPercent: Number(discountDraft[p.id]),
              }));
              if (items.some((i) => !Number.isFinite(i.discountPercent))) {
                setDiscountSaveError("请填写 0–90 的折扣百分比");
                toast.error("请填写 0–90 的折扣百分比");
                return;
              }
              setDiscountSaving(true);
              try {
                const res = await fetch("/api/ops/discounts", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ items }),
                });
                const data = await res.json();
                if (!res.ok) {
                  const msg = data.error || "保存失败";
                  setDiscountSaveError(msg);
                  toast.error(msg);
                  return;
                }
                setDiscountBrands(data.brands);
                setDiscountProducts(data.products);
                setDiscountDraft(
                  Object.fromEntries(data.products.map((p: DiscountProduct) => [p.id, String(p.discountPercent)])),
                );
                toast.success("折扣已保存，新报价将按优惠价计算");
              } catch {
                setDiscountSaveError("网络异常，保存失败");
                toast.error("网络异常，保存失败");
              } finally {
                setDiscountSaving(false);
              }
            }}
          >
            {discountSaving ? "保存中…" : "保存折扣"}
          </Button>
        </div>
      </section>

      <section>
        <h2 className="text-lg font-semibold">知识库</h2>
        <p className="mt-1 text-sm text-neutral-500">
          政策、取样、开票、分析测试说明可粘贴或上传（.md / .txt / .pdf / .docx / xlsx）。阿拉丁 Sheet1_001 已拆成知识库 Markdown（`aladdin-sheet1-001-p01.md` 起），客服可按货号/名称检索；报价库存仍以商品目录为准。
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
            accept=".md,.txt,.pdf,.docx,.xlsx,.xls,text/markdown,text/plain,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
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
