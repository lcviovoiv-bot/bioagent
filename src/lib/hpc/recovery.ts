import { PrismaClient } from "@prisma/client";
import { prisma } from "@/lib/db";

export async function recordRecoveryEvent(input: {
  jobId: string;
  kind: "retry" | "resume" | "manual_intervention";
  step?: number;
  automated?: boolean;
  durationSec?: number;
  note?: string;
}, client: Pick<PrismaClient, "recoveryEvent"> = prisma) {
  return client.recoveryEvent.create({
    data: {
      jobId: input.jobId,
      kind: input.kind,
      step: input.step ?? 0,
      automated: input.automated === true,
      durationSec: input.durationSec ?? 0,
      note: input.note || "",
    },
  });
}
