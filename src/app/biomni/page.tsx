import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";

const FAQ = [
  ["What is BioAgent?", "BioAgent is a collaborative agentic AI platform and the first Integrated Biology Environment (IBE). It gives scientists one workspace to search literature, design experiments, analyze biological data, interpret results, and plan next steps."],
  ["Who is BioAgent for?", "BioAgent is designed for bench scientists, computational biologists, bioinformaticians, translational researchers, and life sciences R&D teams."],
  ["Is BioAgent related to open-source research-agent projects?", "No. BioAgent is a managed, cloud-based product for individual researchers and life sciences teams, operated by the BioAgent team. Independent open-source research-agent projects publish their own community code for scientists and developers to self-host and customize; BioAgent is not one of them."],
  ["How does BioAgent support reliable and reproducible research?", "BioAgent provides citations and links to original sources when referencing scientific literature. It also preserves the tools, code, methodology, and execution details used in an analysis."],
  ["How does BioAgent support enterprise R&D teams?", "BioAgent for Enterprise provides dedicated infrastructure, custom agents, advanced security features, and priority support for larger life sciences organizations."],
  ["How does BioAgent apply AI for science and biology?", "BioAgent enables scientists to collaborate with AI agents across biomedical research—from investigating scientific questions and designing experiments to executing analyses and interpreting results."],
  ["How can BioAgent support AI in drug discovery?", "BioAgent supports AI in drug discovery across early discovery, target validation, lead research, preclinical analysis, and clinical evidence generation."],
  ["How does BioAgent support AI in genomics?", "BioAgent brings AI into genomics workflows such as human genetics research, variant annotation, causal gene prioritization, RNA-seq analysis, single-cell analysis, and spatial transcriptomics."],
  ["Can BioAgent help with bioinformatics and multi-omics analysis?", "Yes. BioAgent provides AI for bioinformatics workflows spanning genomics, transcriptomics, proteomics, single-cell data, spatial biology, and other biomedical data modalities."],
  ["Where can I learn more about BioAgent or start using it?", "You can start using BioAgent, explore real-world use cases, read the latest BioAgent news and research, or visit the BioAgent documentation. Organizations interested in a managed deployment can explore BioAgent for Enterprise."],
  ["Where can I learn more about BioAgent or start using it?", "Start using BioAgent, explore real-world use cases, read the latest news and research, or visit the BioAgent documentation."],
];

export default function BiomniPage() {
  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#0F1115]">
      <header className="border-b border-black/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center px-5">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size={28} />
            <span className="text-[17px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <nav className="ml-auto flex items-center gap-6 text-sm text-black/60">
            <Link href="/docs" className="hover:text-black">Docs</Link>
            <Link href="/blog" className="hover:text-black">Blog</Link>
            <Link href="/login" className="rounded-md bg-[#4176E6] px-3 py-1.5 text-white hover:bg-[#2F4C8F]">Sign in</Link>
          </nav>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl gap-14 px-5 py-20 lg:grid-cols-[1.1fr_0.9fr] lg:py-28">
          <div>
            <p className="mb-5 text-sm uppercase tracking-[0.16em] text-black/45">BioAgent Lab</p>
            <h1 className="max-w-xl text-[58px] font-medium leading-[0.98] tracking-[-0.04em]">The New Way Biologists Work</h1>
            <p className="mt-8 max-w-lg text-[19px] leading-8 text-black/60">BioAgent is a collaborative AI agent designed for biologists to make more discoveries, faster.</p>
            <div className="mt-10 flex flex-wrap gap-3">
              <Link href="/login" className="rounded-md bg-[#4176E6] px-5 py-3 text-sm font-medium text-white hover:bg-[#2F4C8F]">Start for free</Link>
              <Link href="/docs" className="rounded-md border border-black/15 px-5 py-3 text-sm font-medium hover:border-black/30">Read the docs</Link>
            </div>
          </div>

          <div className="rounded-2xl border border-black/10 bg-white p-7 shadow-sm">
            <h2 className="text-xl font-semibold">Sign in to BioAgent</h2>
            <p className="mt-2 text-sm text-black/50">Sign in or create an account with Google or email.</p>
            <Link href="/login" className="mt-6 flex h-11 items-center justify-center rounded-md bg-[#4176E6] text-sm font-medium text-white hover:bg-[#2F4C8F]">Continue to BioAgent →</Link>
            <p className="mt-4 text-center text-xs leading-5 text-black/40">By continuing, you agree to the Terms of Service and Privacy Policy.</p>
          </div>
        </section>

        <section className="border-t border-black/10 bg-[#F9FAFB]">
          <div className="mx-auto max-w-3xl px-5 py-20">
            <h2 className="text-[34px] font-medium tracking-[-0.03em]">FAQ</h2>
            <p className="mt-3 text-black/50">Learn about BioAgent, its capabilities, and the research behind it.</p>
            <div className="mt-10 divide-y divide-black/10 border-y border-black/10">
              {FAQ.map(([question, answer]) => (
                <details key={question} className="group py-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-6 text-lg font-medium">
                    {question}
                    <span className="text-2xl font-light text-black/40 group-open:hidden">+</span>
                    <span className="hidden text-2xl font-light text-black/40 group-open:inline">−</span>
                  </summary>
                  <p className="mt-4 pr-10 text-[15px] leading-7 text-black/60">{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
