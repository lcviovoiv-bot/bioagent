import { createHash } from "node:crypto";
import { atlasApp } from "./catalog";
import { canonicalJson, sha256Hex } from "./canonical";
import { verifyAtlasGrant, ATLAS_REQUIRED_SCOPES, type AtlasGrant, type GrantFailureCode } from "./authorization";
import { readAtlasSnapshot } from "./local-inventory";
import { assertWeights, defaultWeights, publishedAtlas, scoreAtlas, type AtlasWeights, type ScoredTarget } from "./scoring";
import type { AtlasContractV2, AtlasDecode, AtlasDimension, AtlasEvidenceItem, AtlasPurpose, AtlasValueSource } from "./evidence-contract";

export type AtlasMode = "licensed" | "demo";

export type AtlasPayload = {
  appId: string;
  name: string;
  mode: AtlasMode;
  dataset: { sourceId: string; version: string; rightsHolder: string; licenseRef: string; attribution: string; termsRef: string; scope: string; use: string };
  authorization: { grantId: string; purpose: AtlasPurpose; scopes: string[]; issuedAt: string; expiresAt: string; issuedBy: string };
  methodology: {
    name: string; version: string; definitionRef: string; denominator: string;
    aggregation: "weighted_mean"; normalization: "precomputed_unit" | "min_max"; missingPolicy: string;
    valueSource: AtlasValueSource;
    decode?: AtlasDecode | null;
    weights: AtlasWeights; methodDigest: string;
  };
  dimensions: AtlasDimension[];
  targets: ScoredTarget[];
  evidence: Array<AtlasEvidenceItem & { citations: Array<{ id: string; sourceId: string; version: string; locator: string }> }>;
  provenance: { datasetSha256: string; grantSha256: string; methodDigest: string; servedAt: string };
  notices: string[];
};

export type AtlasServing =
  | { status: "available"; payload: AtlasPayload }
  | { status: "unavailable"; code: string; reason: string };

const APP_ID = /^[a-z0-9][a-z0-9-]{0,31}$/;
const envKey = (appId: string) => appId.toUpperCase().replace(/-/g, "_");

/**
 * Per-application configuration wins; the unsuffixed variables keep the
 * single-dataset deployment working. Every value is deployment configuration,
 * never request input.
 */
export function atlasConfig(appId: string) {
  const suffix = envKey(appId);
  const pick = (name: string) => process.env[`${name}_${suffix}`] ?? process.env[name];
  return {
    root: pick("BIOMNI_ATLAS_DATA_ROOT"),
    datasetPin: pick("BIOMNI_ATLAS_DATA_SHA256"),
    grantPin: pick("BIOMNI_ATLAS_GRANT_SHA256"),
    grantKey: process.env.BIOMNI_ATLAS_GRANT_KEY,
    // Per-application override so one atlas can go licensed while another is still
    // wired to capture-parity demo data.
    mode: (pick("BIOMNI_ATLAS_APP_MODE") === "demo" ? "demo" : "licensed") as AtlasMode,
  };
}

export function atlasDemoUsers(): Set<string> {
  return new Set((process.env.BIOMNI_ATLAS_DEMO_USER_IDS ?? "").split(",").map((id) => id.trim()).filter(Boolean));
}

const REASONS: Record<string, string> = {
  unconfigured: "数据来源尚未配置，应用暂不可用。",
  invalid: "数据来源校验失败，已停止展示。",
  not_contract_v2: "数据未按 v2 证据合约接入，已停止展示。",
  grant_missing: "缺少数据来源授权，已停止展示。",
  not_licensed_for_display: "该数据集未声明可对外展示的再分发许可，只能在演示模式下使用。",
  grant_reference_mismatch: "数据声明的授权编号与签名授权不一致，已停止展示。",
  invalid_method: "评分方法校验未通过，已停止展示。",
  no_targets: "数据中没有可评分靶点，已停止展示。",
};

/** Map a failure to a stable code plus a message that never leaks data. */
export function unavailable(code: string): AtlasServing {
  const grantFailure = code.startsWith("grant_");
  return {
    status: "unavailable",
    code,
    reason: REASONS[code] ?? (grantFailure ? `数据来源授权校验未通过（${code}），已停止展示。` : "应用暂不可用，已停止展示。"),
  };
}

export function methodDigest(contract: AtlasContractV2): string {
  return createHash("sha256").update(canonicalJson({
    method: contract.method,
    dimensions: contract.method.dimensions,
    targets: contract.targets,
  })).digest("hex");
}

export async function loadAtlas(appId: string, options: { mode?: AtlasMode } = {}): Promise<AtlasServing> {
  const app = atlasApp(appId);
  if (!app || !APP_ID.test(appId)) return unavailable("not_found");
  const config = atlasConfig(appId);
  const mode = options.mode ?? config.mode;
  const purpose: AtlasPurpose = mode === "demo" ? "internal_validation" : "public_display";

  const snapshot = await readAtlasSnapshot(config.root, config.datasetPin, config.grantPin);
  if (snapshot.inventory.status !== "structurally_valid" || !("contract" in snapshot)) {
    return unavailable(snapshot.inventory.status);
  }
  const contract = snapshot.contract;
  if (!("schemaVersion" in contract) || contract.schemaVersion !== 2) return unavailable("not_contract_v2");
  // Licensed mode is the public surface. A dataset that never declared a
  // redistribution right cannot appear there, whatever grant it carries.
  if (mode === "licensed" && contract.dataset.distribution !== "public_display") return unavailable("not_licensed_for_display");
  if (!snapshot.grant.bytes) return unavailable("grant_missing");

  const verified = verifyAtlasGrant({
    bytes: snapshot.grant.bytes,
    pin: config.grantPin,
    key: config.grantKey,
    appId,
    datasetSha256: snapshot.datasetSha256,
    purpose,
    requiredScopes: ATLAS_REQUIRED_SCOPES,
  });
  if (!verified.ok) return unavailable(verified.code);

  const contractGrant = contract.authorization;
  if (contractGrant.principal !== verified.grant.principal) return unavailable("grant_principal_mismatch");
  if (contractGrant.grantId !== verified.grant.grantId) return unavailable("grant_reference_mismatch");

  const dimensions = contract.method.dimensions;
  const weights = defaultWeights(dimensions);
  const valueSource: AtlasValueSource = contract.method.valueSource === "published_only"
    ? "published_only"
    : contract.method.valueSource === "colormap_decoded" ? "colormap_decoded" : "dimension_values";
  if (valueSource !== "published_only") {
    const weightError = assertWeights(dimensions, weights);
    if (weightError) return unavailable("invalid_method");
  }

  const scored = valueSource === "published_only"
    ? publishedAtlas(contract.targets, dimensions)
    : scoreAtlas(contract.targets, dimensions, weights, contract.method.missingPolicy);
  if (scored.length === 0) return unavailable("no_targets");

  const citations = new Map(contract.citations.map((citation) => [citation.id, citation]));
  const digest = methodDigest(contract);
  const evidence = contract.evidence.map((item) => ({
    ...item,
    citations: item.citationIds.map((id) => citations.get(id)).filter((citation): citation is NonNullable<typeof citation> => !!citation),
  }));

  return {
    status: "available",
    payload: {
      appId,
      name: app.name,
      mode,
      dataset: {
        sourceId: contract.dataset.sourceId,
        version: contract.dataset.version,
        rightsHolder: contract.dataset.rightsHolder,
        licenseRef: contract.dataset.licenseRef,
        attribution: contract.dataset.attribution,
        termsRef: contract.dataset.termsRef,
        scope: contract.dataset.scope,
        use: contract.dataset.use,
      },
      authorization: {
        grantId: verified.grant.grantId,
        purpose: verified.grant.purpose,
        scopes: verified.grant.scopes,
        issuedAt: verified.grant.issuedAt,
        expiresAt: verified.grant.expiresAt,
        issuedBy: verified.grant.issuedBy,
      },
      methodology: {
        name: contract.method.name,
        version: contract.method.version,
        definitionRef: contract.method.definitionRef,
        denominator: contract.method.denominator,
        aggregation: "weighted_mean",
        normalization: contract.method.normalization,
        missingPolicy: contract.method.missingPolicy,
        valueSource,
        decode: valueSource === "colormap_decoded" ? contract.method.decode ?? null : null,
        weights,
        methodDigest: digest,
      },
      dimensions,
      targets: scored,
      evidence,
      provenance: {
        datasetSha256: snapshot.datasetSha256,
        grantSha256: sha256Hex(snapshot.grant.bytes),
        methodDigest: digest,
        servedAt: new Date().toISOString(),
      },
      notices: [
        ...(mode === "demo" ? ["演示数据：不含受许可内容，不得用于科研结论或决策。"] : ["数据由自动化流程从已授权来源整理；仍可能存在错误。"]),
        ...(valueSource === "published_only"
          ? ["分数为参考产品页面展示值，未在本系统按列重算；列级数值未随抓证归档，热图为颜色编码。"]
          : []),
        ...(valueSource === "colormap_decoded" && contract.method.decode
          ? [`逐列数值由抓证热图色阶反解，属推断值而非发布数值（行级残差 RMSE ${contract.method.decode.fit.rmse.toFixed(3)}）；总分按这些列重算，旁边附参考页面已发布总分供对照。`]
          : []),
      ],
    },
  };
}

export type { AtlasGrant, GrantFailureCode };
