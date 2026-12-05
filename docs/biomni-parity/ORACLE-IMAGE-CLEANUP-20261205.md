# Oracle 镜像清理纪律（2026-12-06，硬约束）

> 这份文件是 `data/biomni-tools/ORACLE-ENV-UNREPRODUCIBLE.md` §6 的镜像版，
> 放在 `docs/biomni-parity/` 是因为这条纪律关系到整个 biomni 线的证据链，
> 不只是 oracle 一条。

## 为什么需要一条"清理纪律"

2026-12 的一轮清理为了腾出约 8 GB 根盘空间，用批量操作删掉了"自己失败的构建"，
连带删掉了 `gcp-build/py3.12-oracle-v2` —— 那是 **146 条 oracle 收据**唯一的环境标识。
后果是：那批收据现在只能证明"某台 Linux 3.12 宿主上跑过"，`environment.imageDigest`
永远只能是 `null`，任何人今天都没法重跑出可比对的数字。

清出来的 8 GB 在两天内又被新构建吃掉；而丢掉的证据是不可逆的。
**容量问题的正确解法是报告缺口，不是就地拆证据。**

## 六条硬约束

1. **只删自己创建的 tag 前缀。**
   命名规范：`biomni-oracle:<yyyymmdd>-<basedigest8>`、
   `gcp-build/<purpose>-<yyyymmdd>-<你的名字>`。
   删之前先 `docker images | grep '<你的前缀>'` 确认命中集合，再逐个 `docker rmi <完整 tag>`。

2. **禁止 `docker system prune -a`**（以及 `docker image prune -a`、`-a --volumes`）。
   它的"未被引用"指的是**没被容器引用**，**不包括**"被某个 lock / receipt 引用"。
   用它清理失败构建 = 随机删除别人的证据。

3. **禁止任何通配符删除。**
   `docker rmi gcp-build/*`、`docker rmi $(docker images -q gcp-build)`、
   `docker image prune --filter …` 一律不许。

4. **删镜像前必须查引用。**
   ```bash
   grep -rn "<image 名或 digest>" deploy/*/image.lock.json deploy/*/oracle.lock.json \
     data/biomni-tools/*.json 2>/dev/null
   ```
   有命中即**不许删**；除非同一个 PR 里把引用改成新 digest 并在 PR body 说明理由。

5. **容量不足时报告缺口。**
   `bash deploy/biomni-oracle/build.sh` 的容量 preflight 会在不足时以**退出码 3** 停下并打印
   需要多少、实测多少。看到 3 就去报告/扩盘，不要去 `docker rmi`。

6. **每次构建都留 `oracle.lock.json` + evidence。**
   没有 lock 的镜像一律视为临时文件：tag 加 `tmp-` 前缀，并在同一工作日删掉。
   这样"临时"和"被引用"在命名上就分得开。

## 与 `deploy/biomni-env` 的关系

`deploy/biomni-env/IMAGE-BUILD-STATUS.md` §2.1 记录过同一个坑的另一面：
Docker 29 + containerd 下 `inspect .Size` 比真实占盘低报约 4 倍，**所以"看起来还有很多空间"
经常是假的**。判容量只看 `docker system df -v`。这也是本纪律第 5 条要求"报缺口而不是腾地方"
的现实原因：腾出来的空间多半小于你以为的。
