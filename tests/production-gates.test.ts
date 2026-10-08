import { describe, it } from "node:test";
import assert from "node:assert/strict";

/**
 * Production-mode fail-closed gates: stub SKUs must never be submittable in
 * production, sandbox money must default off in production, and sandbox-paid
 * recharges must never be invoiceable.
 */
describe("production gating", () => {
  it("stub SKUs are refused in production unless explicitly allowed", async () => {
    const { assertPipelineSubmittable, stubProductionSubmissionAllowed } = await import("../src/lib/pipelines/catalog");
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllow = process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      assert.equal(stubProductionSubmissionAllowed(), false, "production must default to refusing stub SKUs");
      assert.throws(() => assertPipelineSubmittable("enrichment-v1", {}), /暂未开放真实计算/, "stub SKU submission must be refused");
      // Placeholder hybrid SKUs are refused too: their local runner writes
      // constants, so billing them in production was the tme-immune incident.
      assert.throws(() => assertPipelineSubmittable("tme-immune-v1", {}), /暂未开放真实计算/, "unwired hybrid SKU must be refused in production");
      assert.throws(() => assertPipelineSubmittable("spatial-neighbors-v1", {}), /暂未开放真实计算/, "hybrid/ready placeholder must be refused in production");
      // Real / wired SKUs stay submittable in production: local real runners,
      // local FASTQ, and the BioGenius gateway chain (missing credentials fail
      // closed later at confirm via assertExternalDepsConfigured).
      assert.ok(assertPipelineSubmittable("biogenius-v1", {}));
      assert.ok(assertPipelineSubmittable("plot-agent-v1", {}));
      assert.ok(assertPipelineSubmittable("bulk-rnaseq-fastq-v1", {}));
      // Explicit operator opt-in re-enables placeholders.
      process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = "1";
      assert.equal(stubProductionSubmissionAllowed(), true);
      assert.ok(assertPipelineSubmittable("enrichment-v1", {}));
      assert.ok(assertPipelineSubmittable("tme-immune-v1", {}));
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevAllow === undefined) delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      else process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = prevAllow;
    }
  });

  it("stub submissions require explicit opt-in in every environment", async () => {
    const { assertPipelineSubmittable } = await import("../src/lib/pipelines/catalog");
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAllow = process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
    try {
      delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      process.env.NODE_ENV = "development";
      assert.throws(() => assertPipelineSubmittable("enrichment-v1", {}), /暂未开放真实计算/);
      assert.throws(() => assertPipelineSubmittable("tme-immune-v1", {}), /暂未开放真实计算/);
      process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = "1";
      assert.ok(assertPipelineSubmittable("enrichment-v1", {}));
      assert.ok(assertPipelineSubmittable("tme-immune-v1", {}));
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevAllow === undefined) delete process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION;
      else process.env.BIOGENIUS_ALLOW_STUB_PRODUCTION = prevAllow;
    }
  });

  it("sandbox money defaults off in production, on elsewhere", async () => {
    const { sandboxPaymentsEnabled } = await import("../src/lib/payments/orders");
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSandbox = process.env.PAYMENT_SANDBOX;
    try {
      process.env.NODE_ENV = "production";
      delete process.env.PAYMENT_SANDBOX;
      assert.equal(sandboxPaymentsEnabled(), false, "production must not credit wallets from a fake channel by default");
      process.env.PAYMENT_SANDBOX = "1";
      assert.equal(sandboxPaymentsEnabled(), true, "explicit production opt-in is honored");

      delete process.env.PAYMENT_SANDBOX;
      process.env.NODE_ENV = "development";
      assert.equal(sandboxPaymentsEnabled(), true, "non-production keeps the existing default-on behavior");
      process.env.PAYMENT_SANDBOX = "0";
      assert.equal(sandboxPaymentsEnabled(), false);
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSandbox === undefined) delete process.env.PAYMENT_SANDBOX;
      else process.env.PAYMENT_SANDBOX = prevSandbox;
    }
  });

  it("sandbox recharges are not invoiceable in production", async () => {
    const { sandboxInvoicingBlocked } = await import("../src/lib/billing/invoice");
    const prevNodeEnv = process.env.NODE_ENV;
    const prevSandbox = process.env.PAYMENT_SANDBOX;
    try {
      process.env.NODE_ENV = "production";
      process.env.PAYMENT_SANDBOX = "1";
      assert.equal(sandboxInvoicingBlocked(), true, "sandbox-paid money must never become an invoice");
      delete process.env.PAYMENT_SANDBOX;
      assert.equal(sandboxInvoicingBlocked(), false, "real-money production invoicing stays open");
      process.env.NODE_ENV = "test";
      process.env.PAYMENT_SANDBOX = "1";
      assert.equal(sandboxInvoicingBlocked(), false, "dev/test invoicing is unaffected");
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevSandbox === undefined) delete process.env.PAYMENT_SANDBOX;
      else process.env.PAYMENT_SANDBOX = prevSandbox;
    }
  });
});
