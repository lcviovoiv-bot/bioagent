"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { OpsShell } from "@/components/ops/OpsShell";
import { OverviewSection } from "@/components/ops/OverviewSection";
import { OrdersSection } from "@/components/ops/OrdersSection";
import { KnowledgeSection, type KnowledgeCategoryChoice, type KnowledgeCategoryFilter } from "@/components/ops/KnowledgeSection";
import { CatalogSection } from "@/components/ops/CatalogSection";
import { ChemHazardSection } from "@/components/ops/ChemHazardSection";
import { DiscountsSection, type BrandDiscountMeta } from "@/components/ops/DiscountsSection";
import { SemConfigSection } from "@/components/ops/SemConfigSection";
import { PricingConfigSection } from "@/components/ops/PricingConfigSection";
import { TestOrdersSection } from "@/components/ops/TestOrdersSection";
import { UsersSection } from "@/components/ops/UsersSection";
import { AdminAccountsSection } from "@/components/ops/AdminAccountsSection";
import { SectionHeader } from "@/components/ops/SettingsPrimitives";
import type {
  CatalogHit,
  DiscountProduct,
  Doc,
  OpsSectionId,
  Order,
} from "@/components/ops/types";
import {
  adminCanAccess,
  clearOpsSession,
  getCachedOpsAdmin,
  getStoredOpsAdminId,
  getStoredOpsToken,
  opsFetch,
  setOpsSession,
  type OpsSessionAdmin,
} from "@/lib/ops-session";
import type { PublicAdmin } from "@/lib/ops-permissions";

type DiscountResponse = {
  brands: string[];
  products: DiscountProduct[];
  brandMeta?: Record<string, BrandDiscountMeta>;
  total?: number;
  discountedCount?: number;
  truncated?: boolean;
  updated?: number;
  appliedBrands?: string[];
};

export default function OpsPage() {
  const router = useRouter();
  const [authReady, setAuthReady] = useState(false);
  const [admin, setAdmin] = useState<OpsSessionAdmin | null>(null);
  const [section, setSection] = useState<OpsSectionId>("orders");
  const [orders, setOrders] = useState<Order[]>([]);
  const [ordersReloadToken, setOrdersReloadToken] = useState(0);
  const [docs, setDocs] = useState<Doc[]>([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState<string | null>(null);
  const [knowledgeFilter, setKnowledgeFilter] = useState<KnowledgeCategoryFilter>("试剂耗材");
  const [pasteCategory, setPasteCategory] = useState<KnowledgeCategoryChoice>("试剂耗材");
  const [uploadCategory, setUploadCategory] = useState<KnowledgeCategoryChoice>("试剂耗材");
  const [discountProducts, setDiscountProducts] = useState<DiscountProduct[]>([]);
  const [discountBrands, setDiscountBrands] = useState<string[]>([]);
  const [brandMeta, setBrandMeta] = useState<Record<string, BrandDiscountMeta>>({});
  const [discountFilter, setDiscountFilter] = useState("全部品牌");
  const [discountDraft, setDiscountDraft] = useState<Record<string, string>>({});
  const [discountLoading, setDiscountLoading] = useState(true);
  const [discountSearching, setDiscountSearching] = useState(false);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [discountSaveError, setDiscountSaveError] = useState<string | null>(null);
  const [discountSaving, setDiscountSaving] = useState(false);
  const [brandPercent, setBrandPercent] = useState("");
  const [lastUpdatedCount, setLastUpdatedCount] = useState<number | null>(null);
  const [discountTotal, setDiscountTotal] = useState(0);
  const [discountedCount, setDiscountedCount] = useState(0);
  const [discountSearchQ, setDiscountSearchQ] = useState("");
  const [discountHasSearched, setDiscountHasSearched] = useState(false);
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

  function applyDiscountMeta(data: DiscountResponse, opts?: { brand?: string; keepProducts?: boolean }) {
    setDiscountBrands(data.brands);
    setBrandMeta(data.brandMeta ?? {});
    setDiscountTotal(data.total ?? 0);
    if (typeof data.discountedCount === "number") setDiscountedCount(data.discountedCount);
    setDiscountError(null);
    if (!opts?.keepProducts) {
      setDiscountProducts(data.products);
      setDiscountDraft(Object.fromEntries(data.products.map((p) => [p.id, String(p.discountPercent)])));
    }
    const brand = opts?.brand;
    if (brand && brand !== "全部品牌") {
      const meta = data.brandMeta?.[brand];
      const avg = meta?.avgDiscountPercent;
      const suggested = meta?.suggestedDiscountPercent;
      if (avg && avg > 0) setBrandPercent(String(avg));
      else if (suggested != null) setBrandPercent(String(suggested));
    }
  }

  /** Load brand chips / meta only — no SKU dump (search-first 单品覆盖). */
  function loadDiscounts(brand = discountFilter) {
    setDiscountLoading(true);
    const qs = new URLSearchParams();
    if (brand && brand !== "全部品牌") qs.set("brand", brand);
    fetch(`/api/ops/discounts?${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: DiscountResponse) => {
        applyDiscountMeta(data, { brand, keepProducts: false });
        setDiscountProducts([]);
        setDiscountDraft({});
        setDiscountHasSearched(false);
      })
      .catch(() => setDiscountError("折扣目录加载失败，请刷新重试"))
      .finally(() => setDiscountLoading(false));
  }

  function searchDiscountProducts(q = discountSearchQ, brand = discountFilter) {
    const query = q.trim();
    if (!query) {
      setDiscountProducts([]);
      setDiscountDraft({});
      setDiscountHasSearched(false);
      return;
    }
    setDiscountSearching(true);
    setDiscountSaveError(null);
    const qs = new URLSearchParams();
    qs.set("q", query);
    qs.set("limit", "20");
    if (brand && brand !== "全部品牌") qs.set("brand", brand);
    fetch(`/api/ops/discounts?${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("search");
        return r.json();
      })
      .then((data: DiscountResponse) => {
        applyDiscountMeta(data, { brand, keepProducts: false });
        setDiscountHasSearched(true);
      })
      .catch(() => setDiscountError("搜索失败，请重试"))
      .finally(() => setDiscountSearching(false));
  }

  function loadDocs() {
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
      .catch(() => setDocsError("数据库列表加载失败，请刷新重试"))
      .finally(() => setDocsLoading(false));
  }

  function load() {
    fetch("/api/ops")
      .then((r) => r.json())
      .then(setOrders)
      .catch(() => {});
    loadDocs();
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
    if (typeof window === "undefined") return;
    const adminId = getStoredOpsAdminId();
    const token = getStoredOpsToken();
    if (!adminId || !token) {
      router.replace("/ops/login");
      return;
    }
    const cached = getCachedOpsAdmin();
    if (cached) setAdmin(cached);

    opsFetch("/api/ops/auth/me")
      .then(async (r) => {
        if (!r.ok) throw new Error("auth");
        return r.json();
      })
      .then((data: { admin: PublicAdmin }) => {
        const next: OpsSessionAdmin = {
          id: data.admin.id,
          username: data.admin.username,
          role: data.admin.role,
          permissions: data.admin.permissions,
          active: data.admin.active,
        };
        setAdmin(next);
        setOpsSession(data.admin.id, token, next);
        setAuthReady(true);
      })
      .catch(() => {
        clearOpsSession();
        router.replace("/ops/login");
      });
  }, [router]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const sp = new URLSearchParams(window.location.search);
    const s = sp.get("section");
    if (
      s === "orders" ||
      s === "users" ||
      s === "knowledge" ||
      s === "catalog" ||
      s === "chem-hazard" ||
      s === "discounts" ||
      s === "sem" ||
      s === "pricing" ||
      s === "test-orders" ||
      s === "overview" ||
      s === "admins"
    ) {
      setSection(s);
    }
    const brand = sp.get("brand")?.trim();
    if (brand) {
      setDiscountFilter(brand);
      setSection("discounts");
    }
  }, []);

  useEffect(() => {
    if (!authReady) return;
    load();
    loadCatalog("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- initial mount after auth
  }, [authReady]);

  useEffect(() => {
    if (!authReady || !admin) return;
    if (adminCanAccess(admin, section)) return;
    const preferred: OpsSectionId[] = [
      "orders",
      "overview",
      "users",
      "knowledge",
      "catalog",
      "chem-hazard",
      "discounts",
      "sem",
      "pricing",
      "test-orders",
      "admins",
    ];
    const first = preferred.find((id) => adminCanAccess(admin, id));
    if (!first || first === section) return;
    const sp = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
    // Deep-link to forbidden section keeps 「无权限」; default landing jumps to first allowed.
    if (!sp?.get("section")) setSection(first);
  }, [authReady, admin, section]);

  useEffect(() => {
    setLastUpdatedCount(null);
    setDiscountSaveError(null);
    setDiscountSearchQ("");
    setDiscountHasSearched(false);
    loadDiscounts(discountFilter);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when brand filter changes
  }, [discountFilter]);

  async function act(orderId: string, action: string) {
    const res = await opsFetch("/api/ops", {
      method: "POST",
      body: JSON.stringify({ orderId, action }),
    });
    const data = await res.json();
    if (!res.ok) {
      toast.error(data.error);
      return;
    }
    toast.success("已推进");
    setOrdersReloadToken((n) => n + 1);
    load();
  }

  async function addDoc() {
    setPasting(true);
    try {
      const res = await opsFetch("/api/knowledge", {
        method: "POST",
        body: JSON.stringify({ title, body, category: pasteCategory }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "保存失败");
        return;
      }
      toast.success("已写入数据库，客服下一句就会检索到");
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
    form.append("category", uploadCategory);
    for (const f of selectedFiles) form.append("file", f);
    try {
      const res = await opsFetch("/api/knowledge", { method: "POST", body: form });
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
      const res = await opsFetch("/api/ops/catalog-import", {
        method: "POST",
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
      const res = await opsFetch("/api/ops/catalog-import", { method: "POST", body: form });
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
    setLastUpdatedCount(null);
    if (discountFilter === "全部品牌") {
      setDiscountSaveError("请先选择品牌");
      toast.error("请先选择品牌");
      return;
    }
    if (!brandPercent.trim()) {
      setDiscountSaveError("请填写品牌折扣百分比");
      toast.error("请填写品牌折扣百分比");
      return;
    }
    const pct = Number(brandPercent);
    if (!Number.isFinite(pct)) {
      setDiscountSaveError("请填写 0–90 的折扣百分比");
      toast.error("请填写 0–90 的折扣百分比");
      return;
    }
    setDiscountSaving(true);
    try {
      const res = await opsFetch("/api/ops/discounts", {
        method: "PATCH",
        body: JSON.stringify({
          brand: discountFilter,
          discountPercent: pct,
        }),
      });
      const data = (await res.json()) as DiscountResponse & { error?: string };
      if (!res.ok) {
        const msg = data.error || "保存失败";
        setDiscountSaveError(msg);
        toast.error(msg);
        return;
      }
      applyDiscountMeta(data, {
        brand: data.appliedBrands?.[0] || discountFilter,
        keepProducts: true,
      });
      // Brand apply updates all SKUs; clear stale search hits so list stays empty until next search.
      setDiscountProducts([]);
      setDiscountDraft({});
      setDiscountHasSearched(false);
      setDiscountSearchQ("");
      const n = data.updated ?? 0;
      setLastUpdatedCount(n);
      const applied = data.appliedBrands?.length ? data.appliedBrands.join("、") : discountFilter;
      toast.success(`已为「${applied}」应用 ${pct}% 折扣，更新 ${n} 个商品`);
      setBrandPercent(String(pct));
      // Keep whitelist brand selected (appliedBrands are catalog aliases like「阿拉丁」).
    } catch {
      setDiscountSaveError("网络异常，保存失败");
      toast.error("网络异常，保存失败");
    } finally {
      setDiscountSaving(false);
    }
  }

  async function saveDiscounts() {
    setDiscountSaveError(null);
    setLastUpdatedCount(null);
    const visible = discountProducts;
    if (!visible.length) {
      setDiscountSaveError("请先搜索商品后再保存单品折扣");
      toast.error("请先搜索商品后再保存单品折扣");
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
      const qs = new URLSearchParams();
      if (discountSearchQ.trim()) qs.set("q", discountSearchQ.trim());
      qs.set("limit", "20");
      if (discountFilter && discountFilter !== "全部品牌") qs.set("brand", discountFilter);
      const res = await opsFetch(`/api/ops/discounts?${qs}`, {
        method: "PATCH",
        body: JSON.stringify({ items }),
      });
      const data = (await res.json()) as DiscountResponse & { error?: string };
      if (!res.ok) {
        const msg = data.error || "保存失败";
        setDiscountSaveError(msg);
        toast.error(msg);
        return;
      }
      applyDiscountMeta(data, { keepProducts: false });
      setDiscountHasSearched(true);
      setLastUpdatedCount(data.updated ?? items.length);
      toast.success(`单品折扣已保存（${data.updated ?? items.length} 条），新报价将按优惠价计算`);
    } catch {
      setDiscountSaveError("网络异常，保存失败");
      toast.error("网络异常，保存失败");
    } finally {
      setDiscountSaving(false);
    }
  }

  function logout() {
    clearOpsSession();
    router.replace("/ops/login");
  }

  function navigate(id: OpsSectionId) {
    setSection(id);
  }

  if (!authReady || !admin) {
    return (
      <div className="flex min-h-dvh items-center justify-center bg-white text-[14px] text-neutral-500">
        正在验证登录…
      </div>
    );
  }

  const allowed = adminCanAccess(admin, section);

  return (
    <OpsShell active={section} onNavigate={navigate} admin={admin} onLogout={logout}>
      {!allowed ? (
        <div className="space-y-2">
          <SectionHeader title="无权限" description="当前账号无权访问此板块，请联系超级管理员调整权限。" />
        </div>
      ) : (
        <>
      {section === "overview" && (
        <OverviewSection
          orders={orders}
          docs={docs}
          catalogTotal={catalogTotal}
          discountedCount={discountedCount}
          onNavigate={setSection}
        />
      )}
      {section === "orders" && (
        <OrdersSection onAct={act} reloadToken={ordersReloadToken} />
      )}
      {section === "users" && <UsersSection />}
      {section === "knowledge" && (
        <KnowledgeSection
          docs={docs}
          docsLoading={docsLoading}
          docsError={docsError}
          categoryFilter={knowledgeFilter}
          setCategoryFilter={setKnowledgeFilter}
          pasteCategory={pasteCategory}
          setPasteCategory={setPasteCategory}
          uploadCategory={uploadCategory}
          setUploadCategory={setUploadCategory}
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
      {section === "chem-hazard" && <ChemHazardSection />}
      {section === "discounts" && (
        <DiscountsSection
          discountProducts={discountProducts}
          discountBrands={discountBrands}
          brandMeta={brandMeta}
          discountFilter={discountFilter}
          discountDraft={discountDraft}
          discountLoading={discountLoading}
          discountSearching={discountSearching}
          discountError={discountError}
          discountSaveError={discountSaveError}
          discountSaving={discountSaving}
          brandPercent={brandPercent}
          lastUpdatedCount={lastUpdatedCount}
          totalForBrand={discountTotal}
          discountSearchQ={discountSearchQ}
          hasSearched={discountHasSearched}
          setDiscountFilter={setDiscountFilter}
          setDiscountDraft={setDiscountDraft}
          setBrandPercent={setBrandPercent}
          setDiscountSearchQ={setDiscountSearchQ}
          onApplyBrand={applyBrandDiscount}
          onSearchProducts={() => searchDiscountProducts()}
          onSave={saveDiscounts}
        />
      )}
      {section === "sem" && <SemConfigSection />}
      {section === "pricing" && <PricingConfigSection />}
      {section === "test-orders" && <TestOrdersSection />}
      {section === "admins" && <AdminAccountsSection currentAdminId={admin.id} />}
        </>
      )}
    </OpsShell>
  );
}
