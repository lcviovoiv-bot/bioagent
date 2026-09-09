import { NextResponse } from "next/server";
import { DEMO_USER_ID } from "@/lib/format";
import * as tools from "@/lib/tools";

function auth(req: Request) {
  const header = req.headers.get("authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "");
  const expected = process.env.TOOL_API_TOKEN || "demo-tool-token";
  if (token && token !== expected) return false;
  return true;
}

export async function GET(req: Request, ctx: { params: Promise<{ name: string }> }) {
  if (!auth(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { name } = await ctx.params;
  const url = new URL(req.url);
  const q = url.searchParams;
  const userId = q.get("userId") || DEMO_USER_ID;
  try {
    switch (name) {
      case "search_knowledge": {
        const { searchKnowledge, excerptKnowledge } = await import("@/lib/knowledge");
        return NextResponse.json(
          searchKnowledge(q.get("q") || "").map((d) => ({
            title: d.title,
            body: excerptKnowledge(d.body, q.get("q") || "", 1200),
          })),
        );
      }
      case "search_catalog": {
        const data = await tools.searchCatalog(q.get("q") || "", {
          brand: q.get("brand") || undefined,
          limit: Number(q.get("limit") || 20),
        });
        return NextResponse.json({
          products: data.products.map(tools.serializeProduct),
          tests: data.tests.map(tools.serializeTest),
        });
      }
      case "get_product": {
        const p = await tools.getProduct(q.get("id") || "");
        if (!p) return NextResponse.json({ error: "not found" });
        const enriched = await tools.withChemTags(p);
        return NextResponse.json(tools.serializeProduct(enriched));
      }
      case "chem_hazard": {
        const { lookupChemHazard, chemInventoryStats } = await import("@/lib/chem-hazard");
        if (q.get("stats") === "1") return NextResponse.json(await chemInventoryStats());
        return NextResponse.json(
          await lookupChemHazard({
            cas: q.get("cas") || "",
            name: q.get("name") || q.get("q") || "",
          }),
        );
      }
      case "get_test_service": {
        const t = await tools.getTestService(q.get("id") || "");
        return NextResponse.json(t ? tools.serializeTest(t) : { error: "not found" });
      }
      case "list_orders": {
        const orders = await tools.listOrders(userId, q.get("status") || undefined);
        return NextResponse.json(orders.map((o) => tools.serializeOrder(o as never)));
      }
      case "get_order": {
        const o = await tools.getOrder(userId, q.get("id") || "");
        return NextResponse.json(o ? tools.serializeOrder(o as never) : { error: "not found" });
      }
      case "list_addresses":
        return NextResponse.json(await tools.listAddresses(userId));
      case "list_cart":
        return NextResponse.json(await tools.listCart(userId));
      case "compare_catalog": {
        const { compareAndQuote, compareByCas } = await import("@/lib/compare");
        const cas = q.get("cas") || "";
        if (cas) {
          return NextResponse.json(
            await compareByCas(cas, {
              quantity: Number(q.get("quantity") || 1),
              packHint: q.get("packSize") || undefined,
              query: q.get("q") || cas,
              userId,
            }),
          );
        }
        return NextResponse.json(await compareAndQuote(q.get("q") || "", userId));
      }
      default:
        return NextResponse.json({ error: `unknown tool ${name}` }, { status: 404 });
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 400 });
  }
}

export async function POST(req: Request, ctx: { params: Promise<{ name: string }> }) {
  if (!auth(req)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { name } = await ctx.params;
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const userId = (body.userId as string) || DEMO_USER_ID;
  try {
    switch (name) {
      case "create_or_update_quote": {
        const lines = (body.lines as { kind: "product" | "test"; refId: string; quantity: number }[]) || [];
        const quote = await tools.createOrUpdateQuote(userId, lines, body.quoteId as string | undefined);
        return NextResponse.json(tools.serializeQuote(quote));
      }
      case "confirm_quote_to_order": {
        const order = await tools.confirmQuoteToOrder(
          userId,
          String(body.quoteId),
          body.addressId as string | undefined,
        );
        const full = await tools.getOrder(userId, order.id);
        return NextResponse.json(tools.serializeOrder(full as never));
      }
      case "mock_pay": {
        const o = await tools.mockPay(userId, String(body.orderId), body.method === "transfer" ? "transfer" : "wechat");
        const full = await tools.getOrder(userId, o.id);
        return NextResponse.json(tools.serializeOrder(full as never));
      }
      case "confirm_receive": {
        const o = await tools.confirmReceive(userId, String(body.orderId));
        return NextResponse.json({ id: o.id, status: o.status });
      }
      case "upsert_address":
        return NextResponse.json(
          await tools.upsertAddress(userId, body as Parameters<typeof tools.upsertAddress>[1]),
        );
      case "apply_invoice":
        return NextResponse.json(
          await tools.applyInvoice(userId, {
            orderId: body.orderId as string | undefined,
            type: body.type === "special" ? "special" : "normal",
            email: String(body.email || "linyan@demo.edu.cn"),
            status: "issued",
          }),
        );
      case "apply_after_sale":
        return NextResponse.json(
          await tools.applyAfterSale(userId, {
            orderId: String(body.orderId),
            type: String(body.type || "return"),
            reason: String(body.reason || ""),
            opened: Boolean(body.opened),
            batchNo: body.batchNo as string | undefined,
          }),
        );
      case "request_document":
        return NextResponse.json(
          await tools.requestDocument(String(body.refId), body.kind === "sds" ? "sds" : "coa"),
        );
      case "handoff_to_human":
        return NextResponse.json(await tools.handoffToHuman(userId, String(body.reason || "")));
      case "chem_hazard": {
        const { lookupChemHazard, chemInventoryStats } = await import("@/lib/chem-hazard");
        if (body.stats) return NextResponse.json(await chemInventoryStats());
        return NextResponse.json(
          await lookupChemHazard({
            cas: String(body.cas || ""),
            name: String(body.name || body.q || ""),
          }),
        );
      }
      case "compare_catalog": {
        const { compareAndQuote, compareByCas, compareReagents } = await import("@/lib/compare");
        const cas = String(body.cas || "");
        if (cas) {
          return NextResponse.json(
            await compareByCas(cas, {
              quantity: Number(body.quantity || 1),
              packHint: body.packSize ? String(body.packSize) : undefined,
              query: String(body.query || body.q || cas),
              userId,
            }),
          );
        }
        const rawNeeds = (body.needs as { query?: string; quantity?: number }[]) || [];
        if (rawNeeds.length) {
          const needs = rawNeeds.map((n) => ({
            query: String(n.query || ""),
            quantity: Number(n.quantity || 1),
          }));
          return NextResponse.json(await compareReagents(needs, userId));
        }
        const q = String(body.query || body.q || "");
        return NextResponse.json(await compareAndQuote(q, userId));
      }
      case "add_to_cart":
        await tools.addToCart(
          userId,
          String(body.refId),
          Number(body.quantity || 1),
          body.kind ? String(body.kind) : undefined,
        );
        return NextResponse.json(await tools.listCart(userId));
      case "compare_cart":
        return NextResponse.json(await tools.compareCart(userId));
      case "checkout_cart":
        return NextResponse.json(tools.serializeQuote(await tools.checkoutCart(userId)));
      case "remove_from_cart":
        await tools.removeFromCart(
          userId,
          String(body.refId),
          body.kind ? String(body.kind) : undefined,
        );
        return NextResponse.json(await tools.listCart(userId));
      case "update_cart":
        await tools.updateCartQty(
          userId,
          String(body.refId),
          Number(body.quantity || 0),
          body.kind ? String(body.kind) : undefined,
        );
        return NextResponse.json(await tools.listCart(userId));
      default:
        return NextResponse.json({ error: `unknown tool ${name}` }, { status: 404 });
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "error" }, { status: 400 });
  }
}
