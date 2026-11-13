import type { Env } from "./env";
import { type Content, generate as generateGemini } from "./gemini";
import { generateWorkersAi } from "./workers-ai";

export type LlmRequest = { system: string; contents: Content[]; responseSchema?: object };
export type LlmResult = { text: string; provider: "gemini" | "workers-ai" };

/**
 * Gemini first (smarter), Workers AI if Gemini is overloaded or out of quota.
 * Budgets fit inside the ~30 s a Worker gets after answering Telegram.
 */
export async function complete(env: Env, req: LlmRequest, opts: { forceBackup?: boolean } = {}): Promise<LlmResult> {
  if (!opts.forceBackup) {
    try {
      return { text: await generateGemini(env, req, 14_000, 7_000), provider: "gemini" };
    } catch (err) {
      console.warn("gemini failed, using workers ai:", (err as Error).message);
    }
  }
  return { text: await generateWorkersAi(env, req), provider: "workers-ai" };
}
