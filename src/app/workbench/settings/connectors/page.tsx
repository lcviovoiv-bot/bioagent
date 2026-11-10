import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import { ConnectorsPanel } from "@/components/workbench/biomni/settings-panels";
import { readCapabilities } from "@/lib/runtime/capabilities";

export const metadata: Metadata = {
  title: { absolute: "设置 · 连接器" },
  robots: { index: false, follow: false },
};

export default function SettingsConnectorsPage() {
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>
        <ConnectorsPanel enterpriseExternalIntegrations={readCapabilities().enterpriseExternalIntegrations} />
      </SettingsLayout>
    </BioAgentShell>
  );
}
