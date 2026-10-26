import { DatabaseSync } from "node:sqlite";
import { lstatSync, mkdtempSync, readFileSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** Test-only bootstrap; the returned closure can touch only its own new DB. */
export function createNotificationMigrationFixture(prefix: string) {
  if (!/^[A-Za-z0-9_-]+$/.test(prefix)) throw new Error("invalid_fixture_prefix");
  const root = mkdtempSync(join(tmpdir(), prefix));
  const path = join(root, "fixture.db");
  const initial = new DatabaseSync(path);
  initial.exec("PRAGMA user_version=0");
  initial.close();
  let installed = false;
  return {
    root,
    path,
    installCanonicalNotifications() {
      if (installed) throw new Error("notification_fixture_already_initialized");
      if (lstatSync(root).isSymbolicLink() || lstatSync(path).isSymbolicLink()
        || lstatSync(path).nlink !== 1 || realpathSync(root) !== resolve(root)
        || realpathSync(path) !== resolve(path)) throw new Error("notification_fixture_path_changed");
      const db = new DatabaseSync(path);
      try {
        db.exec("BEGIN IMMEDIATE");
        // Prisma cannot express the migration's notification CHECK constraints.
        // Rebuild only empty, newly-owned fixture tables before seeding data;
        // never use this helper as an existing-database migration.
        const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
        for (const table of tables) {
          const identifier = String(table.name).replaceAll('"', '""');
          const row = db.prepare(`SELECT COUNT(*) AS count FROM "${identifier}"`).get();
          if (row?.count !== 0) throw new Error("notification_fixture_requires_empty_database");
        }
        db.exec('DROP TABLE IF EXISTS "NotificationDelivery"; DROP TABLE IF EXISTS "NotificationTemplate";');
        db.exec(readFileSync(new URL("../../prisma/sql/20261023_notification_inbox_v1.sql", import.meta.url), "utf8"));
        db.exec("COMMIT");
        installed = true;
      } catch (error) {
        db.exec("ROLLBACK");
        throw error;
      } finally {
        db.close();
      }
    },
  };
}
