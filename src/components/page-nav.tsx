import Link from "next/link";
import { BrandMark } from "@/components/brand/brand-mark";
import { SettingsButton } from "@/components/settings/settings-sheet";
import { PRODUCT_NAME_EN, PRODUCT_NAME_ZH } from "@/lib/brand";

export function PageNav() {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <Link href="/" aria-label={`${PRODUCT_NAME_ZH} ${PRODUCT_NAME_EN}`} className="inline-flex shrink-0">
          <BrandMark size={28} />
        </Link>
        <Link href="/workbench" className="text-sm text-sky-700 hover:underline dark:text-sky-400">
          ← 工作台
        </Link>
      </div>
      <SettingsButton />
    </div>
  );
}
