-- 20261110: Pro subscription checkout, entitlement and Biomni-style usage meter.
-- Additive only. Safe to re-run.

CREATE TABLE IF NOT EXISTS "ProCheckout" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "paymentOrderId" TEXT NOT NULL UNIQUE,
  "cycle" TEXT NOT NULL,
  "amountFen" INTEGER NOT NULL,
  "termDays" INTEGER NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'pending',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "paidAt" DATETIME,
  CONSTRAINT "ProCheckout_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ProCheckout_userId_createdAt_idx" ON "ProCheckout"("userId", "createdAt");

CREATE TABLE IF NOT EXISTS "ProSubscription" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "paymentOrderId" TEXT NOT NULL UNIQUE,
  "checkoutId" TEXT NOT NULL UNIQUE,
  "cycle" TEXT NOT NULL,
  "amountFen" INTEGER NOT NULL,
  "startsAt" DATETIME NOT NULL,
  "endsAt" DATETIME NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'active',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ProSubscription_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ProSubscription_userId_status_endsAt_idx" ON "ProSubscription"("userId", "status", "endsAt");

CREATE TABLE IF NOT EXISTS "SubscriptionUsage" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "dayKey" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "refId" TEXT NOT NULL,
  "fenEquivalent" INTEGER NOT NULL,
  "points" INTEGER NOT NULL,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SubscriptionUsage_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "SubscriptionUsage_userId_kind_refId_key" ON "SubscriptionUsage"("userId", "kind", "refId");
CREATE INDEX IF NOT EXISTS "SubscriptionUsage_userId_dayKey_idx" ON "SubscriptionUsage"("userId", "dayKey");

CREATE TABLE IF NOT EXISTS "JobPriority" (
  "jobId" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL,
  "priority" INTEGER NOT NULL DEFAULT 0,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "JobPriority_priority_idx" ON "JobPriority"("priority");
