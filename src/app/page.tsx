import { Suspense } from "react";
import { Workbench } from "@/components/workbench/Workbench";
import { PRODUCT_NAME_ZH } from "@/lib/brand";

export default function HomePage() {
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
