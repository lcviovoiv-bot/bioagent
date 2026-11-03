"""Read-only same-object guardian ledger witness; no separate ledger or writes."""
from contextlib import closing
import json
from a1_guardian_model_evidence import digest, sha, validate
from a1_model_registration import binding_digest, registration_digest
from model_ledger import ModelLedger

class LedgerWitness:
    def __init__(self, ledger):
        if type(ledger) is not ModelLedger or ledger._expected_ledger_instance is None:
            raise RuntimeError('guardian_open_required')
        ledger._require_guardian_lease()
        self.ledger = ledger

    def fenced_absence(self,identity,journal):
        """Wait out in-process writers under sole leased ledger lock, then seal/read."""
        state=journal.read(identity['requestId']);events=state['events']
        if not state['quarantined'] or 'never_armed_barrier' not in events or set(events)&{'reservation_returned','reservation_observed','sending_consumed','finalize_attempted'}:raise RuntimeError('absence_barrier_invalid')
        with self.ledger._lock:
            self.ledger._require_guardian_lease()
            self.ledger.seal_new_reservations_controller(identity['binding']['runId'],str(identity['binding']['revision']))
            projection,response=self.read(identity)
            if projection['presence']!='absent' or not projection['approval']['sealed']:raise RuntimeError('absence_not_proven')
            return projection

    def read(self, identity):
        validate('ModelIdentityV1', identity)
        ledger=self.ledger; binding=identity['binding']; run=binding['runId']; rev=str(binding['revision'])
        with ledger.guardian_witness_connection() as db:
            ledger._require_guardian_lease()
            ledger._verify_guardian_identity(db)
            instance,schema,schema_digest=db.execute('SELECT instance_id,schema_id,schema_digest FROM guardian_identity WHERE singleton=1').fetchone()
            row=db.execute('SELECT binding_json,metadata_json,registration_digest FROM guardian_registrations WHERE run_id=? AND revision=?',(run,rev)).fetchone()
            if not row: raise RuntimeError('registration_missing')
            actual_binding=json.loads(row[0]); metadata=json.loads(row[1])
            if (actual_binding!=binding or binding_digest(binding)!=identity['bindingDigest'] or
                registration_digest(metadata)!=row[2] or row[2]!=identity['registrationDigest'] or
                metadata['bindingDigest']!=identity['bindingDigest'] or metadata['ledgerInstanceId']!=instance or
                instance!=identity['deploymentPin']['ledgerInstanceId'] or
                metadata['providerProfileDigest']!=identity['deploymentPin']['providerProfileDigest'] or
                metadata['contextRegistryDigest']!=identity['deploymentPin']['contextRegistryDigest'] or
                metadata['modelPolicyHash']!=binding['modelPolicyHash'] or
                identity['policyPin']['modelPolicyHash']!=binding['modelPolicyHash']): raise RuntimeError('registration_mismatch')
            columns=('approved_input_hash','model','rate_version','input_rate','output_rate','max_cost','max_requests','max_prompt','max_completion','prompt_validator_id')
            approval=db.execute('SELECT '+','.join(columns)+',request_count,committed_cost,reserved_cost,blocked FROM approvals WHERE run_id=? AND revision=?',(run,rev)).fetchone()
            if not approval: raise RuntimeError('approval_missing')
            if approval[1]!=identity['model'] or approval[9]!=identity['promptCeiling']['validatorId']: raise RuntimeError('approval_mismatch')
            content=db.execute('SELECT content_digest FROM approval_content_digests WHERE run_id=? AND revision=?',(run,rev)).fetchone()
            if not content or content[0]!=binding['approvedContentDigest']: raise RuntimeError('approval_content_mismatch')
            policy=dict(zip(columns,approval[:10]));policy['approvedContentDigest']=content[0]
            totals=dict(requestCount=approval[10],committedCostMicrofen=approval[11],reservedCostMicrofen=approval[12],blocked=bool(approval[13]),
                sealed=bool(db.execute('SELECT 1 FROM closed_runs WHERE run_id=? AND revision=?',(run,rev)).fetchone()),
                capabilityRevoked=bool(db.execute('SELECT 1 FROM revoked_capabilities WHERE run_id=? AND revision=?',(run,rev)).fetchone()))
            row=db.execute('SELECT payload_digest,prompt_ceiling,completion_limit,reserved_cost,status,prompt_usage,completion_usage,actual_cost,response,response_sha256 FROM calls WHERE run_id=? AND revision=? AND request_id=?',(run,rev,identity['requestId'])).fetchone()
            call=None; response=None
            if row:
                response=row[8]
                call=dict(runId=run,revision=rev,requestId=identity['requestId'],payloadDigest=row[0],promptCeiling=row[1],completionLimit=row[2],reservedCostMicrofen=row[3],status=row[4],promptUsage=row[5],completionUsage=row[6],actualCostMicrofen=row[7],responseSha256=row[9],responseBytes=len(response) if response is not None else None)
                if row[0]!=identity['providerBodySha256'] or row[1]!=identity['promptCeiling']['tokens'] or row[2]!=identity['completionLimit']: raise RuntimeError('call_identity_mismatch')
                if row[4]=='settled':
                    if type(response) is not bytes or not response or len(response)>1048576 or sha(response)!=row[9]: raise RuntimeError('settled_blob_invalid')
                    if any(type(x) is not int or x<0 for x in row[5:8]) or row[5]>row[1] or row[6]>row[2]: raise RuntimeError('settled_usage_invalid')
                    cost=(row[5]*approval[3]+999999)//1000000+(row[6]*approval[4]+999999)//1000000
                    if row[7]!=cost or row[7]>row[3]: raise RuntimeError('settled_cost_invalid')
            projection=dict(schema=1,domain='a1-model-ledger-call-v1',ledgerSchemaId=schema,ledgerInstanceId=instance,ledgerSchemaDigest=schema_digest,registrationDigest=row_registration(identity),bindingDigest=identity['bindingDigest'],approvalPolicyDigest=digest(policy),presence='present' if call else 'absent',call=call,approval=totals)
            validate('LedgerCallProjectionV1',projection)
            return projection,response

def row_registration(identity): return identity['registrationDigest']
