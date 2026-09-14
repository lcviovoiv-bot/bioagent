import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "智生云算",
  description: "AI 驱动的自动化生信分析与云端算力调度",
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
