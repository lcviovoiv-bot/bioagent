import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "BioGenius · 智生云算",
  description:
    "BioGenius: AI-Driven Bioinformatics Agent Platform（智生：AI 智能体驱动的生信分析平台）",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full">
      <body className="min-h-full bg-slate-950 text-slate-100 antialiased">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
