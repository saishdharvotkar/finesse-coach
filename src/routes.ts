/**
 * THE MODEL ORDER. Edit this file to change who answers what.
 *
 * Rules (enforced in llm.ts):
 * 1. Try each step in order until one returns a valid answer.
 * 2. Each step gets at most STEP_TIMEOUT_MS[kind]; the whole chain gets TOTAL_BUDGET_MS.
 * 3. A provider that says "rate limited" (429) is skipped for COOLDOWN_MS.
 * 4. An answer that isn't valid JSON with a non-empty "reply" counts as a failure.
 * 5. Replies from any step after the first are labelled "(backup: …)".
 * 6. Every attempt is logged to the llm_calls table (provider, model, ok, ms).
 */

export type Kind = "photo" | "text" | "web" | "brief" | "workout";

export type Step =
  | { provider: "gemini" } // races the GEMINI_MODEL + GEMINI_FALLBACK_MODELS list internally
  | { provider: "groq"; model: string; label: string }
  | { provider: "workers-ai"; label: string };

const GEMINI: Step = { provider: "gemini" };
const GROQ_TEXT: Step = { provider: "groq", model: "openai/gpt-oss-120b", label: "Groq GPT-OSS" };
const GROQ_VISION: Step = { provider: "groq", model: "qwen/qwen3.8-27b", label: "Groq Qwen" };
const WORKERS_AI: Step = { provider: "workers-ai", label: "Workers AI" };

export const ROUTES: Record<Kind, Step[]> = {
  photo: [GEMINI, GROQ_VISION, WORKERS_AI],
  text: [GEMINI, GROQ_TEXT, GROQ_VISION, WORKERS_AI],
  web: [GEMINI, GROQ_TEXT, GROQ_VISION, WORKERS_AI], // messages with search results or a linked page
  brief: [GEMINI, GROQ_TEXT, WORKERS_AI],
  workout: [GEMINI, GROQ_TEXT, WORKERS_AI], // private breakdown after a new activity
};

/** Max time per step. Longer answers (meal plans, morning check-ins) get more. */
export const STEP_TIMEOUT_MS: Record<Kind, number> = { photo: 10_000, text: 10_000, web: 12_000, brief: 12_000, workout: 12_000 };
export const TOTAL_BUDGET_MS = 22_000;
export const COOLDOWN_MS = 10 * 60 * 1000;

/** How much context each kind of message gets. Groq's free tier allows ~8k tokens a minute. */
export const CONTEXT: Record<Kind, { wellnessDays: number; activityDays: number; history: number }> = {
  photo: { wellnessDays: 2, activityDays: 2, history: 6 },
  text: { wellnessDays: 5, activityDays: 7, history: 10 }, // trimmed to make room for memories and weekly summaries
  web: { wellnessDays: 1, activityDays: 0, history: 4 },
  brief: { wellnessDays: 7, activityDays: 7, history: 0 },
  workout: { wellnessDays: 3, activityDays: 10, history: 0 },
};
