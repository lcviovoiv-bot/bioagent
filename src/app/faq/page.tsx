import { JsonLd } from "@/components/geo/json-ld";
import { PublicSite } from "@/components/layout/public-site";
import { FAQ_ITEMS } from "@/lib/geo/faq";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { faqJsonLd } from "@/lib/geo/jsonld";

export const metadata = publicPageMetadata({
  title: "常见问题",
  description:
    `智生云算（${PRODUCT_NAME_EN}）常见问题：一键式全流程怎么走，如何省时、省力、省经费，确认后如何预冻结积分，天河与核时结算，试用以及人源基因组限制。`,
  path: "/faq",
});

export default function FaqPage() {
  return (
    <PublicSite current="faq">
      <JsonLd data={faqJsonLd()} />
      <h1 className="text-3xl font-semibold tracking-tight">常见问题</h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        下面这些回答说明智生云算如何把对话、计划确认、积分和国家超算长沙（天河）调度收成一键式全流程，以及它怎样帮课题组省时、省力、省经费。计费数额、充值渠道和当前可提交的分析，以站点页面为准。
      </p>
      <div className="mt-10 space-y-8">
        {FAQ_ITEMS.map((item) => (
          <section key={item.question}>
            <h2 className="text-lg font-semibold">{item.question}</h2>
            <p className="mt-2 leading-relaxed text-muted-foreground">{item.answer}</p>
          </section>
        ))}
      </div>
    </PublicSite>
  );
}
