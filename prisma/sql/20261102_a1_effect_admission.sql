CREATE TABLE A1EffectAdmission (
 dispatchId TEXT NOT NULL, phase TEXT NOT NULL CHECK(phase IN ('docker_create','docker_start')),
 operationId TEXT NOT NULL UNIQUE, payloadDigest TEXT NOT NULL, daemonId TEXT NOT NULL,
 containerId TEXT, createdContainerId TEXT,
 admittedAtMs BIGINT NOT NULL, deadlineMs BIGINT NOT NULL,
 PRIMARY KEY(dispatchId,phase),
 CHECK((phase='docker_create' AND containerId IS NULL) OR (phase='docker_start' AND length(containerId)=64))
);
CREATE TRIGGER A1EffectAdmission_immutable BEFORE UPDATE ON A1EffectAdmission WHEN NEW.dispatchId IS NOT OLD.dispatchId OR NEW.phase IS NOT OLD.phase OR NEW.operationId IS NOT OLD.operationId OR NEW.payloadDigest IS NOT OLD.payloadDigest OR NEW.daemonId IS NOT OLD.daemonId OR NEW.containerId IS NOT OLD.containerId OR NEW.admittedAtMs IS NOT OLD.admittedAtMs OR NEW.deadlineMs IS NOT OLD.deadlineMs OR OLD.createdContainerId IS NOT NULL OR OLD.phase<>'docker_create' OR NEW.createdContainerId IS NULL OR length(NEW.createdContainerId)<>64 OR NEW.createdContainerId GLOB '*[^0-9a-f]*' BEGIN SELECT RAISE(ABORT,'effect_admission_immutable'); END;
CREATE TRIGGER A1EffectAdmission_no_delete BEFORE DELETE ON A1EffectAdmission BEGIN SELECT RAISE(ABORT,'effect_admission_immutable'); END;
CREATE TRIGGER A1EffectAdmission_no_replace BEFORE INSERT ON A1EffectAdmission WHEN EXISTS(SELECT 1 FROM A1EffectAdmission WHERE (dispatchId=NEW.dispatchId AND phase=NEW.phase) OR operationId=NEW.operationId) BEGIN SELECT RAISE(ABORT,'effect_admission_immutable'); END;
