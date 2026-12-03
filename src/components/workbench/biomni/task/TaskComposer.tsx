"use client";

import { useCallback, useState } from "react";
import { Composer } from "@/components/workbench/biomni/shell";
import type { ModelTier } from "@/components/workbench/biomni/overlays";
import { ModelSelector, loadStoredProfile, storeProfile } from "@/components/workbench/ModelSelector";
import { DictationComposerLayer } from "@/components/workbench/DictationComposerLayer";
import { useClientRuntimeFlags } from "@/components/workbench/biomni/runtime-flags";
import type { ModelProfileId } from "@/lib/models";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/messages";

const TIPS: MessageKey[] = ["chat.tip1", "chat.tip2", "chat.tip3"];

type ComposerProps = Parameters<typeof Composer>[0];

export function modelTierToProfile(tier: ModelTier): ModelProfileId {
  return tier === "max" ? "premium" : tier;
}

export function modelProfileToTier(profile: ModelProfileId): ModelTier {
  return profile === "premium" ? "max" : profile;
}

/**
 * Composer region of the task page: the composer frame and its derived labels.
 * Mounts flag-gated ModelSelector and DictationComposerLayer cleanly alongside Composer.
 */
export function TaskComposer({
  modelTier,
  modelProfile,
  onModelProfileChange,
  showModelSelector,
  tipIndex,
  value,
  onChange,
  onSend,
  onStop,
  sending,
  disabled,
  onModelChange,
  onFilesChanged,
  onFilesUploaded,
  uploading,
  onUploadingChange,
  onNavigate,
  onAttachSkill,
  attachments,
  onRemoveAttachment,
  selectedSkill,
  onRemoveSkill,
  drawMolecule,
  tipOverride,
  pricingTier,
  swarmTask,
  agentSwarmEnabled,
  swarmEnabled,
  onSwarmChange,
  autoMode,
  onAutoModeChange,
  autoModeAvailable,
  onRequestUpgrade,
}: Pick<
  ComposerProps,
  | "value"
  | "onChange"
  | "onSend"
  | "onStop"
  | "sending"
  | "disabled"
  | "onModelChange"
  | "onFilesChanged"
  | "onFilesUploaded"
  | "uploading"
  | "onUploadingChange"
  | "onNavigate"
  | "onAttachSkill"
  | "attachments"
  | "onRemoveAttachment"
  | "selectedSkill"
  | "onRemoveSkill"
  | "drawMolecule"
  | "pricingTier"
  | "swarmTask"
  | "agentSwarmEnabled"
  | "swarmEnabled"
  | "onSwarmChange"
  | "autoMode"
  | "onAutoModeChange"
  | "autoModeAvailable"
  | "onRequestUpgrade"
> & {
  modelTier: ModelTier;
  modelProfile?: ModelProfileId | null;
  onModelProfileChange?: (profile: ModelProfileId) => void;
  /** Tri-state from buildFeatures().showModelSelector; falls back to /api/flags when omitted. */
  showModelSelector?: boolean | null;
  tipIndex: number;
  tipOverride?: string;
}) {
  const { t } = useI18n();
  const runtimeFlags = useClientRuntimeFlags({
    ...(showModelSelector !== undefined ? { showModelSelector } : {}),
    ...(agentSwarmEnabled !== undefined ? { agentSwarm: agentSwarmEnabled } : {}),
    ...(autoModeAvailable !== undefined ? { enableAutoMode: autoModeAvailable } : {}),
  });
  const resolvedShowModelSelector =
    showModelSelector !== undefined ? showModelSelector : runtimeFlags.showModelSelector;
  const resolvedAgentSwarm =
    agentSwarmEnabled !== undefined ? agentSwarmEnabled : runtimeFlags.agentSwarm;
  const resolvedAutoModeAvailable =
    autoModeAvailable !== undefined ? autoModeAvailable : runtimeFlags.enableAutoMode;

  const [caret, setCaret] = useState(0);
  const [pendingCaret, setPendingCaret] = useState<number | null>(null);

  const effectiveProfile: ModelProfileId =
    modelProfile ?? modelTierToProfile(modelTier) ?? loadStoredProfile() ?? "standard";

  const handleProfileChange = useCallback(
    (next: ModelProfileId) => {
      storeProfile(next);
      onModelProfileChange?.(next);
    },
    [onModelProfileChange],
  );

  const handleDictationCommit = useCallback(
    (nextText: string, nextCaret: number) => {
      onChange(nextText);
      setCaret(nextCaret);
      setPendingCaret(nextCaret);
    },
    [onChange],
  );

  const clearPendingCaret = useCallback(() => {
    setPendingCaret(null);
  }, []);

  return (
    <Composer
      value={value}
      onChange={onChange}
      onSend={onSend}
      onStop={onStop}
      sending={sending}
      disabled={disabled}
      model={
        modelTier === "max"
          ? "Max"
          : modelTier === "fast"
            ? "Fast"
            : modelTier === "adaptive"
              ? "Adaptive"
              : "Standard"
      }
      onModelChange={onModelChange}
      tip={tipOverride ?? t(TIPS[tipIndex])}
      onFilesChanged={onFilesChanged}
      onFilesUploaded={onFilesUploaded}
      uploading={uploading}
      onUploadingChange={onUploadingChange}
      onNavigate={onNavigate}
      onAttachSkill={onAttachSkill}
      attachments={attachments}
      onRemoveAttachment={onRemoveAttachment}
      selectedSkill={selectedSkill}
      onRemoveSkill={onRemoveSkill}
      drawMolecule={drawMolecule}
      pricingTier={pricingTier}
      swarmTask={swarmTask}
      agentSwarmEnabled={resolvedAgentSwarm}
      swarmEnabled={swarmEnabled}
      onSwarmChange={onSwarmChange}
      autoMode={autoMode}
      onAutoModeChange={onAutoModeChange}
      autoModeAvailable={resolvedAutoModeAvailable}
      onRequestUpgrade={onRequestUpgrade}
      onCaretChange={setCaret}
      pendingCaret={pendingCaret}
      onPendingCaretApplied={clearPendingCaret}
      hideLegacyModelButton={resolvedShowModelSelector === true}
      dictationSlot={
        <DictationComposerLayer
          draft={value}
          caret={caret}
          onCommit={handleDictationCommit}
          disabled={sending}
          variant="icon"
        />
      }
      modelSelectorSlot={
        <ModelSelector
          showModelSelector={resolvedShowModelSelector}
          value={effectiveProfile}
          onProfileChange={handleProfileChange}
          disabled={sending}
        />
      }
    />
  );
}

export { TIPS };
