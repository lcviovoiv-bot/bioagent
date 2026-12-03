/**
 * 客户端入口：```swarm 语言层的浏览器侧再导出。
 *
 * 对齐 INV-02 §4 第 5 条「计划 DSL 解析器（服务端 + 前端各一份）」——但"各一份"
 * 指的是**两个入口**，不是两份实现。商业版前端自己 zod 校验并画图，后端另有校验；
 * 我方若真的写两份解析器，一次字段改名就会造成「服务端收下了、前端画不出」。
 *
 * 所以这个文件的唯一职责是：把 `@/lib/agent/swarm/dsl` 的纯函数原样转出去，
 * 让客户端组件有一个稳定的 import 路径，同时由测试保证两个入口对同一份输入
 * 返回完全一致的结果（`tests/swarm/a04-dsl.test.ts`）。
 *
 * 硬约束：此处**不得**出现 `next/server` / `node:*` / `prisma` / `fs` 的 import。
 * 一旦引入，客户端包会把服务端模块一起拖进来，构建期就会炸（或者在 edge 里 500）。
 * 同理不加 `"use client"`：纯函数模块既能被客户端组件 import，也能被服务端
 * （报告生成、pump）import；打上 `"use client"` 反而把它锁进客户端边界。
 */
export {
  PLAN_ROOT_ID,
  SWARM_SOURCE,
  effectiveCount,
  extractSwarmBlocks,
  lastSwarmBlockBody,
  parseSwarmBlock,
  parseSwarmBlockBody,
  swarmTaskNames,
  swarmTotals,
} from "../../lib/agent/swarm/dsl";

export type {
  SwarmBlockError,
  SwarmBlockErrorCode,
  SwarmBlockParse,
  SwarmEdge,
  SwarmPlan,
  SwarmTotals,
} from "../../lib/agent/swarm/dsl";
