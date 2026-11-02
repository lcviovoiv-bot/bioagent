"""One synthetic preproduction identity probe; never emits credentials or response bodies."""
import os, sys, json, pwd, hashlib, base64, urllib.request, urllib.error, time, signal

def emit(stage, **values):
    print(json.dumps({'stage': stage, **values}), flush=True)

def post(url, payload, token=None):
    headers={'Content-Type':'application/json'}
    if token:
        headers['Authorization']='Bearer '+token
    req=urllib.request.Request(url, json.dumps(payload).encode(), headers, method='POST')
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args, **kwargs):
            return None
    with urllib.request.build_opener(NoRedirect).open(req, timeout=15) as r:
        raw=r.read(32769)
        if len(raw)>32768:
            raise ValueError('size')
        return json.loads(raw)

stage='identity_setup'
try:
    def deadline(signum, frame):
        raise TimeoutError('probe deadline')
    signal.signal(signal.SIGALRM, deadline)
    signal.alarm(45)
    # Read only the running service's environment. Drop root before key use/network.
    pid=int(sys.argv[1])
    owner=pwd.getpwnam('biogenius-broker')
    if os.stat('/proc/'+str(pid)).st_uid != owner.pw_uid:
        raise ValueError('unexpected service identity')
    raw=open('/proc/'+str(pid)+'/environ','rb').read()
    inherited=dict(item.split(b'=',1) for item in raw.split(b'\0') if b'=' in item)
    env={k.decode():v.decode() for k,v in inherited.items() if k in (b'BROKER_OIDC_ISSUER',b'BROKER_OIDC_SIGNING_KEY_FILE',b'BROKER_OIDC_SIGNING_KID',b'BROKER_WIF_AUDIENCE',b'BROKER_OIDC_SUBJECT',b'BROKER_OIDC_TOKEN_TTL_SECONDS')}
    del raw, inherited
    sys.dont_write_bytecode=True
    os.environ.clear()
    os.environ.update(env)
    os.setgroups([]);os.setgid(owner.pw_gid);os.setuid(owner.pw_uid)
    os.chdir('/opt/biogenius/app/services/biomni-worker')
    sys.path.insert(0,os.getcwd())
    import broker_oidc
    material=broker_oidc.load()
    if material is None or material.subject!='broker-preprod-runtime':
        raise ValueError('unexpected subject')
    token=broker_oidc.mint_subject_token(material,int(time.time()))
    stage='sts'
    emit(stage,started=True)
    reply=post('https://sts.googleapis.com/v1/token',{
        'audience':'//iam.googleapis.com/projects/81413412308/locations/global/workloadIdentityPools/biogenius-preprod/providers/broker-runtime',
        'grantType':'urn:ietf:params:oauth:grant-type:token-exchange',
        'requestedTokenType':'urn:ietf:params:oauth:token-type:access_token',
        'scope':'https://www.googleapis.com/auth/cloud-platform',
        'subjectTokenType':'urn:ietf:params:oauth:token-type:jwt','subjectToken':token})
    access=reply.get('access_token')
    if not isinstance(access,str) or reply.get('token_type','').lower()!='bearer':
        raise ValueError('invalid exchange')
    emit('sts',success=True)
    stage='kms_public_key'
    key='projects/biogenius-preprod/locations/global/keyRings/a1/cryptoKeys/receipt/cryptoKeyVersions/1'
    # Verify signature against the pinned version's public key using the same WIF identity.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self,*args,**kwargs): return None
    req=urllib.request.Request('https://cloudkms.googleapis.com/v1/'+key+'/publicKey',headers={'Authorization':'Bearer '+access})
    with urllib.request.build_opener(NoRedirect).open(req,timeout=15) as r:
        raw=r.read(32769)
        if len(raw)>32768: raise ValueError('size')
        pub=json.loads(raw)
    if pub.get('algorithm')!='EC_SIGN_P256_SHA256': raise ValueError('algorithm')
    stage='kms_sign'
    challenge=b'BioAgent preproduction identity acceptance 2026-11-02; no execution receipt'
    digest=hashlib.sha256(challenge).digest()
    result=post('https://cloudkms.googleapis.com/v1/'+key+':asymmetricSign',{'digest':{'sha256':base64.b64encode(digest).decode()}},access)
    if result.get('name')!=key: raise ValueError('key version')
    from cryptography.hazmat.primitives import serialization, hashes
    from cryptography.hazmat.primitives.asymmetric import ec, utils
    public=serialization.load_pem_public_key(pub['pem'].encode())
    if not isinstance(public,ec.EllipticCurvePublicKey) or public.curve.name!='secp256r1': raise ValueError('curve')
    public.verify(base64.b64decode(result['signature'],validate=True),digest,ec.ECDSA(utils.Prehashed(hashes.SHA256())))
    emit('kms_sign',success=True,signatureVerified=True,challengeSha256=digest.hex(),productionChanged=False)
except Exception as exc:
    # No exception text, upstream bodies, JWTs, access tokens or private material.
    emit(stage,success=False,errorType=type(exc).__name__,httpStatus=exc.code if isinstance(exc,urllib.error.HTTPError) else None)
    sys.exit(1)
