import importlib.util
from pathlib import Path
import unittest

spec = importlib.util.spec_from_file_location('full_compare', Path(__file__).resolve().parents[1] / 'scripts/biomni-audit/compare-airway-full-tables.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)


class FullComparisonTests(unittest.TestCase):
    def test_missing_nonsignificant_gene_and_na_drift_cannot_pass(self):
        baseline = {'A': [2., .01], 'B': [None, None]}
        self.assertEqual(module.compare(baseline, baseline, 2)['numericComparison'], 'pass')
        self.assertEqual(module.compare(baseline, {'A': [2., .01]}, 2)['numericComparison'], 'fail')
        self.assertEqual(module.compare(baseline, {'A': [2., .01], 'B': [0., None]}, 2)['numericComparison'], 'fail')

    def test_identical_significant_sets_do_not_hide_numeric_failure(self):
        baseline = {'A': [2., .01], 'B': [.1, .9]}
        report = module.compare(baseline, {'A': [2., .01], 'B': [.10002, .900001]}, 2)
        self.assertTrue(report['significantSetEqual'])
        self.assertEqual(report['numericComparison'], 'fail')
        self.assertEqual(report['log2fcViolations'], 1)
        self.assertEqual(report['padjViolations'], 1)


if __name__ == '__main__':
    unittest.main()
