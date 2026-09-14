import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "BioMaster · 智生云算",
  description: "BioMaster 智生云算：与智生对话、确认分析计划后调度算力。首期 Plot Agent 与 Bulk RNA-Seq。",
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
