/** Stub 税控接口。MVP 由运维手工回填发票号码 / URL，不对接诺诺 / 百望。 */

export type TaxIssueInput = {
  requestId: string;
  title: string;
  taxId: string;
  amountFen: number;
  invoiceType: string;
};

export type TaxIssueResult = {
  provider: string;
  invoiceNumber: string;
  invoiceUrl: string;
};

export interface TaxControlProvider {
  issue(input: TaxIssueInput): Promise<TaxIssueResult>;
}

export class ManualTaxControlProvider implements TaxControlProvider {
  async issue(_input: TaxIssueInput): Promise<TaxIssueResult> {
    return { provider: "manual", invoiceNumber: "", invoiceUrl: "" };
  }
}

export const taxControl: TaxControlProvider = new ManualTaxControlProvider();
