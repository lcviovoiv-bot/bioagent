import { test } from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectorsPanel } from "../src/components/workbench/biomni/settings-panels";

function renderConnectors(enterpriseExternalIntegrations: boolean): string {
  return renderToStaticMarkup(
    React.createElement(ConnectorsPanel, { enterpriseExternalIntegrations }),
  );
}

test("the connectors panel renders the enterprise entry only when the switch is on (B6-6)", () => {
  assert.doesNotMatch(renderConnectors(false), /enterprise-external-integrations/);
  assert.match(renderConnectors(true), /enterprise-external-integrations/);
});
