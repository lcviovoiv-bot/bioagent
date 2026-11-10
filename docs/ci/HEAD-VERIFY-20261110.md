# main 构建与测试验证：d40ff4de6..79a215bf3（A2，2026-11-10）

> **范围更正（2026-11-10 文档矛盾清理）：** 本记录只覆盖 `d40ff4de6` → `ba0e5cbcd` → `79a215bf3`，**不覆盖**当时的 `main` HEAD `513d1b86`，也不覆盖此后的 HEAD（清理时 `origin/main` = `974c624f`）。因此"A2 已证明 HEAD 可用"不成立，§0 的结论仍是**未完全达标**。
>
> 依据：`1d64b767`（#559）的标题即 `d40ff4de6..79a215bf3`；§2 的 SHA 表只列到 `79a215bf3`。
>
> 编码说明：本文件正文由 #559 以"UTF-8 中文按 GBK 解码后再存 UTF-8"的方式写入，除本段外仍是乱码；正文内容未改，修复编码需单独 PR（会重写本文全部中文）。

瀵瑰簲浠诲姟锛歚docs/biomni-1to1-next-phase-20261109.md` 搂3 A2锛堝師鏂囨。鍐欑殑鏄?`c9e62991`锛?
`main` 宸插墠杩涘埌鏈褰曡鐩栫殑 SHA锛夈€傜幆澧冭姹傦細Linux锛屼笉鐢?Windows 鏈満缁撴灉鍋氶獙鏀躲€?

**鏈枃浠跺彧璁板綍鐪熷疄璺戣繃鐨勫懡浠や笌閫€鍑虹爜銆傛病鏈夎繙绔?`ci-gcp` success锛屼篃娌℃湁鍏ㄩ噺
`npm test` 鍏ㄧ豢锛屼笅闈㈢ 0銆?銆? 鑺傛妸銆屾病鏈夎瘉鏄庣殑閮ㄥ垎銆嶅啓娓呮銆?*

## 0. 缁撹鎽樿

| 椤?| 缁撴灉 | 璇佹嵁 |
|---|---|---|
| 鍏ㄦ柊鍏嬮殕 鈫?`npm ci` 鈫?Prisma generate 鈫?`npx tsc --noEmit` | **閫氳繃**锛坄ba0e5cbcd`銆乣79a215bf3`锛?| 搂3 |
| 4 涓?authoring gate锛坧ublic-brand / sku-matrix / catalog-drift / reviewed-ci-coverage --strict锛?| **閫氳繃**锛堜袱涓?SHA锛?| 搂3 |
| `ci-linux.yml` 鐨?gates 瀛愰泦锛? 涓?tsx 濂椾欢锛?| **閫氳繃**锛堜袱涓?SHA锛?| 搂3 |
| `ci-linux.yml` 鐨?python-suites锛? 姝ワ紝Python 3.12 + bubblewrap锛?| **8/8 閫氳繃**锛坄ba0e5cbcd`銆乣79a215bf3`锛?| 搂4 |
| 鍏ㄩ噺 `npm test`锛坄tests/*.test.ts`锛?39 涓枃浠讹級 | **鏈€氳繃**锛氬共鍑€鍏嬮殕 153 涓柇瑷€澶辫触锛涙寜鏂囨。鏈湴鐜琛ラ綈鍚庝粛鏈?53 涓浠剁孩 | 搂5鈥撀? |
| 杩滅 `ci-gcp` success | **娌℃湁**锛氬崟 runner 鎺掗槦锛屼袱涓?SHA 涓?`ci-gcp` 鍧囨湭璺戝畬 | 搂8 |
| **A2 鍒ゅ畾** | **鏈畬鍏ㄨ揪鏍?*锛氭瀯寤?绫诲瀷/闂ㄧ/python 濂椾欢閫氳繃锛涘叏閲忔祴璇曟湭缁匡紱杩滅璇佹嵁缂哄け | 鈥?|

## 1. 鐜

瀹夸富鏈猴細Windows + Docker Desktop 29.8.0锛坄linux/amd64`锛宱verlayfs锛?2 vCPU / 绾?2 GiB
Docker VM 鍐呭瓨锛夈€傚鍣ㄥ唴鍏ㄦ柊 `git clone`锛堜笉鏄鐢ㄥ涓绘満宸ヤ綔鏍?`node_modules`锛夛紝
`node_modules` 鍙湪瀹瑰櫒鍐呯敱 `npm ci` 鐢熸垚銆?

| 瀹瑰櫒 | 闀滃儚锛坉igest锛?| 鐗堟湰 | 鐢ㄩ€?|
|---|---|---|---|
| `a2node` | `node:22-bookworm` @ `sha256:7702d8aa4d5910871692af4480eb3ba86f23047a6417a44d857d06c95d060d3f` | Node v22.23.4锛? `ci.yml` 鍥哄畾鐗堟湰锛夈€乶pm 10.9.9銆丏ebian 12銆丳risma 5.22.0 | TS/闂ㄧ/鍏ㄩ噺 `npm test` |
| `a2py3` | `ubuntu:24.04` @ `sha256:fe81560990fae86dc4743202b2cb4d3df98d0bcf949173cecef15ce1127ef852` | Python 3.12.3銆乥ubblewrap 0.9.0锛坅pt锛?| **鏉冨▉** python-suites 杩愯 |
| `a2py`锛堣緟鍔╋級 | `python:3.12-slim` @ `sha256:5e2bdb1b0d542d5039cffb8181c65930093949194a65c365dfb1b0fe13a4fa5b` | Python 3.12.16銆丏ebian 13 | 绗竴杞?python 杩愯锛堣 搂4.2 鐨勫亣闃存€ц鏄庯級 |

鐜娉ㄦ剰锛堢湡瀹炶俯鍒扮殑锛屼笉鏄帹娴嬶級锛?

1. **浠撳簱鏄鏈夌殑**锛氬鍣ㄥ唴鍖垮悕 clone 寰楀埌 `404` / `fatal: could not read Username for
   'https://github.com'`銆傜敤 `gh auth token` 鐢熸垚鐨?repo-scoped token 缁?**鐜鍙橀噺**
   鍙紶缁?`git` 鐨?credential helper锛屾病鏈夊啓杩涘懡浠よ銆佹棩蹇椼€佹枃浠舵垨鎻愪氦锛沗/out` 閲屾墍鏈?
   鏃ュ織閮戒笉鍚?token銆?
2. **`ci-linux.yml` 鐨?python-suites 鐢?`python`锛堜笉鏄?`python3`锛?*锛岃€?
   `node:22-bookworm` 鍙湁 `python3`銆侰I 闈?`actions/setup-python` 鎻愪緵 `python`
   鍛戒护锛涙湰鍦板鐜板繀椤昏嚜宸辫ˉ涓婏紙搂5.2 鐨?S2锛夈€?
3. **`services/biomni-worker/a1_authorized_data_plane.py` 纭紪鐮?`/usr/bin/python3`**锛?
   `python:3.12-slim` 鎶婅В閲婂櫒鏀惧湪 `/usr/local/bin/python3`锛屾墍浠?`python:3.12-slim`
   涓嬭繖涓浠跺繀鐒?503 `authorized_sandbox_unavailable`銆俇buntu 24.04 鐨?
   `/usr/bin/python3` 鎵嶆槸涓?GCP runner 涓€鑷寸殑鐜銆?
4. **bwrap 闇€瑕佸缓鍛藉悕绌洪棿**锛欴ocker 榛樿 seccomp 鎷掔粷锛屽鍣ㄥ唴 `bwrap --unshare-net 鈥
   鎶?`Creating new namespace failed: Operation not permitted`銆傛湰璁板綍鐢?
   `--privileged` 瀹瑰櫒澶嶇幇 GCP runner锛圴M锛宐wrap 鍙敤锛夌殑鏉′欢锛沗bwrap-probe` 鏃ュ織閲?
   鍚屼竴鏉?sandbox 鍛戒护鍦?Ubuntu 瀹瑰櫒杩斿洖 `hello`銆乣rc=0`銆?*杩欐槸瀹瑰櫒闄愬埗锛屼笉鏄唬鐮佺己闄枫€?*

璇佹嵁鐩綍锛歚E:\ResDomain\_evidence\a2-20261110\`锛坄run/*.tsv` 涓洪€愬懡浠ら€€鍑虹爜锛?
`logs/` 涓哄師濮嬭緭鍑猴紱`run/lib.sh` 鏄褰曡剼鏈級銆?

## 2. 瑕嗙洊鐨?SHA

| SHA | 璇存槑 | 鏈褰曚腑鐨勪綅缃?|
|---|---|---|
| `d40ff4de6` | 鍒嗘敮璧风偣锛?544 涔嬪悗锛夈€俙main` 鍦ㄦ湰浠诲姟棣栨瀹瑰櫒杩愯鍓嶅凡鍓嶈繘锛?*鏈崟鐙嚭鎶ュ憡** | 鈥?|
| `ba0e5cbcd` | 2026-11-09T17:14Z 鐨?`main`锛?550锛屻€宺epair two stale expectations銆嶏級銆傚畬鏁撮獙璇?| 搂3鈥撀? |
| `79a215bf3` | 2026-11-09T18:00Z 鐨?`main`锛?547锛孋I workflow 鍚炲悙鏀瑰姩锛夈€傚湪鍚堝苟娼繘琛屼腑楠岃瘉 | 搂3.2銆伮?.2 |

`git rev-parse HEAD`锛堝鍣ㄥ唴锛夊垎鍒緭鍑?`ba0e5cbcd0cd504a2277197d89da8bc35da20406`銆?
`79a215bf34b7c57ffa71bc45daefbc2e68cb7cce`锛岃 `run/checked-out-sha.txt`銆?
`run/final-node-sha.txt`銆乣run/final-py-sha.txt`銆?

## 3. 鏋勫缓銆佺被鍨嬫鏌ャ€乤uthoring gates

### 3.1 `ba0e5cbcd`锛坣ode:22-bookworm 瀹瑰櫒锛?

| # | 鍛戒护 | 閫€鍑虹爜 | 鏃ュ織 |
|---|---|---|---|
| 1 | `git clone --progress https://github.com/lcviovoiv-bot/BioGenius.git repo` | 0 | `logs/node/clone.log` |
| 2 | `git checkout ba0e5cbcd0cd504a2277197d89da8bc35da20406` | 0 | `logs/node/checkout.log` |
| 3 | `npm ci` | 0 | `logs/node/npm-ci.log` |
| 4 | `npx tsx scripts/prisma-generate-windows.ts` | 0 | `logs/node/prisma-generate.log` |
| 5 | `npx tsc --noEmit` | 0 | `logs/node/tsc.log` |
| 6 | `node scripts/check-public-brand.mjs` | 0 | `logs/node/gate-public-brand.log` |
| 7 | `node scripts/check-sku-matrix.mjs` | 0 | `logs/node/gate-sku-matrix.log` |
| 8 | `npm run check:catalog-drift` | 0 | `logs/node/gate-catalog-drift.log` |
| 9 | `node scripts/check-reviewed-ci-coverage.mjs --strict` | 0 | `logs/node/gate-reviewed-ci-coverage.log` |
| 10 | `npx tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/sku-matrix.test.ts tests/catalog.test.ts tests/batch-j-fail-closed.test.ts tests/analysis-core.test.ts`锛坄ci-linux.yml` gates 瀛愰泦锛?| 0 | `logs/node/ci-linux-gates-subset.log` |

### 3.2 `79a215bf3`锛堟渶缁?SHA锛屽悓涓€ node:22-bookworm 瀹瑰櫒锛屽叏鏂?clone 鍒?`/work/repo2`锛?

| # | 鍛戒护 | 閫€鍑虹爜 | 鏃ュ織 |
|---|---|---|---|
| 1 | clone + `git checkout 79a215bf3` | 0 | `logs/final-node/clone.log`銆乣checkout.log` |
| 2 | `npm ci` | 0 | `logs/final-node/npm-ci.log` |
| 3 | `npx tsx scripts/prisma-generate-windows.ts` | 0 | `logs/final-node/prisma-generate.log` |
| 4 | `npx prisma db push --skip-generate`锛堟湰鍦?sqlite锛岃 搂5.2 S3锛?| 0 | `logs/final-node/prisma-db-push.log` |
| 5 | `npx tsc --noEmit` | 0 | `logs/final-node/tsc.log` |
| 6 | `node scripts/check-public-brand.mjs` | 0 | `logs/final-node/gate-public-brand.log` |
| 7 | `node scripts/check-sku-matrix.mjs` | 0 | `logs/final-node/gate-sku-matrix.log` |
| 8 | `npm run check:catalog-drift` | 0 | `logs/final-node/gate-catalog-drift.log` |
| 9 | `node scripts/check-reviewed-ci-coverage.mjs --strict` | 0 | `logs/final-node/gate-reviewed-ci-coverage.log` |
| 10 | gates 瀛愰泦 4 濂椾欢锛堝悓 搂3.1 绗?10 琛岋級 | 0 | `logs/final-node/ci-linux-gates-subset.log` |

## 4. `ci-linux.yml` 鐨?python-suites

鎸?workflow 閫愭潯璺戯紙宸ヤ綔娴侀噷杩?8 姝ラ兘璺戝湪 `npm ci` 涔嬪悗锛涘凡鏍稿疄娌℃湁 python 濂椾欢璇诲彇
`node_modules`锛屼笖瀹冧滑涓?import Node 浜х墿锛屾晠 python 瀹瑰櫒鍐呬笉閲嶅 `npm ci`锛屽湪姝ゆ敞鏄?
杩欐槸涓?CI 鐨勫敮涓€宸紓锛夛細

```bash
python3 -B -S services/biomni-worker/test_rpc.py
python3 -B -S services/biomni-worker/test_authorized_data_plane.py      # 闇€瑕?bubblewrap
python3 -B -S services/biomni-worker/test_tianhe_r_bridge.py
python3 -B -S services/biomni-worker/test_tianhe_r_session.py
python3 -B -S services/biomni-worker/test_tianhe_r_wiring.py
python3 -B -S services/biomni-worker/test_tianhe_r_tenant.py
python3 -B -m unittest discover -s tests -p test_biomni_migration.py -v
python3 -B -m unittest discover -s tests -p test_ci_owned_postgres.py -v
```

### 4.1 鏉冨▉缁撴灉锛坲buntu:24.04 @ `a2py3`锛宍--privileged`锛宻ystem `python3` 3.12.3 + `bubblewrap` 0.9.0锛?

`ba0e5cbcd` 涓?`79a215bf3` 涓や釜 SHA 涓?**8 姝ュ叏閮ㄩ€€鍑虹爜 0**锛?

| 姝ラ | `ba0e5cbcd` | `79a215bf3` |
|---|---|---|
| clone / checkout | 0 / 0 | 0 / 0 |
| `py-rpc` | 0 | 0 |
| `py-authorized-data-plane`锛坆wrap 鐪熸矙绠憋紝4 tests OK锛?| 0 | 0 |
| `py-tianhe-r-bridge` | 0 | 0 |
| `py-tianhe-r-session` | 0 | 0 |
| `py-tianhe-r-wiring` | 0 | 0 |
| `py-tianhe-r-tenant` | 0 | 0 |
| `py-biomni-migration`锛坲nittest discover锛?| 0 | 0 |
| `py-ci-owned-postgres`锛坲nittest discover锛?| 0 | 0 |

鏃ュ織锛歚logs/py-ubuntu/`锛坄ba0e5cbcd`锛夈€乣logs/final-py/`锛坄79a215bf3`锛夛紱
`logs/py-ubuntu/bwrap-probe.log` 鏄悓涓€娌欑鍛戒护鍦ㄥ鍣ㄥ唴鍙敤鐨勭洿鎺ヨ瘉鎹€?

### 4.2 杈呭姪杩愯锛坧ython:3.12-slim锛変笌鍋囬槾鎬ц鏄?

`python:3.12-slim`锛圥ython 3.12.16锛変笂 7/8 閫氳繃锛宍py-authorized-data-plane` 澶辫触锛?
`AssertionError: 503 != 200` / `{'error': 'authorized_sandbox_unavailable'}`銆傛牴鍥犱袱鏉★紝
閮芥槸瀹瑰櫒鐜鑰岄潪浠ｇ爜锛?

1. Docker 榛樿 seccomp 涓?`bwrap` 鏃犳硶寤哄懡鍚嶇┖闂达紙`Creating new namespace failed:
   Operation not permitted`锛夛紱
2. 璇ラ暅鍍忕殑 `python3` 鍦?`/usr/local/bin/python3`锛岃€?`a1_authorized_data_plane.py`
   鍐欐 `/usr/bin/python3`锛堣 `logs/py/py-authorized-data-plane.log` 涓?
   `logs/py-ubuntu/bwrap-probe.log` 鐨勫鐓э級銆?

鎹㈡垚 Ubuntu 24.04 + `--privileged` 鍚庡悓涓€ SHA 涓婅濂椾欢 4/4 閫氳繃锛屽洜姝?*涓嶆妸 slim 鐨?
503 璁′负浠ｇ爜澶辫触**锛涜繖涔熻鏄庡鏋滆鏈湴澶嶇幇杩欎釜濂椾欢锛屽繀椤荤敤甯?`/usr/bin/python3` 鐨?
鍙戣鐗堥暅鍍忓苟鍏佽 bwrap 寤?userns銆?

## 5. 鍏ㄩ噺 `npm test`锛坄ba0e5cbcd`锛?

### 5.1 鏂规硶

`npm test` 鐨勭湡瀹炲畾涔夛紙`package.json`锛夛細

```
cross-env NODE_ENV=test BIOGENIUS_TEST_MODE=1 \
  tsx --import ./scripts/test-env.ts --test --test-concurrency=1 tests/*.test.ts
```

`tests/*.test.ts` 鍏?**439** 涓枃浠躲€備负浜嗗湪瀹瑰櫒閲岀暀涓嬪彲鍒嗘鏍稿鐨勮瘉鎹紝鎸夋枃浠跺悕鎺掑簭
鍒囨垚 11 鎵广€佹瘡鎵?40 涓枃浠?*涓茶**鎵ц锛屽弬鏁颁笌 `npm test` 瀹屽叏涓€鑷达紙绛変环浜庡師鍛戒护锛?
鎷嗗垎鏂瑰紡瑙?`run/04-node-npm-test-batches.sh`锛夈€?*杩欎笉鏄?CI 浠诲姟**锛歚ci-linux.yml` 鍙窇
4 涓浠讹紝`ci-gcp.yml` 璺?curated 18 涓紝`ci.yml`/`agent-guards.yml` 鍚勮窇閮ㄥ垎濂椾欢锛?
鍙湁鎵嬪唽 搂3.4 瑕佹眰鏈湴璺戝叏閲?`npm test`銆?

### 5.2 骞插噣鍏嬮殕鐨勫熀绾匡紙鏃犱换浣曟湰鍦扮幆澧冭ˉ榻愶級

| 鎵规 | 鏂囦欢鏁?| tests | pass | fail | 閫€鍑虹爜 |
|---|---|---|---|---|---|
| 1 | 40 | 336 | 333 | 2 | 1 |
| 2 | 40 | 342 | 333 | 8 | 1 |
| 3 | 40 | 343 | 326 | 17 | 1 |
| 4 | 40 | 338 | 322 | 2 | 1 |
| 5 | 40 | 420 | 416 | 4 | 1 |
| 6 | 40 | 370 | 337 | 33 | 1 |
| 7 | 40 | 322 | 215 | 32 | 1 |
| 8 | 40 | 249 | 224 | 12 | 1 |
| 9 | 40 | 414 | 385 | 5 | 1 |
| 10 | 40 | 401 | 378 | 23 | 1 |
| 11 | 39 | 309 | 290 | 15 | 1 |
| **鍚堣** | **439** | **3844** | **3559** | **153** | 鍏?1 |

锛堝彟鏈?10 涓?`# skipped`锛屽潎涓虹幆澧冮棬鎺х殑 SKIP锛屼笉璁″叆澶辫触銆傦級

澶辫触钀藉湪 **60 涓枃浠?*锛堝彟鏈?1 涓?`.cjs` 鏄鍒殑濂椾欢 spawn 鍑烘潵鐨勫祵濂楀け璐ワ細
`tests/payment-reconciliation-safety.test.cjs`锛屼笉鍦?`tests/*.test.ts` 閲岋級銆?

### 5.3 鎸夋枃妗ｈˉ榻愭湰鍦扮幆澧冨悗鍐嶈窇锛堝彧閲嶅璺?60 涓け璐ユ枃浠讹級

| 鐜琛ラ綈 | 鍐呭 |
|---|---|
| **S1** | `cp .env.example .env`锛? 浠撳簱鏂囨。鐨勬湰鍦板紑鍙戞楠わ紱`.env` 琚?`.gitignore` 蹇界暐锛屽彧鍦ㄥ鍣ㄥ唴鐢熸垚锛?*鏈彁浜?*锛夆啋 鎻愪緵 `DATABASE_URL="file:./dev.db"` 绛夋湰鍦伴粯璁ゅ€?|
| **S2** | 缁欏鍣ㄨˉ `python` 鍛戒护锛坄ln -s $(which python3) /usr/local/bin/python`锛夛紱CI 鐢?`actions/setup-python` 鎻愪緵锛宍node:22-bookworm` 鍙湁 `python3` |
| **S3** | `npx prisma db push --skip-generate`锛? 鏈湴 `npm run db:push`锛岀敓鎴?`prisma/dev.db`锛?|

缁撴灉锛?

1. 琛ラ綈 S1+S2 鍚庨噸璺?60 涓け璐ユ枃浠讹細**7 涓浆缁?*锛堝叏閮ㄦ槸 `spawnSync python ENOENT`
   涓€绫伙級锛歚organization-audit-logger`銆乣organization-audit-schema`銆?
   `organization-authorization-matrix`銆乣organization-rbac-quota-races`銆?
   `organization-reservation-schema`銆乣organization-summary-role-guards`銆?
   `reference-admin-api`銆?
2. 鍦ㄨ繖 7 涓箣澶栧啀琛?S3 閲嶈窇鍓╀綑 54 涓細**娌℃湁鏂板杞豢**锛屼粛鏈?54 涓浠剁孩銆?
3. **娌℃湁鍦?S1鈥揝3 涔嬪悗閲嶈窇鍏ㄩ噺**锛堟椂闂存垚鏈級锛屽洜姝や笉鑳藉０绉般€屽叾浣欏浠跺叏閮ㄤ负缁裤€嶁€斺€斿彧
   鑳借銆屽熀绾块噷澶辫触鐨?60 涓枃浠朵腑锛? 涓鐜琛ラ綈淇ソ锛屽叾浣?53 涓粛绾€嶃€?

鍘熷鏁版嵁锛歚run/results.tsv`锛?1 鎵癸級銆乣run/rerun-results.tsv`锛堢涓€杞?61 涓級銆?
`run/rerun2-results.tsv`锛堢浜岃疆 54 涓級銆乣run/final-failing-causes.csv`銆?

## 6. 澶辫触鍒嗙被

### 6.1 鐜/鎼缓缂哄彛锛堝彲澶嶇幇锛屽凡鎸変笂闈?S1鈥揝3 鎴栨崲闀滃儚瑙ｅ喅锛?

| 缂哄彛 | 琛ㄧ幇 | 澶勭悊 |
|---|---|---|
| 骞插噣鍏嬮殕娌℃湁 `.env` | `Environment variable not found: DATABASE_URL.`锛圥risma Client 鏋勯€犳椂锛?| S1锛歚cp .env.example .env` |
| `python` 涓嶅湪 PATH | `spawnSync python ENOENT`锛?4 涓枃浠跺懡涓級 | S2锛氳ˉ `python`锛圕I 鐢?setup-python 鎻愪緵锛?|
| 鏈湴娌℃湁 sqlite 搴?琛?| `close_schema_not_ready` / `prestart_fence_schema_not_ready` 涓€绫伙紙閮ㄥ垎锛?| S3锛歚npx prisma db push`锛堝鏈 54 涓墿浣欏け璐ユ湭浜х敓鏂板杞豢锛岃 搂5.3锛?|
| `python:3.12-slim` 缂?`/usr/bin/python3` + 榛樿 seccomp 绂?userns | `authorized_sandbox_unavailable`锛?03锛?| 鐢?Ubuntu 24.04 + `--privileged` + system python3.12锛埪?.1锛?|
| 鍥捐〃绫诲浠堕渶瑕?numpy/matplotlib锛坄ci.yml` 鐨?settle-and-figures 浣滀笟浼?`pip install`锛?| `analysis-script`銆乣plot-volcano` 鎶ョ己 `out/figures/volcano.svg` 涓€绫?ENOENT | 鏈**鏈**锛屽洜姝よ繖涓や釜濂椾欢璁颁负銆岀幆澧冧笉瓒筹紝鏈畾鎬с€?|
| Python worker 妯″潡璺緞/鐗堟湰锛坄host_offload`锛?| `wgs-wes-call` 鎶?`ModuleNotFoundError: No module named 'host_offload'` | 鏈畾鎬э紱闇€瑕佸拰 `BIOGENIUS_BIOMNI_TOOL_PYTHON`/PYTHONPATH 涓€璧疯瘯 |

### 6.2 鐪熷疄鐨勫巻鍙查仐鐣欏け璐ワ紙涓庢湰娆?SHA 鏃犲叧锛屼唬鐮?娴嬭瘯鑷韩涓嶄竴鑷达級

鏄庣‘鑳芥寚璁ゅ師鍥犮€佷笖**娌℃湁浠讳綍 workflow 浼氳窇鍒?*鐨勶細

| 濂椾欢 | 涓€琛屽師鍥?| 鐘舵€?|
|---|---|---|
| `tests/a1-capabilities.test.ts` | 鏂█ `/never claim full Biomni parity/i`锛屾簮鐮侊紙`src/lib/agent/a1-loop.ts:126`锛夊湪鍝佺墝鏀瑰悕鍚庢槸 `never claim full BioAgent parity` | 鏈?PR 绗?1 涓慨澶嶆彁浜よ浆缁?|
| `tests/a1-execution-grant-store.test.ts` | 涓存椂 schema 鎶?`prisma/schema.prisma` 涓?`model AgentExecutionGrant {` 涔嬪悗鐨?*鏁存灏惧反**閮藉鍒惰繘鍗曟ā鍨?schema锛屽熬宸撮噷鐨勬ā鍨嬪紩鐢ㄥ墠闈㈠畾涔夌殑 `User` 绛夌被鍨?鈫?`prisma db push` P1012 | 鏈?PR 绗?2 涓慨澶嶆彁浜よ浆缁?|
| `tests/agent-eval.test.ts` | import `../src/lib/agent/decide`锛岃鏂囦欢鍦ㄦ爲閲屼笉瀛樺湪 | 鏈慨锛堢粨鏋勬€ч棶棰橈級 |
| `tests/policy.test.ts` | import `../src/lib/agent/policy`锛岃鏂囦欢鍦ㄦ爲閲屼笉瀛樺湪 | 鏈慨锛堢粨鏋勬€ч棶棰橈級 |
| `tests/literature-pdf.test.ts` | `runBioAgentTool is not a function`锛堟祴璇曞紩鐢ㄧ殑瀵煎嚭宸蹭笉瀛樺湪锛?| 鏈慨锛堢粨鏋勬€ч棶棰橈級 |
| `tests/organization-member-management.test.ts` | `patch is not a function`锛堟祴璇曡嚜宸辩殑 mock 杈呭姪 API 瀵逛笉涓婏級 | 鏈慨 |
| `tests/t35-prisma-api.test.ts` | 榛樿 python 鏄啓姝荤殑寮€鍙戞満缁濆璺緞 `C:\Users\LC\.cache\codex-runtimes\鈥python.exe`锛孡inux 涓婃牴鏈棤娉曞惎鍔?| 鏈?PR 绗?3 涓慨澶嶆彁浜ゅ幓鎺夌粷瀵硅矾寰勶紱璇ュ浠朵粛绾紙鏂█ 200锛屽疄闄?400锛夛紝**涓嶅０绉颁慨濂?* |
| `tests/payment-reconciliation-safety.test.cjs`锛堣鍏朵粬濂椾欢 spawn锛?| `Cannot destructure property 'walletAuthority' of 'imports.@/lib/control/wallet-authority' as it is undefined` | 鏈慨 |
| `tests/payment-reconcile.test.ts` | `control_payment_recipient_binding_unavailable`锛堥渶瑕?control 鏈嶅姟閰嶇疆/浠ょ墝锛?| 鏈慨 |
| `tests/real-go-authoritative-caller.test.ts` | 瀛愭祴璇?`cancelled`锛坄fetch failed`锛岄渶瑕?Go control 鏈嶅姟鍦ㄨ窇锛?| 鏈慨 |

### 6.3 鍓╀綑 54 涓浠讹紙鏈€愪釜瀹氭€э紝**涓嶆妸瀹冧滑澹扮О涓轰唬鐮佺己闄?*锛?

涓嬪垪濂椾欢鍦ㄣ€孲1鈥揝3 閮藉凡琛ラ綈銆嶇殑瀹瑰櫒閲屼粛鐒剁孩锛屼絾**娌℃湁鍋氶€愭潯褰掑洜**锛涙湭瀹氭€т笉绛変簬宸茬‘璁?
鏄洖褰掋€俙CI-covered` 鍒楀啓鐨勬槸鍖呭惈璇ュ浠剁殑 workflow锛堣繖浜?workflow 鍦?`main` 涓婄洰鍓嶉兘
杩樻病璺戝畬锛岃 搂8锛夛細

| 濂椾欢 | 棣栦釜瑙傚療鍒扮殑澶辫触 | CI-covered |
|---|---|---|
| `adapter-state` | Prisma/`DATABASE_URL` 鐩稿叧瀛愭祴璇曞け璐?| 鈥?|
| `agent-approval-close-fence` | `close_schema_not_ready` 绫绘柇瑷€ | 鈥?|
| `agent-artifact-archive` | `artifact archive route (Node HTTP disconnect)` 瀛愭祴璇曞け璐?| biomni-integration |
| `agent-runtime-billing` | `close_schema_not_ready`锛?0 涓瓙娴嬭瘯锛?| agent-guards |
| `api-chat-contract` | `Cannot read properties of null (reading 'autoStart')` | 鈥?|
| `api-route-smoke` | route inventory 鏂█ | 鈥?|
| `api-sse-contract` | `Cannot read properties of null (reading 'autoStart')` | 鈥?|
| `atlas-ops-api` | `locking protocol` 鏂█ | 鈥?|
| `biomni-admin-data-integrity` | `BioAgent admin delivery matrix` 瀛愭祴璇曞け璐?| 鈥?|
| `biomni-tool-readiness` | 澶瑰叿/椤圭洰鏂█澶辫触 | 鈥?|
| `chat-memory` | `ChatPane remembers the thread` 鏂█ | 鈥?|
| `checkout-client` | `PayPanel checkout wiring` 鏂█ | ci |
| `control-approve-http` | `flag-on HTTP approve` 鏂█ | 鈥?|
| `control-auth-headers` | dedicated auth proxy 鏂█ | 鈥?|
| `go-authoritative-caller-matrix` | `close_schema_not_ready`锛?5 涓瓙娴嬭瘯锛?| agent-guards |
| `heroui-adopt-wave` | UI 鏂█ | agent-guards |
| `heroui-login` | UI 鏂█ | agent-guards |
| `heroui-removal` | UI 鏂█ | agent-guards |
| `literature-pdf` | `runBioAgentTool is not a function` | 鈥?|
| `organization-billing-integration` | `close_runtime_binding_unknown` | 鈥?|
| `organization-member-management` | `patch is not a function`锛?4 涓瓙娴嬭瘯锛?| 鈥?|
| `organization-runtime-approval-chain` | close-fence 鏂█ | 鈥?|
| `organization-runtime-billing-chain` | `close_schema_not_ready` | 鈥?|
| `organization-scoped-api` | close/schema 鏂█ | agent-guards |
| `organization-usage` | `close_job_missing` | agent-guards |
| `payment-reconciliation-safety.test.cjs` | 瑙?搂6.2锛堝祵濂楀け璐ワ級 | 鈥?|
| `pipeline-reference-ui` | UI 鏂█ | 鈥?|
| `plan-nl-confirm` | 鏂█澶辫触 | 鈥?|
| `plot-volcano` | 缂?`out/figures/volcano.svg`锛堥渶 matplotlib锛?| 鈥?|
| `run-admission-db` | DB 鏂█ | 鈥?|
| `runtime-execution-provenance` | `prestart_fence_schema_not_ready` | 鈥?|
| `runtime-funding-origin` | DB/close 鏂█ | 鈥?|
| `runtime-never-started-cancel` | close 鏂█锛? 涓瓙娴嬭瘯锛?| 鈥?|
| `runtime-organization-reservation-status` | close 鏂█锛? 涓瓙娴嬭瘯锛?| 鈥?|
| `scheduled-task-executor` | 鏂█澶辫触 | 鈥?|
| `scientific-dialogue-api` | 鏂█澶辫触 | 鈥?|
| `self-improve-fallback` | 鏂█澶辫触 | 鈥?|
| `skill-gaps` | 鏂█澶辫触 | 鈥?|
| `skills-catalog` | 鏂█澶辫触 | 鈥?|
| `sku-batch-b-e2e` | 鏂█澶辫触 | 鈥?|
| `sqlite-additive` | DDL/鍔犳硶杩佺Щ鏂█ | agent-guards |
| `t35-prisma-api` | 瑙?搂6.2锛堝凡鍘绘帀鍐欐璺緞锛屼粛绾級 | 鈥?|
| `tianhe` | adapter 榛樿鍊兼柇瑷€ | 鈥?|
| `tianhe-runtime-contract` | 鏂█澶辫触 | 鈥?|
| `verified-execution.e2e` | `provenance_schema_not_ready` | agent-guards |
| `welch-fallback` | 鏂█澶辫触 | 鈥?|
| `wgs-wes-call` | `ModuleNotFoundError: host_offload` | 鈥?|
| `agent-eval` | 瑙?搂6.2锛坕mport 涓嶅瓨鍦ㄧ殑妯″潡锛?| 鈥?|
| `policy` | 瑙?搂6.2锛坕mport 涓嶅瓨鍦ㄧ殑妯″潡锛?| 鈥?|
| `a1-capabilities` | 瑙?搂6.2锛堝搧鐗屾枃妗堟柇瑷€锛?| 鈥?|
| `a1-execution-grant-store` | 瑙?搂6.2锛圥1012 澶瑰叿锛?| biomni-integration |
| `analysis-script` | 缂?figure 浜х墿锛堥渶 numpy/matplotlib锛?| 鈥?|
| `biomni-tool-readiness` | 澶瑰叿/椤圭洰鏂█澶辫触 | 鈥?|

> 娉細`*_schema_not_ready` 涓€绫伙紙`close_schema_not_ready`銆乣prestart_fence_schema_not_ready`銆?
> `provenance_schema_not_ready`锛夊嚭鐜板湪 7 涓浠堕噷锛岃〃鐜颁负銆屾祴璇曞す鍏峰缓鍑虹殑 sqlite 涓庢簮鐮?
> 閲屾湡鏈涚殑 DDL 瑙勮寖鍖栧悗涓嶄竴鑷淬€嶃€傛湰娆℃病鏈夌户缁線涓嬫寲锛堝彲鑳芥槸澶瑰叿/Prisma 鐗堟湰鐨?
> 鐜宸紓锛屼篃鍙兘鏄湡鐨勬暟鎹ā鍨嬫紓绉伙級锛?*涓嶈兘鎹璇存槸鎴栦笉鏄洖褰?*銆?

## 7. 鏈鎻愪氦鐨?3 涓皬淇锛堢嫭绔嬫彁浜わ紝鍗曠嫭澶嶉獙锛?

鍒嗘敮 `cursor/a2-head-verify-20261110`锛堝熀浜?`ba0e5cbcd`锛夛細

| 鎻愪氦 | 鍐呭 | 澶嶉獙 |
|---|---|---|
| `c875d7e02` | `tests/a1-capabilities.test.ts` 鏂█鏀规垚 `never claim full BioAgent parity`锛堝搧鐗屾敼鍚嶅悗鐨勬簮鐮佺湡瀹炴枃妗堬紱brand 闂ㄧ绂佹 Biomni 鍝佺墝鍥炲埌鏂囨锛?| `npx tsx --test tests/a1-capabilities.test.ts` 鈫?閫€鍑虹爜 0 |
| `3a9a3a3b1` | `tests/a1-execution-grant-store.test.ts` 鍙鍒?`AgentExecutionGrant` 鍗曚釜 model 鍧楄繘涓存椂 schema锛屼笉鍐嶅甫涓婂紩鐢?`User` 鐨勫悗缁ā鍨?| `npx tsx --test tests/a1-execution-grant-store.test.ts` 鈫?閫€鍑虹爜 0 |
| `c929031ec` | `tests/t35-prisma-api.test.ts` 鍘绘帀寮€鍙戞満缁濆璺緞锛岄粯璁ょ敤骞冲彴瑙ｉ噴鍣ㄥ悕锛坄python`/`python3`锛夛紝淇濈暀 `T35_PYTHON` 瑕嗙洊 | harness 鑳藉惎鍔紱濂椾欢浠嶇孩锛堟柇瑷€ 200銆佸疄闄?400锛夛紝**涓嶅０绉颁慨濂?* |

鍚?3 涓枃浠跺湪 `79a215bf3` 鐨勫叏鏂版爲涓婇噸鏀撅細`npx tsc --noEmit` 閫€鍑虹爜 0锛?
`a1-capabilities`銆乣a1-execution-grant-store` 閫€鍑虹爜 0锛坄logs/final-node/tsc-with-fixes.log`銆?
`fix-recheck-*.log`锛夈€?

## 8. 杩滅 CI 鐜扮姸锛堜笉澹扮О鎴愬姛锛?

`gh api repos/lcviovoiv-bot/BioGenius/actions/runners`锛? 鍙?Windows runner `offline`锛?
鍞竴 Linux runner `biomni-a1`锛坄[self-hosted, Linux, X64, gcp-build]`锛塦online, busy=true`銆?

| SHA | workflow | run ID | 鐘舵€侊紙鏌ヨ鏃堕棿 2026-11-09T18:08Z 鍓嶅悗锛?|
|---|---|---|---|
| `ba0e5cbcd` | sku-matrix | 42662697103 | completed **success** |
| `ba0e5cbcd` | ci-gcp | 42662696939 | completed **cancelled** |
| `ba0e5cbcd` | public-brand | 42662696994 | completed **cancelled** |
| `ba0e5cbcd` | ci / ci-linux / agent-guards / biomni-integration | 42662697240 / 42662697257 / 42662697578 / 42662697137 | pending锛堥殢鍚庤鏇存柊鐨?main 鎺ㄩ€佹尋鎺?鍙栨秷锛?|
| `79a215bf3` | sku-matrix | 42668913399 | completed **success** |
| `79a215bf3` | ci-gcp | 42668913649 | queued |
| `79a215bf3` | ci / ci-linux / public-brand / biomni-integration | 42668913438 / 42668913487 / 42668913617 / 42668913568 | pending / queued |

**娌℃湁浠讳綍 `ci-gcp` success**锛屾柟妗?搂3 A2 瑕佹眰銆屽悓涓€涓?SHA锛堟垨鍏跺悗鐨勪慨澶?SHA锛変笂鏈変竴
娆¤繙绔?`ci-gcp` success 鐨?run ID銆嶏紝杩欎竴鏉?*鏈弧瓒?*锛屽師鍥犳槸 搂1.2/A1 鐨勫崟 runner 鍚炲悙
锛圤1锛氶渶瑕佸啀鍔?2 鍙?runner锛夈€傛湰璁板綍涓嶄吉閫?run ID銆?

## 9. 鏈獙璇?/ 涓嶅仛澹版槑

- **娌℃湁**杩滅 `ci-gcp` / `ci-linux` / `agent-guards` / `ci` / `public-brand` 鐨?
  completed+success 璁板綍锛堣 搂8锛夈€?
- **娌℃湁**鍏ㄧ豢鐨勫叏閲?`npm test`锛氬共鍑€鍏嬮殕 153 涓柇瑷€澶辫触锛汼1鈥揝3 鍚庝粛鏈?53 涓?
  `tests/*.test.ts` + 1 涓祵濂?`.cjs` 绾紙搂5.3銆伮?锛夈€傚叏閲忓湪 S1鈥揝3 涔嬪悗**娌℃湁閲嶈窇**銆?
- **娌℃湁**瀵瑰墿浣欏け璐ュ仛 `git bisect` / `git log -S` 褰掑洜锛堟柟妗?搂3 A2 绗?3 姝ヨ姹傦級锛?
  鍙仛浜嗙幇璞″綊绫汇€?
- **娌℃湁**璺戣繖浜涘浠讹細`ci.yml` 鐨?settle-and-figures锛堥渶瑕?numpy/matplotlib + python
  figure 娴嬭瘯锛夈€乸ayments 鍏ㄧ粍銆乬o-owned-postgres锛堥渶瑕?Go + PostgreSQL锛夈€?
  `tests/figure-publication.test.py`銆乣public-brand` 鐨?`node --test` 鍙樹綋銆佹祻瑙堝櫒
  鍍忕礌绫绘祴璇曘€俉indows 鏈満缁撴灉**娌℃湁**鐢ㄤ簬楠屾敹銆?
- **娌℃湁**鐪熷疄妯″瀷/API 璋冪敤锛?*娌℃湁**璁块棶鐢熶骇锛?*娌℃湁**鎻愪氦浠讳綍 token/瀵嗛挜
  锛坄.env` 鍙湪瀹瑰櫒鍐呯敱 `.env.example` 鐢熸垚锛屾湭杩?git锛夈€?

## 10. 澶嶇幇姝ラ锛堢畝娲佺増锛?

```bash
# 1) 璧峰鍣紙浠撳簱绉佹湁锛宑lone 闇€瑕?repo-scoped token锛泃oken 鍙蛋鐜鍙橀噺锛?
docker run -d --name a2node -v E:\ResDomain\_evidence\a2-20261110:/out node:22-bookworm sleep infinity
docker run -d --name a2py3 --privileged -v E:\ResDomain\_evidence\a2-20261110:/out ubuntu:24.04 sleep infinity

# 2) node 渚?
docker exec -e GH_TOKEN=<repo-scoped-token> a2node bash -c '
  git -c credential.helper=/out/run/git-cred.sh clone https://github.com/lcviovoiv-bot/BioGenius.git /work/repo &&
  cd /work/repo && git checkout <SHA> &&
  npm ci &&
  npx tsx scripts/prisma-generate-windows.ts &&
  npx tsc --noEmit &&
  node scripts/check-public-brand.mjs &&
  node scripts/check-sku-matrix.mjs &&
  npm run check:catalog-drift &&
  node scripts/check-reviewed-ci-coverage.mjs --strict'

# 3) python 渚э紙Ubuntu 24.04 + bwrap锛?
docker exec a2py3 bash -c 'apt-get update -y && apt-get install -y git bubblewrap python3 ca-certificates'
# 鐒跺悗鍦ㄥ鍣ㄥ唴 clone 鍚?SHA锛岄€愭潯杩愯 搂4 鐨?8 鏉″懡浠?

# 4) 鍏ㄩ噺 npm test锛堝氨鍦板鐜板師濮嬪懡浠わ紱鏈褰曟槸 40 鏂囦欢涓€鎵逛覆琛岋級
docker exec a2node bash -c 'cd /work/repo && cp -n .env.example .env && \
  ln -s "$(which python3)" /usr/local/bin/python && npx prisma db push --skip-generate && \
  env NODE_ENV=test BIOGENIUS_TEST_MODE=1 npx tsx --import ./scripts/test-env.ts \
  --test --test-concurrency=1 tests/*.test.ts'
```

## 11. 璇佹嵁绱㈠紩

| 璺緞锛坄E:\ResDomain\_evidence\a2-20261110\`锛?| 鍐呭 |
|---|---|
| `run/results.tsv` | `ba0e5cbcd` node 渚ф墍鏈夊懡浠?+ 11 涓祴璇曟壒娆★紙鍚嶇О銆乁TC 璧锋銆侀€€鍑虹爜銆佹棩蹇楄矾寰勶級 |
| `run/rerun-results.tsv` / `run/rerun2-results.tsv` | 澶辫触鏂囦欢瀹氬悜閲嶈窇锛圫1+S2銆佸啀 S3锛?|
| `run/py-results.tsv` / `run/py-ubuntu-results.tsv` / `run/final-py-results.tsv` | python 涓夊杩愯 |
| `run/final-node-results.tsv` | `79a215bf3` node 渚у懡浠?|
| `run/final-failing-causes.csv` | 鍓╀綑澶辫触濂椾欢 + 棣栦釜閿欒鎽樿 |
| `run/checked-out-sha.txt`銆乣final-node-sha.txt`銆乣final-py-sha.txt` | 瀹瑰櫒鍐?`rev-parse HEAD` |
| `logs/node/`銆乣logs/final-node/`銆乣logs/py/`銆乣logs/py-ubuntu/`銆乣logs/final-py/` | 鍘熷 stdout/stderr |
| `run/lib.sh` 绛夎剼鏈?| 璁板綍/澶嶈窇鑴氭湰锛坄git-cred.sh` 鍙 `GH_TOKEN` 鐜鍙橀噺锛屼笉鍚瘑閽ワ級 |
