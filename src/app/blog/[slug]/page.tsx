import Link from "next/link";
import { notFound } from "next/navigation";
import { BrandMark } from "@/components/brand/brand-mark";
import { BLOG_POSTS } from "@/lib/blog-posts";
import { readFile } from "fs/promises";
import { join } from "path";

export const revalidate = 3600;

function rebrand(html: string): string {
  return html
    .replace(/Biomni Lab/g, "BioAgent")
    .replace(/Biomni/g, "BioAgent")
    .replace(/Phylo’s/g, "BioAgent's")
    .replace(/Phylo/g, "BioAgent");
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

export default async function BlogPostPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const post = BLOG_POSTS.find((entry) => entry.slug === slug);
  if (!post) notFound();

  let article = "";
  try {
    const archived = await readFile(join(process.cwd(), "docs", "biomni-rebuild", "blog-archive", `${slug}.html`), "utf8");
    article = extractArticle(archived);
  } catch {
    article = "";
  }
  if (!article) {
    try {
      const response = await fetch(`https://phylo.bio/blog/${slug}`, { next: { revalidate: 3600 } });
      if (response.ok) article = extractArticle(await response.text());
    } catch {
      article = "";
    }
  }

  return (
    <div className="min-h-screen bg-[#FAF9F3] text-[#111111]">
      <header className="border-b border-black/10">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-4 px-5">
          <Link href="/" className="inline-flex items-center gap-2">
            <BrandMark size={28} />
            <span className="text-[17px] font-semibold tracking-tight">BioAgent</span>
          </Link>
          <nav className="ml-auto flex items-center gap-6 text-sm text-black/60">
            <Link href="/docs" className="hover:text-black">Docs</Link>
            <Link href="/blog" className="text-black">Blog</Link>
            <Link href="/workbench" className="rounded-md bg-[#5b661d] px-3 py-1.5 text-white hover:bg-[#4c5618]">Open BioAgent</Link>
          </nav>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 pb-24 pt-12">
        <Link href="/blog" className="text-sm italic text-black/50 hover:text-black">« back</Link>
        {article ? (
          <div
            className="mt-8 text-[17px] leading-8 text-black/75 [&_a]:underline [&_h1]:mt-10 [&_h1]:text-4xl [&_h2]:mt-10 [&_h2]:text-3xl [&_h3]:mt-8 [&_h3]:text-2xl [&_h4]:mt-8 [&_h4]:text-2xl [&_img]:my-8 [&_img]:w-full [&_img]:rounded-xl [&_li]:my-2 [&_p]:my-5 [&_ul]:list-disc [&_ul]:pl-6 [&_video]:my-8 [&_video]:w-full"
            dangerouslySetInnerHTML={{ __html: rebrand(article) }}
          />
        ) : (
          <div className="mt-10 rounded-xl border border-black/10 bg-white p-6">
            <h1 className="text-2xl font-semibold">{post.title}</h1>
            <p className="mt-3 text-sm text-black/50">本文正文暂未同步，请稍后重试。</p>
          </div>
        )}
      </main>
    </div>
  );
}
