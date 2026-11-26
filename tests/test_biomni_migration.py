import importlib.util
from pathlib import Path
import re
import sqlite3
import tempfile
import unittest
from contextlib import closing

ROOT=Path(__file__).resolve().parents[1]
spec=importlib.util.spec_from_file_location('migration',ROOT/'scripts'/'apply-biomni-schema.py')
migration=importlib.util.module_from_spec(spec)
spec.loader.exec_module(migration)


def model_columns():
    """Column names per Prisma model: the only authority on which columns are live."""
    models={}
    current=None
    for line in (ROOT/'prisma'/'schema.prisma').read_text(encoding='utf-8').splitlines():
        header=re.match(r'model\s+(\w+)\s*\{',line)
        if header:
            current=header.group(1);models[current]=[];continue
        if current and line.startswith('}'):
            current=None;continue
        column=re.match(r'\s{2}(\w+)\s+\S',line) if current else None
        if column and not column.group(1).startswith('@'):
            models[current].append(column.group(1))
    return models


def declared_columns(create_table):
    """Split a CREATE TABLE body on top-level commas; keep real column definitions."""
    body=create_table[create_table.index('(')+1:create_table.rindex(')')]
    depth=0
    parts=[]
    current=''
    for char in body:
        if char=='(':depth+=1
        elif char==')':depth-=1
        if char==',' and depth==0:
            parts.append(current);current=''
        else:
            current+=char
    parts.append(current)
    columns=[]
    for part in parts:
        name=re.match(r'\s*"(\w+)"\s+\w',part)
        if name:columns.append(name.group(1))
    return columns

class MigrationTest(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='biomni-migration-')
        self.path=Path(self.temp.name)/'isolated.db'
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute('CREATE TABLE User (id TEXT PRIMARY KEY, note TEXT)')
            c.execute("INSERT INTO User VALUES ('sentinel','preserved')")

    def tearDown(self):self.temp.cleanup()

    def test_check_does_not_mutate(self):
        before=self.path.read_bytes()
        result=migration.migrate(self.path)
        self.assertEqual(13,len(result['missing_before']))
        self.assertEqual(before,self.path.read_bytes())

    def test_apply_twice_preserves_legacy_data(self):
        migration.migrate(self.path,True)
        self.assertEqual([],migration.migrate(self.path,True)['missing_before'])
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual([('sentinel','preserved')],c.execute('SELECT * FROM User').fetchall())
            self.assertEqual(0,c.execute('SELECT COUNT(*) FROM AgentRun').fetchone()[0])

    def test_conflicting_table_rolls_back_all_new_tables(self):
        with closing(sqlite3.connect(self.path)) as c, c:c.execute('CREATE TABLE Organization (id TEXT)')
        with self.assertRaisesRegex(ValueError,'incompatible columns'):migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual([],c.execute("SELECT name FROM sqlite_master WHERE name='AgentRun'").fetchall())
            self.assertEqual(1,c.execute('SELECT COUNT(*) FROM User').fetchone()[0])

    def test_missing_database_is_not_created(self):
        path=self.path.with_name('must-not-create.db')
        with self.assertRaises(FileNotFoundError):migration.migrate(path,True)
        self.assertFalse(path.exists())

    def audit_row(self,connection):
        connection.execute('INSERT INTO OrganizationAuditEvent (id,organizationId,eventKey,actorKind,actorId,actorRole,action,resourceType,resourceId,outcome,requestId,payloadHash) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
            ('audit1','org-a','event1','user','ordinary-user','member','organization.summary.read','organization','org-a','success','request1','a'*64))

    def test_tenant_audit_does_not_require_admin_identity_and_survives_repeat(self):
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c,c:self.audit_row(c)
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertEqual([('ordinary-user','org-a')],c.execute('SELECT actorId,organizationId FROM OrganizationAuditEvent').fetchall())
            self.assertEqual([],c.execute('PRAGMA foreign_key_list(OrganizationAuditEvent)').fetchall())

    def test_audit_rows_are_immutable_and_keys_are_unique_per_organization(self):
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c,c:
            self.audit_row(c)
            for sql in ["UPDATE OrganizationAuditEvent SET outcome='denied'",'DELETE FROM OrganizationAuditEvent']:
                with self.assertRaisesRegex(sqlite3.IntegrityError,'organization_audit_append_only'):c.execute(sql)
            c.execute('PRAGMA recursive_triggers=OFF')
            with self.assertRaisesRegex(sqlite3.IntegrityError,'organization_audit_key_conflict'):
                c.execute('INSERT OR REPLACE INTO OrganizationAuditEvent SELECT * FROM OrganizationAuditEvent')
            with self.assertRaises(sqlite3.IntegrityError):self.audit_row(c)

    def test_same_named_noop_trigger_rolls_back(self):
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c,c:
            c.execute('DROP TRIGGER OrganizationAuditEvent_no_update')
            c.execute('CREATE TRIGGER OrganizationAuditEvent_no_update BEFORE UPDATE ON OrganizationAuditEvent BEGIN SELECT 1; END;')
        with self.assertRaisesRegex(ValueError,'audit enforcement'):migration.migrate(self.path,True)

    def test_wrong_unique_index_is_rejected(self):
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c,c:
            c.execute('DROP INDEX OrganizationAuditEvent_organizationId_eventKey_key')
            c.execute('CREATE INDEX OrganizationAuditEvent_organizationId_eventKey_key ON OrganizationAuditEvent(eventKey)')
        with self.assertRaisesRegex(ValueError,'audit enforcement'):migration.migrate(self.path,True)

    def test_existing_audit_wrong_column_type_is_rejected(self):
        table=next(s for s in migration.statements() if s.startswith('CREATE TABLE IF NOT EXISTS "OrganizationAuditEvent"'))
        with closing(sqlite3.connect(self.path)) as c,c:c.execute(table.replace('"actorId" TEXT NOT NULL','"actorId" INTEGER NOT NULL'))
        with self.assertRaisesRegex(ValueError,'audit column'):migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertFalse(c.execute("SELECT 1 FROM sqlite_master WHERE name='AgentRun'").fetchall())

    def test_upgrades_existing_runtime_without_touching_rows(self):
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c, c:
            c.execute('DROP INDEX "AgentRun_status_billingSettledAt_idx"')
            c.execute('ALTER TABLE "AgentRun" DROP COLUMN "billingSettledAt"')
            c.execute('INSERT INTO "AgentRun" (id,userId,projectId,engineVersion,idempotencyKey,inputHash) VALUES (?,?,?,?,?,?)',('run','user','project','v1','key','hash'))
        migration.migrate(self.path,True)
        with closing(sqlite3.connect(self.path)) as c:
            self.assertIn('billingSettledAt',{row[1] for row in c.execute('PRAGMA table_info("AgentRun")')})
            self.assertEqual([('run',None)],c.execute('SELECT id,billingSettledAt FROM "AgentRun"').fetchall())

    def test_python_entrypoint_creates_biomni_entity_tables(self):
        """A database bootstrapped by this applier must carry the six capture tables.

        20261110_biomni_entities_create.sql is part of the production create path
        and of scripts/biomni-schema-backfill.py, but it was missing from the
        hardcoded list this entrypoint applies: anyone who built a database with
        `python scripts/apply-biomni-schema.py` got 15 tables and no Biomni*
        capture tables at all. The contract on the historical TABLES set
        (missing_before==13) is unchanged — the entity file has its own allowlist.
        """
        self.assertEqual(13,len(migration.migrate(self.path)['missing_before']))
        migration.migrate(self.path,True)
        tables=('BiomniProject','BiomniTask','BiomniMessage','BiomniToolCall','BiomniFile','BiomniResultFile')
        with closing(sqlite3.connect(self.path)) as c:
            names={row[0] for row in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        for table in tables:self.assertIn(table,names)

    def test_bootstrap_ddl_declares_no_retired_model_column(self):
        """A column the Prisma model dropped must not survive in the bootstrap DDL.

        AgentRun."planId" is the regression this guards: schema.prisma and
        20261117_drop_analysis_plan.sql retired the analysis-plan column, but the
        base DDL kept declaring it. A fresh `prisma db push` database then carried
        every live column except that one, so migrate() reported "Existing
        new-feature table has incompatible columns: AgentRun" forever and took the
        whole nightly agent-guards step down with it. The DDL is the bootstrap for
        new databases, so it may lag behind the model (model-only columns are
        fine) but it must never re-declare a retired one.
        """
        models=model_columns()
        retired={}
        for statement in migration.statements():
            match=re.match(r'CREATE TABLE IF NOT EXISTS "(\w+)"\s*\(',statement)
            if not match:continue
            table=match.group(1)
            self.assertIn(table,models,'bootstrap DDL creates a table with no Prisma model: '+table)
            stale=set(declared_columns(statement))-set(models[table])
            if stale:retired[table]=sorted(stale)
        self.assertEqual({},retired,'bootstrap DDL re-declares columns the Prisma model dropped; delete them and let the drop migration own the change')



if __name__=='__main__':unittest.main()
