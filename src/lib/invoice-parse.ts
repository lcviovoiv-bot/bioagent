/** 粘贴中国企业开票信息块 → 表单字段（名称/税号/银行/账号/地址/电话等） */

export type InvoiceFormFields = {
  title: string;
  taxNo: string;
  bankName: string;
  bankAccount: string;
  regAddress: string;
  regPhone: string;
  recipientName: string;
  recipientAddress: string;
  email: string;
};

export const EMPTY_INVOICE_FORM: InvoiceFormFields = {
  title: "",
  taxNo: "",
  bankName: "",
  bankAccount: "",
  regAddress: "",
  regPhone: "",
  recipientName: "",
  recipientAddress: "",
  email: "",
};

type FieldKey = keyof InvoiceFormFields;

const LABEL_MAP: { keys: FieldKey; labels: string[] }[] = [
  {
    keys: "title",
    labels: [
      "发票抬头",
      "公司名称",
      "单位名称",
      "企业名称",
      "名称",
      "抬头",
      "购方名称",
      "购买方名称",
    ],
  },
  {
    keys: "taxNo",
    labels: [
      "纳税人识别号",
      "统一社会信用代码",
      "社会信用代码",
      "企业税号",
      "税务登记号",
      "纳税识别号",
      "税号",
    ],
  },
  {
    keys: "bankName",
    labels: ["开户银行", "开户行名称", "开户行", "银行名称"],
  },
  {
    keys: "bankAccount",
    labels: ["银行账号", "开户行账号", "银行账户", "账号", "账户"],
  },
  {
    keys: "regAddress",
    labels: ["注册地址", "单位地址", "企业地址", "公司地址", "地址"],
  },
  {
    keys: "regPhone",
    labels: ["注册电话", "单位电话", "企业电话", "公司电话", "联系电话", "电话", "手机"],
  },
  {
    keys: "recipientName",
    labels: ["收件人姓名", "收件人", "收件姓名"],
  },
  {
    keys: "recipientAddress",
    labels: ["收件地址", "邮寄地址", "收货地址"],
  },
  {
    keys: "email",
    labels: ["收件邮箱", "电子邮箱", "邮箱", "Email", "E-mail"],
  },
];

function normalizeLabel(s: string) {
  return s.replace(/\s+/g, "").replace(/[：:]/g, "").trim();
}

function matchField(rawLabel: string): FieldKey | null {
  const n = normalizeLabel(rawLabel);
  if (!n) return null;
  // longer labels first to avoid 名称 vs 公司名称 ambiguity handled by order in LABEL_MAP
  for (const { keys, labels } of LABEL_MAP) {
    for (const lab of labels) {
      if (n === lab || n.endsWith(lab) || lab.endsWith(n)) return keys;
    }
  }
  return null;
}

/** 从「标签：值」行解析；支持空格/冒号分隔与无冒号换行格式 */
export function parseInvoicePaste(text: string): Partial<InvoiceFormFields> {
  const raw = text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (!raw) return {};

  const out: Partial<InvoiceFormFields> = {};
  const lines = raw.split("\n").map((l) => l.trim()).filter(Boolean);

  for (const line of lines) {
    const m = line.match(/^(.+?)\s*[：:]\s*(.+)$/);
    if (m) {
      const key = matchField(m[1]);
      const val = m[2].trim();
      if (key && val && !out[key]) out[key] = val;
      continue;
    }
    // 「标签 值」无冒号
    const m2 = line.match(
      /^(发票抬头|公司名称|单位名称|企业名称|纳税人识别号|统一社会信用代码|企业税号|税号|开户银行|开户行|银行账号|开户行账号|账号|注册地址|单位地址|地址|注册电话|联系电话|电话|收件人姓名|收件人|收件地址|收件邮箱|邮箱)\s+(.+)$/,
    );
    if (m2) {
      const key = matchField(m2[1]);
      const val = m2[2].trim();
      if (key && val && !out[key]) out[key] = val;
    }
  }

  // 整段粘贴时尝试抓税号（15–20 位字母数字）
  if (!out.taxNo) {
    const tax = raw.match(/(?:税号|识别号|信用代码)\s*[：:]?\s*([0-9A-Z]{15,20})/i);
    if (tax) out.taxNo = tax[1].toUpperCase();
    else {
      const bare = raw.match(/\b([0-9A-HJ-NP-RTUW-Y]{15,20})\b/i);
      if (bare && /[A-Za-z]/.test(bare[1]) && /\d/.test(bare[1])) out.taxNo = bare[1].toUpperCase();
    }
  }

  if (!out.email) {
    const em = raw.match(/[\w.+-]+@[\w.-]+\.\w+/);
    if (em) out.email = em[0];
  }

  return out;
}

export function mergeInvoiceForm(
  base: InvoiceFormFields,
  patch: Partial<InvoiceFormFields>,
): InvoiceFormFields {
  const next = { ...base };
  for (const k of Object.keys(EMPTY_INVOICE_FORM) as FieldKey[]) {
    const v = patch[k];
    if (typeof v === "string" && v.trim()) next[k] = v.trim();
  }
  return next;
}
