import * as db from "./db";
import type { Env } from "./env";
import { type Content, generate as generateGemini } from "./gemini";
import { generateGroq, RateLimitError } from "./groq";
import { COOLDOWN_MS, type Kind, ROUTES, STEP_TIMEOUT_MS, type Step, TOTAL_BUDGET_MS } from "./routes";
import { generateWorkersAi } from "./workers-ai";

export type LlmRequest = { system: string; contents: Content[]; responseSchema?: object };
/** label is null when the first step answered; otherwise e.g. "Groq GPT-OSS". */
export type LlmResult = { text: string; label: string | null; provider: string };

const stepId = (s: Step) => (s.provider === "groq" ? `groq:${s.model}` : s.provider);
const stepLabel = (s: Step) => (s.provider === "gemini" ? "Gemini" : s.label);

/**
 * Valid means: non-empty text; with a schema, parseable JSON; and when the schema
 * has a "reply" field (coach answers), a non-empty reply.
 */
function isValid(text: string, schema?: object): boolean {
  if (!schema) return text.trim().length > 0;
  try {
    const r = JSON.parse(text) as { reply?: unknown };
    const needsReply = Boolean((schema as { properties?: Record<string, unknown> }).properties?.reply);
    return !needsReply || (typeof r.reply === "string" && r.reply.trim().length > 0);
  } catch {
    return false;
  }
}

async function runStep(env: Env, step: Step, req: LlmRequest, timeoutMs: number): Promise<string> {
  switch (step.provider) {
    case "gemini":
      return generateGemini(env, req, timeoutMs, timeoutMs);
    case "groq":
      return generateGroq(env, req, step.model, timeoutMs);
    case "workers-ai":
      return generateWorkersAi(env, req);
  }
}

async function logCall(env: Env, userId: number | null, kind: Kind, step: Step, ok: boolean, ms: number, error?: string) {
  await env.DB.prepare(
    "INSERT INTO llm_calls (user_id, kind, provider, ok, ms, error) VALUES (?, ?, ?, ?, ?, ?)",
  )
    .bind(userId, kind, stepId(step), ok ? 1 : 0, ms, error?.slice(0, 300) ?? null)
    .run()
    .catch(() => undefined);
}

/** Runs the route for this kind of message, following the rules in routes.ts. */
export async function complete(
  env: Env,
  req: LlmRequest,
  kind: Kind,
  opts: { userId?: number; forceBackup?: boolean; budgetMs?: number; only?: string } = {},
): Promise<LlmResult> {
  const steps = ROUTES[kind].filter((s) => (s.provider === "groq" ? Boolean(env.GROQ_API_KEY) : true));
  const route = opts.only ? steps.filter((s) => stepId(s) === opts.only) : opts.forceBackup ? steps.slice(1) : steps;
  if (opts.only && route.length === 0) throw new Error(`No step "${opts.only}" in the ${kind} route`);
  const deadline = Date.now() + Math.min(TOTAL_BUDGET_MS, opts.budgetMs ?? TOTAL_BUDGET_MS);
  const errors: string[] = [];

  for (const [i, step] of route.entries()) {
    const remaining = deadline - Date.now();
    if (remaining < 1_500) break;
    const cooldownKey = `cooldown:${stepId(step)}`;
    const until = Number(await db.getState(env.DB, cooldownKey));
    if (until && until > Date.now() && !opts.only) {
      errors.push(`${stepId(step)} cooling down`);
      continue;
    }

    const started = Date.now();
    try {
      const text = await runStep(env, step, req, Math.min(STEP_TIMEOUT_MS[kind], remaining));
      if (!isValid(text, req.responseSchema)) throw new Error("invalid JSON answer");
      await logCall(env, opts.userId ?? null, kind, step, true, Date.now() - started);
      const isFirst = (i === 0 && !opts.forceBackup) || Boolean(opts.only);
      return { text, label: isFirst ? null : stepLabel(step), provider: stepId(step) };
    } catch (err) {
      const message = (err as Error).message;
      errors.push(`${stepId(step)}: ${message}`);
      await logCall(env, opts.userId ?? null, kind, step, false, Date.now() - started, message);
      // Gemini races several models; only cool it down when every one of them was rate limited.
      const rateLimited =
        err instanceof RateLimitError ||
        (step.provider === "gemini"
          ? message.split(" | ").every((part) => /\b429\b/.test(part))
          : /\b429\b/.test(message));
      if (rateLimited) {
        const pause = err instanceof RateLimitError && err.retryAfterMs ? err.retryAfterMs : COOLDOWN_MS;
        await db.setState(env.DB, cooldownKey, String(Date.now() + pause));
      }
    }
  }
  throw new Error(`All models failed: ${errors.join(" | ")}`);
}
