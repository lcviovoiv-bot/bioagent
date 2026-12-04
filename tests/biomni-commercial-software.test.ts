/**
 * 商业模式下的软件库过滤：证明 `BIOMNI_COMMERCIAL_MODE` 对软件库（上游
 * `library_content_dict`）和数据湖同一个开关、同一种语义。
 *
 * 上游口径（pin 400c1f3）：
 *   - `biomni/env_desc.py`    library_content_dict 113 项
 *   - `biomni/env_desc_cm.py` library_content_dict 111 项（排除 `PyLabRobot`、`nnunet`）
 *
 * 四类断言对应四件事：关时目录完整、开时只差这 2 条、过滤真的接到检索上
 * （不只是喂给摘要的一个数）、摘要与检索看到同一份目录。
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  biomniSoftwareCatalog,
  resourceIndexSummary,
  retrieveResources,
} from "../src/lib/agent/biomni/resource-retriever";

/** 商业模式关闭（上游默认 `commercial_mode=False`）。 */
const COMMERCIAL_OFF: NodeJS.ProcessEnv = {};
/** 商业模式开启；上游布尔只认小写 true。 */
const COMMERCIAL_ON: NodeJS.ProcessEnv = { BIOMNI_COMMERCIAL_MODE: "true" };

/** 上游 env_desc.py 与 env_desc_cm.py 的软件库差集（2 条）。 */
const UPSTREAM_DIFF = ["PyLabRobot", "nnunet"];

describe("BIOMNI_COMMERCIAL_MODE switches the software catalog", () => {
  it("keeps the full upstream list (113) when commercial mode is off", () => {
    const catalog = biomniSoftwareCatalog(COMMERCIAL_OFF);
    assert.equal(catalog.length, 113);
    // 完整清单里必须还能看到这 2 项，否则「关」等于没关。
    for (const id of UPSTREAM_DIFF) {
      assert.ok(catalog.some((entry) => entry.id === id), `${id} must be listed`);
    }
  });

  it("drops exactly the 2 entries upstream excludes in commercial mode", () => {
    const catalog = biomniSoftwareCatalog(COMMERCIAL_ON);
    assert.equal(catalog.length, 111);
    for (const id of UPSTREAM_DIFF) {
      assert.equal(catalog.some((entry) => entry.id === id), false, `${id} must be excluded`);
    }
    // 商用许可内的软件不能被误删（抽 2 条跨类型核对）。
    for (const id of ["DESeq2", "scanpy"]) {
      assert.ok(catalog.some((entry) => entry.id === id), `${id} must survive`);
    }
  });

  it("matches ids case-sensitively, like the upstream dict keys", () => {
    // 上游键名大小写敏感；过滤集若被小写化就会漏掉 PyLabRobot。
    const catalog = biomniSoftwareCatalog(COMMERCIAL_ON);
    assert.equal(catalog.some((entry) => entry.id.toLowerCase() === "pylabrobot"), false);
  });

  it("does not freeze the full list into a module constant before filtering", () => {
    // 同一进程内连续切 env：两次调用必须给出不同结果（否则说明目录被模块级固化了）。
    assert.equal(biomniSoftwareCatalog(COMMERCIAL_OFF).length, 113);
    assert.equal(biomniSoftwareCatalog(COMMERCIAL_ON).length, 111);
    assert.equal(biomniSoftwareCatalog(COMMERCIAL_OFF).length, 113);
  });
});

describe("commercial mode reaches the retriever, not just a summary number", () => {
  it("hits nnunet as software when commercial mode is off", () => {
    const r = retrieveResources("nnunet", { env: COMMERCIAL_OFF });
    assert.ok(r.software.some((hit) => hit.id === "nnunet"), "nnunet must be retrievable");
  });

  it("never returns nnunet as a software hit when commercial mode is on", () => {
    const r = retrieveResources("nnunet", { env: COMMERCIAL_ON });
    assert.equal(r.software.length, 0);
    assert.equal(r.software.some((hit) => hit.id === "nnunet"), false);
  });

  it("never returns PyLabRobot as a software hit when commercial mode is on", () => {
    // 同一查询在关时能命中 PyLabRobot（说明过滤真的改了结果，而不是这条查询本来就没命中）。
    const off = retrieveResources("liquid handling robot", { env: COMMERCIAL_OFF });
    assert.ok(off.software.some((hit) => hit.id === "PyLabRobot"));

    const on = retrieveResources("liquid handling robot", { env: COMMERCIAL_ON });
    const ids = on.software.map((hit) => hit.id);
    assert.equal(ids.includes("PyLabRobot"), false);
    assert.equal(ids.includes("pylabrobot"), false);
    // 该查询仍能命中别的合规软件，证明不是把整源掐掉。
    assert.ok(on.software.length > 0);
  });

  it("keeps commercial-licensed software retrievable in commercial mode", () => {
    const r = retrieveResources("differential expression deseq2", { env: COMMERCIAL_ON });
    assert.ok(r.software.some((hit) => hit.id === "DESeq2"));
  });
});

describe("resourceIndexSummary reports the effective software count", () => {
  it("reports 113 when commercial mode is off", () => {
    assert.match(resourceIndexSummary(COMMERCIAL_OFF), /软件 113/);
  });

  it("reports 111 when commercial mode is on", () => {
    assert.match(resourceIndexSummary(COMMERCIAL_ON), /软件 111/);
  });
});
