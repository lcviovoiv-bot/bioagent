import {
  InvoiceError,
  INVOICE_TYPES,
  isInvoiceType,
  type InvoiceType,
} from "@/lib/billing/invoice-rules";

export type InvoiceProfileInput = {
  title?: string;
  taxId?: string;
  invoiceType?: string;
  companyAddress?: string;
  companyPhone?: string;
  bankName?: string;
  bankAccount?: string;
  email?: string;
  isDefault?: boolean;
};

export type ValidatedInvoiceProfile = {
  title: string;
  taxId: string;
  invoiceType: InvoiceType;
  companyAddress: string;
  companyPhone: string;
  bankName: string;
  bankAccount: string;
  email: string;
  isDefault: boolean;
};

const TITLE_MIN = 2;
const TITLE_MAX = 100;
/** 增值税税号 / 统一社会信用代码：15、17、18 或 20 位 */
const TAX_ID_RE = /^[0-9A-Z]{15}$|^[0-9A-Z]{17}$|^[0-9A-Z]{18}$|^[0-9A-Z]{20}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^[\d\-+()（）\s]{6,20}$/;
const BANK_ACCOUNT_RE = /^\d{8,30}$/;

function trim(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

export function normalizeTaxId(taxId: string): string {
  return taxId.replace(/[\s-]/g, "").toUpperCase();
}

export function validateInvoiceProfile(input: InvoiceProfileInput): ValidatedInvoiceProfile {
  const title = trim(input.title);
  const taxId = normalizeTaxId(trim(input.taxId));
  const invoiceTypeRaw = trim(input.invoiceType) || "vat_normal";
  const companyAddress = trim(input.companyAddress);
  const companyPhone = trim(input.companyPhone);
  const bankName = trim(input.bankName);
  const bankAccount = trim(input.bankAccount).replace(/\s/g, "");
  const email = trim(input.email).toLowerCase();

  if (title.length < TITLE_MIN || title.length > TITLE_MAX) {
    throw new InvoiceError("发票抬头为 2–100 个字符");
  }
  if (!TAX_ID_RE.test(taxId)) {
    throw new InvoiceError("税号须为 15/17/18/20 位数字或大写字母（统一社会信用代码）");
  }
  if (!isInvoiceType(invoiceTypeRaw)) {
    throw new InvoiceError(`发票类型无效，可选：${INVOICE_TYPES.join(" / ")}`);
  }
  if (!EMAIL_RE.test(email)) {
    throw new InvoiceError("请填写用于接收电子发票的有效邮箱");
  }

  if (invoiceTypeRaw === "vat_special") {
    if (!companyAddress) throw new InvoiceError("专用发票须填写单位地址");
    if (!PHONE_RE.test(companyPhone)) throw new InvoiceError("专用发票须填写有效单位电话");
    if (!bankName) throw new InvoiceError("专用发票须填写开户银行");
    if (!BANK_ACCOUNT_RE.test(bankAccount)) throw new InvoiceError("专用发票银行账号须为 8–30 位数字");
  } else {
    if (companyPhone && !PHONE_RE.test(companyPhone)) {
      throw new InvoiceError("单位电话格式无效");
    }
    if (bankAccount && !BANK_ACCOUNT_RE.test(bankAccount)) {
      throw new InvoiceError("银行账号须为 8–30 位数字");
    }
  }

  return {
    title,
    taxId,
    invoiceType: invoiceTypeRaw,
    companyAddress,
    companyPhone,
    bankName,
    bankAccount,
    email,
    isDefault: Boolean(input.isDefault),
  };
}
