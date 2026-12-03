"""Explicit, additive-only SQLite migration. Defaults to inspection; never creates a database."""
from pathlib import Path
import argparse
import json
import re
import sqlite3

TABLES = {'AgentRun','AgentRunEvent','AgentToolInvocation','AgentPlanRevision','AgentArtifact','PlatformConfig','PlatformConfigChange','Organization','OrganizationMember','OrganizationEntitlement','OrganizationUsageWindow','OrganizationUsageReservation','OrganizationAuditEvent'}

# WB3A (20261023): notification inbox tables get their own allowlist branch so
# the historical TABLES set (and the missing_before count tests rely on) stays
# byte-identical. Only the exact hardcoded table/index DDL below passes; every
# other statement shape still has to clear the original gates.
NOTIFICATION_TABLES = {'NotificationTemplate','NotificationDelivery'}
NOTIFICATION_SQL = '20261023_notification_inbox_v1.sql'
NOTIFICATION_DDL = {
    'CREATE TABLE IF NOT EXISTS "NotificationTemplate" ("id" TEXT NOT NULL PRIMARY KEY, "key" TEXT NOT NULL, "title" TEXT NOT NULL, "body" TEXT NOT NULL, "enabled" BOOLEAN NOT NULL DEFAULT true, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "updatedAt" DATETIME NOT NULL)',
    'CREATE UNIQUE INDEX IF NOT EXISTS "NotificationTemplate_key_key" ON "NotificationTemplate"("key")',
    'CREATE TABLE IF NOT EXISTS "NotificationDelivery" ("id" TEXT NOT NULL PRIMARY KEY, "templateId" TEXT, "recipientUserId" TEXT NOT NULL, "organizationId" TEXT, "eventKey" TEXT NOT NULL, "channel" TEXT NOT NULL DEFAULT \'in_app\', "status" TEXT NOT NULL DEFAULT \'recorded\', "title" TEXT NOT NULL, "body" TEXT NOT NULL, "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP, "readAt" DATETIME, CHECK ("channel" = \'in_app\'), CHECK ("status" = \'recorded\'))',
    'CREATE UNIQUE INDEX IF NOT EXISTS "NotificationDelivery_recipientUserId_eventKey_key" ON "NotificationDelivery"("recipientUserId", "eventKey")',
    'CREATE INDEX IF NOT EXISTS "NotificationDelivery_recipientUserId_createdAt_id_idx" ON "NotificationDelivery"("recipientUserId", "createdAt", "id")',
}

# WB-03R (20261023): first-reserve resource snapshot columns. Expectations are
# hardcoded here so a tampered SQL file cannot weaken the enforcement triggers.
RESERVATION_SNAPSHOT_COLUMNS = {'cpus':'INTEGER','memMb':'INTEGER'}
RESERVATION_TRIGGERS = {
    'OrganizationUsageReservation_snapshot_required': """CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_snapshot_required" BEFORE INSERT ON "OrganizationUsageReservation" WHEN typeof(NEW."cpus") <> 'integer' OR NEW."cpus" < 1 OR NEW."cpus" > 9007199254740991 OR typeof(NEW."memMb") <> 'integer' OR NEW."memMb" < 1 OR NEW."memMb" > 9007199254740991 BEGIN SELECT RAISE(ABORT, 'organization_reservation_snapshot_required'); END""",
    'OrganizationUsageReservation_immutable_identity_snapshot': """CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_immutable_identity_snapshot" BEFORE UPDATE ON "OrganizationUsageReservation" WHEN NEW."id" IS NOT OLD."id" OR NEW."organizationId" IS NOT OLD."organizationId" OR NEW."userId" IS NOT OLD."userId" OR NEW."jobId" IS NOT OLD."jobId" OR NEW."windowKey" IS NOT OLD."windowKey" OR NEW."timezone" IS NOT OLD."timezone" OR NEW."reservedFen" IS NOT OLD."reservedFen" OR NEW."cpus" IS NOT OLD."cpus" OR NEW."memMb" IS NOT OLD."memMb" OR NEW."createdAt" IS NOT OLD."createdAt" BEGIN SELECT RAISE(ABORT, 'organization_reservation_immutable'); END""",
    'OrganizationUsageReservation_no_replace': """CREATE TRIGGER IF NOT EXISTS "OrganizationUsageReservation_no_replace" BEFORE INSERT ON "OrganizationUsageReservation" WHEN EXISTS ( SELECT 1 FROM "OrganizationUsageReservation" WHERE "id" = NEW."id" OR "jobId" = NEW."jobId" ) BEGIN SELECT RAISE(ABORT, 'organization_reservation_key_conflict'); END""",
}

# Biomni capture entities (20261110): Project/Task/Message/ToolCall/File/ResultFile.
# Created by the production path (BIOMNI_SKIP_DB_PUSH=1 -> this file is the create
# path) and by scripts/biomni-schema-backfill.py, which reads the same SQL. Until
# now the python entrypoint never applied it, so a database bootstrapped through
# this script silently lacked all six tables. Kept in its own allowlist so the
# historical TABLES set (and the missing_before==13 contract) stays unchanged.
BIOMNI_ENTITY_TABLES = {'BiomniProject','BiomniTask','BiomniMessage','BiomniToolCall','BiomniFile','BiomniResultFile'}
BIOMNI_ENTITIES_SQL = '20261110_biomni_entities_create.sql'

def split_statements(text):
    """SQLite knows whether a semicolon terminates a trigger body or its CREATE.

    This is a splitter, not a safety boundary. `sqlite3.complete_statement()` is
    a heuristic over a statement's tail, so the allowlist in statements() must
    still fail closed for anything that is not exactly one known statement
    instead of trusting that every value here is a single statement.
    """
    pending=''
    for char in text:
        pending+=char
        if char==';' and sqlite3.complete_statement(pending):
            yield pending.strip().removesuffix(';').strip()
            pending=''
    if pending.strip():raise ValueError('Incomplete additive SQL')

def assert_single_statement(value):
    """Reject a value that still carries a statement boundary the splitter missed.

    Belt to the allowlist's braces: if split_statements() were ever wrong about a
    boundary, two statements would arrive glued together and the ^CREATE
    regexes in statements() would inspect only the leading one. A trigger body
    is the only legitimate place a ';' survives (BEGIN ... SELECT RAISE(...);
    END), and every trigger is compared byte-for-byte with a hardcoded
    expectation, so a second statement smuggled in there still fails the gate.
    """
    if ';' in value and not re.match(r'^CREATE TRIGGER\b',value,re.IGNORECASE):
        raise ValueError('Refusing non-allowlisted additive SQL')

def normalize_sql(value):return re.sub(r'\s+',' ',value).strip().rstrip(';')

def stored_sql(sql):return normalize_sql(re.sub(r' IF NOT EXISTS', '', sql, count=1))

def normalize_notification_sql(value):
    return re.sub(r'\s*([(),])\s*',r'\1',normalize_sql(value))

def strip_check_constraints(sql):
    """Remove table-level CHECK(...) clauses before comparison.

    The applier hardcodes CHECK ("channel" = 'in_app') / CHECK ("status" =
    'recorded') as a fail-closed guard that `prisma db push` cannot emit for
    plain String fields on SQLite. A db-push-then-apply flow therefore has a
    stored table WITHOUT those CHECKs, while an applier-built table has them.
    Both shapes share the exact same column layout, so the comparison ignores
    CHECK constraints rather than treating the applier's own hardening as drift.
    """
    result=[]
    i=0
    while i < len(sql):
        match=re.search(r'CHECK\s*\(',sql[i:])
        if not match:
            result.append(sql[i:])
            break
        start=i+match.start()
        result.append(sql[i:start])
        depth=0
        k=start+match.end()-match.start()-1  # index of '(' after CHECK
        while k < len(sql):
            if sql[k]=='(':
                depth+=1
            elif sql[k]==')':
                depth-=1
                if depth==0:
                    break
            k+=1
        prefix=result.pop() if result else ''
        prefix=re.sub(r',\s*$','',prefix)
        result.append(prefix)
        i=k+1
    return ''.join(result).strip()

def validate_notification_schema(connection, require_all=False):
    for sql in statements():
        if not sql.startswith('CREATE TABLE IF NOT EXISTS "Notification') and not re.match(r'^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "Notification',sql):
            continue
        table=re.match(r'^CREATE TABLE IF NOT EXISTS "([^"]+)"',sql)
        index=re.match(r'^CREATE (?:UNIQUE )?INDEX IF NOT EXISTS "([^"]+)"',sql)
        name=table.group(1) if table else index.group(1)
        expected_type='table' if table else 'index'
        row=connection.execute('SELECT type,sql FROM sqlite_master WHERE name=?',(name,)).fetchone()
        if not row:
            if require_all:raise ValueError('Missing notification schema object: '+name)
            continue
        expected=normalize_notification_sql(strip_check_constraints(stored_sql(sql)))
        if row[0]!=expected_type or not row[1] or normalize_notification_sql(strip_check_constraints(row[1]))!=expected:
            message='Incompatible existing notification table: ' if expected_type=='table' else 'Incompatible notification enforcement: '
            raise ValueError(message+name)

def statements():
    root=Path(__file__).resolve().parents[1]/'prisma'/'sql'
    result=[]
    notification_seen=set()
    notification_expected={normalize_notification_sql(value) for value in NOTIFICATION_DDL}
    for name in ['20261021_agent_runtime.sql','20261021_biomni_control.sql','20261022_organization_audit.sql','20261023_organization_reservation_resources.sql',NOTIFICATION_SQL,BIOMNI_ENTITIES_SQL]:
        text=(root/name).read_text(encoding='utf-8-sig')
        text='\n'.join(line for line in text.splitlines() if not line.strip().startswith('--'))
        for value in split_statements(text):
            assert_single_statement(value)
            match=re.match(r'^CREATE (?:TABLE IF NOT EXISTS "([^"\n]+)"|(?:UNIQUE )?INDEX IF NOT EXISTS "[^"\n]+" ON "([^"\n]+)")',value)
            trigger=re.fullmatch(r'CREATE TRIGGER IF NOT EXISTS "OrganizationAuditEvent_no_(update|delete)" BEFORE (UPDATE|DELETE) ON "OrganizationAuditEvent"\s+BEGIN\s+SELECT RAISE\(ABORT, \'organization_audit_append_only\'\);\s+END',value)
            trigger_ok=trigger and trigger.group(1).upper()==trigger.group(2)
            replace_trigger='''CREATE TRIGGER IF NOT EXISTS "OrganizationAuditEvent_no_replace" BEFORE INSERT ON "OrganizationAuditEvent"
WHEN EXISTS (SELECT 1 FROM "OrganizationAuditEvent" WHERE "id" = NEW."id" OR ("organizationId" = NEW."organizationId" AND "eventKey" = NEW."eventKey"))
BEGIN SELECT RAISE(ABORT, 'organization_audit_key_conflict'); END'''
            trigger_ok=trigger_ok or normalize_sql(value)==normalize_sql(replace_trigger)
            # WB-03R reservation triggers: accepted only when they byte-match the
            # hardcoded expectations above (after whitespace normalization).
            reservation_trigger=re.match(r'^CREATE TRIGGER IF NOT EXISTS "(OrganizationUsageReservation_[^"]+)"',value)
            if reservation_trigger:
                expected=RESERVATION_TRIGGERS.get(reservation_trigger.group(1))
                trigger_ok=trigger_ok or (expected is not None and normalize_sql(value)==normalize_sql(expected))
            alter=re.fullmatch(r'ALTER TABLE "OrganizationUsageReservation" ADD COLUMN "(cpus|memMb)" INTEGER',value)
            # WB3A: accept only complete, hardcoded notification DDL. A name
            # allowlist would allow a weakened unique index.
            notification_ok=False
            if match and name==NOTIFICATION_SQL:
                normalized=normalize_notification_sql(value)
                notification_ok=normalized in notification_expected
                if notification_ok:
                    if normalized in notification_seen:raise ValueError('Duplicate notification DDL statement')
                    notification_seen.add(normalized)
            # Fail closed: only a CREATE TABLE / CREATE INDEX whose *name* is on
            # an allowlist may pass. The previous form
            # (`allowed_table=not match or ...`) read "this is not a CREATE at
            # all" as "allowed", so a bare `DROP TABLE User;` appended to a
            # migration file cleared the gate and executed — it only failed
            # afterwards on the row-count probe (WB3A, run 47025200268).
            # Triggers and the reservation ALTER still pass through their own
            # exact-match branches above.
            table_name=(match.group(1) or match.group(2)) if match else None
            allowed_table=table_name is not None and (
                table_name in TABLES or (
                    name==BIOMNI_ENTITIES_SQL and table_name in BIOMNI_ENTITY_TABLES))
            if not trigger_ok and not notification_ok and not alter and not allowed_table:
                raise ValueError('Refusing non-allowlisted additive SQL')
            result.append(value)
    if notification_seen!=notification_expected:
        raise ValueError('Notification migration DDL is incomplete')
    return result

def migrate(path: Path, apply=False):
    path=path.resolve(strict=True)
    if not path.is_file():raise ValueError('Expected an existing SQLite file')
    connection=sqlite3.connect(path.as_uri()+('?mode=rw' if apply else '?mode=ro'),uri=True)
    try:
        before={row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        protected=before-{'sqlite_sequence'}
        counts={table:connection.execute('SELECT COUNT(*) FROM "'+table.replace('"','""')+'"').fetchone()[0] for table in protected}
        missing=sorted(TABLES-before)
        if apply:
            connection.execute('BEGIN IMMEDIATE')
            for sql in statements():
                # WB-03R: idempotent ALTER. SQLite has no ADD COLUMN IF NOT
                # EXISTS, so the column check is the idempotence mechanism. A
                # pre-existing column must be a nullable INTEGER or the schema
                # is incompatible (fail closed, rollback everything).
                reservation_alter=re.fullmatch(r'ALTER TABLE "OrganizationUsageReservation" ADD COLUMN "(cpus|memMb)" INTEGER',sql)
                if reservation_alter:
                    column=reservation_alter.group(1)
                    info={row[1]:(row[2],row[3],row[4],row[5]) for row in connection.execute('PRAGMA table_info("OrganizationUsageReservation")')}
                    if column in info:
                        type_name,not_null,default_value,pk=info[column]
                        if type_name.upper()!=RESERVATION_SNAPSHOT_COLUMNS[column] or not_null!=0 or pk!=0 or default_value is not None:
                            raise ValueError('Incompatible reservation snapshot column: '+column)
                        continue
                    if 'OrganizationUsageReservation' not in {row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}:
                        raise ValueError('Reservation snapshot migration requires an existing OrganizationUsageReservation table')
                    connection.execute(sql)
                    continue
                connection.execute(sql)
                if sql.startswith('CREATE TABLE IF NOT EXISTS "AgentRun"'):
                    columns={row[1] for row in connection.execute('PRAGMA table_info("AgentRun")')}
                    if 'billingSettledAt' not in columns:
                        connection.execute('ALTER TABLE "AgentRun" ADD COLUMN "billingSettledAt" DATETIME')
            for sql in statements():
                table=re.match(r'^CREATE TABLE IF NOT EXISTS "([^"]+)"',sql)
                if table:
                    if table.group(1) in NOTIFICATION_TABLES:continue
                    expected=set(re.findall(r'^\s*"([^"]+)"',sql,re.MULTILINE))
                    actual={row[1] for row in connection.execute('PRAGMA table_info("'+table.group(1)+'")')}
                    if expected-actual:raise ValueError('Existing new-feature table has incompatible columns: '+table.group(1))
            columns=connection.execute('PRAGMA table_info("OrganizationAuditEvent")').fetchall()
            audit_create=next(s for s in statements() if s.startswith('CREATE TABLE IF NOT EXISTS "OrganizationAuditEvent"'))
            if {row[1] for row in columns}!=set(re.findall(r'^\s*"([^"]+)"',audit_create,re.MULTILINE)):
                raise ValueError('Incompatible organization audit columns')
            for _,name,type_name,not_null,default_value,pk in columns:
                expected_type='DATETIME' if name=='createdAt' else 'TEXT'
                expected_default='CURRENT_TIMESTAMP' if name=='createdAt' else "'{}'" if name=='detailJson' else None
                if type_name.upper()!=expected_type or not_null!=1 or pk!=(1 if name=='id' else 0) or default_value!=expected_default:
                    raise ValueError('Incompatible organization audit column: '+name)
            if connection.execute('PRAGMA foreign_key_list("OrganizationAuditEvent")').fetchall():
                raise ValueError('Organization audit history must not depend on mutable identity foreign keys')
            for table,count in counts.items():
                if connection.execute('SELECT COUNT(*) FROM "'+table.replace('"','""')+'"').fetchone()[0]!=count:
                    raise ValueError('Existing table row count changed')
            # IF NOT EXISTS must not silently accept missing uniqueness or a
            # pre-existing no-op trigger under the right name.
            for sql in statements():
                match=re.match(r'^CREATE (?:(?:UNIQUE )?INDEX|TRIGGER) IF NOT EXISTS "([^"]+)"',sql)
                if match and match.group(1).startswith('OrganizationAuditEvent_'):
                    row=connection.execute('SELECT sql FROM sqlite_master WHERE name=?',(match.group(1),)).fetchone()
                    expected=normalize_sql(sql).replace(' IF NOT EXISTS','')
                    if not row or normalize_sql(row[0])!=expected:
                        raise ValueError('Incompatible organization audit enforcement: '+match.group(1))
                if match and match.group(1).startswith('OrganizationUsageReservation_'):
                    row=connection.execute('SELECT sql FROM sqlite_master WHERE name=?',(match.group(1),)).fetchone()
                    expected=normalize_sql(sql).replace(' IF NOT EXISTS','')
                    if not row or normalize_sql(row[0])!=expected:
                        raise ValueError('Incompatible reservation enforcement: '+match.group(1))
            validate_notification_schema(connection, require_all=True)
            connection.commit()
        else:
            validate_notification_schema(connection, require_all=False)
        return {'mode':'apply' if apply else 'check','missing_before':missing,'existing_tables_preserved':len(counts),'applied':apply}
    except BaseException:
        connection.rollback()
        raise
    finally:connection.close()

if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('database',type=Path)
    parser.add_argument('--apply',action='store_true')
    args=parser.parse_args()
    print(json.dumps(migrate(args.database,args.apply),indent=2))
