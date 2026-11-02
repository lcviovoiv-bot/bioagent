import base64,builtins,copy,importlib.util,json,sys,unittest
from unittest.mock import patch
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_execution_ticket_v2 import verify_ticket,TicketError

_HAS_CRYPTO=importlib.util.find_spec("cryptography") is not None

class TicketTests(unittest.TestCase):
    def setUp(self):
        self.vector=json.loads((Path(__file__).parent/'fixtures'/'a1-execution-ticket-v2-node-vector.json').read_text(encoding='utf-8-sig'))
        self.payload=self.vector['expected'];self.expected={k:self.payload[k] for k in ('action','issuer','audience','dispatchId','runId','revisionId','userId','projectId','approvedContentDigest')};self.keys={self.payload['kid']:self.vector['publicKey']};self.token=self.vector['token'];self.now=self.vector['nowMs']
    def verify(self,token=None,expected=None,keys=None,now=None):return verify_ticket(self.token if token is None else token,public_keys=self.keys if keys is None else keys,expected=self.expected if expected is None else expected,now_ms=self.now if now is None else now)
    @unittest.skipUnless(_HAS_CRYPTO,'cryptography required for signature verification')
    def test_node_signed_v2_vector_verifies(self):self.assertEqual(self.verify(),self.payload)
    def test_v1_wrong_dispatch_unknown_key_and_expiry_fail(self):
        cases=[{'token':self.token.replace('BAEG2.','BAEG1.',1)},{'expected':{**self.expected,'dispatchId':'stale-dispatch'}},{'keys':{}},{'now':self.payload['expiresAt']},{'now':True}]
        for args in cases:
            with self.subTest(args=list(args)),self.assertRaises(TicketError):self.verify(**args)
    @unittest.skipUnless(_HAS_CRYPTO,'cryptography required for signature verification')
    def test_signature_mutation_and_wrong_action_fail(self):
        parts=self.token.split('.');sig=bytearray(base64.urlsafe_b64decode(parts[2]+'='*((-len(parts[2]))%4)));sig[0]^=1;parts[2]=base64.urlsafe_b64encode(sig).rstrip(b'=').decode()
        with self.assertRaises(TicketError):self.verify(token='.'.join(parts))
        with self.assertRaises(TicketError):self.verify(expected={**self.expected,'action':'stage'})
    def test_missing_cryptography_fails_closed(self):
        original=builtins.__import__
        def blocked(name,*args,**kwargs):
            if name=='cryptography' or name.startswith('cryptography.'):raise ImportError('synthetic missing dependency')
            return original(name,*args,**kwargs)
        with patch('builtins.__import__',side_effect=blocked):
            with self.assertRaisesRegex(TicketError,'verification_unavailable'):self.verify()
    def test_noncanonical_payload_duplicate_and_padded_encoding_fail(self):
        parts=self.token.split('.');raw=base64.urlsafe_b64decode(parts[1]+'='*((-len(parts[1]))%4))
        for altered in (b' '+raw,raw[:-1]+b',"version":2}',raw.replace(b'"version":2',b'"version":2.0')):
            body=base64.urlsafe_b64encode(altered).rstrip(b'=').decode()
            with self.assertRaises(TicketError):self.verify(token=parts[0]+'.'+body+'.'+parts[2])
        with self.assertRaises(TicketError):self.verify(token=parts[0]+'.'+parts[1]+'=.'+parts[2])
    @unittest.skipUnless(_HAS_CRYPTO,'cryptography required for signature verification')
    def test_validly_signed_noncanonical_json_is_rejected(self):
        from cryptography.hazmat.primitives import hashes,serialization
        from cryptography.hazmat.primitives.asymmetric import ec,utils
        key=ec.generate_private_key(ec.SECP256R1())
        pem=key.public_key().public_bytes(serialization.Encoding.PEM,serialization.PublicFormat.SubjectPublicKeyInfo).decode('ascii')
        raw=json.dumps(self.payload,ensure_ascii=True,separators=(',',':')).encode('ascii')
        # Valid signatures prove rejection is canonical validation, not crypto.
        altered=(b' '+raw,raw[:-1]+b',"version":2}',raw.replace(b'"version":2',b'"version":2.0'),raw.replace(b'bioagent-control',b'\\u0062ioagent-control'))
        for data in altered:
            body=base64.urlsafe_b64encode(data).rstrip(b'=').decode('ascii');message=('BAEG2.'+body).encode('ascii')
            der=key.sign(message,ec.ECDSA(hashes.SHA256()));r,sv=utils.decode_dss_signature(der);signature=r.to_bytes(32,'big')+sv.to_bytes(32,'big')
            token=message.decode('ascii')+'.'+base64.urlsafe_b64encode(signature).rstrip(b'=').decode('ascii')
            with self.subTest(data=data[:35]),self.assertRaisesRegex(TicketError,'ticket_invalid'):
                self.verify(token=token,keys={self.payload['kid']:pem})
    @unittest.skipUnless(_HAS_CRYPTO,'cryptography required for signature verification')
    def test_valid_signature_is_not_online_claim(self):
        self.assertEqual(self.verify()['dispatchId'],self.payload['dispatchId'])
        # No executor or grant client is called or returned by verify_ticket.

if __name__=='__main__':unittest.main()
