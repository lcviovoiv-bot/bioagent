import { prisma } from "@/lib/db";
import { SettingsHttpError } from "./http";
import { openSecret, sealSecret, settingsSecretConfigured } from "./secrets";

/**
 * Integrations shown on Settings → Integrations. `probeUrl` is the only
 * provider endpoint this app will call for a connectivity test; providers
 * without one get a deterministic local key-shape check instead of an
 * unbounded outbound request.
 */
export const INTEGRATION_KEYS = [
  "adaptyv",
  "boltz",
  "nvidia-nim",
  "disgenet",
  "oncokb",
  "synapse",
  "genomic-intelligence",
] as const;

export type IntegrationKey = (typeof INTEGRATION_KEYS)[number];

type IntegrationEntry = {
  key: IntegrationKey;
  name: string;
  description: string;
  probeUrl?: string;
};

export const INTEGRATIONS: readonly IntegrationEntry[] = [
  {
    key: "adaptyv",
    name: "Adaptyv",
    description: "Adaptyv Bio Foundry API for protein characterization experiments.",
  },
  {
    key: "boltz",
    name: "Boltz",
    description: "Boltz Compute API for running Boltz structure prediction and modeling workflows.",
  },
  {
    key: "nvidia-nim",
    name: "NVIDIA NIM",
    description:
      "NVIDIA API key (build.nvidia.com) for any NVIDIA-hosted NIM model — biology, genomics, chemistry, and general LLMs (e.g. Evo 2, OpenFold3, AlphaFold2, RFdiffusion, plus models Phylo does not host natively).",
    probeUrl: "https://integrate.api.nvidia.com/v1/models",
  },
  {
    key: "disgenet",
    name: "DISGENET",
    description: "Gene-disease association database with variant-disease mappings and evidence scores.",
  },
  {
    key: "oncokb",
    name: "OncoKB",
    description: "Precision oncology knowledge base for annotating mutations, copy-number alterations, fusions, and clinical actionability.",
  },
  {
    key: "synapse",
    name: "Synapse",
    description: "Sage Bionetworks data repository for sharing and accessing biomedical datasets.",
  },
  {
    key: "genomic-intelligence",
    name: "Genomic Intelligence",
    description: "Hosted DNA sequence models for promoter, splice, enhancer, chromatin, expression and gene-structure prediction.",
  },
];

export type IntegrationStatus = "unconfigured" | "saved" | "verified" | "failed";
export type IntegrationView = {
  key: IntegrationKey;
  name: string;
  description: string;
  configured: boolean;
  keyHint: string;
  status: IntegrationStatus;
  testedAt: string | null;
};
export type IntegrationTest = {
  ok: boolean;
  mode: "live" | "format";
  message: string;
  checkedAt: string;
  status: IntegrationStatus;
};

const INTEGRATION_KEY_SET: ReadonlySet<string> = new Set(INTEGRATIONS.map((entry) => entry.key));
const CONTROL = /[\u0000-\u001f\u007f]/;
const MIN_KEY_LENGTH = 8;
const MAX_KEY_LENGTH = 512;
const PROBE_TIMEOUT_MS = 5000;

export function isIntegrationKey(value: unknown): value is IntegrationKey {
  return typeof value === "string" && INTEGRATION_KEY_SET.has(value);
}

function catalogEntry(key: IntegrationKey) {
  const entry = INTEGRATIONS.find((candidate) => candidate.key === key);
  if (!entry) throw new SettingsHttpError(404, "unknown_integration");
  return entry;
}

function statusOf(value: string): IntegrationStatus {
  return value === "verified" || value === "failed" || value === "saved" ? value : "saved";
}

function view(key: IntegrationKey, row?: { keyHint: string; status: string; testedAt: Date | null } | null): IntegrationView {
  const entry = catalogEntry(key);
  return {
    key,
    name: entry.name,
    description: entry.description,
    configured: Boolean(row),
    keyHint: row?.keyHint ?? "",
    status: row ? statusOf(row.status) : "unconfigured",
    testedAt: row?.testedAt ? row.testedAt.toISOString() : null,
  };
}

function cleanApiKey(value: unknown): string {
  if (typeof value !== "string") throw new SettingsHttpError(400, "invalid_integration");
  const key = value.trim();
  if (key.length < MIN_KEY_LENGTH || key.length > MAX_KEY_LENGTH || CONTROL.test(key)) {
    throw new SettingsHttpError(400, "invalid_integration");
  }
  return key;
}

function keyShapeOk(value: string): boolean {
  return value.length >= MIN_KEY_LENGTH && value.length <= MAX_KEY_LENGTH && !CONTROL.test(value);
}

export async function readIntegrations(userId: string): Promise<IntegrationView[]> {
  const rows = await prisma.integrationCredential.findMany({ where: { userId } });
  const byKey = new Map(rows.map((row) => [row.integrationKey, row]));
  return INTEGRATIONS.map((entry) => view(entry.key, byKey.get(entry.key)));
}

export async function saveIntegrationKey(
  userId: string,
  input: Record<string, unknown>,
): Promise<IntegrationView> {
  const keys = Object.keys(input).sort();
  if (keys.length !== 2 || keys[0] !== "apiKey" || keys[1] !== "key") {
    throw new SettingsHttpError(400, "invalid_integration");
  }
  if (!isIntegrationKey(input.key)) throw new SettingsHttpError(404, "unknown_integration");
  const key = input.key;
  const apiKey = cleanApiKey(input.apiKey);
  const sealedKey = sealSecret(apiKey);
  const row = await prisma.integrationCredential.upsert({
    where: { userId_integrationKey: { userId, integrationKey: key } },
    create: { userId, integrationKey: key, sealedKey, keyHint: apiKey.slice(-4), status: "saved" },
    update: { sealedKey, keyHint: apiKey.slice(-4), status: "saved", testedAt: null },
  });
  return view(key, row);
}

export async function deleteIntegrationKey(userId: string, key: string): Promise<{ deleted: true }> {
  if (!isIntegrationKey(key)) throw new SettingsHttpError(404, "unknown_integration");
  const removed = await prisma.integrationCredential.deleteMany({ where: { userId, integrationKey: key } });
  if (removed.count === 0) throw new SettingsHttpError(404, "integration_not_configured");
  return { deleted: true };
}

function formatMessage(entry: { probeUrl?: string }): string {
  return entry.probeUrl
    ? "已通过本地密钥格式校验。"
    : "已通过本地密钥格式校验；该服务商未提供在线探测，未发起外部请求。";
}

type ProbeResult = { ok: boolean; mode: "live" | "format"; message: string };

async function probe(
  entry: IntegrationEntry,
  secret: string,
  fetchImpl: typeof fetch,
): Promise<ProbeResult> {
  if (!entry.probeUrl) return { ok: true, mode: "format", message: formatMessage(entry) };
  try {
    const response = await fetchImpl(entry.probeUrl, {
      method: "GET",
      headers: { Authorization: `Bearer ${secret}`, Accept: "application/json" },
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
      cache: "no-store",
    });
    if (response.ok) return { ok: true, mode: "live", message: `在线探测通过（HTTP ${response.status}）。` };
    if (response.status === 401 || response.status === 403) {
      return { ok: false, mode: "live", message: `服务商拒绝该密钥（HTTP ${response.status}）。` };
    }
    return { ok: false, mode: "live", message: `服务商返回 HTTP ${response.status}，无法确认密钥可用。` };
  } catch {
    return { ok: false, mode: "live", message: "无法连接服务商，请检查网络后重试。" };
  }
}

export async function testIntegration(
  userId: string,
  key: string,
  deps: { fetchImpl?: typeof fetch } = {},
): Promise<IntegrationTest> {
  if (!isIntegrationKey(key)) throw new SettingsHttpError(404, "unknown_integration");
  const row = await prisma.integrationCredential.findUnique({
    where: { userId_integrationKey: { userId, integrationKey: key } },
  });
  if (!row) throw new SettingsHttpError(404, "integration_not_configured");
  if (!settingsSecretConfigured()) throw new SettingsHttpError(503, "settings_secret_unavailable");
  const secret = openSecret(row.sealedKey);
  if (secret === null) throw new SettingsHttpError(409, "credential_unreadable");

  const entry = catalogEntry(key);
  const result = keyShapeOk(secret)
    ? await probe(entry, secret, deps.fetchImpl ?? fetch)
    : { ok: false, mode: "format" as const, message: "已保存的密钥格式无效，请重新保存。" };
  const checkedAt = new Date();
  await prisma.integrationCredential.update({
    where: { userId_integrationKey: { userId, integrationKey: key } },
    data: { status: result.ok ? "verified" : "failed", testedAt: checkedAt },
  });
  return { ...result, checkedAt: checkedAt.toISOString(), status: result.ok ? "verified" : "failed" };
}
