-- Settings → Profile account email. Additive, safe on SQLite.
ALTER TABLE "User" ADD COLUMN "email" TEXT NOT NULL DEFAULT '';
