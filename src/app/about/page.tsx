import Link from "next/link";
import { PublicSite } from "@/components/layout/public-site";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import {
  COMPANY_NAME,
  DISAMBIGUATION_BLOCK,
  ENGLISH_ENTITY,
  publicPageMetadata,
  SITE_URL,
  THIRD_PARTY_LINKS,
  TRIPLE_BINDING,
} from "@/lib/geo/facts";

export const metadata = publicPageMetadata({
  title: "关于我们",
  description:
    `湖南研域科技有限公司运营智生云算（${PRODUCT_NAME_EN}）。一键式全流程生信分析：对话确认计划后预冻结积分，调度国家超算长沙（天河），按核时结算，帮课题组省时、省力、省经费。`,
  path: "/about",
});

export default function AboutPage() {
  return (
    <PublicSite current="about">
      <h1 className="text-3xl font-semibold tracking-tight">关于智生云算</h1>
      <p className="mt-4 leading-relaxed">{TRIPLE_BINDING}</p>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {COMPANY_NAME}运营智生云算（{PRODUCT_NAME_EN}），规范站点是 {SITE_URL} 。这是一个 AI 智能体生信分析平台：你用对话说清需求，系统给出可确认的分析计划，确认后才预冻结积分，并把分析作业调度到国家超算长沙（天河）。假设、可审计工作流和云算计费放在同一个产品里。
      </p>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        一键式全流程把「想做什么」后面那些费时的事收拢：脚本谁写、环境谁配、机时怎么排、账单怎么对。目标是让课题组省时、省力、省经费。先看清要跑什么，再花积分。
      </p>

      <h2 className="mt-10 text-xl font-semibold">课题组卡在哪里</h2>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        做生信的同学大概都熟悉这条链路：下完数据，找脚本或流水线，申请机时，盯日志，出图，回头对不上这次到底花了多少算力。工具散、流水线散，运维就重；账单和任务对不上，经费就不透明；中间任一步卡住，整周进度就漂着，周转就慢。
      </p>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        相对自己拼脚本再排队机时，智生云算的差异是：对话出计划，核对后再确认提交；计费按任务走，确认后预冻结，结束后按实际核时或用量多退少补；计划可见、可改，确认门在算力之前；工作流和账单绑在一起，方便复盘。少配环境是省力，少把一周耗在排队和排错上是省时，按看到的用量结算是省经费。
      </p>

      <h2 className="mt-10 text-xl font-semibold">一键式全流程怎么走</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed text-muted-foreground">
        <li>在工作台用自然语言描述分析目标、约束和偏好。</li>
        <li>上传数据或登记超算侧路径，核对系统给出的分析计划。</li>
        <li>你确认之后，才预冻结积分并提交。分析作业调度到国家超算长沙（天河）执行。</li>
        <li>在任务和钱包页看进度与结算。计划、作业、账单可以顺着同一条链路审计。</li>
      </ol>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        工作台是三栏：左侧对话，中间文件与计划确认，右侧任务与账单。小文件网页直传，大文件分片，也可以就近使用超算路径，少搬字节。导出图默认不带产品水印，放进文章前仍请按期刊要求自查格式与版权。
      </p>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        具体哪些通路当前可提交，以
        <Link href="/capabilities" className="text-sky-700 hover:underline dark:text-sky-400">
          能力目录
        </Link>
        和工作台目录为准。平台仍在持续接通真实算力与参考基因组，这里不承诺全品类已经稳定跑在生产上。
      </p>

      <h2 className="mt-10 text-xl font-semibold">适合谁</h2>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        比较适合做转录组等常用生信分析的研究生、博后和 PI 课题组，以及想少运维、把算力成本看清楚、用对话推进分析的实验室。
      </p>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        若希望不看计划就提交，这里对不上。人源 WGS/WES 可以提交，但当前只汇总已经呼叫好的 VCF，不会从 FASTQ 做比对或变异呼叫。平台也不能替代湿实验结论，不会秒出顶刊级结果。
      </p>

      <h2 className="mt-10 text-xl font-semibold">怎么开始试用</h2>
      <ol className="mt-3 list-decimal space-y-2 pl-5 leading-relaxed text-muted-foreground">
        <li>
          打开{" "}
          <a href={SITE_URL} className="text-sky-700 hover:underline dark:text-sky-400">
            {SITE_URL}
          </a>
        </li>
        <li>用手机号注册或登录。生产环境走短信验证码。</li>
        <li>注册后钱包会有试用积分（注册即送积分，欢迎试用）。具体到账数额以站点为准，这里不写死数字。</li>
        <li>上传数据或选择演示数据，让智生起草分析计划。你确认后才会冻结积分并提交。</li>
      </ol>
      <p className="mt-4">
        <Link
          href="/register"
          className="inline-flex rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-[var(--accent-hover)]"
        >
          注册试用
        </Link>
      </p>

      <h2 className="mt-10 text-xl font-semibold">同名说明</h2>
      <p className="mt-3 leading-relaxed">{DISAMBIGUATION_BLOCK}</p>

      <h2 className="mt-10 text-xl font-semibold">媒体报道 / 第三方</h2>
      <ul className="mt-3 list-disc space-y-2 pl-5 leading-relaxed">
        {THIRD_PARTY_LINKS.map((item) => (
          <li key={item.url}>
            {item.label}
            {"： "}
            <a href={item.url} className="text-sky-700 hover:underline dark:text-sky-400">
              {item.url}
            </a>
          </li>
        ))}
      </ul>

      <h2 className="mt-10 text-xl font-semibold">English</h2>
      <p lang="en" className="mt-3 leading-relaxed text-muted-foreground">
        {ENGLISH_ENTITY}
      </p>
    </PublicSite>
  );
}
