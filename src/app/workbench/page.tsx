import type { Metadata } from "next";
import { Suspense } from "react";
import { BrandMark } from "@/components/brand/brand-mark";
import { Workbench } from "@/components/workbench/Workbench";
import { PRODUCT_NAME_ZH } from "@/lib/brand";

export const metadata: Metadata = {
  title: { absolute: `工作台 · ${PRODUCT_NAME_ZH}` },
  robots: { index: false, follow: false },
};

export default function WorkbenchPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-screen flex-col items-center justify-center gap-3 text-muted-foreground">
          <BrandMark size={40} />
          加载{PRODUCT_NAME_ZH}…
        </div>
      }
    >
      <Workbench />
    </Suspense>
  );
}
