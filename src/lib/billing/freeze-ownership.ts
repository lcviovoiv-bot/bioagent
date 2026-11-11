import { parseWorkflowMeta } from "@/lib/workflow/stages";

export function ownsControlFreeze(input: {
  billingAuthority?: string | null;
  workflowMetaJson?: string | null;
  controlBillId?: string | null;
}) {
  if (input.billingAuthority === "control" || input.controlBillId) return true;
  const meta = parseWorkflowMeta(input.workflowMetaJson) ?? {};
  return meta.billingAuthority === "control" || meta.controlBilled === true || Boolean(meta.controlBillId);
}
