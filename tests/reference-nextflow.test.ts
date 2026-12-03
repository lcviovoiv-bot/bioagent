import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import {
  preflightNextflowBundle,
  verifyNextflowBundleHash,
  type NextflowBundleFile,
} from "../src/lib/references/nextflow/preflight";

function fixture(extra: NextflowBundleFile[] = []): NextflowBundleFile[] {
  return [
    { path: "main.nf", content: `include { PREP } from './modules/prep'\nworkflow { PREP() }\nprocess PREP {\n  container 'docker.io/library/busybox@sha256:${"a".repeat(64)}'\n  input:\n  val x\n  output:\n  val x\n  script:\n  'echo ok'\n}\n` },
    { path: "modules/prep.nf", content: "// local module fixture\n" },
    { path: "nextflow.config", content: "process { cpus = 1 }\n" },
    { path: "conf/portable.config", content: "process.executor = 'local'\n" },
    { path: "README.md", content: "test fixture\n" },
    ...extra,
  ];
}

test("audits and hashes only the submission allowlist, with portable config pinned separately", () => {
  const files = fixture([
    { path: "tests/ignored.nf", content: "process BAD {}" },
    { path: "results/ignored.txt", content: "result" },
    { path: "notes.txt", content: "not submitted" },
    { path: "bin/run.sh", content: "#!/bin/sh\necho ok\n", mode: 0o755 },
  ]);
  const result = preflightNextflowBundle({ files });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.submissionFiles.includes("conf/portable.config"), false);
  assert.equal(result.submissionFiles.includes("tests/ignored.nf"), false);
  assert.equal(result.notSubmittedFiles.includes("notes.txt"), true);
  assert.equal(result.bundleHash.length, 64);
  assert.equal(result.portableConfigHash?.length, 64);
  const reordered = preflightNextflowBundle({ files: [...files].reverse() });
  assert.equal(result.bundleHash, reordered.bundleHash);
  const portableChanged = files.map((file) => file.path === "conf/portable.config" ? { ...file, content: "changed portable" } : file);
  const unchangedBundle = preflightNextflowBundle({ files: portableChanged });
  assert.equal(result.bundleHash, unchangedBundle.bundleHash);
  assert.notEqual(result.portableConfigHash, unchangedBundle.portableConfigHash);
  assert.equal(verifyNextflowBundleHash({ files, frozenBundleHash: result.bundleHash, frozenPortableConfigHash: result.portableConfigHash }).hashMatches, true);
  assert.equal(verifyNextflowBundleHash({ files: portableChanged, frozenBundleHash: result.bundleHash, frozenPortableConfigHash: result.portableConfigHash }).hashMatches, false);
});

test("rejects malformed, absolute, traversal, duplicate and control-character aliases", () => {
  const result = preflightNextflowBundle({ files: [
    ...fixture(),
    { path: "modules/../escape.nf", content: "" },
    { path: "C:/host.nf", content: "" },
    { path: "modules/dup.nf", content: "one" },
    { path: "modules/dup.nf", content: "two" },
    { path: "modules/bad\nname.nf", content: "" },
  ] });
  assert.equal(result.ok, false);
  assert.ok(result.securityErrors.some((error) => error.includes("normalized relative path")));
  assert.ok(result.securityErrors.some((error) => error.includes("drive-prefixed")));
  assert.ok(result.securityErrors.some((error) => error.includes("duplicate alias")));
  assert.ok(result.securityErrors.some((error) => error.includes("control characters")));
});

test("requires portable config and main pipeline and rejects incomplete relative includes", () => {
  const files = fixture().filter((file) => file.path !== "main.nf" && file.path !== "conf/portable.config");
  files.push({ path: "main.nf", content: "includeConfig 'conf/missing.config'\ninclude { X } from './modules/not-here'\n" });
  const result = preflightNextflowBundle({ files });
  assert.ok(result.compatibilityErrors.some((error) => error.includes("portable.config is missing")));
  assert.ok(result.compatibilityErrors.some((error) => error.includes("includes missing file")));
  assert.ok(result.compatibilityErrors.some((error) => error.includes("includes missing module")));
});

test("reports the fifteen reserved-key lexical contract and portable config leaks", () => {
  const files = fixture().map((file) => file.path === "nextflow.config" ? { ...file, content: "// executor is protected\n" } : file)
    .map((file) => file.path === "main.nf" ? { ...file, content: file.content.toString() + "// portable.config must not be referenced\n" } : file);
  const result = preflightNextflowBundle({ files });
  assert.ok(result.compatibilityErrors.some((error) => error.includes("executor")));
  assert.ok(result.compatibilityErrors.some((error) => error.includes("references portable.config")));
});

test("reports missing process containers, accepts a static withName override and checks bin executable mode", () => {
  const files = fixture().map((file) => file.path === "main.nf" ? { ...file, content: "process NO_CONTAINER { script: 'true' }\nprocess OVERRIDDEN { script: 'true' }\n" } : file)
    .map((file) => file.path === "nextflow.config" ? { ...file, content: "process { withName: 'OVERRIDDEN' { container = 'docker.io/library/busybox@sha256:" + "a".repeat(64) + "' } }\n" } : file)
    .concat([{ path: "bin/not-exec.sh", content: "#!/bin/sh\n", mode: 0o644 }]);
  const result = preflightNextflowBundle({ files });
  assert.ok(result.containerErrors.some((error) => error.includes("process NO_CONTAINER has no static container")));
  assert.ok(!result.containerErrors.some((error) => error.includes("process OVERRIDDEN")));
  assert.ok(result.securityErrors.some((error) => error.includes("bin/not-exec.sh")));
});

test("commented container directives cannot satisfy a process image requirement", () => {
  for (const comment of ["/*\n container 'fake:1'\n */", "// container 'fake:1'"]) {
    const files = fixture().map(file => file.path === "main.nf" ? {
      ...file, content: `process NO_CONTAINER {\n ${comment}\n script:\n 'true'\n}\nworkflow { NO_CONTAINER() }\n`,
    } : file);
    const result = preflightNextflowBundle({ files });
    assert.equal(result.ok, false);
    assert.deepEqual(result.containerErrors, ["process NO_CONTAINER has no static container image or matching withName override"]);
  }
});

test("commented processes and comment-separated tokens do not create phantom processes", () => {
  const files = fixture().map(file => file.path === "main.nf" ? {
    ...file, content: `${file.content}\n/*\nprocess COMMENTED {\n script: 'true'\n}\n*/\n// process LINE_COMMENTED {}\npro/* boundary */cess NOT_A_PROCESS {}\n`,
  } : file);
  assert.deepEqual(preflightNextflowBundle({ files }).containerErrors, []);
});

test("comment masking preserves quoted image URLs and literal comment markers", () => {
  for (const image of ["'https://registry.example/image:1'", '"https://registry.example/image:1"', "'image/*literal*/:1'"]) {
    const files = fixture().map(file => file.path === "main.nf" ? {
      ...file, content: `process REAL {\n container ${image}\n script:\n 'true'\n}\nworkflow { REAL() }\n`,
    } : file);
    assert.deepEqual(preflightNextflowBundle({ files }).containerErrors, []);
  }
});

test("commented containers still allow a real withName override", () => {
  const files = fixture().map(file => file.path === "main.nf" ? {
    ...file, content: "process REAL {\n /* container 'fake:1' */\n script:\n 'true'\n}\nworkflow { REAL() }\n",
  } : file).map(file => file.path === "nextflow.config" ? {
    ...file, content: "process {\n withName: 'REAL' {\n container = 'https://registry.example/image@sha256:" + "a".repeat(64) + "'\n }\n}\n",
  } : file);
  assert.equal(preflightNextflowBundle({ files }).ok, true);
});

test("masking comments preserves include checks without joining directive tokens", () => {
  const files = fixture().map(file => file.path === "main.nf" ? {
    ...file, content: `${file.content}\ninclude/* gap */ { OTHER } from './modules/missing'\ninc/* boundary */lude { PHANTOM } from './modules/not-a-directive'\n`,
  } : file);
  const result = preflightNextflowBundle({ files });
  assert.ok(result.compatibilityErrors.some(error => error.includes("modules/missing")));
  assert.ok(!result.compatibilityErrors.some(error => error.includes("not-a-directive")));
});

test("triple-quoted script comment markers cannot hide a later uncontained process", () => {
  for (const quote of ['"""', "'''"]) {
    const files = fixture().map(file => file.path === "main.nf" ? {
      ...file, content: `process ONE {\n container 'busybox@sha256:${"a".repeat(64)}'\n script:\n${quote}\n echo "/*"\n echo '// literal'\n${quote}\n}\nprocess TWO {\n script: 'true'\n}\n/* ordinary trailing comment */\nworkflow { ONE(); TWO() }\n`,
    } : file);
    const result = preflightNextflowBundle({ files });
    assert.equal(result.ok, false);
    assert.deepEqual(result.containerErrors, ["process TWO has no static container image or matching withName override"]);
  }
});

test("rejects a container image pinned only by a mutable tag", () => {
  const files = fixture().map((file) => file.path === "main.nf" ? {
    ...file, content: "process TAGGED {\n container 'docker.io/library/busybox:1.36'\n script: 'true'\n}\nworkflow { TAGGED() }\n",
  } : file);
  const result = preflightNextflowBundle({ files });
  assert.equal(result.ok, false);
  assert.ok(result.securityErrors.some((error) => error.includes("@sha256:<64 hex> digest")));
  assert.equal(result.containers[0]?.objectSha256, "");
});

test("unterminated triple literals with long backslash runs finish within a bounded subprocess", () => {
  const moduleUrl = new URL("../src/lib/references/nextflow/preflight.ts", import.meta.url).href;
  const script = `import { preflightNextflowBundle } from ${JSON.stringify(moduleUrl)};
    for (const quote of [String.fromCharCode(34).repeat(3), String.fromCharCode(39).repeat(3)]) {
      const content = quote + String.fromCharCode(92).repeat(10000) + 'x';
      preflightNextflowBundle({ files: [
        { path: 'main.nf', content },
        { path: 'conf/portable.config', content: '' }
      ] });
    }`;
  // Spawn a bare Node with its built-in type stripping. Inheriting
  // `process.execArgv` would forward the tsx loader, which hands `-e` scripts to
  // the CJS interpreter — the ESM `import` then fails with "does not provide an
  // export named …". Node 22 (what CI pins) strips types natively.
  const child = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script], {
    encoding: "utf8", timeout: 10000,
  });
  assert.equal(child.error, undefined, String(child.error));
  assert.equal(child.status, 0, child.stderr);
});
