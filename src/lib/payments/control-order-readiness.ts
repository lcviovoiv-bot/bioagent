import type { Prisma, PrismaClient } from "@prisma/client";
import ddl from "./control-order-ddl.json";
import { assertPaymentSchemaReady } from "./payment-readiness";

type Database = Pick<PrismaClient, "$queryRawUnsafe"> | Pick<Prisma.TransactionClient, "$queryRawUnsafe">;
type Row = Record<string, unknown>;
const normalize = (value: unknown) => typeof value === "string" ? value.trim().replace(/;$/, "") : "";
const tables = new Set(["ControlPaymentOrder", "PaymentProviderClaim"]);

/** Check all writer guards before accepting orders or moving funds. */
export async function assertControlOrderReady(db: Database): Promise<void> {
  await assertPaymentSchemaReady(db);
  const query = async (sql: string, ...args: unknown[]) => db.$queryRawUnsafe<Row[]>(sql, ...args);
  for (const [name, definition] of Object.entries(ddl)) {
    const rows = await query("SELECT sql FROM sqlite_master WHERE name=? AND type=?", name, tables.has(name) ? "table" : "trigger");
    if (rows.length !== 1 || normalize(rows[0].sql) !== normalize(definition)) throw Error("control_order_schema_not_ready");
  }
  for (const table of tables) {
    const indexes = await query(`PRAGMA index_list("${table}")`);
    for (const index of indexes) {
      if (Number(index.unique) !== 1) continue;
      const name = String(index.name).replaceAll('"', '""');
      const keys = (await query(`PRAGMA index_xinfo("${name}")`)).filter(row => Number(row.key) === 1);
      const names = keys.map(row => row.name).join(",");
      const allowed = table === "ControlPaymentOrder" ? ["id"] : ["providerTxnKey", "paymentKey", "ownerKind,ownerOrderId"];
      if (Number(index.partial) !== 0 || !allowed.includes(names) || keys.some(row => row.coll !== "BINARY")) throw Error("control_order_schema_not_ready");
    }
  }
  const allowedTriggers = new Set([...Object.keys(ddl).filter(name => !tables.has(name)), "payment_snapshot_insert", "payment_snapshot_update", "payment_snapshot_delete"]);
  const triggers = await query("SELECT name FROM sqlite_master WHERE type='trigger' AND tbl_name IN ('PaymentOrder','ControlPaymentOrder','PaymentProviderClaim')");
  if (triggers.some(row => !allowedTriggers.has(String(row.name)))) throw Error("control_order_schema_not_ready");
  const checks = [
    `SELECT 1 FROM PaymentProviderClaim c WHERE NOT EXISTS
      (SELECT 1 FROM PaymentOrder p WHERE c.ownerKind='local-order' AND p.id=c.ownerOrderId AND p.providerTxnKey=c.providerTxnKey)
      AND NOT EXISTS (SELECT 1 FROM ControlPaymentOrder p WHERE c.ownerKind='control-order' AND p.id=c.ownerOrderId AND p.providerTxnKey=c.providerTxnKey) LIMIT 1`,
    "SELECT 1 FROM PaymentProviderClaim WHERE paymentKey COLLATE BINARY IS NOT ('payment:'||ownerOrderId) COLLATE BINARY LIMIT 1",
    `SELECT 1 FROM PaymentOrder p WHERE p.providerTxnKey IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM PaymentProviderClaim c WHERE c.ownerKind='local-order' AND c.ownerOrderId=p.id AND c.providerTxnKey=p.providerTxnKey) LIMIT 1`,
    `SELECT 1 FROM ControlPaymentOrder p WHERE p.providerTxnKey IS NOT NULL AND NOT EXISTS
      (SELECT 1 FROM PaymentProviderClaim c WHERE c.ownerKind='control-order' AND c.ownerOrderId=p.id AND c.providerTxnKey=p.providerTxnKey) LIMIT 1`,
  ];
  for (const sql of checks) if ((await query(sql)).length) throw Error("control_order_schema_not_ready");
}
