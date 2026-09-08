"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { CatalogHit } from "@/components/ops/types";

export function CatalogSection({
  catalogQ,
  catalogHits,
  catalogTotal,
  catalogImporting,
  catalogFileRef,
  setCatalogQ,
  onSearch,
  onImportFromKnowledge,
  onUploadFile,
}: {
  catalogQ: string;
  catalogHits: CatalogHit[];
  catalogTotal: number;
  catalogImporting: boolean;
  catalogFileRef: React.RefObject<HTMLInputElement | null>;
  setCatalogQ: (v: string) => void;
  onSearch: () => void;
  onImportFromKnowledge: () => void;
  onUploadFile: () => void;
}) {
  return (
    <div>
      <SectionHeader
        title="商品目录"
        description="品牌表按 CAS 导入与对齐；货号仅品牌内标识（可跨品牌重复）。检索最多 20 条；比价：名称命中 → 取 CAS → 拉齐各品牌，再按包装分组。无 CAS 耗材走 compareGroup。xlsx 请走本区或履约上传。"
      />

      <div className="space-y-6">
        <SettingsGroup title="目录概况">
          <SettingsRow
            title="当前索引规模"
            description="按 brand+sku 去重计数。"
            control={<span className="text-sm font-medium text-neutral-700">{catalogTotal} 条</span>}
          />
        </SettingsGroup>

        <SettingsGroup title="检索">
          <SettingsRow
            title="名称 / CAS / 货号"
            description="例如 乙腈 或 75-05-8。"
            control={
              <Button
                size="sm"
                variant="secondary"
                className="h-8 rounded-[7px] px-3"
                onClick={onSearch}
              >
                检索
              </Button>
            }
          >
            <Input
              className="max-w-md rounded-[7px] bg-white"
              placeholder="名称 / CAS / 货号，例如 乙腈 或 75-05-8"
              value={catalogQ}
              onChange={(e) => setCatalogQ(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") onSearch();
              }}
            />
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="导入">
          <SettingsRow
            title="从数据库文档导入阿拉丁表"
            description="读取已入库的阿拉丁 Markdown 并写入目录索引。"
            control={
              <Button
                size="sm"
                variant="secondary"
                className="h-8 rounded-[7px] px-3"
                disabled={catalogImporting}
                onClick={onImportFromKnowledge}
              >
                {catalogImporting ? "导入中…" : "导入阿拉丁表"}
              </Button>
            }
          />
          <SettingsRow
            title="上传到目录索引"
            description="支持 .xlsx / .xls / .csv / .md。"
            control={
              <Button
                size="sm"
                className="pressable h-8 rounded-[7px] bg-[#007aff] px-3"
                disabled={catalogImporting}
                onClick={onUploadFile}
              >
                上传到目录索引
              </Button>
            }
          >
            <Input
              ref={catalogFileRef}
              type="file"
              accept=".xlsx,.xls,.csv,.md"
              className="max-w-md rounded-[7px] bg-white"
            />
          </SettingsRow>
        </SettingsGroup>

        <SettingsGroup title="检索结果">
          {catalogHits.length === 0 ? (
            <SettingsRow title="无命中" description="先导入目录或换关键词。" />
          ) : (
            catalogHits.map((p) => (
              <SettingsRow
                key={`${p.brand}-${p.sku}`}
                title={p.name}
                description={`${p.brand} · ${p.sku} · ${p.cas || "无CAS"} · ${p.salePrice} · 库存 ${p.stock}`}
              />
            ))
          )}
        </SettingsGroup>
      </div>
    </div>
  );
}
