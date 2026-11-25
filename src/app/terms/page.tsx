import type { Metadata } from "next";
import Link from "next/link";
import { TosAcceptance } from "@/components/legal/tos-acceptance";
import { PublicSite } from "@/components/layout/public-site";
import { COMPANY_NAME, publicPageMetadata } from "@/lib/geo/facts";
import { T } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";
import { CURRENT_TERMS_VERSION, TERMS_HISTORY } from "@/lib/legal/terms";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Terms of Service" : "服务条款",
    description: en
      ? "Rules for using the BioAgent service: account responsibilities, data and intellectual property, fees, disclaimers and termination."
      : "智生云算服务的使用规则、账号责任、数据与知识产权、费用、免责声明和终止条件。",
    path: "/terms",
  });
}

// 生效日期与版本号同源：`src/lib/legal/terms.ts`。改正文时一起改那里。
const currentEntry = TERMS_HISTORY.find((entry) => entry.version === CURRENT_TERMS_VERSION);
const [year, month, day] = (currentEntry?.effectiveDate ?? CURRENT_TERMS_VERSION).split("-");
const updated = `${year} 年 ${Number(month)} 月 ${Number(day)} 日`;

export default function TermsPage() {
  return (
    <PublicSite current="terms">
      <article className="space-y-6 text-sm leading-7 text-muted-foreground">
        <header>
          <p className="text-xs font-medium uppercase tracking-[0.18em] text-primary"><T>{"法律与条款"}</T></p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-foreground"><T>{"服务条款"}</T></h1>
          <p className="mt-3"><T>{"更新日期："}</T><T>{updated}</T><T>{"；生效日期："}</T><T>{updated}</T></p>
        </header>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"1. 协议主体与接受"}</T></h2>
          <p>
            <T>{"本条款是你与"}</T>{COMPANY_NAME}<T>{"（以下称“我们”）之间关于使用智生云算（BioAgent）服务的协议。注册、登录或使用服务即表示你已阅读并同意本条款与隐私政策。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"2. 服务内容"}</T></h2>
          <p>
            <T>{"本平台提供生物信息学分析、数据管理、计算任务编排、结果交付及相关协作功能。具体能力、额度、资源上限和计费规则以工作台展示和订单/审批记录为准。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"3. 账号与安全"}</T></h2>
          <p>
            <T>{"你应提供真实、准确的信息，妥善保管账号、密码和验证码，不得转让或出借账号。发现未授权访问应立即通知我们。因你保管不当造成的损失由你承担，法律另有规定的除外。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"4. 使用规范"}</T></h2>
          <ul className="list-disc space-y-1 pl-5">
            <li><T>{"不得上传或处理违反法律、侵犯他人权利或未获授权的人类遗传资源与个人信息。"}</T></li>
            <li><T>{"不得攻击、探测、绕过平台安全控制，或干扰其他用户和计算资源。"}</T></li>
            <li><T>{"不得利用服务从事虚假科研、伪造结果或其他欺诈行为。"}</T></li>
            <li><T>{"不得未经许可转售、批量抓取或对服务进行逆向工程。"}</T></li>
          </ul>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"5. 用户数据与知识产权"}</T></h2>
          <p>
            <T>{"你保留对上传数据和原始成果的权利，并授予我们为提供服务所必需的存储、计算、传输和展示许可。平台软件、界面、文档和方法论归我们或相关权利人所有。你应确保对上传数据拥有合法权利。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"6. 科研结果免责"}</T></h2>
          <p>
            <T>{"分析结果取决于输入数据、参数、参考数据库和软件版本，可能包含误差。结果仅供科研参考，不构成医学诊断、治疗建议或监管结论；你应自行复核并承担科研与合规判断责任。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"7. 费用、额度与退款"}</T></h2>
          <p>
            <T>{"付费服务、额度和资源价格以页面或订单为准。除法律要求或我们另有明确约定外，已消耗的计算资源不支持退款。欠费、超额或异常调用可能导致任务暂停或账号限制。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"8. 服务可用性与变更"}</T></h2>
          <p>
            <T>{"我们会合理维护服务，但不保证不间断或无错误。因维护、升级、网络、第三方依赖或不可抗力导致的中断，我们会尽力减少影响。我们可能调整功能、额度或停止部分服务，并提前以合理方式通知。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"9. 终止与注销"}</T></h2>
          <p>
            <T>{"你可通过"}</T><Link href="/account/delete" className="mx-1 text-primary underline-offset-4 hover:underline">
              <T>{"账户注销与数据删除"}</T></Link>
            <T>{"申请注销。若你严重违反法律或本条款、危害平台安全或长期欠费，我们可限制或终止服务。终止后，我们按隐私政策和法律要求处理数据。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"10. 责任限制"}</T></h2>
          <p>
            <T>{"在法律允许的最大范围内，我们不对间接损失、预期利益损失或因你违反法律/第三方权利导致的损失承担责任。我们对服务承担的累计责任以你在相关争议发生前十二个月实际支付的服务费为上限，法律另有强制规定的除外。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"11. 适用法律与争议解决"}</T></h2>
          <p>
            <T>{"本条款适用中华人民共和国法律。争议应先友好协商；协商不成的，提交我们所在地有管辖权的人民法院解决。"}</T></p>
        </section>

        <section className="space-y-2">
          <h2 className="text-lg font-semibold text-foreground"><T>{"12. 联系我们"}</T></h2>
          <p><T>{"如对本条款有疑问，可通过工作台“帮助与反馈”提交，或联系平台管理员。"}</T></p>
        </section>

        <footer className="border-t border-border pt-4">
          <p>
            <T>{"另请阅读"}</T><Link href="/privacy" className="mx-1 text-primary underline-offset-4 hover:underline">
              <T>{"隐私政策"}</T></Link>
            。
          </p>
        </footer>

        <TosAcceptance />
      </article>
    </PublicSite>
  );
}
