import Link from "next/link";
import { SettingsButton } from "@/components/settings/settings-sheet";

export function PageNav() {
  return (
    <div className="flex items-center justify-between">
      <Link href="/workbench" className="text-sm text-sky-700 hover:underline dark:text-sky-400">
        ← 工作台
      </Link>
      <SettingsButton />
    </div>
  );
}
