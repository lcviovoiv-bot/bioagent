/**
 * Retrieval quality probe (development aid).
 *
 * Answers one question this module has to answer honestly: with no embedding
 * API key configured, does the degraded path actually return useful results?
 * Prints fused scores so the lexical/vector contribution stays visible.
 *
 *   DATABASE_URL=file:./rag-cli.db tsx scripts/probe-retrieval.ts ["question"]
 */

import { retrieveContext } from "../src/lib/rag/index";

const questions = process.argv.slice(2).length
  ? process.argv.slice(2)
  : [
      "人类遗传资源合规能不能做WGS",
      "单细胞转录组可以分析吗",
      "QC 质量标准是什么",
      "空间转录组 visium",
    ];

async function main() {
  for (const question of questions) {
    const hits = await retrieveContext(question, { limit: 2 });
    console.log(`Q: ${question}`);
    if (!hits.length) {
      console.log("   (no hits)");
      continue;
    }
    for (const hit of hits) {
      console.log(
        `   [${hit.kind}] ${hit.title}` +
          ` | fused=${hit.score.toFixed(4)} lex=${hit.lexicalScore} vec=${hit.vectorScore.toFixed(3)}`,
      );
    }
  }
}

main().catch((error) => {
  console.error("[fatal]", error instanceof Error ? error.message : error);
  process.exit(1);
});
