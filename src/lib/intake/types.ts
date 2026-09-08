export type IntakeFieldType = "text" | "number" | "single" | "multi" | "textarea" | "upload";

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
};

export type IntakeField = {
  id: string;
  label: string;
  type: IntakeFieldType;
  required?: boolean;
  options?: IntakeOption[];
  defaultValue?: string | number | string[];
  placeholder?: string;
  hint?: string;
  help?: string;
  accept?: string[];
  /** Mark number field used as sample quantity multiplier. */
  pricingRole?: "quantity";
};

export type IntakeSection = {
  id: string;
  title: string;
  fields: IntakeField[];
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

export type IntakePriceLine = {
  key: string;
  fieldId: string;
  optionValue?: string;
  name: string;
  spec: string;
  quantity: number;
  unitPriceFen: number;
  amountFen: number;
  /** base | option */
  role: "base" | "option";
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
