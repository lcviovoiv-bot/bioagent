-- Explicit migration; exec frame evidence never settles a task.
CREATE TABLE A1ExecAdmission (
 dispatchId TEXT NOT NULL, sequence INTEGER NOT NULL CHECK(typeof(sequence)='integer' AND sequence BETWEEN 1 AND 100),
 operationId TEXT NOT NULL UNIQUE, slot TEXT NOT NULL CHECK(slot=('tool:'||sequence)), payloadDigest TEXT NOT NULL CHECK(length(payloadDigest)=64 AND payloadDigest NOT GLOB '*[^0-9a-f]*'),
 containerId TEXT NOT NULL CHECK(length(containerId)=64 AND containerId NOT GLOB '*[^0-9a-f]*'), daemonId TEXT NOT NULL, language TEXT NOT NULL CHECK(language IN ('python','bash','r')),
 sourceSha256 TEXT NOT NULL CHECK(length(sourceSha256)=64 AND sourceSha256 NOT GLOB '*[^0-9a-f]*'), maxRuntimeMs BIGINT NOT NULL CHECK(typeof(maxRuntimeMs)='integer' AND maxRuntimeMs BETWEEN 1 AND 604800000),
 admittedAtMs BIGINT NOT NULL CHECK(typeof(admittedAtMs)='integer' AND admittedAtMs BETWEEN 0 AND 9007199254740991), deadlineMs BIGINT NOT NULL CHECK(typeof(deadlineMs)='integer' AND deadlineMs BETWEEN 0 AND 9007199254740991 AND deadlineMs>admittedAtMs AND deadlineMs-admittedAtMs<=2000),
 state TEXT NOT NULL CHECK(state IN ('admitted','finished','unknown')), responseDigest TEXT,
 PRIMARY KEY(dispatchId,sequence), UNIQUE(dispatchId,slot),
 CHECK((state='finished' AND responseDigest IS NOT NULL AND length(responseDigest)=64 AND responseDigest NOT GLOB '*[^0-9a-f]*') OR (state<>'finished' AND responseDigest IS NULL))
);
CREATE TRIGGER A1ExecAdmission_immutable BEFORE UPDATE ON A1ExecAdmission WHEN OLD.state<>'admitted' OR NEW.state NOT IN ('finished','unknown') OR NEW.dispatchId IS NOT OLD.dispatchId OR NEW.sequence IS NOT OLD.sequence OR NEW.operationId IS NOT OLD.operationId OR NEW.slot IS NOT OLD.slot OR NEW.payloadDigest IS NOT OLD.payloadDigest OR NEW.containerId IS NOT OLD.containerId OR NEW.daemonId IS NOT OLD.daemonId OR NEW.language IS NOT OLD.language OR NEW.sourceSha256 IS NOT OLD.sourceSha256 OR NEW.maxRuntimeMs IS NOT OLD.maxRuntimeMs OR NEW.admittedAtMs IS NOT OLD.admittedAtMs OR NEW.deadlineMs IS NOT OLD.deadlineMs BEGIN SELECT RAISE(ABORT,'exec_admission_immutable'); END;
CREATE TRIGGER A1ExecAdmission_no_delete BEFORE DELETE ON A1ExecAdmission BEGIN SELECT RAISE(ABORT,'exec_admission_immutable'); END;
CREATE TRIGGER A1ExecAdmission_no_replace BEFORE INSERT ON A1ExecAdmission WHEN EXISTS(SELECT 1 FROM A1ExecAdmission WHERE (dispatchId=NEW.dispatchId AND (sequence=NEW.sequence OR slot=NEW.slot)) OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'exec_admission_immutable'); END;
