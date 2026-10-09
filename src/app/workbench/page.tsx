import type { Metadata } from "next";
import { Suspense } from "react";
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
        <div className="flex h-screen items-center justify-center text-muted-foreground">
          加载{PRODUCT_NAME_ZH}…
        </div>
      }
    >
      <Workbench />
    </Suspense>
  );
}
