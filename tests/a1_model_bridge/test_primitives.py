import json
import pathlib
import sys
import unittest
sys.path.insert(0,str(pathlib.Path(__file__).resolve().parents[2]/'services'/'biomni-worker'))
from a1_guardian_model_evidence import *
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from cryptography.hazmat.primitives import serialization

def fixture():
    h='a'*64
    binding=dict(runId='run-研究',revisionId='rev',revision=1,userId='user',projectId='project',dispatchId='dispatch',executionId='exec',instance='instance',startNonce='nonce',epoch=1,guardianGeneration=h,storageGeneration=h,requestDigest=h,approvedContentDigest=h,modelPolicyHash=h)
    policy=dict(namespace='model-routing',key='a1-platform-model-policy',configVersion=1,configHash=h,modelPolicyHash=h)
    deployment=dict(schema=1,deploymentId='deployment',configVersion=1,configHash=h,ledgerSchemaId='model-ledger-guardian-v1',ledgerInstanceId=h,contextRegistryDigest=h,providerProfileDigest=h)
    metadata=dict(schema=1,bindingDigest=digest(binding),registrationDigest=h,policyPin=policy,deploymentPin=deployment,inputBodySha256=h,providerBodySha256=h,model='deepseek-chat',providerProfileDigest=h,promptCeiling=dict(tokens=4,validatorId='test-validator',payloadDigest=h),completionLimit=8)
    identity={k:v for k,v in metadata.items() if k!='providerProfileDigest'}
    identity.update(binding=binding,sequence=1,requestId='b'*64,operationId='c'*64,modelRequestDigest=sha(b'a1-model-request-v1\n'+canonical(metadata)))
    fact=dict(journalSchemaId='a1-model-bridge-journal-v1',journalInstanceId='d'*64,storageGeneration=h,eventSequence=1,eventDigest='e'*64,previousEventDigest=None)
    allocation=dict(schema=1,identityDigest=digest(identity),allocated=True,fact=fact,previousCompletedProofId=None)
    envelope=dict(schema=1,protocol=DOMAIN,alg='Ed25519',deploymentId='deployment',signerId='test-only',kid='temporary-vector-key',identity=identity,identityDigest=digest(identity),kind='allocation',journal=fact,facts=dict(allocation=allocation,registrationDigest=h,precedingSettledProjectionDigest=None,precedingDeliveryProofId=None),issuedAtMs=1793664000000)
    return metadata,envelope

class CanonicalTests(unittest.TestCase):
    def test_unicode_exact(self):
        self.assertEqual(canonical({'z':'研究','a':[True,None,9007199254740991]}),b'{"a":[true,null,9007199254740991],"z":"\xe7\xa0\x94\xe7\xa9\xb6"}')
        self.assertNotEqual(digest('é'),digest('e\u0301'))
    def test_rejections(self):
        for raw in (b'{"a":1,"a":2}',b'{"a":-0}',b'{"a":1.0}',b'{"a":9007199254740992}',b'{"a":NaN}',b'{ "a":1}',b'{"a":"\\ud800"}'):
            with self.subTest(raw=raw),self.assertRaises((ValueError,UnicodeError)):parse_canonical(raw)
    def test_schema_unknown_and_bool(self):
        _,value=fixture();validate('ModelEvidenceV1',value)
        value['extra']=0
        with self.assertRaises(ValueError):validate('ModelEvidenceV1',value)
        del value['extra'];value['schema']=True
        with self.assertRaises(ValueError):validate('ModelEvidenceV1',value)
    def test_real_signature_and_mutation(self):
        _,value=fixture();key=Ed25519PrivateKey.generate()
        token=signing_input(value).decode()+'.'+b64(key.sign(signing_input(value)))
        self.assertEqual(verify_token(token,key.public_key()),value)
        with self.assertRaises(Exception):verify_token(token,Ed25519PrivateKey.generate().public_key())
        value['issuedAtMs']+=1
        tampered=signing_input(value).decode()+'.'+token.split('.')[-1]
        with self.assertRaises(Exception):verify_token(tampered,key.public_key())
    def test_default_signer_unavailable(self):
        with self.assertRaises(RuntimeError):EvidenceSignerUnavailable().sign_observation({})

def vectors(path):
    metadata,envelope=fixture();key=Ed25519PrivateKey.generate()
    payload=signing_input(envelope);signature=key.sign(payload)
    spki=key.public_key().public_bytes(serialization.Encoding.DER,serialization.PublicFormat.SubjectPublicKeyInfo)
    value=dict(testOnly=True,privateKeyPersisted=False,contractSha256='b8df0cde0c10b2a5e2411d8dcc0606d2b1ae1fb8c6becc9e3ba39cab7faf64d4',
               canonicalEnvelopeUtf8=canonical(envelope).decode(),canonicalEnvelopeHex=canonical(envelope).hex(),
               preparedMetadata=metadata,modelRequestDigest=envelope['identity']['modelRequestDigest'],identityDigest=envelope['identityDigest'],
               proofId=proof_id(envelope),signingInputAscii=payload.decode(),signatureBase64url=b64(signature),
               publicKeySpkiBase64url=b64(spki),spkiFingerprint=sha(spki),token=payload.decode()+'.'+b64(signature))
    pathlib.Path(path).write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')

if __name__=='__main__':
    if len(sys.argv)>1 and sys.argv[1]=='--vectors':vectors(sys.argv[2])
    else:unittest.main()
