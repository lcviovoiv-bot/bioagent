import copy,hashlib,json,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_approval_snapshot import verify_snapshot,SnapshotError,_policy

class SnapshotTests(unittest.TestCase):
    def setUp(self):
        self.s=json.loads((Path(__file__).parent/'fixtures'/'a1-execution-policy-node-vector.json').read_text(encoding='utf-8-sig'))
        self.binding={k:self.s[k] for k in ('runId','revisionId','revision','userId','projectId','inputHash','planDigest','budgetDigest','executionPolicyDigest','modelPolicyDigest','imageDigest')}
        self.actual=json.loads(self.s['configJson']);self.plan=self.s['approvedPlanJson'].encode();self.budget=self.s['approvedBudgetJson'].encode()
    def verify(self):return verify_snapshot(self.s,verified_binding=self.binding,plan_bytes=self.plan,budget_bytes=self.budget,actual_policy=self.actual)
    def test_real_node_vector_preserves_unicode_float_and_whitespace_bytes(self):
        value=self.verify();self.assertEqual(value.plan_bytes,self.plan);self.assertEqual(value.budget_bytes,self.budget)
        self.assertIn('细胞🧬'.encode(),value.plan_bytes);self.assertIn(b'1e-7',value.plan_bytes);self.assertIn(b'1e2',value.budget_bytes);self.assertEqual(value.output_names,('result.tsv',))
    def test_byte_change_even_semantically_equivalent_is_rejected(self):
        self.plan=json.dumps(json.loads(self.plan),ensure_ascii=False,separators=(',',':')).encode()
        with self.assertRaisesRegex(SnapshotError,'approved_bytes_mismatch'):self.verify()
    def test_budget_bytes_change_is_rejected(self):
        self.budget+=b' '
        with self.assertRaisesRegex(SnapshotError,'approved_bytes_mismatch'):self.verify()
    def test_binding_hash_and_runtime_mismatch_fail(self):
        for key in ('planDigest','budgetDigest','executionPolicyDigest','modelPolicyDigest','imageDigest'):
            old=self.binding[key];self.binding[key]='b'*64
            with self.assertRaises(SnapshotError):self.verify()
            self.binding[key]=old
        self.actual['resources']['payload_memory_mib']=447
        with self.assertRaisesRegex(SnapshotError,'runtime_policy_mismatch'):self.verify()
    def test_unknown_versions_extra_fields_and_bool_values_rejected(self):
        for field,value in [('policyVersion','future'),('outputPolicyVersion','future'),('executorSelector','wrong')]:
            actual=copy.deepcopy(self.actual);actual[field]=value
            with self.assertRaises(SnapshotError):verify_snapshot(self.s,verified_binding=self.binding,plan_bytes=self.plan,budget_bytes=self.budget,actual_policy=actual)
        self.actual['resources']['pids']=True
        with self.assertRaises(SnapshotError):self.verify()
    def test_tampered_raw_config_and_unknown_snapshot_fields_fail(self):
        self.s['configJson']+=' '
        with self.assertRaisesRegex(SnapshotError,'approved_hash_mismatch'):self.verify()
        self.s['extra']=1
        with self.assertRaisesRegex(SnapshotError,'snapshot_fields'):self.verify()
    def test_envelope_boolean_is_not_integer(self):
        body=json.loads(self.s['executionPolicyJson']);body['outputLimits']['maxFiles']=True
        self.s['executionPolicyJson']=json.dumps(body,separators=(',',':'))
        with self.assertRaises(SnapshotError):self.verify()
    def test_candidate_output_rules_and_resource_caps(self):
        plan=json.loads(self.plan);budget=self.s['approvedBudgetJson']
        for names in (['a.csv','A.csv'],['CON.txt'],['x.CSV'],['a..csv'],['x.csv']*17):
            changed=copy.deepcopy(plan);changed['params']['outputFiles']=names
            with self.assertRaisesRegex(SnapshotError,'invalid_outputs'):_policy(self.actual,json.dumps(changed),budget)
        changed=copy.deepcopy(self.actual);changed['resources']['total_memory_mib']=1024
        with self.assertRaisesRegex(SnapshotError,'resources_exceed_approval'):_policy(changed,self.s['approvedPlanJson'],budget)
    def test_null_output_files_matches_node_nullish_default(self):
        plan=json.loads(self.plan);plan['params']['outputFiles']=None
        _,outputs=_policy(self.actual,json.dumps(plan),self.s['approvedBudgetJson']);self.assertEqual(outputs,())
    def test_huge_integer_and_surrogate_fail_with_controlled_error(self):
        budget=json.loads(self.budget);budget['cpuSeconds']=10**400
        with self.assertRaises(SnapshotError):_policy(self.actual,self.s['approvedPlanJson'],json.dumps(budget))
        self.s['configJson']='\ud800'
        with self.assertRaises(SnapshotError):self.verify()
    def test_unsafe_or_missing_budget_numbers_are_rejected(self):
        budget=json.loads(self.budget)
        for key,value in (('cpuSeconds',True),('memoryMb',9007199254740992),('maxCostFen',-1)):
            changed=copy.deepcopy(budget);changed[key]=value
            with self.assertRaises(SnapshotError):_policy(self.actual,self.s['approvedPlanJson'],json.dumps(changed))
    def test_json_duplicate_keys_rejected(self):
        self.s['configJson']=self.s['configJson'][:-1]+',"schema":1}'
        self.s['configHash']=hashlib.sha256(self.s['configJson'].encode()).hexdigest()
        with self.assertRaises(SnapshotError):self.verify()

if __name__=='__main__':unittest.main()
