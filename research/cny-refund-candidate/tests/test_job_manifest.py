import hashlib,pathlib,re,unittest
ROOT=pathlib.Path(__file__).resolve().parents[1]
class JobGuards(unittest.TestCase):
    def test_frozen_manifest_matches_exact_runtime_sources(self):
        expected={'go.mod','go.sum','schema/cny_refund_candidate.sql','refundcore/refund.go','refundcore/refund_test.go','refundcore/postgres_integration_test.go','scripts/tianhe-refund-go-pg.sbatch','scripts/refund-supervisor.py'}
        seen=set()
        for line in (ROOT/'SOURCES.sha256').read_text(encoding='ascii').splitlines():
            match=re.fullmatch(r'([0-9a-f]{64})  ([A-Za-z0-9_./-]+)',line);self.assertIsNotNone(match)
            digest,name=match.groups();self.assertIn(name,expected);self.assertNotIn(name,seen);seen.add(name)
            self.assertEqual(hashlib.sha256((ROOT/name).read_bytes()).hexdigest(),digest)
        self.assertEqual(seen,expected)
    def test_budget_and_nonrequeue_are_explicit(self):
        script=(ROOT/'scripts/tianhe-refund-go-pg.sbatch').read_text(encoding='utf8')
        for token in ('#SBATCH --partition=ft_test','#SBATCH --cpus-per-task=2','#SBATCH --time=00:20:00','#SBATCH --no-requeue','GOMAXPROCS=2','-p 1','GOWORK=off','GOPROXY=off','--auth-host=scram-sha-256','SHOW data_directory'):
            self.assertIn(token,script)
        self.assertLess(script.index('SHOW data_directory'),script.index('"$pg_bin/createdb" "$db"'))
        self.assertNotRegex(script,r'(?m)^\s*(s|yh)batch\s')
if __name__=='__main__':unittest.main()
