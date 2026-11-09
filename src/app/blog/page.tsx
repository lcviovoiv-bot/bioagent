import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { BLOG_POSTS, blogDate, blogReadTime, blogSummary, blogTitle } from "@/lib/blog-posts";
import { readLocale } from "@/lib/i18n/server";

/**
 * Bilingual blog index. The locale comes from the same settings cookie the
 * workbench uses (bioagent.locale); English is the canonical source and every
 * post carries a reviewed Chinese title + summary (see src/lib/blog-posts.ts).
 */
const COPY = {
  zh: {
    docs: "文档",
    blog: "博客",
    open: "打开 BioAgent",
    news: "新闻与动态",
    title: "博客",
    lead: "阅读 BioAgent 团队的最新动态、更新与文章。",
  },
  en: {
    docs: "Docs",
    blog: "Blog",
    open: "Open BioAgent",
    news: "News & updates",
    title: "Blog",
    lead: "Read the latest news, updates, and articles from the BioAgent team.",
  },
} as const;

export async function generateMetadata() {
  const lang = await readLocale();
  const copy = COPY[lang];
  return {
    title: `${copy.title} | BioAgent`,
    description: copy.lead,
  };
}

export default async function BlogPage() {
  const lang = await readLocale();
  const copy = COPY[lang];

  return (
    <div className="min-h-screen bg-[#FAF9F3] text-[#111111]" data-ui-lang={lang}>
      <header className="border-b border-black/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size={28} />
            <span className="text-[17px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <nav className="ml-auto flex items-center gap-6 text-sm text-black/60">
            <Link href="/docs" className="hover:text-black">{copy.docs}</Link>
            <Link href="/blog" className="text-black">{copy.blog}</Link>
            <Link href="/workbench" className="rounded-md bg-[#5b661d] px-3 py-1.5 text-white hover:bg-[#4c5618]">{copy.open}</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-24 pt-16">
        <p className="mb-3 text-sm text-black/50" data-testid="blog-eyebrow">{copy.news}</p>
        <h1 className="text-[44px] font-semibold leading-none tracking-[-0.03em]" data-testid="blog-list-title">{copy.title}</h1>
        <p className="mt-5 max-w-xl text-[17px] leading-7 text-black/60">{copy.lead}</p>

        <div className="mt-14 grid gap-x-7 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
          {BLOG_POSTS.map((post) => (
            <Link key={post.slug} href={`/blog/${post.slug}`} className="group block" data-testid="blog-post-card">
              <div className="relative aspect-square overflow-hidden rounded-[4px] border-[1.5px] border-black bg-[#e9e5d8]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={post.image}
                  alt={blogTitle(post, lang)}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
                />
              </div>
              <div className="pt-5">
                <h2 className="text-[19px] font-medium leading-snug group-hover:underline">{blogTitle(post, lang)}</h2>
                <p className="mt-2 line-clamp-3 text-[14px] leading-6 text-black/55">{blogSummary(post, lang)}</p>
                <div className="mt-3 flex gap-3 text-sm text-black/45">
                  <span>{blogDate(post, lang)}</span>
                  <span>{blogReadTime(post, lang)}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
