"""锁死 measure_partials 的回归：**已完成的权重分片必须计入已下字节**。

背景（PR #838）：旧实现只累加 `.part` 文件，把已经下完（完整文件、无 `.part`）的大分片漏掉了，
于是 chatnt 的 44%（7.07/16.09 GB）被误报成 12.9%。这条测试用「一个已完成分片 + 一个 .part +
一个未开始分片」的合成目录断言百分比，防止该 bug 再次出现，不靠手工跑。
"""
from __future__ import annotations

import importlib.util
from pathlib import Path
import tempfile
import unittest

_BUILD = Path(__file__).resolve().parents[1] / "scripts" / "build-assets-lock.py"


def _load_build_module():
    spec = importlib.util.spec_from_file_location("build_assets_lock", _BUILD)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)  # type: ignore[union-attr]
    return mod


class MeasurePartialsTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.mod = _load_build_module()

    def test_completed_shard_is_counted_not_only_part(self):
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "chatnt").mkdir()
            # shard1：已完成（完整文件，无 .part），声明 100B
            (root / "chatnt" / "model-00001-of-00004.safetensors").write_bytes(b"a" * 100)
            # shard2：续传中，.part 只有 30B，声明 100B
            (root / "chatnt" / "model-00002-of-00004.safetensors.part").write_bytes(b"b" * 30)
            # shard3：未开始，声明 200B（文件不存在）
            entry = {
                "id": "chatnt",
                "artifacts": [
                    {"path": "chatnt/model-00001-of-00004.safetensors", "size": 100, "sha256": "x" * 64},
                    {"path": "chatnt/model-00002-of-00004.safetensors", "size": 100, "sha256": "y" * 64},
                    {"path": "chatnt/model-00003-of-00004.safetensors", "size": 200, "sha256": "z" * 64},
                ],
            }

            prog = self.mod.measure_partials(entry, root)
            self.assertIsNotNone(prog)
            # 关键断言：已完成分片(100) + 续传 .part(30) = 130，绝不是旧的「只算 .part」= 30
            self.assertEqual(prog["bytesOnDisk"], 130)
            self.assertNotEqual(prog["bytesOnDisk"], 30)
            self.assertEqual(prog["bytesExpected"], 400)
            self.assertEqual(prog["percent"], 32.5)  # 130/400
            self.assertEqual(prog["shardsComplete"], 1)
            self.assertEqual(prog["shardsInProgress"], 1)
            self.assertEqual(prog["shardsMissing"], 1)
            self.assertEqual(prog["shardsTotal"], 3)

            # 逐片明细也要对：完成片 state=complete 且 sha256Verified，续传片 state=partial
            by_state = {s["artifact"]: s["state"] for s in prog["shards"]}
            self.assertEqual(by_state["chatnt/model-00001-of-00004.safetensors"], "complete")
            self.assertEqual(by_state["chatnt/model-00002-of-00004.safetensors"], "partial")
            self.assertEqual(by_state["chatnt/model-00003-of-00004.safetensors"], "missing")
            shard1 = next(s for s in prog["shards"] if s["state"] == "complete")
            self.assertTrue(shard1["sha256Verified"])

    def test_sidecar_bytes_are_not_mixed_into_shard_denominator(self):
        """两栏口径：sidecar 的字节只能进 asset*，不许进 shards*。

        背景：chatnt 的 16,089,866,448 B 里含 16 个 sidecar 共 2,568,394 B。若把它们并进
        权重分母，4 片全下完也只有 99.98%，会被读成"还没下完"。这条测试锁死拆分。
        """
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "chatnt").mkdir()
            (root / "chatnt" / "model-00001-of-00004.safetensors").write_bytes(b"a" * 100)
            (root / "chatnt" / "model-00002-of-00004.safetensors").write_bytes(b"b" * 100)
            (root / "chatnt" / "config.json").write_bytes(b"c" * 7)
            entry = {
                "id": "chatnt",
                "artifacts": [
                    {"path": "chatnt/model-00001-of-00004.safetensors", "size": 100, "sha256": "x" * 64},
                    {"path": "chatnt/model-00002-of-00004.safetensors", "size": 100, "sha256": "y" * 64},
                    {"path": "chatnt/config.json", "size": 7, "sha256": None},
                ],
            }

            prog = self.mod.measure_partials(entry, root)
            self.assertIsNotNone(prog)
            # 权重 2 片全完成 → shards 口径 100%，sidecar 不参与这个分母
            self.assertEqual(prog["shardsBytesExpected"], 200)
            self.assertEqual(prog["shardsBytesOnDisk"], 200)
            self.assertEqual(prog["shardsPercent"], 100.0)
            # 整目录口径把 sidecar 算进来，两者刻意不同
            self.assertEqual(prog["assetBytesExpected"], 207)
            self.assertEqual(prog["assetBytesOnDisk"], 207)
            self.assertEqual(prog["assetBytesExpected"] - prog["shardsBytesExpected"], 7)

    def test_bytes_breakdown_on_copied_entry(self):
        """复制完成后两栏仍在：copied 条目也要能复核 shards 与 asset 两个数。"""
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "chatnt").mkdir()
            (root / "chatnt" / "model-00001-of-00004.safetensors").write_bytes(b"a" * 100)
            (root / "chatnt" / "model-00002-of-00004.safetensors").write_bytes(b"b" * 50)
            (root / "chatnt" / "config.json").write_bytes(b"c" * 7)
            entry = {
                "id": "chatnt",
                "group": "gpu_weights",
                "kind": "weights",
                "replication_scope": "full",
                "license": "L",
                "source_urls": ["https://hf-mirror.com/x/model-00001-of-00004.safetensors"],
                "local_path": "D:/tmp/chatnt/model-00001-of-00004.safetensors",
                "verify_basis": "hf_lfs_sha256",
                "artifacts": [
                    {"path": "chatnt/model-00001-of-00004.safetensors", "size": 100,
                     "sha256": "x" * 64, "status": "verified"},
                    {"path": "chatnt/model-00002-of-00004.safetensors", "size": 50,
                     "sha256": "y" * 64, "status": "verified"},
                    {"path": "chatnt/config.json", "size": 7, "sha256": "z" * 64, "status": "verified"},
                ],
            }
            record = self.mod.build_asset(entry, None, root)
            bd = record.get("bytesBreakdown")
            self.assertIsNotNone(bd)
            self.assertEqual(bd["shardsBytesExpected"], 150)
            self.assertEqual(bd["assetBytesExpected"], 157)
            self.assertEqual(bd["sidecarsBytes"], 7)
            self.assertEqual(bd["shardsPercent"], 100.0)
            self.assertEqual(bd["shardsVerified"], 2)


if __name__ == "__main__":
    unittest.main()
