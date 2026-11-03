-- Explicit migration only. Never reset an existing counter.
BEGIN IMMEDIATE;
CREATE TABLE IF NOT EXISTS A1DispatchEpoch (
 id INTEGER PRIMARY KEY CHECK(id=1),
 epoch BIGINT NOT NULL CHECK(typeof(epoch)='integer' AND epoch BETWEEN 0 AND 9007199254740991)
);
INSERT INTO A1DispatchEpoch(id,epoch) SELECT 1,0 WHERE NOT EXISTS(SELECT 1 FROM A1DispatchEpoch);
CREATE TRIGGER IF NOT EXISTS A1DispatchEpoch_monotonic BEFORE UPDATE ON A1DispatchEpoch WHEN NEW.id<>OLD.id OR NEW.epoch<>OLD.epoch+1 BEGIN SELECT RAISE(ABORT,'epoch_must_increment'); END;
CREATE TRIGGER IF NOT EXISTS A1DispatchEpoch_no_delete BEFORE DELETE ON A1DispatchEpoch BEGIN SELECT RAISE(ABORT,'epoch_no_delete'); END;
CREATE TRIGGER IF NOT EXISTS A1DispatchEpoch_no_replace BEFORE INSERT ON A1DispatchEpoch WHEN EXISTS(SELECT 1 FROM A1DispatchEpoch) BEGIN SELECT RAISE(ABORT,'epoch_no_replace'); END;
COMMIT;
