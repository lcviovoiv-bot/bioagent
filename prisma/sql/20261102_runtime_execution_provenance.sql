CREATE TABLE IF NOT EXISTS RuntimeExecutionProvenance (
 runId TEXT NOT NULL PRIMARY KEY, userId TEXT NOT NULL, projectId TEXT NOT NULL,
 protocol TEXT NOT NULL CHECK(protocol='dispatch-provenance-v1'),
 state TEXT NOT NULL CHECK(state IN ('pristine','started'))
);
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionProvenance_no_delete BEFORE DELETE ON RuntimeExecutionProvenance BEGIN SELECT RAISE(ABORT,'provenance_no_delete'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionProvenance_no_replace BEFORE INSERT ON RuntimeExecutionProvenance WHEN EXISTS (SELECT 1 FROM RuntimeExecutionProvenance WHERE runId=NEW.runId) BEGIN SELECT RAISE(ABORT,'provenance_no_replace'); END;
CREATE TRIGGER IF NOT EXISTS RuntimeExecutionProvenance_immutable BEFORE UPDATE ON RuntimeExecutionProvenance WHEN NEW.runId<>OLD.runId OR NEW.userId<>OLD.userId OR NEW.projectId<>OLD.projectId OR NEW.protocol<>OLD.protocol OR (OLD.state='started' AND NEW.state<>'started') BEGIN SELECT RAISE(ABORT,'provenance_immutable'); END;
