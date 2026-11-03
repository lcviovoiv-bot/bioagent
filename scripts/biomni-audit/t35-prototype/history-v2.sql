CREATE TABLE PlatformConfigChange_v2 (
 id TEXT NOT NULL PRIMARY KEY, namespace TEXT NOT NULL, key TEXT NOT NULL,
 requestId TEXT NOT NULL UNIQUE, version INTEGER NOT NULL CHECK(typeof(version)='integer' AND version BETWEEN 1 AND 2147483647),
 beforeJson TEXT NOT NULL, afterJson TEXT NOT NULL, reason TEXT NOT NULL,
 adminUserId TEXT NOT NULL, createdAt DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
 operationKind TEXT NOT NULL, expectedVersion INTEGER, rollbackTargetChangeId TEXT, requestPayloadHash TEXT,
 CHECK ((operationKind='legacy' AND expectedVersion IS NULL AND rollbackTargetChangeId IS NULL AND requestPayloadHash IS NULL)
 OR (operationKind IN ('publish','rollback') AND typeof(expectedVersion)='integer' AND expectedVersion>=0 AND version=expectedVersion+1
 AND typeof(requestPayloadHash)='text' AND length(requestPayloadHash)=64 AND length(CAST(requestPayloadHash AS BLOB))=64 AND requestPayloadHash NOT GLOB '*[^0-9a-f]*'
 AND ((operationKind='publish' AND rollbackTargetChangeId IS NULL) OR (operationKind='rollback' AND typeof(rollbackTargetChangeId)='text' AND length(rollbackTargetChangeId)>0))))
);
-- INSTALL AFTER RENAME
CREATE UNIQUE INDEX PlatformConfigChange_namespace_key_version ON PlatformConfigChange(namespace,key,version);
CREATE INDEX PlatformConfigChange_namespace_key_createdAt_idx ON PlatformConfigChange(namespace,key,createdAt);
CREATE TRIGGER PlatformConfigChange_no_update BEFORE UPDATE ON PlatformConfigChange BEGIN SELECT RAISE(ABORT,'history_immutable'); END;
CREATE TRIGGER PlatformConfigChange_no_delete BEFORE DELETE ON PlatformConfigChange BEGIN SELECT RAISE(ABORT,'history_immutable'); END;
CREATE TRIGGER PlatformConfigChange_new_binding BEFORE INSERT ON PlatformConfigChange
WHEN NEW.operationKind='legacy' OR (NEW.operationKind='rollback' AND NOT EXISTS (
 SELECT 1 FROM PlatformConfigChange WHERE id=NEW.rollbackTargetChangeId AND namespace=NEW.namespace AND key=NEW.key AND version<=NEW.expectedVersion
)) BEGIN SELECT RAISE(ABORT,'history_binding_required'); END;
CREATE TRIGGER PlatformConfigChange_no_replace BEFORE INSERT ON PlatformConfigChange
WHEN EXISTS(SELECT 1 FROM PlatformConfigChange WHERE id=NEW.id OR requestId=NEW.requestId OR (namespace=NEW.namespace AND key=NEW.key AND version=NEW.version))
BEGIN SELECT RAISE(ABORT,'history_identity_conflict'); END;
