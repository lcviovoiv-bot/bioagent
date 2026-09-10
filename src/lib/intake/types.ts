export type IntakeFieldType =
  | "text"
  | "number"
  | "single"
  | "multi"
  | "textarea"
  | "upload"
  /** Periodic-table multi-select (ICP); answer is string[] of element symbols. */
  | "elementPicker";

export type IntakeOption = {
  value: string;
  label: string;
  image?: string;
  /** Unit price in fen (分). Omit or 0 = no fee for this option. */
  priceFen?: number;
  /**
   * When true, unit price is multiplied by the schema quantity field (样品数量).
   * Default: true when priceFen > 0; false when priceFen is 0/undefined.
   */
  perSample?: boolean;
  /** Force-hide +¥ chip even when priceFen > 0. */
  hideOptionPrice?: boolean;
};

/** Show field only when another answer matches (same scope: group or shared). */
export type IntakeVisibleWhen = {
  fieldId: string;
  equals?: string | number | boolean;
  in?: Array<string | number | boolean>;
};

export type IntakeField = {
  id: string;
  label: string;
  type: IntakeFieldType;
  required?: boolean;
  /**
   * When set with required=true, only enforce required if the rule matches
   * (e.g. ICP targeted methods require elements; 全元素分析 may leave optional).
   */
  requiredWhen?: IntakeVisibleWhen;
  options?: IntakeOption[];
  /**
   * Cascading options keyed by parent field value (same bag).
   * When set, effective options = optionsByParent[parentValue] (or [] if missing).
   * Parent field id comes from showWhen / visibleWhen.fieldId.
   */
  optionsByParent?: Record<string, IntakeOption[]>;
  defaultValue?: string | number | string[];
  placeholder?: string;
  hint?: string;
  /** Static helper under the control (orange notes in lab forms). */
  note?: string;
  help?: string;
  accept?: string[];
  /** Mark number field used as sample quantity multiplier; elements for element picker. */
  pricingRole?: "quantity" | "elements";
  /**
   * Conditional visibility within the same answer bag (group or shared).
   * Prefer `showWhen` in new schemas; `visibleWhen` kept for SEM / older JSON.
   */
  visibleWhen?: IntakeVisibleWhen;
  /** Alias of visibleWhen (config-driven cascades). */
  showWhen?: IntakeVisibleWhen;
  /**
   * When true with a parent rule, display label = `{parentOptionLabel}{labelSuffix}`.
   * Fallback label uses the static `label` field.
   */
  labelFromParent?: boolean;
  /** Appended after parent option label when labelFromParent (default: 具体样本类型). */
  labelSuffix?: string;
  /** Hide +¥ addon on all option chips for this field (ICP 测试项目等). */
  hideOptionPrice?: boolean;
};

/** Per-element rate group (ICP-OES vs ICP-MS). */
export type IntakeElementRateGroup = {
  /** Fen per selected element. */
  pricePerElementFen: number;
  /** testProject option values that use this rate. */
  projects: string[];
};

export type IntakeSectionScope = "group" | "shared";

export type IntakeSection = {
  id: string;
  title: string;
  fields: IntakeField[];
  /**
   * When sampleGroups.enabled:
   * - group (default): fields repeat per 样品组
   * - shared: once for the whole intake (留言/附件等)
   */
  scope?: IntakeSectionScope;
};

export type IntakeSampleGroupsConfig = {
  enabled: boolean;
  /** FAB / button label, default 新增样品组 */
  addLabel?: string;
  /** Heading prefix, default 样品组 */
  groupTitle?: string;
  min?: number;
  max?: number;
};

export type IntakePricingConfig = {
  /**
   * Override TestService.priceFen. If omitted, use the linked TestService base.
   */
  baseFen?: number;
  /** Multiply base by sample quantity (default true). */
  basePerSample?: boolean;
  /** Answer field id for sample count (default sampleCount). */
  quantityFieldId?: string;
  /** Display name prefix for quote checklist lines (default schema title short / testCode). */
  linePrefix?: string;
  /**
   * ICP-style: quote includes selectedElementCount × pricePerElementFen
   * (rate chosen by test project path). Option-level testProject priceFen should be 0.
   */
  elementPricing?: {
    /** Answer field holding confirmed symbols (string[]). Default selectedElements. */
    fieldId?: string;
    /** Test project field id. Default testProject. */
    testProjectFieldId?: string;
    /** ICP-OES path (ICPOES ppm + 全元素 ICP-OES). */
    oes?: IntakeElementRateGroup;
    /** ICP-MS path (ICPMS ppb + 全元素 ICP-MS). */
    ms?: IntakeElementRateGroup;
  };
};

export type IntakeSchema = {
  id: string;
  testServiceId: string;
  testCode: string;
  title: string;
  subtitle?: string;
  prompt?: string;
  tip?: string;
  aliases: string[];
  knowledgeQueries?: {
    bookingNotes?: string;
    instrumentDetails?: string;
  };
  pricing?: IntakePricingConfig;
  /** Multi sample-group intake (ICP 等). SEM 等扁平表单可不设。 */
  sampleGroups?: IntakeSampleGroupsConfig;
  sections: IntakeSection[];
};

export type IntakeUploadMeta = {
  id: string;
  name: string;
  mime: string;
  size: number;
  url: string;
  fieldId: string;
};

export type IntakeAnswers = Record<string, unknown>;

/** One sample group bag when sampleGroups.enabled. */
export type IntakeSampleGroupAnswers = IntakeAnswers & { _id?: string };

export type IntakePriceLine = {
  key: string;
  fieldId: string;
  optionValue?: string;
  name: string;
  spec: string;
  quantity: number;
  unitPriceFen: number;
  amountFen: number;
  /** base | option | elements */
  role: "base" | "option" | "elements";
};

export type IntakePriceBreakdown = {
  quantity: number;
  baseFen: number;
  lines: IntakePriceLine[];
  subtotalFen: number;
  freightFen: number;
  taxFen: number;
  totalFen: number;
};
