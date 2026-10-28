import { randomBytes, scryptSync } from "node:crypto";

// Only call against a freshly created, schema-initialized disposable database.
export async function seedDatabase(prisma) {
  const ids = {
    owner: "fixture-owner-20261028", other: "fixture-other-20261028",
    project: "fixture-project-20261028", conversationA: "fixture-conversation-a-20261028",
    conversationB: "fixture-conversation-b-20261028", run: "fixture-run-20261028",
    reconnectRun: "fixture-reconnect-run-1028",
  };
  const phones = { owner: "13800001028", other: "13900001028" };
  const password = "FixtureOnly-20261028!";
  const hashPassword = () => {
    const salt = randomBytes(16).toString("hex");
    return `${salt}:${scryptSync(password, salt, 64).toString("hex")}`;
  };

  await prisma.$transaction(async (tx) => {
    if (await tx.user.count() !== 0) throw new Error("Refusing to seed a database containing users");
    for (const [key, nickname] of [["owner", "Fixture Owner"], ["other", "Fixture Other"]]) {
      await tx.user.create({ data: {
        id: ids[key], nickname, orgName: "Fixture Organization", phone: phones[key],
        passwordHash: hashPassword(), wallet: { create: {} },
      } });
    }
    await tx.project.create({ data: { id: ids.project, userId: ids.owner, name: "Fixture Project" } });
    for (const [id, title] of [[ids.conversationA, "Fixture conversation A"], [ids.conversationB, "Fixture conversation B"]]) {
      await tx.conversation.create({ data: { id, userId: ids.owner, projectId: ids.project, title } });
    }
    const endedAt = new Date();
    await tx.agentRun.create({ data: {
      id: ids.run, userId: ids.owner, projectId: ids.project, conversationId: ids.conversationA,
      status: "completed", engineVersion: "fixture", idempotencyKey: "fixture-run-20261028",
      inputHash: "fixture-input", startedAt: endedAt, endedAt,
    } });
    await tx.agentRun.create({ data: {
      id: ids.reconnectRun, userId: ids.owner, projectId: ids.project, conversationId: ids.conversationA,
      status: "running", engineVersion: "fixture", idempotencyKey: "fixture-reconnect-run-1028",
      inputHash: "fixture-reconnect-input", startedAt: endedAt,
    } });
    await tx.agentRunEvent.createMany({ data: [
      { runId: ids.reconnectRun, seq: 1, type: "started", payloadJson: JSON.stringify({ message: "Reconnect fixture started" }) },
      { runId: ids.run, seq: 1, type: "started", payloadJson: JSON.stringify({ message: "Fixture run started" }) },
      { runId: ids.run, seq: 2, type: "completed", payloadJson: JSON.stringify({ message: "Fixture run completed" }) },
    ] });
  }, { timeout: 30000 });
  return { ids, phones, password };
}
