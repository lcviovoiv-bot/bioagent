"use client";

import { Composer } from "@/components/workbench/biomni/shell";
import type { ModelTier } from "@/components/workbench/biomni/overlays";
import { useI18n } from "@/lib/i18n";
import type { MessageKey } from "@/lib/i18n/messages";

const TIPS: MessageKey[] = ["chat.tip1", "chat.tip2", "chat.tip3"];

type ComposerProps = Parameters<typeof Composer>[0];

/**
 * Composer region of the task page: the composer frame and its derived labels.
 * Chat state stays in the shell, exactly as it was inline.
 */
export function TaskComposer({
  modelTier,
  tipIndex,
  value,
  onChange,
  onSend,
  onStop,
  sending,
  disabled,
  autoMode,
  onAutoModeChange,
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
  autoModeAvailable,
  tipOverride,
}: Pick<
  ComposerProps,
  | "value"
  | "onChange"
  | "onSend"
  | "onStop"
  | "sending"
  | "disabled"
  | "autoMode"
  | "onAutoModeChange"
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
  | "autoModeAvailable"
> & { modelTier: ModelTier; tipIndex: number; tipOverride?: string }) {
  const { t } = useI18n();
  return (
    <Composer
      value={value}
      onChange={onChange}
      onSend={onSend}
      onStop={onStop}
      sending={sending}
      disabled={disabled}
      autoMode={autoMode}
      onAutoModeChange={onAutoModeChange}
      model={
        modelTier === "max"
          ? t("composer.modelMax")
          : modelTier === "fast"
            ? "Fast"
            : t("composer.modelStandard")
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
      autoModeAvailable={autoModeAvailable}
    />
  );
}

export { TIPS };
