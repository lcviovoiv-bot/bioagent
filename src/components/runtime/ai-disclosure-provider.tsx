"use client";

/**
 * WP7-h display switch for `Message.ai_disclosure`.
 *
 * Upstream renders the per-message AI disclosure behind
 * `NEXT_PUBLIC_ENABLE_AI_DISCLAIMER`, and its deployed value today is **off**
 * (`features.enableAiDisclaimer` in `config/biomni-live-config.json`). The label
 * itself is decided server-side by `shouldShowAiDisclosure`; this provider only
 * answers "may the badge render at all".
 *
 * A context rather than a prop because the badge lives five components deep
 * (page → ChatView → ChatSession → MessageRow → ChatColumn) and the value never
 * changes per message — the same reason `TraceDisplayProvider` exists.
 */

import { createContext, useContext } from "react";

const AiDisclosureContext = createContext<boolean>(false);

export function AiDisclosureProvider({
  enabled = false,
  children,
}: {
  enabled?: boolean;
  children: React.ReactNode;
}) {
  return <AiDisclosureContext.Provider value={enabled}>{children}</AiDisclosureContext.Provider>;
}

/** Defaults to false: an unwrapped subtree behaves like upstream's deployed build. */
export function useAiDisclosureEnabled(): boolean {
  return useContext(AiDisclosureContext);
}
