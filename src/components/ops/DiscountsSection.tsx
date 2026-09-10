"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { DiscountProduct } from "@/components/ops/types";

export type BrandDiscountMeta = {
  suggestedDiscountPercent: number | null;
  fromCenter: boolean;
  productCount: number;
  avgDiscountPercent: number;
};

export function DiscountsSection({
  discountProducts,
  discountBrands,
  brandMeta,
  discountFilter,
  discountDraft,
  discountLoading,
  discountSearching,
  discountError,
  discountSaveError,
  discountSaving,
  brandPercent,
  lastUpdatedCount,
  totalForBrand,
  discountSearchQ,
  hasSearched,
  setDiscountFilter,
  setDiscountDraft,
  setBrandPercent,
  setDiscountSearchQ,
  onApplyBrand,
  onSearchProducts,
  onSave,
}: {
  discountProducts: DiscountProduct[];
  discountBrands: string[];
  brandMeta: Record<string, BrandDiscountMeta>;
  discountFilter: string;
  discountDraft: Record<string, string>;
  discountLoading: boolean;
  discountSearching: boolean;
  discountError: string | null;
  discountSaveError: string | null;
  discountSaving: boolean;
  brandPercent: string;
  lastUpdatedCount: number | null;
  totalForBrand: number;
  discountSearchQ: string;
  hasSearched: boolean;
  setDiscountFilter: (v: string) => void;
  setDiscountDraft: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setBrandPercent: (v: string) => void;
  setDiscountSearchQ: (v: string) => void;
  onApplyBrand: () => void;
  onSearchProducts: () => void;
  onSave: () => void;
}) {
  const selectedMeta = discountFilter !== "全部品牌" ? brandMeta[discountFilter] : undefined;
  const suggested = selectedMeta?.suggestedDiscountPercent;
  const brandsToShow = [...new Set(discountProducts.map((p) => p.brand))].sort((a, b) =>
    a.localeCompare(b, "zh-CN"),
  );
  const busy = discountLoading || discountSearching;

  return (
    <div>
      <SectionHeader
        title="品牌折扣"
        description="按品牌设置折扣百分比，一键应用到该品牌全部商品；目录原价不变，报价/比价/购物车按优惠价。检测服务不受影响。品牌列表仅来自「试剂耗材品牌中心」白名单；目录别名（如国药集团、阿拉丁、Merck、研域）会归入对应正式名一并应用。"
      />

      <div className="space-y-6">
        <SettingsGroup title="按品牌设置（主路径）">
          <SettingsRow
            title="选择品牌"
            description="先选品牌，再填写折扣 %。仅品牌中心白名单；别名商品计入对应正式品牌。"
            control={
              <select
                className="h-8 max-w-[220px] rounded-[7px] border border-black/10 bg-white px-2 text-sm"
                value={discountFilter}
                onChange={(e) => setDiscountFilter(e.target.value)}
              >
                <option value="全部品牌">全部品牌</option>
                {discountBrands.map((b) => {
                  const m = brandMeta[b];
                  const count = m?.productCount ?? 0;
                  return (
                    <option key={b} value={b}>
                      {b}
                      {count ? `（${count}）` : ""}
                    </option>
                  );
                })}
              </select>
            }
          />
          {discountFilter !== "全部品牌" && (
            <>
              <SettingsRow
                title="品牌折扣 %"
                description={
                  selectedMeta
                    ? `目录商品 ${selectedMeta.productCount} 个 · 当前均折 ${selectedMeta.avgDiscountPercent}%${
                        suggested != null ? ` · 品牌中心最低售价折约 ${suggested}% 优惠` : ""
                      }`
                    : `将「${discountFilter}」下符合条件的商品设为同一折扣（默认全部 SKU）。`
                }
                control={
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <Input
                      className="h-8 w-24 rounded-[7px] bg-white"
                      inputMode="numeric"
                      placeholder="例如 10"
                      value={brandPercent}
                      onChange={(e) => setBrandPercent(e.target.value)}
                    />
                    {suggested != null && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-8 rounded-[7px] px-2 text-xs"
                        disabled={discountSaving}
                        onClick={() => setBrandPercent(String(suggested))}
                      >
                        填入建议 {suggested}%
                      </Button>
                    )}
                    <Button
                      size="sm"
                      className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                      disabled={discountSaving || !brandPercent.trim()}
                      onClick={onApplyBrand}
                    >
                      {discountSaving ? "应用中…" : "应用到该品牌全部商品"}
                    </Button>
                  </div>
                }
              >
                {lastUpdatedCount != null ? (
                  <p className="text-sm text-neutral-600">已更新 {lastUpdatedCount} 个商品的折扣。</p>
                ) : null}
                {discountSaveError ? <p className="text-sm text-red-600">{discountSaveError}</p> : null}
              </SettingsRow>
            </>
          )}
          {discountFilter === "全部品牌" && (
            <SettingsRow title="请先选择品牌" description="整品牌折扣需指定品牌后再应用。" />
          )}
        </SettingsGroup>

        <SettingsGroup title="单品覆盖（可选）">
          <SettingsRow
            title="搜索商品"
            description="先按货号、名称或 CAS 搜索，再对命中结果改折扣。不默认罗列品牌下全部 SKU。"
            control={
              <div className="flex flex-wrap items-center justify-end gap-2">
                <Input
                  className="h-8 w-44 rounded-[7px] bg-white sm:w-56"
                  placeholder="货号 / 名称 / CAS"
                  value={discountSearchQ}
                  onChange={(e) => setDiscountSearchQ(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") onSearchProducts();
                  }}
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-8 rounded-[7px] px-3"
                  disabled={busy || !discountSearchQ.trim()}
                  onClick={onSearchProducts}
                >
                  {discountSearching ? "搜索中…" : "搜索"}
                </Button>
              </div>
            }
          />
          {discountLoading && <SettingsRow title="正在加载品牌折扣…" />}
          {discountError && <SettingsRow title={discountError} description="请刷新重试。" />}
          {!discountLoading && !discountError && discountFilter !== "全部品牌" && totalForBrand === 0 && (
            <SettingsRow
              title="该品牌暂无目录商品"
              description="可从商品目录导入后再应用折扣；品牌中心名录仍可保留供后续使用。"
            />
          )}
          {!busy &&
            !discountError &&
            !hasSearched &&
            !(discountFilter !== "全部品牌" && totalForBrand === 0) && (
              <SettingsRow title="输入货号、名称或 CAS 搜索后再改单品折扣" />
            )}
          {!busy && !discountError && hasSearched && discountProducts.length === 0 && (
            <SettingsRow title="未找到匹配商品" description="请换货号、名称或 CAS 再试。" />
          )}
          {!busy &&
            !discountError &&
            brandsToShow.map((catalogBrand) => {
              const rows = discountProducts.filter((p) => p.brand === catalogBrand);
              if (!rows.length) return null;
              const aliasHint =
                discountFilter !== "全部品牌" && catalogBrand !== discountFilter
                  ? `（目录品牌，归属「${discountFilter}」）`
                  : "";
              return (
                <div key={catalogBrand}>
                  <div className="border-b border-black/[0.06] px-4 py-2 text-[13px] font-medium text-neutral-500">
                    {catalogBrand}
                    {aliasHint}
                    {` · 显示 ${rows.length} 条命中`}
                  </div>
                  {rows.map((p) => (
                    <SettingsRow
                      key={p.id}
                      title={`${p.name} · ${p.sku}`}
                      description={`原价 ${p.originalPrice} · 优惠价 ${p.salePrice}`}
                      control={
                        <label className="flex items-center gap-1.5 text-xs text-neutral-500">
                          折扣 %
                          <Input
                            className="h-8 w-16 rounded-[7px] bg-white"
                            inputMode="numeric"
                            value={discountDraft[p.id] ?? String(p.discountPercent)}
                            onChange={(e) =>
                              setDiscountDraft((d) => ({ ...d, [p.id]: e.target.value }))
                            }
                          />
                        </label>
                      }
                    />
                  ))}
                </div>
              );
            })}
        </SettingsGroup>

        <SettingsGroup title="保存单品覆盖">
          <SettingsRow
            title="保存当前搜索结果折扣"
            description="仅保存上方搜索命中的单品覆盖；整品牌请用上方「应用到该品牌全部商品」。"
            control={
              <Button
                size="sm"
                variant="secondary"
                className="h-8 rounded-[7px] px-3"
                disabled={discountSaving || busy || !discountProducts.length}
                onClick={onSave}
              >
                {discountSaving ? "保存中…" : "保存单品折扣"}
              </Button>
            }
          >
            {discountSaveError ? <p className="text-sm text-red-600">{discountSaveError}</p> : null}
          </SettingsRow>
        </SettingsGroup>
      </div>
    </div>
  );
}
