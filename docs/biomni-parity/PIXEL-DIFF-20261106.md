# PIXEL DIFF — 2026-11-06

方法：headless Chrome 1680×1050，注入 zs_session，按 `_ui_capture/pages/index.json` 的 `realPath` 逐页截图，与抓包 PNG/JPG 逐像素比较（阈值 sum RGB > 30）。

覆盖：110 条中 98 条有 `realPath` 且有截图；12 条无截图/无路由。

## 分布

| 差异像素 | 页数 |
|---|---:|
| < 5% | 3 |
| 5–10% | 7 |
| 10–20% | 10 |
| 20–40% | 56 |
| 40%+ | 22 |

## 最低差异

| 页面 | pct |
|---|---:|
| settings__billing_details_portal | 2.03% |
| settings__privacy | 3.50% |
| settings__team | 3.76% |

## 最高差异（节选）

| 页面 | pct | 原因 |
|---|---:|---|
| ui__upgrade_* | 91.6% | 抓包是订阅弹窗；直接路由不会打开弹窗 |
| ui__share | 90.8% | 分享弹窗未由路由自动打开 |
| ui__whats_new_* | 68–76% | 发布日志弹窗未自动打开 |
| ui__pricing | 51.6% | 人民币定价 vs 抓包 Phylo 美元 |
| Atlas 页面 | 51.3–51.5% | 原生 vs iframe + 数据 |
| settings 页 | 3.5–8.8% | 文案/数据/布局小差 |

## 结论

- 这批截图只验证“直接路由默认态”，不能验证弹窗/菜单/运行中状态。
- 许多 40%+ 差异是因为抓包是弹窗状态，而路由截图没有打开弹窗；不是页面缺失。
- 即便如此，当前 98 页中只有 10 页 <10%，不能宣称 80 parity 已达到像素 1:1。
- 需要为弹窗/菜单/运行中状态编写逐状态打开脚本，再重新 diff。

产物：

    E:/ResDomain/_tmp/a1chat/fullshots/*.png
    E:/ResDomain/_tmp/a1chat/fullshots/diff.json


## Atlas iframe ״̬���⣨2026-11-06 23:5x��

���� bundle + ץ�� `app.query` ���������ߺ�Atlas ���� skeleton��

| ״̬ | �Ա��ļ� | mean | pct |
|---|---|---:|---:|
| dashboard Ĭ�ϣ��� weights�� | dashboard__iframe | 25.27 | 38.47% |
| dashboard + Column Weights | dashboard__iframe | 14.33 | 17.47% |
| 2��2 + Column Weights | 2x2_view__iframe | 12.77 | 13.29% |

���ۣ�

- ����/����/ͼ��������ʵ���� app ��Ⱦ��
- ʣ�������Ҫ���������Ự/�������ݡ�chat ��ʷ��2 ���������塢�����������λ�á�
- ץ�� dashboard/2��2 ���� Column Weights ��壻��ǰ����Ĭ�ϲ��Զ��򿪣��谴״̬������
- APP profile δץ��PSEN1 profile �ѿɴ򿪡�

