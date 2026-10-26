export type AdminConsoleSection =
  | "dashboard" | "dashboard/legacy" | "insights" | "llm-metrics" | "query-analytics" | "tool-calls" | "compactions" | "queue" | "reports"
  | "users" | "invitations" | "enterprise-orgs" | "organization-plans" | "shared-drives"
  | "skills" | "capabilities" | "changelogs" | "notifications" | "apps" | "integrations"
  | "credits" | "coupons" | "billing-usage"
  | "prompt-debug" | "model-routing" | "evaluations" | "enterprise-signal" | "bms-signal";

/** `money` values are integer fen; clients format them as CNY by dividing by 100. */
export type ConsoleFormat = "text" | "date" | "money" | "status" | "number";

export type ConsoleColumn = {
  key: string;
  label: string;
  format?: ConsoleFormat;
};

export type ConsoleMetric = {
  label: string;
  value: number | null;
  /** Money metrics are integer fen, matching row values. */
  format?: "number" | "money";
  hint?: string;
};

/**
 * Declares the window and counting rule behind a section's numbers so every
 * figure can be traced back to a definition instead of an unlabelled aggregate.
 */
export type ConsoleWindow = {
  /** `utc-day-range` buckets by UTC calendar day; `all-time` has no time filter. */
  kind: "utc-day-range" | "all-time";
  /** Only set for `utc-day-range`. */
  days?: number;
  label: string;
  /** Timezone the window is expressed in. Persisted timestamps are UTC. */
  timezone: string;
  definition: string;
};

export type ConsoleData = {
  section: AdminConsoleSection;
  title: string;
  description: string;
  availability: "available" | "partial" | "unavailable";
  notice?: string;
  source: string;
  generatedAt: string;
  window: ConsoleWindow;
  columns: ConsoleColumn[];
  rows: Record<string, string | number | null>[];
  total: number;
  take: number;
  skip: number;
  metrics: ConsoleMetric[];
  series?: { label: string; value: number }[];
};

export type ConsoleQuery = {
  section: AdminConsoleSection;
  take: number;
  skip: number;
  q: string;
  status: string;
  days: number;
};
