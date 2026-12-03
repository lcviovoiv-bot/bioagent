import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { join } from "node:path";

// Reference values from scipy.stats (t.sf and ttest_ind(equal_var=False)), computed on Tianhe where scipy
// is installed. analysis.py falls back to its own t distribution when scipy is missing; that fallback
// once used the normal tail and reported p = 5e-11 for a 4 vs 4 comparison whose real p is 6e-4.
const T_TAIL: Array<[number, number, number]> = [
  [0.5, 3.0, 0.651447964848151],
  [2.0, 4.0, 0.11611652351681556],
  [2.776, 4.0, 0.050022778319976424],
  [4.5, 6.0, 0.004103933720031569],
  [-3.1, 10.0, 0.011250657216083423],
  [10.0, 5.5, 9.832412780888314e-5],
  [1.96, 1000.0, 0.050273184955748694],
  [0.0, 7.0, 1.0],
  [25.0, 3.2, 8.869553158728368e-5],
];
const WELCH_A = [5.1, 5.3, 4.9, 5.2];
const WELCH_B = [6.1, 6.4, 6.0, 6.2];
const WELCH_T = -8.694826047713661;
const WELCH_P = 0.0001278167558329044;

function python(code: string) {
  const run = spawnSync("python3", ["-c", code, join(process.cwd(), "pipelines/tianhe/analysis.py")], { encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  return JSON.parse(run.stdout.trim());
}

const LOAD = [
  "import importlib.util, json, os, sys",
  // analysis.py imports its own sibling modules (host_offload and friends), so the
  // script directory has to be importable before exec_module runs.
  "sys.path.insert(0, os.path.dirname(os.path.abspath(sys.argv[1])))",
  "spec = importlib.util.spec_from_file_location('analysis', sys.argv[1])",
  "m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)",
  // Force the no-scipy path so the check means the same thing on a host that has scipy.
  "m._scipy_ttest = None",
].join("\n");

describe("Welch test without scipy", () => {
  it("matches scipy's Student-t tail to 1e-9 relative error", () => {
    const got = python(`${LOAD}\nprint(json.dumps([m.student_two_sided_p(t, df) for t, df, _ in ${JSON.stringify(T_TAIL)}]))`) as number[];
    T_TAIL.forEach(([t, df, want], index) => {
      const rel = Math.abs(got[index] - want) / Math.max(want, 1e-300);
      assert.ok(rel < 1e-9, `t=${t} df=${df}: got ${got[index]}, want ${want}`);
    });
  });

  it("gives the exact small-sample p for 4 vs 4, not the normal-tail value", () => {
    const [t, p] = python(`${LOAD}\nprint(json.dumps(m.welch(${JSON.stringify(WELCH_A)}, ${JSON.stringify(WELCH_B)})))`) as [number, number];
    assert.ok(Math.abs(t - WELCH_T) < 1e-9, `t ${t}`);
    assert.ok(Math.abs(p - WELCH_P) / WELCH_P < 1e-9, `p ${p}, want ${WELCH_P}`);
    assert.ok(p > 1e-5, "a normal-tail p would be orders of magnitude smaller");
  });

  it("keeps degenerate inputs at p = 1", () => {
    const out = python(`${LOAD}\nprint(json.dumps([m.welch([1.0], [2.0, 3.0]), m.welch([2.0, 2.0], [2.0, 2.0])]))`) as number[][];
    assert.deepEqual(out, [[0, 1], [0, 1]]);
  });
});
