"""DSML markup must not reach bash/python (Biomni execute-tag extraction parity)."""
from __future__ import annotations

import unittest

from execute_sanitize import format_timeout_observation, sanitize_execute_code


class SanitizeExecuteCodeTest(unittest.TestCase):
    def test_leaves_plain_code_alone(self):
        src = "import pandas as pd\nprint(1)\n"
        self.assertEqual(sanitize_execute_code(src), src)

    def test_extracts_dsml_parameter_body(self):
        wrapped = (
            "<|DSML|invoke name=execute>"
            "<|DSML|parameter name=code>"
            "import pandas as pd\nprint(df.head())"
            "</|DSML|parameter>"
            "</|DSML|invoke>"
        )
        self.assertEqual(
            sanitize_execute_code(wrapped),
            "import pandas as pd\nprint(df.head())",
        )

    def test_strips_garbled_deepseek_dsml_tags(self):
        src = (
            "print(1)\n"
            "</｜DSML｜parameter>\n"
            "print(2)\n"
        )
        cleaned = sanitize_execute_code(src)
        self.assertNotIn("DSML", cleaned.upper())
        self.assertIn("print(1)", cleaned)
        self.assertIn("print(2)", cleaned)


    def test_timeout_observation_mentions_idle_kernel(self):
        text = format_timeout_observation(900, "k-cmwalm7t4000f7aofa6hn8e93")
        self.assertIn("[Execution timed out after 15 minutes.", text)
        self.assertIn("Kernel k-cmwalm7t4000f7aofa6hn8e93 is idle", text)
        self.assertIn("variables and imports are preserved", text)


if __name__ == "__main__":
    unittest.main()
