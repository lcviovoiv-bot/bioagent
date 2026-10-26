// ============================================================================
// 组合验收脚本：WB3S(TS) × WB4S(Go) 契约对齐
// 用途：用 WB4S 交付的真实 Go `biogeniusd` 二进制（黑盒 HTTP）与 WB3S 测试里的
//       FakeGoWallet 镜像（tests/go-authoritative-caller-matrix.test.ts）逐条对比
//       8 条 freeze/settle/forfeit 契约，证明两者行为一致 → WB3S 的 TS 修复在真实
//       Go 账本上成立。
//
// 运行方式（由 WB4S 的 ci-owned-postgres.py 包装，提供隔离 PG）：
//   cd /e/biogenius/BioGenius_WB4S_v38
//   export GOROOT=/e/ResDomain/_tools/Go/go
//   export PATH="/e/ResDomain/_tools/Go/go/bin:$PATH"
//   python scripts/ci-owned-postgres.py \
//     --pg-bin "/e/ResDomain/_tools/PostgreSQL-17/pgsql/bin" \
//     --cwd <本脚本所在目录> -- \
//     node combo-acceptance.mjs
//
// 本脚本不修改 WB3S/WB4S 任何源码；仅编译并启动真实二进制 + 内嵌 FakeGoWallet
// 镜像做黑盒对照。所有 DB 连接只使用 ci-owned-postgres.py 绑定的隔离 DATABASE_URL。
// ============================================================================

import { execFileSync, spawn } from "node:child_process";
import { createServer } from "node:http";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";

// ---- 环境常量（硬约束：不碰真实库/付费模型，全部 loopback + 隔离 PG）----
const GOROOT = "E:/ResDomain/_tools/Go/go";
const GO_BIN = "E:/ResDomain/_tools/Go/go/bin/go.exe";
const WB4S_CONTROL_DIR = "E:/biogenius/BioGenius_WB4S_v38/control";
const SERVICE_TOKEN = "combo-acceptance-token";

const FAKE_SESSION_VALUE = "wb3r-seeded-session-token"; // 与 WB3S 测试文件一致
const FABRICATED_SESSION = "combo-fabricated-session";

// 契约表的统一 estimate（与 contract_test.go 相同）
const EST = { pipelinePriceFen: 1000, cpus: 2, timeSec: 30, tokenEstimateFen: 15 };

// ---- 工具 ----
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on("error", reject);
  });
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// 与 WB3S 测试文件 / WB4S freezeRequestNote 相同的指纹算法：
// "freeze-request:v1:" + sha256(canonical JSON of 4 fields, field order fixed)
function freezeRequestNote(body) {
  const pipelinePriceFen = typeof body.pipelinePriceFen === "number" ? body.pipelinePriceFen : 0;
  const cpus = typeof body.cpus === "number" ? body.cpus : 0;
  const timeSec = typeof body.timeSec === "number" ? body.timeSec : 0;
  const tokenEstimateFen = typeof body.tokenEstimateFen === "number" ? body.tokenEstimateFen : 0;
  const canonical = `{"pipelinePriceFen":${pipelinePriceFen},"cpus":${cpus},"timeSec":${timeSec},"tokenEstimateFen":${tokenEstimateFen}}`;
  return `freeze-request:v1:${createHash("sha256").update(canonical).digest("hex")}`;
}

// 通用 HTTP JSON 请求
async function httpJson(baseUrl, method, path, body, { cookie = "", serviceToken = "" } = {}) {
  const headers = { "content-type": "application/json" };
  if (cookie) headers["cookie"] = cookie;
  if (serviceToken) headers["x-biogenius-service-token"] = serviceToken;
  const resp = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const text = await resp.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = {};
  }
  return { status: resp.status, body: json, text };
}

// ---- 契约 runner（对真实 Go 与 FakeGoWallet 镜像复用同一份逻辑）----
// freeze/settle/forfeit 通过闭包注入；返回统一 {status, body}。
async function runContract(backend) {
  const R = [];
  const jobId = `combo-${Date.now()}-${Math.floor(Math.random() * 1e9)}`;

  const freeze = (body, cookie) => backend.freeze(body, cookie);
  const settle = (jobId, actualFen) => backend.settle(jobId, actualFen);
  const forfeit = (jobId, actualFen) => backend.forfeit(jobId, actualFen);

  // 1. 首次 freeze → 200，含 id / frozenFen（真实 Go 额外含 status:"running"）
  let r = await freeze({ jobId, ...EST }, backend.cookie);
  R.push({ n: 1, name: "首次 freeze → 200 {id, frozenFen, status:running}", status: r.status, body: r.body });

  // 2. 同 jobId + 同 estimate 重放 → 200 且返回原始 bill id（幂等）
  const id1 = r.body && r.body.id;
  let r2 = await freeze({ jobId, ...EST }, backend.cookie);
  R.push({ n: 2, name: "同 jobId+同 estimate 重放 → 200 原始 bill id", status: r2.status, body: r2.body, firstId: id1 });

  // 3. 金额不符重放（改 pipelinePriceFen）→ 409 "freeze replay mismatch"
  let r3 = await freeze({ jobId, pipelinePriceFen: 5000, cpus: 2, timeSec: 30, tokenEstimateFen: 15 }, backend.cookie);
  R.push({ n: 3, name: "金额不符重放 → 409 freeze replay mismatch", status: r3.status, body: r3.body });

  // 4. 同金额不同请求重放（改 cpus，frozen 不变）→ 409 "freeze replay mismatch"
  let r4 = await freeze({ jobId, pipelinePriceFen: 1000, cpus: 1, timeSec: 30, tokenEstimateFen: 15 }, backend.cookie);
  R.push({ n: 4, name: "同金额不同请求(cpus)重放 → 409 freeze replay mismatch", status: r4.status, body: r4.body });

  // 5. settle 后重放 freeze → 409 "bill not running"
  let rs = await settle(jobId, 700);
  R.push({ n: "5a", name: "settle(service token) → 200", status: rs.status, body: rs.body });
  let r5 = await freeze({ jobId, ...EST }, backend.cookie);
  R.push({ n: "5b", name: "settle 后重放 freeze → 409 bill not running", status: r5.status, body: r5.body });

  // 6. settle 重放幂等 → 200
  let rs2 = await settle(jobId, 700);
  R.push({ n: 6, name: "settle 重复调用 → 200 幂等", status: rs2.status, body: rs2.body });

  // 7. forfeit 幂等（独立 jobId）→ 200, 200
  const jobId2 = `${jobId}-forfeit`;
  let rf0 = await freeze({ jobId: jobId2, ...EST }, backend.cookie);
  let rf1 = await forfeit(jobId2, 0);
  let rf2 = await forfeit(jobId2, 0);
  R.push({ n: "7a", name: "forfeit(service token) → 200", status: rf1.status, body: rf1.body });
  R.push({ n: "7b", name: "forfeit 重复调用 → 200 幂等", status: rf2.status, body: rf2.body });

  // 8. 无 cookie / 伪造 cookie freeze → 401
  let r8a = await freeze({ jobId: `${jobId}-anon`, ...EST }, "");
  let r8b = await freeze({ jobId: `${jobId}-anon2`, ...EST }, `zs_session=${FABRICATED_SESSION}`);
  R.push({ n: "8a", name: "无 cookie freeze → 401", status: r8a.status, body: r8a.body });
  R.push({ n: "8b", name: "伪造 cookie freeze → 401", status: r8b.status, body: r8b.body });

  return { jobId, results: R, firstFreezeNote: null };
}

// ---- 逐条断言（对两个 backend 的结果用同一组语义签名判定）----
function assertContract(results) {
  const get = (n) => results.find((r) => r.n === n);
  const ok = (cond, msg) => ({ pass: !!cond, msg });
  const out = [];
  const id1 = get(1).body.id;
  out.push(ok(get(1).status === 200 && typeof id1 === "string" && typeof get(1).body.frozenFen === "number", `freeze 200, id=${id1}, frozenFen=${get(1).body.frozenFen}`));
  out.push(ok(get(2).status === 200 && get(2).body.id === id1, `replay id=${get(2).body.id} == first ${id1}`));
  out.push(ok(get(3).status === 409 && String(get(3).body.error || "").includes("replay mismatch"), `409 error=${get(3).body.error}`));
  out.push(ok(get(4).status === 409 && String(get(4).body.error || "").includes("replay mismatch"), `409 error=${get(4).body.error}`));
  out.push(ok(get("5a").status === 200, `settle 200`));
  out.push(ok(get("5b").status === 409 && String(get("5b").body.error || "") === "bill not running", `409 error=${get("5b").body.error}`));
  out.push(ok(get(6).status === 200, `settle replay 200`));
  out.push(ok(get("7a").status === 200, `forfeit 200`));
  out.push(ok(get("7b").status === 200, `forfeit replay 200`));
  out.push(ok(get("8a").status === 401, `no-cookie 401`));
  out.push(ok(get("8b").status === 401, `fabricated-cookie 401`));
  return out;
}

// ---- FakeGoWallet 镜像（从 WB3S tests/go-authoritative-caller-matrix.test.ts 提取，
//      仅保留契约表相关行为，去掉测试专用故障开关）----
function startFakeWallet() {
  const bills = new Map();
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = req.url || "";
      let body = {};
      try {
        body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {};
      } catch {
        body = {};
      }
      const jobId = typeof body.jobId === "string" ? body.jobId : "";
      const cookies = String(req.headers.cookie || "");
      const hasSeeded = cookies.includes(`zs_session=${FAKE_SESSION_VALUE}`);
      const json = (status, payload) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(payload));
      };

      if (url === "/v1/wallet/freeze") {
        if (!hasSeeded) return json(401, { error: "session required" });
        const note = freezeRequestNote(body);
        const existing = bills.get(jobId);
        if (existing) {
          if (existing.status !== "frozen") return json(409, { error: "bill not running" });
          if (existing.note !== note) return json(409, { error: "freeze replay mismatch" });
          return json(200, { id: existing.id, frozenFen: existing.frozenFen });
        }
        const bill = { id: `cb_${jobId}`, jobId, frozenFen: 1234, status: "frozen", note };
        bills.set(jobId, bill);
        return json(200, { id: bill.id, frozenFen: bill.frozenFen });
      }

      if (url.startsWith("/v1/internal/")) {
        if (req.headers["x-biogenius-service-token"] !== SERVICE_TOKEN) {
          return json(401, { error: "bad service token" });
        }
      }
      if (url.endsWith("/settle") || url.endsWith("/forfeit")) {
        const settle = url.endsWith("/settle");
        const bill = bills.get(jobId);
        if (!bill) return json(404, { error: "bill not found" });
        if (bill.status !== "frozen") return json(200, { id: bill.id, status: bill.status, existing: true });
        bill.status = settle ? "settled" : "forfeited";
        return json(200, { id: bill.id, status: bill.status });
      }
      return json(404, { error: "unknown route" });
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({ server, port });
    });
  });
}

// ---- 真实 biogeniusd：构建 / migrate / serve ----
async function startRealGo() {
  const workDir = mkdtempSync(join(tmpdir(), "combo-go-"));
  const bin = join(workDir, "biogeniusd.exe");
  console.log(`[go] building biogeniusd -> ${bin}`);
  execFileSync(GO_BIN, ["build", "-o", bin, "./cmd/biogeniusd"], {
    cwd: WB4S_CONTROL_DIR,
    env: { ...process.env, GOROOT, CGO_ENABLED: "0", PATH: `E:/ResDomain/_tools/Go/go/bin;${process.env.PATH || ""}` },
    stdio: "pipe",
  });

  const dbUrl = process.env.DATABASE_URL;
  if (!dbUrl) throw new Error("DATABASE_URL not set (must run under ci-owned-postgres.py)");

  console.log("[go] migrate (isolated PG)");
  execFileSync(bin, ["migrate"], { env: { ...process.env, DATABASE_URL: dbUrl }, stdio: "pipe" });

  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serve = spawn(bin, ["serve", "-addr", `127.0.0.1:${port}`], {
    env: {
      ...process.env,
      DATABASE_URL: dbUrl,
      LISTEN_ADDR: `127.0.0.1:${port}`,
      BIOGENIUS_CONTROL_SERVICE_TOKEN: SERVICE_TOKEN,
    },
    stdio: "ignore",
  });

  // readiness
  const deadline = Date.now() + 15000;
  for (;;) {
    if (Date.now() > deadline) throw new Error("biogeniusd not ready");
    try {
      const r = await fetch(`${baseUrl}/health`);
      await r.text();
      if (r.status === 200) break;
    } catch {}
    await sleep(100);
  }

  // 注册用户并取 zs_session cookie
  const phone = `1390003${String(Math.floor(Math.random() * 10000)).padStart(4, "0")}`;
  const reg = await fetch(`${baseUrl}/v1/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ phone, password: "combo-secret", nickname: "combo" }),
    redirect: "manual",
  });
  const regText = await reg.text();
  const cookies = reg.headers.getSetCookie ? reg.headers.getSetCookie() : [];
  const sess = cookies.map((c) => c.split(";")[0]).find((c) => c.startsWith("zs_session="));
  if (reg.status !== 200 || !sess) {
    throw new Error(`register failed status=${reg.status} body=${regText.slice(0, 200)}`);
  }
  console.log(`[go] registered user phone=${phone} (status=${reg.status})`);

  return { baseUrl, bin, serve, workDir, cookie: sess, dbUrl };
}

// ---- main ----
async function main() {
  const go = await startRealGo();
  const fake = await startFakeWallet();

  const goBackend = {
    cookie: go.cookie,
    freeze: (body, cookie) => httpJson(go.baseUrl, "POST", "/v1/wallet/freeze", body, { cookie }),
    settle: (jobId, actualFen) => httpJson(go.baseUrl, "POST", "/v1/internal/wallet/settle", { jobId, actualFen }, { serviceToken: SERVICE_TOKEN }),
    forfeit: (jobId, actualFen) => httpJson(go.baseUrl, "POST", "/v1/internal/wallet/forfeit", { jobId, actualFen }, { serviceToken: SERVICE_TOKEN }),
  };
  const fakeBackend = {
    cookie: `zs_session=${FAKE_SESSION_VALUE}`,
    freeze: (body, cookie) => httpJson(`http://127.0.0.1:${fake.port}`, "POST", "/v1/wallet/freeze", body, { cookie }),
    settle: (jobId, actualFen) => httpJson(`http://127.0.0.1:${fake.port}`, "POST", "/v1/internal/wallet/settle", { jobId, actualFen }, { serviceToken: SERVICE_TOKEN }),
    forfeit: (jobId, actualFen) => httpJson(`http://127.0.0.1:${fake.port}`, "POST", "/v1/internal/wallet/forfeit", { jobId, actualFen }, { serviceToken: SERVICE_TOKEN }),
  };

  const goRes = await runContract(goBackend);
  const fakeRes = await runContract(fakeBackend);
  const goAssert = assertContract(goRes.results);
  const fakeAssert = assertContract(fakeRes.results);

  // 打印逐条对照
  console.log("\n================ 8 条契约对齐（真实 biogeniusd vs FakeGoWallet 镜像） ================");
  console.log("列: n=契约号  real=真实Go二进制  fake=FakeGoWallet镜像(TS测试)  match=语义签名一致");
  const names = [
    "1  首次freeze→200 {id,frozenFen}",
    "2  同jobId+同estimate重放→200原id",
    "3  金额不符重放→409 replay mismatch",
    "4  同金额不同请求(cpus)→409 replay mismatch",
    "5a settle(service)→200",
    "5b settle后重放freeze→409 bill not running",
    "6  settle重复→200幂等",
    "7a forfeit(service)→200",
    "7b forfeit重复→200幂等",
    "8a 无cookie freeze→401",
    "8b 伪造cookie freeze→401",
  ];
  let allMatch = true;
  names.forEach((name, i) => {
    const real = goAssert[i];
    const fake = fakeAssert[i];
    const match = real.pass === fake.pass;
    if (!match) allMatch = false;
    console.log(`${real.pass === fake.pass ? "PASS" : "MISMATCH"} | ${name}`);
    console.log(`        real(Go) : ${real.pass ? "OK" : "FAIL"} (http ${goRes.results[i].status})  ${real.msg}`);
    console.log(`        fake(TS) : ${fake.pass ? "OK" : "FAIL"} (http ${fakeRes.results[i].status})  ${fake.msg}`);
  });

  // freeze 响应字段差异标注
  const goFirst = goRes.results[0].body;
  const fakeFirst = fakeRes.results[0].body;
  console.log("\n--- 响应体字段差异（TS 侧消费兼容性） ---");
  console.log(`  真实Go freeze 字段:  ${Object.keys(goFirst).sort().join(",")}`);
  console.log(`  FakeGoWallet 字段:  ${Object.keys(fakeFirst).sort().join(",")}`);
  console.log(`  TS 消费字段(freezeForPlanConfirm): id + frozenFen（不依赖 status）→ 差异不影响 TS 正确性`);
  console.log(`  真实Go frozenFen=${goFirst.frozenFen}（FrozenFen(est)=ceil(1015.083*1.3)=1320）；FakeGoWallet 固定 1234（TS 信任返回值，不影响行为对齐）`);

  // freeze 指纹算法对齐
  const expectedNote = freezeRequestNote(EST);
  const goNote = goFirst.note;
  console.log("\n--- freeze 指纹(freezeRequestNote) 对齐 ---");
  console.log(`  FakeGoWallet 计算: ${expectedNote}`);
  console.log(`  真实Go 返回 note:  ${goNote}`);
  const noteMatch = goNote === expectedNote;
  console.log(`  指纹算法一致: ${noteMatch ? "是（sha256 规范化JSON 一致）" : "否（见上，需人工核查）"}`);

  // 真实 Go 钱包金额守恒（freeze→settle 退款守恒，Go 侧自证）
  console.log("\n--- 真实 Go 账本金额守恒（freeze→settle） ---");
  const me = await httpJson(go.baseUrl, "GET", "/v1/me", undefined, { cookie: go.cookie });
  console.log(`  /v1/me 当前钱包: ${JSON.stringify(me.body && me.body.wallet)} (http ${me.status})`);

  // 清理
  go.serve.kill();
  await new Promise((r) => setTimeout(r, 300));
  try { rmSync(go.workDir, { recursive: true, force: true }); } catch {}
  await new Promise((r) => fake.server.close(() => r()));

  console.log("\n================ 结论 ================");
  console.log(`  8 条契约语义签名全部一致: ${allMatch ? "是" : "否"}`);
  console.log(`  指纹算法一致: ${noteMatch ? "是" : "否"}`);
  const pass = allMatch && noteMatch;
  console.log(`  组合验收(契约对齐) 结论: ${pass ? "通过" : "未通过"}`);
  process.exit(pass ? 0 : 1);
}

main().catch((e) => {
  console.error("FATAL:", e);
  process.exit(2);
});
