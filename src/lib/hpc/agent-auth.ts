import { timingSafeEqual } from "node:crypto";

export function agentTokenConfigured() {
  return Boolean(process.env.BIOGENIUS_AGENT_TOKEN?.trim());
}

export function agentAuthorized(req: Request) {
  const expected = process.env.BIOGENIUS_AGENT_TOKEN?.trim() || "";
  const actual = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "").trim() || "";
  if (!expected || !actual) return false;
  const a = Buffer.from(actual);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function agentIdAllowed(agentId: string) {
  const configured = process.env.BIOGENIUS_AGENT_ID?.trim();
  return Boolean(configured && agentId && agentId === configured);
}
