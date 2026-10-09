import type { Metadata } from "next";

export const metadata: Metadata = {
  title: { absolute: "开票 · 智生云算" },
  robots: { index: false, follow: false },
};

export default function InvoicesLayout({ children }: { children: React.ReactNode }) {
  return children;
}
