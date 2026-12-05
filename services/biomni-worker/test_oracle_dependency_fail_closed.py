"""B2-5: A-batch tools whose only possible execution is a dependency-missing fail-closed path.

For these 12 mirrored A-batch tools both the upstream function and the
`offline_tools.py` entry raise the *same* ModuleNotFoundError because the
A1 runtime image deliberately does not ship cv2 / skimage / matplotlib /
nibabel. The oracle asserts the exception type and message are
identical (fail-closed parity), so they count as **runnable but not validated**
(see `record_oracle_receipts.py` `executed` field).

rdkit is no longer in this list: the deployed A1 runtime is the conda env built
from `fixed_env.yml` (which pins rdkit==2025.3.5 at L608), so the A1 side really
executes. That path is covered by `test_chem_rdkit_oracle.py`, which runs in the
`STACK=chem` image.

2026-12-04 —— 上游复活后的分流
-------------------------------
``offline_tools.install_upstream_first``（默认 auto）把 fail-closed 名字接到
biomni 原码上。这 12 条用例的"唯一可执行路径就是缺依赖"这个前提，只在**依赖真的
缺失**的解释器（A1 沙箱 / 裸解释器）上成立；装好 cv2 / skimage / matplotlib /
nibabel 之后，上游会真的往下跑（读文件、算图），此时再去断言 ``ModuleNotFoundError``
就是把过时的静态推断当成规范。

因此按能力分流，两支都不许空转：

* 上游**不可导入** → 保留原来的 oracle 逐字节比对（异常类型 + 文案），这条路正是
  fail-closed 契约本身；
* 上游**可导入** → 断言"这条路径真的接到了上游"：offline_tools 里的包装器带
  ``__bioagent_upstream_name__``，``upstream_bridge.resolve`` 解析出的函数来自
  ``biomni.tool.*``，且解析出的参数表非空。**不执行**这些用例——上游会读
  不存在的镜像文件、跑未设种子的 ``differential_evolution``、甚至发网络请求，
  结果不可复现，正是它们当初被写成 fail-closed 的原因。

数量守恒也被钉住：两支加起来必须正好等于 ``CASES`` 的长度。

2026-12-06 —— 撤回 4 条 ``revived_parity=exact`` 的 validated 主张（QA Round 3）
-----------------------------------------------------------------------------
``count_bacterial_colonies`` / ``analyze_aortic_diameter_and_geometry`` /
``analyze_ciliary_beat_frequency`` / ``optimize_anaerobic_digestion_process`` 曾声明
``revived_parity=exact``，在依赖装齐的解释器上两侧执行后逐字节相同，因此被判为
validated。QA 实测这条证据**不成立**，两条独立的理由：

1. **同义反复**：这 4 个名字在 ``offline_tools.FAIL_CLOSED_TOOLS`` 里，``install_upstream_first``
   （默认 auto）把它们换成 ``bridge.call(name)`` 的直通包装——所谓「mirror」就是上游
   函数本身。拿上游和它的直通包装比，逐字节相同是构造上的必然，不构成独立验证
   （这也是为什么 ``oracle_support.run_case`` 现在只在 mirror 独立实现时才允许
   ``revived_parity`` 升级，见该文件的 ``mirror_is_independent``）。
2. **缺输入的同一句错误串**：前 3 条读的是不存在的图/视频（``plate.png`` / ``img.png`` /
   ``video.avi``），工具没跑真实功能，两侧都返回同一句「读不到文件」的错误串——
   与被判 C 类保持 fail 的 ``rhod2`` / ``pixel-distribution`` 同族。

因此删除这 4 条的 ``revived_parity``：它们回到 **runnable 不 validated**（调用不抛异常
所以 runnable 为真，但没有可复算的有效产物）。前 3 条与既有 C 类一起记入
``data/biomni-tools/tool-runtime-blockers.json`` 的缺 fixture 清单，第 4 条（无文件入参、
未设种子的 ``differential_evolution``）记入「需独立实现/确定性种子」。

Run inside the pinned worker image:

    python -B services/biomni-worker/test_oracle_dependency_fail_closed.py
"""

from __future__ import annotations

import importlib.util
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import oracle_support as oracle  # noqa: E402
import upstream_bridge  # noqa: E402  (上游实测桥：这台解释器上这个模块能不能 import)

CASES = [
    {
        "id": "dependency-microbiology-colonies-cv2",
        "module": "microbiology",
        "function": "count_bacterial_colonies",
        "kwargs": {"image_path": "plate.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-immunology-track-cv2",
        "module": "immunology",
        "function": "track_immune_cells_under_flow",
        "kwargs": {"image_sequence_path": "./frames"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2/trackpy absent",
    },
    {
        "id": "dependency-pathology-aortic-cv2",
        "module": "pathology",
        "function": "analyze_aortic_diameter_and_geometry",
        "kwargs": {"image_path": "img.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-pathology-thrombus-cv2",
        "module": "pathology",
        "function": "analyze_thrombus_histology",
        "kwargs": {"image_path": "img.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-pathology-corneal-skimage",
        "module": "pathology",
        "function": "quantify_corneal_nerve_fibers",
        "kwargs": {"image_path": "img.png", "marker_type": "betaIII-tubulin"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "skimage absent",
    },
    {
        "id": "dependency-pathology-rhod2-cv2",
        "module": "pathology",
        "function": "analyze_intracellular_calcium_with_rhod2",
        "kwargs": {"background_image_path": "bg.png", "control_image_path": "ctl.png", "sample_image_path": "s.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-cell-biology-mitochondria-cv2",
        "module": "cell_biology",
        "function": "analyze_mitochondrial_morphology_and_potential",
        "kwargs": {"morphology_image_path": "m.png", "potential_image_path": "p.png"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-cell-biology-motility-cv2",
        "module": "cell_biology",
        "function": "quantify_and_cluster_cell_motility",
        "kwargs": {"image_sequence_path": "./frames"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-cell-biology-cellcycle-skimage",
        "module": "cell_biology",
        "function": "quantify_cell_cycle_phases_from_microscopy",
        "kwargs": {"image_paths": ["a.png", "b.png"]},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "skimage absent",
    },
    {
        "id": "dependency-physiology-adc-nibabel",
        "module": "physiology",
        "function": "calculate_brain_adc_map",
        "kwargs": {"dwi_file_path": "dwi.nii.gz", "b_values": [0, 1000]},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "nibabel absent",
    },
    {
        "id": "dependency-physiology-ciliary-cv2",
        "module": "physiology",
        "function": "analyze_ciliary_beat_frequency",
        "kwargs": {"video_path": "video.avi"},
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "cv2 absent",
    },
    {
        "id": "dependency-microbiology-anaerobic-matplotlib",
        "module": "microbiology",
        "function": "optimize_anaerobic_digestion_process",
        "kwargs": {
            "waste_characteristics": {"total_solids": 65.0, "volatile_solids": 45.0, "cod": 50000.0},
            "operational_parameters": {
                "hrt": (5, 20),
                "olr": (1, 5),
                "if_ratio": (0.5, 2),
                "temperature": (25, 45),
                "ph": (6, 8),
            },
        },
        "parity": "raises",
        "expected_exception_type": "ModuleNotFoundError",
        "note": "matplotlib/differential_evolution absent",
    },
]

def _case_tool(case: dict) -> str:
    """用例对应的工具名（``module.function``，与 tool-batches JSON 的键一致）。"""
    return case.get("tool") or f"{case['module']}.{case['function']}"


#: note 里出现的名字不都是模块名：``differential_evolution`` 是 scipy 的函数。
#: 与 `oracle_support.check_fail_closed` 共用一份映射，否则判决与分叉会各自漂移。
_DEPENDENCY_ALIASES = oracle.DEPENDENCY_ALIASES


def _note_dependencies(case: dict) -> list[str]:
    """从 ``note``（形如 ``cv2/trackpy absent``）里取出要检查的 import 名。"""
    head = str(case.get("note", "")).split("absent")[0]
    return [token.strip() for token in head.split("/") if token.strip()]


def _dependency_present(case: dict) -> bool:
    """用例记录的缺失依赖，在这台解释器上真的存在吗（实测，不猜）。"""
    for name in _note_dependencies(case):
        target = _DEPENDENCY_ALIASES.get(name, name)
        try:
            if importlib.util.find_spec(target) is not None:
                return True
        except (ImportError, ValueError):  # 父包缺失时 find_spec 会抛，不算"存在"
            continue
    return False


#: 依赖确实缺失的用例：oracle 逐字节比对照旧跑（fail-closed 契约本体）。
FAIL_CLOSED_CASES = [case for case in CASES if not _dependency_present(case)]

#: 依赖存在的用例：只验证接线，不执行（见模块 docstring 的分流说明）。
REVIVED_CASES = [case for case in CASES if _dependency_present(case)]


class DependencyCaseSplitTests(unittest.TestCase):
    """分流自身的完整性：不许有用例被静默丢掉。"""

    def test_every_case_lands_in_exactly_one_branch(self):
        self.assertEqual(len(FAIL_CLOSED_CASES) + len(REVIVED_CASES), len(CASES))
        ids = {case["id"] for case in FAIL_CLOSED_CASES} & {case["id"] for case in REVIVED_CASES}
        self.assertEqual(ids, set())

    def test_split_follows_the_measured_dependency(self):
        """分流必须跟着实测走：fail-closed 支缺依赖，revived 支有依赖。"""
        for case in FAIL_CLOSED_CASES:
            with self.subTest(branch="fail-closed", case=case["id"]):
                self.assertFalse(_dependency_present(case), f"{case['id']}: 依赖已存在")
        for case in REVIVED_CASES:
            with self.subTest(branch="revived", case=case["id"]):
                self.assertTrue(_dependency_present(case), f"{case['id']}: 依赖并不存在")

    def test_revived_cases_reach_upstream(self):
        """依赖存在的用例：offline_tools 里的名字必须真的接到 biomni 原码。"""
        if not REVIVED_CASES:
            self.skipTest("这台解释器上没有一条依赖可用（A1 沙箱 / 裸解释器的最差情况）")
        mirror = oracle.load_mirror()
        registry = upstream_bridge.discover()
        for case in REVIVED_CASES:
            name = case["function"]
            with self.subTest(case=case["id"]):
                function = getattr(mirror, name)
                self.assertEqual(
                    getattr(function, "__bioagent_upstream_name__", None),
                    name,
                    f"{name}: 依赖可用，但 offline_tools 的名字没被 install_upstream_first 包装",
                )
                resolved = upstream_bridge.resolve(name)
                self.assertIsNotNone(resolved, f"{name}: upstream_bridge.resolve 应返回上游函数")
                self.assertEqual(getattr(resolved, "__module__", None), registry[name]["module"])
                self.assertTrue(
                    upstream_bridge.signature(name),
                    f"{name}: 上游函数应解析出非空参数表",
                )
                self.assertIsNotNone(
                    registry.get(name), f"{name}: 上游 AST 里找不到同名函数"
                )


#: oracle 逐字节比对类（只装依赖缺失的用例）。模块级定义，`python -m unittest` 也能跑到。
DependencyFailClosedOracleTests = oracle.make_oracle_tests(
    FAIL_CLOSED_CASES, "DependencyFailClosedOracleTests"
)

if __name__ == "__main__":
    suite = unittest.TestSuite()
    suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(DependencyCaseSplitTests))
    suite.addTests(unittest.defaultTestLoader.loadTestsFromTestCase(DependencyFailClosedOracleTests))
    outcome = unittest.TextTestRunner(verbosity=2).run(suite)
    sys.exit(0 if outcome.wasSuccessful() else 1)
