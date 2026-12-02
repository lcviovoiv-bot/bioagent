import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { groupPublicSkus, loadStage1RealSkus } from "@/lib/geo/public-skus";
import { publicScale } from "@/lib/geo/scale";
import { localizeSku } from "@/lib/capabilities/sku-en";
import { T } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Capability catalog" : "能力目录",
    description: en
      ? `Bioinformatics analyses on BioAgent (${PRODUCT_NAME_EN}) that are wired up and produce real results. Credits are pre-frozen only after plan confirmation, jobs run at the National Supercomputing Center in Changsha (Tianhe) and settle by core-hours — saving labs time, effort and money. Unwired analyses are not listed.`
      : `智生云算（${PRODUCT_NAME_EN}）已接通、能出真实结果的生信分析。你说清目标，A1 自主规划并在沙箱执行，任务提交时按预算冻结积分，作业调度到国家超算长沙（天河）运行，按核时结算，帮课题组省时、省力、省经费。未接通的类型不在本页。`,
    path: "/capabilities",
  });
}

export default async function CapabilitiesPage() {
  const en = (await readLocale()) === "en";
  const scale = publicScale();
  const groups = groupPublicSkus(loadStage1RealSkus()).map((group) => ({
    ...group,
    items: group.items.map((sku) => localizeSku(sku, en)),
  }));

  return (
    <PublicSite current="capabilities">
      <h1 className="text-3xl font-semibold tracking-tight"><T>{"能力目录"}</T></h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        <T>{"这些分析挂在同一条一键式全流程上：你用对话说清目标，A1 自主规划并在沙箱执行，任务提交时按预算冻结积分，作业调度到国家超算长沙（天河）运行，结束后按核时或用量结算，用来省时、省力、省经费。本页只列出已经接通、能出真实结果的能力。具体哪些通路当前可提交，以本页和工作台目录为准，平台仍在持续接通真实算力与参考基因组。"}</T></p>
      <p className="mt-3 text-sm leading-relaxed text-muted-foreground" data-testid="public-scale">
        {en
          ? `This page lists ${scale.skus} analysis pathways that are wired up and return real results; ${scale.capped} of them reject oversized input instead of degrading silently. Upstream source projection (catalog entries only, not a claim that every path runs here): ${scale.officialTools} tool descriptions across ${scale.officialModules} discipline modules, ${scale.dataLakeFiles} data-lake reference datasets, ${scale.bioskills} experimental-protocol index entries (${scale.bioskillsShipped} in the public index).`
          : `本页列出 ${scale.skus} 条已接通、能出真实结果的分析通路，其中 ${scale.capped} 条对输入规模设上限、超限直接拒绝。上游官方源码投影（只读目录条目，不代表本平台已跑通）：${scale.officialTools} 条工具描述、${scale.officialModules} 个学科模块、${scale.dataLakeFiles} 条数据湖数据集；实验方案索引 ${scale.bioskills} 条，其中 ${scale.bioskillsShipped} 条随公开索引发布。`}
      </p>
      <div className="mt-10 space-y-12">
        {groups.map((group) => (
          <section key={group.place}>
            <h2 className="text-xl font-semibold"><T>{group.place}</T></h2>
            <ul className="mt-4 space-y-6">
              {group.items.map((sku) => (
                <li key={sku.id} id={sku.id} className="scroll-mt-6 border-b border-border pb-6">
                  {/* /workbench/new 暂不支持 ?capability= 预填，故跳转到工作台发起任务 */}
                  <Link href="/new" className="group inline-block">
                    <h3 className="text-base font-semibold group-hover:underline">{sku.name}</h3>
                  </Link>
                  <Link
                    href={`/capabilities/${sku.id}`}
                    className="mt-1 block font-mono text-xs text-muted-foreground transition-colors hover:text-foreground hover:underline"
                  >
                    {sku.id}
                  </Link>
                  <p className="mt-2 leading-relaxed text-muted-foreground">{sku.summary}</p>
                  {(sku.live || sku.capped) && (
                    <p className="mt-2 text-sm text-foreground">
                      {sku.live ? <T>{"已上线"}</T> : ""}
                      {sku.live && sku.capped ? " · " : ""}
                      {sku.capped ? <T>{"有输入规模上限"}</T> : ""}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </PublicSite>
  );
}
