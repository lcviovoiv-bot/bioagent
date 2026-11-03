import type { Metadata } from "next";
import { BioAgentOpsShell } from "@/components/ops/biomni-ops-shell";

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export const metadata: Metadata = {
  robots: { index: false, follow: false },
};

export default function OpsLayout({ children }: { children: React.ReactNode }) {
  return <BioAgentOpsShell>{children}</BioAgentOpsShell>;
}
