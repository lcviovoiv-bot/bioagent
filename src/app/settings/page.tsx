import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { SettingsLayout } from "@/components/workbench/biomni/SettingsLayout";
import {
  BillingPanel,
  ConnectorsPanel,
  IntegrationsPanel,
  PersonalizationPanel,
  PrivacyPanel,
  ProfilePanel,
} from "@/components/workbench/biomni/settings-panels";
import { OrganizationTeamPanel } from "@/components/workbench/biomni/OrganizationTeamPanel";
import { ProjectsSettingsPanel } from "@/components/workbench/biomni/ProjectsSettingsPanel";
import { ScheduledTasksPanel } from "@/components/settings/scheduled-tasks-panel";
import { readCapabilities } from "@/lib/runtime/capabilities";

export const metadata: Metadata = {
  title: { absolute: "设置 · BioAgent" },
  robots: { index: false, follow: false },
};

/** Captured upstream uses /settings?section=profile; keep that exact URL. */
export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ section?: string; project?: string }>;
}) {
  const { section = "billing", project } = await searchParams;
  const capabilities = readCapabilities();
  const panel =
    section === "scheduled" ? <ScheduledTasksPanel enabled={capabilities.cronJobs} /> :
    section === "personalization" || section === "preferences" ? <PersonalizationPanel /> :
    section === "projects" ? <ProjectsSettingsPanel projectId={project} /> :
    section === "team" || section === "organization" ? <OrganizationTeamPanel /> :
    section === "connectors" ? (
      <ConnectorsPanel enterpriseExternalIntegrations={capabilities.enterpriseExternalIntegrations} />
    ) :
    section === "integrations" ? <IntegrationsPanel /> :
    section === "privacy" ? <PrivacyPanel /> :
    section === "billing" ? <BillingPanel /> :
    <ProfilePanel />;
  return (
    <BioAgentShell activeRail="projects">
      <SettingsLayout>{panel}</SettingsLayout>
    </BioAgentShell>
  );
}
