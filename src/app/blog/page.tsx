import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { BLOG_POSTS } from "@/lib/blog-posts";

export const metadata = {
  title: "Blog | BioAgent",
  description: "Read the latest news, updates, and articles from the BioAgent team.",
};

export default function BlogPage() {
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

      <main className="mx-auto max-w-6xl px-5 pb-24 pt-16">
        <p className="mb-3 text-sm text-black/50">News &amp; updates</p>
        <h1 className="text-[44px] font-semibold leading-none tracking-[-0.03em]">Blog</h1>
        <p className="mt-5 max-w-xl text-[17px] leading-7 text-black/60">
          Read the latest news, updates, and articles from the BioAgent team.
        </p>

        <div className="mt-14 grid gap-x-7 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
          {BLOG_POSTS.map((post) => (
            <Link key={post.slug} href={`/blog/${post.slug}`} className="group block">
              <div className="relative aspect-square overflow-hidden rounded-[4px] border-[1.5px] border-black bg-[#e9e5d8]">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={post.image}
                  alt={post.title}
                  className="h-full w-full object-cover transition duration-500 group-hover:scale-[1.02]"
                />
              </div>
              <div className="pt-5">
                <h2 className="text-[19px] font-medium leading-snug group-hover:underline">{post.title}</h2>
                <div className="mt-3 flex gap-3 text-sm text-black/45">
                  <span>{post.date}</span>
                  <span>{post.readTime}</span>
                </div>
              </div>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
