import { PublicSite } from "@/components/layout/public-site";
import { ProCheckout } from "@/components/billing/pro-checkout";
import { isProCycle, type ProCycle } from "@/lib/billing/pro-plans";

export const metadata = {
  title: "升级到 Pro · 智生云算 BioAgent",
  description: "按人民币同额计费：¥100/月，或 ¥1,000/年（送 2 个月）。支持支付宝与微信支付。",
};

export default async function UpgradePage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const params = await searchParams;
  const raw = Array.isArray(params.cycle) ? params.cycle[0] : params.cycle;
  const cycle: ProCycle = isProCycle(raw) ? raw : "monthly";
  return (
    <PublicSite current="pricing" wide>
      <ProCheckout initialCycle={cycle} />
    </PublicSite>
  );
}
