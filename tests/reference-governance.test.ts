import { test } from "node:test";
import assert from "node:assert/strict";
import {
  REFERENCE_REGISTRATIONS,
  REFERENCE_FAMILIES,
  REQUIRED_METADATA_KEYS,
  referenceRegistration,
  referenceRegistrationIds,
  metadataGaps,
  metadataCompleteness,
  classifyReferenceAvailability,
  isUnverified,
  canMarkAvailable,
  referenceGovernanceSummary,
  referenceGovernanceDigest,
  type ReferenceResourceRegistration,
} from "@/lib/references/reference-governance";

test("冻结 10 类资源登记", () => {
  assert.equal(REFERENCE_REGISTRATIONS.length, 10);
  assert.equal(referenceRegistrationIds().length, 10);
  // 无重复 resourceId
  assert.equal(new Set(referenceRegistrationIds()).size, 10);
});

test("每个 resourceId 都能查到且 family 合法", () => {
  for (const reg of REFERENCE_REGISTRATIONS) {
    assert.equal(referenceRegistration(reg.resourceId), reg);
    assert.ok(REFERENCE_FAMILIES.includes(reg.family));
  }
});

test("9 项 required metadata 与规划逐项一致", () => {
  assert.equal(REQUIRED_METADATA_KEYS.length, 9);
  assert.equal(REQUIRED_METADATA_KEYS[0], "source/version");
  assert.equal(REQUIRED_METADATA_KEYS[8], "validation command and result");
});

test("离线场景：10 类资源全部 metadata_incomplete，无一 available", () => {
  const summary = referenceGovernanceSummary();
  assert.equal(summary.total, 10);
  assert.equal(summary.metadataIncomplete, 10);
  assert.equal(summary.metadataComplete, 0);
  for (const reg of REFERENCE_REGISTRATIONS) {
    assert.equal(classifyReferenceAvailability(reg), "metadata_incomplete");
    assert.equal(canMarkAvailable(reg).ok, false);
  }
});

test("family 分布与规划一致（8 个 family）", () => {
  const summary = referenceGovernanceSummary();
  assert.equal(Object.keys(summary.byFamily).length, 8);
  // 有两个 genome-annotation（annotations + bakta）
  assert.equal(summary.byFamily["genome-annotation"], 2);
  // 有两个 protein-structure（alphafold2 + boltz）
  assert.equal(summary.byFamily["protein-structure"], 2);
});

test("补全 9 项元数据后 → metadata_complete 且可标 available", () => {
  const reg: ReferenceResourceRegistration = {
    resourceId: "star",
    family: "alignment",
    observedPlatformRoot: "/mnt/fsx/dbs/star/",
    observedSubpaths: ["GRCh38_v2.7.11b"],
    requiredMetadata: {
      "source/version": "2.7.11b",
      "file manifest/sha256": "abc123",
      "genome assembly/annotation release where applicable": "GRCh38",
      "index builder/version/parameters": "STAR 2.7.11b",
      "tool and container compatibility": "STAR",
      "CPU/GPU/runtime profile": "cpu",
      "permission/license/retention": "approved",
      "storage capacity": "30GB",
      "validation command and result": "STAR --genomeLoad",
    },
  };
  assert.equal(metadataCompleteness(reg).complete, true);
  assert.equal(classifyReferenceAvailability(reg), "metadata_complete");
  assert.equal(canMarkAvailable(reg).ok, true);
});

test("缺一项元数据 → metadata_incomplete，不可 available（fail-closed）", () => {
  const base: ReferenceResourceRegistration = {
    resourceId: "star",
    family: "alignment",
    observedPlatformRoot: "/mnt/fsx/dbs/star/",
    observedSubpaths: ["GRCh38_v2.7.11b"],
    requiredMetadata: {},
  };
  // 只填 8 项，缺最后一项
  for (let i = 0; i < 8; i += 1) {
    base.requiredMetadata[REQUIRED_METADATA_KEYS[i]] = "filled";
  }
  const gaps = metadataGaps(base);
  assert.equal(gaps.length, 1);
  assert.equal(gaps[0].key, "validation command and result");
  assert.equal(metadataCompleteness(base).complete, false);
  assert.equal(classifyReferenceAvailability(base), "metadata_incomplete");
  assert.equal(canMarkAvailable(base).ok, false);
});

test("空字符串元数据视为 empty gap", () => {
  const reg: ReferenceResourceRegistration = {
    resourceId: "star",
    family: "alignment",
    observedPlatformRoot: "/mnt/fsx/dbs/star/",
    observedSubpaths: ["GRCh38_v2.7.11b"],
    requiredMetadata: { "source/version": "" },
  };
  const gaps = metadataGaps(reg);
  assert.ok(gaps.some((g) => g.key === "source/version" && g.reason === "empty"));
});

test("无 observed 线索且无元数据 → unverified", () => {
  const reg: ReferenceResourceRegistration = {
    resourceId: "ghost",
    family: "alignment",
    observedPlatformRoot: "/mnt/fsx/dbs/ghost/",
    observedSubpaths: [],
    requiredMetadata: {},
  };
  assert.equal(isUnverified(reg), true);
});

test("治理摘要 digest 稳定", () => {
  const d1 = referenceGovernanceDigest();
  const d2 = referenceGovernanceDigest();
  assert.equal(d1, d2);
  assert.match(d1, /^[a-f0-9]{64}$/);
});

test("observed_subpaths 保真（不造 hash、不造 bytes）", () => {
  // 关键诚实性：partial 清单只登记路径线索，version/sha256/bytes 均为 null（未登记）
  for (const reg of REFERENCE_REGISTRATIONS) {
    assert.ok(reg.observedSubpaths.length >= 1);
    assert.ok(reg.observedPlatformRoot.startsWith("/mnt/fsx/dbs/"));
    // 所有 requiredMetadata 均未填写（离线）
    assert.equal(Object.keys(reg.requiredMetadata).length, 0);
  }
});
