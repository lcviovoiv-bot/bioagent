"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { OpsShell } from "@/components/ops/OpsShell";
import { OverviewSection } from "@/components/ops/OverviewSection";
import { OrdersSection } from "@/components/ops/OrdersSection";
import { KnowledgeSection } from "@/components/ops/KnowledgeSection";
import { CatalogSection } from "@/components/ops/CatalogSection";
import { DiscountsSection } from "@/components/ops/DiscountsSection";
import { SemConfigSection } from "@/components/ops/SemConfigSection";
import { PricingConfigSection } from "@/components/ops/PricingConfigSection";
import { TestOrdersSection } from "@/components/ops/TestOrdersSection";
import type {
  CatalogHit,
  DiscountProduct,
  Doc,
  OpsSectionId,
  Order,
} from "@/components/ops/types";

export default function OpsPage() {
  const [section, setSection] = useState<OpsSectionId>("orders");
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
  const [catalogHits, setCatalogHits] = useState<CatalogHit[]>([]);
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
      .then((data: { total?: number; products?: CatalogHit[] }) => {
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

  async function importCatalogFromKnowledge() {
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
  }

  async function uploadCatalogFile() {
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
  }

  async function applyBrandDiscount() {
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
  }

  async function saveDiscounts() {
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
  }

  return (
    <OpsShell active={section} onNavigate={setSection}>
      {section === "overview" && (
        <OverviewSection
          orders={orders}
          docs={docs}
          catalogTotal={catalogTotal}
          discountProducts={discountProducts}
          onNavigate={setSection}
        />
      )}
      {section === "orders" && <OrdersSection orders={orders} onAct={act} />}
      {section === "knowledge" && (
        <KnowledgeSection
          docs={docs}
          docsLoading={docsLoading}
          docsError={docsError}
          title={title}
          body={body}
          pasting={pasting}
          uploading={uploading}
          selectedFiles={selectedFiles}
          uploadError={uploadError}
          fileRef={fileRef}
          setTitle={setTitle}
          setBody={setBody}
          setSelectedFiles={setSelectedFiles}
          setUploadError={setUploadError}
          onPaste={addDoc}
          onUpload={uploadDocs}
        />
      )}
      {section === "catalog" && (
        <CatalogSection
          catalogQ={catalogQ}
          catalogHits={catalogHits}
          catalogTotal={catalogTotal}
          catalogImporting={catalogImporting}
          catalogFileRef={catalogFileRef}
          setCatalogQ={setCatalogQ}
          onSearch={() => loadCatalog(catalogQ)}
          onImportFromKnowledge={importCatalogFromKnowledge}
          onUploadFile={uploadCatalogFile}
        />
      )}
      {section === "discounts" && (
        <DiscountsSection
          discountProducts={discountProducts}
          discountBrands={discountBrands}
          discountFilter={discountFilter}
          discountDraft={discountDraft}
          discountLoading={discountLoading}
          discountError={discountError}
          discountSaveError={discountSaveError}
          discountSaving={discountSaving}
          brandPercent={brandPercent}
          setDiscountFilter={setDiscountFilter}
          setDiscountDraft={setDiscountDraft}
          setBrandPercent={setBrandPercent}
          onApplyBrand={applyBrandDiscount}
          onSave={saveDiscounts}
        />
      )}
      {section === "sem" && <SemConfigSection />}
      {section === "pricing" && <PricingConfigSection />}
      {section === "test-orders" && <TestOrdersSection />}
    </OpsShell>
  );
}
