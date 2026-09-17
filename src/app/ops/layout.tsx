import { OpsShell } from "@/components/ops/ops-shell";

export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return <OpsShell>{children}</OpsShell>;
}
