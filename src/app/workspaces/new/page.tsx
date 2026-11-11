import type { Metadata } from "next";
import { BioAgentShell } from "@/components/workbench/biomni/BiomniShell";
import { CreateTeamView } from "@/components/workbench/biomni/create-team-view";
import { LocaleProvider } from "@/lib/i18n";

export const metadata: Metadata = {
  title: { absolute: "Create Team" },
  robots: { index: false, follow: false },
};

export default function NewWorkspacePage() {
  return (
    <BioAgentShell activeRail="projects">
      <LocaleProvider initialLocale="en">
        <CreateTeamView />
      </LocaleProvider>
    </BioAgentShell>
  );
}
