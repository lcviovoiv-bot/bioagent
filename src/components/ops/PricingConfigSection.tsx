"use client";

import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import { opsFetch } from "@/lib/ops-session";
import { toast } from "sonner";

type SchemaMeta = { id: string; title: string; testCode: string; testServiceId: string };
type OptRow = {
  sectionId: string;
  sectionTitle: string;
  fieldId: string;
  fieldLabel: string;
  optionValue: string;
  optionLabel: string;
  priceFen: number;
  price: string;
  perSample: boolean;
  hasPrice: boolean;
  hideOptionPrice?: boolean;
};
type ElementPricing = {
  fieldId?: string;
  testProjectFieldId?: string;
  oes?: { pricePerElementFen: number; projects: string[] };
  ms?: { pricePerElementFen: number; projects: string[] };
};


function fenToYuanInput(fen: number) {
  return (fen / 100).toFixed(2);
}

function yuanToFen(v: string) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return NaN;
  return Math.round(n * 100);
}

export function PricingConfigSection() {
  const [schemas, setSchemas] = useState<SchemaMeta[]>([]);
  const [schemaId, setSchemaId] = useState("sem");
  const [options, setOptions] = useState<OptRow[]>([]);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [perSampleDraft, setPerSampleDraft] = useState<Record<string, boolean>>({});
  const [baseYuan, setBaseYuan] = useState("");
  const [useServiceBase, setUseServiceBase] = useState(true);
  const [serviceBase, setServiceBase] = useState("—");
  const [formula, setFormula] = useState("");
  const [elementPricing, setElementPricing] = useState<ElementPricing | null>(null);
  const [oesYuan, setOesYuan] = useState("30.00");
  const [msYuan, setMsYuan] = useState("50.00");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function keyOf(o: Pick<OptRow, "fieldId" | "optionValue">) {
    return `${o.fieldId}::${o.optionValue}`;
  }

  async function load(id = schemaId) {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/ops/test-pricing?schemaId=${encodeURIComponent(id)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "加载失败");
      setSchemas(data.schemas || []);
      setSchemaId(data.schema?.id || id);
      setOptions(data.options || []);
      setDraft(
        Object.fromEntries(
          (data.options as OptRow[]).map((o) => [keyOf(o), fenToYuanInput(o.priceFen)]),
        ),
      );
      setPerSampleDraft(
        Object.fromEntries((data.options as OptRow[]).map((o) => [keyOf(o), o.perSample])),
      );
      const hasOverride = typeof data.schema?.pricing?.baseFen === "number";
      setUseServiceBase(!hasOverride);
      setBaseYuan(fenToYuanInput(data.baseFen || 0));
      setServiceBase(data.test?.price || "—");
      setFormula(data.formula || "");
      const ep = (data.elementPricing || data.schema?.pricing?.elementPricing || null) as ElementPricing | null;
      setElementPricing(ep);
      setOesYuan(fenToYuanInput(ep?.oes?.pricePerElementFen ?? 3000));
      setMsYuan(fenToYuanInput(ep?.ms?.pricePerElementFen ?? 5000));
    } catch (e) {
      setError(e instanceof Error ? e.message : "加载失败");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load("sem");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const grouped = useMemo(() => {
    const map = new Map<string, { title: string; rows: OptRow[] }>();
    for (const o of options) {
      const g = map.get(o.sectionId) || { title: o.sectionTitle, rows: [] };
      g.rows.push(o);
      map.set(o.sectionId, g);
    }
    return [...map.entries()];
  }, [options]);

  async function save() {
    setSaving(true);
    try {
      const patches = options.map((o) => {
        const k = keyOf(o);
        const fen = yuanToFen(draft[k] ?? "0");
        if (!Number.isFinite(fen)) throw new Error(`无效价格：${o.optionLabel}`);
        return {
          fieldId: o.fieldId,
          optionValue: o.optionValue,
          priceFen: fen,
          perSample: perSampleDraft[k] ?? fen > 0,
        };
      });
      const body: Record<string, unknown> = {
        schemaId,
        patches,
        basePerSample: elementPricing ? false : true,
      };
      if (useServiceBase) body.baseFen = null;
      else {
        const fen = yuanToFen(baseYuan);
        if (!Number.isFinite(fen)) throw new Error("基础价无效");
        body.baseFen = fen;
      }
      if (elementPricing) {
        const oesFen = yuanToFen(oesYuan);
        const msFen = yuanToFen(msYuan);
        if (!Number.isFinite(oesFen) || !Number.isFinite(msFen)) throw new Error("元素单价无效");
        body.elementPricing = {
          fieldId: elementPricing.fieldId || "selectedElements",
          testProjectFieldId: elementPricing.testProjectFieldId || "testProject",
          oes: { pricePerElementFen: oesFen, projects: elementPricing.oes?.projects || ["icpoes", "full_oes"] },
          ms: { pricePerElementFen: msFen, projects: elementPricing.ms?.projects || ["icpms", "full_ms"] },
        };
      }
      const res = await opsFetch("/api/ops/test-pricing", {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "保存失败");
      toast.success("检测报价已保存，对话委托卡片将按新价实时合计");
      await load(schemaId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "保存失败");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <SectionHeader
        title="检测报价配置"
        description="为委托表单每一个选项设置报价（分/元）。对话卡片点选时实时合计；提交后的报价单行项目即测试清单。"
      />

      {formula ? (
        <p className="mb-4 rounded-[8px] bg-[#f5f5f5] px-4 py-3 text-[13px] leading-relaxed text-neutral-600">
          公式：{formula}
        </p>
      ) : null}

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <label className="text-sm">
          检测项目
          <select
            className="mt-1 block h-9 rounded-md border bg-transparent px-2 text-sm"
            value={schemaId}
            onChange={(e) => void load(e.target.value)}
          >
            {(schemas.length ? schemas : [{ id: schemaId, title: schemaId, testCode: "", testServiceId: "" }]).map(
              (s) => (
                <option key={s.id} value={s.id}>
                  {s.title}（{s.testCode || s.id}）
                </option>
              ),
            )}
          </select>
        </label>
        <label className="text-sm">
          基础价（元）
          <Input
            className="mt-1 w-32"
            disabled={useServiceBase}
            value={baseYuan}
            onChange={(e) => setBaseYuan(e.target.value)}
          />
        </label>
        <label className="flex items-center gap-2 text-sm text-neutral-600">
          <input
            type="checkbox"
            checked={useServiceBase}
            onChange={(e) => setUseServiceBase(e.target.checked)}
          />
          使用目录基础价 {serviceBase}
        </label>
        <Button className="pressable rounded-full bg-[#007aff]" disabled={saving || loading} onClick={() => void save()}>
          {saving ? "保存中…" : "保存报价"}
        </Button>
      </div>

      
      {elementPricing ? (
        <SettingsGroup title="按元素计价（ICP）">
          <SettingsRow
            title="ICP-OES 单价 / 元素"
            description={`适用于 ${(elementPricing.oes?.projects || ["icpoes", "full_oes"]).join("、")}`}
            control={
              <label className="flex items-center gap-1 text-xs text-neutral-500">
                元
                <Input className="h-8 w-24" inputMode="decimal" value={oesYuan} onChange={(e) => setOesYuan(e.target.value)} />
              </label>
            }
          />
          <SettingsRow
            title="ICP-MS 单价 / 元素"
            description={`适用于 ${(elementPricing.ms?.projects || ["icpms", "full_ms"]).join("、")}`}
            control={
              <label className="flex items-center gap-1 text-xs text-neutral-500">
                元
                <Input className="h-8 w-24" inputMode="decimal" value={msYuan} onChange={(e) => setMsYuan(e.target.value)} />
              </label>
            }
          />
        </SettingsGroup>
      ) : null}

{loading && <p className="text-sm text-neutral-400">加载中…</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}

      <div className="space-y-6">
        {grouped.map(([sectionId, g]) => (
          <SettingsGroup key={sectionId} title={g.title}>
            {g.rows.map((o) => {
              const k = keyOf(o);
              return (
                <SettingsRow
                  key={k}
                  title={o.optionLabel}
                  description={`${o.fieldLabel} · ${o.optionValue}`}
                  control={
                    <div className="flex flex-wrap items-center gap-2">
                      <label className="flex items-center gap-1 text-xs text-neutral-500">
                        元
                        <Input
                          className="h-8 w-24"
                          inputMode="decimal"
                          value={draft[k] ?? "0"}
                          onChange={(e) => setDraft((d) => ({ ...d, [k]: e.target.value }))}
                        />
                      </label>
                      <label className="flex items-center gap-1 text-xs text-neutral-500">
                        <input
                          type="checkbox"
                          checked={perSampleDraft[k] ?? false}
                          onChange={(e) =>
                            setPerSampleDraft((d) => ({ ...d, [k]: e.target.checked }))
                          }
                        />
                        ×样品数
                      </label>
                    </div>
                  }
                />
              );
            })}
          </SettingsGroup>
        ))}
      </div>
    </div>
  );
}
