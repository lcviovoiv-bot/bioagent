import Link from "next/link";
import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { loadStage1RealSkus } from "@/lib/geo/public-skus";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { id } = await params;
  const sku = loadStage1RealSkus().find((s) => s.id === id);
  return {
    title: sku ? `${sku.name} · 能力目录` : "未找到该能力",
    robots: { index: true, follow: true },
  };
}

export default async function CapabilityDetailPage({ params }: Props) {
  const { id } = await params;
  const sku = loadStage1RealSkus().find((s) => s.id === id);

  if (!sku) {
    return (
      <PublicSite current="capabilities">
        <h1 className="text-3xl font-semibold tracking-tight">未找到该能力</h1>
        <p className="mt-4 leading-relaxed text-muted-foreground">
          没有找到 id 为 <span className="font-mono">{id}</span> 的能力，请返回能力目录查看已接通的分析。
        </p>
        <Link
          href="/capabilities"
          className="mt-6 inline-block font-medium text-foreground underline underline-offset-4"
        >
          返回能力目录
        </Link>
      </PublicSite>
    );
  }

  return (
    <PublicSite current="capabilities">
      <Link href="/capabilities" className="text-sm text-muted-foreground hover:text-foreground">
        ← 返回能力目录
      </Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">{sku.name}</h1>
      <p className="mt-2 font-mono text-xs text-muted-foreground">{sku.id}</p>
      <p className="mt-4 leading-relaxed text-muted-foreground">{sku.summary}</p>
      <p className="mt-4 text-sm text-foreground">
        运行位置：{sku.place}
        {sku.live ? " · 已上线" : ""}
        {sku.capped ? " · 有输入规模上限" : ""}
      </p>
      <Link
        href="/workbench"
        className="mt-8 inline-flex items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
      >
        发起该能力任务
      </Link>
    </PublicSite>
  );
}
