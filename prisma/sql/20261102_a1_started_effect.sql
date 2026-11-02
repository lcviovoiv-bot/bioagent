-- Explicit installation only; observation is not cleanup or usage evidence.
CREATE TABLE A1StartedEffect (
 dispatchId TEXT NOT NULL PRIMARY KEY, operationId TEXT NOT NULL UNIQUE,
 containerId TEXT NOT NULL, daemonId TEXT NOT NULL, payloadDigest TEXT NOT NULL,
 observedAtMs BIGINT NOT NULL
);
CREATE TRIGGER A1StartedEffect_no_update BEFORE UPDATE ON A1StartedEffect BEGIN SELECT RAISE(ABORT,'started_effect_immutable'); END;
CREATE TRIGGER A1StartedEffect_no_delete BEFORE DELETE ON A1StartedEffect BEGIN SELECT RAISE(ABORT,'started_effect_immutable'); END;
CREATE TRIGGER A1StartedEffect_no_replace BEFORE INSERT ON A1StartedEffect WHEN EXISTS(SELECT 1 FROM A1StartedEffect WHERE dispatchId=NEW.dispatchId OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'started_effect_immutable'); END;
