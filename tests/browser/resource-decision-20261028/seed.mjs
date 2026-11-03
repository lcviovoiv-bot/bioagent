import { randomBytes, scryptSync } from "node:crypto";
export const decision = (runId, deliveryId, resourceId, choice) => ({ schema: 2, runId, revision: 1, inputHash: "a".repeat(64), requestDigest: "d".repeat(64), deliveryId, decisions: [{ source: "reference_registry", resourceId, version: "fixture-v1", manifestSha256: "c".repeat(64), decision: choice }] });
export async function seedDatabase(prisma) {
  const ids = { owner: "fixture-owner-1028", other: "fixture-other-1028", project: "fixture-project-1028", conversationA: "fixture-conversation-a-1028", conversationB: "fixture-conversation-b-1028", run: "fixture-paged-run-1028", reconnectRun: "fixture-live-run-1028", otherRun: "fixture-other-run-1028" };
  const phones = { owner: "13800001028", other: "13900001028" }, password = "FixtureOnly-20261028!";
  const hash = () => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`; };
  await prisma.$transaction(async tx => {
    if (await tx.user.count()) throw new Error("refusing non-empty database");
    for (const key of ["owner", "other"]) await tx.user.create({ data: { id: ids[key], phone: phones[key], nickname: key, orgName: "Fixture", passwordHash: hash(), wallet: { create: {} } } });
    await tx.project.create({ data: { id: ids.project, userId: ids.owner, name: "Fixture Project" } });
    for (const id of [ids.conversationA, ids.conversationB]) await tx.conversation.create({ data: { id, userId: ids.owner, projectId: ids.project, title: id } });
    for (const [id, conversationId, status] of [[ids.run, ids.conversationA, "completed"], [ids.reconnectRun, ids.conversationA, "running"], [ids.otherRun, ids.conversationB, "completed"]]) await tx.agentRun.create({ data: { id, conversationId, status, userId: ids.owner, projectId: ids.project, engineVersion: "fixture", idempotencyKey: id, inputHash: "a".repeat(64), startedAt: new Date(), ...(status === "completed" ? { endedAt: new Date() } : {}) } });
    // Deliberately insert sequence 3, 1, 2; the HTTP stream must order them.
    for (const [seq, type, payload] of [[3, "completed", { message: "fixture completed" }], [1, "resource_decision_v2", decision(ids.run, "page-selected", "selected-resource", "selected")], [2, "resource_decision_v2", decision(ids.run, "page-rejected", "rejected-resource", "rejected")]]) await tx.agentRunEvent.create({ data: { runId: ids.run, seq, type, payloadJson: JSON.stringify(payload) } });
    for (const [runId, resourceId] of [[ids.reconnectRun, "live-resource"], [ids.otherRun, "other-resource"]]) await tx.agentRunEvent.create({ data: { runId, seq: 1, type: "resource_decision_v2", payloadJson: JSON.stringify(decision(runId, "fixture-initial", resourceId, "selected")) } });
  });
  return { ids, phones, password };
}
