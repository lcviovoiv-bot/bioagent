import { redirect } from "next/navigation";

/** Preserve the original entry while the full console lives under /admin. */
export default function PlatformAdminEntry() { redirect("/admin/dashboard"); }
