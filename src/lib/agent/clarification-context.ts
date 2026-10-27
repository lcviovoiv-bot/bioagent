import type { ClarificationAnswer, ClarificationCard } from "./clarification-contract";
import type { CardRecord } from "./clarification-state";
import type { ResearchAnswer } from "./scientific-dialogue";

/** Interpret canonical answers using the server-stored question definitions.
 * Arbitrary model-authored choice IDs must never lose their scientific meaning. */
export function researchAnswersForTurn(input: {
  records: CardRecord[]; topic: string; currentCardId?: string; answers?: ClarificationAnswer[];
}): ResearchAnswer[] {
  const latest = new Map<string, ResearchAnswer>();
  const current = input.records.find(record => record.card.id === input.currentCardId);
  function add(answers: ClarificationAnswer[], card?: ClarificationCard) {
    for (const answer of answers) {
      const question = card?.questions.find(q => q.id === answer.questionId);
      const inherited = answer as ResearchAnswer;
      latest.set(answer.questionId, {
        ...inherited,
        ...(question ? {
          question: question.title,
          selectedOptions: question.options.filter(option => answer.optionIds.includes(option.id))
            .map(option => ({ id: option.id, label: option.label, ...(option.description ? { description: option.description } : {}) })),
        } : {}),
      });
    }
  }
  for (const record of input.records) {
    // A migration submission may belong to the earlier deterministic topic.
    // Only that claimed topic can join the new conversation-owned research topic.
    if (record.record.topic !== input.topic && record.record.topic !== current?.record.topic) continue;
    if (record.record.status !== "submitted" && record.card.id !== input.currentCardId) continue;
    add(record.record.contextAnswers ?? []);
    if (record.record.status === "submitted") add(record.record.answers ?? [], record.card);
  }
  add(input.answers ?? [], current?.card);
  return [...latest.values()];
}
