import type { Metadata } from "next";
import { JoinTeamView } from "@/components/workbench/biomni/join-team-view";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "加入团队" },
  robots: { index: false, follow: false },
};

export default function JoinTeamPage() {
  return <JoinTeamView />;
}
