"""Explicit, additive-only SQLite migration. Defaults to inspection; never creates a database."""
from pathlib import Path
import argparse
import json
import re
import sqlite3

TABLES = {'AgentRun','AgentRunEvent','AgentToolInvocation','AgentPlanRevision','AgentArtifact','PlatformConfig','PlatformConfigChange','Organization','OrganizationMember','OrganizationEntitlement','OrganizationUsageWindow','OrganizationUsageReservation'}

def statements():
    root=Path(__file__).resolve().parents[1]/'prisma'/'sql'
    result=[]
    for name in ['20261021_agent_runtime.sql','20261021_biomni_control.sql']:
        text=(root/name).read_text(encoding='utf-8-sig')
        text='\n'.join(line for line in text.splitlines() if not line.strip().startswith('--'))
        for value in text.split(';'):
            value=value.strip()
            if not value: continue
            match=re.match(r'^CREATE (?:TABLE IF NOT EXISTS "([^"\n]+)"|(?:UNIQUE )?INDEX IF NOT EXISTS "[^"\n]+" ON "([^"\n]+)")',value)
            if not match or (match.group(1) or match.group(2)) not in TABLES:
                raise ValueError('Refusing non-allowlisted additive SQL')
            result.append(value)
    return result

def migrate(path: Path, apply=False):
    path=path.resolve(strict=True)
    if not path.is_file():raise ValueError('Expected an existing SQLite file')
    connection=sqlite3.connect(path.as_uri()+('?mode=rw' if apply else '?mode=ro'),uri=True)
    try:
        before={row[0] for row in connection.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        protected=before-TABLES-{'sqlite_sequence'}
        counts={table:connection.execute('SELECT COUNT(*) FROM "'+table.replace('"','""')+'"').fetchone()[0] for table in protected}
        missing=sorted(TABLES-before)
        if apply:
            connection.execute('BEGIN IMMEDIATE')
            for sql in statements():
                connection.execute(sql)
                if sql.startswith('CREATE TABLE IF NOT EXISTS "AgentRun"'):
                    columns={row[1] for row in connection.execute('PRAGMA table_info("AgentRun")')}
                    if 'billingSettledAt' not in columns:
                        connection.execute('ALTER TABLE "AgentRun" ADD COLUMN "billingSettledAt" DATETIME')
            for sql in statements():
                table=re.match(r'^CREATE TABLE IF NOT EXISTS "([^"]+)"',sql)
                if table:
                    expected=set(re.findall(r'^\s*"([^"]+)"',sql,re.MULTILINE))
                    actual={row[1] for row in connection.execute('PRAGMA table_info("'+table.group(1)+'")')}
                    if expected-actual:raise ValueError('Existing new-feature table has incompatible columns: '+table.group(1))
            for table,count in counts.items():
                if connection.execute('SELECT COUNT(*) FROM "'+table.replace('"','""')+'"').fetchone()[0]!=count:
                    raise ValueError('Existing table row count changed')
            connection.commit()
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
