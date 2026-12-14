import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { inspectJsx } from "../scripts/check-public-brand-jsx.mjs";

const scan = (source) => inspectJsx(source, "src/components/example.tsx");

// Both gates must express the same brand rule. When they were maintained as two
// hand-written literals this file's copy listed "Biomni" twice, so the guard
// failed on legitimate upstream attribution.
test("uses the same brand pattern as the authoritative public-brand gate", () => {
  const patternOf = (file, name) => {
    const text = readFileSync(new URL(`../scripts/${file}`, import.meta.url), "utf8");
    const match = text.match(new RegExp(`const ${name} = /(.+)/([a-z]*);`));
    assert.ok(match, `cannot read ${name} from ${file}`);
    return { source: match[1], flags: match[2] };
  };
  assert.deepEqual(
    patternOf("check-public-brand-jsx.mjs", "RETIRED"),
    patternOf("check-public-brand.mjs", "PATTERN"),
  );
});

test("allows upstream attribution, upstream links and protocol identifiers", () => {
  const samples = [
    '<p>BioAgent 的方法论参考了 Biomni 开源项目</p>',
    "<p>BioAgent's methodology draws on the public research of the Biomni open-source project</p>",
    '<a href="https://github.com/snap-stanford/Biomni">x</a>',
    '<div><p>BioAgent</p><p>Biomni</p></div>',
    '<p>Biomni {version}</p>',
    '<p>{version} Biomni</p>',
    '<p {...{title:"Biomni"}} />',
    '<button onClick={() => call("biomni-v1")}>BioAgent</button>',
    '<RunPane biomniGate={a1GateMode() === "biomni"} />',
  ];
  for (const sample of samples) assert.equal(scan(sample).length, 0, sample);
});

test("finds the retired registry host across nesting, attribute and expression boundaries", () => {
  const samples = [
    '<p>联系 support@phylo.bio</p>',
    '<div><p>BioAgent</p><p>support@phylo.bio</p></div>',
    '<p>https://example.com/support@phylo.bio</p>',
    '<p>support@phylo.bio {version}</p>',
    '<p>{version} support@phylo.bio</p>',
    '<>{ready && <span>support@phylo.bio</span>}</>',
    '<span>support&#64;phylo.bio</span>',
    '<span>support&commat;phylo&period;bio</span>',
    '<a href="mailto:support@phylo.bio">contact</a>',
    '<p>{ready ? "support@phylo.bio" : "BioAgent"}</p>',
    '<p title={`support@phylo.bio`}>BioAgent</p>',
    '<p>{`support@phylo.bio ${version}`}</p>',
    '<p heading="support@phylo.bio" />',
    '<span>{"support" + "@phylo.bio"}</span>',
    '<span>support{/* source note */}@phylo.bio</span>',
    '<span>support\n{"@phylo.bio"}</span>',
    '<p {...{title:"support@phylo.bio"}} />',
    '<p>{`support${"@phylo.bio"}`}</p>',
  ];
  for (const sample of samples) assert.ok(scan(`const view = ${sample};`).length, sample);
});

test("reports the retired host token itself and its source line", () => {
  const hits = scan("<p>联系 support@phylo.bio</p>");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].match, "support@phylo.bio");
});

test("blocks only the false official self-designation, not the upstream name", () => {
  const samples = [
    "<p>官方 Biomni A1</p>",
    "<p>官方Biomni A1</p>",
    "<p>official Biomni A1</p>",
    "<p>Official  Biomni  A1</p>",
    '<a title="official Biomni A1" />',
  ];
  for (const source of samples) {
    const hits = scan(source);
    assert.equal(hits.length, 1, source);
    assert.match(hits[0].text, /(?:官方|official)\s*Biomni\s*A1/i, source);
  }
  assert.equal(scan("<p>Biomni 开源项目</p>").length, 0);
});

test("exemptions stay exact across path, context, text and matched token", () => {
  const path = "src/components/attribution.tsx";
  const text = "官方 Biomni A1 reference; contact support@phylo.bio";
  const exemptions = [{ path, context: "text", text, match: "官方 Biomni A1" }];
  const source = `const v = <p>${text}</p>;`;
  assert.deepEqual(inspectJsx(source, path, exemptions).map((item) => item.match), ["support@phylo.bio"]);
  assert.equal(inspectJsx(source, "src/components/other.tsx", exemptions).length, 2);
});

test("ignores comments, regex literals and JSX comments", () => {
  const samples = [
    '// <p>support@phylo.bio</p>\nconst v = <p>BioAgent</p>;',
    'const r = />support@phylo.bio</; const v = <p>BioAgent</p>;',
    'const v = <div>{/* <p>support@phylo.bio</p> */}<p>BioAgent</p></div>;',
    'const f = <T,>(x: T) => x; const v = <Widget<T> data-tool="bioagent" />;',
  ];
  for (const sample of samples) assert.equal(scan(sample).length, 0, sample);
});

test("fails closed for syntax errors and reports source location", () => {
  assert.throws(() => scan("const v = <p>"), /Cannot parse/);
  const hits = scan("const a = 1;\nconst v = <p>support@phylo.bio</p>;");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
  assert.equal(inspectJsx('const v = <p>support@phylo.bio</p>;', "src/components/example.jsx").length, 1);
});
