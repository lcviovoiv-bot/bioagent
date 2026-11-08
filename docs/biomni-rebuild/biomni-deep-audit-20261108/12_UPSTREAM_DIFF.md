# 开源底座与上游对照：0.0.8，无漂移

## 方法

```powershell
git clone --depth 1 https://github.com/snap-stanford/biomni E:\pa\biomni-upstream
# 与仓库内快照 rea-20261020/05_源码与平台内容/01_开源Biomni源码/Biomni-main 逐文件比对
```

比对口径：按相对路径对齐，文本文件先做 `CRLF → LF` 归一化再算 SHA-256；二进制按原字节。

## 结果

| 阶段 | 相同 | 不同 |
|---|---:|---:|
| 首次比对 | 223 | 8 |
| 修正后 | **231** | **0** |

8 个"不同"全部是 `biomni/tool/protocols/thermofisher/` 下的长文件名协议文本，本地快照为 **0 字节**：

```
BestProtocols_ Annexin V Staining Protocol for Flow Cytometry _ ...
BestProtocols_ Cell Preparation for Flow Cytometry Protocols _ ...
CellTrace Far Red Cell Proliferation Kit Protocol _ ...
CellTrace Violet Cell Proliferation Kit Protocol _ ...
ELISA Sample Preparation - Adherent and Suspension Cells _ ...
Enzymatic and Non-Enzymatic Cell Dissociation Protocols _ ...
TrypLE Protocol & Counting with an Automated Cell Counter _ ...
alamarBlue Assays for Cell Viability Protocol, for Microplates _ ...
```

这是**本地提取失败**（Windows 长路径）留下的空文件，不是上游差异。从上游补回后，231/231 完全一致。

## 结论

1. **仓库内的 OSS 快照就是当前上游 HEAD**：两侧 `biomni/version.py` 都是 `0.0.8`，没有一个文件有实质差异。
2. **此前的"未与上游 diff"缺口关闭**：不存在"快照落后"的问题；也解释了为什么第 81–95 轮的源码结论仍然成立。
3. **协议文本是唯一脆弱点**：长文件名在 Windows 提取时容易产生 0 字节文件；后续抓取应对 `size == 0` 做校验（本次已修复本地副本）。

## 边界

- 只比了默认分支 HEAD（`--depth 1`），没有比 tag / 历史提交
- 归一化忽略 CRLF；如果上游用 CRLF 提交，字节级不同但内容一致
- 未运行测试，只证明"文件一致"，不证明"行为一致"

## 复现

```powershell
python - <<'PY'
# 见 scripts/verify_upstream.py（本包 scripts 目录）
PY
```

脚本：`scripts/verify_upstream.py`（231 文件 hash 对比）。
