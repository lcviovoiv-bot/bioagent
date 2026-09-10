import { readFileSync } from "fs";
import { join } from "path";
import type { ChatCard } from "@/lib/agent/engine";
import { DEMO_USER_ID } from "@/lib/format";
import { excerptKnowledge, searchKnowledge } from "@/lib/knowledge";
import * as tools from "@/lib/tools";

export function loadSystemPrompt() {
  const base = readFileSync(join(process.cwd(), "integrations/prompts/system.md"), "utf8");
  return `${base}

## 知识库

回答政策、取样、开票、冷链、危化、售后时，必须依据系统提供的「知识库摘录」或 search_knowledge 工具结果。摘录没有的内容明确说不确定，并引导转人工或让用户补充。价格、库存、订单只能来自工具，不能来自知识库臆造。

工具返回的商品/报价/订单会以卡片展示，你的文字简短说明即可。比价仅针对试剂耗材多品牌，检测服务不要拿来比价。购物车可同时放试剂耗材与检测服务，用户可多选检测一并结算。报价必须含运费与税。

单试剂多包装时 compare_catalog 会返回 packGroups（规格价格卡）。此时请用一两句话引导用户点规格卡下单/加购/比价，不要输出大段品牌 Markdown 表；品牌对照留给用户点「比价」后的卡片。`;
}

/** Compact compare payload so DeepSeek sees packGroups within the 8k tool-result cap. */
export function summarizeCompareForModel(cmp: {
  groups: {
    query: string;
    title: string;
    cas: string;
    packSize: string;
    ambiguous: boolean;
    packFocused: boolean;
    options: {
      recommended?: boolean;
      unitPrice: string;
      aloneTotal: string;
      aloneFreight: string;
      discountPercent: number;
      product: { brand: string; sku: string; packSize: string; cas: string };
    }[];
    packGroups: {
      packSize: string;
      spec: string;
      brandCount: number;
      option: {
        unitPrice: string;
        originalUnitPrice: string;
        aloneTotal: string;
        aloneFreight: string;
        discountPercent: number;
        product: { brand: string; sku: string };
      };
    }[];
  }[];
  combo?: { total?: string; savings?: string; freightNote?: string };
}) {
  return {
    ui: "packGroups 为规格价格卡；未指定包装时请引导用户点卡片，勿只写单一包装品牌表",
    combo: cmp.combo
      ? { total: cmp.combo.total, savings: cmp.combo.savings, freightNote: cmp.combo.freightNote }
      : undefined,
    groups: cmp.groups.map((g) => {
      const packCards = (g.packGroups || []).slice(0, 16).map((p) => ({
        packSize: p.packSize || p.spec,
        brand: p.option.product.brand,
        sku: p.option.product.sku,
        unitPrice: p.option.unitPrice,
        originalUnitPrice: p.option.discountPercent > 0 ? p.option.originalUnitPrice : undefined,
        discountPercent: p.option.discountPercent || undefined,
        aloneTotal: p.option.aloneTotal,
        freight: p.option.aloneFreight,
        brandCount: p.brandCount,
      }));
      const showPackUi = !g.ambiguous && !g.packFocused && packCards.length >= 2;
      return {
        query: g.query,
        title: g.title,
        cas: g.cas,
        packSize: g.packSize,
        ambiguous: g.ambiguous,
        packFocused: g.packFocused,
        mode: showPackUi ? "pack_spec_cards" : g.packFocused ? "brand_compare" : "other",
        packGroups: packCards,
        // Only include brand rows when user already pinned a pack
        options: g.packFocused
          ? g.options.slice(0, 8).map((o) => ({
              brand: o.product.brand,
              sku: o.product.sku,
              packSize: o.product.packSize,
              unitPrice: o.unitPrice,
              aloneTotal: o.aloneTotal,
              freight: o.aloneFreight,
              recommended: o.recommended,
              discountPercent: o.discountPercent || undefined,
            }))
          : undefined,
        brandOptionCount: g.options.length,
      };
    }),
  };
}

export const OPENAI_TOOLS = [
  {
    type: "function" as const,
    function: {
      name: "search_knowledge",
      description: "检索知识库（退货政策、开票、冷链危化、取样须知、FAQ 及用户上传资料）",
      parameters: {
        type: "object",
        properties: { q: { type: "string", description: "检索关键词或用户原话" } },
        required: ["q"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "search_catalog",
      description:
        "按产品名称/货号/CAS 检索目录 FTS，只返回前 20–50 条。不同品牌品名可能不同；命中后读取 CAS，再用 compare_catalog(cas) 拉齐各品牌。禁止把全量货盘塞进对话。",
      parameters: {
        type: "object",
        properties: {
          q: { type: "string", description: "名称 / 货号 / CAS / 规格" },
          brand: { type: "string", description: "可选品牌过滤" },
          limit: { type: "integer", description: "1–50，默认 20" },
        },
        required: ["q"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_product",
      description: "按 id / 货号 / CAS 取商品详情",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_test_service",
      description: "按 id / 项目代码取检测服务",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "compare_catalog",
      description:
        "试剂耗材多品牌比价与规格价格卡。优先传 cas：SQL WHERE cas = 规范化CAS（忽略空 CAS），只拉该物质各品牌 SKU，再按包装分组。单试剂多包装时结果含 packGroups（每包装一张价格卡，默认该规格最低到岸价品牌，含运费折扣）；回复应引导用户点规格卡下单/加购，或点「比价」看该规格多品牌。禁止全表扫描。名称检索请先 search_catalog；若命中多个不同 CAS，把候选展示给用户再比。无 CAS 的耗材（枪头/离心管）用 needs.query 走 compareGroup。检测项目不要调用。",
      parameters: {
        type: "object",
        properties: {
          cas: { type: "string", description: "唯一物质标识，如 75-05-8。有 CAS 时优先于名称。" },
          packSize: { type: "string", description: "可选，对齐同一包装（100ml / 4L）再比价" },
          quantity: { type: "integer", description: "数量，默认 1" },
          needs: {
            type: "array",
            items: {
              type: "object",
              properties: {
                query: { type: "string" },
                quantity: { type: "integer" },
              },
              required: ["query"],
            },
          },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "add_to_cart",
      description: "将试剂耗材或检测服务加入购物车。kind 为 product（试剂）或 test（检测）；可不传，系统按货号/项目代码自动识别。",
      parameters: {
        type: "object",
        properties: {
          refId: { type: "string", description: "商品 id/货号，或检测 id/代码（如 TS-SEM）" },
          kind: { type: "string", enum: ["product", "test"] },
          quantity: { type: "integer" },
        },
        required: ["refId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_cart",
      description: "查看购物车（试剂 + 检测）",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "compare_cart",
      description: "对购物车内试剂耗材做多品牌比价并给出最优组合（检测行跳过）",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "checkout_cart",
      description: "按购物车当前行（试剂与检测）生成报价，可一次结算多项检测",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "remove_from_cart",
      description: "从购物车移除试剂或检测",
      parameters: {
        type: "object",
        properties: {
          refId: { type: "string" },
          kind: { type: "string", enum: ["product", "test"] },
        },
        required: ["refId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "update_cart",
      description: "更新购物车数量，quantity 为 0 则删除",
      parameters: {
        type: "object",
        properties: {
          refId: { type: "string" },
          kind: { type: "string", enum: ["product", "test"] },
          quantity: { type: "integer" },
        },
        required: ["refId", "quantity"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "create_or_update_quote",
      description: "生成报价单。lines 为商品或检测行",
      parameters: {
        type: "object",
        properties: {
          lines: {
            type: "array",
            items: {
              type: "object",
              properties: {
                kind: { type: "string", enum: ["product", "test"] },
                refId: { type: "string" },
                quantity: { type: "integer" },
              },
              required: ["kind", "refId", "quantity"],
            },
          },
        },
        required: ["lines"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "confirm_quote_to_order",
      description: "把报价确认成待付款订单",
      parameters: {
        type: "object",
        properties: { quoteId: { type: "string" } },
        required: ["quoteId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_orders",
      description: "列出当前用户订单",
      parameters: {
        type: "object",
        properties: { status: { type: "string" } },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "get_order",
      description: "查询订单详情",
      parameters: {
        type: "object",
        properties: { id: { type: "string" } },
        required: ["id"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "mock_pay",
      description: "模拟支付。method 为 wechat 或 transfer",
      parameters: {
        type: "object",
        properties: {
          orderId: { type: "string" },
          method: { type: "string", enum: ["wechat", "transfer"] },
        },
        required: ["orderId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "confirm_receive",
      description: "确认收货或确认检测报告",
      parameters: {
        type: "object",
        properties: { orderId: { type: "string" } },
        required: ["orderId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "list_addresses",
      description: "列出收货地址",
      parameters: { type: "object", properties: {} },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "apply_invoice",
      description: "申请开票 type=normal 普票 / special 专票",
      parameters: {
        type: "object",
        properties: {
          orderId: { type: "string" },
          type: { type: "string", enum: ["normal", "special"] },
          email: { type: "string" },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "apply_after_sale",
      description: "申请退货或检测异议",
      parameters: {
        type: "object",
        properties: {
          orderId: { type: "string" },
          type: { type: "string" },
          reason: { type: "string" },
          opened: { type: "boolean" },
          batchNo: { type: "string" },
        },
        required: ["orderId", "reason"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "request_document",
      description: "索取 COA 或 SDS",
      parameters: {
        type: "object",
        properties: {
          refId: { type: "string" },
          kind: { type: "string", enum: ["coa", "sds"] },
        },
        required: ["refId"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "handoff_to_human",
      description: "转人工",
      parameters: {
        type: "object",
        properties: { reason: { type: "string" } },
        required: ["reason"],
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "start_test_intake",
      description:
        "开始分析测试委托填写。用户提到 SEM/扫描电镜、ICP/ICP-OES/ICP-MS 或其它已配置委托项目时调用。返回可交互 intake 卡片（字段来自 data/test-intakes/*.json）。",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "用户原话或项目关键词，如 SEM、ICP-OES/MS" },
          testServiceId: { type: "string", description: "可选，如 t-sem / TS-SEM / t-icp-oes-ms" },
          schemaId: { type: "string", description: "可选，如 sem / icp-oes-ms" },
        },
      },
    },
  },
  {
    type: "function" as const,
    function: {
      name: "submit_test_intake",
      description: "提交委托答案并生成检测报价。answers 为字段 id→值；也可只传 sessionId（用已保存答案）。",
      parameters: {
        type: "object",
        properties: {
          sessionId: { type: "string" },
          answers: { type: "object", description: "字段答案补丁" },
        },
        required: ["sessionId"],
      },
    },
  },
];

export async function executeAgentTool(
  name: string,
  args: Record<string, unknown>,
  userId = DEMO_USER_ID,
): Promise<{ json: unknown; cards: ChatCard[] }> {
  switch (name) {
    case "search_knowledge": {
      const hits = searchKnowledge(String(args.q || ""), 5);
      return {
        json: hits.map((h) => ({ title: h.title, body: excerptKnowledge(h.body, String(args.q || ""), 1200) })),
        cards: [],
      };
    }
    case "search_catalog": {
      const limit = Math.min(50, Math.max(1, Number(args.limit || 20)));
      const brand = args.brand ? String(args.brand) : undefined;
      const data = await tools.searchCatalog(String(args.q || ""), { brand, limit });
      const cards: ChatCard[] = [];
      if (data.products.length) cards.push({ kind: "products", items: data.products.map(tools.serializeProduct) });
      const plainTests = data.tests.filter((t) => {
        const item = tools.serializeTest(t);
        return !item.intakeSchemaId;
      });
      if (plainTests.length) cards.push({ kind: "tests", items: plainTests.map(tools.serializeTest) });
      // Single intake-backed test → open form directly
      if (!data.products.length && data.tests.length === 1) {
        const item = tools.serializeTest(data.tests[0]);
        if (item.intakeSchemaId) {
          const { startTestIntake } = await import("@/lib/intake/session");
          try {
            const session = await startTestIntake({
              userId,
              testServiceId: data.tests[0].id,
              schemaId: item.intakeSchemaId,
              query: String(args.q || ""),
            });
            return { json: { products: [], tests: [item] }, cards: [{ kind: "intake", session }] };
          } catch {
            /* fall through */
          }
        }
      }
      return {
        json: {
          products: data.products.map(tools.serializeProduct),
          tests: data.tests.map(tools.serializeTest),
        },
        cards,
      };
    }
    case "get_product": {
      const p = await tools.getProduct(String(args.id || ""));
      if (!p) return { json: { error: "not found" }, cards: [] };
      const item = tools.serializeProduct(p);
      return { json: item, cards: [{ kind: "products", items: [item] }] };
    }
    case "get_test_service": {
      const t = await tools.getTestService(String(args.id || ""));
      if (!t) return { json: { error: "not found" }, cards: [] };
      const item = tools.serializeTest(t);
      const cards: ChatCard[] = [];
      if (item.intakeSchemaId) {
        const { startTestIntake } = await import("@/lib/intake/session");
        try {
          const session = await startTestIntake({ userId, testServiceId: t.id, schemaId: item.intakeSchemaId });
          cards.push({ kind: "intake", session });
        } catch {
          /* ignore */
        }
      }
      if (!cards.length) cards.push({ kind: "tests", items: [item] });
      return { json: item, cards };
    }
    case "compare_catalog": {
      const { compareByCas, compareReagents, parseCompareNeeds } = await import("@/lib/compare");
      const cas = args.cas ? String(args.cas) : "";
      const packFromQuery = (q: string) => {
        const m = q.match(/(\d+(?:\.\d+)?\s*(?:ml|mL|ML|L|l|g|kg|mg|毫升|升|克))/);
        return m?.[1];
      };
      if (cas) {
        // Ignore model-invented packSize unless the user query already pinned a pack —
        // otherwise DeepSeek defaults to 4L and the UI feels like brand-only compare.
        const userQuery = String(args.query || args.q || cas);
        const cmp = await compareByCas(cas, {
          quantity: Number(args.quantity || 1),
          packHint: packFromQuery(userQuery),
          query: userQuery,
          userId,
        });
        const hasCompare = cmp.groups.some(
          (g) => g.options.length || (g.packGroups?.length || 0) > 0,
        );
        const cards: ChatCard[] = hasCompare ? [{ kind: "compare", compare: cmp }] : [];
        return { json: summarizeCompareForModel(cmp), cards };
      }
      let needs = ((args.needs as { query?: string; quantity?: number }[]) || [])
        .filter((n) => n.query)
        .map((n) => ({ query: String(n.query), quantity: Number(n.quantity || 1) }));
      if (!needs.length) {
        needs = parseCompareNeeds(String(args.q || args.query || ""));
      }
      const cmp = await compareReagents(needs, userId);
      const hasCompare = cmp.groups.some(
        (g) => g.options.length || (g.packGroups?.length || 0) > 0,
      );
      const cards: ChatCard[] = hasCompare ? [{ kind: "compare", compare: cmp }] : [];
      return { json: summarizeCompareForModel(cmp), cards };
    }
    case "add_to_cart": {
      await tools.addToCart(
        userId,
        String(args.refId),
        Number(args.quantity || 1),
        args.kind ? String(args.kind) : undefined,
      );
      const cart = await tools.listCart(userId);
      return { json: cart, cards: [{ kind: "cart", cart }] };
    }
    case "list_cart": {
      const cart = await tools.listCart(userId);
      return { json: cart, cards: [{ kind: "cart", cart }] };
    }
    case "compare_cart": {
      const cmp = await tools.compareCart(userId);
      return { json: cmp, cards: [{ kind: "compare", compare: cmp }] };
    }
    case "checkout_cart": {
      const quote = await tools.checkoutCart(userId);
      const q = tools.serializeQuote(quote);
      return { json: q, cards: [{ kind: "quote", quote: q }] };
    }
    case "remove_from_cart": {
      await tools.removeFromCart(
        userId,
        String(args.refId),
        args.kind ? String(args.kind) : undefined,
      );
      const cart = await tools.listCart(userId);
      return { json: cart, cards: [{ kind: "cart", cart }] };
    }
    case "update_cart": {
      await tools.updateCartQty(
        userId,
        String(args.refId),
        Number(args.quantity || 0),
        args.kind ? String(args.kind) : undefined,
      );
      const cart = await tools.listCart(userId);
      return { json: cart, cards: [{ kind: "cart", cart }] };
    }
    case "create_or_update_quote": {
      const lines = (args.lines as { kind: "product" | "test"; refId: string; quantity: number }[]) || [];
      const quote = await tools.createOrUpdateQuote(userId, lines);
      const q = tools.serializeQuote(quote);
      return { json: q, cards: [{ kind: "quote", quote: q }] };
    }
    case "confirm_quote_to_order": {
      const order = await tools.confirmQuoteToOrder(userId, String(args.quoteId));
      const full = await tools.getOrder(userId, order.id);
      const o = tools.serializeOrder(full as never);
      return {
        json: o,
        cards: [
          { kind: "order", order: o },
          {
            kind: "pay",
            orderId: o.id,
            total: o.total,
            bank: "对公转账：户名 演示研域商贸（上海）有限公司，账号 123456789000，开户行 演示银行张江支行。",
          },
        ],
      };
    }
    case "list_orders": {
      const orders = await tools.listOrders(userId, args.status as string | undefined);
      const list = orders.map((o) => tools.serializeOrder(o as never));
      return { json: list, cards: [{ kind: "orders", orders: list }] };
    }
    case "get_order": {
      const o = await tools.getOrder(userId, String(args.id));
      if (!o) return { json: { error: "not found" }, cards: [] };
      const s = tools.serializeOrder(o as never);
      return { json: s, cards: [{ kind: "order", order: s }] };
    }
    case "mock_pay": {
      const paid = await tools.mockPay(
        userId,
        String(args.orderId),
        args.method === "transfer" ? "transfer" : "wechat",
      );
      const full = await tools.getOrder(userId, paid.id);
      const s = tools.serializeOrder(full as never);
      return { json: s, cards: [{ kind: "order", order: s }] };
    }
    case "confirm_receive": {
      const o = await tools.confirmReceive(userId, String(args.orderId));
      return { json: { id: o.id, status: o.status }, cards: [] };
    }
    case "list_addresses":
      return { json: await tools.listAddresses(userId), cards: [] };
    case "apply_invoice": {
      const inv = await tools.applyInvoice(userId, {
        orderId: args.orderId as string | undefined,
        type: args.type === "special" ? "special" : "normal",
        email: String(args.email || "linyan@demo.edu.cn"),
        status: "issued",
      });
      return { json: inv, cards: [] };
    }
    case "apply_after_sale": {
      const row = await tools.applyAfterSale(userId, {
        orderId: String(args.orderId),
        type: String(args.type || "return"),
        reason: String(args.reason || ""),
        opened: Boolean(args.opened),
        batchNo: args.batchNo as string | undefined,
      });
      return { json: row, cards: [] };
    }
    case "request_document": {
      const doc = await tools.requestDocument(String(args.refId), args.kind === "sds" ? "sds" : "coa");
      return {
        json: doc,
        cards: [{ kind: "doc", name: doc.name, docKind: doc.kind, url: doc.url, note: doc.note }],
      };
    }
    case "handoff_to_human": {
      const h = await tools.handoffToHuman(userId, String(args.reason || ""));
      return {
        json: h,
        cards: [{ kind: "handoff", ticketId: h.ticketId, message: h.message }],
      };
    }
    case "start_test_intake": {
      const { startTestIntake } = await import("@/lib/intake/session");
      const session = await startTestIntake({
        userId,
        query: args.query ? String(args.query) : undefined,
        testServiceId: args.testServiceId ? String(args.testServiceId) : undefined,
        schemaId: args.schemaId ? String(args.schemaId) : undefined,
      });
      const cards: ChatCard[] = [];
      cards.push({ kind: "intake", session });
      return { json: session, cards };
    }
    case "submit_test_intake": {
      const { submitTestIntake } = await import("@/lib/intake/session");
      const result = await submitTestIntake(String(args.sessionId), {
        userId,
        answers: (args.answers as Record<string, unknown>) || undefined,
        createQuote: true,
      });
      const cards: ChatCard[] = [{ kind: "intake", session: result.session }];
      if (result.quote) cards.push({ kind: "quote", quote: result.quote });
      return { json: result, cards };
    }
    default:
      return { json: { error: `unknown tool ${name}` }, cards: [] };
  }
}
