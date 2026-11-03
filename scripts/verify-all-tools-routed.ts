// 验证全部工具 routed 化：224 个上游工具全部可被 biomniTool 命中
import { OFFICIAL_BIOMNI_TOOLS } from "../src/lib/agent/biomni/official-source";
import { ALL_BIOAGENT_TOOLS, biomniTool, biomniToolNames } from "../src/lib/agent/biomni/registry";

const upstreamCount = OFFICIAL_BIOMNI_TOOLS.length;
const allCount = ALL_BIOAGENT_TOOLS.length;

console.log(`上游锁定工具: ${upstreamCount}`);
console.log(`桥接后工具总数: ${allCount}`);

let failures = 0;

// 1. 每个上游工具都能被 biomniTool 命中
for (const t of OFFICIAL_BIOMNI_TOOLS) {
  const meta = biomniTool(t.name);
  if (!meta) {
    console.log(`  ✗ 未命中: ${t.module}.${t.name}`);
    failures++;
  }
}

// 2. 上游 224 全命中；桥接总数 = 上游 + 产品侧专属(5)
const extraProduct = ALL_BIOAGENT_TOOLS.filter((t) => !new Set(OFFICIAL_BIOMNI_TOOLS.map((x) => x.name)).has(t.name)).length;
console.log(`  产品侧专属工具(不在上游): ${extraProduct}`);
if (allCount !== upstreamCount + extraProduct) {
  console.log(`  ✗ 总数不一致: 桥接 ${allCount} != 上游 ${upstreamCount} + 专属 ${extraProduct}`);
  failures++;
}

// 3. 所有投影工具都是 routed，且参数完整
const routed = ALL_BIOAGENT_TOOLS.filter((t) => t.kind === "routed");
const native = ALL_BIOAGENT_TOOLS.filter((t) => t.kind === "native");
console.log(`  native: ${native.length}, routed: ${routed.length}`);

let paramsOk = true;
let noSummary = 0;
for (const t of ALL_BIOAGENT_TOOLS) {
  if (!t.summary || !t.summary.trim()) noSummary++;
  if (!Array.isArray(t.params)) paramsOk = false;
}
console.log(`  缺 summary 的工具: ${noSummary}`);
console.log(`  参数数组完整: ${paramsOk}`);

// 4. 每个 routed 工具都有 pipelineId 和 needs
const noPipeline = routed.filter((t) => !t.pipelineId).length;
const noNeeds = routed.filter((t) => !t.needs || t.needs.length === 0).length;
console.log(`  缺 pipelineId 的 routed: ${noPipeline}`);
console.log(`  缺 needs 的 routed: ${noNeeds}`);

// 5. 参数类型都合法（5 种之一）
const validTypes = new Set(["string", "integer", "number", "boolean", "string[]"]);
let badType = 0;
for (const t of ALL_BIOAGENT_TOOLS) {
  for (const p of t.params) {
    if (!validTypes.has(p.type)) {
      badType++;
      if (badType <= 5) console.log(`  ✗ 非法类型 ${p.type}: ${t.name}.${p.name}`);
    }
  }
}
console.log(`  非法参数类型: ${badType}`);

// 6. biomniToolNames 数量
console.log(`  biomniToolNames() 总数: ${biomniToolNames().length}`);
console.log(`  biomniToolNames("native"): ${biomniToolNames("native").length}`);
console.log(`  biomniToolNames("routed"): ${biomniToolNames("routed").length}`);

console.log(`\n${failures === 0 && noSummary === 0 && noPipeline === 0 && noNeeds === 0 && badType === 0 && paramsOk ? "✅ 全部通过" : "❌ 存在失败"}`);
