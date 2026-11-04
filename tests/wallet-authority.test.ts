import { test, describe, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { freezeForJob, recharge } from "@/lib/billing/wallet";
import {
  PrismaWalletReadOnlyError,
  assertPrismaWalletWritable,
  prismaWalletIsReadOnly,
  walletAuthority,
  walletAuthorityLabel,
} from "@/lib/control/wallet-authority";

const saved = {
  nodeEnv: process.env.NODE_ENV,
  testMode: process.env.BIOGENIUS_TEST_MODE,
  proxy: process.env.BIOGENIUS_CONTROL_PROXY,
};

function restore() {
  for (const [key, value] of [
    ["NODE_ENV", saved.nodeEnv],
    ["BIOGENIUS_TEST_MODE", saved.testMode],
    ["BIOGENIUS_CONTROL_PROXY", saved.proxy],
  ] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

function production() {
  process.env.NODE_ENV = "production";
  delete process.env.BIOGENIUS_TEST_MODE;
}

function testEnv(proxy: string) {
  process.env.NODE_ENV = "test";
  process.env.BIOGENIUS_TEST_MODE = "1";
  process.env.BIOGENIUS_CONTROL_PROXY = proxy;
}

describe("wallet authority", () => {
  beforeEach(restore);
  afterEach(restore);

  test("生产环境里 BIOGENIUS_CONTROL_PROXY 不再能选到本币账本", () => {
    production();
    for (const value of [undefined, "", "0", "1", "true"]) {
      if (value === undefined) delete process.env.BIOGENIUS_CONTROL_PROXY;
      else process.env.BIOGENIUS_CONTROL_PROXY = value;
      assert.equal(walletAuthority(), "control", `PROXY=${String(value)} 仍然必须走 Go`);
      assert.equal(walletAuthorityLabel(), "control");
      assert.equal(prismaWalletIsReadOnly(), true);
    }
  });

  test("生产环境下 Prisma 钱包写操作 fail-closed", async () => {
    production();
    assert.throws(() => assertPrismaWalletWritable("freezeForJob"), PrismaWalletReadOnlyError);
    assert.throws(() => assertPrismaWalletWritable("freezeForJob"), /prisma_wallet_read_only:freezeForJob/);
    await assert.rejects(
      () => freezeForJob({ userId: "u1", jobId: "j1", pipelinePriceFen: 100, cpus: 1, timeSec: 60 }),
      /prisma_wallet_read_only:freezeForJob/,
    );
    await assert.rejects(() => recharge("u1", 100), /prisma_wallet_read_only:recharge/);
  });

  test("测试夹具仍可选择本币账本，供无法启动控制面的套件使用", () => {
    testEnv("0");
    assert.equal(walletAuthority(), "fixture");
    assert.equal(walletAuthorityLabel(), "local");
    assert.equal(prismaWalletIsReadOnly(), false);
    assert.doesNotThrow(() => assertPrismaWalletWritable("freezeForJob"));
  });

  test("测试内显式开启代理时同样走 Go 且 Prisma 只读", () => {
    testEnv("1");
    assert.equal(walletAuthority(), "control");
    assert.equal(prismaWalletIsReadOnly(), true);
    assert.throws(() => assertPrismaWalletWritable("settleBill"), /prisma_wallet_read_only:settleBill/);
  });
});
describe("local sandbox escape hatch", () => {
  beforeEach(restore);
  afterEach(restore);

  test("默认关闭：生产环境即使设置开关也仍然走 Go", () => {
    production();
    process.env.PAYMENT_ALLOW_SANDBOX_UNDER_CONTROL = "1";
    assert.equal(walletAuthority(), "control");
    assert.equal(prismaWalletIsReadOnly(), true);
  });

  test("开启活体支付时开关失效", () => {
    process.env.NODE_ENV = "development";
    delete process.env.BIOGENIUS_TEST_MODE;
    process.env.LIVE_PAYMENTS = "1";
    process.env.PAYMENT_ALLOW_SANDBOX_UNDER_CONTROL = "1";
    assert.equal(walletAuthority(), "control");
  });

  test("开发环境显式开启后走本币夹具账本，供沙箱下单", () => {
    process.env.NODE_ENV = "development";
    delete process.env.BIOGENIUS_TEST_MODE;
    delete process.env.LIVE_PAYMENTS;
    process.env.PAYMENT_ALLOW_SANDBOX_UNDER_CONTROL = "1";
    assert.equal(walletAuthority(), "fixture");
    assert.equal(walletAuthorityLabel(), "local");
    assert.equal(prismaWalletIsReadOnly(), false);
  });
});