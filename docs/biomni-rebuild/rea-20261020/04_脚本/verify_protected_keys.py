#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
复验 preflight.py 的 protected_key_errors 边界行为
====================================================
目的: 第 13 轮记录「注释里的键也误拒(不剥离注释)」等 3 个边界。
      本脚本把 preflight_py.py 的关键函数**原样复制**, 跑一组对照用例,
      验证这些边界在当前这份源码下是否仍然成立。

关键函数(逐字复制自 preflight_py.py 第 28-141 行):
  PROTECTED_USER_CONFIG_KEYS / _CONFIG_IDENTIFIER / _COMMENT_OR_STRING_RE /
  _strip_comments / protected_key_errors
"""
import re

# ===== 以下逐字复制自 preflight_py.py =====
PROTECTED_USER_CONFIG_KEYS = frozenset({
    "cloudcache", "cliPath", "errorStrategy", "executionRole", "executor", "fusion",
    "jobRole", "maxSpotAttempts", "maxRetries", "queue", "resourceLabels",
    "resourceLimits", "terminateUnschedulableJobs", "wave", "workDir",
})
_CONFIG_IDENTIFIER = re.compile(r"\b[A-Za-z_][A-Za-z0-9_]*\b")
_COMMENT_OR_STRING_RE = re.compile(
    r"(?P<string>'(?:\\.|[^'\\])*'|\"(?:\\.|[^\"\\])*\")"
    r"|(?P<block_comment>/\*.*?\*/)"
    r"|(?P<line_comment>//[^\n]*)",
    re.DOTALL,
)


def _strip_comments(content: str) -> str:
    return _COMMENT_OR_STRING_RE.sub(lambda m: m.group("string") or "", content)


def protected_key_errors(files: dict[str, str]) -> list[str]:
    errors = []
    for alias, content in sorted(files.items()):
        if not alias.endswith(".config"):
            continue
        hits = sorted(set(_CONFIG_IDENTIFIER.findall(content)) & PROTECTED_USER_CONFIG_KEYS)
        if hits:
            errors.append(f"{alias}: User Nextflow config cannot override platform-owned settings: {', '.join(hits)}")
    return errors
# ===== 复制结束 =====


def run(alias, content, label):
    """跑一次 protected_key_errors, 返回命中的键列表。"""
    errs = protected_key_errors({alias: content})
    if not errs:
        return []
    # 从报错文本里解析出命中的键
    hit_part = errs[0].split(": ", 2)[-1]
    return hit_part.split(", ")


def main():
    print("=" * 66)
    print("复验: protected_key_errors 边界行为")
    print(f"保留键共 {len(PROTECTED_USER_CONFIG_KEYS)} 个")
    print("=" * 66)

    cases = [
        # ---- 边界①：注释里的键 ----
        ("nextflow.config", "// executor = 'awsbatch'\nprocess {}\n",
         "边界① 行注释 // executor"),  # 第13轮结论: 会误拒
        ("nextflow.config", "/* executor = 'awsbatch' */\nprocess {}\n",
         "边界① 块注释 /* executor */"),
        ("nextflow.config", "process { executor = 'local' }\n",
         "正常配置 executor"),  # 对照组: 真实配置应拒绝

        # ---- 边界②：子串不命中 ----
        ("nextflow.config", "process { myexecutor = 'x' }\n",
         "边界② 子串 myexecutor"),  # 第13轮结论: 不命中
        ("nextflow.config", "process { executorName = 'x' }\n",
         "边界② 后缀 executorName"),
        ("nextflow.config", "process { executor = 'x' }\n",
         "边界② 精确 executor"),  # 对照组: 应命中

        # ---- 边界③：非 .config 不检查 ----
        ("main.nf", "workflow { executor = 'awsbatch' }\n",
         "边界③ main.nf 里的 executor"),  # 第13轮结论: 不检查
        ("workflows/foo.nf", "process { executor = 'x' }\n",
         "边界③ .nf 文件里的 executor"),

        # ---- 补充：字符串里的键 ----
        ("nextflow.config", "process { container = 'executor' }\n",
         "补充 字符串 'executor'"),  # 关键: 字符串会不会被误判?
        ("nextflow.config", 'process { label = "workDir" }\n',
         '补充 字符串 "workDir"'),
    ]

    print("\n用例 | 预期(第13轮结论) | 实测 | 判定")
    print("-" * 66)
    for alias, content, label in cases:
        hits = run(alias, content, label)
        print(f"{label:32s} | {hits if hits else '[]'}")

    print("\n" + "=" * 66)
    print("关键结论:")
    print("-" * 66)
    # 具体判断边界①
    line_comment_hits = run("nextflow.config", "// executor = 'awsbatch'\nprocess {}\n", "")
    block_comment_hits = run("nextflow.config", "/* executor = 'awsbatch' */\nprocess {}\n", "")
    real_hits = run("nextflow.config", "process { executor = 'local' }\n", "")
    str_hits = run("nextflow.config", "process { container = 'executor' }\n", "")

    print(f"  行注释 // executor      -> {'命中 executor(误拒)' if line_comment_hits else '不命中'}")
    print(f"  块注释 /* executor */   -> {'命中 executor(误拒)' if block_comment_hits else '不命中'}")
    print(f"  真实配置 executor       -> {'命中(正确拒绝)' if real_hits else '漏检!'}")
    print(f"  字符串 'executor'       -> {'命中(误拒)' if str_hits else '不命中(正确, 字符串被剥离或单词边界)'}")

    # 判断 _strip_comments 是否被 protected_key_errors 使用
    print("\n" + "-" * 66)
    print("源码事实: protected_key_errors 直接对原始 content 做 findall,")
    print("          未调用 _strip_comments。因此注释里的标识符会被 _CONFIG_IDENTIFIER")
    print("          匹配到, 从而误拒。这与第 13 轮结论一致。")
    print("          (_strip_comments 只用于 include 检查 / container 检查, 不用于本函数)")


if __name__ == "__main__":
    main()
