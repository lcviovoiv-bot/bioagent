"""Bounded stage-boundary tests. Linux sealed-memfd/real-image QA is separate."""
import io
import json
from pathlib import Path
import struct
import sys
import unittest

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_guardian_payload_bootstrap import MAGIC,MAX_MANIFEST,read_manifest,BoundedInput
from a1_docker_input_stream import InputStreamError


class BootstrapBoundaryTests(unittest.TestCase):
    def encode(self,manifest):
        raw=json.dumps(manifest,separators=(',',':')).encode()
        return MAGIC+struct.pack('!I',len(raw))+raw

    def test_exact_input_section_never_consumes_next_source_frame(self):
        manifest={'requestDigest':'a'*64,'inputs':[{'alias':'f_input','size':3,'sha256':'b'*64}]}
        body=b'BA1IN\x01'+bytes.fromhex('a'*64)+struct.pack('!I',1)+b'123'
        next_frame=b'{"id":"next","language":"python","code":"x=1"}\n'
        stream=io.BytesIO(self.encode(manifest)+body+next_frame)
        decoded,length=read_manifest(stream)
        self.assertEqual(decoded,manifest); self.assertEqual(length,len(body))
        bounded=BoundedInput(stream,length)
        self.assertEqual(bounded.read(10000),body)
        self.assertEqual(bounded.read(1),b'')
        self.assertEqual(stream.read(),next_frame)

    def test_empty_input_still_requires_exact_ba1in_header(self):
        manifest={'requestDigest':'a'*64,'inputs':[]}
        _,length=read_manifest(io.BytesIO(self.encode(manifest)))
        self.assertEqual(length,42)

    def test_duplicate_manifest_key_refused(self):
        raw=b'{"requestDigest":"'+b'a'*64+b'","inputs":[],"inputs":[]}'
        with self.assertRaises(ValueError): read_manifest(io.BytesIO(MAGIC+struct.pack('!I',len(raw))+raw))

    def test_oversize_truncation_and_extra_manifest_fields_refused(self):
        for raw in (MAGIC+struct.pack('!I',MAX_MANIFEST+1),MAGIC+b'\0',
                    self.encode({'requestDigest':'a'*64,'inputs':[],'length':0})):
            with self.assertRaises((ValueError,InputStreamError)): read_manifest(io.BytesIO(raw))

    def test_length_comes_from_validated_input_sizes_not_transport_field(self):
        bad={'requestDigest':'a'*64,'inputs':[{'alias':'f_a','size':True,'sha256':'b'*64}]}
        with self.assertRaises(InputStreamError): read_manifest(io.BytesIO(self.encode(bad)))


if __name__=='__main__': unittest.main()
