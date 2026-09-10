"use client";

import { useEffect, useState } from "react";
import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";

type SchemaSummary = {
  id: string;
  title: string;
  testCode: string;
  testServiceId: string;
  subtitle?: string;
  aliases: string[];
  sectionCount: number;
  fieldCount: number;
  requiredCount: number;
  sections: { id: string; title: string; fieldCount: number }[];
};

/** Read-only preview of landed intake schemas (data/test-intakes). */
export function SemConfigSection() {
  const [schemas, setSchemas] = useState<SchemaSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setLoading(true);
    fetch("/api/ops/intake-schemas")
      .then(async (r) => {
        if (!r.ok) throw new Error("load");
        return r.json();
      })
      .then((data: { schemas?: SchemaSummary[] }) => {
        setSchemas(data.schemas ?? []);
        setError(null);
      })
      .catch(() => setError("委托配置加载失败，请刷新重试"))
      .finally(() => setLoading(false));
  }, []);

  return (
    <div>
      <SectionHeader
        title="检测委托配置"
        description="SEM / ICP-OES/MS 等分析测试委托的表单结构来自 data/test-intakes。此处只读预览；客服对话里的 Intake 卡片会按该配置收集样品信息并报价。"
      />

      <div className="space-y-6">
        <SettingsGroup title="已落地配置">
          {loading && <SettingsRow title="正在加载委托配置…" />}
          {error && (
            <SettingsRow title={error} description="若 schema 尚未入库，请先合并 intake 相关变更。" />
          )}
          {!loading && !error && schemas.length === 0 && (
            <SettingsRow
              title="暂无委托 schema"
              description="将 JSON 放入 data/test-intakes/ 后会出现在这里。"
            />
          )}
          {!loading &&
            !error &&
            schemas.map((s) => (
              <SettingsRow
                key={s.id}
                title={`${s.title} · ${s.testCode}`}
                description={`${s.sectionCount} 个分组 · ${s.fieldCount} 个字段（必填 ${s.requiredCount}）· 服务 ${s.testServiceId}`}
                control={
                  <span className="rounded-[7px] bg-white px-2.5 py-1 text-xs text-neutral-500">
                    只读
                  </span>
                }
              >
                <div className="space-y-2 text-[13px] text-neutral-600">
                  {s.subtitle ? <p>{s.subtitle}</p> : null}
                  <p>
                    别名：{s.aliases.slice(0, 8).join("、")}
                    {s.aliases.length > 8 ? "…" : ""}
                  </p>
                  <ul className="space-y-1">
                    {s.sections.map((sec) => (
                      <li key={sec.id}>
                        {sec.title} · {sec.fieldCount} 字段
                      </li>
                    ))}
                  </ul>
                </div>
              </SettingsRow>
            ))}
        </SettingsGroup>

        <SettingsGroup title="后续可编辑">
          <SettingsRow
            title="取样须知 / 报价口径"
            description="数据库已有 SEM / ICP 预约须知与报价说明；表单字段编辑器尚未接入。"
            control={
              <span className="rounded-[7px] bg-white px-2.5 py-1 text-xs text-neutral-500">
                待接入
              </span>
            }
          />
        </SettingsGroup>
      </div>
    </div>
  );
}
