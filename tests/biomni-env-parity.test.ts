/**
 * biomni_env 整抄的**漂移闸门**。
 *
 * ⚠️ 本测试对文件内容敏感。改动后若见
 *    `ERROR: Invalid assignment target`（如 `biomni-env-parity.test.ts:337:33`）
 *    但源码该行看起来完全正常，先清 tsx 转换缓存再跑：
 *      rm -rf /tmp/tsx-$USER         （Linux/macOS）
 *      rd /s /q %TEMP%\tsx-*         （Windows cmd）
 *    根因是 tsx 的磁盘转换缓存键没随文件内容失效，`--test` 子进程会加载到改之前的
 *    旧转换结果，于是报出一行早已不存在的语法错。清缓存后即恢复。
 *    自检办法：不走 `--test` 直接 `tsx tests/biomni-env-parity.test.ts` 通常是通的。
 *
 * 背景：环境层此前的做法是"不整抄"——`deploy/sc-spatial-tme/environment-sc-base.yml`
 * 用版本范围（`numpy>=1.26,<2.2`）近似上游，实测口径与上游 `fixed_env.yml` 的精确 pin
 * 无从对照。现在 `deploy/biomni-env/` 是上游 `biomni_env/` 的**文件级原样搬运**，
 * 本测试就是这条承诺的唯一执行点：任何人手改一行 pin、放宽一条版本、重排 channel，
 * 或者把 CLI 的 `binary_path` 改掉，都会在这里红。
 *
 * 五组断言对应五件事：
 *   1. 文件是逐字节复制（不是"改写后声称等价"）；
 *   2. `SHA256SUMS` 与仓库内文件、与上游同路径文件三方一致；
 *   3. `fixed_env.yml` 的 711 条精确 pin 与上游集合相等、0 drift，且两种 pin 语法
 *      （conda `pkg=ver` / pip `pkg==ver`）的条数分布也一致；
 *   4. 7 个 CLI 一条不少、逐条字段一致，且每条都有显式的环境归属与边界说明；
 *   5. `r_packages.yml` 的 R 依赖集合与版本约束原样保留。
 *
 * 断言粒度刻意贴现有 `tests/biomni-commercial-software.test.ts`：先证"集合/条数对"，
 * 再证"关键值逐条对"，最后证"接到运行时上的是同一份数据"。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import {
  BIOMNI_CLI_TOOL_COUNT,
  biomniCliToolSource,
  biomniCliTools,
  cliToolById,
  cliToolByName,
  cliToolsForEnv,
  cliVersionProbe,
} from "../src/lib/agent/biomni/env-cli-tools";
import { pipelineRuntimeCliTools, runtimeEnvCliTools } from "../src/lib/pipelines/catalog";
import type { RuntimeEnvName } from "../src/lib/pipelines/catalog";

const VENDORED_DIR = new URL("../deploy/biomni-env/", import.meta.url);
const UPSTREAM_DIR = new URL("../upstream/biomni/biomni_env/", import.meta.url);

/** 上游 `biomni_env/` 里被整抄的全部文件（含脚本，只入库不执行）。 */
const VENDORED_FILES = [
  "fixed_env.yml",
  "environment.yml",
  "bio_env.yml",
  "bio_env_py310.yml",
  "r_packages.yml",
  "cli_tools_config.json",
  "setup.sh",
  "install_cli_tools.sh",
  "install_r_packages.R",
  "new_software_v008.sh",
] as const;

/** 5 个 conda env 定义 —— `SHA256SUMS` 必须逐个覆盖。 */
const ENV_FILES = [
  "fixed_env.yml",
  "environment.yml",
  "bio_env.yml",
  "bio_env_py310.yml",
  "r_packages.yml",
] as const;

/**
 * 上游 `fixed_env.yml` 的实测口径（含缩进分段）：
 *   - conda 段 235 个包，235 条精确 pin（全部 `pkg=ver`，无范围）；
 *   - pip 段 479 个包，476 条 `==` 精确 pin + 3 条有意不钉；
 *   - 合计 714 个包 / 711 条精确 pin。
 *
 * 注意"239"是**只看 conda 段**的错误口径：235 pin + 3 条 channel + 1 条 `pip:` 键
 * 恰好都在同一缩进层级上。本测试用缩进分段解析，不使用那个数。
 */
const UPSTREAM_PIN_COUNT = 711;
const UPSTREAM_CONDA_PIN_COUNT = 235;
const UPSTREAM_CONDA_PKG_COUNT = 235;
const UPSTREAM_PIP_PIN_COUNT = 476;
const UPSTREAM_PIP_PKG_COUNT = 479;
const UPSTREAM_PKG_COUNT = 714;

/**
 * 上游**有意**不钉版本的 pip 包：boto 三件套互相约束版本，锁死任意一个都会让另外两个
 * 解不出可用组合。给它们补 `==` 不是"整齐"，是偏离上游。
 */
const DELIBERATELY_UNPINNED = ["aiobotocore", "boto3", "botocore"] as const;

/** 本仓库统一引用的上游 pin，与工具矩阵 / 软件库 / 数据湖同一口径。 */
const UPSTREAM_SHA = "400c1f366b96a35ca253e13c9b06c5076af41d65";
/** 本 checkout 里 `upstream/biomni` 的实际快照 sha（re-sync 未改动 biomni_env/）。 */
const SNAPSHOT_SHA = "77488682d7f687486742a19f5177a1ea37cfb698";

function readRaw(dir: URL, name: string): Buffer {
  return readFileSync(new URL(name, dir));
}

/** 文本比较一律先归一化换行，避免 Windows checkout 的 CRLF 造成假红。 */
function readText(dir: URL, name: string): string {
  return readRaw(dir, name).toString("utf8").replaceAll("\r\n", "\n");
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

interface Pin {
  name: string;
  /** conda 用 `=`，pip 用 `==` —— 两种语法不能混为一谈。 */
  sep: "=" | "==";
  version: string;
  /** 归一化后的 pin 表达式，用于集合比较。 */
  token: string;
}

/**
 * `fixed_env.yml` 的**分段**解析结果。
 *
 * 必须分段，不能全文件一把 grep：conda 段与 pip 段用的是两种 pin 语法（`=` vs `==`），
 * 而 channels 行（`- bioconda`）和 `- pip:` 这个子块键也在同一缩进层级上。只按
 * `^\s+- ` 数行会同时把 channel、`pip:` 键、pip 条目算进 conda 段，得出"239"这种
 * 只覆盖 conda 段的口径 —— 真实的包数是 235 + 479 = 714，精确 pin 是 235 + 476 = 711。
 */
interface FixedEnv {
  name: string;
  channels: string[];
  /** conda 段的精确 pin（`pkg=ver`）。 */
  condaPinned: Pin[];
  /** conda 段里没有精确 pin 的条目（上游此处为 0 条）。 */
  condaUnpinned: string[];
  /** pip 段的精确 pin（`pkg==ver`）。 */
  pipPinned: Pin[];
  /** pip 段里上游**有意**不钉版本的条目（boto 三件套）。 */
  pipUnpinned: string[];
}

/** 单条依赖的精确 pin 形态：`name` + `=`/`==` + 版本，且版本后直接是行尾。 */
const PIN_LINE = /^([A-Za-z0-9_.+-]+)(==|=)([^\s=#]+)$/;
/** 依赖条目行：`<缩进>- <内容>`。 */
const DEP_ITEM_LINE = /^([ ]+)-[ ]+(.+)$/;

/**
 * 按缩进层级分段解析 `fixed_env.yml`。
 *
 * 归属规则：
 *   - `channels:` 之后、`dependencies:` 之前 → channel；
 *   - `dependencies:` 之后、与 `- pip:` 同缩进的条目 → conda 段；
 *   - 缩进**深于** `- pip:` 的条目 → pip 段。
 * 任何其它顶层键（`name:` 之外的 `^\S` 行）都会关闭当前块，避免把下一个顶层块的内容
 * 误算进 dependencies。
 */
function parseFixedEnv(text: string): FixedEnv {
  const result: FixedEnv = {
    name: "",
    channels: [],
    condaPinned: [],
    condaUnpinned: [],
    pipPinned: [],
    pipUnpinned: [],
  };
  let inChannels = false;
  let inDependencies = false;
  // `- pip:` 这一子块键的缩进；-1 表示尚未遇到 pip 子块。
  let pipItemIndent = -1;

  for (const raw of text.split("\n")) {
    const line = raw.replace(/\s+$/, "");
    if (!line) continue;

    if (/^name:/.test(line)) {
      result.name = line.slice("name:".length).trim();
      inChannels = false;
      inDependencies = false;
      continue;
    }
    if (/^channels:\s*$/.test(line)) {
      inChannels = true;
      inDependencies = false;
      continue;
    }
    if (/^dependencies:\s*$/.test(line)) {
      inChannels = false;
      inDependencies = true;
      continue;
    }
    // 其它顶层键：关闭所有块，防止跨块串味。
    if (/^\S/.test(line)) {
      inChannels = false;
      inDependencies = false;
      continue;
    }

    const item = DEP_ITEM_LINE.exec(raw);
    if (!item) continue;
    const indent = item[1].length;
    const content = item[2].trim();

    if (inChannels) {
      result.channels.push(content);
      continue;
    }
    if (!inDependencies) continue;

    if (content === "pip:") {
      pipItemIndent = indent;
      continue;
    }

    const pin = PIN_LINE.exec(content);
    const pinned: Pin | undefined = pin
      ? { name: pin[1], sep: pin[2] as "=" | "==", version: pin[3], token: `${pin[1]}${pin[2]}${pin[3]}` }
      : undefined;
    const inPipSection = pipItemIndent >= 0 && indent > pipItemIndent;

    if (inPipSection) {
      if (pinned) result.pipPinned.push(pinned);
      else result.pipUnpinned.push(content);
    } else {
      if (pinned) result.condaPinned.push(pinned);
      else result.condaUnpinned.push(content);
    }
  }

  return result;
}

/** 全部精确 pin（conda + pip），用于与上游做集合 / 多重集合比较。 */
function parsePins(text: string): Pin[] {
  const parsed = parseFixedEnv(text);
  return [...parsed.condaPinned, ...parsed.pipPinned];
}

/**
 * 抽取 `dependencies:` 块里的依赖表达式（保留原样，含 `>=` 这类约束符）。
 *
 * 用于 `r_packages.yml`：`r-base>=4.4` 不是精确 pin，但它的**约束原文**必须保留 ——
 * 改成 `>=4.3` 或 `4.4.*` 同样是对上游的偏离。
 */
function parseDependencyExpressions(text: string): string[] {
  const out: string[] = [];
  let inDependencies = false;
  for (const raw of text.split("\n")) {
    if (/^dependencies:\s*$/.test(raw)) {
      inDependencies = true;
      continue;
    }
    if (!inDependencies) continue;
    const match = /^[ \t]+-[ \t]+(.+?)[ \t]*$/.exec(raw);
    if (!match) continue;
    const value = match[1];
    if (value.startsWith("#")) continue;
    out.push(value);
  }
  return out;
}

/** 解析 `SHA256SUMS`（GNU 格式：`<hex>  <file>` 或 `<hex> *<file>`）。 */
function parseShasums(text: string): Map<string, string> {
  const entries = new Map<string, string>();
  for (const raw of text.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (!line.trim()) continue;
    const match = /^([0-9a-f]{64})\s+[* ]?(.+)$/.exec(line);
    if (!match) continue;
    entries.set(match[2].trim(), match[1]);
  }
  return entries;
}

function sorted(values: Iterable<string>): string[] {
  return [...values].sort();
}

describe("deploy/biomni-env is a byte-exact copy of upstream biomni_env", () => {
  it("vendors every upstream env-definition file, with none left behind", () => {
    for (const name of VENDORED_FILES) {
      assert.ok(
        existsSync(new URL(name, VENDORED_DIR)),
        `${name} must be vendored in deploy/biomni-env/`,
      );
      assert.ok(
        existsSync(new URL(name, UPSTREAM_DIR)),
        `${name} must exist upstream — a missing upstream file means the pin drifted`,
      );
    }
  });

  it("keeps each vendored file byte-identical to its upstream counterpart", () => {
    // 逐字节相等是"整抄"的定义。任何"用脚本改写再声称等价"都会在这里暴露：
    // 归一化过的 YAML 顺序、放宽的版本范围、被 trim 的注释，sha256 全变。
    for (const name of VENDORED_FILES) {
      assert.equal(
        sha256(readRaw(VENDORED_DIR, name)),
        sha256(readRaw(UPSTREAM_DIR, name)),
        `${name} must be byte-identical to upstream/biomni/biomni_env/${name}`,
      );
    }
  });

  it("lists all 5 conda env definitions in SHA256SUMS with the upstream hashes", () => {
    const shasums = parseShasums(readText(VENDORED_DIR, "SHA256SUMS"));
    assert.equal(shasums.size, VENDORED_FILES.length, "SHA256SUMS must cover every vendored file");

    for (const name of ENV_FILES) {
      const recorded = shasums.get(name);
      assert.ok(recorded, `${name} must be listed in SHA256SUMS`);
      // 三方一致：SHA256SUMS 里记的 == 仓库内该文件 == 上游同路径文件。
      assert.equal(recorded, sha256(readRaw(VENDORED_DIR, name)), `${name} must match SHA256SUMS`);
      assert.equal(
        recorded,
        sha256(readRaw(UPSTREAM_DIR, name)),
        `${name} hash in SHA256SUMS must equal the upstream file hash`,
      );
    }
  });

  it("records both the upstream pin and the snapshot sha in the README", () => {
    const readme = readText(VENDORED_DIR, "README.md");
    assert.match(readme, new RegExp(UPSTREAM_SHA), "README must cite the upstream pin");
    assert.match(readme, new RegExp(SNAPSHOT_SHA), "README must cite the local snapshot sha");
  });

  it("states the >10h / >=30GB resource expectation instead of a rosy estimate", () => {
    const readme = readText(VENDORED_DIR, "README.md");
    assert.match(readme, />\s*10\s*小时|>\s*10\s*h/i, "README must state the >10h setup cost");
    assert.match(readme, /30\s*GB/i, "README must state the >=30GB disk requirement");
  });
});

describe("fixed_env.yml keeps all 711 exact pins across 714 packages, zero drift", () => {
  const vendored = readText(VENDORED_DIR, "fixed_env.yml");
  const upstream = readText(UPSTREAM_DIR, "fixed_env.yml");
  const parsed = parseFixedEnv(vendored);

  it("parses 235 conda packages, all 235 exactly pinned with `=`, none with a range", () => {
    assert.equal(parsed.condaPinned.length, UPSTREAM_CONDA_PKG_COUNT, "conda package count");
    assert.equal(parsed.condaPinned.length, UPSTREAM_CONDA_PIN_COUNT, "every conda package is pinned");
    // 上游 conda 段 235/235 全钉，一条范围都没有。出现 `>=` / `<` 就是被"放宽"了。
    assert.deepEqual(parsed.condaUnpinned, [], "no unpinned conda entry is allowed upstream");
    for (const pin of parsed.condaPinned) {
      assert.equal(pin.sep, "=", `${pin.token} must use conda single-equals syntax`);
      assert.equal(/[<>]/.test(pin.version), false, `${pin.token} must not carry a range operator`);
    }
  });

  it("parses 479 pip packages, of which 476 are `==` pinned", () => {
    const pipPkgs = parsed.pipPinned.length + parsed.pipUnpinned.length;
    assert.equal(pipPkgs, UPSTREAM_PIP_PKG_COUNT, "pip package count (476 pinned + 3 unpinned)");
    assert.equal(parsed.pipPinned.length, UPSTREAM_PIP_PIN_COUNT, "pip pinned count");
    assert.equal(parsed.pipUnpinned.length, 3, "exactly 3 pip packages stay unpinned");
    for (const pin of parsed.pipPinned) {
      assert.equal(pin.sep, "==", `${pin.token} must use pip double-equals syntax`);
    }
  });

  it("leaves exactly aiobotocore / boto3 / botocore unpinned, as upstream intends", () => {
    // 这 3 条是上游的有意留白（boto 三件套互相约束版本）。补 `==` 是偏离，不是改进。
    assert.deepEqual(sorted(parsed.pipUnpinned), sorted(DELIBERATELY_UNPINNED));
    for (const name of DELIBERATELY_UNPINNED) {
      assert.equal(
        parsed.pipPinned.some((pin) => pin.name === name),
        false,
        `${name} must stay unpinned — pinning it breaks the boto version triangle`,
      );
    }
  });

  it("totals 714 packages and 711 exact pins", () => {
    const totalPkgs = parsed.condaPinned.length + parsed.condaUnpinned.length + parsed.pipPinned.length + parsed.pipUnpinned.length;
    assert.equal(totalPkgs, UPSTREAM_PKG_COUNT);
    assert.equal(parsePins(vendored).length, UPSTREAM_PIN_COUNT);
    // 714 - 711 = 3：差额必须正好是那 3 条有意不钉的包，不能多也不能少。
    assert.equal(totalPkgs - parsePins(vendored).length, DELIBERATELY_UNPINNED.length);
  });

  it("has the same pin set as upstream (0 drift)", () => {
    const vendoredPins = new Set(parsePins(vendored).map((pin) => pin.token));
    const upstreamPins = new Set(parsePins(upstream).map((pin) => pin.token));

    const missing = [...upstreamPins].filter((token) => !vendoredPins.has(token));
    const extra = [...vendoredPins].filter((token) => !upstreamPins.has(token));
    const drift = missing.length + extra.length;

    assert.deepEqual(
      { drift, missing, extra },
      { drift: 0, missing: [], extra: [] },
      "vendored pins must equal the upstream pin set, with no additions and no removals",
    );
    assert.deepEqual(sorted(vendoredPins), sorted(upstreamPins));
  });

  it("keeps the multiset of pins equal, not just the set", () => {
    // 集合相等还不够：如果同一个包被写了两次不同版本，集合会吞掉重复。这里比多重集合。
    assert.deepEqual(sorted(parsePins(vendored).map((pin) => pin.token)), sorted(parsePins(upstream).map((pin) => pin.token)));
  });

  it("keeps both pin syntaxes in the upstream proportion (235 conda =, 476 pip ==)", () => {
    const pins = parsePins(vendored);
    const conda = pins.filter((pin) => pin.sep === "=").length;
    const pip = pins.filter((pin) => pin.sep === "==").length;
    // 把 `pkg==1.0` 改写成 conda 的 `pkg=1.0` 会让 conda 解析出不同的东西，
    // 所以两种语法各多少条必须与上游一致。
    assert.equal(conda, UPSTREAM_CONDA_PIN_COUNT);
    assert.equal(pip, UPSTREAM_PIP_PIN_COUNT);
    assert.equal(conda + pip, UPSTREAM_PIN_COUNT);
  });

  it("keeps the upstream env name and channel order (bioconda / conda-forge / defaults)", () => {
    // conda solver 的优先级就是 channels 的顺序：把 defaults 提到最前会解出不同的 build。
    assert.equal(parsed.name, "biomni_e1");
    assert.deepEqual(parsed.channels, ["bioconda", "conda-forge", "defaults"]);
    assert.deepEqual(
      vendored.split("\n").slice(0, 6),
      upstream.split("\n").slice(0, 6),
      "the first 6 lines must match upstream verbatim",
    );
  });
});

describe("fixed_env.yml is the REDUCED env — R and the 7 CLI binaries come from elsewhere", () => {
  const parsed = parseFixedEnv(readText(VENDORED_DIR, "fixed_env.yml"));
  const allNames = new Set([...parsed.condaPinned, ...parsed.pipPinned].map((pin) => pin.name));

  it("carries no R package at all — R is installed by r_packages.yml / install_r_packages.R", () => {
    // 上游 README 说 fixed_env.yml 是 "reduced conda environment without R"。
    // 这条断言是给运维看的：建完 fixed_env.yml **不等于** R 可用。
    const rPkgs = [...allNames].filter((name) => /^r-/.test(name));
    assert.deepEqual(rPkgs, [], "fixed_env.yml must not contain any r-* package");
  });

  it("carries none of the 7 CLI binaries that install_cli_tools.sh provides", () => {
    // 7 个 CLI 是 install_cli_tools.sh 下载到 home/bin 的，不是 conda 包。
    for (const name of ["plink2", "gcta64", "iqtree2", "iqtree", "fasttree", "muscle", "homer"]) {
      assert.equal(allNames.has(name), false, `${name} must not be a fixed_env.yml package`);
    }
  });

  it("DOES still carry conda bwa/blast/samtools — the honest exception to 'no CLI tools'", () => {
    // 这是最容易被误述的一条：上游"without CLI tools"指的是 cli_tools_config.json 里
    // 那 7 个**自建二进制**，而 conda 生态的 bwa/blast/samtools 是钉在 fixed_env.yml 里的。
    // 所以不能说"fixed_env 里没有 bwa"——它有 conda bwa，只是没有 install_cli_tools.sh
    // 那份从源码 build 的 bwa。测试锁住这个真相，防止 README 说过头。
    assert.ok(allNames.has("bwa"), "conda bwa=0.7.19 IS pinned in fixed_env.yml");
    assert.ok(allNames.has("blast"), "conda blast IS pinned in fixed_env.yml");
    assert.ok(allNames.has("samtools"), "conda samtools IS pinned in fixed_env.yml");
    assert.equal(parsed.condaPinned.find((pin) => pin.name === "bwa")?.version, "0.7.19");
  });
});

describe("the 7 upstream CLI tools have an explicit env owner", () => {
  const upstreamConfig = JSON.parse(readText(UPSTREAM_DIR, "cli_tools_config.json")) as {
    tools: {
      name: string;
      function_name: string;
      description: string;
      website: string;
      downloads: Record<string, string>;
      binary_path: string;
      version_command: string;
    }[];
  };
  const tools = biomniCliTools();

  it("vendors exactly 7 tools, one per upstream entry", () => {
    assert.equal(BIOMNI_CLI_TOOL_COUNT, 7);
    assert.equal(tools.length, 7);
    assert.equal(upstreamConfig.tools.length, 7);
  });

  it("has an id set that maps 1:1 onto the upstream display names", () => {
    // 上游没有 id，id 是平台侧派生的 slug；因此要证的是"名字集合相等"+"id 唯一"+"id↔name 双射"。
    const ids = tools.map((tool) => tool.id);
    assert.equal(new Set(ids).size, 7, "ids must be unique");

    const upstreamNames = upstreamConfig.tools.map((tool) => tool.name);
    assert.deepEqual(sorted(tools.map((tool) => tool.name)), sorted(upstreamNames));
    assert.deepEqual(
      sorted([
        "plink2",
        "iqtree",
        "gcta",
        "bwa",
        "fasttree",
        "muscle",
        "homer",
      ]),
      sorted(ids),
      "the derived slug set must stay stable — changing an id breaks callers",
    );

    for (const tool of tools) {
      assert.equal(cliToolById(tool.id)?.name, tool.name, `id ${tool.id} must resolve to ${tool.name}`);
      assert.equal(cliToolByName(tool.name)?.id, tool.id, `name ${tool.name} must resolve back to ${tool.id}`);
    }
  });

  it("keeps binary_path and version_command identical, per tool", () => {
    for (const upstreamTool of upstreamConfig.tools) {
      const ours = cliToolByName(upstreamTool.name);
      assert.ok(ours, `${upstreamTool.name} must be present`);
      // 空串也是有效值（GCTA / BWA 上游就没有版本命令），不能被"补"成 --version。
      assert.equal(ours.binaryPath, upstreamTool.binary_path, `${upstreamTool.name} binary_path`);
      assert.equal(ours.versionCommand, upstreamTool.version_command, `${upstreamTool.name} version_command`);
      assert.equal(ours.functionName, upstreamTool.function_name, `${upstreamTool.name} function_name`);
      assert.equal(ours.description, upstreamTool.description, `${upstreamTool.name} description`);
      assert.equal(ours.website, upstreamTool.website, `${upstreamTool.name} website`);
    }
  });

  it("keeps the upstream download URLs per platform, including the MUSCLE gap", () => {
    for (const upstreamTool of upstreamConfig.tools) {
      const ours = cliToolByName(upstreamTool.name);
      assert.ok(ours, `${upstreamTool.name} must be present`);
      assert.deepEqual(
        ours.downloads,
        upstreamTool.downloads,
        `${upstreamTool.name} downloads must not be "improved" (no invented macos_intel for MUSCLE)`,
      );
    }
    // 上游 MUSCLE 只有 linux + macos_arm64 —— 缺口要留着，并写进边界说明。
    assert.equal(cliToolByName("MUSCLE")?.downloads.macos_intel, undefined);
    assert.match(cliToolByName("MUSCLE")?.runtimeNotes ?? "", /macos_intel/);
  });

  it("gives every tool a declared runtime env and a non-empty boundary note", () => {
    for (const tool of tools) {
      assert.equal(tool.runtimeEnv, "ngs-cli", `${tool.name} declared runtime env`);
      assert.equal(tool.installedBy, "env-biomni", `${tool.name} install location`);
      assert.ok(tool.runtimeNotes.trim().length > 20, `${tool.name} must carry real runtime notes`);
    }
    // BWA 是"声明归属 ngs-cli 但镜像里没有"的典型，边界必须写清楚。
    assert.match(cliToolByName("BWA")?.runtimeNotes ?? "", /不在这里跑 BWA\/GATK|不跑 BWA\/GATK/);
  });

  it("serves both env queries with all 7, and no sc-* env with any", () => {
    assert.equal(cliToolsForEnv("ngs-cli").length, 7);
    assert.equal(cliToolsForEnv("env-biomni").length, 7);

    for (const env of ["sc-base", "sc-r", "spatial-r", "local"] as const) {
      assert.deepEqual(runtimeEnvCliTools(env), [], `${env} carries no upstream CLI tools`);
    }
    assert.equal(runtimeEnvCliTools("ngs-cli").length, 7);
    assert.equal(runtimeEnvCliTools("env-biomni").length, 7);
  });

  it("records provenance that equals the vendored cli_tools_config.json sha256", () => {
    const source = biomniCliToolSource();
    assert.equal(source.sha, UPSTREAM_SHA);
    assert.equal(source.snapshotSha, SNAPSHOT_SHA);
    assert.equal(source.file, "biomni_env/cli_tools_config.json");
    assert.equal(source.vendored, "deploy/biomni-env/cli_tools_config.json");
    // provenance 的 sha256 必须与 SHA256SUMS 里同一行一致，否则溯源是假的。
    const shasums = parseShasums(readText(VENDORED_DIR, "SHA256SUMS"));
    assert.equal(source.sha256, shasums.get("cli_tools_config.json"));
    assert.equal(source.sha256, sha256(readRaw(VENDORED_DIR, "cli_tools_config.json")));
    assert.equal(source.sha256, sha256(readRaw(UPSTREAM_DIR, "cli_tools_config.json")));
  });

  it("separates shell-shaped version commands from plain argv and from none", () => {
    // FastTree 的 `-help | head -n 2` 只能交 shell；split(" ") 会把它拆成参数。
    const fasttree = cliToolByName("FastTree");
    assert.ok(fasttree);
    const fasttreeProbe = cliVersionProbe(fasttree);
    assert.equal(fasttreeProbe.mode, "shell");
    assert.ok(fasttreeProbe.mode === "shell" && fasttreeProbe.command === "FastTree -help | head -n 2");

    const plink = cliToolByName("PLINK 2.0");
    assert.ok(plink);
    assert.deepEqual(cliVersionProbe(plink), { mode: "spawn", argv: ["--version"] });

    // GCTA / BWA 上游没有版本命令：不能编一个出来。
    const gcta = cliToolByName("GCTA");
    assert.ok(gcta);
    assert.deepEqual(cliVersionProbe(gcta), { mode: "none" });
  });
});

describe("catalog layer routes the CLI tools onto their runtime env", () => {
  it("exposes the tool set only for the two Biomni envs", () => {
    const ngs = runtimeEnvCliTools("ngs-cli");
    assert.equal(ngs.length, 7);
    assert.deepEqual(sorted(ngs.map((tool) => tool.id)), sorted(biomniCliTools().map((tool) => tool.id)));

    for (const env of ["sc-base", "sc-r", "spatial-r", "local"] as RuntimeEnvName[]) {
      assert.equal(runtimeEnvCliTools(env).length, 0, `${env} must stay bare`);
    }
  });

  it("resolves a SKU's CLI tools from its runtimeEnv, and dedupes multi-env SKUs", () => {
    // bulk-rnaseq-fastq-v1 的 runtimeEnv 是 ngs-cli（见 analysis-chain.ts）。
    assert.equal(pipelineRuntimeCliTools("bulk-rnaseq-fastq-v1").length, 7);
    // bulk-rnaseq-v1 是 local，没有上游 CLI 归属。
    assert.equal(pipelineRuntimeCliTools("bulk-rnaseq-v1").length, 0);
  });
});

describe("r_packages.yml keeps the upstream R dependency set", () => {
  it("has the same dependency expressions as upstream", () => {
    const vendored = parseDependencyExpressions(readText(VENDORED_DIR, "r_packages.yml"));
    const upstream = parseDependencyExpressions(readText(UPSTREAM_DIR, "r_packages.yml"));
    assert.deepEqual(sorted(vendored), sorted(upstream));
    assert.deepEqual(sorted(vendored), sorted(["r-essentials", "r-base>=4.4"]));
  });

  it("keeps the r-base>=4.4 constraint verbatim instead of widening it", () => {
    const vendored = parseDependencyExpressions(readText(VENDORED_DIR, "r_packages.yml"));
    assert.ok(
      vendored.includes("r-base>=4.4"),
      "a widened r-base range (e.g. >=4.3) is a silent drift from upstream",
    );
  });

  it("keeps the upstream env name and channel order", () => {
    const head = readText(VENDORED_DIR, "r_packages.yml").split("\n").slice(0, 6);
    assert.equal(head[0], "name: biomni_e1");
    assert.deepEqual(head.slice(1, 5), ["channels:", "  - conda-forge", "  - defaults", "dependencies:"]);
    assert.deepEqual(
      head,
      readText(UPSTREAM_DIR, "r_packages.yml").split("\n").slice(0, 6),
      "first 6 lines must match upstream verbatim",
    );
  });
});
