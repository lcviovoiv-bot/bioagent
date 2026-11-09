"""B2-2 A-batch oracle: protocols (2 mirrored tools).

The upstream module resolves its protocol directory next to its own installed
copy (``/opt/biomni/biomni/tool/protocols`` in the worker image); the BioAgent
mirror reads the vendored ``upstream/biomni`` tree. The oracle normalises those
absolute roots to ``<BIOMNI>`` and still compares the full text content, file
name and source directory exactly.

Run inside the pinned worker image (stdlib + requests at import time):

    python -B services/biomni-worker/test_oracle_protocols.py
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402

CASES = [
    {
        "id": "protocols-list-all",
        "module": "protocols",
        "function": "list_local_protocols",
        "kwargs": {},
        "note": "full local protocol catalogue; absolute roots normalised to <BIOMNI>",
    },
    {
        "id": "protocols-list-addgene",
        "module": "protocols",
        "function": "list_local_protocols",
        "kwargs": {"source": "addgene"},
        "note": "source-filtered catalogue",
    },
    {
        "id": "protocols-read-agarose-gel",
        "module": "protocols",
        "function": "read_local_protocol",
        "kwargs": {
            "filename": "Addgene_ Protocol - How to Run an Agarose Gel.txt",
            "source": "addgene",
        },
        "note": "full protocol text must be byte-identical",
    },
    {
        "id": "protocols-read-missing-file",
        "module": "protocols",
        "function": "read_local_protocol",
        "kwargs": {"filename": "no-such-protocol-file.txt"},
        "parity": "raises",
        "expected_exception_type": "FileNotFoundError",
        "note": "missing protocol fails closed with the upstream error text",
    },
]

if __name__ == "__main__":
    oracle.main(CASES, "ProtocolsOracleTests")
