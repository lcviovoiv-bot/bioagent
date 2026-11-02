import test from "node:test";
import assert from "node:assert/strict";
import { inspectJsx } from "../scripts/check-public-brand-jsx.mjs";

const scan = (source) => inspectJsx(source, "src/components/example.tsx");

test("finds retired brands in JSX text across nesting, URL and expression boundaries", () => {
  const samples = [
    '<p>官方 Biomni A1</p>',
    '<div><p>BioAgent</p><p>Biomni</p></div>',
    '<p>https://example.com Biomni</p>',
    '<p>Biomni {version}</p>',
    '<p>{version} Biomni</p>',
    '<>{ready && <span>Biomni</span>}</>',
    '<span>Bio&#71;enius</span>',
    '<a title="support&#64;phylo.bio" />',
    '<a title="support&commat;phylo&period;bio" />',
    '<a href="mailto:support&#64;phylo.bio">contact</a>',
    '<p>{ready ? "Biomni" : "BioAgent"}</p>',
    '<p title={`Biomni`}>BioAgent</p>',
    '<p>{`Biomni ${version}`}</p>',
    '<p heading="Biomni" />',
    '<span>Bio{"mni"}</span>',
    '<span>{"Bio" + "mni"}</span>',
    '<span>Bio{/* source note */}mni</span>',
    '<span>Bio\n{"mni"}</span>',
    '<p {...{title:"Biomni"}} />',
    '<p>{`Bio${"mni"}`}</p>',
  ];
  for (const sample of samples) assert.ok(scan(`const view = ${sample};`).length, sample);
});

test("third-party exemption applies only to the exact attributed token", () => {
  const path = "src/components/attribution.tsx";
  const text = "Upstream Biomni; contact support@phylo.bio";
  const exemptions = [{ path, context: "text", text, match: "Biomni" }];
  const source = `const v = <p>${text}</p>;`;
  const hits = inspectJsx(source, path, exemptions);
  assert.deepEqual(hits.map((item) => item.match), ["support@phylo.bio"]);
  assert.equal(inspectJsx(source, "src/components/other.tsx", exemptions).length, 2);
});

test("ignores comments, regex, generic code and protocol or machine attributes", () => {
  const samples = [
    '// <p>Biomni</p>\nconst v = <p>BioAgent</p>;',
    'const r = />Biomni</; const v = <p>BioAgent</p>;',
    'type Wrapper<T> = Biomni<T>; const v = <p>BioAgent</p>;',
    'const result = left > Biomni < right; const v = <p>BioAgent</p>;',
    'const f = <T,>(x: T) => x; const v = <Widget<T> data-tool="bioagent" />;',
    'const v = <div>{/* <p>Biomni</p> */}<p>BioAgent</p></div>;',
    'const v = <p title={"Bio&#71;enius"}>BioAgent</p>;',
    'const v = <p>Bio&amp;#71;enius</p>;',
    'const v = <p>Bio&#10;{"mni"}</p>;',
    'const v = <p>Bio&#32;\n{"mni"}</p>;',
    'const v = <p>{"Bio"}\n&#32;mni</p>;',
  ];
  for (const sample of samples) assert.equal(scan(sample).length, 0, sample);
});

test("compatibility exception is exact and cannot hide other retired copy", () => {
  const path = "src/components/workbench/ResearchRunPane.tsx";
  const valid = 'const v = <button onClick={() => call("biogenius-v1")}>BioAgent</button>;';
  assert.equal(inspectJsx(valid, path).length, 0);
  assert.ok(inspectJsx(valid, "src/components/other.tsx").length, "exception must be path-specific");
  const mixed = 'const v = <button onClick={() => call("biogenius-v1", "support@phylo.bio")}>BioAgent</button>;';
  assert.ok(inspectJsx(mixed, path).length, "an allowed identifier cannot hide a separate violation");
  assert.ok(scan('const v = <a href="/api/ops/biomni/console">BioAgent</a>;').length, "unknown protocol uses require an explicit review");
});

test("fails closed for syntax errors and reports source location", () => {
  assert.throws(() => scan("const v = <p>"), /Cannot parse/);
  const hits = scan("const a = 1;\nconst v = <p>Biomni</p>;");
  assert.equal(hits.length, 1);
  assert.equal(hits[0].line, 2);
  assert.equal(inspectJsx('const v = <p>Biomni</p>;', "src/components/example.jsx").length, 1);
});
