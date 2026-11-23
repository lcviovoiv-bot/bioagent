export function llmApiKey() {
  return (process.env.LLM_API_KEY || process.env.DEEPSEEK_API_KEY || "").trim();
}

export function llmConfigured() {
  return llmApiKey().length > 0;
}

export function tokenFenFromUsage(totalTokens: number | undefined) {
  return Math.max(1, Math.ceil((totalTokens || 400) / 200));
}

