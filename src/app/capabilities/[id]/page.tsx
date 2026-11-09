import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { loadStage1RealSkus } from "@/lib/geo/public-skus";
import { localizeSku, SKU_NAME_EN } from "@/lib/capabilities/sku-en";
import { T } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const sku = loadStage1RealSkus().find((s) => s.id === id);
  const en = (await readLocale()) === "en";
  const name = sku ? ((en ? SKU_NAME_EN[sku.id] : sku.name) ?? sku.name) : "";
  return {
    title: sku ? `${name} · ${en ? "Capability catalog" : "能力目录"}` : en ? "Capability not found" : "未找到该能力",
    robots: { index: true, follow: true },
  };
}

export default async function CapabilityDetailPage({ params }: Props) {
  const { id } = await params;
  const en = (await readLocale()) === "en";
  const found = loadStage1RealSkus().find((s) => s.id === id);
  const sku = found ? localizeSku(found, en) : undefined;

  if (!sku) {
    return (
      <PublicSite current="capabilities">
        <h1 className="text-3xl font-semibold tracking-tight"><T>{"未找到该能力"}</T></h1>
        <p className="mt-4 leading-relaxed text-muted-foreground">
          <T>{"没有找到 id 为"}</T><span className="font-mono">{id}</span> <T>{"的能力，请返回能力目录查看已接通的分析。"}</T></p>
        <Link
          href="/capabilities"
          className="mt-6 inline-block font-medium text-foreground underline underline-offset-4"
        >
          <T>{"返回能力目录"}</T></Link>
      </PublicSite>
    );
  }

  return (
    <PublicSite current="capabilities">
      <Link href="/capabilities" className="text-sm text-muted-foreground hover:text-foreground">
        <T>{"← 返回能力目录"}</T></Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">{sku.name}</h1>
      <p className="mt-2 font-mono text-xs text-muted-foreground">{sku.id}</p>
      <p className="mt-4 leading-relaxed text-muted-foreground">{sku.summary}</p>
      <p className="mt-4 text-sm text-foreground">
        <T>{"运行位置："}</T><T>{sku.place}</T>
        {sku.live ? <>{" · "}<T>{"已上线"}</T></> : ""}
        {sku.capped ? <>{" · "}<T>{"有输入规模上限"}</T></> : ""}
      </p>
      <Link
        href="/workbench"
        className="mt-8 inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
      >
        <T>{"发起该能力任务"}</T></Link>
    </PublicSite>
  );
}
