"""Fixed test peer. No path/SQL CLI and no production connection support."""
import json
import os
import pathlib
import sqlite3
import stat
import tempfile

def require(condition):
    if not condition:
        raise RuntimeError('temporary fixture ownership or mode rejected')

root = pathlib.Path(os.environ['T35_ROOT'])
require(root.is_absolute() and root.parent.resolve() == pathlib.Path(tempfile.gettempdir()).resolve())
require(root.name.startswith('t35-prisma-') and root.resolve() == root)
owner = json.loads((root / 'owner.json').read_text())
require(owner['nonce'] == os.environ['T35_NONCE'] and owner['root'] == str(root))
db = root / 'owned.sqlite'
for item, dev, ino in [(root, owner['rootDev'], owner['rootIno']), (db, owner['dbDev'], owner['dbIno'])]:
    info = item.lstat()
    require(not stat.S_ISLNK(info.st_mode) and not getattr(info, 'st_file_attributes', 0) & 0x400)
    # libuv reports Windows' 32-bit volume serial; Python 3.12 exposes 64 bits.
    volume = info.st_dev & 0xffffffff if os.name == 'nt' else info.st_dev
    require((str(volume), str(info.st_ino)) == (dev, ino))
connection = sqlite3.connect(db.as_uri() + '?mode=rw', uri=True, timeout=0)
connection.enable_load_extension(False)
def authorize(action, one, two, database, trigger):
    if action in (sqlite3.SQLITE_ATTACH, sqlite3.SQLITE_DETACH):
        return sqlite3.SQLITE_DENY
    if action == sqlite3.SQLITE_FUNCTION and (two or one or '').lower() == 'load_extension':
        return sqlite3.SQLITE_DENY
    return sqlite3.SQLITE_OK
connection.set_authorizer(authorize)
try:
    mode = connection.execute('PRAGMA journal_mode').fetchone()[0]
    require(mode == 'wal')
    databases = connection.execute('PRAGMA database_list').fetchall()
    require(len(databases) == 1 and pathlib.Path(databases[0][2]).resolve() == db)
    if os.environ.get('T35_PEER_PROBE') == '1':
        rejected = []
        for sql, params in [("ATTACH DATABASE ':memory:' AS forbidden", ()), ('VACUUM INTO ?', (str(root / 'forbidden.sqlite'),)), ("SELECT load_extension('forbidden')", ())]:
            try:
                connection.execute(sql, params)
            except sqlite3.DatabaseError as error:
                require('not authorized' in str(error).lower() or 'authorization denied' in str(error).lower())
                rejected.append(error.sqlite_errorcode)
            else:
                raise RuntimeError('authorizer isolation probe escaped')
        require(not (root / 'forbidden.sqlite').exists())
        print(json.dumps({'result': 'isolated', 'rejected': rejected}))
    else:
        connection.execute('BEGIN IMMEDIATE')
        connection.execute("UPDATE AdminSession SET revokedAt=1 WHERE id='browser-session'")
        connection.commit()
        print(json.dumps({'result': 'revoked', 'mode': mode, 'engine': sqlite3.sqlite_version, 'busyTimeout': 0}))
except sqlite3.OperationalError as error:
    print(json.dumps({'result': 'error', 'code': error.sqlite_errorcode, 'name': error.sqlite_errorname, 'mode': mode, 'engine': sqlite3.sqlite_version, 'busyTimeout': 0}))
finally:
    connection.close()
