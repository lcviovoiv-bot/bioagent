# oracle 环境证据（容器内实测，committed）

> 这个目录回答 QA 第三轮报告 §1② 里那条"无法独立复验"：A 类 6 条用例当时没法复核，
> 因为镜像被清理、而且**仓库里没有任何 committed 的 `find_spec` / `pip-freeze` 产物**。
> 下面这四份文件就是那个缺口补上的东西 —— 每条结论都能在这里查到出处，不需要再去问谁。

## 文件

| 文件 | 是什么 |
|---|---|
| `final-findspec.json` | `final`（别名 `full`，117 包）的容器内实测：8 个名字逐个 `find_spec`（`found` / `origin` / `searchLocations`）+ 发行包版本 + 真实 `import` + 完整 freeze + 解释器身份 + 生成脚本 sha256 |
| `final-pip-freeze.txt` | 同一份 freeze 的纯文本（117 行），便于 `diff` |
| `baseline-findspec.json` | `baseline`（复刻 v2 的 87 包）的同一套实测 |
| `baseline-pip-freeze.txt` | 同上（87 行） |

## 这些数字是怎么来的（关键：在容器里，不在宿主上）

```bash
# 仓库根执行；IMAGE 必须带 digest（tag 不是身份，脚本会拒绝）
HOST_ADDRESS=35.201.147.195 IMAGE='127.0.0.1:5000/biomni-oracle@sha256:ea7b0cf6…' TARGET=final    bash scripts/oracle-env-evidence.sh
HOST_ADDRESS=35.201.147.195 IMAGE='127.0.0.1:5000/biomni-oracle@sha256:eff6cc57…' TARGET=baseline bash scripts/oracle-env-evidence.sh
```

每份 JSON 里都有一个 `generation` 块，把**这次生成的原话**记下来了 —— 包括
`command`（含镜像 ref、digest、target）、`wrapperSha256`、`host` / `hostAddress` /
`dockerVersion`、`finishedAt`。别人照 `generation.command` 重跑即可，不需要猜参数；
`scripts/check-oracle-lock.py` 会断言 `wrapperSha256` 与仓库里那份脚本一致（改了脚本不重跑
证据，校验就红）。

`image` 块里 `digest` 与 `id` 两个都记：`digest` 是身份（`docker pull <ref>@sha256:…` 用它），
`id` 是 `docker image inspect --format '{{.Id}}'` —— lock 的 `diskUsage.source` 写的是
"按 image ID 匹配 `docker system df -v` 的行"，没有 `id` 就说不清那行是怎么对上的。
两者不保证相等（本线两个 target 上恰好都相等），别互相替代。

* 脚本把 `deploy/biomni-oracle/env-evidence.py` **只读挂载**进容器，用**镜像自带的 python** 执行；
* 镜像身份（digest）从宿主的 `docker image inspect` 注入 `ORACLE_EVIDENCE_IMAGE_DIGEST` ——
  容器里读不到自己的 manifest digest，硬编一个就是伪造，所以没注入就记 `null`；
* 证据 JSON 里带 `generator.sha256`，可核对"这份证据是哪个版本的 `env-evidence.py` 生成的"
  （`scripts/check-oracle-lock.py` 会比对它与仓库里那份文件的 sha256）。

**不是**在 runner 宿主的 venv 里 `pip freeze` 一遍 —— 那正是 v2 那批收据不可复现的成因。

## 实测结论（2026-12-05，gcp-build）

| | `final`（`full`） | `baseline` |
|---|---|---|
| image digest | `sha256:ea7b0cf6…` | `sha256:eff6cc57…` |
| 包数（`pip freeze`） | **117** | **87** |
| freeze sha256（sorted 口径） | `ae245342…` | `327834f8…` |
| matplotlib | found，`3.11.2` | found，`3.11.2` |
| cv2 | found，`5.0.0`（opencv-python-**headless** 5.0.0.93） | found，`5.0.0`（opencv-python 5.0.0.93） |
| nibabel | found，`5.4.2` | found，`5.5.0` |
| skimage / scikit-image | found，`0.26.0` | **absent** |
| trackpy | found，`0.7` | **absent** |
| pykalman | found，`0.11.2` | **absent** |
| statsmodels | found，`0.15.0` | **absent** |

两处值得单独说明（都是实测撞出来的，不是设计意图）：

1. **`final` 的 nibabel 是 5.4.2，而钉版段写的是 5.5.0。**
   钉版段（`oracle-requirements.txt`）先装成功，随后 `final` 的 best-effort 段
   （nilearn / gseapy 等）把 nibabel 挪到了 5.4.2 —— 也就是说：**钉版段是"先装进去的那个版本"，
   不是"镜像里最终的那个版本"**。环境身份由 `pip freeze` 承担，`oracle-requirements.txt` 不能单独当身份用。
   `baseline` 的安装顺序只有一条 `pip install -r oracle-baseline.txt` + 一次 extras，
   实测 nibabel 停在 **5.5.0**，与钉版一致。
2. **`cv2` 的来源在两个 target 里不同**：`final` 是 `opencv-python-headless==5.0.0.93`（省 libgl1），
   `baseline` 是 v2 那个 `opencv-python==5.0.0.93`（因此那一层额外装了 libgl1）。
   模块名与版本相同，但**发行包不同** —— `findSpec.distributions` 两栏就是为这个留的。

`skimage` 与 `scikit-image` 是**模块名 vs 发行包名**，同一个东西，两个候选名都记了，
所以 `baseline` 的 `moduleAbsent` 会出现 5 项（4 个真包 + 一个别名）而不是 4 项。
按包数说，baseline 缺的是 4 个：scikit-image / trackpy / pykalman / statsmodels。
