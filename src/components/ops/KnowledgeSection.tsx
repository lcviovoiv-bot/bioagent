"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { Doc } from "@/components/ops/types";
import { cn } from "@/lib/utils";

export const DATABASE_CATEGORY_TABS = ["试剂耗材", "分析测试", "通用"] as const;
export type DatabaseCategoryTab = (typeof DATABASE_CATEGORY_TABS)[number];

/** @deprecated use DATABASE_CATEGORY_TABS — kept for paste/upload category choice */
export const KNOWLEDGE_CATEGORY_FILTERS = ["全部", "试剂耗材", "分析测试", "通用"] as const;
export type KnowledgeCategoryFilter = (typeof KNOWLEDGE_CATEGORY_FILTERS)[number];
export type KnowledgeCategoryChoice = Exclude<KnowledgeCategoryFilter, "全部">;

type BrandChip = { brand: string; count: number; aliases?: string[] };

type CatalogRow = {
  id: string;
  sku: string;
  name: string;
  brand: string;
  cas: string;
  purity?: string;
  spec: string;
  packSize: string;
  discountPercent: number;
  originalPrice: string;
  salePrice: string;
  stock: number;
};

type TestProject = {
  id: string;
  code: string;
  name: string;
  shortLabel: string;
  method: string;
  sampleReq: string;
  turnaroundDays: number;
  reportType: string;
  price: string;
  description: string;
  intakeSchemaId: string | null;
  intakeTitle: string | null;
  aliases: string[];
  sectionCount: number;
  fieldCount: number;
};

function docMatchesProject(doc: Doc, project: TestProject): boolean {
  const hay = `${doc.title}\n${doc.file}\n${doc.preview || ""}`.toLowerCase();
  const keys = [
    project.shortLabel,
    project.code,
    project.name,
    ...project.aliases,
    ...(project.intakeSchemaId ? [project.intakeSchemaId] : []),
  ]
    .filter(Boolean)
    .map((k) => String(k).toLowerCase());

  if (/sem|扫描电镜/.test(project.shortLabel + project.name + project.code)) {
    keys.push("sem", "扫描电镜", "扫描电子显微镜", "预约须知", "仪器详情");
  }
  if (/重金属|水质/.test(project.name)) {
    keys.push("重金属", "水质", "icp");
  }
  return keys.some((k) => k.length >= 2 && hay.includes(k));
}

function ChipRow({
  items,
  active,
  onSelect,
}: {
  items: { key: string; label: string; hint?: string }[];
  active: string | null;
  onSelect: (key: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {items.map((item) => (
        <button
          key={item.key}
          type="button"
          className={cn(
            "pressable h-8 max-w-full rounded-[7px] px-3 text-[13px] font-medium transition-colors",
            active === item.key
              ? "bg-[#007aff] text-white"
              : "bg-[#e5e5ea] text-[#1c1c1e] hover:bg-[#d8d8de]",
          )}
          onClick={() => onSelect(item.key)}
          title={item.hint}
        >
          <span className="truncate">{item.label}</span>
          {item.hint ? (
            <span className={cn("ml-1.5 text-[11px]", active === item.key ? "text-white/80" : "text-neutral-500")}>
              {item.hint}
            </span>
          ) : null}
        </button>
      ))}
    </div>
  );
}

function ProductBrandTable({
  brand,
  rows,
  total,
  page,
  pageCount,
  limit,
  loading,
  error,
  q,
  setQ,
  hasSearched,
  onSearch,
  onPage,
}: {
  brand: string;
  rows: CatalogRow[];
  total: number;
  page: number;
  pageCount: number;
  limit: number;
  loading: boolean;
  error: string | null;
  q: string;
  setQ: (v: string) => void;
  hasSearched: boolean;
  onSearch: () => void;
  onPage: (p: number) => void;
}) {
  const canSearch = q.trim().length > 0;
  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h3 className="text-[15px] font-semibold text-[#1c1c1e]">{brand} · 产品表</h3>
          <p className="mt-0.5 text-[12.5px] text-neutral-500">
            {hasSearched
              ? `共 ${total} 条命中 · 每页 ${limit} · 第 ${page}/${pageCount} 页`
              : "先按货号、名称或 CAS 检索；不默认罗列该品牌全部 SKU。"}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Input
            className="h-8 w-full max-w-xs rounded-[7px] bg-white sm:w-56"
            placeholder="货号 / 名称 / CAS"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSearch) onSearch();
            }}
          />
          <Button
            size="sm"
            variant="secondary"
            className="h-8 rounded-[7px] px-3"
            disabled={loading || !canSearch}
            onClick={onSearch}
          >
            {loading ? "检索中…" : "检索"}
          </Button>
        </div>
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {loading && <p className="text-[13px] text-neutral-500">加载产品中…</p>}

      {!loading && !hasSearched && (
        <p className="rounded-[8px] border border-black/[0.06] bg-white px-3 py-8 text-center text-[13px] text-neutral-500">
          输入货号、名称或 CAS 后检索「{brand}」下的产品
        </p>
      )}

      {hasSearched && (
        <>
          <div className="overflow-x-auto rounded-[8px] border border-black/[0.06] bg-white">
            <table className="min-w-[720px] w-full border-collapse text-left text-[12.5px]">
              <thead className="bg-[#f5f5f5] text-[12px] text-neutral-500">
                <tr>
                  {["货号", "名称", "CAS", "规格", "包装", "目录价", "折扣", "售价", "库存"].map((h) => (
                    <th key={h} className="whitespace-nowrap px-3 py-2.5 font-medium">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {!loading && rows.length === 0 ? (
                  <tr>
                    <td colSpan={9} className="px-3 py-8 text-center text-neutral-500">
                      无匹配产品
                    </td>
                  </tr>
                ) : (
                  rows.map((p) => (
                    <tr key={p.id} className="border-t border-black/[0.05] hover:bg-black/[0.02]">
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[12px]">{p.sku}</td>
                      <td className="max-w-[200px] truncate px-3 py-2 font-medium" title={p.name}>
                        {p.name}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-mono text-[12px] text-neutral-600">
                        {p.cas || "—"}
                      </td>
                      <td className="max-w-[120px] truncate px-3 py-2 text-neutral-600" title={p.purity || p.spec}>
                        {p.purity || p.spec || "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2">{p.packSize || "—"}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-neutral-600">{p.originalPrice}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        {p.discountPercent > 0 ? `${p.discountPercent}%` : "—"}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 font-medium">{p.salePrice}</td>
                      <td className="whitespace-nowrap px-3 py-2">{p.stock}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              className="h-8 rounded-[7px]"
              disabled={page <= 1 || loading}
              onClick={() => onPage(page - 1)}
            >
              上一页
            </Button>
            <Button
              size="sm"
              variant="secondary"
              className="h-8 rounded-[7px]"
              disabled={page >= pageCount || loading}
              onClick={() => onPage(page + 1)}
            >
              下一页
            </Button>
            <span className="text-[12px] text-neutral-500">仅加载当前页命中结果</span>
          </div>
        </>
      )}
    </div>
  );
}

export function KnowledgeSection({
  docs,
  docsLoading,
  docsError,
  categoryFilter,
  setCategoryFilter,
  pasteCategory,
  setPasteCategory,
  uploadCategory,
  setUploadCategory,
  title,
  body,
  pasting,
  uploading,
  selectedFiles,
  uploadError,
  fileRef,
  setTitle,
  setBody,
  setSelectedFiles,
  setUploadError,
  onPaste,
  onUpload,
}: {
  docs: Doc[];
  docsLoading: boolean;
  docsError: string | null;
  /** Top-level category: 试剂耗材 | 分析测试 | 通用 (「全部」 maps to 试剂耗材). */
  categoryFilter: KnowledgeCategoryFilter;
  setCategoryFilter: (v: KnowledgeCategoryFilter) => void;
  pasteCategory: KnowledgeCategoryChoice;
  setPasteCategory: (v: KnowledgeCategoryChoice) => void;
  uploadCategory: KnowledgeCategoryChoice;
  setUploadCategory: (v: KnowledgeCategoryChoice) => void;
  title: string;
  body: string;
  pasting: boolean;
  uploading: boolean;
  selectedFiles: File[];
  uploadError: string | null;
  fileRef: React.RefObject<HTMLInputElement | null>;
  setTitle: (v: string) => void;
  setBody: (v: string) => void;
  setSelectedFiles: (files: File[]) => void;
  setUploadError: (v: string | null) => void;
  onPaste: () => void;
  onUpload: () => void;
}) {
  const topTab: DatabaseCategoryTab =
    categoryFilter === "全部" || categoryFilter === "试剂耗材"
      ? "试剂耗材"
      : categoryFilter === "分析测试"
        ? "分析测试"
        : "通用";

  const categoryChoices: KnowledgeCategoryChoice[] = ["试剂耗材", "分析测试", "通用"];

  const [brands, setBrands] = useState<BrandChip[]>([]);
  const [brandsLoading, setBrandsLoading] = useState(false);
  const [brandSearchQ, setBrandSearchQ] = useState("");
  const [brandHasSearched, setBrandHasSearched] = useState(false);
  const [brandSearchError, setBrandSearchError] = useState<string | null>(null);
  const [activeBrand, setActiveBrand] = useState<string | null>(null);
  const [productQ, setProductQ] = useState("");
  const [productPage, setProductPage] = useState(1);
  const [productHasSearched, setProductHasSearched] = useState(false);
  const [tableRows, setTableRows] = useState<CatalogRow[]>([]);
  const [tableTotal, setTableTotal] = useState(0);
  const [tableLimit, setTableLimit] = useState(80);
  const [tablePageCount, setTablePageCount] = useState(1);
  const [tableLoading, setTableLoading] = useState(false);
  const [tableError, setTableError] = useState<string | null>(null);

  const [projects, setProjects] = useState<TestProject[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(false);
  const [projectSearchQ, setProjectSearchQ] = useState("");
  const [projectHasSearched, setProjectHasSearched] = useState(false);
  const [projectsError, setProjectsError] = useState<string | null>(null);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);

  function clearProductTable() {
    setTableRows([]);
    setTableTotal(0);
    setProductPage(1);
    setTablePageCount(1);
    setProductQ("");
    setProductHasSearched(false);
    setTableError(null);
    setTableLoading(false);
  }

  function clearProjectSelection() {
    setProjects([]);
    setActiveProjectId(null);
    setProjectsError(null);
    setProjectsLoading(false);
  }

  function searchBrands(q = brandSearchQ) {
    const query = q.trim();
    if (!query) {
      setBrandSearchError("请输入品牌名或别名后再检索");
      return;
    }
    setBrandsLoading(true);
    setBrandSearchError(null);
    setBrandHasSearched(true);
    const qs = new URLSearchParams({ brands: "1", q: query });
    fetch(`/api/ops/catalog?${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("brands");
        return r.json();
      })
      .then((data: { brands?: BrandChip[] }) => {
        const list = data.brands ?? [];
        setBrands(list);
        // Never auto-select (avoids defaulting to 阿拉丁化学试剂网).
        setActiveBrand(null);
        clearProductTable();
      })
      .catch(() => {
        setBrands([]);
        setBrandSearchError("品牌检索失败，请重试");
      })
      .finally(() => setBrandsLoading(false));
  }

  function selectBrand(brand: string) {
    setActiveBrand(brand);
    clearProductTable();
  }

  function loadBrandTable(brand: string, page: number, q: string) {
    const query = q.trim();
    if (!query) {
      setTableError("请输入货号、名称或 CAS 后再检索");
      return;
    }
    setTableLoading(true);
    setTableError(null);
    setProductHasSearched(true);
    const qs = new URLSearchParams({
      brand,
      page: String(page),
      limit: "80",
      table: "1",
      q: query,
    });
    fetch(`/api/ops/catalog?${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("table");
        return r.json();
      })
      .then(
        (data: {
          products?: CatalogRow[];
          total?: number;
          page?: number;
          pageCount?: number;
          limit?: number;
        }) => {
          setTableRows(data.products ?? []);
          setTableTotal(data.total ?? 0);
          setProductPage(data.page ?? page);
          setTablePageCount(data.pageCount ?? 1);
          setTableLimit(data.limit ?? 80);
        },
      )
      .catch(() => {
        setTableError("产品表加载失败");
        setTableRows([]);
      })
      .finally(() => setTableLoading(false));
  }

  useEffect(() => {
    if (topTab !== "试剂耗材") return;
    // Reset search-first state when entering 试剂耗材; do not dump all brands.
    setBrands([]);
    setBrandHasSearched(false);
    setBrandSearchError(null);
    setActiveBrand(null);
    clearProductTable();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only reset on tab enter
  }, [topTab]);

  function searchProjects(q = projectSearchQ) {
    const query = q.trim();
    if (!query) {
      setProjectsError("请输入测试项目名、代号或别名后再检索");
      return;
    }
    setProjectsLoading(true);
    setProjectsError(null);
    setProjectHasSearched(true);
    const qs = new URLSearchParams({ q: query });
    fetch(`/api/ops/test-services?${qs}`)
      .then(async (r) => {
        if (!r.ok) throw new Error("projects");
        return r.json();
      })
      .then((data: { projects?: TestProject[] }) => {
        const list = data.projects ?? [];
        setProjects(list);
        // Never auto-select (avoids defaulting to SEM forever).
        setActiveProjectId(null);
      })
      .catch(() => {
        setProjects([]);
        setProjectsError("测试项目检索失败，请重试");
      })
      .finally(() => setProjectsLoading(false));
  }

  function selectProject(id: string) {
    setActiveProjectId(id);
  }

  useEffect(() => {
    if (topTab !== "分析测试") return;
    // Reset search-first state when entering 分析测试; do not dump all projects.
    setProjectSearchQ("");
    setProjectHasSearched(false);
    clearProjectSelection();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only reset on tab enter
  }, [topTab]);

  const activeProject = useMemo(
    () => projects.find((p) => p.id === activeProjectId) ?? null,
    [projects, activeProjectId],
  );

  const projectDocs = useMemo(() => {
    if (!activeProject) return [];
    const analysisDocs = docs.filter((d) => (d.category || "通用") === "分析测试");
    const matched = analysisDocs.filter((d) => docMatchesProject(d, activeProject));
    return matched.length ? matched : analysisDocs.slice(0, 0);
  }, [docs, activeProject]);

  const generalDocs = useMemo(
    () => docs.filter((d) => (d.category || "通用") === "通用"),
    [docs],
  );

  function selectTop(tab: DatabaseCategoryTab) {
    setCategoryFilter(tab);
  }

  return (
    <div>
      <SectionHeader
        title="数据库"
        description="试剂耗材按品牌检索后分表查看（支持别名，如「阿拉丁」→ 阿拉丁化学试剂网）；产品表同样按货号/名称/CAS 检索，不默认罗列全部 SKU。分析测试按测试项目名/代号/别名检索后再查看详情与文档；通用/政策仍可粘贴或上传文档。客服 RAG 与品牌折扣逻辑不变。"
      />

      <div className="space-y-6">
        <SettingsGroup title="粘贴写入">
          <SettingsRow
            title="标题与正文"
            description="写入后客服下一句就会检索到。分类会写入文件头 <!-- category: … -->。"
            control={
              <Button
                size="sm"
                className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                onClick={onPaste}
                disabled={!title.trim() || !body.trim() || pasting}
              >
                {pasting ? "写入中…" : "写入数据库"}
              </Button>
            }
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-neutral-500">分类</span>
                <select
                  className="h-8 rounded-[7px] border-0 bg-white px-2 text-[13px] text-[#1c1c1e]"
                  value={pasteCategory}
                  onChange={(e) => setPasteCategory(e.target.value as KnowledgeCategoryChoice)}
                >
                  {categoryChoices.map((c) => (
                    <option key={c} value={c}>
                      {c === "通用" ? "通用 / 政策" : c}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                className="rounded-[7px] bg-white"
                placeholder="标题，例如：色谱柱保养须知"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
              <Textarea
                rows={6}
                className="rounded-[7px] bg-white"
                placeholder="正文。可含取样要求、报价口径、品牌手册摘要等。"
                value={body}
                onChange={(e) => setBody(e.target.value)}
              />
            </div>
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="上传文件">
          <SettingsRow
            title="选择文件"
            description="支持多选 .md / .txt / .pdf / .docx / xlsx。未指定时按文件名推断，默认通用。"
            control={
              <Button
                size="sm"
                className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                onClick={onUpload}
                disabled={uploading || !selectedFiles.length}
              >
                {uploading ? "上传中…" : "上传到数据库"}
              </Button>
            }
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12px] text-neutral-500">分类</span>
                <select
                  className="h-8 rounded-[7px] border-0 bg-white px-2 text-[13px] text-[#1c1c1e]"
                  value={uploadCategory}
                  onChange={(e) => setUploadCategory(e.target.value as KnowledgeCategoryChoice)}
                >
                  {categoryChoices.map((c) => (
                    <option key={c} value={c}>
                      {c === "通用" ? "通用 / 政策" : c}
                    </option>
                  ))}
                </select>
              </div>
              <Input
                ref={fileRef}
                type="file"
                className="rounded-[7px] bg-white"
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
            </div>
          </SettingsRow>
        </SettingsGroup>

        <div className="space-y-2">
          <h3 className="px-1 text-[13px] font-medium text-neutral-500">一级分类</h3>
          <ChipRow
            items={DATABASE_CATEGORY_TABS.map((c) => ({
              key: c,
              label: c === "通用" ? "通用 / 政策" : c,
            }))}
            active={topTab}
            onSelect={(k) => selectTop(k as DatabaseCategoryTab)}
          />
        </div>

        {topTab === "试剂耗材" && (
          <div className="space-y-4">
            <SettingsGroup title="二级 · 品牌检索">
              <SettingsRow
                title="搜索品牌"
                description="输入正式名或别名（如 阿拉丁、国药集团、Merck）后检索；不默认罗列全部白名单品牌。"
                control={
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Input
                      className="h-8 w-44 rounded-[7px] bg-white sm:w-56"
                      placeholder="品牌名 / 别名"
                      value={brandSearchQ}
                      onChange={(e) => setBrandSearchQ(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && brandSearchQ.trim()) searchBrands();
                      }}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-8 rounded-[7px] px-3"
                      disabled={brandsLoading || !brandSearchQ.trim()}
                      onClick={() => searchBrands()}
                    >
                      {brandsLoading ? "检索中…" : "检索"}
                    </Button>
                  </div>
                }
              />
              {brandSearchError && (
                <SettingsRow title={brandSearchError} description="请换关键词重试。" />
              )}
              {!brandsLoading && !brandHasSearched && !brandSearchError && (
                <SettingsRow title="输入品牌名或别名后检索" description="命中后再点选品牌，下方产品表标题会跟随变化。" />
              )}
              {!brandsLoading && brandHasSearched && brands.length === 0 && !brandSearchError && (
                <SettingsRow title="未找到匹配品牌" description="可试正式名或目录别名，例如「阿拉丁」「麦克林」。" />
              )}
              {brands.length > 0 && (
                <div className="space-y-2 px-4 pb-4">
                  <p className="text-[12px] text-neutral-500">命中 {brands.length} 个品牌 · 点选后打开产品检索</p>
                  <ChipRow
                    items={brands.map((b) => ({
                      key: b.brand,
                      label: b.brand,
                      hint: String(b.count),
                    }))}
                    active={activeBrand}
                    onSelect={selectBrand}
                  />
                </div>
              )}
            </SettingsGroup>

            {activeBrand && (
              <ProductBrandTable
                brand={activeBrand}
                rows={tableRows}
                total={tableTotal}
                page={productPage}
                pageCount={tablePageCount}
                limit={tableLimit}
                loading={tableLoading}
                error={tableError}
                q={productQ}
                setQ={setProductQ}
                hasSearched={productHasSearched}
                onSearch={() => loadBrandTable(activeBrand, 1, productQ)}
                onPage={(p) => loadBrandTable(activeBrand, p, productQ)}
              />
            )}

            {!activeBrand && brandHasSearched && brands.length > 0 && (
              <p className="px-1 text-[13px] text-neutral-500">请从上方命中结果中选择品牌，产品表标题将显示所选品牌名。</p>
            )}

            <SettingsGroup title="试剂相关知识文档（备忘）">
              {docsLoading && <SettingsRow title="正在加载…" />}
              {!docsLoading &&
                docs
                  .filter((d) => d.category === "试剂耗材")
                  .slice(0, 12)
                  .map((d) => (
                    <SettingsRow
                      key={d.id}
                      title={d.title}
                      description={`${d.file} · ${d.preview}`}
                    />
                  ))}
              {!docsLoading && docs.filter((d) => d.category === "试剂耗材").length === 0 && (
                <SettingsRow title="暂无试剂类知识文档" description="产品以表格为准；备忘可在下方上传。" />
              )}
            </SettingsGroup>
          </div>
        )}

        {topTab === "分析测试" && (
          <div className="space-y-4">
            <SettingsGroup title="二级 · 测试项目检索">
              <SettingsRow
                title="搜索测试项目"
                description="输入正式名、短名、代号或别名（如 SEM、扫描电镜、HPLC、ICP）后检索；不默认罗列全部测试项目。"
                control={
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Input
                      className="h-8 w-44 rounded-[7px] bg-white sm:w-56"
                      placeholder="项目名 / 代号 / 别名"
                      value={projectSearchQ}
                      onChange={(e) => setProjectSearchQ(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && projectSearchQ.trim()) searchProjects();
                      }}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      className="h-8 rounded-[7px] px-3"
                      disabled={projectsLoading || !projectSearchQ.trim()}
                      onClick={() => searchProjects()}
                    >
                      {projectsLoading ? "检索中…" : "检索"}
                    </Button>
                  </div>
                }
              />
              {projectsError && (
                <SettingsRow title={projectsError} description="请换关键词重试。" />
              )}
              {!projectsLoading && !projectHasSearched && !projectsError && (
                <SettingsRow
                  title="输入测试项目名或别名后检索"
                  description="命中后再点选项目，下方详情标题与相关文档会跟随变化。"
                />
              )}
              {!projectsLoading && projectHasSearched && projects.length === 0 && !projectsError && (
                <SettingsRow
                  title="未找到匹配测试项目"
                  description="可试短名、代号或别名，例如「SEM」「扫描电镜」「HPLC」。"
                />
              )}
              {projects.length > 0 && (
                <div className="space-y-2 px-4 pb-4">
                  <p className="text-[12px] text-neutral-500">
                    命中 {projects.length} 个测试项目 · 点选后打开项目详情
                  </p>
                  <ChipRow
                    items={projects.map((p) => ({
                      key: p.id,
                      label: p.shortLabel,
                      hint: p.code,
                    }))}
                    active={activeProjectId}
                    onSelect={selectProject}
                  />
                </div>
              )}
            </SettingsGroup>

            {activeProject && (
              <div className="space-y-3">
                <div>
                  <h3 className="text-[15px] font-semibold text-[#1c1c1e]">
                    {activeProject.shortLabel} · {activeProject.name}
                  </h3>
                  <p className="mt-0.5 text-[12.5px] text-neutral-500">
                    {activeProject.code}
                    {activeProject.intakeSchemaId
                      ? ` · 委托表单 ${activeProject.intakeSchemaId}`
                      : " · 暂无 intake 表单"}
                  </p>
                </div>

                <div className="overflow-x-auto rounded-[8px] border border-black/[0.06] bg-white">
                  <table className="min-w-[520px] w-full border-collapse text-left text-[12.5px]">
                    <thead className="bg-[#f5f5f5] text-[12px] text-neutral-500">
                      <tr>
                        {["字段", "内容"].map((h) => (
                          <th key={h} className="px-3 py-2.5 font-medium">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {[
                        ["方法", activeProject.method],
                        ["样品要求", activeProject.sampleReq],
                        ["周期", `${activeProject.turnaroundDays} 个工作日`],
                        ["报告", activeProject.reportType],
                        ["目录价", activeProject.price],
                        [
                          "委托表单",
                          activeProject.intakeSchemaId
                            ? `${activeProject.intakeTitle || activeProject.intakeSchemaId} · ${activeProject.sectionCount} 组 / ${activeProject.fieldCount} 字段`
                            : "未配置（可在「检测委托配置」查看）",
                        ],
                        ["说明", activeProject.description],
                      ].map(([k, v]) => (
                        <tr key={k} className="border-t border-black/[0.05]">
                          <td className="w-28 whitespace-nowrap px-3 py-2 font-medium text-neutral-600">{k}</td>
                          <td className="px-3 py-2 leading-snug">{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <SettingsGroup title="相关知识文档">
                  {docsLoading && <SettingsRow title="正在加载…" />}
                  {!docsLoading && projectDocs.length === 0 && (
                    <SettingsRow
                      title="暂无匹配文档"
                      description={`可将「${activeProject.shortLabel}」相关须知上传并标记为「分析测试」。`}
                    />
                  )}
                  {!docsLoading &&
                    projectDocs.map((d) => (
                      <SettingsRow
                        key={d.id}
                        title={d.title}
                        description={`${d.file} · ${d.preview}`}
                      />
                    ))}
                </SettingsGroup>
              </div>
            )}

            {!activeProject && projectHasSearched && projects.length > 0 && (
              <p className="px-1 text-[13px] text-neutral-500">
                请从上方命中结果中选择测试项目，详情标题与相关文档将跟随所选项目。
              </p>
            )}
          </div>
        )}

        {topTab === "通用" && (
          <div className="space-y-4">
            <SettingsGroup title="政策 / FAQ 文档">
              {docsLoading && <SettingsRow title="正在加载数据库文档…" />}
              {docsError && <SettingsRow title={docsError} description="请刷新重试。" />}
              {!docsLoading && !docsError && generalDocs.length === 0 && (
                <SettingsRow title="暂无通用文档" description="粘贴或上传后会出现在这里。" />
              )}
              {!docsLoading &&
                !docsError &&
                generalDocs.map((d) => (
                  <SettingsRow
                    key={d.id}
                    title={d.title}
                    description={`${d.file} · ${d.preview}`}
                  />
                ))}
            </SettingsGroup>
          </div>
        )}
      </div>
    </div>
  );
}

/** Alias for clearer imports. */
export const DatabaseSection = KnowledgeSection;
