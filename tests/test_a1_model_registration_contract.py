import json,sys,unittest
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'services'/'biomni-worker'))
from a1_model_registration import canonical,binding_digest,registration_digest

class ModelRegistrationContractTests(unittest.TestCase):
    def setUp(self):self.fixture=json.loads((Path(__file__).parent/'fixtures/a1-model-registration-v1.json').read_text())
    def test_shared_unicode_and_reordered_binding_fixture(self):
        f=self.fixture
        self.assertEqual(canonical(f['binding']).decode(),f['bindingCanonicalUtf8'])
        self.assertEqual(binding_digest(f['binding']),f['bindingDigest'])
        self.assertEqual(binding_digest(f['reorderedBinding']),f['bindingDigest'])
        self.assertEqual(canonical(f['registration']).decode(),f['registrationCanonicalUtf8'])
        self.assertEqual(registration_digest(f['registration']),f['registrationDigest'])
    def test_shared_invalid_bindings_fail_closed(self):
        for example in self.fixture['invalidBindings']:
            with self.subTest(case=example['case']),self.assertRaises((ValueError,UnicodeError)):binding_digest(example['value'])
    def test_registration_unknown_or_mutated_field_never_same_digest(self):
        good=self.fixture['registration']
        for change in ({'extra':'x'},{'schema':True},{'ledgerSchemaId':'legacy'},{'ledgerInstanceId':'A'*64}):
            with self.subTest(change=change),self.assertRaises(ValueError):registration_digest({**good,**change})
        self.assertNotEqual(registration_digest({**good,'providerProfileDigest':'9'*64}),self.fixture['registrationDigest'])

if __name__=='__main__':unittest.main()
