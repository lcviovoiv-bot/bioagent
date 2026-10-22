import { notFound, redirect } from "next/navigation";
import { findAdminSection } from "@/lib/ops/biomni/admin-navigation";
import { AdminConsole } from "@/components/admin/admin-console";

export default async function AdminPage({ params }: { params: Promise<{ section?: string[] }> }) {
  const { section } = await params;
  if (!section?.length) redirect("/admin/dashboard");
  const id = section.join("/");
  if (!findAdminSection(id)) notFound();
  return <AdminConsole key={id} section={id} />;
}
