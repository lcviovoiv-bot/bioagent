import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "开票 · 智生云算",
};

export default function InvoicesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
