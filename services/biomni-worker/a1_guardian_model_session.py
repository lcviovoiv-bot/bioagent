"""Exclusive low-privilege model IPC session; a failed exchange is never replayed."""
import base64
import hashlib
import secrets
import time
import os
import stat
import json
from pathlib import Path
from a1_guardian_execution_session import GuardianExecutionSession, GuardianSessionError
from a1_guardian_ipc import call
from a1_guardian_model_evidence import HEX

class DurableReceiptStore:
    """Append-only local receipt metadata, fsynced before authenticated ACK."""
    def __init__(self,directory):
        if os.name!='posix':raise RuntimeError('receipt_private_storage_unavailable')
        self.path=Path(directory).absolute();info=self.path.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid!=os.geteuid() or stat.S_IMODE(info.st_mode)!=0o700:raise RuntimeError('receipt_private_storage_unavailable')
        self.inode=(info.st_dev,info.st_ino)
    def __call__(self,metadata):
        info=self.path.lstat()
        if (info.st_dev,info.st_ino)!=self.inode or not stat.S_ISDIR(info.st_mode):raise RuntimeError('receipt_storage_replaced')
        identity=metadata['identityDigest']
        if not HEX.fullmatch(identity):raise ValueError('receipt_identity')
        raw=json.dumps(metadata,sort_keys=True,separators=(',',':'),ensure_ascii=True,allow_nan=False).encode('ascii')
        fd=os.open(self.path/(identity+'.json'),os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW|os.O_CLOEXEC,0o600)
        try:
            offset=0
            while offset<len(raw):
                size=os.write(fd,raw[offset:])
                if size<=0:raise RuntimeError('receipt_storage_write')
                offset+=size
            os.fsync(fd)
        finally:os.close(fd)
        directory_fd=os.open(self.path,os.O_RDONLY|os.O_DIRECTORY|os.O_NOFOLLOW)
        try:os.fsync(directory_fd)
        finally:os.close(directory_fd)

class GuardianModelSession(GuardianExecutionSession):
    def __init__(self, descriptor, *, receipt_store, **binding):
        super().__init__(descriptor, **binding)
        if type(receipt_store) is not DurableReceiptStore: raise GuardianSessionError('durable_receipt_store_required')
        self._receipt_store=receipt_store

    def invoke(self, body):
        if type(body) is not bytes or not 0<len(body)<=24000: raise ValueError('model_body_size')
        if not self._lock.acquire(blocking=False): raise GuardianSessionError('model_busy')
        try:
            if self._unknown: raise GuardianSessionError('model_session_unknown')
            d=self._descriptor
            binding={'runId':self._locator['runId'],'revision':self._locator['revision'],
                     'dispatchRequestDigest':self._locator['requestDigest'],'capability':d['capability']}
            def exchange(params):
                result=call(d['socketPath'],{'id':secrets.token_hex(16),'method':'execute','params':params},
                            time.monotonic()+120,server_uid=d['serverUid'])
                if result.get('ok') is not True: raise GuardianSessionError('model_ipc_unknown')
                return result.get('result')
            offer=exchange(dict(binding,kind='model_invoke',clientInvocationId=secrets.token_hex(32),bodyBase64=base64.b64encode(body).decode()))
            fields={'status','requestId','operationId','sequence','identityDigest','responseSha256','bodyBase64','deliveryNonce'}
            if type(offer) is not dict or set(offer)!=fields or offer['status']!='delivery_offer': raise GuardianSessionError('model_offer_invalid')
            for key in ('requestId','operationId','identityDigest','responseSha256','deliveryNonce'):
                if type(offer[key]) is not str or not HEX.fullmatch(offer[key]): raise GuardianSessionError('model_offer_invalid')
            if type(offer['sequence']) is not int or not 1<=offer['sequence']<=9007199254740991: raise GuardianSessionError('model_offer_invalid')
            raw=base64.b64decode(offer['bodyBase64'],validate=True)
            if not 0<len(raw)<=24000 or base64.b64encode(raw).decode()!=offer['bodyBase64'] or hashlib.sha256(raw).hexdigest()!=offer['responseSha256']: raise GuardianSessionError('model_offer_invalid')
            receipt=hashlib.sha256(b'a1-model-delivery-v1\0'+offer['identityDigest'].encode('ascii')+bytes.fromhex(offer['deliveryNonce'])+raw).hexdigest()
            metadata={k:offer[k] for k in fields-{'status','bodyBase64'}}
            metadata['receiptDigest']=receipt
            # Trusted local adapter must fsync before returning; bytes are not exposed until ACK commit.
            self._receipt_store(metadata)
            ack=exchange(dict(binding,kind='model_delivery_ack',**{k:metadata[k] for k in ('requestId','operationId','sequence','responseSha256','deliveryNonce','receiptDigest')}))
            if type(ack) is not dict or set(ack)!={'status','identityDigest','proofId'} or ack['status']!='delivery_committed' or ack['identityDigest']!=offer['identityDigest'] or type(ack['proofId']) is not str or not HEX.fullmatch(ack['proofId']): raise GuardianSessionError('model_receipt_unknown')
            return raw
        except BaseException:
            self._unknown=True
            raise
        finally:self._lock.release()

    def execute(self,*args,**kwargs): raise GuardianSessionError('model_session_exec_forbidden')
