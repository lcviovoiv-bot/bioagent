"""PNG/SVG publication guard for delivery figures. Stdlib only, no gateway."""

from __future__ import annotations

import struct
import sys
import tempfile
import unittest
import zlib
from pathlib import Path

HERE = Path(__file__).resolve().parents[1] / "integrations" / "biogenius"
sys.path.insert(0, str(HERE))

from delivery import assemble_delivery  # noqa: E402


def _chunk(ctype: bytes, data: bytes) -> bytes:
    crc = zlib.crc32(ctype + data) & 0xFFFFFFFF
    return struct.pack(">I", len(data)) + ctype + data + struct.pack(">I", crc)


class FigurePublicationTest(unittest.TestCase):
    def test_png_title_chunk_drops_product_mark(self) -> None:
        ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
        png = b"".join(
            [
                b"\x89PNG\r\n\x1a\n",
                _chunk(b"IHDR", ihdr),
                _chunk(b"tEXt", "Title\x00智生 · 热图".encode()),
                _chunk(b"tEXt", b"Note\x00log2FC"),
                _chunk(b"IEND", b""),
            ]
        )
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "root"
            work = Path(tmp) / "work"
            (root / "output" / "fig1").mkdir(parents=True)
            (root / "output" / "fig1" / "heatmap.png").write_bytes(png)
            (root / "output" / "fig1_PLAN.json").write_text("{}", encoding="utf-8")
            assemble_delivery(work, "fig1", {"status": "completed", "totalSteps": 0, "steps": {}}, root, HERE)
            saved = (work / "out" / "figures" / "heatmap.png").read_bytes()
            self.assertNotIn("智生".encode(), saved)
            self.assertIn(b"log2FC", saved)
            report = (work / "out" / "REPORT.md").read_text(encoding="utf-8")
            self.assertIn("BioGenius", report)


if __name__ == "__main__":
    unittest.main()
