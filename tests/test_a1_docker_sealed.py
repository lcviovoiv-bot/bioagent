import hashlib
from pathlib import Path
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "services" / "biomni-worker"))
import a1_docker_sealed as sealed


class SealedInputTests(unittest.TestCase):
    def test_invalid_trusted_limits_are_refused_before_allocating(self):
        digest = hashlib.sha256(b"a").hexdigest()
        for kwargs in [dict(expected_size=True, expected_sha256=digest, max_bytes=4),
                       dict(expected_size=5, expected_sha256=digest, max_bytes=4),
                       dict(expected_size=1, expected_sha256="A" * 64, max_bytes=4),
                       dict(expected_size=1, expected_sha256=digest, max_bytes=2_000_000_001)]:
            with self.subTest(kwargs=kwargs), self.assertRaises(sealed.SealedInputError):
                sealed.seal_approved_chunks([b"a"], **kwargs)

    def test_missing_linux_sealing_fails_closed(self):
        with patch.object(sealed, "fcntl", None), self.assertRaisesRegex(sealed.SealedInputError, "sealed_input_unavailable"):
            sealed.seal_approved_chunks([b"a"], expected_size=1, expected_sha256=hashlib.sha256(b"a").hexdigest(), max_bytes=1)


if __name__ == "__main__": unittest.main()
