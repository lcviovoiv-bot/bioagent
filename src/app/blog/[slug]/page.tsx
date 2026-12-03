import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandMark } from "@/components/brand/brand-mark";
import { SUPPORT_MAILTO } from "@/lib/brand";
import { BLOG_POSTS, blogDate, blogReadTime, blogSummary, blogTitle, findBlogPost } from "@/lib/blog-posts";
import { readLocale } from "@/lib/i18n/server";
import { readFile } from "fs/promises";
import { join } from "path";

const CONTENT_ROOT = join(process.cwd(), "docs", "biomni-rebuild");

/**
 * Bilingual blog detail. Locale comes from the settings cookie. Post metadata
 * (title/summary/date/read time) has a real Chinese translation. The BODY is
 * served in Chinese only when a real translation file exists at
 * docs/biomni-rebuild/blog-translations/zh/<slug>.html; otherwise the English
 * original is shown WITH an explicit notice — never a fake translation.
 */
const COPY = {
  zh: {
    docs: "文档",
    blog: "博客",
    open: "打开 BioAgent",
    back: "« 返回博客",
    noticeLabel: "译文说明",
    notice: "本文暂无中文译文，以下为英文原文；未做机器翻译或伪翻译。",
    unavailable: "本文正文暂未同步，请稍后重试。",
  },
  en: {
    docs: "Docs",
    blog: "Blog",
    open: "Open BioAgent",
    back: "« back",
    noticeLabel: "Translation notice",
    notice: "",
    unavailable: "This article body is not available yet. Please try again later.",
  },
} as const;

const SUPPORT_EMAIL = SUPPORT_MAILTO.replace(/^mailto:/i, "");

function rebrand(html: string): string {
  return html
    .replace(/[a-z0-9._%+-]+@phylo\.bio/gi, SUPPORT_EMAIL)
    .replace(/https?:\/\/(?:biomni\.|app\.)?phylo\.bio/gi, "https://bioagent.cloud")
    .replace(/(?:biomni\.|app\.)?phylo\.bio/gi, "bioagent.cloud")
    .replace(/Biomni\s+Lab/gi, "BioAgent")
    .replace(/Biomni/gi, "BioAgent")
    .replace(/Phylo[’']s/gi, "BioAgent's")
    .replace(/Phylo/gi, "BioAgent");
}

function extractArticle(html: string): string {
  const match = html.match(/<article[\s\S]*?<\/article>/i);
  if (!match) return "";
  return match[0]
    .replace(/<button[\s\S]*?<\/button>/i, "")
    .replace(/<script[\s\S]*?<\/script>/gi, "")
    .replace(/<style[\s\S]*?<\/style>/gi, "")
    .replace(/\sclass="[^"]*"/g, "")
    .replace(/\sstyle="[^"]*"/g, "")
    .replace(/<h1[\s\S]*?<\/h1>/i, "");
}

async function readArticleFile(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

type LoadedArticle = { html: string; translated: boolean };

async function loadArticle(slug: string, lang: "zh" | "en"): Promise<LoadedArticle> {
  if (lang === "zh") {
    const translated = await readArticleFile(join(CONTENT_ROOT, "blog-translations", "zh", slug + ".html"));
    if (translated.trim()) {
      const article = extractArticle(translated) || translated;
      if (article.trim()) return { html: article, translated: true };
    }
  }

  const archived = await readArticleFile(join(CONTENT_ROOT, "blog-archive", slug + ".html"));
  if (archived) {
    const article = extractArticle(archived);
    if (article.trim()) return { html: article, translated: lang === "en" };
  }

  try {
    const response = await fetch("https://phylo.bio/blog/" + slug, { next: { revalidate: 3600 } });
    if (response.ok) {
      const article = extractArticle(await response.text());
      if (article.trim()) return { html: article, translated: lang === "en" };
    }
  } catch {
    /* offline: the archive copy is authoritative */
  }

  return { html: "", translated: false };
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lang = await readLocale();
  const post = findBlogPost(slug);
  if (!post) return { title: "Blog | BioAgent" };
  return {
    title: blogTitle(post, lang) + " | BioAgent",
    description: blogSummary(post, lang),
  };
}

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lang = await readLocale();
  const copy = COPY[lang];
  const post = BLOG_POSTS.find((entry) => entry.slug === slug);
  if (!post) notFound();

  const article = await loadArticle(slug, lang);
  const showTranslationNotice = lang === "zh" && Boolean(article.html) && !article.translated;

  return (
    <div className="min-h-screen bg-[#FFFFFF] text-[#0F1115]" data-ui-lang={lang}>
      <header className="border-b border-black/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size={28} />
            <span className="text-[17px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <nav className="ml-auto flex items-center gap-6 text-sm text-black/60">
            <Link href="/docs" className="hover:text-black">{copy.docs}</Link>
            <Link href="/blog" className="text-black">{copy.blog}</Link>
            <Link href="/new" className="rounded-md bg-[#4176E6] px-3 py-1.5 text-white hover:bg-[#2F4C8F]">{copy.open}</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-24 pt-12">
        <Link href="/blog" className="text-sm italic text-black/50 hover:text-black" data-testid="blog-back">{copy.back}</Link>

        <div className="mt-8">
          <h1 className="text-[40px] font-semibold leading-tight tracking-[-0.02em]" data-testid="blog-detail-title">
            {blogTitle(post, lang)}
          </h1>
          <p className="mt-4 text-[17px] leading-7 text-black/60">{blogSummary(post, lang)}</p>
          <div className="mt-4 flex gap-4 text-sm text-black/45">
            <span>{blogDate(post, lang)}</span>
            <span>{blogReadTime(post, lang)}</span>
          </div>
        </div>

        {showTranslationNotice ? (
          <div
            data-testid="blog-translation-notice"
            className="mt-8 rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900"
          >
            <p className="font-medium">{copy.noticeLabel}</p>
            <p className="mt-1">{copy.notice}</p>
          </div>
        ) : null}

        {article.html ? (
          <div
            className="mt-8 text-[17px] leading-8 text-black/75 [&_a]:underline [&_h1]:mt-10 [&_h1]:text-4xl [&_h2]:mt-10 [&_h2]:text-3xl [&_h3]:mt-8 [&_h3]:text-2xl [&_h4]:mt-8 [&_h4]:text-2xl [&_img]:my-8 [&_img]:w-full [&_img]:rounded-xl [&_li]:my-2 [&_p]:my-5 [&_ul]:list-disc [&_ul]:pl-6 [&_video]:my-8 [&_video]:w-full"
            dangerouslySetInnerHTML={{ __html: rebrand(article.html) }}
          />
        ) : (
          <div className="mt-10 rounded-xl border border-black/10 bg-white p-6" data-testid="blog-body-unavailable">
            <p className="mt-3 text-sm text-black/50">{copy.unavailable}</p>
          </div>
        )}
      </main>
    </div>
  );
}
