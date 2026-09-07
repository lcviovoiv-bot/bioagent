import type { Metadata } from "next";
import { Toaster } from "@/components/ui/sonner";
import "./globals.css";

export const metadata: Metadata = {
  title: "科析智能客服",
  description: "试剂耗材与分析测试服务智能客服",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className="h-full antialiased">
      <body className="min-h-full bg-black text-[#1c1c1e]">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
