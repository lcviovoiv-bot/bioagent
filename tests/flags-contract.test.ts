import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  BUILD_FEATURE_DEFAULTS,
  BUILD_FEATURE_KEYS,
  RUNTIME_FLAG_KEYS,
  buildFeatureValue,
  buildFeatures,
  evaluateRuntimeFlags,
  featureFlags,
  flagEnabled,
  readFlagOverrides,
} from "../src/lib/flags";

/**
 * 双层开关的契约测试（INV-06 §1.1–§1.3、§4.2、§4.3）。
 *
 * 这一层最容易出的错不是"少一个 key"，而是**把两套机制合并**：
 * 编译期 20 个 camelCase 与运行时 15 个 kebab/snake 是两个命名空间，数量不能相加，
 * 键名也不能互相替代（`enableGeneralSubagents` ≠ `enable-general-subagents`）。
 */

/** `[E1] config.json → detail.features` 的键序（21 项，含 2026-12-01 新增的 enableKetcherPreviews）。 */
const EXPECTED_FEATURES = [
  "enableProductAnalytics",
  "enableApps",
  "enableEnterpriseExternalIntegrations",
  "enableCloudStorage",
  "enableMcpConnectors",
  "enableCustomModelProfiles",
  "enableCronJobs",
  "enableCustomerBucketsUi",
  "enableDrawMoleculeWithoutUploads",
  "enableKetcherPreviews",
  "enableCustomerBucketUploads",
  "enableDevRawTokenUsage",
  "enableOrgSwitcher",
  "enableAutoMode",
  "enableGeneralSubagents",
  "enableAiDisclaimer",
  "enableEuAiActControls",
  "enableAnnualBilling",
  "showModelSelector",
  "showSubagentTrace",
  "useHpcPipelines",
];

/** `chunks__2605` module 34226 的 15 个运行时 key。 */
const EXPECTED_RUNTIME = [
  "is_file_upload_ui_disabled",
  "is_public_api_org_enabled",
  "agent-swarm",
  "is_a3_agent_enabled",
  "composer-suggestion",
  "enable-general-subagents",
  "enable-html-decks",
  "product-nps",
  "prepaid-credits",
  "credit-queue-removal",
  "cross-task-references",
  "dictation",
  "multiplayer-chat",
  "team-creation-revamp",
  "session-search",
];

describe("编译期 features（21 项）", () => {
  it("键集与 config.json 逐字同序，且不与运行时 key 合并", () => {
    assert.deepEqual([...BUILD_FEATURE_KEYS], EXPECTED_FEATURES);
    assert.equal(BUILD_FEATURE_KEYS.length, 21);
    // 两套命名空间没有交集：合表就会读错键。
    assert.equal(BUILD_FEATURE_KEYS.filter((key) => (EXPECTED_RUNTIME as string[]).includes(key)).length, 0);
  });

  it("默认值与实测租户一致：on=9 / off=11 / null=1", () => {
    const values = BUILD_FEATURE_KEYS.map((key) => BUILD_FEATURE_DEFAULTS[key]);
    assert.equal(values.filter((value) => value === true).length, 9);
    assert.equal(values.filter((value) => value === false).length, 11);
    assert.equal(values.filter((value) => value === null).length, 1);
    assert.equal(BUILD_FEATURE_DEFAULTS.showModelSelector, null);
    assert.equal(BUILD_FEATURE_DEFAULTS.enableCustomModelProfiles, true);
    assert.equal(BUILD_FEATURE_DEFAULTS.enableGeneralSubagents, false);
    assert.equal(BUILD_FEATURE_DEFAULTS.enableKetcherPreviews, false);
  });

  it("showModelSelector 是三态：未配置 null、配 \"true\" 才 true", () => {
    assert.equal(buildFeatureValue("showModelSelector", {}), null);
    assert.equal(buildFeatureValue("showModelSelector", { NEXT_PUBLIC_SHOW_MODEL_SELECTOR: "true" }), true);
    assert.equal(buildFeatureValue("showModelSelector", { NEXT_PUBLIC_SHOW_MODEL_SELECTOR: "false" }), false);
    // 空串是"配置了但没给值"：上游 `"true"===""` 为 false，不是 null。
    assert.equal(buildFeatureValue("showModelSelector", { NEXT_PUBLIC_SHOW_MODEL_SELECTOR: "" }), false);
  });

  it("enableCustomModelProfiles 默认开：只有显式 \"false\" 才关", () => {
    assert.equal(buildFeatureValue("enableCustomModelProfiles", {}), true);
    assert.equal(
      buildFeatureValue("enableCustomModelProfiles", { FEATURE_ENABLE_CUSTOM_MODEL_PROFILES: "false" }),
      false,
    );
    assert.equal(buildFeatureValue("enableCustomModelProfiles", { FEATURE_ENABLE_CUSTOM_MODEL_PROFILES: "" }), true);
    assert.equal(buildFeatureValue("enableCustomModelProfiles", { FEATURE_ENABLE_CUSTOM_MODEL_PROFILES: "0" }), true);
  });

  it("其余键严格 === \"true\"：\"1\" / \"yes\" / \"\" 都不算开", () => {
    for (const raw of ["1", "yes", "TRUE", ""]) {
      assert.equal(buildFeatureValue("enableCloudStorage", { NEXT_PUBLIC_ENABLE_CLOUD_STORAGE: raw }), false);
    }
    assert.equal(buildFeatureValue("enableCloudStorage", { NEXT_PUBLIC_ENABLE_CLOUD_STORAGE: "true" }), true);
    // 第二优先级的 env 名（FEATURE_*）也能生效。
    assert.equal(buildFeatureValue("enableCloudStorage", { FEATURE_ENABLE_CLOUD_STORAGE: "true" }), true);
  });

  it("buildFeatures 返回 21 个键，且缺省时等于默认表", () => {
    const features = buildFeatures({});
    assert.equal(Object.keys(features).length, 21);
    assert.deepEqual(features, BUILD_FEATURE_DEFAULTS);
  });
});

describe("运行时旗标（15 项）", () => {
  it("key 集与 bundle 模块 34226 逐字一致", () => {
    assert.deepEqual([...RUNTIME_FLAG_KEYS], EXPECTED_RUNTIME);
    assert.equal(RUNTIME_FLAG_KEYS.length, 15);
  });

  it("返回 OpenFeature 评估对象：{key,value,reason} + evaluated_at", () => {
    const snapshot = evaluateRuntimeFlags({}, new Date("2026-11-30T00:00:00.000Z"));
    assert.equal(snapshot.evaluated_at, "2026-11-30T00:00:00.000Z");
    assert.equal(Object.keys(snapshot.flags).length, 15);
    for (const key of RUNTIME_FLAG_KEYS) {
      const evaluation = snapshot.flags[key];
      assert.equal(evaluation.key, key);
      assert.equal(typeof evaluation.value, "boolean");
      assert.equal(typeof evaluation.reason, "string");
      // 默认全关：灰度开关的默认值不能替运维做产品决定。
      assert.equal(evaluation.value, false);
    }
  });

  it("JSON override 生效、外来键不泄漏", () => {
    const snapshot = evaluateRuntimeFlags({
      BIOMNI_RUNTIME_FLAGS: JSON.stringify({ "agent-swarm": true, "not-a-flag": true }),
    });
    assert.equal(snapshot.flags["agent-swarm"].value, true);
    assert.equal(snapshot.flags["agent-swarm"].reason, "TARGETING_MATCH");
    assert.equal(Object.prototype.hasOwnProperty.call(snapshot.flags, "not-a-flag"), false);
  });

  it("单键 env 只有布尔语义，\"false\" 绝不判真", () => {
    assert.equal(readFlagOverrides({ BIOMNI_FLAG_AGENT_SWARM: "false" })["agent-swarm"], false);
    assert.equal(readFlagOverrides({ BIOMNI_FLAG_AGENT_SWARM: "true" })["agent-swarm"], true);
    assert.equal(readFlagOverrides({ BIOMNI_FLAG_SESSION_SEARCH: "1" })["session-search"], false);
  });

  it("flagEnabled 只认 value === true，字符串 \"true\" 不算", () => {
    const snapshot = evaluateRuntimeFlags({ BIOMNI_RUNTIME_FLAGS: JSON.stringify({ "product-nps": "true" }) });
    assert.equal(snapshot.flags["product-nps"].value, "true");
    assert.equal(flagEnabled(snapshot.flags, "product-nps"), false);
    assert.equal(flagEnabled(evaluateRuntimeFlags({ BIOMNI_FLAG_PRODUCT_NPS: "true" }).flags, "product-nps"), true);
    assert.equal(flagEnabled(null, "product-nps"), false);
  });
});

describe("历史兼容层", () => {
  it("featureFlags 键名与语义不变（组织分享判定依赖它）", () => {
    assert.deepEqual(featureFlags({}), { enable_team_sharing: true, enable_team_workspaces: true });
    assert.equal(
      featureFlags({ BIOMNI_FEATURE_FLAGS: JSON.stringify({ enable_team_sharing: false }) }).enable_team_sharing,
      false,
    );
  });
});
