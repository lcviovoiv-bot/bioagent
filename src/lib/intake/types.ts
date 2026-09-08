export type IntakeFieldType = "text" | "number" | "single" | "multi" | "textarea" | "upload";

export type IntakeOption = {
  value: string;
  label: string;
  image?: string;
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
};

export type IntakeSection = {
  id: string;
  title: string;
  fields: IntakeField[];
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
