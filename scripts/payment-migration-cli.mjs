// Requires a Node release providing node:sqlite (Node 22.13+ or 23.4+).
import { DatabaseSync } from 'node:sqlite';
import { lstatSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { migratePaymentOrders, assertPaymentMigrationReady } from './payment-migration.mjs';

const args = process.argv.slice(2);
if (args.length !== 2 || !['--apply', '--check'].includes(args[0]) || !isAbsolute(args[1])) {
  console.error('Usage: node payment-migration-cli.mjs (--apply|--check) ABSOLUTE_EXISTING_DATABASE_PATH');
  process.exitCode = 2;
} else {
  let db;
  try {
    if (!lstatSync(args[1]).isFile()) throw Error('database_path_must_be_existing_regular_file');
    db = new DatabaseSync(args[1], { readOnly: args[0] === '--check' });
    if (args[0] === '--apply') migratePaymentOrders(db);
    else assertPaymentMigrationReady(db);
    console.log(args[0] === '--apply' ? 'migration_applied' : 'migration_ready');
  } catch (error) {
    console.error(`migration_failed: ${error instanceof Error ? error.message : 'unknown_error'}`);
    process.exitCode = 1;
  } finally { db?.close(); }
}
