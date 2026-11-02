"""Experimental sealed-input stream: no approval, Docker lifecycle or cleanup proof.

The trusted controller supplies the same verified manifest to sender and receiver;
input bytes and all received messages remain untrusted. The transport must supply
bounded, interruptible reads/writes and a global deadline. Do not register until
approval binding, Docker identity, cancellation and cleanup are integrated.
"""
from __future__ import annotations
import hashlib
import hmac
import os
import re
import stat
import struct
try:
    import fcntl
except ImportError:
    fcntl = None

_MAGIC = b'BA1IN\x01'
_CHUNK = 65536
_MAX_TOTAL = 256 * 1024 * 1024
_ALIAS = re.compile(r'f_[A-Za-z0-9][A-Za-z0-9_-]{0,61}\Z')
_DIGEST = re.compile(r'[0-9a-f]{64}\Z')

class InputStreamError(Exception):
    pass


def _validate(manifest):
    if not isinstance(manifest, dict) or set(manifest) != {'requestDigest','inputs'} or not _DIGEST.fullmatch(manifest.get('requestDigest', '')):
        raise InputStreamError('manifest_invalid')
    items=manifest['inputs']
    if not isinstance(items,list) or len(items)>12: raise InputStreamError('manifest_invalid')
    seen=set(); total=0
    for x in items:
        if (not isinstance(x,dict) or set(x)!={'alias','size','sha256'} or not isinstance(x['alias'],str)
            or not _ALIAS.fullmatch(x['alias']) or x['alias'] in seen or type(x['size']) is not int
            or x['size']<0 or not isinstance(x['sha256'],str) or not _DIGEST.fullmatch(x['sha256'])):
            raise InputStreamError('manifest_invalid')
        seen.add(x['alias']); total+=x['size']
    if total>_MAX_TOTAL: raise InputStreamError('manifest_invalid')
    return items


def _write(stream, data):
    view=memoryview(data)
    while view:
        count=stream.write(view)
        if type(count) is not int or count<=0 or count>len(view): raise InputStreamError('stream_write_failed')
        view=view[count:]


def _read(stream, size):
    parts=[]
    while size:
        block=stream.read(min(size,_CHUNK))
        if not isinstance(block,bytes) or not block or len(block)>size: raise InputStreamError('stream_truncated')
        parts.append(block); size-=len(block)
    return b''.join(parts)


def send_sealed(stream, snapshot, manifest):
    items=_validate(manifest)
    if fcntl is None or not hasattr(os,'pread') or set(snapshot.descriptors)!=set(x['alias'] for x in items):
        raise InputStreamError('sealed_snapshot_invalid')
    required=fcntl.F_SEAL_SEAL|fcntl.F_SEAL_SHRINK|fcntl.F_SEAL_GROW|fcntl.F_SEAL_WRITE
    for item in items:
        fd=snapshot.descriptors[item['alias']]
        try:
            valid = fcntl.fcntl(fd,fcntl.F_GET_SEALS)&required == required and os.fstat(fd).st_size == item['size']
        except (OSError, TypeError, ValueError):
            valid = False
        if not valid: raise InputStreamError('sealed_snapshot_invalid')
        digest=hashlib.sha256(); offset=0
        while offset<item['size']:
            block=os.pread(fd,min(_CHUNK,item['size']-offset),offset)
            if not block: raise InputStreamError('sealed_snapshot_invalid')
            digest.update(block); offset+=len(block)
        if not hmac.compare_digest(digest.hexdigest(),item['sha256']): raise InputStreamError('sealed_digest_mismatch')
    _write(stream,_MAGIC+bytes.fromhex(manifest['requestDigest'])+struct.pack('!I',len(items)))
    for item in items:
        fd=snapshot.descriptors[item['alias']]; digest=hashlib.sha256(); offset=0
        while offset<item['size']:
            block=os.pread(fd,min(_CHUNK,item['size']-offset),offset)
            if not block: raise InputStreamError('sealed_snapshot_invalid')
            digest.update(block);_write(stream,block);offset+=len(block)
        if not hmac.compare_digest(digest.hexdigest(),item['sha256']): raise InputStreamError('sealed_digest_mismatch')
    if hasattr(stream,'flush'): stream.flush()


def receive_sealed(stream, directory_fd, manifest):
    """Materialize into a new private empty dir held by trusted container bootstrap.

    This function does not remove partial files on failure: the caller must
    quarantine the entire container and treat cleanup as unknown until verified.
    It must run before any model-generated code and receive an immutable manifest
    from a trusted launch channel, independently of the byte stream.
    """
    items=_validate(manifest)
    st=os.fstat(directory_fd)
    if not stat.S_ISDIR(st.st_mode) or st.st_uid!=os.getuid() or stat.S_IMODE(st.st_mode)!=0o700:
        raise InputStreamError('input_directory_invalid')
    if os.listdir(directory_fd): raise InputStreamError('input_directory_not_empty')
    header=_read(stream,len(_MAGIC)+32+4)
    if header!=_MAGIC+bytes.fromhex(manifest['requestDigest'])+struct.pack('!I',len(items)):
        raise InputStreamError('stream_binding_invalid')
    for item in items:
        fd=os.open(item['alias'],os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600,dir_fd=directory_fd)
        try:
            h=hashlib.sha256(); remaining=item['size']
            while remaining:
                block=_read(stream,min(_CHUNK,remaining));h.update(block);remaining-=len(block)
                view=memoryview(block)
                while view:
                    n=os.write(fd,view)
                    if n<=0: raise InputStreamError('stream_write_failed')
                    view=view[n:]
            if not hmac.compare_digest(h.hexdigest(),item['sha256']): raise InputStreamError('stream_digest_mismatch')
            os.fchmod(fd,0o400)
        finally: os.close(fd)


def receive_sealed_descriptors(stream, manifest):
    """Receive into Linux sealed memfds; caller owns and must close each fd.

    The manifest and deadline must come from trusted bootstrap. The dedicated
    stream must reach EOF within the caller deadline before generated code starts. On failure all returned
    descriptors are closed and the enclosing run must remain quarantined.
    Mapping aliases to payload-visible paths and inheritance across subprocesses
    require a separately reviewed controller integration.
    """
    from a1_docker_sealed import seal_approved_chunks
    items=_validate(manifest)
    header=_read(stream,len(_MAGIC)+32+4)
    if header!=_MAGIC+bytes.fromhex(manifest['requestDigest'])+struct.pack('!I',len(items)):
        raise InputStreamError('stream_binding_invalid')
    descriptors={}
    try:
        for item in items:
            def chunks(size=item['size']):
                remaining=size
                while remaining:
                    block=_read(stream,min(_CHUNK,remaining));remaining-=len(block);yield block
            descriptors[item['alias']]=seal_approved_chunks(chunks(),expected_size=item['size'],
                expected_sha256=item['sha256'],max_bytes=_MAX_TOTAL)
        # The caller supplies a dedicated, deadline-bound stream. EOF is part
        # of the protocol: a valid prefix with a trailing suffix is rejected.
        if stream.read(1) != b'': raise InputStreamError('stream_trailing_data')
        return descriptors
    except BaseException:
        for fd in descriptors.values():
            try: os.close(fd)
            except OSError: pass
        raise
