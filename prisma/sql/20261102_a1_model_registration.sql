CREATE TABLE A1ModelRegistration (
 dispatchId TEXT NOT NULL PRIMARY KEY, runId TEXT NOT NULL, revisionId TEXT NOT NULL,
 bindingJson TEXT NOT NULL, bindingDigest TEXT NOT NULL,
 ledgerInstanceId TEXT NOT NULL, modelPolicyHash TEXT NOT NULL, approvedContentDigest TEXT NOT NULL,
 contextRegistryDigest TEXT NOT NULL, providerProfileDigest TEXT NOT NULL, registrationDigest TEXT NOT NULL,
 deploymentId TEXT NOT NULL, configVersion BIGINT NOT NULL CHECK(typeof(configVersion)='integer' AND configVersion BETWEEN 1 AND 9007199254740991),
 configHash TEXT NOT NULL, registeredAtMs BIGINT NOT NULL CHECK(typeof(registeredAtMs)='integer' AND registeredAtMs BETWEEN 0 AND 9007199254740991),
 UNIQUE(runId,revisionId),
 CHECK(length(bindingDigest)=64 AND bindingDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(ledgerInstanceId)=64 AND ledgerInstanceId NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(modelPolicyHash)=64 AND modelPolicyHash NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(approvedContentDigest)=64 AND approvedContentDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(contextRegistryDigest)=64 AND contextRegistryDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(providerProfileDigest)=64 AND providerProfileDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(registrationDigest)=64 AND registrationDigest NOT GLOB '*[^0-9a-f]*'),
 CHECK(length(configHash)=64 AND configHash NOT GLOB '*[^0-9a-f]*')
);
CREATE TRIGGER A1ModelRegistration_no_update BEFORE UPDATE ON A1ModelRegistration BEGIN SELECT RAISE(ABORT,'model_registration_immutable'); END;
CREATE TRIGGER A1ModelRegistration_no_delete BEFORE DELETE ON A1ModelRegistration BEGIN SELECT RAISE(ABORT,'model_registration_immutable'); END;
CREATE TRIGGER A1ModelRegistration_no_replace BEFORE INSERT ON A1ModelRegistration WHEN EXISTS(SELECT 1 FROM A1ModelRegistration WHERE dispatchId=NEW.dispatchId OR (runId=NEW.runId AND revisionId=NEW.revisionId)) BEGIN SELECT RAISE(ABORT,'model_registration_immutable'); END;
