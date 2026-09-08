"use client";

import { SectionHeader, SettingsGroup, SettingsRow } from "@/components/ops/SettingsPrimitives";
import type { Doc, DiscountProduct, OpsSectionId, Order } from "@/components/ops/types";
import { OPS_ORDER_BUCKET_STATUSES } from "@/lib/format";

export function OverviewSection({
  orders,
  docs,
  catalogTotal,
  discountProducts,
  onNavigate,
}: {
  orders: Order[];
  docs: Doc[];
  catalogTotal: number;
  discountProducts: DiscountProduct[];
  onNavigate: (id: OpsSectionId) => void;
}) {
  const actionable = orders.filter((o) =>
    [
      ...OPS_ORDER_BUCKET_STATUSES.paid,
      "in_testing",
    ].includes(o.status),
  ).length;
  const discounted = discountProducts.filter((p) => p.discountPercent > 0).length;

  return (
    <div>
      <SectionHeader
        title="概览"
        description="履约后台总览。从左侧切换各业务模块；本页汇总关键计数。"
      />

      <div className="space-y-6">
        <SettingsGroup title="业务快照">
          <SettingsRow
            title="订单管理"
            description="待付款 / 已付款 / 已发货 / 已完成；含待发货、待收样与检测中需操作单。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("orders")}
              >
                {actionable} 待办 →
              </button>
            }
          />
          <SettingsRow
            title="用户管理"
            description="Prisma 用户资料、地址与订单摘要。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("users")}
              >
                查看 →
              </button>
            }
          />
          <SettingsRow
            title="数据库"
            description="试剂耗材按品牌分表；分析测试按项目；政策文档入库。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("knowledge")}
              >
                {docs.length} 篇 →
              </button>
            }
          />
          <SettingsRow
            title="商品目录"
            description="brand+sku 索引条数。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("catalog")}
              >
                {catalogTotal} 条 →
              </button>
            }
          />
          <SettingsRow
            title="已设折扣商品"
            description="折扣百分比大于 0 的试剂。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("discounts")}
              >
                {discounted} 件 →
              </button>
            }
          />
        </SettingsGroup>

        <SettingsGroup title="检测">
          <SettingsRow
            title="检测委托配置"
            description="预览已落地的 SEM 等 intake schema。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("sem")}
              >
                查看 →
              </button>
            }
          />
          <SettingsRow
            title="检测报价"
            description="为 SEM 等委托选项设置 priceFen。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("pricing")}
              >
                配置 →
              </button>
            }
          />
          <SettingsRow
            title="测试清单"
            description="下载已提交的检测委托/报价清单。"
            control={
              <button
                type="button"
                className="text-sm font-medium text-[#007aff]"
                onClick={() => onNavigate("test-orders")}
              >
                查看 →
              </button>
            }
          />
        </SettingsGroup>

        <SettingsGroup title="说明">
          <SettingsRow
            title="后台布局"
            description="本页采用设置面板式左右栏：左侧导航，右侧仅展示当前模块。不使用手机壳。"
          />
        </SettingsGroup>
      </div>
    </div>
  );
}
