import type { Metadata } from "next";
import { JsonLd } from "@/components/geo/json-ld";
import { PublicSite } from "@/components/layout/public-site";
import { FAQ_ITEMS } from "@/lib/geo/faq";
import { PRODUCT_NAME_EN } from "@/lib/brand";
import { publicPageMetadata } from "@/lib/geo/facts";
import { faqJsonLd } from "@/lib/geo/jsonld";
import { T } from "@/lib/i18n";
import { readLocale } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const en = (await readLocale()) === "en";
  return publicPageMetadata({
    title: en ? "FAQ" : "常见问题",
    description: en
      ? `BioAgent (${PRODUCT_NAME_EN}) FAQ: how the one-click end-to-end flow works, how it saves time, effort and money, how credits are pre-frozen after confirmation, Tianhe core-hour settlement, trials and restrictions on human genome data.`
      : `智生云算（${PRODUCT_NAME_EN}）常见问题：一键式全流程怎么走，如何省时、省力、省经费，确认后如何预冻结积分，天河与核时结算，试用以及人源基因组限制。`,
    path: "/faq",
  });
}

const FAQ_ITEMS_EN: { question: string; answer: string }[] = [
  {
    question: "What is BioAgent?",
    answer:
      "BioAgent is the AI-agent bioinformatics platform operated by Hunan Yanyu Technology, with its canonical site at https://bioagent.cloud/ . You describe the need in conversation, the system produces a confirmable analysis plan, credits are pre-frozen only after you confirm, and jobs are dispatched to the National Supercomputing Center in Changsha (Tianhe). Scripts, environments, compute hours and billing are folded into one end-to-end flow that saves labs time, effort and money.",
  },
  {
    question: "How does it save a lab time, effort and money?",
    answer:
      "The biggest time sink in a lab is often not deciding what analysis to run, but who writes the scripts, who configures the environment, how compute hours are scheduled and how bills are reconciled. Tools and pipelines are scattered, the compute actually spent is hard to match, and one blocked step can stall a week. BioAgent folds these into one chain: the conversation produces a plan, you confirm before it runs — less environment operations saves effort; fewer weeks lost to queues and debugging saves time; credits are pre-frozen after confirmation and settled by actual core-hours or usage with any difference refunded or charged, instead of buying a fixed package and guessing — that saves money.",
  },
  {
    question: "What does one-click end-to-end mean?",
    answer:
      "It means conversation, planning, confirmation, compute and billing happen inside one product. After you review and confirm the plan, the system pre-freezes credits and submits the job to the National Supercomputing Center in Changsha (Tianhe). The plan is visible and editable before compute. See what will run before spending credits.",
  },
  {
    question: "How is billing calculated?",
    answer:
      "Billing is per task. Credits are pre-frozen after plan confirmation and settled by actual core-hours or usage with any difference refunded or charged. Top-ups and invoices follow the site checkout and invoicing pages. After signing up the wallet includes trial credits (sign-up credits, welcome to try); the exact amount is governed by the site and is not hard-coded here.",
  },
  {
    question: "Does compute run on Tianhe?",
    answer:
      "Confirmed analysis jobs are dispatched to the National Supercomputing Center in Changsha (Tianhe). Data can be uploaded on the web (direct for small files, multipart for large files), or you can register an HPC-side path for local reads. Whether a specific capability is wired up is governed by the capability catalog.",
  },
  {
    question: "How do I start a trial?",
    answer:
      "Open https://bioagent.cloud/ , sign up or sign in with a phone number — production uses SMS verification codes. After signing up the wallet includes trial credits; the exact amount is governed by the site. Then upload data or choose demo data in the workbench and let BioAgent draft an analysis plan; credits are frozen and the job submitted only after you confirm.",
  },
  {
    question: "Can I run human whole-genome or exome data?",
    answer:
      "Human WGS/WES can be submitted. Currently it only summarizes already-called VCFs and reports SNV, indel and Ti/Tv statistics. Alignment and variant calling from FASTQ are not wired up yet — those jobs fail instead of returning placeholder variants. The public capability catalog only lists analyses that are wired up and produce real results.",
  },
  {
    question: "Can it replace wet-lab experiments?",
    answer:
      "The platform streamlines analysis workflows and compute; it cannot replace wet-lab conclusions and will not produce top-journal results instantly. Exported figures carry no product watermark by default, but please check formatting and copyright against journal requirements before submission.",
  },
  {
    question: "Where are analysis availability, top-ups and invoices governed?",
    answer:
      "Whether an analysis pathway is currently submittable is governed by the site's capability catalog and the workbench catalog; the platform keeps wiring up real compute and reference genomes. Top-up channels follow the site checkout, and invoices follow the site invoicing page.",
  },
  {
    question: "Which analyses can run right now?",
    answer:
      "The public page lists only capabilities that are wired up and produce real results, at https://bioagent.cloud/capabilities . Every entry is marked live. Types not listed are not wired up yet; we do not describe the catalog as fully stable across every category.",
  },
  {
    question: "What can I do in the workbench?",
    answer:
      "The workbench has three columns. The left column describes analysis goals, constraints and preferences in natural language; the middle column uploads or registers data and reviews the analysis plan before submission; the right column shows job progress plus credit freeze and settlement. Plans, jobs and bills can be reviewed along the same chain.",
  },
];

export default async function FaqPage() {
  const en = (await readLocale()) === "en";
  return (
    <PublicSite current="faq">
      <JsonLd data={faqJsonLd()} />
      <h1 className="text-3xl font-semibold tracking-tight"><T>{"常见问题"}</T></h1>
      <p className="mt-4 leading-relaxed text-muted-foreground">
        <T>{"下面这些回答说明智生云算如何把对话、计划确认、积分和国家超算长沙（天河）调度收成一键式全流程，以及它怎样帮课题组省时、省力、省经费。计费数额、充值渠道和当前可提交的分析，以站点页面为准。"}</T></p>
      <div className="mt-10 space-y-8">
        {(en ? FAQ_ITEMS_EN : FAQ_ITEMS).map((item) => (
          <section key={item.question}>
            <h2 className="text-lg font-semibold">{item.question}</h2>
            <p className="mt-2 leading-relaxed text-muted-foreground">{item.answer}</p>
          </section>
        ))}
      </div>
    </PublicSite>
  );
}
