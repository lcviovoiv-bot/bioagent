import Link from "next/link";

const LINKS = [
  { href: "/ops", label: "总览" },
  { href: "/ops/customers", label: "客户管理" },
] as const;

export function OpsNav({ active }: { active: "overview" | "customers" }) {
  return (
    <nav className="mt-3 flex flex-wrap gap-3 text-sm">
      {LINKS.map((link) => {
        const isActive =
          (active === "overview" && link.href === "/ops") ||
          (active === "customers" && link.href.startsWith("/ops/customers"));
        return (
          <Link
            key={link.href}
            href={link.href}
            className={
              isActive
                ? "font-medium text-sky-700 underline underline-offset-4 dark:text-sky-400"
                : "text-muted-foreground hover:text-foreground"
            }
          >
            {link.label}
          </Link>
        );
      })}
    </nav>
  );
}
