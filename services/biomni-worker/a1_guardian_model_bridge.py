"""Guardian parent orchestration core. Integration remains guarded/unavailable.

The injected authority and evidence ports must be launcher-owned. This core does
not establish signer custody, child isolation, Node authentication or IPC binding.
"""
import threading
import time
import secrets
import base64
import hmac
from a1_guardian_model_evidence import canonical, digest, sha
from a1_model_ledger_witness import LedgerWitness

class GuardianModelBridge:
    def __init__(self, *, broker, journal, node, evidence, sender_factory, fresh_authority, controller_session_id):
        self.broker=broker;self.journal=journal;self.node=node;self.evidence=evidence
        self.witness=LedgerWitness(broker.ledger)
        self.sender_factory=sender_factory;self.fresh_authority=fresh_authority
        self._serial=threading.RLock();self._lifecycle=threading.Lock()
        self._stopped=False;self._sender=None
        if type(controller_session_id) is not str or len(controller_session_id)!=64 or any(c not in '0123456789abcdef' for c in controller_session_id):raise ValueError('controller_session_identity')
        self._controller_session_id=controller_session_id

    def stop(self):
        with self._lifecycle:
            self._stopped=True;sender=self._sender
        if sender is not None:sender.deny()
        self.broker.ledger.seal_new_reservations_controller(self.broker.approval.run_id,self.broker.approval.revision)

    def invoke(self, body, capability, *, client_invocation_id=None):
        if not self._serial.acquire(blocking=False):raise RuntimeError('model_busy')
        request=None;finalize_attempted=False
        try:
            with self._lifecycle:
                if self._stopped:raise RuntimeError('model_stopped')
            authority=self.fresh_authority()
            prepared=self.broker.prepare_for_model_bridge(body)
            metadata=dict(schema=1,bindingDigest=authority['bindingDigest'],registrationDigest=authority['registrationDigest'],
                          policyPin=authority['policyPin'],deploymentPin=authority['deploymentPin'],
                          inputBodySha256=prepared.request.input_body_sha256,providerBodySha256=prepared.request.provider_body_sha256,
                          model=prepared.request.model,providerProfileDigest=prepared.request.provider_profile_digest,
                          promptCeiling=dict(tokens=prepared.prompt_ceiling.tokens,validatorId=prepared.prompt_ceiling.source_id,payloadDigest=prepared.prompt_ceiling.payload_digest),
                          completionLimit=prepared.request.effective_completion_limit)
            if metadata['providerProfileDigest']!=authority['deploymentPin']['providerProfileDigest']:raise RuntimeError('provider_profile_mismatch')
            template={k:v for k,v in metadata.items() if k!='providerProfileDigest'}
            template.update(binding=authority['binding'],modelRequestDigest=sha(b'a1-model-request-v1\n'+canonical(metadata)))
            state=self.journal.allocate(template,invocation_id=client_invocation_id);identity=state['identity'];request=identity['requestId']
            allocation=self.evidence.allocation_from_readback(self.journal,self.witness,request)
            admitted_at=time.monotonic()
            admission=self.node.model_admit(identity,allocation)
            fields={'schema','action','identityDigest','sequence','requestId','operationId','serverNowMs','deadlineMs'}
            if type(admission) is not dict or set(admission)!=fields or admission['schema']!=1 or admission['action']!='admit':raise RuntimeError('first_admission_required')
            for key in ('sequence','requestId','operationId'):
                if admission[key]!=identity[key]:raise RuntimeError('admission_identity')
            if admission['identityDigest']!=digest(identity):raise RuntimeError('admission_identity')
            for key in ('deadlineMs','serverNowMs'):
                if type(admission[key]) is not int or not 0<=admission[key]<=9007199254740991:raise RuntimeError('admission_deadline')
            duration=(admission['deadlineMs']-admission['serverNowMs'])/1000
            if not 0<duration<=2:raise RuntimeError('admission_deadline')
            deadline=min(admitted_at+duration,authority['monotonicDeadline'])
            self.journal.append(request,'reserve_attempted',{'admissionDigest':digest(admission)})
            reservation=self.broker.reserve_prepared(request,capability,prepared)
            if reservation.status!='reserved' or not reservation.is_new:raise RuntimeError('reservation_not_new')
            self.journal.append(request,'reservation_returned',{})
            projection,_=self.witness.read(identity)
            if projection['presence']!='present' or projection['call']['status']!='reserved':raise RuntimeError('reservation_readback')
            self.journal.append(request,'reservation_observed',{'projectionDigest':digest(projection)})
            with self._lifecycle:
                if self._stopped:raise RuntimeError('model_stopped')
            self.journal.append(request,'sending_consumed',dict(identityDigest=digest(identity),admissionDigest=digest(admission),reservationProjectionDigest=digest(projection)))
            sender=self.sender_factory()
            with self._lifecycle:
                if self._stopped:
                    sender.deny();raise RuntimeError('model_stopped')
                self._sender=sender
            # sender port is an isolated child proxy, never the legacy model broker.
            response=sender.send_prepared_once(prepared.request,identity,deadline=deadline,admitted_at=admitted_at)
            self.journal.append(request,'finalize_attempted',{})
            finalize_attempted=True
            try:self.broker.finalize_prepared(request,capability,prepared,response)
            except Exception:
                # Finalize may have durably recorded overrun/unknown; read the actual state.
                pass
            try:projection,verified_response=self.witness.read(identity)
            except Exception:
                self.journal.append(request,'finalize_readback_pending',{})
                raise RuntimeError('finalize_readback_pending') from None
            if projection['presence']!='present':raise RuntimeError('known_reservation_lost')
            if projection['call']['status']!='settled':raise RuntimeError('reservation_unresolved')
            self.journal.append(request,'settled_observed',{'projectionDigest':digest(projection)})
            # Settlement reporting is independent of delivery and cannot be suppressed by controller death.
            oversized=len(verified_response)>24000
            if oversized:self.journal.quarantine(request,'delivery_oversize')
            proof=self.evidence.settled_from_readback(self.journal,self.witness,request,delivery=None)
            self.node.model_report(identity,'settled',proof)
            if oversized:
                return {'status':'settled_delivery_unavailable'}
            nonce=secrets.token_hex(32)
            self.journal.append(request,'delivery_offer',dict(deliveryNonce=nonce,responseSha256=sha(verified_response),controllerSessionId=self._controller_session_id,offeredAtMs=int(time.time()*1000)))
            return dict(status='delivery_offer',requestId=request,operationId=identity['operationId'],sequence=identity['sequence'],identityDigest=digest(identity),responseSha256=sha(verified_response),bodyBase64=base64.b64encode(verified_response).decode('ascii'),deliveryNonce=nonce)
        except BaseException:
            if request is not None:self.journal.quarantine(request,'finalize_readback_pending' if finalize_attempted else 'reservation_unresolved')
            raise
        finally:
            with self._lifecycle:sender=self._sender;self._sender=None
            try:
                if sender is not None:
                    sender.deny()
                    if hasattr(sender,'close'):sender.close()
            finally:self._serial.release()

    def delivery_failed(self,request):
        """Server must call on failed/ambiguous offer write or receiver loss/restart."""
        self.journal.quarantine(request,'delivery_lost')
        state=self.journal.read(request)
        proof=self.evidence.settled_from_readback(self.journal,self.witness,request)
        self.node.model_report(state['identity'],'settled',proof)

    def acknowledge(self,params,*,controller_session_id):
        """Only authenticated model IPC handler passes its fixed session identity."""
        if type(controller_session_id) is not str or controller_session_id!=self._controller_session_id:raise RuntimeError('delivery_controller_mismatch')
        fields={'requestId','operationId','sequence','responseSha256','deliveryNonce','receiptDigest'}
        if type(params) is not dict or set(params)!=fields:raise ValueError('delivery_ack_fields')
        for key in fields-{'sequence'}:
            if type(params[key]) is not str or len(params[key])!=64 or any(c not in '0123456789abcdef' for c in params[key]):raise ValueError('delivery_ack_type')
        if type(params['sequence']) is not int or not 1<=params['sequence']<=9007199254740991:raise ValueError('delivery_ack_type')
        if not self._serial.acquire(blocking=False):raise RuntimeError('model_busy')
        request=params['requestId']
        try:
            state=self.journal.read(request);identity=state['identity'];events=state['events']
            if 'delivery_offer' not in events:raise RuntimeError('delivery_offer_missing')
            offer=events['delivery_offer']['payload']
            if offer['controllerSessionId']!=controller_session_id:raise RuntimeError('delivery_controller_mismatch')
            for key in ('requestId','operationId','sequence'):
                if type(params[key]) is not type(identity[key]) or params[key]!=identity[key]:raise RuntimeError('delivery_identity')
            for key in ('responseSha256','deliveryNonce'):
                if params[key]!=offer[key]:raise RuntimeError('delivery_challenge')
            projection,response=self.witness.read(identity)
            if projection['presence']!='present' or projection['call']['status']!='settled' or sha(response)!=offer['responseSha256']:raise RuntimeError('delivery_ledger_mismatch')
            expected=sha(b'a1-model-delivery-v1\0'+digest(identity).encode('ascii')+bytes.fromhex(offer['deliveryNonce'])+response)
            if type(params['receiptDigest']) is not str or not hmac.compare_digest(params['receiptDigest'],expected):raise RuntimeError('delivery_receipt')
            if 'delivery_received' in events:
                receipt=events['delivery_received']['payload']
                if type(receipt) is not dict or set(receipt)!={'receiptDigest'} or type(receipt['receiptDigest']) is not str or not hmac.compare_digest(receipt['receiptDigest'],expected):raise RuntimeError('delivery_persistent_receipt_mismatch')
            if 'completed' in events:
                if 'delivery_received' not in events:raise RuntimeError('delivery_persistent_receipt_missing')
                completed=events['completed']['payload']
                if set(completed)!={'previousCompletedProofId','precedingDeliveryProofId','precedingSettledProjectionDigest'} or any(type(value) is not str or len(value)!=64 or any(c not in '0123456789abcdef' for c in value) for value in completed.values()) or completed['previousCompletedProofId']!=completed['precedingDeliveryProofId']:raise RuntimeError('delivery_completed_proof_invalid')
                return dict(status='delivery_committed',identityDigest=digest(identity),proofId=completed['precedingDeliveryProofId'])
            if 'delivery_received' not in events:self.journal.append(request,'delivery_received',{'receiptDigest':expected})
            proof=self.evidence.settled_from_readback(self.journal,self.witness,request)
            observed=self.node.model_report(identity,'settled',proof)
            if type(observed) is not dict or observed.get('identityDigest')!=digest(identity) or observed.get('proofId')!=proof['proofId'] or observed.get('variant')!='settled' or observed.get('action') not in ('observed','reconcile'):raise RuntimeError('delivery_report_pending')
            # Quarantine never clears even when a late receipt supplements settlement.
            state=self.journal.read(request)
            if not state['quarantined'] and observed.get('dispatchQuarantined') is False:
                self.journal.append(request,'completed',dict(previousCompletedProofId=proof['proofId'],precedingDeliveryProofId=proof['proofId'],precedingSettledProjectionDigest=digest(projection)))
            return dict(status='delivery_committed',identityDigest=digest(identity),proofId=proof['proofId'])
        except BaseException:
            self.journal.quarantine(request,'delivery_ack_unknown')
            raise
        finally:self._serial.release()

    def recover_delivery(self,*,startup=False):
        """Launcher invokes on startup, closing and periodically; never redelivers bytes."""
        for request in self.journal.pending_requests():
            state=self.journal.read(request);events=state['events']
            if 'delivery_offer' in events and 'delivery_received' not in events:
                if startup or int(time.time()*1000)-events['delivery_offer']['payload']['offeredAtMs']>=120000:
                    self.delivery_failed(request)

    def fence_never_armed(self,request):
        """Serial writer exclusion, durable never-arm, existing OS lease, ledger seal."""
        if not self._serial.acquire(blocking=False):raise RuntimeError('model_writer_in_flight')
        try:
            with self._lifecycle:
                if self._sender is not None:raise RuntimeError('model_child_unresolved')
            state=self.journal.read(request);events=state['events'];identity=state['identity']
            if 'reserve_attempted' not in events:raise RuntimeError('reservation_attempt_missing')
            admission_digest=events['reserve_attempted']['payload']['admissionDigest']
            self.journal.never_armed_barrier(request,admission_digest,'proven_absent')
            projection=self.witness.fenced_absence(identity,self.journal)
            child=dict(schema=1,senderInstanceId=None,state='never_created',operationId=identity['operationId'],wasArmed=False,denyEpoch=identity['binding']['epoch'],controlSequence=None,exitCode=None)
            return projection,child
        finally:self._serial.release()

    def barrier_never_armed(self,request):
        """No signer/caller boolean can substitute for this serialized construction fence."""
        if not self._serial.acquire(blocking=False):raise RuntimeError('model_writer_in_flight')
        try:
            with self._lifecycle:
                if self._sender is not None:raise RuntimeError('model_child_unresolved')
            state=self.journal.read(request)
            if 'reserve_attempted' not in state['events']:raise RuntimeError('reservation_attempt_missing')
            admission=state['events']['reserve_attempted']['payload']['admissionDigest']
            return self.journal.never_armed_barrier(request,admission,'reservation_unresolved')
        finally:self._serial.release()

    def reconcile(self,request):
        """Observation-only recovery: never reserve, send, offer or return cached bytes."""
        if not self._serial.acquire(blocking=False):raise RuntimeError('model_writer_in_flight')
        try:
            state=self.journal.read(request);identity=state['identity'];events=state['events']
            try:projection,_=self.witness.read(identity)
            except Exception:
                if 'finalize_attempted' in events:
                    self.journal.quarantine(request,'finalize_readback_pending')
                    return {'status':'finalize_readback_pending'}
                proof=self.evidence.commit_unknown_from_bridge(self,request)
                return self.node.model_report(identity,'commit_unknown',proof)
            if projection['presence']=='absent':
                if set(events)&{'reservation_returned','reservation_observed','sending_consumed','finalize_attempted'}:
                    self.journal.quarantine(request,'known_reservation_lost');raise RuntimeError('known_reservation_lost')
                proof=self.evidence.proven_absent_from_bridge(self,request)
                return self.node.model_report(identity,'proven_absent',proof)
            if projection['call']['status']=='settled':
                if 'delivery_received' not in events:self.journal.quarantine(request,'delivery_lost')
                proof=self.evidence.settled_from_readback(self.journal,self.witness,request)
                return self.node.model_report(identity,'settled',proof)
            proof=self.evidence.reserved_unknown_from_readback(self.journal,self.witness,request)
            return self.node.model_report(identity,'reserved_unknown',proof)
        finally:self._serial.release()

class GuardianModelIPCHandler:
    """Install only on a dedicated GuardianServer with independently fixed peer UID."""
    def __init__(self,bridge,*,model_capability,ledger_capability,run_id,revision,dispatch_request_digest):
        self.bridge=bridge;self._model_capability=model_capability;self._ledger_capability=ledger_capability
        self._binding=dict(runId=run_id,revision=revision,dispatchRequestDigest=dispatch_request_digest)
        self._offered_request=None
    def __call__(self,method,params):
        if method!='execute' or type(params) is not dict:raise RuntimeError('model_ipc_method')
        if type(params.get('capability')) is not str or not hmac.compare_digest(params['capability'],self._model_capability):raise RuntimeError('model_ipc_capability')
        if any(params.get(key)!=value or type(params.get(key)) is not type(value) for key,value in self._binding.items()):raise RuntimeError('model_ipc_binding')
        common={'kind','capability','runId','revision','dispatchRequestDigest'}
        kind=params.get('kind')
        if kind=='model_invoke':
            if set(params)!=common|{'clientInvocationId','bodyBase64'}:raise RuntimeError('model_ipc_fields')
            invocation=params['clientInvocationId']
            if type(invocation) is not str or len(invocation)!=64 or any(c not in '0123456789abcdef' for c in invocation):raise RuntimeError('model_invocation_id')
            body=base64.b64decode(params['bodyBase64'],validate=True)
            if not 0<len(body)<=24000 or base64.b64encode(body).decode()!=params['bodyBase64']:raise RuntimeError('model_body')
            result=self.bridge.invoke(body,self._ledger_capability,client_invocation_id=invocation)
            if result.get('status')=='delivery_offer':self._offered_request=result['requestId']
            return result
        if kind=='model_delivery_ack':
            fields={'requestId','operationId','sequence','responseSha256','deliveryNonce','receiptDigest'}
            if set(params)!=common|fields:raise RuntimeError('model_ipc_fields')
            return self.bridge.acknowledge({key:params[key] for key in fields},controller_session_id=self.bridge._controller_session_id)
        raise RuntimeError('model_ipc_kind')
    def serve_once(self,server,deadline):
        if server.dispatcher is not self:raise RuntimeError('model_server_dispatcher')
        self._offered_request=None
        try:server.serve_once(deadline)
        except BaseException:
            if self._offered_request is not None:self.bridge.delivery_failed(self._offered_request)
            raise
        finally:self._offered_request=None
