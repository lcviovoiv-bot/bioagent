import type { Prisma, PrismaClient } from "@prisma/client";
import ddl from "./migration-ddl.json";

type Database = Pick<PrismaClient, "$queryRawUnsafe"> | Pick<Prisma.TransactionClient, "$queryRawUnsafe">;
type Row = Record<string, unknown>;
const norm = (value: unknown) => typeof value === "string" ? value.trim().replace(/;$/, "") : "";
const fields = ["currency", "quoteVersion", "paymentMode", "merchantAppId", "merchantId", "walletAuthority", "providerTxnKey", "controlProtocolVersion", "controlLedgerInstanceId", "controlRecipientUserId", "controlRecipientSubject", "controlWriterEpoch", "controlReceiptCreatedAt"];

/** Fail closed if the reviewed transaction binding constraints are not installed. */
export async function assertPaymentSchemaReady(db: Database): Promise<void> {
  const query = async (sql: string, ...args: unknown[]) => db.$queryRawUnsafe<Row[]>(sql, ...args);
  const table = await query("SELECT sql FROM sqlite_master WHERE type = ? AND name = ?", "table", "PaymentOrder");
  if (table.length !== 1 || typeof table[0].sql !== "string" || /\bcollate\b/i.test(table[0].sql)) throw Error("payment_schema_not_ready");
  const columns = await query('PRAGMA table_info("PaymentOrder")');
  const byName = new Map(columns.map(c => [c.name, c]));
  for (const name of ["id", "userId", "channel", "instrument", "amountFen", "providerOrderId", "status", "controlCreditStatus", "controlLedgerId", "controlCreditKey"]) {
    const c = byName.get(name);
    if (!c || String(c.type).toUpperCase() !== (name === "amountFen" ? "INTEGER" : "TEXT") || Number(c.notnull) !== 1 || (name === "id" && Number(c.pk) !== 1)) throw Error("payment_schema_not_ready");
  }
  if (columns.filter(c => Number(c.pk) !== 0).length !== 1) throw Error("payment_schema_not_ready");
  for (const name of fields) {
    const c = byName.get(name);
    if (!c || String(c.type).toUpperCase() !== (name === "controlProtocolVersion" ? "INTEGER" : "TEXT") || Number(c.notnull) !== 0 || c.dflt_value !== null || Number(c.pk) !== 0) throw Error("payment_schema_not_ready");
  }
  const indexes = await query('PRAGMA index_list("PaymentOrder")');
  for (const idx of indexes) {
    if (Number(idx.unique) !== 1) continue;
    const name = String(idx.name);
    const quoted = '"' + name.replaceAll('"', '""') + '"';
    const cols = await query(`PRAGMA index_info(${quoted})`);
    const keys = (await query(`PRAGMA index_xinfo(${quoted})`)).filter(r => Number(r.key) === 1);
    if (Number(idx.partial) !== 0 || cols.length !== 1 || !["id", "providerTxnKey"].includes(String(cols[0].name)) || keys.length !== 1 || keys[0].coll !== "BINARY") throw Error("payment_schema_not_ready");
  }
  const invalid = await query("SELECT 1 FROM PaymentOrder WHERE providerTxnKey = '' OR (providerTxnKey IS NOT NULL AND typeof(providerTxnKey) <> 'text') LIMIT 1");
  if (invalid.length) throw Error("payment_schema_not_ready");
  for (const [name, sql] of Object.entries(ddl.triggers)) {
    const rows = await query("SELECT sql FROM sqlite_master WHERE type = ? AND name = ? AND tbl_name = ?", "trigger", name, "PaymentOrder");
    if (rows.length !== 1 || norm(rows[0].sql) !== norm(sql)) throw Error("payment_schema_not_ready");
  }
  const index = await query("SELECT sql FROM sqlite_master WHERE type = ? AND name = ? AND tbl_name = ?", "index", "payment_provider_txn_key_unique", "PaymentOrder");
  if (index.length !== 1 || norm(index[0].sql) !== norm(ddl.index)) throw Error("payment_schema_not_ready");
}
