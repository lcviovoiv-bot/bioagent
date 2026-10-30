import type { Metadata } from "next";
import Link from "next/link";
import { PublicSite } from "@/components/layout/public-site";
import { publicPageMetadata } from "@/lib/geo/facts";

export const metadata: Metadata = publicPageMetadata({
  title: "隐私政策",
  description: "智生云算如何收集、使用、存储和保护个人信息，以及用户的权利与账户注销方式。",
  path: "/privacy",
});

const updated = "2026 年 10 月 30 日";

export default function PrivacyPage() {
  return (
    <PublicSite current="privacy">
      <article className="space-y-6 text-sm leading-7 text-muted-foreground">
        <header>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary">法律与隐私</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground">隐私政策</h1>
          <p className="mt-3">更新日期：{updated}；生效日期：{updated}</p>
        </header>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">1. 适用范围</h2>
          <p>
            本政策适用于智生云算（BioAgent，以下称“本平台”）网站、工作台及相关 API。我们按照《中华人民共和国个人信息保护法》等适用法律处理个人信息。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">2. 我们收集的信息</h2>
          <ul className="list-disc space-y-1 pl-5">
            <li>账号信息：手机号、昵称、单位、部门、联系人及登录凭据。</li>
            <li>业务数据：你主动上传的数据文件、分析参数、任务记录、运行日志和结果产物。</li>
            <li>交易与发票：充值、计费、订单、发票抬头及必要的对账记录。</li>
            <li>安全与运维：登录时间、IP、设备/浏览器信息、操作审计和异常日志。</li>
            <li>沟通记录：你通过工单、反馈或邮件提交的内容。</li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">3. 使用目的</h2>
          <p>
            我们仅为提供身份验证、分析计算、结果交付、计费与发票、客户支持、安全审计、故障排查和服务改进而使用上述信息；不会将你的业务数据用于与提供服务无关的广告画像。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">4. 存储与保留</h2>
          <p>
            个人信息和业务数据存储于中华人民共和国境内的服务设施。我们按实现处理目的所需的最短期限保留；法律法规、审计或争议处理另有要求的除外。账户注销后，我们将删除或匿名化个人信息，但依法必须保留的交易、发票和审计记录会按法定期限保存。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">5. 共享与委托处理</h2>
          <p>
            我们不会出售个人信息。为提供短信、支付、云计算、备份等必要服务，可能委托合格服务商处理，并通过合同和权限控制限定其用途。除法律法规、司法机关或监管机关依法要求外，不会向第三方披露你的业务数据。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">6. 安全措施</h2>
          <p>
            我们采用访问控制、传输加密、密钥/凭据隔离、审计日志、最小权限和备份等措施保护信息。互联网环境不存在绝对安全；如发生个人信息安全事件，我们将按法律要求处置并通知受影响用户。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">7. 你的权利</h2>
          <p>
            你可以访问、更正个人资料，撤回非必要授权，或申请注销账户与删除数据。账户注销入口位于
            <Link href="/account/delete" className="mx-1 text-primary underline-offset-4 hover:underline">
              账户注销与数据删除
            </Link>
            页面；我们会在核验身份后处理。法律要求保留的记录除外。
          </p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">8. 未成年人</h2>
          <p>本平台面向具备完全民事行为能力的科研与专业人员，不面向未满十八周岁的未成年人。</p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground">9. 政策更新与联系</h2>
          <p>
            我们可能因服务或法律变化更新本政策，并在本页标注日期。对隐私政策有疑问，可通过工作台“帮助与反馈”提交，或联系平台管理员。
          </p>
        </section>

        <footer className="border-t border-border pt-4">
          <p>
            另请阅读
            <Link href="/terms" className="mx-1 text-primary underline-offset-4 hover:underline">
              服务条款
            </Link>
            。
          </p>
        </footer>
      </article>
    </PublicSite>
  );
}
