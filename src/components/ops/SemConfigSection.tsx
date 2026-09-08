"use client";

import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";

/** Placeholder until SEM intake lands. */
export function SemConfigSection() {
  return (
    <div>
      <SectionHeader
        title="检测委托配置"
        description="SEM / 分析测试委托的取样须知、报价口径与收样流程配置。功能尚未接入，此处为占位。"
      />

      <div className="space-y-6">
        <SettingsGroup title="即将提供">
          <SettingsRow
            title="取样须知模板"
            description="委托确认后自动下发给客户的寄样说明。"
            control={
              <span className="rounded-[7px] bg-white px-2.5 py-1 text-xs text-neutral-500">
                待接入
              </span>
            }
          />
          <SettingsRow
            title="SEM 默认报价口径"
            description="形貌分析等检测项的默认报价与有效期。"
            control={
              <span className="rounded-[7px] bg-white px-2.5 py-1 text-xs text-neutral-500">
                待接入
              </span>
            }
          />
          <SettingsRow
            title="收样 / 出报告状态机"
            description="与履约订单中的收样、出报告动作对齐。"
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
