"""Compare the reviewed upstream compute path against the actual official functions.

The gold standard here is the locked upstream `biomni/tool/molecular_biology.py`
itself, executed verbatim (not a hand-written TS port). Each test either runs the
official function directly and deep-equals the reviewed child's `result`, or
asserts the reviewed child rejects input the official sandbox must reject.
"""
import ast
import hashlib
import importlib.util
import json
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "upstream/biomni/biomni/tool/molecular_biology.py"
LOCK = ROOT / "services/biomni-worker/SOURCE.lock.json"

spec = importlib.util.spec_from_file_location("reviewed_tool", ROOT / "services/biomni-worker/reviewed_tool.py")
reviewed = importlib.util.module_from_spec(spec)
spec.loader.exec_module(reviewed)


def _official_functions():
    raw = SOURCE.read_bytes().replace(b"\r\n", b"\n")
    tree = ast.parse(raw.decode("utf-8"))
    by_name = {node.name: node for node in tree.body if isinstance(node, ast.FunctionDef)}
    return raw, by_name


def run_official(tool, args):
    """Extract the exact locked function(s) and execute them unchanged."""
    raw, by_name = _official_functions()
    from Bio.Seq import Seq
    if tool == "find_restriction_sites":
        from Bio import Restriction
        fns = [by_name["find_restriction_sites"]]
        namespace = {"Seq": Seq, "Restriction": Restriction}
    else:
        fns = [by_name["align_sequences"], by_name["pcr_simple"]]
        namespace = {"Seq": Seq}
    exec(compile(ast.Module(body=fns, type_ignores=[]), str(SOURCE), "exec"), namespace)
    return namespace[tool](**args)


class SourceLockTests(unittest.TestCase):
    def test_molecular_biology_source_hash_matches_lock(self):
        raw = SOURCE.read_bytes().replace(b"\r\n", b"\n")
        locked = json.loads(LOCK.read_text(encoding="utf-8"))
        self.assertEqual(hashlib.sha256(raw).hexdigest(), locked["files"]["biomni/tool/molecular_biology.py"])

    def test_reviewed_provenance_records_source_hash_and_versions(self):
        import Bio
        out = reviewed.execute({"tool": "find_restriction_sites", "args": {
            "dna_sequence": "AAAAGAATTCAAAAGGATCCAAAA", "enzymes": ["EcoRI", "BamHI"], "is_circular": False,
        }})
        locked = json.loads(LOCK.read_text(encoding="utf-8"))
        prov = out["provenance"]
        self.assertEqual(prov["source"], "upstream/biomni/biomni/tool/molecular_biology.py")
        self.assertEqual(prov["sourceSha256"], locked["files"]["biomni/tool/molecular_biology.py"])
        self.assertEqual(prov["biopythonVersion"], Bio.__version__)
        self.assertEqual(prov["execution"], "reviewed-upstream-function-child")
        self.assertRegex(prov["implementationAstHash"], r"^[a-f0-9]{64}$")


class FindRestrictionSitesTests(unittest.TestCase):
    def test_reproduces_official_cut_offsets_and_overhang(self):
        seq = "AAAAGAATTCAAAAGGATCCAAAA"
        args = {"dna_sequence": seq, "enzymes": ["EcoRI", "BamHI"], "is_circular": False}
        expected = run_official("find_restriction_sites", args)
        actual = reviewed.execute({"tool": "find_restriction_sites", "args": args})
        self.assertEqual(actual["result"], expected)
        eco = actual["result"]["restriction_sites"]["EcoRI"]
        self.assertEqual(eco["recognition_sequence"], "G^AATT_C")
        self.assertEqual(eco["cut_positions"]["5_prime"], 1)
        self.assertEqual(eco["cut_positions"]["3_prime"], -1)
        self.assertEqual(eco["cut_positions"]["overhang"], -4)  # 3' overhang
        self.assertEqual(eco["cut_positions"]["overhang_type"], "sticky")
        self.assertEqual(eco["sites"], [6])

    def test_blunt_enzyme_reports_zero_overhang(self):
        args = {"dna_sequence": "AAACCCGGGTTT", "enzymes": ["SmaI"], "is_circular": False}
        expected = run_official("find_restriction_sites", args)
        actual = reviewed.execute({"tool": "find_restriction_sites", "args": args})
        self.assertEqual(actual["result"], expected)
        sma = actual["result"]["restriction_sites"]["SmaI"]
        self.assertEqual(sma["cut_positions"]["overhang"], 0)
        self.assertEqual(sma["cut_positions"]["overhang_type"], "blunt")

    def test_circular_topology_matches_official(self):
        args = {"dna_sequence": "AAAAGAATTC", "enzymes": ["EcoRI"], "is_circular": True}
        self.assertEqual(
            reviewed.execute({"tool": "find_restriction_sites", "args": args})["result"],
            run_official("find_restriction_sites", args),
        )

    def test_multiple_hits_matches_official(self):
        args = {"dna_sequence": "GAATTCAAAGAATTC", "enzymes": ["EcoRI"], "is_circular": False}
        actual = reviewed.execute({"tool": "find_restriction_sites", "args": args})
        self.assertEqual(actual["result"], run_official("find_restriction_sites", args))
        self.assertEqual(actual["result"]["restriction_sites"]["EcoRI"]["sites"], [2, 11])

    def test_invalid_enzyme_is_rejected(self):
        with self.assertRaises(ValueError):
            reviewed.execute({"tool": "find_restriction_sites", "args": {
                "dna_sequence": "AAAA", "enzymes": ["NotARealEnzyme"], "is_circular": False,
            }})


class PcrSimpleTests(unittest.TestCase):
    def test_reproduces_official_multi_product_alignment(self):
        args = {"sequence": "GGGGGAAAAACCCCC", "forward_primer": "AAAAA", "reverse_primer": "CCCCC"}
        expected = run_official("pcr_simple", args)
        actual = reviewed.execute({"tool": "pcr_simple", "args": args})
        self.assertEqual(actual["result"], expected)
        products = actual["result"]["products"]
        self.assertTrue(products, "expected at least one product")
        self.assertTrue(any(p["forward_mismatches"] or p["reverse_mismatches"] for p in products),
                        "official PCR must surface allowed mismatches")

    def test_no_bind_is_honest_not_empty(self):
        args = {"sequence": "GGGGGCCCCC", "forward_primer": "AAAAA", "reverse_primer": "TTTTT", "circular": False}
        actual = reviewed.execute({"tool": "pcr_simple", "args": args})
        self.assertEqual(actual["result"], run_official("pcr_simple", args))
        self.assertFalse(actual["result"]["success"])
        self.assertEqual(actual["result"]["forward_binding_sites"], 0)
        self.assertEqual(actual["result"]["reverse_binding_sites"], 0)

    def test_circular_wrap_matches_official(self):
        args = {"sequence": "GGGGGAAAAACCCCC", "forward_primer": "CCCCC", "reverse_primer": "AAAAA", "circular": True}
        actual = reviewed.execute({"tool": "pcr_simple", "args": args})
        self.assertEqual(actual["result"], run_official("pcr_simple", args))

    def test_pcr_provenance_records_dependency_hashes(self):
        out = reviewed.execute({"tool": "pcr_simple", "args": {
            "sequence": "GGGGGAAAAACCCCC", "forward_primer": "AAAAA", "reverse_primer": "CCCCC",
        }})
        hashes = out["provenance"]["implementationAstHashes"]
        self.assertEqual(set(hashes), {"align_sequences", "pcr_simple"})
        for digest in hashes.values():
            self.assertRegex(digest, r"^[a-f0-9]{64}$")


class ResourceBudgetTests(unittest.TestCase):
    def test_oversized_sequence_rejected(self):
        with self.assertRaises(ValueError) as ctx:
            reviewed.execute({"tool": "find_restriction_sites", "args": {
                "dna_sequence": "A" * 100_001, "enzymes": ["EcoRI"], "is_circular": False,
            }})
        self.assertEqual(str(ctx.exception), "reviewed_sequence_invalid")

    def test_oversized_enzyme_list_rejected(self):
        with self.assertRaises(ValueError) as ctx:
            reviewed.execute({"tool": "find_restriction_sites", "args": {
                "dna_sequence": "A" * 100, "enzymes": [f"EcoR{i}" for i in range(17)], "is_circular": False,
            }})
        self.assertEqual(str(ctx.exception), "reviewed_enzymes_invalid")

    def test_oversized_primer_rejected(self):
        with self.assertRaises(ValueError) as ctx:
            reviewed.execute({"tool": "pcr_simple", "args": {
                "sequence": "A" * 1000, "forward_primer": "A" * 501, "reverse_primer": "C" * 10,
            }})
        self.assertEqual(str(ctx.exception), "reviewed_primer_invalid")

    def test_unknown_tool_never_dispatches(self):
        with self.assertRaises(ValueError) as ctx:
            reviewed.execute({"tool": "arbitrary_python", "args": {"__import__": "os"}})
        self.assertEqual(str(ctx.exception), "reviewed_tool_not_allowed")


if __name__ == "__main__":
    unittest.main()
