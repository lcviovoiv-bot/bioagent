"""Image-side input bootstrap, then the EXISTING A1 typed-source frame loop.

This process is payload, not authority. Its input manifest comes only from the
guardian's pinned attach channel before generated code runs. No principal, vault
path, socket, or receipt is sent to it. A bounded virtual EOF separates the sealed
BA1IN stream from the following unchanged A1 JSON-line protocol.
"""
import json
import os
import struct
import sys

if __name__=='__main__':
    sys.path.insert(0,'/opt/bioagent/lib')

from a1_docker_input_stream import _validate, receive_sealed_descriptors

MAGIC=b'BA1BOOT\x01'
MAX_MANIFEST=16384


def _exact(stream,count):
    parts=[]
    while count:
        block=stream.read(count)
        if not isinstance(block,bytes) or not block or len(block)>count:
            raise ValueError('bootstrap_truncated')
        parts.append(block); count-=len(block)
    return b''.join(parts)


def _unique(pairs):
    result={}
    for key,value in pairs:
        if key in result: raise ValueError('bootstrap_duplicate_key')
        result[key]=value
    return result


def read_manifest(stream):
    if _exact(stream,len(MAGIC))!=MAGIC: raise ValueError('bootstrap_protocol_invalid')
    size=struct.unpack('!I',_exact(stream,4))[0]
    if not 0<size<=MAX_MANIFEST: raise ValueError('bootstrap_manifest_invalid')
    manifest=json.loads(_exact(stream,size).decode('utf-8'),object_pairs_hook=_unique,
                        parse_constant=lambda _: (_ for _ in ()).throw(ValueError()))
    items=_validate(manifest)
    # BA1IN v1 header is 6-byte magic, 32-byte digest, 4-byte item count.
    size=42+sum(item['size'] for item in items)
    return manifest,size


class BoundedInput:
    def __init__(self,stream,length): self.stream,self.remaining=stream,length
    def read(self,size=-1):
        if self.remaining==0: return b''
        size=self.remaining if size<0 else min(size,self.remaining)
        data=self.stream.read(size)
        if not isinstance(data,bytes) or len(data)>size: raise ValueError('bootstrap_stream_invalid')
        self.remaining-=len(data)
        return data


def bootstrap(stream):
    manifest,length=read_manifest(stream)
    section=BoundedInput(stream,length)
    descriptors=receive_sealed_descriptors(section,manifest)
    if section.remaining: raise ValueError('bootstrap_stream_truncated')
    # /work is an exact size-bounded private tmpfs, owned by payload UID. The
    # original bytes stay in sealed memfds; aliases reveal no host filesystem.
    os.mkdir('/work/inputs',0o700)
    for alias,fd in descriptors.items():
        os.symlink('/proc/'+str(os.getpid())+'/fd/'+str(fd),'/work/inputs/'+alias)
    return descriptors


def main():
    descriptors=bootstrap(sys.stdin.buffer)
    try:
        os.chdir('/work')
        import a1_sandbox_payload
        return a1_sandbox_payload.main()
    finally:
        for fd in descriptors.values():
            try: os.close(fd)
            except OSError: pass


if __name__=='__main__':
    try: raise SystemExit(main())
    except Exception: raise SystemExit(78) from None
