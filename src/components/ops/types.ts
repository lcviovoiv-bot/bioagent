export type Order = {
  id: string;
  status: string;
  statusLabel: string;
  kind: string;
  total: string;
  items: { name: string }[];
};

export type Doc = {
  id: string;
  file: string;
  title: string;
  preview: string;
  category?: "试剂耗材" | "分析测试" | "通用";
};

export type DiscountProduct = {
  id: string;
  sku: string;
  name: string;
  brand: string;
  spec: string;
  discountPercent: number;
  originalPrice: string;
  salePrice: string;
};

export type CatalogHit = {
  sku: string;
  name: string;
  brand: string;
  cas: string;
  salePrice: string;
  stock: number;
};

export type OpsSectionId =
  | "overview"
  | "orders"
  | "knowledge"
  | "catalog"
  | "discounts"
  | "sem"
  | "pricing"
  | "test-orders";

export type TestOrderRow = {
  id: string;
  schemaId: string;
  testServiceId: string;
  title: string;
  testCode: string;
  status: string;
  quoteId?: string | null;
  summary?: string;
  totalFen: number;
  total: string;
  createdAt: string;
  updatedAt: string;
  downloadUrl: string;
};

export type TestOrderDetail = {
  id: string;
  schemaId: string;
  testServiceId: string;
  title: string;
  testCode: string;
  status: string;
  quoteId?: string | null;
  orderId?: string | null;
  summary?: string;
  answerSections: {
    id: string;
    title: string;
    fields: {
      id: string;
      label: string;
      type: string;
      display: string;
      value: unknown;
    }[];
  }[];
  files: {
    id: string;
    name: string;
    mime: string;
    size: number;
    url: string;
    fieldId: string;
  }[];
  pricing: {
    quantity: number;
    baseFen: number;
    subtotalFen: number;
    freightFen: number;
    taxFen: number;
    totalFen: number;
    subtotal: string;
    freight: string;
    tax: string;
    total: string;
    lines: {
      key: string;
      name: string;
      spec: string;
      quantity: number;
      unitPrice: string;
      amount: string;
      role: string;
    }[];
  };
  createdAt: string;
  updatedAt: string;
  downloadUrl: string;
  subtotal: string;
  tax: string;
  freight: string;
  total: string;
  totalFen: number;
};
