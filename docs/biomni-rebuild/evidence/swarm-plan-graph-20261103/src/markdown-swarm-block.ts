/**
 * Markdown ```swarm fenced blocks — reconstructed from chunk 5978 (module 39262).
 *
 * This is how the graph actually reaches the user. The task view does **not**
 * render the plan card; the card is mounted from inside the chat transcript:
 * the agent emits a fenced code block tagged `swarm` whose body is the plan
 * JSON, and the markdown renderer swaps it for a live graph.
 *
 *   ```swarm
 *   {"tasks":[{"name":"Load and QC counts","kind":"task"}, ...]}
 *   ```
 *
 * Two renderer overrides cooperate, and they have to agree:
 *
 *   `code`  decides inline vs block, and swaps a valid swarm fence for the
 *           lazily-imported graph (chunk 3211).
 *   `pre`   must then *not* wrap it again — react-markdown always wraps fenced
 *           code in `<pre><code>`, so a naive `pre` would render
 *           `<pre><graph/></pre>` and break the layout.
 *
 * The two guards use different tests on purpose: `code` re-derives the language
 * from a regex, `pre` compares the class name exactly. Keeping them separate is
 * what the bundle does; unifying them would change behaviour for class names
 * like `language-swarm extra`.
 */
import { parseSwarmPlan, SWARM_SOURCE, type SwarmPlan } from "./swarm-plan-model";

/** Fenced blocks are tagged `language-<lang>`; only this tag is special. */
export const SWARM_FENCE_CLASS = `language-${SWARM_SOURCE}`;

const LANGUAGE_PATTERN = /language-(\w+)/;

/** Language out of a `className`, or "" when there is none. */
export function fenceLanguage(className: string | null | undefined): string {
  const match = LANGUAGE_PATTERN.exec(className ?? "");
  return match ? match[1] : "";
}

/**
 * One trailing newline is stripped before parsing — markdown fences always end
 * with one, and `JSON.parse` would otherwise choke on nothing but it is the
 * difference between "valid plan" and "render the raw text".
 */
export function fenceSource(children: unknown): string {
  return String(children).replace(/\n$/, "");
}

/** A bare single-line code span stays inline; anything else becomes a block. */
export function isInlineCode(className: string | null | undefined, children: unknown): boolean {
  return !fenceLanguage(className) && !String(children).includes("\n");
}

/** Does this fence contain a plan we can actually draw? */
export function readFencePlan(className: string | null | undefined, children: unknown): SwarmPlan | null {
  if (fenceLanguage(className) !== SWARM_SOURCE) return null;
  return parseSwarmPlan(fenceSource(children));
}

/**
 * `code` renderer: should this fence become a graph?
 *
 * Note the asymmetry with the card path — an invalid plan here degrades to a
 * highlighted code block, so the user still sees the JSON. The task-view path
 * (where the plan arrives as a `swarm_plan` field) renders nothing at all.
 */
export function shouldRenderPlanGraph(className: string | null | undefined, children: unknown): boolean {
  return readFencePlan(className, children) !== null;
}

/** The props react-markdown hands the `pre` renderer. */
export interface MarkdownElementLike {
  props?: { className?: string | null; children?: unknown };
}

/**
 * `pre` renderer: true means "hand the child through untouched", because the
 * `code` renderer already replaced its contents with the graph.
 */
export function preShouldPassThrough(child: unknown): boolean {
  if (child === null || typeof child !== "object") return false;
  const props = (child as MarkdownElementLike).props;
  if (!props) return false;
  // exact comparison, not a regex — this is the shipped behaviour
  if (props.className !== SWARM_FENCE_CLASS) return false;
  return parseSwarmPlan(fenceSource(props.children)) !== null;
}
