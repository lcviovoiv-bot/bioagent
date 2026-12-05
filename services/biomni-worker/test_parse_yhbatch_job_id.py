"""Tests for the gate-side strict yhbatch job-id parser.

与 ``tests/hpc-agent.test.py`` 的分工：那份测的是 **agent 运行时**的宽松解析器
（``deploy/hpc-agent/biomni_hpc_agent.py#parse_yhbatch_job_id``，解析不到返回
``None``）；这份测的是 **门判据**的严格解析器
（``scripts/parse-yhbatch-job-id.py``，解析不到抛异常）。两者行为**故意不同**，
所以不复用同一套断言。

覆盖矩阵（每个用例名对应一条判据，不做「顺手多测几个」）：
    * 主形态        ``Submitted batch job <id>``
    * 多行          banner 前后有噪声行
    * 无匹配        必须抛异常（而不是返回 None / 空串）
    * 伪匹配        裸数字行、时间戳、节点编号都不许被当成 id
    * 歧义          两个不同 id 必须抛异常
    * CLJ 退出码    0 印 id、2 印错误码

跑法::

    python3 -m unittest discover -s services/biomni-worker -p 'test_parse_yhbatch_job_id.py' -v
    # 或
    python3 services/biomni-worker/test_parse_yhbatch_job_id.py
"""

from __future__ import annotations

import importlib.util
import io
import unittest
from pathlib import Path
from typing import Any
from unittest import mock

MODULE_PATH = Path(__file__).resolve().parents[2] / "scripts" / "parse-yhbatch-job-id.py"
_SPEC = importlib.util.spec_from_file_location("parse_yhbatch_job_id", MODULE_PATH)
assert _SPEC and _SPEC.loader, f"cannot load parser module at {MODULE_PATH}"
PARSER: Any = importlib.util.module_from_spec(_SPEC)
_SPEC.loader.exec_module(PARSER)


class SubmittedBannerTest(unittest.TestCase):
    """主形态：``sbatch`` 标准 banner。"""

    def test_parses_canonical_banner(self) -> None:
        self.assertEqual(PARSER.parse_yhbatch_job_id("Submitted batch job 7373151"), "7373151")

    def test_parses_banner_with_trailing_newline(self) -> None:
        self.assertEqual(PARSER.parse_yhbatch_job_id("Submitted batch job 7373151\n"), "7373151")

    def test_parses_banner_that_landed_on_stderr(self) -> None:
        """有的包装把 banner 打到 stderr；stdout 为空时仍要能解析。"""
        self.assertEqual(PARSER.parse_yhbatch_job_id("", "Submitted batch job 42"), "42")

    def test_is_case_insensitive_and_space_tolerant(self) -> None:
        self.assertEqual(
            PARSER.parse_yhbatch_job_id("SUBMITTED   BATCH   JOB   12345"),
            "12345",
        )

    def test_parses_angle_bracket_form(self) -> None:
        """``Job <12345> submitted`` 形态显式带 id，接受。"""
        self.assertEqual(PARSER.parse_yhbatch_job_id("Job <987> submitted"), "987")


class LabeledFormTest(unittest.TestCase):
    """带显式标签的次要形态。"""

    def test_parses_jobid_label(self) -> None:
        self.assertEqual(PARSER.parse_yhbatch_job_id("JOBID: 456"), "456")

    def test_parses_job_id_label_without_colon(self) -> None:
        self.assertEqual(PARSER.parse_yhbatch_job_id("job id = 457"), "457")

    def test_label_is_required_for_bare_digit_acceptance(self) -> None:
        """裸数字行没有标签 → 不许接受（对照下面 PseudoMatchTest）。"""
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("458")


class MultilineTest(unittest.TestCase):
    """多行：banner 前后都可能混入登录节点噪声。"""

    def test_banner_after_noise_lines(self) -> None:
        stdout = "\n".join(
            [
                "Warning: Permanently added '25.8.100.22' to the list of known hosts.",
                "Last login: Fri Dec  5 16:48:11 2026 from 10.0.0.7",
                "Submitted batch job 7373151",
                "sbatch: note: queue ft_test is shared",
            ]
        )
        self.assertEqual(PARSER.parse_yhbatch_job_id(stdout), "7373151")

    def test_banner_between_yhqueue_style_header_and_rows(self) -> None:
        stdout = "\n".join(
            [
                "JOBID PARTITION     NAME         USER ST       TIME  NODES NODELIST(REASON)",
                "Submitted batch job 7373152",
            ]
        )
        self.assertEqual(PARSER.parse_yhbatch_job_id(stdout), "7373152")

    def test_same_id_repeated_is_not_ambiguous(self) -> None:
        """同一个 id 出现两次（stdout + stderr 各一次）不算歧义。"""
        stdout = "Submitted batch job 7373151"
        stderr = "JOBID: 7373151"
        self.assertEqual(PARSER.parse_yhbatch_job_id(stdout, stderr), "7373151")


class NoMatchTest(unittest.TestCase):
    """无匹配：必须抛异常，绝不返回 None（这是本解析器存在的理由）。"""

    def test_empty_output_raises(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("")

    def test_whitespace_only_raises(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("   \n\t\n")

    def test_free_text_raises(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("no id")

    def test_scheduler_error_raises(self) -> None:
        """真实失败输出必须变成异常，而不是「安静地没有 id」。"""
        stderr = "\n".join(
            [
                "sbatch: error: Batch job submission failed: Invalid account or account/partition combination",
                "sbatch: error: Unable to allocate resources: Invalid partition name specified",
            ]
        )
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("", stderr)

    def test_never_returns_none(self) -> None:
        """显式钉死「不返回 None」这条契约。"""
        for payload in ("", "no id", "  ", "Submitted batch"):
            with self.subTest(payload=payload):
                try:
                    result = PARSER.parse_yhbatch_job_id(payload)
                except PARSER.YhbatchIdParseError:
                    continue
                self.assertIsNotNone(result, f"returned None for {payload!r}")

    def test_non_string_input_raises(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id(None)  # type: ignore[arg-type]


class PseudoMatchTest(unittest.TestCase):
    """伪匹配：这些看起来像 id，但都不是提交 banner。"""

    def test_bare_digit_line_raises(self) -> None:
        """旧宽松解析器会把最后一行纯数字当 id —— 本解析器必须拒绝。"""
        stdout = "some diagnostic output\n7373151"
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id(stdout)

    def test_timestamp_is_not_a_job_id(self) -> None:
        stdout = "2026-12-05 16:51:03 job finished"
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id(stdout)

    def test_nodelist_is_not_a_job_id(self) -> None:
        stdout = "NODELIST=cn6186"
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id(stdout)

    def test_almost_banner_is_rejected(self) -> None:
        """少一个词的近似 banner 不算命中（防止把 sbatch 用法提示当 id）。"""
        stdout = "sbatch: usage: sbatch [-N nodes] job 12345"
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id(stdout)

    def test_stderr_alone_without_banner_raises(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("Submitted batch", "job would have been 999")


class AmbiguityTest(unittest.TestCase):
    """歧义：两个不同 id → 抛异常，不猜。"""

    def test_two_distinct_banners_raise(self) -> None:
        stdout = "Submitted batch job 111\nSubmitted batch job 222"
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id(stdout)

    def test_banner_and_conflicting_label_raise(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError):
            PARSER.parse_yhbatch_job_id("Submitted batch job 111", "JOBID: 222")

    def test_error_message_names_both_ids(self) -> None:
        with self.assertRaises(PARSER.YhbatchIdParseError) as ctx:
            PARSER.parse_yhbatch_job_id("Submitted batch job 111\nSubmitted batch job 222")
        message = str(ctx.exception)
        self.assertIn("111", message)
        self.assertIn("222", message)


class CliTest(unittest.TestCase):
    """CLI 契约：0 印 id、2 印错误码到 stderr。"""

    def test_cli_success_prints_id(self) -> None:
        with mock.patch("sys.stdin", io.StringIO("Submitted batch job 7373151\n")):
            with mock.patch("sys.stdout", new_callable=io.StringIO) as out:
                code = PARSER.main([])
        self.assertEqual(code, 0)
        self.assertEqual(out.getvalue(), "7373151\n")

    def test_cli_failure_returns_2_and_writes_code(self) -> None:
        with mock.patch("sys.stdin", io.StringIO("no id here\n")):
            with mock.patch("sys.stdout", new_callable=io.StringIO):
                with mock.patch("sys.stderr", new_callable=io.StringIO) as err:
                    code = PARSER.main([])
        self.assertEqual(code, 2)
        self.assertIn("E_YHBATCH_ID_UNPARSEABLE", err.getvalue())

    def test_cli_failure_never_prints_blank_id(self) -> None:
        """失败的 stdout 必须是空的，否则下游 `$( ... )` 会拿到空串当 id。"""
        with mock.patch("sys.stdin", io.StringIO("Submitted batch\n")):
            with mock.patch("sys.stdout", new_callable=io.StringIO) as out:
                with mock.patch("sys.stderr", new_callable=io.StringIO):
                    code = PARSER.main([])
        self.assertEqual(code, 2)
        self.assertEqual(out.getvalue(), "")


if __name__ == "__main__":
    unittest.main(verbosity=2)
