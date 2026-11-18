import type { Metadata } from "next";
import { PublicSite } from "@/components/layout/public-site";
import { SUPPORT_MAILTO } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "Careers" : "招聘",
    description: en
      ? "Join the team building BioAgent. We are a small team working on a concrete problem: turning bioinformatics analysis into one verifiable conversation. No roles are open right now; send a resume and a note on what you want to work on."
      : "加入建设 BioAgent 的团队。我们规模不大，只做一件具体的事：把生信分析变成一次可核查的对话。当前暂无开放职位，欢迎投递简历并说明你想做什么。",
    path: "/careers",
  });
}

type Value = { title: string; body: string };

const VALUES: Value[] = [
  {
    title: "把问题讲清楚",
    body: "我们会先确认要回答的生物学问题、数据边界和验收标准，再讨论用什么工具。含糊的目标会让后面每一步都变贵。",
  },
  {
    title: "让结果可复现",
    body: "一次分析能重跑、能解释，才算完成。文档、参数与失败原因都和结果一样重要。",
  },
  {
    title: "对边界诚实",
    body: "能做什么、不能做什么，都直接写出来。我们宁可让作业明确失败，也不返回看着合理的占位结果。",
  },
];

const VALUES_EN: Value[] = [
  {
    title: "State the question clearly",
    body: "We confirm the biological question, the data boundary and the acceptance criteria before discussing tools. A vague goal makes every later step more expensive.",
  },
  {
    title: "Make results reproducible",
    body: "An analysis is done when it can be rerun and explained. Documentation, parameters and failure reasons matter as much as the output.",
  },
  {
    title: "Be honest about limits",
    body: "What works and what does not is written down. We would rather fail a job explicitly than return a plausible-looking placeholder.",
  },
];

export default async function CareersPage() {
  const en = (await readLocale()) === "en";
  const values = en ? VALUES_EN : VALUES;

  return (
    <PublicSite current="careers">
      <p className="text-xs font-medium uppercase tracking-wider text-primary">
        {en ? "Careers" : "招聘"}
      </p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight">{en ? "Join our team" : "加入我们"}</h1>
      <p className="mt-4 text-lg leading-relaxed">
        {en
          ? "We are building the platform that turns bioinformatics analysis from scripts, environments, queues and bills into one verifiable conversation."
          : "我们在做的平台，把生信分析从脚本、环境、排队和账单，变成一次可核查的对话。"}
      </p>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        {en
          ? "The team is small and the problems are concrete. You will work against real analysis tasks from real users and real failures on real compute, not only against a flowchart. We care more about stating a problem clearly and making a result reproducible than about making the wording sound impressive."
          : "团队不大，问题很具体。你会直接面对真实用户的分析任务和真实算力上的失败，而不只是对着流程图工作。比起把话说得漂亮，我们更在意把问题讲清楚、把结果做可复现。"}
      </p>

      <section className="mt-12">
        <h2 className="text-xl font-semibold">{en ? "How we work" : "我们如何协作"}</h2>
        <div className="mt-5 space-y-4">
          {values.map((item) => (
            <div key={item.title} className="rounded-xl border border-border bg-card p-6">
              <h3 className="text-base font-semibold">{item.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mt-12">
        <h2 className="text-xl font-semibold">{en ? "Job openings" : "开放职位"}</h2>
        <div className="mt-4 rounded-xl border border-border bg-card p-6">
          <p className="text-base font-medium">
            {en ? "No roles are open at the moment." : "暂无开放职位。"}
          </p>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {en
              ? "We still read every note that reaches us. Send a resume and a short description of the problem you want to work on; we will get in touch when a matching role opens."
              : "我们仍会读每一封来信。欢迎把简历，以及你想解决的问题的一段简短说明发给我们；出现匹配的岗位时，我们会主动联系。"}
          </p>
          <a
            href={SUPPORT_MAILTO}
            className="mt-5 inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-primary-foreground transition-colors hover:bg-[var(--accent-hover)]"
          >
            {en ? "Send your resume" : "投递简历"}
          </a>
          <p className="mt-3 text-sm text-muted-foreground">
            {en ? "Email: " : "邮箱："}
            <a href={SUPPORT_MAILTO} className="underline underline-offset-4 hover:text-foreground">
              bioagent@mail.grokbot.com
            </a>
          </p>
        </div>
      </section>
    </PublicSite>
  );
}
