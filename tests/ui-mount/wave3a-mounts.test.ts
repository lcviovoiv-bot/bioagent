import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { ModelSelector } from "../../src/components/workbench/ModelSelector";
import { DictationComposerLayer } from "../../src/components/workbench/DictationComposerLayer";
import { MoleculePreview } from "../../src/components/workbench/MoleculePreview";
import { useSwarmPolling } from "../../src/components/swarm/use-swarm-polling";
import { ConnectorsMcpPanel } from "../../src/components/settings/ConnectorsMcpPanel";
import { OrgAdminPanel } from "../../src/components/settings/OrgAdminPanel";
import { OrgChangelogBell } from "../../src/components/settings/OrgChangelogBell";
import { OrgPreferencesPanel } from "../../src/components/settings/OrgPreferencesPanel";
import { OrgPrivacyPanel } from "../../src/components/settings/OrgPrivacyPanel";
import {
  shouldPromptSwarmUpgrade,
  upgradeHref,
  upgradeIntent,
  upgradeTrackEvent,
} from "../../src/components/billing/upgrade-entry";

import {
  modelProfileToTier,
  modelTierToProfile,
} from "../../src/components/workbench/biomni/task/TaskComposer";
import {
  extractSmilesFromText,
  FilePreview,
  isMoleculePreviewFileName,
} from "../../src/components/workbench/biomni/FilePreview";
import { parseClientRuntimeFlags } from "../../src/components/workbench/biomni/runtime-flags";
import { quotaUpgradeEntryPoint } from "../../src/components/workbench/biomni/task/QuotaBanner";
import {
  ConnectorsPanel,
  PersonalizationPanel,
  PrivacyPanel,
} from "../../src/components/workbench/biomni/settings-panels";
import { ChatTopbar } from "../../src/components/workbench/biomni/shell";

function readSource(relPath: string): string {
  return readFileSync(new URL(`../../${relPath}`, import.meta.url), "utf8");
}

function renderWithI18n(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(node);
}

test("all 10 Wave 3A target components/modules resolve with valid exports", () => {
  assert.equal(typeof ModelSelector, "function");
  assert.equal(typeof DictationComposerLayer, "function");
  assert.equal(typeof MoleculePreview, "function");
  assert.equal(typeof useSwarmPolling, "function");
  assert.equal(typeof ConnectorsMcpPanel, "function");
  assert.equal(typeof OrgAdminPanel, "function");
  assert.equal(typeof OrgChangelogBell, "function");
  assert.equal(typeof OrgPreferencesPanel, "function");
  assert.equal(typeof OrgPrivacyPanel, "function");
  assert.equal(typeof upgradeIntent, "function");
});

test("1. ModelSelector is mounted in TaskComposer & NewTaskView and respects tri-state flag", () => {
  const taskComposer = readSource("src/components/workbench/biomni/task/TaskComposer.tsx");
  const newTaskView = readSource("src/components/workbench/biomni/NewTaskView.tsx");
  assert.match(taskComposer, /from "@\/components\/workbench\/ModelSelector"/);
  assert.match(taskComposer, /<ModelSelector\b/);
  assert.match(newTaskView, /from "@\/components\/workbench\/ModelSelector"/);
  assert.match(newTaskView, /<ModelSelector\b/);

  // Tri-state rendering contract
  assert.equal(renderToStaticMarkup(createElement(ModelSelector, { showModelSelector: null })), "");
  assert.equal(renderToStaticMarkup(createElement(ModelSelector, { showModelSelector: false })), "");
  const visibleHtml = renderToStaticMarkup(
    createElement(ModelSelector, { showModelSelector: true, value: "premium" }),
  );
  assert.match(visibleHtml, /data-testid="model-selector"/);

  // Tier <-> profile mapping
  assert.equal(modelTierToProfile("max"), "premium");
  assert.equal(modelProfileToTier("premium"), "max");
  assert.equal(modelTierToProfile("adaptive"), "adaptive");
  assert.equal(modelProfileToTier("adaptive"), "adaptive");

  // Runtime flags parser preserves tri-state null / boolean
  assert.equal(parseClientRuntimeFlags({}).showModelSelector, null);
  assert.equal(parseClientRuntimeFlags({ features: { showModelSelector: true } }).showModelSelector, true);
  assert.equal(parseClientRuntimeFlags({ features: { showModelSelector: false } }).showModelSelector, false);
});

test("2. DictationComposerLayer is mounted in TaskComposer & NewTaskView and renders mic trigger", () => {
  const taskComposer = readSource("src/components/workbench/biomni/task/TaskComposer.tsx");
  const newTaskView = readSource("src/components/workbench/biomni/NewTaskView.tsx");
  assert.match(taskComposer, /from "@\/components\/workbench\/DictationComposerLayer"/);
  assert.match(taskComposer, /<DictationComposerLayer\b/);
  assert.match(newTaskView, /from "@\/components\/workbench\/DictationComposerLayer"/);
  assert.match(newTaskView, /<DictationComposerLayer\b/);

  const html = renderToStaticMarkup(
    createElement(DictationComposerLayer, {
      draft: "hello",
      caret: 5,
      onCommit: () => {},
    }),
  );
  assert.match(html, /data-testid="dictation-mic-button"/);
});

test("3. MoleculePreview is mounted in FilePreview for mol/sdf/smi/smiles/pdb/cif with MoleculeDialog edit", () => {
  const filePreview = readSource("src/components/workbench/biomni/FilePreview.tsx");
  assert.match(filePreview, /from "@\/components\/workbench\/MoleculePreview"/);
  assert.match(filePreview, /<MoleculePreview\b/);
  assert.match(filePreview, /import\("@\/components\/workbench\/MoleculeDialog"\)/);

  for (const name of ["aspirin.mol", "hits.sdf", "ligand.smi", "batch.smiles", "1crn.pdb", "4hhb.cif"]) {
    assert.equal(isMoleculePreviewFileName(name), true, `expected ${name} to match molecule preview`);
  }
  assert.equal(isMoleculePreviewFileName("report.pdf"), false);
  assert.equal(extractSmilesFromText("# comment\nCC(=O)Oc1ccccc1C(=O)O aspirin\n"), "CC(=O)Oc1ccccc1C(=O)O");

  const html = renderWithI18n(
    createElement(FilePreview, {
      file: { id: "f1", name: "aspirin.smi", relPath: "u/p/aspirin.smi" },
      userId: "u",
      onClose: () => {},
    }),
  );
  assert.match(html, /aspirin\.smi/);
});

test("4. useSwarmPolling is wired in TaskShell, TaskDock, and BiomniShell behind agent-swarm flag", () => {
  const taskShell = readSource("src/components/workbench/biomni/task/TaskShell.tsx");
  const taskDock = readSource("src/components/workbench/biomni/task/TaskDock.tsx");
  const biomniShell = readSource("src/components/workbench/biomni/BiomniShell.tsx");

  assert.match(taskShell, /from "@\/components\/swarm\/use-swarm-polling"/);
  assert.match(taskShell, /\/child-tree/);
  assert.match(taskShell, /\/task-channel/);
  assert.match(taskShell, /\/swarm-workspace/);
  assert.match(taskShell, /type: "swarm-file"/);

  assert.match(taskDock, /data-testid="swarm-descendant-count"/);
  assert.match(taskDock, /data-task-tab-type="swarm-file"/);
  assert.match(taskDock, /data-testid="swarm-workspace-files"/);

  assert.match(biomniShell, /from "@\/components\/swarm\/use-swarm-polling"/);
  assert.match(biomniShell, /data-testid="project-sidebar-task-children-count"/);

  assert.equal(
    parseClientRuntimeFlags({ flags: { "agent-swarm": { key: "agent-swarm", value: true, reason: "STATIC" } } })
      .agentSwarm,
    true,
  );
  assert.equal(parseClientRuntimeFlags({}).agentSwarm, false);
});

test("5. ConnectorsMcpPanel is mounted in settings-panels.tsx and settings-sheet.tsx and SSR-renders", () => {
  const panels = readSource("src/components/workbench/biomni/settings-panels.tsx");
  const sheet = readSource("src/components/settings/settings-sheet.tsx");
  assert.match(panels, /from "@\/components\/settings\/ConnectorsMcpPanel"/);
  assert.match(panels, /<ConnectorsMcpPanel\b/);
  assert.match(sheet, /from "@\/components\/settings\/ConnectorsMcpPanel"/);
  assert.match(sheet, /<ConnectorsMcpPanel\b/);

  const html = renderWithI18n(createElement(ConnectorsPanel, { enterpriseExternalIntegrations: false }));
  assert.match(html, /MCP Connectors/);
});

test("6. OrgAdminPanel is mounted in OrganizationTeamPanel and SSR-renders", () => {
  const teamPanel = readSource("src/components/workbench/biomni/OrganizationTeamPanel.tsx");
  const settingsPage = readSource("src/app/settings/page.tsx");
  assert.match(teamPanel, /from "@\/components\/settings\/OrgAdminPanel"/);
  assert.match(teamPanel, /<OrgAdminPanel\b/);
  assert.match(settingsPage, /<OrganizationTeamPanel\s*\/>/);

  const html = renderWithI18n(createElement(OrgAdminPanel, { organizationId: "org_demo" }));
  assert.ok(html.length > 0);
});

test("7. OrgChangelogBell is mounted in BiomniShell & shell.tsx ChatTopbar and SSR-renders", () => {
  const shell = readSource("src/components/workbench/biomni/shell.tsx");
  const biomniShell = readSource("src/components/workbench/biomni/BiomniShell.tsx");
  assert.match(shell, /from "@\/components\/settings\/OrgChangelogBell"/);
  assert.match(shell, /<OrgChangelogBell\s*\/>/);
  assert.match(biomniShell, /from "@\/components\/settings\/OrgChangelogBell"/);
  assert.match(biomniShell, /<OrgChangelogBell\s*\/>/);

  const html = renderWithI18n(
    createElement(ChatTopbar, { projectName: "Quick Tasks", taskTitle: "Demo task" }),
  );
  assert.match(html, /data-testid="org-changelog-bell"/);
});

test("8. OrgPreferencesPanel is mounted in settings-panels.tsx PersonalizationPanel and SSR-renders", () => {
  const panels = readSource("src/components/workbench/biomni/settings-panels.tsx");
  const settingsPage = readSource("src/app/settings/page.tsx");
  assert.match(panels, /from "@\/components\/settings\/OrgPreferencesPanel"/);
  assert.match(panels, /<OrgPreferencesPanel\s*\/>/);
  assert.match(settingsPage, /section === "personalization" \|\| section === "preferences"/);

  const html = renderWithI18n(createElement(PersonalizationPanel));
  assert.match(html, /偏好与通知/);
});

test("9. OrgPrivacyPanel is mounted in settings-panels.tsx PrivacyPanel and SSR-renders", () => {
  const panels = readSource("src/components/workbench/biomni/settings-panels.tsx");
  assert.match(panels, /from "@\/components\/settings\/OrgPrivacyPanel"/);
  assert.match(panels, /<OrgPrivacyPanel\s*\/>/);

  const html = renderWithI18n(createElement(PrivacyPanel));
  assert.match(html, /BioAgent（智生云算）/);
  assert.match(html, /data-testid="org-privacy-panel"|导出/);
});

test("10. upgrade-entry.ts is wired into QuotaBanner, ProUpgradeDialog, shell.tsx, and BiomniShell", () => {
  const quotaBanner = readSource("src/components/workbench/biomni/task/QuotaBanner.tsx");
  const proDialog = readSource("src/components/workbench/biomni/pro-upgrade-dialog.tsx");
  const biomniShell = readSource("src/components/workbench/biomni/BiomniShell.tsx");
  const shell = readSource("src/components/workbench/biomni/shell.tsx");

  for (const [name, src] of [
    ["QuotaBanner.tsx", quotaBanner],
    ["pro-upgrade-dialog.tsx", proDialog],
    ["BiomniShell.tsx", biomniShell],
    ["shell.tsx", shell],
  ] as const) {
    assert.match(src, /from "@\/components\/billing\/upgrade-entry"/, `${name} must import upgrade-entry.ts`);
  }

  assert.equal(quotaUpgradeEntryPoint("daily_quota_exceeded"), "daily_quota");
  assert.equal(quotaUpgradeEntryPoint("concurrency_limit_reached"), "concurrency_limit");
  assert.equal(upgradeHref("daily_quota", { cycle: "annual" }), "/upgrade?entry=daily_quota&cycle=annual");
  assert.equal(upgradeTrackEvent("swarm_mode"), "swarm_mode");
  assert.equal(
    shouldPromptSwarmUpgrade({ plan: "free", enterpriseDeployment: false, swarmTask: false }),
    true,
  );
  assert.equal(
    shouldPromptSwarmUpgrade({ plan: "pro", enterpriseDeployment: false, swarmTask: false }),
    false,
  );
});

test("brand hygiene: modified files never introduce retired brand tokens", () => {
  const files = [
    "src/components/workbench/biomni/runtime-flags.ts",
    "src/components/workbench/biomni/shell.tsx",
    "src/components/workbench/biomni/task/TaskComposer.tsx",
    "src/components/workbench/biomni/NewTaskView.tsx",
    "src/components/workbench/biomni/FilePreview.tsx",
    "src/components/workbench/biomni/task/QuotaBanner.tsx",
    "src/components/workbench/biomni/pro-upgrade-dialog.tsx",
    "src/components/workbench/biomni/BiomniShell.tsx",
    "src/components/workbench/biomni/task/TaskDock.tsx",
    "src/components/workbench/biomni/task/TaskShell.tsx",
    "src/components/workbench/biomni/settings-panels.tsx",
    "src/components/workbench/biomni/OrganizationTeamPanel.tsx",
    "src/components/workbench/biomni/SettingsLayout.tsx",
    "src/components/settings/settings-sheet.tsx",
    "src/app/settings/page.tsx",
  ];
  for (const rel of files) {
    const src = readSource(rel);
    assert.doesNotMatch(src, /BioGenius/i, `${rel} must not contain retired brand BioGenius`);
    assert.doesNotMatch(src, /zhisheng-yun-suan/i, `${rel} must not contain zhisheng-yun-suan`);
  }
});
