import { describe, it } from "node:test";
import assert from "node:assert/strict";

/**
 * Production gates: catalog SKUs are data-driven and submittable. Called-VCF
 * WGS/WES pass the submit gate. Sandbox money defaults off in production.
 */
describe("production gating", () => {
  it("catalog SKUs stay submittable in production (data-driven local runners)", async () => {
    const { assertPipelineSubmittable, productionComputeWired } = await import("../src/lib/pipelines/catalog");
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "production";
      assert.equal(productionComputeWired("enrichment-v1"), true);
      assert.equal(productionComputeWired("tme-immune-v1"), true);
      assert.equal(productionComputeWired("spatial-neighbors-v1"), true);
      assert.equal(productionComputeWired("scrna-seq-v1"), true);
      assert.ok(assertPipelineSubmittable("enrichment-v1", {}));
      assert.ok(assertPipelineSubmittable("tme-immune-v1", {}));
      assert.ok(assertPipelineSubmittable("spatial-neighbors-v1", {}));
      assert.ok(assertPipelineSubmittable("scrna-seq-v1", {}));
      assert.ok(assertPipelineSubmittable("biogenius-v1", {}));
      assert.ok(assertPipelineSubmittable("plot-agent-v1", {}));
      assert.ok(assertPipelineSubmittable("bulk-rnaseq-fastq-v1", {}));
      assert.equal(assertPipelineSubmittable("wgs-v1", { species: "human" }).id, "wgs-v1");
      assert.equal(assertPipelineSubmittable("wes-v1", { species: "human" }).id, "wes-v1");
      assert.equal(assertPipelineSubmittable("sandbox-96").id, "sandbox-96");
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it("non-production keeps catalog submissions working", async () => {
    const { assertPipelineSubmittable } = await import("../src/lib/pipelines/catalog");
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = "development";
      assert.ok(assertPipelineSubmittable("enrichment-v1", {}));
      assert.ok(assertPipelineSubmittable("tme-immune-v1", {}));
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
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
