"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { DiscountProduct } from "@/components/ops/types";

export function DiscountsSection({
  discountProducts,
  discountBrands,
  discountFilter,
  discountDraft,
  discountLoading,
  discountError,
  discountSaveError,
  discountSaving,
  brandPercent,
  setDiscountFilter,
  setDiscountDraft,
  setBrandPercent,
  onApplyBrand,
  onSave,
}: {
  discountProducts: DiscountProduct[];
  discountBrands: string[];
  discountFilter: string;
  discountDraft: Record<string, string>;
  discountLoading: boolean;
  discountError: string | null;
  discountSaveError: string | null;
  discountSaving: boolean;
  brandPercent: string;
  setDiscountFilter: (v: string) => void;
  setDiscountDraft: React.Dispatch<React.SetStateAction<Record<string, string>>>;
  setBrandPercent: (v: string) => void;
  onApplyBrand: () => void;
  onSave: () => void;
}) {
  const brandsToShow = discountFilter === "全部品牌" ? discountBrands : [discountFilter];

  return (
    <div>
      <SectionHeader
        title="品牌折扣"
        description="仅试剂耗材可设折扣。0 为无折扣，最高 90%。报价卡会展示原价、折扣与优惠价；检测服务仍按原价。"
      />

      <div className="space-y-6">
        <SettingsGroup title="筛选与整品牌">
          <SettingsRow
            title="筛选品牌"
            description="选择品牌后可批量设置折扣。"
            control={
              <select
                className="h-8 rounded-[7px] border border-black/10 bg-white px-2 text-sm"
                value={discountFilter}
                onChange={(e) => setDiscountFilter(e.target.value)}
              >
                <option>全部品牌</option>
                {discountBrands.map((b) => (
                  <option key={b}>{b}</option>
                ))}
              </select>
            }
          />
          {discountFilter !== "全部品牌" && (
            <SettingsRow
              title="整品牌折扣 %"
              description={`将「${discountFilter}」下全部商品设为同一折扣。`}
              control={
                <div className="flex items-center gap-2">
                  <Input
                    className="h-8 w-24 rounded-[7px] bg-white"
                    inputMode="numeric"
                    placeholder="例如 8"
                    value={brandPercent}
                    onChange={(e) => setBrandPercent(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    className="h-8 rounded-[7px] px-3"
                    disabled={discountSaving}
                    onClick={onApplyBrand}
                  >
                    应用到该品牌
                  </Button>
                </div>
              }
            />
          )}
        </SettingsGroup>

        <SettingsGroup title="商品折扣">
          {discountLoading && <SettingsRow title="正在加载商品折扣…" />}
          {discountError && <SettingsRow title={discountError} description="请刷新重试。" />}
          {!discountLoading && !discountError && discountProducts.length === 0 && (
            <SettingsRow title="暂无试剂商品" description="无法设置折扣。" />
          )}
          {!discountLoading &&
            !discountError &&
            brandsToShow.map((brand) => {
              const rows = discountProducts.filter((p) => p.brand === brand);
              if (!rows.length) return null;
              return (
                <div key={brand}>
                  <div className="border-b border-black/[0.06] px-4 py-2 text-[13px] font-medium text-neutral-500">
                    {brand}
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

        <SettingsGroup title="保存">
          <SettingsRow
            title="保存折扣"
            description="新报价将按优惠价计算。"
            control={
              <Button
                size="sm"
                className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                disabled={discountSaving || discountLoading || !discountProducts.length}
                onClick={onSave}
              >
                {discountSaving ? "保存中…" : "保存折扣"}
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
