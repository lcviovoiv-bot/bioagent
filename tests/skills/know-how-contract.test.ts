/**
 * 契约与门控的单元测试。
 *
 * 这里守的是「科学门控」的语义，不是某个技能的阈值：
 * - 缺指标 = 不通过（不是跳过）；
 * - `warn` 级失败不阻断，`block` 级阻断；
 * - 必交付物缺失 = 不通过，多出来的文件不算错；
 * - 状态机只允许 private ↔ pending_publication ↔ published 的白名单迁移；
 * - 读目录返回的是从路径前缀算出来的树，不是第二份真值。
 *
 * 另外逐条校验 Top 15 的 `contract.json` 自身：`pipeline.steps` 必须在包里真实存在
 * （防止 SKILL.md 吹三步、包里只有两步），每条门控必须有 `why`（阈值不讲依据，
 * 后面没人敢改也不会改）。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  applyResultFolder,
  contractFromFiles,
  evaluateGates,
  listFolder,
  nextStatus,
  parseKnowHowDocument,
  type ContractGate,
  type KnowHowDocument,
} from "../../src/lib/skills/know-how";
import { officialRoot } from "../../src/lib/skills/know-how-store";

const ROOT = officialRoot();

function loadDocument(id: string): KnowHowDocument {
  const parsed = parseKnowHowDocument(JSON.parse(readFileSync(join(ROOT, `${id}.json`), "utf-8")), { id });
  assert.ok(parsed.ok, `${id} 解析失败`);
  return parsed.document;
}

describe("know-how: 状态机", () => {
  it("private → pending → private（申请 / 撤销）", () => {
    const first = nextStatus("private", "request_publication");
    assert.ok(first.ok);
    assert.equal(first.status, "pending_publication");
    const back = nextStatus("pending_publication", "cancel_publication_request");
    assert.ok(back.ok);
    assert.equal(back.status, "private");
  });

  it("pending → published 只能走审核动作", () => {
    const approved = nextStatus("pending_publication", "approve_publication");
    assert.ok(approved.ok);
    assert.equal(approved.status, "published");
  });

  it("published → pending（重新申请）/ → private（下架、转私有）", () => {
    const republish = nextStatus("published", "request_republication");
    assert.ok(republish.ok);
    assert.equal(republish.status, "pending_publication");
    const unpublish = nextStatus("published", "unpublish");
    assert.ok(unpublish.ok);
    assert.equal(unpublish.status, "private");
    const privateIt = nextStatus("pending_publication", "make_private");
    assert.ok(privateIt.ok);
    assert.equal(privateIt.status, "private");
  });

  it("非法迁移返回 409 语义而不是默默置位", () => {
    for (const [from, action] of [
      ["private", "cancel_publication_request"],
      ["private", "unpublish"],
      ["published", "request_publication"],
      ["published", "cancel_publication_request"],
      ["private", "approve_publication"],
    ] as const) {
      const result = nextStatus(from, action);
      assert.equal(result.ok, false, `${from} + ${action} 不该成功`);
    }
  });

  it("幂等动作返回 changed=false 而不是报错", () => {
    const same = nextStatus("private", "make_private");
    assert.ok(same.ok);
    assert.equal(same.changed, false);
    const pending = nextStatus("pending_publication", "request_publication");
    assert.ok(pending.ok);
    assert.equal(pending.changed, false);
  });
});

describe("know-how: 门控求值", () => {
  const gates: ContractGate[] = [
    { id: "min_events", metric: "events", op: ">=", value: 10, why: "事件太少" },
    { id: "ratio", metric: "ratio", op: "between", value: [0.95, 1.1], why: "膨胀因子" },
    { id: "warn_only", metric: "optional", op: ">=", value: 1, why: "仅提示", severity: "warn" },
    { id: "exact", metric: "flag", op: "==", value: 1, why: "必须为 1" },
  ];

  it("缺指标一律判不通过（不跳过、不默认真）", () => {
    const results = evaluateGates(gates, {});
    assert.equal(results.length, 4);
    for (const result of results) {
      assert.equal(result.actual, null);
      assert.equal(result.ok, false);
    }
  });

  it("block / warn 分级与 between 区间", () => {
    const results = evaluateGates(gates, { events: 12, ratio: 1.02, flag: 1 });
    const byId = Object.fromEntries(results.map((r) => [r.id, r]));
    assert.equal(byId.min_events.ok, true);
    assert.equal(byId.ratio.ok, true);
    assert.equal(byId.exact.ok, true);
    assert.equal(byId.warn_only.ok, false);
    assert.equal(byId.warn_only.severity, "warn");
  });

  it("between 反向写也算通过（[1.1,0.95] 同义）", () => {
    const [result] = evaluateGates(
      [{ id: "r", metric: "r", op: "between", value: [1.1, 0.95], why: "" }],
      { r: 1.0 },
    );
    assert.equal(result.ok, true);
  });

  it("非数值指标按缺失处理（字符串 '12' 不放行）", () => {
    const [result] = evaluateGates(gates.slice(0, 1), { events: "12" });
    assert.equal(result.actual, null);
    assert.equal(result.ok, false);
  });
});

describe("know-how: apply-result-folder", () => {
  const doc = loadDocument("survival-analysis-clinical");
  const contract = contractFromFiles(doc.files);
  assert.ok(contract, "survival-analysis-clinical 必须有 contract.json");

  it("必交付物齐全 + 门控达标 = ok", () => {
    const metrics = {
      n_patients: 120,
      min_events_per_group: 25,
      ph_test_p_min: 0.4,
      median_followup_months: 24,
      censoring_reported: 1,
    };
    const report = applyResultFolder(doc, contract!.outputs.map((o) => o.path), metrics);
    assert.equal(report.contract, true);
    assert.deepEqual(report.missing, []);
    assert.equal(report.ok, true, JSON.stringify(report.gates.filter((g) => !g.ok)));
  });

  it("缺交付物 = 不通过，且缺失清单可读", () => {
    const report = applyResultFolder(doc, ["survival_summary.csv"], {});
    assert.equal(report.ok, false);
    assert.ok(report.missing.includes("cox_coefficients.csv"));
    assert.ok(report.missing.includes("km_overall.png"));
  });

  it("指标不合格（PH 假设被拒绝）= 不通过", () => {
    const metrics = {
      n_patients: 120,
      min_events_per_group: 25,
      ph_test_p_min: 0.004,
      median_followup_months: 24,
      censoring_reported: 1,
    };
    const report = applyResultFolder(doc, contract!.outputs.map((o) => o.path), metrics);
    assert.equal(report.ok, false);
    const ph = report.gates.find((g) => g.id === "ph_assumption");
    assert.equal(ph?.ok, false);
    assert.equal(ph?.actual, 0.004);
  });

  it("没有契约的技能如实报 contract=false，不假装通过", () => {
    const noContract = loadDocument("tissue-expression-specificity");
    const report = applyResultFolder(noContract, ["anything.csv"], {});
    assert.equal(report.contract, false);
    assert.equal(report.ok, false);
  });
});

describe("know-how: 目录语义", () => {
  const doc = loadDocument("bulk-rnaseq-counts-to-de-deseq2");

  it("根目录把 scripts/references 折叠成目录节点", () => {
    const tree = listFolder(doc.files, "");
    assert.ok(tree);
    const dirs = tree!.filter((node) => node.kind === "dir").map((node) => node.name);
    assert.deepEqual(dirs, ["references", "scripts"]);
    // 目录在前、文件在后；根目录只剩契约文件自己（脚本与参考文档都折叠进目录）。
    const files = tree!.filter((node) => node.kind === "file").map((node) => node.name);
    assert.deepEqual(files, ["contract.json"]);
  });

  it("子目录只回直属文件，不重复子目录里的内容", () => {
    const tree = listFolder(doc.files, "scripts");
    assert.ok(tree);
    assert.ok(tree!.every((node) => node.kind === "file"));
    assert.ok(tree!.some((node) => node.name === "basic_workflow.R"));
  });

  it("不存在的目录返回 null（路由据此 404）", () => {
    assert.equal(listFolder(doc.files, "nope"), null);
    assert.equal(listFolder(doc.files, "../etc"), null);
  });
});

describe("know-how: Top 15 + 3 份契约自检", () => {
  const withContract = readdirSync(ROOT)
    .filter((name) => name.endsWith(".json"))
    .map((name) => name.slice(0, -5))
    .filter((id) => Boolean(contractFromFiles(loadDocument(id).files)));

  it("至少 18 个技能带契约（15 高频 + 3 新建）", () => {
    assert.ok(withContract.length >= 18, `实际 ${withContract.length}: ${withContract.join(", ")}`);
  });

  it("契约声明的步子都在包里，入口与 id 自洽，门控都有依据", () => {
    const problems: string[] = [];
    for (const id of withContract) {
      const doc = loadDocument(id);
      const contract = contractFromFiles(doc.files);
      assert.ok(contract);
      if (contract!.id !== id) problems.push(`${id}: contract.id=${contract!.id}`);
      if (!doc.files[doc.entrypoint]) problems.push(`${id}: entrypoint 缺失`);
      for (const step of contract!.pipeline?.steps ?? []) {
        if (!doc.files[step]) problems.push(`${id}: step 缺失 ${step}`);
      }
      if (contract!.inputs.length === 0) problems.push(`${id}: 没有声明输入`);
      if (contract!.outputs.length === 0) problems.push(`${id}: 没有声明交付物`);
      if (contract!.gates.length === 0) problems.push(`${id}: 没有门控`);
      for (const gate of contract!.gates) {
        if (!gate.why) problems.push(`${id}/${gate.id}: 缺 why`);
        if (!["block", "warn"].includes(gate.severity ?? "block")) problems.push(`${id}/${gate.id}: severity`);
      }
      // 契约执行器必须随包发布，否则「可直接运行」是空话。
      if (!doc.files["scripts/run_skill.py"]) problems.push(`${id}: 缺 scripts/run_skill.py`);
    }
    assert.deepEqual(problems, []);
  });

  it("契约执行器脚本在 18 个包里字节一致（单一真值）", () => {
    const canonical = readFileSync(
      join(process.cwd(), "src/lib/skills/contract/run_skill.py"),
      "utf-8",
    );
    const drifted = withContract.filter((id) => loadDocument(id).files["scripts/run_skill.py"]?.text !== canonical);
    assert.deepEqual(drifted, []);
  });

  it("契约执行器能被 python 解析（语法有效）", { skip: !process.env.BIOMNI_PYTHON_TESTS }, () => {
    // 字节一致只证明「抄得对」，不证明「跑得起来」。这里真让解释器编译一遍：
    // 至少要抓住缩进/括号这类一眼看不出的语法漂移。
    const python = process.env.BIOMNI_PYTHON ?? "python";
    const canonical = join(process.cwd(), "src/lib/skills/contract/run_skill.py");
    const probe = spawnSync(python, ["-c", "import py_compile,sys; py_compile.compile(sys.argv[1], doraise=True)", canonical], {
      encoding: "utf-8",
    });
    assert.equal(
      probe.status,
      0,
      `${python} 无法解析 run_skill.py：${probe.stderr || probe.error?.message || ""}`,
    );
  });
});
