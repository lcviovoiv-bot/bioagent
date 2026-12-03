-- column ShareLink.replayOptionsJson
ALTER TABLE "ShareLink" ADD COLUMN "replayOptionsJson" TEXT NOT NULL DEFAULT '{}';
